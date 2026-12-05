import { randomUUID } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import type { MockSystemPlugin, SystemConfig } from '../types.js';
import type { DataStore } from '../../store.js';
import { seed } from './seed.js';
import { usage } from './usage.js';
import { guide } from './guide.js';

/**
 * OpenCRVS (civil-registration & vital-statistics Digital Public Good). The
 * opencrvs adaptor talks to three surfaces, all mounted here:
 *  - POST /graphql — legacy v1 search/query API (queryEvents). Returns
 *    `{ data: { searchEvents: { totalItems, results } } }`.
 *  - the v2 events REST API: POST /api/events/events creates an event,
 *    POST /api/events/events/:eventId/notify advances it, POST
 *    /api/events/events/search lists them (there is no GET collection route —
 *    search is the only way to enumerate events), GET
 *    /api/events/events/:eventId reads one back, and /api/events/locations
 *    and /api/events/administrative-areas list and edit the versioned place
 *    hierarchy (v2.1).
 *  - POST /notification — the country-config birth-notification hook.
 * Auth is a bearer JWT (accept-all here).
 *
 * Event records are stored as vendor `EventDocument`s: no top-level status or
 * registration number, just an ordered `actions[]`. Everything else the older
 * surfaces want (status, registration number, the flattened declaration) is
 * derived from that list by the helpers below, exactly as OpenCRVS derives its
 * own `EventIndex`.
 */

/** Action types that move an event's derived status, in the vendor's vocabulary. */
const STATUS_BY_ACTION: Record<string, string> = {
  CREATE: 'CREATED',
  NOTIFY: 'NOTIFIED',
  DECLARE: 'DECLARED',
  REGISTER: 'REGISTERED',
  ARCHIVE: 'ARCHIVED',
};

const actionsOf = (e: any): any[] => (Array.isArray(e?.actions) ? e.actions : []);

/** Latest status-bearing action wins — an EventDocument carries no status field. */
function statusOf(e: any): string {
  let status = 'CREATED';
  for (const a of actionsOf(e)) {
    const next = STATUS_BY_ACTION[a?.type];
    if (next) status = next;
  }
  return status;
}

/** The event's declaration: every action's partial declaration, merged in order. */
function declarationOf(e: any): Record<string, any> {
  const merged: Record<string, any> = {};
  for (const a of actionsOf(e)) Object.assign(merged, a?.declaration ?? {});
  return merged;
}

/** Find the last action of a given type (REGISTER carries the registration number). */
const lastAction = (e: any, type: string): any =>
  actionsOf(e).filter((a) => a?.type === type).slice(-1)[0];

/** The `legalStatuses.<STATUS>` entry an EventIndex exposes for a DECLARE/REGISTER. */
function legalStatus(action: any, extra: Record<string, any> = {}): Record<string, any> | null {
  if (!action) return null;
  return {
    createdAt: action.createdAt,
    createdBy: action.createdBy,
    createdAtLocation: action.createdAtLocation ?? null,
    createdByUserType: action.createdByUserType ?? null,
    createdByRole: action.createdByRole,
    acceptedAt: action.createdAt,
    ...extra,
  };
}

/** Project a stored EventDocument onto the flat `EventIndex` search returns. */
function toEventIndex(e: any): Record<string, any> {
  const actions = actionsOf(e);
  const declaration = declarationOf(e);
  const created = actions[0];
  const latest = actions[actions.length - 1];
  const registered = lastAction(e, 'REGISTER');
  const placeOfEvent = declaration['child.placeOfBirth'] ?? declaration['deceased.placeOfDeath'] ?? null;
  return {
    id: e.id,
    type: e.type,
    status: statusOf(e),
    legalStatuses: {
      DECLARED: legalStatus(lastAction(e, 'DECLARE')),
      REGISTERED: legalStatus(registered, { registrationNumber: registered?.registrationNumber ?? '' }),
    },
    createdAt: e.createdAt,
    dateOfEvent: declaration['child.dob'] ?? declaration['deceased.dod'] ?? null,
    placeOfEvent: typeof placeOfEvent === 'string' ? placeOfEvent : null,
    createdBy: created?.createdBy ?? '',
    createdByUserType: created?.createdByUserType ?? null,
    createdAtLocation: created?.createdAtLocation ?? null,
    updatedAt: e.updatedAt,
    updatedBy: latest?.createdBy ?? null,
    updatedByUserRole: latest?.createdByRole ?? null,
    updatedAtLocation: latest?.createdAtLocation ?? null,
    assignedTo: null,
    trackingId: e.trackingId,
    potentialDuplicates: [],
    flags: [],
    declaration,
  };
}

/** Render a stored name-object declaration field as a v1 GraphQL HumanName list. */
function toHumanNames(value: any): Array<Record<string, any>> | undefined {
  if (!value || typeof value !== 'object') return undefined;
  return [{ use: 'en', firstNames: value.firstname ?? '', familyName: value.surname ?? '' }];
}

/** Shape a stored event as a v1 GraphQL `searchEvents` result row. */
function toSearchResult(e: any): Record<string, any> {
  const declaration = declarationOf(e);
  const birth = e.type?.includes('birth');
  const registered = lastAction(e, 'REGISTER');
  return {
    __typename: birth ? 'BirthEventSearchSet' : 'DeathEventSearchSet',
    id: e.id,
    type: birth ? 'Birth' : 'Death',
    ...(birth
      ? { dateOfBirth: declaration['child.dob'], childName: toHumanNames(declaration['child.name']) }
      : { dateOfDeath: declaration['deceased.dod'], deceasedName: toHumanNames(declaration['deceased.name']) }),
    registration: {
      status: statusOf(e),
      trackingId: e.trackingId,
      registrationNumber: registered?.registrationNumber ?? null,
      registeredLocationId: registered?.createdAtLocation ?? null,
      contactNumber: null,
      duplicates: null,
      createdAt: e.createdAt,
      modifiedAt: e.updatedAt,
    },
  };
}

/** A fresh OpenCRVS-style tracking id: 7 uppercase alphanumerics. */
function newTrackingId(): string {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';
  let out = '';
  for (let i = 0; i < 7; i++) out += alphabet[Math.floor(Math.random() * alphabet.length)];
  return out;
}

/** Build an ActionDocument of `type` from a request body, as the API records it. */
function makeAction(type: string, body: Record<string, any>, at: string): Record<string, any> {
  return {
    id: randomUUID(),
    type,
    status: 'Accepted',
    transactionId: body.transactionId ?? randomUUID(),
    createdAt: at,
    createdBy: '0f9d2b57-4c83-41ae-9e36-8b1a7d5c204e',
    createdByRole: 'NATIONAL_SYSTEM_ADMIN',
    createdByUserType: 'system',
    createdAtLocation: body.createdAtLocation ?? null,
    declaration: body.declaration ?? body.data ?? {},
    ...(body.annotation === undefined ? {} : { annotation: body.annotation }),
  };
}

/** Does an EventIndex satisfy one `QueryExpression` clause of a search request? */
function matchesClause(index: Record<string, any>, clause: any): boolean {
  if (!clause || typeof clause !== 'object') return true;
  if (Array.isArray(clause.clauses)) {
    const results = clause.clauses.map((c: any) => matchesClause(index, c));
    return clause.type === 'or' ? results.some(Boolean) : results.every(Boolean);
  }
  if (clause.id !== undefined && clause.id !== index.id) return false;
  if (clause.eventType !== undefined && clause.eventType !== index.type) return false;
  if (clause.trackingId?.term !== undefined && clause.trackingId.term !== index.trackingId) return false;
  const status = clause.status;
  if (status?.type === 'exact' && status.term !== index.status) return false;
  if (status?.type === 'anyOf' && Array.isArray(status.terms) && !status.terms.includes(index.status)) return false;
  return true;
}

/** Today as an ISO date, the cut-off between versions in effect and pending ones. */
const today = (): string => new Date().toISOString().slice(0, 10);

/** A query value that may arrive repeated (`?ids=a&ids=b`) or comma-joined. */
function queryList(value: unknown): string[] | undefined {
  if (value === undefined) return undefined;
  return (Array.isArray(value) ? value : [value]).flatMap((v) => String(v).split(',')).filter(Boolean);
}

/** The version in effect today: the latest one whose effectiveFrom has passed. */
function currentVersion(versions: any[]): any {
  const due = versions.filter((v) => v.effectiveFrom <= today());
  return due.length ? due[due.length - 1] : versions[0];
}

/**
 * Project a stored versioned record onto the vendor's response object: the
 * identity fields, then name/externalId/status from the version in effect
 * today, then the whole history.
 */
function toVersioned(record: any): Record<string, any> {
  const { id, versions, ...identity } = record;
  const current = currentVersion(versions);
  return {
    id,
    name: current.name,
    externalId: current.externalId ?? null,
    ...identity,
    status: current.status,
    versions,
  };
}

/** A tRPC-style error body (`{ message, code, issues }`), as OpenCRVS returns. */
function trpcError(reply: any, status: number, code: string, message: string) {
  reply.code(status);
  return { message, code, issues: [] };
}

interface VersionedResource {
  base: string;
  collection: string;
  label: string;
  /** The non-versioned fields a create payload fixes for the record's lifetime. */
  identity: (body: Record<string, any>) => Record<string, any>;
  filter: (record: any, query: Record<string, any>) => boolean;
}

/**
 * The four routes OpenCRVS 2.1 serves for a versioned resource (locations and
 * administrative areas share one service implementation): list, create with a
 * single initial version, PUT to append a version, and DELETE to withdraw a
 * version that has not taken effect yet. The checks mirror
 * packages/events/src/service/locations/locations.ts: an update must quote the
 * latest versionId (optimistic concurrency, 409) and move effectiveFrom
 * forward (422); a withdraw needs a pending version and may not empty the
 * history (409).
 */
function versionedRoutes(app: FastifyInstance, store: DataStore, r: VersionedResource) {
  app.get(r.base, async (req) => {
    const q = (req.query ?? {}) as Record<string, any>;
    return store
      .list(r.collection)
      .filter((rec: any) => r.filter(rec, q))
      .map(toVersioned)
      .filter((rec) => {
        if (q.isActive !== undefined && (rec.status === 'active') !== (String(q.isActive) === 'true')) return false;
        if (q.externalId !== undefined && rec.externalId !== q.externalId) return false;
        return true;
      });
  });

  app.post(r.base, async (req, reply) => {
    const body = (req.body ?? {}) as Record<string, any>;
    if (typeof body.name !== 'string') return trpcError(reply, 400, 'BAD_REQUEST', 'name is required');
    const id = body.id ?? randomUUID();
    const existing = store.get(r.collection, id);
    if (existing !== undefined) return trpcError(reply, 409, 'CONFLICT', `${r.label} with id ${id} already exists`);
    const record = {
      id,
      ...r.identity(body),
      versions: [
        {
          versionId: body.versionId ?? randomUUID(),
          effectiveFrom: body.effectiveFrom ?? '0001-01-01',
          name: body.name,
          externalId: body.externalId ?? null,
          status: body.status ?? 'active',
        },
      ],
    };
    store.create(r.collection, id, record);
    reply.code(200);
    return toVersioned(record);
  });

  app.put(`${r.base}/:id`, async (req, reply) => {
    const id = String((req.params as Record<string, any>).id);
    const existing = store.get(r.collection, id) as any;
    if (existing === undefined) return trpcError(reply, 404, 'NOT_FOUND', `${r.label} with id ${id} not found`);
    const body = (req.body ?? {}) as Record<string, any>;
    const versions: any[] = existing.versions;
    const last = versions[versions.length - 1];
    const next = {
      versionId: body.versionId ?? randomUUID(),
      effectiveFrom: body.effectiveFrom ?? today(),
      name: body.name,
      externalId: body.externalId ?? null,
      status: body.status,
    };
    // Idempotent replay: the same append sent again returns the record unchanged.
    const replay = versions.find((v) => v.effectiveFrom === next.effectiveFrom);
    if (replay && replay.name === next.name && replay.externalId === next.externalId && replay.status === next.status) {
      return toVersioned(existing);
    }
    if (body.lastVersionId !== last.versionId) {
      return trpcError(reply, 409, 'CONFLICT', `${r.label} was modified by another request — refresh and retry`);
    }
    if (next.effectiveFrom <= last.effectiveFrom) {
      return trpcError(reply, 422, 'UNPROCESSABLE_CONTENT', `effectiveFrom ${next.effectiveFrom} must be later than the latest version's effectiveFrom ${last.effectiveFrom}`);
    }
    const updated = { ...existing, versions: [...versions, next] };
    store.replace(r.collection, id, updated);
    return toVersioned(updated);
  });

  app.delete(`${r.base}/:id/versions/:versionId`, async (req, reply) => {
    const { id, versionId } = req.params as Record<string, string>;
    const existing = store.get(r.collection, id) as any;
    if (existing === undefined) return trpcError(reply, 404, 'NOT_FOUND', `${r.label} with id ${id} not found`);
    const versions: any[] = existing.versions;
    const target = versions.find((v) => v.versionId === versionId);
    if (!target) return trpcError(reply, 404, 'NOT_FOUND', `${r.label} with id ${id} has no version ${versionId}`);
    if (versions.length === 1) {
      return trpcError(reply, 409, 'CONFLICT', `${r.label} with id ${id} has only one version — withdrawing it would leave none`);
    }
    if (target.effectiveFrom <= today()) {
      return trpcError(reply, 409, 'CONFLICT', `Version ${versionId} is already in effect and can no longer be withdrawn`);
    }
    const updated = { ...existing, versions: versions.filter((v) => v.versionId !== versionId) };
    store.replace(r.collection, id, updated);
    return toVersioned(updated);
  });
}

const plugin: MockSystemPlugin = {
  name: 'opencrvs',
  credential: {
    type: 'oauth',
    fields: [
      // `domain` is a bare host[:port], not a URL: the adaptor builds its own
      // per-service hosts from it (`https://<service>.<domain>`), so a scheme
      // or mount path here would land inside the derived hostname. See the
      // 'host' CredentialFieldRole and README's "Local network aliasing".
      { name: 'domain', role: 'host' },
      { name: 'clientId', role: 'secret', secret: { charset: 'hex', length: 24 } },
      { name: 'clientSecret', role: 'secret', secret: { charset: 'hex', length: 32 } },
    ],
  },
  // The v2 adaptor calls four hosts derived from `domain`: `auth.<domain>` for
  // the token exchange, and `gateway.` / `register.` / `countryconfig.` for the
  // REST + GraphQL surfaces below (all served by the same routes regardless of
  // which alias they arrive on). Only the local test-harness alias-proxy acts
  // on this — see README's "Local network aliasing".
  hostAliases: ['auth.{host}', 'gateway.{host}', 'register.{host}', 'countryconfig.{host}'],

  usage,
  guide,

  async overrides(app: FastifyInstance, store: DataStore, _config: SystemConfig) {
    // --- OAuth token exchange (auth.<domain>/token) ---
    // The mock never validates clientId/clientSecret, matching every other
    // credential here — it just mints a token so the adaptor's own request
    // pipeline (which requires an access_token before calling anything else)
    // can proceed.
    app.post('/token', async (_req, reply) => {
      reply.code(200);
      return { access_token: randomUUID(), token_type: 'bearer', expires_in: 3600 };
    });

    // --- GraphQL (queryEvents / searchEvents) ---
    app.post('/graphql', async (req) => {
      const body = (req.body ?? {}) as Record<string, any>;
      const query = typeof body.query === 'string' ? body.query : '';
      const events = store.list('events');
      if (query.includes('searchEvents') || query.includes('searchEventsById') || !query) {
        return {
          data: {
            searchEvents: {
              totalItems: events.length,
              results: events.map(toSearchResult),
            },
          },
        };
      }
      if (query.includes('fetchRegistration') || query.includes('fetchBirthRegistration')) {
        const id = body.variables?.id;
        const found = id ? store.get('events', String(id)) : undefined;
        return { data: { fetchRegistration: found ?? null } };
      }
      // Unknown query: echo an empty data object so the adaptor doesn't error.
      return { data: {} };
    });

    // --- Events REST API v2 ---
    // Note there is deliberately no `GET /api/events/events`: OpenCRVS has no
    // collection route, events are enumerated through the search endpoint below.

    // POST /api/events/events/search — the only way to list events. Returns
    // `{ results: EventIndex[], total }`, honouring the query's clauses plus
    // limit/offset.
    app.post('/api/events/events/search', async (req) => {
      const body = (req.body ?? {}) as Record<string, any>;
      const indexes = store.list('events').map(toEventIndex);
      const matched = body.query ? indexes.filter((i) => matchesClause(i, body.query)) : indexes;
      const offset = Number(body.offset ?? 0);
      const limit = Number(body.limit ?? 100);
      return { results: matched.slice(offset, offset + limit), total: matched.length };
    });

    app.get('/api/events/events/:eventId', async (req, reply) => {
      const id = String((req.params as Record<string, any>).eventId);
      const found = store.get('events', id);
      if (found === undefined) {
        reply.code(404);
        return { message: 'Event not found' };
      }
      return found;
    });

    app.post('/api/events/events', async (req, reply) => {
      const body = (req.body ?? {}) as Record<string, any>;
      const id = randomUUID();
      const now = new Date().toISOString();
      const event = {
        id,
        type: body.type ?? 'v2.birth',
        createdAt: now,
        updatedAt: now,
        trackingId: newTrackingId(),
        actions: [makeAction('CREATE', body, now)],
      };
      store.create('events', id, event);
      reply.code(200);
      return event;
    });

    // POST /api/events/events/:eventId/notify — advance an event (notifyEvent).
    app.post('/api/events/events/:eventId/notify', async (req, reply) => {
      const id = String((req.params as Record<string, any>).eventId);
      const existing = store.get('events', id);
      if (existing === undefined) {
        reply.code(404);
        return { message: 'Event not found' };
      }
      const body = (req.body ?? {}) as Record<string, any>;
      const now = new Date().toISOString();
      const updated = {
        ...existing,
        updatedAt: now,
        actions: [...actionsOf(existing), makeAction('NOTIFY', body, now)],
      };
      store.replace('events', id, updated);
      reply.code(200);
      return updated;
    });

    // --- Locations and administrative areas (events service, v2.1) ---
    // Both are versioned (see versionedRoutes below). GET /api/events/locations
    // is also what the adaptor's getLocations() calls on the countryconfig host.
    versionedRoutes(app, store, {
      base: '/api/events/locations',
      collection: 'locations',
      label: 'Location',
      identity: (body) => ({ administrativeAreaId: body.administrativeAreaId ?? null, locationType: body.locationType ?? null }),
      filter: (record, q) => {
        const ids = queryList(q.locationIds);
        if (ids && !ids.includes(record.id)) return false;
        if (q.locationType !== undefined && record.locationType !== q.locationType) return false;
        return true;
      },
    });
    versionedRoutes(app, store, {
      base: '/api/events/administrative-areas',
      collection: 'administrativeAreas',
      label: 'Administrative area',
      identity: (body) => ({ parentId: body.parentId ?? null }),
      filter: (record, q) => {
        const ids = queryList(q.ids);
        return !ids || ids.includes(record.id);
      },
    });

    // --- Birth notification hook (createBirthNotification / submitBirthNotification) ---
    app.post('/notification', async (req, reply) => {
      const body = (req.body ?? {}) as Record<string, any>;
      const id = randomUUID();
      store.create('notifications', id, { id, receivedAt: new Date().toISOString(), payload: body });
      reply.code(201);
      return { id, status: 'received' };
    });
  },

  seed,
};

export default plugin;
