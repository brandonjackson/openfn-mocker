import { randomUUID } from 'node:crypto';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { DataStore } from '../../store.js';
import { makeCase } from './seed.js';

/**
 * CommCare's current (independently versioned) APIs, the ones the adaptor's
 * `http.get` / `http.post` / `http.request` reach with a relative path such as
 * `case/v2/` (built as `/a/{domain}/api/case/v2/`):
 *
 *   - Case API v2       case/v2/ (list, create, bulk upsert), case/v2/{id},
 *                       case/v2/ext/{external_id}/, case/v2/bulk-fetch/
 *   - Location API v2   location/v2/ (list, create, bulk PATCH), location/v2/{id}/
 *   - Location API v1   v0.5/location/ (read-only, the legacy serialization)
 *   - Bulk form action  form/v1/bulk-action/ (archive / unarchive / delete jobs)
 *
 * Cases and locations share one store record with the v0.5 Data API, so a case
 * created through v2 is readable through `get('case')` and vice versa.
 */

type Params = Record<string, any>;

const now = () => new Date().toISOString();
const err = (reply: FastifyReply, status: number, error: string) => {
  reply.code(status);
  return { error };
};
const origin = (req: FastifyRequest) => `${req.protocol}://${req.headers.host ?? 'localhost'}`;

// ------------------------------------------------------------------ Case API v2

/** Serialize a stored (v0.5-shaped) case in the Case API v2 format. */
export function caseV2(c: Record<string, any>, domain: string): Record<string, any> {
  const { case_name, case_type: _t, owner_id: _o, external_id, ...properties } = c.properties ?? {};
  return {
    domain,
    case_id: c.case_id,
    case_type: c.case_type,
    case_name: case_name ?? '',
    external_id: external_id ?? null,
    owner_id: c.owner_id,
    date_opened: c.date_opened,
    last_modified: c.date_modified,
    server_last_modified: c.server_date_modified,
    indexed_on: c.server_date_modified,
    closed: Boolean(c.closed),
    date_closed: c.date_closed ?? null,
    properties,
    indices: c.indices ?? {},
  };
}

/** Apply one CaseV2Update to a stored case (or create one). Returns the record or an error string. */
function applyCaseUpdate(
  store: DataStore,
  existing: Record<string, any> | undefined,
  u: Record<string, any>,
  xformId: string
): Record<string, any> | string {
  if (!existing) {
    for (const f of ['case_type', 'case_name', 'owner_id']) {
      if (!u[f]) return `Property ${f} is required when creating a case`;
    }
    const c = makeCase({
      caseType: u.case_type,
      ownerId: u.owner_id,
      userId: 'api-user',
      xformIds: [xformId],
      properties: { ...(u.properties ?? {}), case_name: u.case_name, external_id: u.external_id ?? null },
    });
    c.properties.case_name = u.case_name;
    c.indices = u.indices ?? {};
    if (u.close) Object.assign(c, { closed: true, date_closed: now() });
    store.create('cases', c.case_id, c);
    return c;
  }
  const t = now();
  const properties = { ...existing.properties, ...(u.properties ?? {}) };
  if (u.case_name !== undefined) properties.case_name = u.case_name;
  if (u.external_id !== undefined) properties.external_id = u.external_id;
  if (u.owner_id !== undefined) properties.owner_id = u.owner_id;
  const next = {
    ...existing,
    case_type: u.case_type ?? existing.case_type,
    owner_id: u.owner_id ?? existing.owner_id,
    properties,
    indices: { ...(existing.indices ?? {}), ...(u.indices ?? {}) },
    date_modified: t,
    server_date_modified: t,
    xform_ids: [...(existing.xform_ids ?? []), xformId],
    ...(u.close ? { closed: true, date_closed: t } : {}),
  };
  store.replace('cases', existing.case_id, next);
  return next;
}

const byExternalId = (store: DataStore, ext: string) =>
  store.list('cases').find((c) => c.properties?.external_id === ext);

/** The v2 list filters the mock understands (exact-match ones plus `closed`). */
function filterCases(all: any[], q: Params): any[] {
  let out = all;
  if (q.case_type) out = out.filter((c) => c.case_type === q.case_type);
  if (q.owner_id) out = out.filter((c) => c.owner_id === q.owner_id);
  if (q.external_id) out = out.filter((c) => c.properties?.external_id === q.external_id);
  if (q.case_name) out = out.filter((c) => c.properties?.case_name === q.case_name);
  if (q.closed !== undefined) out = out.filter((c) => Boolean(c.closed) === (String(q.closed) === 'true'));
  return out;
}

function registerCaseV2(app: FastifyInstance, store: DataStore) {
  const domainOf = (req: FastifyRequest) => (req.params as Params).domain as string;

  // List: cursor-paged. `next` is a complete URL carrying the original filters
  // plus an opaque `cursor`, which the adaptor's http.get({ paginate: true }) follows.
  app.get('/a/:domain/api/case/v2/', async (req) => {
    const q = (req.query ?? {}) as Params;
    const limit = Math.min(Math.max(parseInt(q.limit, 10) || 20, 1), 5000);
    const offset = q.cursor ? parseInt(Buffer.from(String(q.cursor), 'base64url').toString(), 10) || 0 : 0;
    const matching = filterCases(store.list('cases'), q);
    const page = matching.slice(offset, offset + limit);
    let next: string | null = null;
    if (offset + limit < matching.length) {
      const params = new URLSearchParams();
      for (const [k, v] of Object.entries(q)) if (k !== 'cursor' && v != null) params.set(k, String(v));
      params.set('cursor', Buffer.from(String(offset + limit)).toString('base64url'));
      next = `${origin(req)}/a/${domainOf(req)}/api/case/v2/?${params}`;
    }
    return { matching_records: matching.length, cases: page.map((c) => caseV2(c, domainOf(req))), next };
  });

  // Create one case (object body) or several (array body, each with `create`).
  const write = (mode: 'create' | 'upsert') => async (req: FastifyRequest, reply: FastifyReply) => {
    const body = req.body as any;
    const domain = domainOf(req);
    const xformId = randomUUID();
    const one = (u: Record<string, any>, bulk: boolean) => {
      if (!u || typeof u !== 'object') return 'Each case must be a JSON object';
      let existing: any;
      if (mode === 'upsert') {
        if (!u.external_id) return 'external_id is required for an upsert';
        existing = byExternalId(store, u.external_id);
      } else if (bulk && u.create === false) {
        existing = u.case_id ? store.get('cases', String(u.case_id)) : u.external_id ? byExternalId(store, u.external_id) : undefined;
        if (!existing) return `No case found with ID '${u.case_id ?? u.external_id}'`;
      } else if (bulk && u.create !== true) {
        return "A 'create' flag is required for each update.";
      }
      return applyCaseUpdate(store, existing, u, xformId);
    };
    if (Array.isArray(body)) {
      if (body.length > 100) return err(reply, 400, 'You cannot submit more than 100 updates in a single request');
      const results = body.map((u) => one(u, true));
      const bad = results.find((r) => typeof r === 'string');
      if (bad) return err(reply, 400, bad as string);
      return { xform_id: xformId, cases: results.map((c: any) => caseV2(c, domain)) };
    }
    const r = one(body, false);
    if (typeof r === 'string') return err(reply, 400, r);
    return { xform_id: xformId, case: caseV2(r, domain) };
  };
  app.post('/a/:domain/api/case/v2/', write('create'));
  app.put('/a/:domain/api/case/v2/', write('upsert'));

  app.post('/a/:domain/api/case/v2/bulk-fetch/', async (req, reply) => {
    const body = (req.body ?? {}) as { case_ids?: string[]; external_ids?: string[] };
    if (!Array.isArray(body.case_ids) && !Array.isArray(body.external_ids)) {
      return err(reply, 400, "Payload must include 'case_ids' or 'external_ids' fields");
    }
    const domain = domainOf(req);
    const cases: any[] = [];
    let missing = 0;
    for (const id of body.case_ids ?? []) {
      const c = store.get('cases', id);
      if (c) cases.push(caseV2(c, domain));
      else (missing++, cases.push({ case_id: id, error: 'not found' }));
    }
    for (const ext of body.external_ids ?? []) {
      const c = byExternalId(store, ext);
      if (c) cases.push(caseV2(c, domain));
      else (missing++, cases.push({ external_id: ext, error: 'not found' }));
    }
    return { matching_records: cases.length - missing, missing_records: missing, cases };
  });

  app.get('/a/:domain/api/case/v2/ext/:external_id/', async (req, reply) => {
    const c = byExternalId(store, (req.params as Params).external_id);
    return c ? caseV2(c, domainOf(req)) : err(reply, 404, 'Case not found');
  });
  app.put('/a/:domain/api/case/v2/ext/:external_id/', async (req, reply) => {
    const ext = (req.params as Params).external_id as string;
    const u = { ...((req.body ?? {}) as Params), external_id: ext };
    const r = applyCaseUpdate(store, byExternalId(store, ext), u, randomUUID());
    if (typeof r === 'string') return err(reply, 400, r);
    return { xform_id: r.xform_ids.at(-1), case: caseV2(r, domainOf(req)) };
  });

  // One id returns the case; a comma-separated list returns a CaseV2List.
  app.get('/a/:domain/api/case/v2/:case_id', async (req, reply) => {
    const ids = String((req.params as Params).case_id).split(',').filter(Boolean);
    const domain = domainOf(req);
    if (ids.length === 1) {
      const c = store.get('cases', ids[0]);
      return c ? caseV2(c, domain) : err(reply, 404, 'Case not found');
    }
    const cases = ids.map((id) => {
      const c = store.get('cases', id);
      return c ? caseV2(c, domain) : { case_id: id, error: 'not found' };
    });
    const missing = cases.filter((c) => c.error).length;
    return { matching_records: cases.length - missing, missing_records: missing, cases };
  });
  app.put('/a/:domain/api/case/v2/:case_id', async (req, reply) => {
    const existing = store.get('cases', String((req.params as Params).case_id));
    if (!existing) return err(reply, 404, 'Case not found');
    const r = applyCaseUpdate(store, existing, (req.body ?? {}) as Params, randomUUID());
    if (typeof r === 'string') return err(reply, 400, r);
    return { xform_id: r.xform_ids.at(-1), case: caseV2(r, domainOf(req)) };
  });
}

// ------------------------------------------------------------------- Locations

/** Location API v2 serialization. */
export function locationV2(l: Record<string, any>, store: DataStore): Record<string, any> {
  const type = store.get('location_type', String(l.location_type_id));
  return {
    domain: l.domain,
    location_id: l.location_id,
    name: l.name,
    site_code: l.site_code,
    last_modified: l.last_modified,
    latitude: l.latitude ?? null,
    longitude: l.longitude ?? null,
    location_data: l.location_data ?? {},
    parent_location_id: l.parent_location_id ?? '',
    location_type_name: type?.name ?? '',
    location_type_code: type?.code ?? '',
  };
}

/** Location API v1 (v0.5) serialization: resource URIs for type and parent. */
export function locationV1(l: Record<string, any>, base: string): Record<string, any> {
  return {
    id: l.id,
    location_id: l.location_id,
    domain: l.domain,
    name: l.name,
    site_code: l.site_code,
    external_id: l.external_id ?? null,
    created_at: l.created_at,
    last_modified: l.last_modified,
    latitude: l.latitude ?? null,
    longitude: l.longitude ?? null,
    location_data: l.location_data ?? {},
    location_type: `${base}/location_type/${l.location_type_id}/`,
    parent: l.parent_location_id ? `${base}/location/${l.parent_location_id}/` : null,
    resource_uri: `${base}/location/${l.location_id}/`,
  };
}

const LOCATION_FIELDS = new Set(['name', 'site_code', 'latitude', 'longitude', 'location_data', 'location_type_code', 'parent_location_id']);
const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '');

/** Validate and apply a Location API v2 create/update; returns the record or an error string. */
function applyLocation(store: DataStore, domain: string, existing: any, data: Params): any | string {
  const extra = Object.keys(data).filter((k) => !LOCATION_FIELDS.has(k));
  if (extra.length) return `Invalid fields were included in request: ${JSON.stringify(extra)}.`;
  if (!existing && (!data.name || !data.location_type_code)) {
    return "'name' and 'location_type_code' are required fields when creating a new location.";
  }
  let typeId = existing?.location_type_id;
  if (data.location_type_code !== undefined) {
    const type = store.list('location_type').find((t) => t.code === data.location_type_code);
    if (!type) return `Location type with code '${data.location_type_code}' does not exist.`;
    typeId = type.id;
  }
  if (data.parent_location_id && !store.get('location', String(data.parent_location_id))) {
    return 'Could not find parent location with the given ID.';
  }
  const parentId = data.parent_location_id !== undefined ? data.parent_location_id || '' : existing?.parent_location_id ?? '';
  const name = data.name ?? existing?.name;
  const clash = store
    .list('location')
    .find((l) => l.location_id !== existing?.location_id && l.name === name && (l.parent_location_id ?? '') === parentId);
  if (clash) return 'Location with same name and parent already exists.';
  const t = now();
  const id = existing?.location_id ?? randomUUID().replace(/-/g, '');
  const record = {
    ...(existing ?? { id: store.count('location') + 1, domain, external_id: null, created_at: t }),
    location_id: id,
    name,
    site_code: data.site_code ?? existing?.site_code ?? slug(name),
    latitude: data.latitude !== undefined ? data.latitude : existing?.latitude ?? null,
    longitude: data.longitude !== undefined ? data.longitude : existing?.longitude ?? null,
    location_data: data.location_data ?? existing?.location_data ?? {},
    location_type_id: typeId,
    parent_location_id: parentId,
    last_modified: t,
  };
  return record;
}

function registerLocations(app: FastifyInstance, store: DataStore) {
  const p = (req: FastifyRequest) => req.params as Params;

  // ---- v1 (served at v0.5/, which the adaptor's get('location') builds): read-only
  const v1Base = (req: FastifyRequest) => `${origin(req)}/a/${p(req).domain}/api/v0.5`;
  app.get('/a/:domain/api/v0.5/location/', async (req) => {
    const q = (req.query ?? {}) as Params;
    let all = store.list('location');
    if (q.site_code) all = all.filter((l) => l.site_code === q.site_code);
    if (q.external_id) all = all.filter((l) => l.external_id === q.external_id);
    const limit = parseInt(q.limit, 10) || 20;
    const offset = parseInt(q.offset, 10) || 0;
    const page = all.slice(offset, offset + limit);
    return {
      meta: { limit, offset, total_count: all.length, next: null, previous: null },
      objects: page.map((l) => locationV1(l, v1Base(req))),
    };
  });
  app.get('/a/:domain/api/v0.5/location/:location_id/', async (req, reply) => {
    const l = store.get('location', p(req).location_id);
    return l ? locationV1(l, v1Base(req)) : err(reply, 404, 'Not found');
  });
  // ---- v2: list / create / bulk upsert, get / update
  app.get('/a/:domain/api/location/v2/', async (req) => {
    const q = (req.query ?? {}) as Params;
    let all = store.list('location');
    if (q.site_code) all = all.filter((l) => l.site_code === q.site_code);
    if (q.name) all = all.filter((l) => l.name === q.name);
    if (q.parent_location_id) all = all.filter((l) => l.parent_location_id === q.parent_location_id);
    if (q.location_type_code) {
      const type = store.list('location_type').find((t) => t.code === q.location_type_code);
      all = all.filter((l) => l.location_type_id === type?.id);
    }
    for (const op of ['gte', 'gt', 'lte', 'lt'] as const) {
      const v = q[`last_modified.${op}`];
      if (!v) continue;
      const cut = Date.parse(v);
      all = all.filter((l) => {
        const t = Date.parse(l.last_modified);
        return op === 'gte' ? t >= cut : op === 'gt' ? t > cut : op === 'lte' ? t <= cut : t < cut;
      });
    }
    if (q.order_by === 'last_modified' || q.order_by === '-last_modified') {
      const dir = q.order_by.startsWith('-') ? -1 : 1;
      all = [...all].sort((a, b) => dir * (Date.parse(a.last_modified) - Date.parse(b.last_modified)));
    }
    const limit = Math.min(parseInt(q.limit, 10) || 20, 5000);
    const offset = parseInt(q.offset, 10) || 0;
    const page = all.slice(offset, offset + limit);
    const link = (o: number) => `/a/${p(req).domain}/api/location/v2/?limit=${limit}&offset=${o}`;
    return {
      meta: {
        limit,
        offset,
        total_count: all.length,
        next: offset + limit < all.length ? link(offset + limit) : null,
        previous: offset > 0 ? link(Math.max(0, offset - limit)) : null,
      },
      objects: page.map((l) => locationV2(l, store)),
    };
  });
  app.post('/a/:domain/api/location/v2/', async (req, reply) => {
    const r = applyLocation(store, p(req).domain, undefined, (req.body ?? {}) as Params);
    if (typeof r === 'string') return err(reply, 400, r);
    store.create('location', r.location_id, r);
    reply.code(201);
    return locationV2(r, store);
  });
  // Bulk: atomic. Validate every item against a scratch copy, then commit.
  app.patch('/a/:domain/api/location/v2/', async (req, reply) => {
    const objects = ((req.body ?? {}) as Params).objects;
    if (!Array.isArray(objects)) return err(reply, 400, "Invalid data sent: missing 'objects'");
    if (objects.length > 100) return err(reply, 400, 'Object count exceeds limit for PATCH method.');
    const staged: any[] = [];
    for (const item of objects) {
      const { location_id, ...data } = (item ?? {}) as Params;
      const existing = location_id ? store.get('location', String(location_id)) : undefined;
      if (location_id && !existing) {
        return err(reply, 400, `Could not update: could not find location with given ID ${location_id} on the domain.`);
      }
      const r = applyLocation(store, p(req).domain, existing, data);
      if (typeof r === 'string') return err(reply, 400, r);
      staged.push(r);
    }
    for (const r of staged) store.replace('location', r.location_id, r);
    reply.code(202);
    return staged.map((r) => r.location_id);
  });
  app.get('/a/:domain/api/location/v2/:location_id/', async (req, reply) => {
    const l = store.get('location', p(req).location_id);
    return l ? locationV2(l, store) : err(reply, 404, 'Not found');
  });
  app.put('/a/:domain/api/location/v2/:location_id/', async (req, reply) => {
    const existing = store.get('location', p(req).location_id);
    if (!existing) return err(reply, 404, 'Not found');
    const r = applyLocation(store, p(req).domain, existing, (req.body ?? {}) as Params);
    if (typeof r === 'string') return err(reply, 400, r);
    store.replace('location', r.location_id, r);
    return locationV2(r, store);
  });
}

// ----------------------------------------------------------- Bulk form action

const ACTIONS = new Set(['archive', 'unarchive', 'delete']);
const publicJob = ({ domain: _d, ...job }: Record<string, any>) => job;

function registerBulkFormAction(app: FastifyInstance, store: DataStore) {
  // The job runs synchronously here, so a poll straight after creation already
  // reports `complete`; the creation response still says `pending`, as CommCare's does.
  app.post('/a/:domain/api/form/v1/bulk-action/', async (req, reply) => {
    const domain = (req.params as Params).domain as string;
    const body = req.body as Params;
    if (!body || typeof body !== 'object' || Array.isArray(body)) return err(reply, 400, 'Payload must be valid JSON');
    if (!ACTIONS.has(body.action)) return err(reply, 400, "'action' must be one of: archive, unarchive, delete");
    const ids = body.form_ids;
    if (!Array.isArray(ids) || !ids.length || ids.some((i) => typeof i !== 'string')) {
      return err(reply, 400, "'form_ids' must be a non-empty list of strings");
    }
    if (ids.length > 5000) return err(reply, 400, "'form_ids' cannot contain more than 5000 ids");
    const unique = [...new Set(ids as string[])];
    const skipped: Record<string, string[]> = {};
    const skip = (reason: string, id: string) => (skipped[reason] ??= []).push(id);
    let succeeded = 0;
    for (const id of unique) {
      const form = store.get('forms', id);
      if (!form) skip('not_found', id);
      else if (body.action === 'delete' && !form.archived) skip('not_archived', id);
      else if (body.action === 'delete') (store.destroy('forms', id), succeeded++);
      else (store.update('forms', id, { archived: body.action === 'archive' }), succeeded++);
    }
    const id = randomUUID().replace(/-/g, '');
    const t = now();
    const job = {
      id,
      domain,
      action: body.action,
      status: 'complete',
      requested_by: 'api-user@example.com',
      requested: unique.length,
      processed: unique.length,
      succeeded,
      skipped,
      created_at: t,
      started_at: t,
      completed_at: t,
    };
    store.create('bulk_form_jobs', id, job);
    reply.code(202);
    return {
      ...publicJob(job),
      status: 'pending',
      processed: 0,
      succeeded: 0,
      skipped: {},
      started_at: null,
      completed_at: null,
      status_url: `${origin(req)}/a/${domain}/api/form/v1/bulk-action/${id}/`,
      message: 'The job has been queued for processing. Poll status_url to track its progress and get the results.',
    };
  });
  app.get('/a/:domain/api/form/v1/bulk-action/:job_id/', async (req, reply) => {
    const { domain, job_id } = req.params as Params;
    const job = store.get('bulk_form_jobs', job_id);
    if (!job || job.domain !== domain) return err(reply, 404, `Job '${job_id}' not found`);
    return publicJob(job);
  });
}

export function registerCurrentApis(app: FastifyInstance, store: DataStore): void {
  registerCaseV2(app, store);
  registerLocations(app, store);
  registerBulkFormAction(app, store);
}
