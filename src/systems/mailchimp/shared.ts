import { createHash, randomUUID } from 'node:crypto';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { DataStore } from '../../store.js';

/** Helpers shared by the mailchimp route files: ids, errors, paging and a small CRUD registrar. */

export type Rec = Record<string, any>;

export function nowIso(): string {
  return new Date().toISOString();
}

/** The subscriber_hash: MD5 of the lowercased email address. */
export function subscriberHash(email: string): string {
  return createHash('md5').update(email.trim().toLowerCase()).digest('hex');
}

/** A Mailchimp-style 10-char hex id (lists, campaigns, webhooks). */
export function hexId(length = 10): string {
  return randomUUID().replace(/-/g, '').slice(0, length);
}

/** Next integer id in a collection (segments, notes, templates and merge fields number theirs). */
export function nextId(store: DataStore, collection: string, field = 'id', floor = 1): number {
  return store.list(collection).reduce((max, r) => Math.max(max, Number(r[field]) || 0), floor - 1) + 1;
}

export const isEmail = (v: unknown): v is string => typeof v === 'string' && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v);

export const params = (req: FastifyRequest): Record<string, string> => (req.params ?? {}) as Record<string, string>;
export const query = (req: FastifyRequest): Record<string, string> => (req.query ?? {}) as Record<string, string>;
export const bodyOf = (req: FastifyRequest): Rec =>
  req.body && typeof req.body === 'object' && !Array.isArray(req.body) ? (req.body as Rec) : {};

/** Mailchimp's problem-detail error envelope (RFC 7807). */
export function problem(
  reply: FastifyReply,
  status: number,
  title: string,
  detail: string,
  errors?: { field: string; message: string }[]
): Rec {
  reply.code(status).type('application/problem+json; charset=utf-8');
  return {
    type: 'https://mailchimp.com/developer/marketing/docs/errors/',
    title,
    status,
    detail,
    instance: randomUUID(),
    ...(errors ? { errors } : {}),
  };
}

export const notFound = (reply: FastifyReply, detail = 'The requested resource could not be found.'): Rec =>
  problem(reply, 404, 'Resource Not Found', detail);

/** 400 for a body that fails validation, with the offending fields. */
export const invalid = (reply: FastifyReply, errors: { field: string; message: string }[]): Rec =>
  problem(
    reply,
    400,
    'Invalid Resource',
    "The resource submitted could not be validated. For field-specific details, see the 'errors' array.",
    errors
  );

/** Errors for required body fields that are missing, blank strings included. */
export function missing(body: Rec, fields: string[]): { field: string; message: string }[] {
  return fields
    .filter((f) => body[f] === undefined || body[f] === null || body[f] === '')
    .map((field) => ({ field, message: 'This value should not be blank.' }));
}

export function noContent(reply: FastifyReply): null {
  reply.code(204);
  return null;
}

/** `count` (default 10, at most 1000) and `offset` paging, as every Mailchimp list route has. */
export function page<T>(req: FastifyRequest, items: T[]): T[] {
  const q = query(req);
  const count = Math.min(Math.max(Number(q.count ?? 10) || 0, 0), 1000);
  const offset = Math.max(Number(q.offset ?? 0) || 0, 0);
  return items.slice(offset, offset + count);
}

/** Keep (or drop) dotted paths, looking through arrays: `lists.id` picks each list's id. */
function project(value: any, paths: string[][], keep: boolean): any {
  if (Array.isArray(value)) return value.map((v) => project(v, paths, keep));
  if (!value || typeof value !== 'object') return value;
  const out: Rec = {};
  for (const [k, v] of Object.entries(value)) {
    const under = paths.filter((p) => p[0] === k);
    const whole = under.some((p) => p.length === 1);
    const rest = under.filter((p) => p.length > 1).map((p) => p.slice(1));
    if (keep ? whole : !under.length) out[k] = v;
    else if (!whole && rest.length) out[k] = project(v, rest, keep);
  }
  return out;
}

/** Apply the `fields` / `exclude_fields` query parameters to a successful response. */
export function selectFields(req: FastifyRequest, payload: any): any {
  const { fields, exclude_fields } = query(req);
  const split = (s: string) => s.split(',').map((f) => f.trim().split('.'));
  if (fields) return project(payload, split(fields), true);
  if (exclude_fields) return project(payload, split(exclude_fields), false);
  return payload;
}

export interface Resource {
  /** Route base, e.g. `/3.0/lists/:id/merge-fields`; one record is at `${base}/:${idParam}`. */
  base: string;
  idParam: string;
  collection: string;
  /** Property of the list response that holds the page of records. */
  listKey: string;
  /** Which routes to register. Only ones the guide exercises. */
  ops: ('list' | 'get' | 'create' | 'put' | 'patch' | 'delete')[];
  /** Fields a record shares with its parent (`{ list_id }`): they scope it and prefix its store key. */
  scope?: (p: Record<string, string>) => Record<string, string>;
  /** Is the parent there? Return an error body (having set the status) when not. */
  parent?: (req: FastifyRequest, reply: FastifyReply) => Rec | undefined;
  /** Record id field. Default `id`. */
  idField?: string;
  /** Required body fields on create. */
  required?: string[];
  /** Extra create validation. */
  check?: (body: Rec, scope: Record<string, string>) => { field: string; message: string }[];
  /** Turn a create body into the stored record. */
  build?: (body: Rec, scope: Record<string, string>) => Rec;
  /** Fields a PATCH changes, given the stored record. Default: the body. */
  change?: (body: Rec, before: Rec) => Rec;
  filter?: (req: FastifyRequest, record: Rec) => boolean;
  view?: (record: Rec) => Rec;
  /** Extra properties of the list response. */
  envelope?: (scope: Record<string, string>, all: Rec[]) => Rec;
  /** Extra properties of a create response only (a webhook's signing secret). */
  onCreate?: (record: Rec) => Rec;
}

export const keyOf = (scope: Record<string, string>, id: unknown): string => [...Object.values(scope), id].join('/');

/** Records of a collection belonging to a scope, e.g. one audience's segments. */
export const scoped = (store: DataStore, collection: string, scope: Record<string, string>): Rec[] =>
  store.list(collection, (r) => Object.entries(scope).every(([k, v]) => String(r[k]) === v));

/** Register the plain list / read / create / update / delete routes of one resource. */
export function crud(app: FastifyInstance, store: DataStore, r: Resource): void {
  const idField = r.idField ?? 'id';
  const scopeOf = (req: FastifyRequest) => r.scope?.(params(req)) ?? {};
  const view = r.view ?? ((x: Rec) => x);
  const one = `${r.base}/:${r.idParam}`;
  const find = (req: FastifyRequest) => {
    const key = keyOf(scopeOf(req), params(req)[r.idParam]);
    return { key, record: store.get(r.collection, key) as Rec | undefined };
  };
  const create = (req: FastifyRequest, reply: FastifyReply, body: Rec) => {
    const scope = scopeOf(req);
    const errors = [...missing(body, r.required ?? []), ...(r.check?.(body, scope) ?? [])];
    if (errors.length) return invalid(reply, errors);
    const record = r.build ? r.build(body, scope) : { ...body, ...scope };
    store.replace(r.collection, keyOf(scope, record[idField]), record);
    return { ...view(record), ...(r.onCreate?.(record) ?? {}) };
  };
  const update = (key: string, before: Rec, body: Rec) => {
    const patch = r.change ? r.change(body, before) : { ...body };
    delete patch[idField];
    return view(store.update(r.collection, key, patch));
  };

  if (r.ops.includes('list')) {
    app.get(r.base, async (req, reply) => {
      const error = r.parent?.(req, reply);
      if (error) return error;
      const scope = scopeOf(req);
      const all = scoped(store, r.collection, scope).filter((x) => r.filter?.(req, x) ?? true);
      return { ...(r.envelope?.(scope, all) ?? {}), [r.listKey]: page(req, all).map(view), total_items: all.length };
    });
  }
  if (r.ops.includes('get')) {
    app.get(one, async (req, reply) => {
      const { record } = find(req);
      return record ? view(record) : notFound(reply);
    });
  }
  if (r.ops.includes('create')) {
    app.post(r.base, async (req, reply) => {
      const error = r.parent?.(req, reply);
      if (error) return error;
      const body = bodyOf(req);
      if (body[idField] !== undefined && store.get(r.collection, keyOf(scopeOf(req), body[idField]))) {
        return problem(reply, 400, 'Bad Request', `A resource with the ID "${body[idField]}" already exists.`);
      }
      return create(req, reply, body);
    });
  }
  if (r.ops.includes('put')) {
    // PUT adds the record, or updates it when the id is already there.
    app.put(one, async (req, reply) => {
      const error = r.parent?.(req, reply);
      if (error) return error;
      const { key, record } = find(req);
      return record ? update(key, record, bodyOf(req)) : create(req, reply, { ...bodyOf(req), [idField]: params(req)[r.idParam] });
    });
  }
  if (r.ops.includes('patch')) {
    app.patch(one, async (req, reply) => {
      const { key, record } = find(req);
      return record ? update(key, record, bodyOf(req)) : notFound(reply);
    });
  }
  if (r.ops.includes('delete')) {
    app.delete(one, async (req, reply) => {
      const { key } = find(req);
      return store.destroy(r.collection, key) ? noContent(reply) : notFound(reply);
    });
  }
}
