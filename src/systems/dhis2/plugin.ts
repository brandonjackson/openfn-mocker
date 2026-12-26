import type { FastifyInstance, FastifyRequest, FastifyReply } from 'fastify';
import type { MockSystemPlugin, SystemConfig } from '../types.js';
import type { DataStore } from '../../store.js';
import { seed, genUid } from './seed.js';
import { usage } from './usage.js';
import { guide } from './guide.js';
import { listEnvelope, selectFields, type Query } from './query.js';
import { matchService, notFound, services, type Service } from './services.js';

/**
 * DHIS2 (Basic auth, credential field hostUrl).
 *
 * DHIS2's Web API is not plain CRUD: list responses carry a `pager` plus a
 * resource-typed array, tracker POSTs return an ImportSummary envelope, and
 * /api/metadata ingests a bundle of collections. So this plugin registers
 * custom handlers rather than leaning on registerCrud. Auth is accept-all
 * (handled by createSystemServer).
 */

/** id field carried inside a record, per collection. */
const ID_FIELD: Record<string, string> = {
  organisationUnits: 'id',
  dataElements: 'id',
  programs: 'id',
  trackedEntityTypes: 'id',
  trackedEntityInstances: 'trackedEntityInstance',
  events: 'event',
  enrollments: 'enrollment',
  dataValueSets: 'id',
};

/** Standard DHIS2 ImportSummary response for a single created object. */
function importSummary(reference: string, counted: 'imported' | 'updated' = 'imported'): any {
  return {
    httpStatus: 'OK',
    httpStatusCode: 200,
    status: 'OK',
    response: {
      responseType: 'ImportSummary',
      status: 'SUCCESS',
      importCount: { imported: 0, updated: 0, ignored: 0, deleted: 0, [counted]: 1 },
      reference,
    },
  };
}

/**
 * The deprecated (pre-2.41) tracker resources. DHIS2 2.40 and earlier serve
 * these at /api/{resource}; 2.41 removed them in favour of /api/tracker. Their
 * writes answer with ImportSummaries, not the ObjectReport metadata writes use.
 */
const LEGACY_TRACKER = new Set(['trackedEntityInstances', 'events', 'enrollments']);

/** Java class DHIS2 reports as `klass` in an ObjectReport, per metadata collection. */
const KLASS: Record<string, string> = {
  organisationUnits: 'org.hisp.dhis.organisationunit.OrganisationUnit',
  dataElements: 'org.hisp.dhis.dataelement.DataElement',
  programs: 'org.hisp.dhis.program.Program',
  programStages: 'org.hisp.dhis.program.ProgramStage',
  trackedEntityTypes: 'org.hisp.dhis.trackedentity.TrackedEntityType',
  trackedEntityAttributes: 'org.hisp.dhis.trackedentity.TrackedEntityAttribute',
  dataSets: 'org.hisp.dhis.dataset.DataSet',
  optionSets: 'org.hisp.dhis.option.OptionSet',
  options: 'org.hisp.dhis.option.Option',
  organisationUnitGroups: 'org.hisp.dhis.organisationunit.OrganisationUnitGroup',
  organisationUnitGroupSets: 'org.hisp.dhis.organisationunit.OrganisationUnitGroupSet',
  organisationUnitLevels: 'org.hisp.dhis.organisationunit.OrganisationUnitLevel',
  dataElementGroups: 'org.hisp.dhis.dataelement.DataElementGroup',
  indicatorGroups: 'org.hisp.dhis.indicator.IndicatorGroup',
  indicatorTypes: 'org.hisp.dhis.indicator.IndicatorType',
  categories: 'org.hisp.dhis.category.Category',
  categoryCombos: 'org.hisp.dhis.category.CategoryCombo',
  categoryOptions: 'org.hisp.dhis.category.CategoryOption',
  categoryOptionCombos: 'org.hisp.dhis.category.CategoryOptionCombo',
  programIndicators: 'org.hisp.dhis.program.ProgramIndicator',
  programRules: 'org.hisp.dhis.programrule.ProgramRule',
  relationshipTypes: 'org.hisp.dhis.relationship.RelationshipType',
  userGroups: 'org.hisp.dhis.user.UserGroup',
  userRoles: 'org.hisp.dhis.user.UserRole',
  validationRules: 'org.hisp.dhis.validation.ValidationRule',
  legendSets: 'org.hisp.dhis.legend.LegendSet',
};

const klassOf = (collection: string): string => {
  if (KLASS[collection]) return KLASS[collection];
  const singular = collection.replace(/s$/, '');
  return `org.hisp.dhis.${singular.toLowerCase()}.${singular[0]?.toUpperCase() ?? ''}${singular.slice(1)}`;
};

/**
 * A metadata write's WebMessage (WebMessageUtils.objectReport). A create
 * answers 201 Created (AbstractCrudController.postObject sets it, and
 * WebMessageControllerAdvice copies it onto the response); update, patch and
 * delete answer 200. `errorCode` is absent: DHIS2 only sets it on errors and
 * serialises with NON_NULL.
 */
function objectReport(collection: string, uid: string, created = false): Record<string, any> {
  return {
    httpStatus: created ? 'Created' : 'OK',
    httpStatusCode: created ? 201 : 200,
    status: 'OK',
    response: { responseType: 'ObjectReport', uid, klass: klassOf(collection), errorReports: [] },
  };
}

/**
 * A legacy tracker import's WebMessage (WebMessageUtils.importSummaries): one
 * ImportSummary per imported object, wrapped in ImportSummaries with the
 * totals. 2.40's EnrollmentController answers 201; the TEI and event
 * controllers answer 200.
 */
function importSummaries(
  collection: string,
  uids: string[],
  baseUrl: string
): { code: number; body: Record<string, any> } {
  const code = collection === 'enrollments' ? 201 : 200;
  return {
    code,
    body: {
      httpStatus: code === 201 ? 'Created' : 'OK',
      httpStatusCode: code,
      status: 'OK',
      message: 'Import was successful.',
      response: {
        responseType: 'ImportSummaries',
        status: 'SUCCESS',
        imported: uids.length,
        updated: 0,
        deleted: 0,
        ignored: 0,
        total: uids.length,
        importSummaries: uids.map((uid) => ({
          responseType: 'ImportSummary',
          status: 'SUCCESS',
          importCount: { imported: 1, updated: 0, ignored: 0, deleted: 0 },
          reference: uid,
          href: `${baseUrl}/api/${collection}/${uid}`,
        })),
      },
    },
  };
}

/** 'dataElements' -> 'DataElement', as DHIS2 names a type in its messages. */
const typeName = (collection: string): string => klassOf(collection).split('.').pop() ?? collection;

const notSupported = (reply: FastifyReply, method: string) => {
  reply.code(405);
  return {
    httpStatus: 'Method Not Allowed',
    httpStatusCode: 405,
    status: 'ERROR',
    message: `Request method '${method}' is not supported`,
  };
};

/** Apply an RFC 6902 JSON Patch (the body DHIS2's PATCH /api/{type}/{uid} takes) to a record. */
function applyJsonPatch(record: Record<string, any>, ops: any[]): Record<string, any> {
  const out = JSON.parse(JSON.stringify(record));
  for (const op of ops) {
    if (!op || typeof op !== 'object' || typeof op.path !== 'string') continue;
    const keys = op.path.split('/').slice(1).map((k: string) => k.replace(/~1/g, '/').replace(/~0/g, '~'));
    if (keys.length === 0) continue;
    let target: any = out;
    for (const k of keys.slice(0, -1)) {
      if (target[k] === undefined || target[k] === null) target[k] = {};
      target = target[k];
    }
    const last = keys[keys.length - 1];
    if (op.op === 'remove') {
      if (Array.isArray(target)) target.splice(Number(last), 1);
      else delete target[last];
    } else if (op.op === 'add' || op.op === 'replace') {
      if (Array.isArray(target) && last === '-') target.push(op.value);
      else target[last] = op.value;
    }
  }
  return out;
}

/**
 * POST /api/metadata: ingest a bundle of collections. DHIS2 wraps the
 * ImportReport (stats + one typeReport per object type) in a WebMessage.
 */
function importMetadata(store: DataStore, body: unknown): Record<string, any> {
  const stats = () => ({ created: 0, updated: 0, deleted: 0, ignored: 0, total: 0 });
  const totals = stats();
  const typeReports: any[] = [];
  for (const [key, value] of Object.entries((body ?? {}) as Record<string, any>)) {
    if (!Array.isArray(value)) continue;
    const idField = ID_FIELD[key] ?? 'id';
    const klass = klassOf(key);
    const own = stats();
    const objectReports = value.map((item, index) => {
      const obj: Record<string, any> = item && typeof item === 'object' ? item : {};
      const existing = obj[idField];
      const uid = existing != null && String(existing).length > 0 ? String(existing) : genUid();
      const outcome = store.get(key, uid) === undefined ? 'created' : 'updated';
      for (const s of [own, totals]) {
        s[outcome]++;
        s.total++;
      }
      store.create(key, uid, { ...obj, [idField]: uid });
      return { klass, index, uid, errorReports: [] };
    });
    typeReports.push({ klass, stats: own, objectReports });
  }
  return {
    httpStatus: 'OK',
    httpStatusCode: 200,
    status: 'OK',
    response: { responseType: 'ImportReport', status: 'OK', stats: totals, typeReports },
  };
}

const plugin: MockSystemPlugin = {
  name: 'dhis2',
  // DHIS2 uses HTTP Basic auth; reject requests with no credentials.
  auth: { required: true, schemes: ['basic'] },
  // OpenFn credential shape (what a user pastes into OpenFn); the sandbox reads
  // this to visualise + generate suggestions. The mock validates presence, not value.
  credential: {
    type: 'userpass',
    authHeader: { scheme: 'basic', userField: 'username', passField: 'password' },
    fields: [
      { name: 'hostUrl', role: 'url' },
      { name: 'username', role: 'username', value: 'admin' },
      { name: 'password', role: 'secret', secret: { charset: 'alnum', length: 16 } },
    ],
  },

  usage,
  guide,

  async overrides(app: FastifyInstance, store: DataStore, config: SystemConfig) {
    const baseUrl = `http://localhost:${config.port}`;

    // Everything that is not plain metadata CRUD, each at its own /api route.
    // The /api/* wildcard below serves the same table behind /api/{version}/.
    const table: Service[] = [
      ...services(store, config, baseUrl),
      { method: 'POST', path: '/metadata', handler: ({ body }) => importMetadata(store, body) },
    ];
    for (const { method, path, handler } of table) {
      app.route({
        method,
        url: `/api${path}`,
        handler: async (req, reply) =>
          handler({ params: req.params as Record<string, string>, query: (req.query ?? {}) as Query, body: req.body }, reply),
      });
    }

    /** Create one metadata object: store it and answer 201 + Location + ObjectReport. */
    const createMetadata = (collection: string, body: any, reply: FastifyReply) => {
      const obj = body && typeof body === 'object' && !Array.isArray(body) ? body : {};
      const existing = obj.id;
      const uid = existing != null && String(existing).length > 0 ? String(existing) : genUid();
      store.create(collection, uid, { ...obj, id: uid });
      reply.code(201);
      reply.header('Location', `${baseUrl}/api/${collection}/${uid}`);
      return objectReport(collection, uid, true);
    };

    /**
     * Legacy tracker import (2.40 and earlier): a single object, or a bulk
     * `{ "<collection>": [...] }` payload, answered with ImportSummaries.
     */
    const importLegacyTracker = (collection: string, body: any, reply: FastifyReply) => {
      const idField = ID_FIELD[collection] ?? 'id';
      const obj = body && typeof body === 'object' ? body : {};
      const items: any[] = Array.isArray(obj[collection]) ? obj[collection] : [obj];
      const uids = items.map((item) => {
        const o = item && typeof item === 'object' && !Array.isArray(item) ? item : {};
        const existing = o[idField];
        const uid = existing != null && String(existing).length > 0 ? String(existing) : genUid();
        store.create(collection, uid, { ...o, [idField]: uid });
        return uid;
      });
      const { code, body: out } = importSummaries(collection, uids, baseUrl);
      reply.code(code);
      if (uids.length === 1) reply.header('Location', `${baseUrl}/api/${collection}/${uids[0]}`);
      return out;
    };

    /** A collection's records; org units also take `level=` (OrganisationUnitController). */
    const recordsOf = (collection: string, query: Query): any[] =>
      collection === 'organisationUnits' && query.level !== undefined
        ? store.list(collection, (o) => String(o.level) === String(query.level))
        : store.list(collection);

    // Metadata resources: list + single-by-uid.
    const metaResources = ['organisationUnits', 'dataElements', 'programs', 'trackedEntityTypes'];
    for (const res of metaResources) {
      app.get(`/api/${res}`, async (req: FastifyRequest) => {
        return listEnvelope(res, recordsOf(res, (req.query ?? {}) as Query), (req.query ?? {}) as Query, `${baseUrl}/api/${res}`);
      });
      app.get(`/api/${res}/:id`, async (req: FastifyRequest, reply) => {
        const id = (req.params as Record<string, any>).id;
        const item = store.get(res, id);
        if (item === undefined) return notFound(reply, typeName(res), id);
        return selectFields(item, (req.query ?? {}) as Record<string, any>, false);
      });
    }

    // Tracker collections: list envelope + import POST.
    const trackerResources = ['trackedEntityInstances', 'events', 'enrollments'];
    for (const res of trackerResources) {
      app.get(`/api/${res}`, async (req: FastifyRequest) => {
        return listEnvelope(res, store.list(res), (req.query ?? {}) as Query, `${baseUrl}/api/${res}`, true);
      });
    }

    // Legacy tracker imports (ImportSummaries) and metadata creates (ObjectReport).
    for (const res of LEGACY_TRACKER) {
      app.post(`/api/${res}`, async (req: FastifyRequest, reply) => importLegacyTracker(res, req.body, reply));
    }

    // ---------------------------------------------------------------------
    // Generic /api/** layer for the modern (generic) dhis2 adaptor.
    //
    // The adaptor routes everything through /api[/{version}]/{path}, so this
    // wildcard covers: an optional numeric version segment, the new Tracker API
    // (POST/GET /api/tracker), analytics, schemas, resourceTypes, and classic
    // CRUD for ANY resourceType. The specific routes above take priority (static
    // beats wildcard), so seeded resources and the existing tests are unaffected;
    // this only handles versioned paths and endpoints not covered above.
    // ---------------------------------------------------------------------

    /** Wildcard path -> segments, stripping a trailing `.json` and a leading numeric version. */
    const apiSegments = (req: FastifyRequest): string[] => {
      let segs = String((req.params as Record<string, any>)['*'] ?? '')
        .split('?')[0]
        .split('/')
        .filter(Boolean);
      if (segs.length && /^\d+$/.test(segs[0])) segs = segs.slice(1); // /api/{version}/...
      if (segs.length) segs[segs.length - 1] = segs[segs.length - 1].replace(/\.json$/, '');
      return segs;
    };

    /** GET /api/{resourceType}[/{uid}[/{property}]] for any metadata (or legacy tracker) resource. */
    const readResource = ([collection, id, property]: string[], query: Query, reply: FastifyReply) => {
      const url = `${baseUrl}/api/${collection}`;
      const legacy = LEGACY_TRACKER.has(collection);
      if (id === undefined) return listEnvelope(collection, recordsOf(collection, query), query, url, legacy);
      const item = store.get(collection, id);
      if (item === undefined) return notFound(reply, typeName(collection), id);
      // A collection property on its own (/api/optionSets/{uid}/options) comes
      // back unpaged and, unlike the same property inline, with whole objects.
      if (property !== undefined) {
        const refs = item[property];
        if (refs === undefined) return { [property]: [] };
        const whole = (ref: any) => store.get(property, ref?.id) ?? ref;
        return { [property]: selectFields(Array.isArray(refs) ? refs.map(whole) : whole(refs), query, false) };
      }
      return legacy && query.fields === undefined ? item : selectFields(item, query, false);
    };

    // Metadata reads and creates for every resource type without its own route.
    // The pattern keeps a version number (/api/43/...) out: that is the wildcard's.
    const COLLECTION = ':collection(^[A-Za-z]+$)';
    for (const path of ['', '/:id', '/:id/:property']) {
      app.get(`/api/${COLLECTION}${path}`, async (req: FastifyRequest, reply) => {
        const { collection, id, property } = req.params as Record<string, string>;
        return readResource([collection, id, property], (req.query ?? {}) as Query, reply);
      });
    }
    app.post(`/api/${COLLECTION}`, async (req: FastifyRequest, reply) =>
      createMetadata((req.params as Record<string, string>).collection, req.body, reply)
    );

    /** Look a versioned path up in the services table and run it. */
    const callService = (method: string, segs: string[], req: FastifyRequest, reply: FastifyReply) => {
      const hit = matchService(table, method, segs);
      return hit && { result: hit.service.handler({ params: hit.params, query: (req.query ?? {}) as Query, body: req.body }, reply) };
    };

    // GET /api/{version}/... (and paths with a .json suffix).
    app.get('/api/*', async (req: FastifyRequest, reply) => {
      const segs = apiSegments(req);
      if (segs.length === 0) return {};
      const service = callService('GET', segs, req, reply);
      return service ? service.result : readResource(segs, (req.query ?? {}) as Query, reply);
    });

    // POST /api/{version}/...
    app.post('/api/*', async (req: FastifyRequest, reply) => {
      const segs = apiSegments(req);
      const service = callService('POST', segs, req, reply);
      if (service) return service.result;
      if (segs.length !== 1) return notSupported(reply, 'POST');
      if (LEGACY_TRACKER.has(segs[0])) return importLegacyTracker(segs[0], req.body, reply);
      return createMetadata(segs[0], req.body, reply);
    });

    // PUT /api/{resourceType}/{id} — full update.
    app.put('/api/*', async (req: FastifyRequest, reply) => {
      const segs = apiSegments(req);
      const service = callService('PUT', segs, req, reply);
      if (service) return service.result;
      if (segs.length !== 2) return notSupported(reply, 'PUT');
      const [head, id] = segs;
      const idField = ID_FIELD[head] ?? 'id';
      const body = (req.body ?? {}) as Record<string, any>;
      // Legacy tracker updates answer with an ImportSummary (2.40 controllers).
      if (LEGACY_TRACKER.has(head)) {
        store.replace(head, id, { ...body, [idField]: id });
        reply.code(200);
        return importSummary(id, 'updated');
      }
      // A metadata PUT updates an existing object (AbstractCrudController
      // .putJsonObject looks it up first, so an unknown uid is a 404).
      if (store.get(head, id) === undefined) return notFound(reply, typeName(head), id);
      store.replace(head, id, { ...body, [idField]: id });
      reply.code(200);
      return objectReport(head, id);
    });

    // PATCH /api/{resourceType}/{id} — partial update (http.patch). DHIS2 takes
    // an RFC 6902 JSON Patch array (application/json-patch+json); a plain
    // object body is merged too, since the adaptor's http.patch sends one.
    app.patch('/api/*', async (req: FastifyRequest, reply) => {
      const segs = apiSegments(req);
      if (segs.length !== 2) return notSupported(reply, 'PATCH');
      const [head, id] = segs;
      const current = store.get(head, id);
      if (current === undefined) return notFound(reply, typeName(head), id);
      const body = req.body ?? {};
      if (Array.isArray(body)) {
        const idField = ID_FIELD[head] ?? 'id';
        store.replace(head, id, { ...applyJsonPatch(current, body), [idField]: id });
      } else {
        store.update(head, id, body as Record<string, any>);
      }
      reply.code(200);
      return objectReport(head, id);
    });

    // DELETE /api/{resourceType}/{id}. Tracker objects have no such route: the
    // adaptor's destroy() sends them to POST /api/tracker?importStrategy=DELETE.
    app.delete('/api/*', async (req: FastifyRequest, reply) => {
      const segs = apiSegments(req);
      const service = callService('DELETE', segs, req, reply);
      if (service) return service.result;
      if (segs.length !== 2) return notSupported(reply, 'DELETE');
      const [head, id] = segs;
      if (!store.destroy(head, id)) return notFound(reply, typeName(head), id);
      reply.code(200);
      if (LEGACY_TRACKER.has(head)) {
        // 2.40's legacy tracker controllers answer a delete with an ImportSummary.
        return {
          httpStatus: 'OK',
          httpStatusCode: 200,
          status: 'OK',
          message: 'Import was successful.',
          response: {
            responseType: 'ImportSummary',
            status: 'SUCCESS',
            importCount: { imported: 0, updated: 0, ignored: 0, deleted: 1 },
            reference: id,
          },
        };
      }
      return objectReport(head, id);
    });
  },

  seed,
};

export default plugin;
