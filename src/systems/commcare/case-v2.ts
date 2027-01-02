import { randomUUID } from 'node:crypto';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { DataStore } from '../../store.js';
import { makeCase, makeForm } from './seed.js';
import { answer, bad, first, inRange, Refused, type Query, type Row } from './tastypie.js';

/**
 * Case API v2 (`corehq/apps/hqcase/api`). Every write is one generated form,
 * whose id comes back as `form_id` (the vendor docs say `xform_id`), and all
 * of a write happens or none of it. Cases are the same records the v1 API reads.
 */

const MAX_BULK = 100;
const MAX_PAGE = 5000;
const FIELDS = ['case_id', 'case_name', 'case_type', 'external_id', 'user_id', 'owner_id', 'properties', 'indices', 'close', 'temporary_id'];
/** Case fields that may not be smuggled in through `properties`. */
const BUILT_IN = new Set(['case_id', 'case_name', 'case_type', 'owner_id', 'external_id', 'user_id', 'date_opened', 'create', 'update', 'close', 'index']);
const XML_NAME = /^[A-Za-z_][\w.-]*$/;

/** Turns `{ case_name, properties, ... }` changes into store writes. Used by this API, form case blocks and inbound APIs. */
export interface CaseChange {
  case_id: string;
  create: boolean;
  case_type?: string;
  case_name?: string;
  owner_id?: string;
  external_id?: string;
  properties?: Row;
  indices?: Row;
  close?: boolean;
}

export function applyChange(store: DataStore, u: CaseChange, userId: string, formId: string): Row {
  const t = new Date().toISOString();
  const old = store.get('cases', u.case_id);
  const c: Row = old
    ? structuredClone(old)
    : makeCase({ caseId: u.case_id, caseType: u.case_type ?? '', ownerId: u.owner_id ?? userId, userId, properties: { case_name: u.case_name ?? '', external_id: u.external_id ?? null } });
  Object.assign(c.properties, u.properties ?? {});
  for (const k of ['case_name', 'case_type', 'owner_id', 'external_id'] as const) if (u[k] != null) c.properties[k] = u[k];
  Object.assign(c, { case_type: c.properties.case_type, owner_id: c.properties.owner_id, user_id: userId, date_modified: t, server_date_modified: t });
  c.xform_ids = [...(c.xform_ids ?? []), formId];
  for (const [name, i] of Object.entries(u.indices ?? {})) {
    if (i.case_id) c.indices[name] = { case_id: i.case_id, case_type: i.case_type, relationship: i.relationship ?? 'child' };
    else delete c.indices[name];
  }
  if (u.close) Object.assign(c, { closed: true, date_closed: t, closed_by: userId });
  store.replace('cases', c.case_id, c);
  return c;
}

const CORE = new Set(['case_name', 'case_type', 'owner_id', 'external_id', 'date_opened']);
export function caseV2(c: Row, domain: string): Row {
  return {
    domain,
    case_id: c.case_id,
    case_type: c.case_type,
    case_name: c.properties.case_name ?? '',
    external_id: c.properties.external_id ?? null,
    owner_id: c.owner_id,
    date_opened: c.date_opened,
    last_modified: c.date_modified,
    server_last_modified: c.server_date_modified,
    indexed_on: c.server_date_modified,
    closed: Boolean(c.closed),
    date_closed: c.date_closed ?? null,
    properties: Object.fromEntries(Object.entries(c.properties).filter(([k]) => !CORE.has(k))),
    indices: c.indices ?? {},
  };
}

const quote = (v: unknown) => JSON.stringify(v)?.replace(/^"|"$/g, '');
function validate(data: any, creating: boolean): void {
  if (!data || typeof data !== 'object' || Array.isArray(data)) throw bad('Payload must be a single JSON object');
  for (const k of Object.keys(data)) if (!FIELDS.includes(k) || (k === 'temporary_id' && !creating)) throw bad(`'${k}' is not a valid field.`);
  for (const [k, v] of Object.entries(data.properties ?? {})) {
    if (!XML_NAME.test(k)) throw bad(`Error with case property '${k}'. Case property names must be valid XML identifiers.`);
    if (typeof v !== 'string') throw bad(`Error with case property '${k}'. Values must be strings, received '${quote(v)}'`);
    if (BUILT_IN.has(k)) throw bad(`Error with case property '${k}'. This must be specified at the top level.`);
  }
  for (const [name, i] of Object.entries((data.indices ?? {}) as Row)) {
    if (!XML_NAME.test(name)) throw bad(`Error with index '${name}'. Index names must be valid XML identifiers.`);
    const ids = [i.case_id, i.external_id, i.temporary_id].filter(Boolean).length;
    if (ids > 1) throw bad('Indices must specify case_id, external_id, or temporary ID, and only one');
    if (ids === 1) for (const k of ['case_type', 'relationship']) if (!i[k]) throw bad(`Property ${k} is required when creating or updating case indices`);
    if (i.relationship && !['child', 'extension'].includes(i.relationship)) throw bad(`'${i.relationship}' not in ('child', 'extension')`);
  }
  if (creating) for (const k of ['case_name', 'case_type', 'owner_id']) if (!data[k]) throw bad(`Property ${k} is required.`);
}

const byExternalId = (store: DataStore, id: string): Row | undefined => {
  const found = store.list('cases').filter((c) => c.properties.external_id === id);
  if (found.length > 1) throw bad(`There are multiple cases with external_id ${id}`);
  return found[0];
};

/** Validate every entry, resolve the ids they use, then write them all as one form. */
export function writeCases(store: DataStore, domain: string, entries: Array<{ data: Row; create: boolean | null }>, bulk: boolean, device: string | null = null) {
  const errors: string[] = [];
  const planned = entries.map(({ data, create }, i) => {
    try {
      const d = { ...data };
      let creating = create;
      if (create === null) {
        if ('case_id' in d) throw bad('UPSERT does not allow case_id to be specified');
        if (!d.external_id) throw bad('Property external_id is required.');
        creating = !byExternalId(store, d.external_id);
      }
      if (creating && 'case_id' in d) throw bad('You cannot specify case_id when creating a new case');
      validate(d, Boolean(creating) && create !== null);
      if (create === null && creating) {
        const lacks = ['case_type', 'case_name', 'owner_id'].filter((k) => d[k] == null);
        if (lacks.length) throw bad(`{${lacks.map((k) => `'${k}'`).join(', ')}} required for new case ${d.external_id}`);
      }
      if (!creating && create !== null && !d.case_id && !d.external_id) throw bad('Case updates must provide either a case_id or external_id');
      return { d, creating: Boolean(creating) };
    } catch (e) {
      if (!(e instanceof Refused) || !bulk) throw e;
      errors.push(`Error in row ${i + 1}: ${e.message}`);
      return { d: data, creating: false };
    }
  });
  if (errors.length) throw bad(errors.join('; '));

  const changes: CaseChange[] = planned.map(({ d, creating }) => {
    if (creating) return { ...(d as CaseChange), case_id: randomUUID(), create: true };
    if (d.case_id) {
      if (!store.get('cases', d.case_id)) throw bad(`No case found with ID '${d.case_id}'`);
      return { ...(d as CaseChange), create: false };
    }
    const found = byExternalId(store, d.external_id);
    if (!found) throw bad(`Could not find a case with external_id '${d.external_id}'`);
    return { ...(d as CaseChange), case_id: found.case_id, create: false };
  });
  const temporary = new Map(planned.flatMap(({ d }, i) => (d.temporary_id ? [[d.temporary_id as string, changes[i].case_id] as const] : [])));
  for (const u of changes) {
    u.indices = Object.fromEntries(
      Object.entries(u.indices ?? {}).map(([name, i]: [string, any]) => {
        let id = i.case_id;
        if (i.temporary_id && !(id = temporary.get(i.temporary_id))) throw bad(`Could not find a case with temporary_id '${i.temporary_id}'`);
        if (i.external_id) {
          id = changes.find((o) => o.external_id === i.external_id)?.case_id ?? byExternalId(store, i.external_id)?.case_id;
          if (!id) throw bad(`Could not find a case with external_id '${i.external_id}'`);
        }
        return [name, { case_id: id, case_type: i.case_type, relationship: i.relationship }];
      })
    );
  }

  const formId = randomUUID();
  const user = store.list('web_user')[0];
  const cases = changes.map((u) => applyChange(store, u, user?.id ?? 'api-user', formId));
  const form = makeForm({ id: formId, domain, appId: null, userId: user?.id ?? null, username: user?.username, fields: {
    '#type': 'system', '@xmlns': 'http://commcarehq.org/case_api', '@name': 'System Form',
    case: changes.map(({ case_id, create }) => ({ '@case_id': case_id, ...(create ? { create: '' } : {}), update: '' })),
  } });
  form.metadata.deviceID = device;
  store.create('forms', formId, form);
  return { formId, cases };
}

// ------------------------------------------------------------ field selection

type Tree = { [k: string]: Tree };
function tree(q: Query, name: string): Tree {
  const root: Tree = {};
  for (const [param, vals] of Object.entries(q)) {
    const [head, ...rest] = param.split('.').map((s) => s.trim());
    if (head !== name) continue;
    for (const v of [vals].flat().flatMap((s) => String(s).split(','))) {
      const path = [...rest, ...v.split('.').map((s) => s.trim())];
      if (path.every(Boolean)) path.reduce((t, k) => (t[k] ??= {}), root);
    }
  }
  return root;
}
const isObj = (v: unknown): v is Row => Boolean(v) && typeof v === 'object' && !Array.isArray(v);
const keep = (data: Row, t: Tree): Row =>
  Object.fromEntries(Object.entries(t).flatMap(([k, sub]) => (!(k in data) ? [] : !Object.keys(sub).length ? [[k, data[k]]] : isObj(data[k]) ? [[k, keep(data[k], sub)]] : [])));
const omit = (data: Row, t: Tree): Row =>
  Object.fromEntries(Object.entries(data).flatMap(([k, v]) => (!(k in t) ? [[k, v]] : !Object.keys(t[k]).length ? [] : [[k, isObj(v) ? omit(v, t[k]) : v]])));
function selector(q: Query): (r: Row) => Row {
  const uses = (n: string) => Object.keys(q).some((k) => k.split('.')[0] === n);
  if (uses('fields') && uses('exclude')) throw bad("You cannot specify both 'fields' and 'exclude'");
  if (uses('fields')) return (r) => keep(r, tree(q, 'fields'));
  if (uses('exclude')) return (r) => omit(r, tree(q, 'exclude'));
  return (r) => r;
}

// -------------------------------------------------------------------- listing

const DATES: Record<string, string> = { last_modified: 'date_modified', server_last_modified: 'server_date_modified', date_opened: 'date_opened', date_closed: 'date_closed', indexed_on: 'server_date_modified' };

/** The XPath filters people write most: comparisons of one property, joined by `and`. */
function xpath(expr: string): (c: Row) => boolean {
  const parts = expr.split(/\s+and\s+/i).map((p) => {
    const m = p.trim().match(/^(@?[\w-]+)\s*(=|!=|<=|>=|<|>)\s*(?:"([^"]*)"|'([^']*)'|(-?[\d.]+))$/);
    if (!m) throw bad(`Bad query: this mock only reads comparisons joined by "and", such as village = "Bo" and age > 20 (got ${p.trim()})`);
    const [, prop, op, a, b, n] = m;
    return (c: Row) => {
      const v = prop.startsWith('@') ? { '@case_id': c.case_id, '@case_type': c.case_type, '@owner_id': c.owner_id, '@status': c.closed ? 'closed' : 'open' }[prop] : c.properties[prop === 'name' ? 'case_name' : prop];
      const [l, r] = n !== undefined ? [Number(v), Number(n)] : [String(v ?? ''), a ?? b];
      return op === '=' ? l === r : op === '!=' ? l !== r : v == null || v === '' ? false : op === '<' ? l < r : op === '<=' ? l <= r : op === '>' ? l > r : l >= r;
    };
  });
  return (c) => parts.every((f) => f(c));
}

function condition(key: string, value: string): (c: Row) => boolean {
  const dot = key.indexOf('.');
  const [prefix, rest] = dot < 0 ? [key, ''] : [key.slice(0, dot), key.slice(dot + 1)];
  if (dot < 0) {
    switch (key) {
      case 'query': return xpath(value);
      case 'external_id': return (c) => c.properties.external_id === value;
      case 'case_type': case 'owner_id': return (c) => c[key] === value;
      case 'case_name': return (c) => c.properties.case_name === value;
      case 'closed': return (c) => Boolean(c.closed) === !['', 'false', 'no', 'f', 'n', '0'].includes(value.toLowerCase());
      case 'include_deprecated': return () => true;
    }
  } else if (prefix === 'properties') return (c) => String(c.properties[rest] ?? '') === value;
  else if (prefix === 'indices') return (c) => c.indices?.[rest]?.case_id === value;
  else if (prefix in DATES) {
    if (!['gt', 'gte', 'lt', 'lte'].includes(rest)) throw bad(`'${rest}' is not a valid type of date range.`);
    return (c) => inRange(c[DATES[prefix]], rest, value);
  }
  throw bad(`'${key}' is not a valid parameter.`);
}

export function registerCaseV2(app: FastifyInstance, store: DataStore): void {
  const p = (req: FastifyRequest) => req.params as Row;
  const view = (req: FastifyRequest) => {
    const select = selector((req.query ?? {}) as Query);
    return (c: Row) => select(caseV2(c, p(req).domain));
  };
  const device = (req: FastifyRequest) => (req.headers['user-agent'] as string) ?? null;
  const base = '/a/:domain/api/case/v2/';

  app.get(base, async (req, reply) =>
    answer(reply, () => {
      let q = (req.query ?? {}) as Query;
      let after: [string, string] | undefined;
      if (q.cursor) {
        const params = new URLSearchParams(Buffer.from(first(q.cursor), 'base64').toString());
        after = [params.get('indexed_on.gte') ?? '', params.get('last_case_id') ?? ''];
        params.delete('indexed_on.gte');
        params.delete('last_case_id');
        q = {};
        for (const k of new Set(params.keys())) q[k] = params.getAll(k);
      }
      const limit = Number(first(q.limit) ?? 20);
      if (!Number.isInteger(limit)) throw bad(`'${first(q.limit)}' is not a valid value for 'limit'`);
      if (limit > MAX_PAGE) throw bad(`You cannot request more than ${MAX_PAGE} cases per request.`);
      let rows = store.list('cases');
      for (const [key, v] of Object.entries(q)) {
        if (['limit', 'fields', 'exclude'].includes(key) || /^(fields|exclude)\./.test(key)) continue;
        const any = [v].flat().map((one) => condition(key, String(one)));
        rows = rows.filter((c) => any.some((f) => f(c)));
      }
      const at = (c: Row) => [c.server_date_modified as string, c.case_id as string] as const;
      const order = (a: readonly string[], b: readonly string[]) => a[0].localeCompare(b[0]) || a[1].localeCompare(b[1]);
      rows.sort((a, b) => order(at(a), at(b)));
      const matching = rows.length;
      if (after) rows = rows.filter((c) => order(at(c), after!) > 0);
      const select = selector(q);
      const hits = rows.slice(0, limit);
      const body: Row = { matching_records: matching, cases: hits.map((c) => select(caseV2(c, p(req).domain))) };
      // A full page always gets a `next`, even when nothing is left behind it.
      if (hits.length && hits.length === limit) {
        const params = new URLSearchParams();
        for (const [k, v] of Object.entries(q)) for (const one of [v].flat()) params.append(k, String(one));
        const [date, id] = at(hits.at(-1)!);
        params.set('indexed_on.gte', date);
        params.set('last_case_id', id);
        const cursor = Buffer.from(String(params)).toString('base64');
        body.next = `${req.protocol}://${req.headers.host ?? 'localhost'}/a/${p(req).domain}/api/case/v2/?${new URLSearchParams({ cursor })}`;
      }
      return body;
    })
  );

  const write = (single: (body: any) => { data: Row; create: boolean }) => async (req: FastifyRequest, reply: any) =>
    answer(reply, () => {
      const show = view(req);
      const body = req.body as any;
      if (Array.isArray(body)) {
        if (body.length > MAX_BULK) throw bad(`You cannot submit more than ${MAX_BULK} updates in a single request`);
        const unflagged = body.flatMap((d, i) => (d && typeof d === 'object' && 'create' in d ? [] : [`Error in row ${i + 1}: A 'create' flag is required for each update.`]));
        if (unflagged.length) throw bad(unflagged.join('; '));
        const { formId, cases } = writeCases(store, p(req).domain, body.map(({ create, ...data }) => ({ data, create })), true, device(req));
        return { form_id: formId, cases: cases.map(show) };
      }
      if (!body || typeof body !== 'object') throw bad('Payload must be valid JSON');
      const { formId, cases } = writeCases(store, p(req).domain, [single(body)], false, device(req));
      return { form_id: formId, case: show(cases[0]) };
    });
  app.post(base, write((data) => ({ data, create: true })));
  app.put(base, write((data) => ({ data, create: false })));

  const many = (req: FastifyRequest, ids: string[], externals: string[]) => {
    if (ids.length + externals.length > MAX_PAGE) throw bad(`You cannot request more than ${MAX_PAGE} cases per request.`);
    const show = view(req);
    let missing = 0;
    const stub = (r: Row) => (missing++, r);
    const cases = [
      ...ids.map((case_id) => { const c = store.get('cases', case_id); return c ? show(c) : stub({ case_id, error: 'not found' }); }),
      ...externals.map((external_id) => { const c = store.list('cases').find((k) => k.properties.external_id === external_id); return c ? show(c) : stub({ external_id, error: 'not found' }); }),
    ];
    return { cases, matching_records: cases.length - missing, missing_records: missing };
  };
  app.post(`${base}bulk-fetch/`, async (req, reply) =>
    answer(reply, () => {
      const { case_ids, external_ids } = (req.body ?? {}) as { case_ids?: string[]; external_ids?: string[] };
      if (!case_ids?.length && !external_ids?.length) throw bad("Payload must include 'case_ids' or 'external_ids' fields");
      return many(req, case_ids ?? [], external_ids ?? []);
    })
  );

  const external = (id: string) => {
    const found = store.list('cases').filter((c) => c.properties.external_id === id);
    if (found.length > 1) throw bad(`Multiple cases found with external_id '${id}': ${found.map((c) => c.case_id).join(', ')}`);
    return found[0] as Row | undefined;
  };
  app.get(`${base}ext/:external_id/`, async (req, reply) =>
    answer(reply, () => {
      const c = external(p(req).external_id);
      if (!c) throw new Refused(404, `Case '${p(req).external_id}' not found`);
      return view(req)(c);
    })
  );
  app.put(`${base}ext/:external_id/`, async (req, reply) =>
    answer(reply, () => {
      const body = req.body as any;
      if (!isObj(body)) throw bad('Payload must be a single JSON object');
      const id = p(req).external_id as string;
      const found = external(id);
      const data: Row = { external_id: id, ...body };
      if (found) {
        data.case_id ??= found.case_id;
        if (data.case_id !== found.case_id) {
          throw bad(`The given value of "case_id" does not match the existing value for the case identified by external_id = "${id}". "case_id" is read-only and cannot be modified.`);
        }
      }
      const show = view(req);
      const { formId, cases } = writeCases(store, p(req).domain, [{ data, create: !found }], false, device(req));
      return { form_id: formId, case: show(cases[0]) };
    })
  );

  app.get(`${base}:case_id`, async (req, reply) =>
    answer(reply, () => {
      const id = String(p(req).case_id);
      if (id.includes(',')) return many(req, id.split(','), []);
      const c = store.get('cases', id);
      if (!c) throw new Refused(404, `Case '${id}' not found`);
      return view(req)(c);
    })
  );
  app.put(`${base}:case_id`, async (req, reply) => write((data) => ({ data: { case_id: p(req).case_id, ...data }, create: false }))(req, reply));
}

/** What a project's custom inbound API does with a payload: one upserted case per row. */
export function inbound(store: DataStore, domain: string, api: Row, payload: any): Row {
  const rows = api.list ? payload?.[api.list] : [payload];
  if (!Array.isArray(rows) || rows.some((r) => !isObj(r))) throw new Refused(500, 'Unexpected type for transformed request');
  const entries = rows.map((r: Row) => ({
    create: null,
    data: {
      external_id: `${api.id}:${r[api.external_id]}`,
      case_type: api.case_type,
      case_name: String(r[api.case_name] ?? ''),
      owner_id: 'owner-clinic-001',
      properties: Object.fromEntries(Object.entries(r).map(([k, v]) => [k, String(v ?? '')])),
    },
  }));
  const { formId, cases } = writeCases(store, domain, entries, true);
  return { form_id: formId, cases: cases.map((c) => caseV2(c, domain)) };
}
