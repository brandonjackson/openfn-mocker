import { randomUUID } from 'node:crypto';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { DataStore } from '../../store.js';
import { naive } from './seed.js';

/**
 * Two of CommCare's current APIs, reached by the adaptor's `http.*` functions:
 *
 *   - Location API v2   location/v2/ (list, create, bulk PATCH), location/v2/{id}/
 *   - Bulk form action  form/v1/bulk-action/ (archive / unarchive / delete jobs)
 *
 * Locations share one record with the v1 serializer in data-api.ts.
 */

type Params = Record<string, any>;

const now = () => new Date().toISOString();
const err = (reply: FastifyReply, status: number, error: string) => {
  reply.code(status);
  return { error };
};
const origin = (req: FastifyRequest) => `${req.protocol}://${req.headers.host ?? 'localhost'}`;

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
  const t = naive(now());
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
    const link = (o: number) => `?limit=${limit}&offset=${o}`;
    return {
      meta: {
        limit,
        offset,
        total_count: all.length,
        next: offset + limit < all.length ? link(offset + limit) : null,
        previous: offset >= limit ? link(offset - limit) : null,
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
    if (l) return locationV2(l, store);
    reply.code(404).type('text/html; charset=utf-8');
    return '';
  });
  app.put('/a/:domain/api/location/v2/:location_id/', async (req, reply) => {
    const existing = store.get('location', p(req).location_id);
    if (!existing) return err(reply, 400, `Could not update: could not find location with given ID ${p(req).location_id} on the domain.`);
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
  registerLocations(app, store);
  registerBulkFormAction(app, store);
}
