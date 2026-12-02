import { randomUUID } from 'node:crypto';
import type { FastifyInstance, FastifyRequest, FastifyReply } from 'fastify';
import type { MockSystemPlugin, SystemConfig } from '../types.js';
import type { DataStore } from '../../store.js';
import { seed } from './seed.js';
import { usage } from './usage.js';
import { guide } from './guide.js';

/**
 * OpenMRS (port 4012) — a REST + FHIR R4 hybrid.
 *
 * The OpenFn openmrs adaptor is a GENERIC REST wrapper: get/create/update/upsert/
 * destroy take a resource path (e.g. 'patient', 'patient/{uuid}',
 * 'patient/{uuid}/identifier') and prepend /ws/rest/v1/. Updates are POST-to-uuid
 * (not PATCH), delete is DELETE (?purge for hard delete), lists are the
 * { results, links } envelope with ?v=ref|default|full and ?q= search plus
 * startIndex/limit pagination. Because any resource name is valid, the REST API
 * is served by a single wildcard dispatcher (avoids router static-vs-param
 * backtracking) rather than a fixed route table. The fhir.* namespace
 * (fhir.get) reads /ws/fhir2/R4/{type} and returns paged searchset Bundles,
 * following their `_getpages` links; the generic http.* functions reach the
 * rest of the FHIR2 module (create, update, patch, delete, $everything,
 * $lastn). The FHIR Patients/Encounters/Observations are seeded from the same
 * records as their REST counterparts (see seed.ts) so the representations
 * stay in sync.
 */

function restNotFound(): Record<string, any> {
  return {
    error: {
      message: 'The requested resource was not found',
      code: 'notFound',
      detail: '',
    },
  };
}

function fhirOperationOutcome(diagnostics: string, code = 'not-found'): Record<string, any> {
  return {
    resourceType: 'OperationOutcome',
    issue: [{ severity: 'error', code, diagnostics }],
  };
}

/**
 * The FHIR resource types this mock serves, with the search parameters the
 * FHIR2 module accepts for each (its CapabilityStatement, as transcribed into
 * the openmrs spec in openfn-api-specs). A parameter outside the list is a 400
 * on the real server, so it is one here; those the mock does not implement as
 * a filter are accepted and ignored.
 */
const FHIR_TYPES: Record<string, { collection: string; params: string[]; operations?: string[] }> = {
  Patient: {
    collection: 'fhir_patient',
    params: ['_has', '_id', '_lastUpdated', 'address-city', 'address-country', 'address-postalcode', 'address-state', 'birthdate', 'death-date', 'deceased', 'family', 'gender', 'given', 'identifier', 'name'],
    operations: ['everything'],
  },
  Encounter: {
    collection: 'fhir_encounter',
    params: ['_has', '_id', '_lastUpdated', '_tag', 'date', 'location', 'participant', 'patient', 'subject', 'type'],
  },
  Observation: {
    collection: 'fhir_observation',
    params: ['_id', '_lastUpdated', 'category', 'code', 'date', 'encounter', 'has-member', 'patient', 'subject', 'value-concept', 'value-date', 'value-quantity', 'value-string'],
    operations: ['lastn'],
  },
  Condition: {
    collection: 'fhir_condition',
    params: ['_id', '_lastUpdated', 'category', 'clinical-status', 'code', 'onset-age', 'onset-date', 'patient', 'recorded-date', 'subject'],
  },
};
const FHIR_PARAM_TYPES: Record<string, string> = {
  _id: 'token', _lastUpdated: 'date', _tag: 'token', birthdate: 'date', 'death-date': 'date', deceased: 'token', gender: 'token',
  identifier: 'token', date: 'date', location: 'reference', participant: 'reference', patient: 'reference', subject: 'reference',
  type: 'token', category: 'token', code: 'token', encounter: 'reference', 'has-member': 'reference', 'value-concept': 'token',
  'value-date': 'date', 'value-quantity': 'quantity', 'clinical-status': 'token', 'onset-age': 'quantity', 'onset-date': 'date',
  'recorded-date': 'date',
};
/** Result parameters HAPI handles itself, valid on every search. */
const FHIR_CONTROL_PARAMS = ['_count', '_sort', '_include', '_revinclude', '_summary', '_elements', '_format', '_pretty', '_total', '_query'];
const FHIR_LASTN_PARAMS = ['max', 'subject', 'patient', 'category', 'code'];
/** The module's fhir2.paging.default / fhir2.paging.maximum. */
const FHIR_DEFAULT_PAGE = 10;
const FHIR_MAX_PAGE = 100;

/** A search the paging links can run again: `_getpages` is this, base64url-encoded. */
interface FhirSearch {
  type: string;
  query: Record<string, string>;
  op?: 'everything' | 'lastn';
  id?: string;
}

/** `Patient/abc` -> `abc`. */
function refId(reference: unknown): string {
  return String(reference ?? '').split('/').pop() ?? '';
}

/** A token (`[system|]code`) against a list of { system, code|value } things. */
function tokenMatches(token: string, things: Array<{ system?: string; code?: string; value?: string }>): boolean {
  return token.split(',').some((t) => {
    const [system, code] = t.includes('|') ? t.split('|') : [undefined, t];
    return things.some((x) => (x.code ?? x.value) === code && (system === undefined || system === '' || x.system === system));
  });
}

/** A date parameter with an optional eq/ge/gt/le/lt prefix against an ISO date. */
function dateMatches(param: string, actual: unknown): boolean {
  if (typeof actual !== 'string') return false;
  const m = param.match(/^(eq|ge|gt|le|lt)?(.+)$/)!;
  const want = m[2];
  const got = actual.slice(0, want.length);
  switch (m[1]) {
    case 'ge': return got >= want;
    case 'gt': return got > want;
    case 'le': return got <= want;
    case 'lt': return got < want;
    default: return got === want;
  }
}

const startsWith = (value: unknown, prefix: string): boolean =>
  typeof value === 'string' && value.toLowerCase().startsWith(prefix.toLowerCase());

/** Apply the search parameters this mock implements; the rest are ignored. */
function fhirMatches(type: string, r: any, query: Record<string, string>): boolean {
  for (const [key, value] of Object.entries(query)) {
    if (typeof value !== 'string' || value === '') continue;
    const anyOf = value.split(',');
    switch (key) {
      case '_id':
        if (!anyOf.includes(r.id)) return false;
        break;
      case 'patient':
      case 'subject':
        if (!anyOf.some((v) => refId(v) === refId(r.subject?.reference))) return false;
        break;
      case 'encounter':
        if (!anyOf.some((v) => refId(v) === refId(r.encounter?.reference))) return false;
        break;
      case 'identifier':
        if (!tokenMatches(value, r.identifier ?? [])) return false;
        break;
      case 'code':
        if (!tokenMatches(value, r.code?.coding ?? [])) return false;
        break;
      case 'clinical-status':
        if (!tokenMatches(value, r.clinicalStatus?.coding ?? [])) return false;
        break;
      case 'gender':
        if (!anyOf.includes(r.gender)) return false;
        break;
      case 'family':
        if (!anyOf.some((v) => (r.name ?? []).some((n: any) => startsWith(n.family, v)))) return false;
        break;
      case 'given':
        if (!anyOf.some((v) => (r.name ?? []).some((n: any) => (n.given ?? []).some((g: string) => startsWith(g, v))))) return false;
        break;
      case 'name':
        if (!anyOf.some((v) => (r.name ?? []).some((n: any) => [n.family, n.text, ...(n.given ?? [])].some((x) => startsWith(x, v))))) return false;
        break;
      case 'address-city':
      case 'address-country':
      case 'address-state':
      case 'address-postalcode': {
        const field = { 'address-city': 'city', 'address-country': 'country', 'address-state': 'state', 'address-postalcode': 'postalCode' }[key];
        if (!anyOf.some((v) => (r.address ?? []).some((a: any) => startsWith(a[field], v)))) return false;
        break;
      }
      case 'birthdate':
        if (!dateMatches(value, r.birthDate)) return false;
        break;
      case 'date':
        if (!dateMatches(value, type === 'Encounter' ? r.period?.start : r.effectiveDateTime)) return false;
        break;
      default:
        break;
    }
  }
  return true;
}

/** RFC 7386 JSON Merge Patch. */
function mergePatch(target: any, patch: any): any {
  if (patch === null || typeof patch !== 'object' || Array.isArray(patch)) return patch;
  const out: Record<string, any> = target && typeof target === 'object' && !Array.isArray(target) ? { ...target } : {};
  for (const [k, v] of Object.entries(patch)) {
    if (v === null) delete out[k];
    else out[k] = mergePatch(out[k], v);
  }
  return out;
}

/** RFC 6902 JSON Patch: add, replace, remove and test. */
function jsonPatch(target: any, ops: any[]): any {
  const doc = JSON.parse(JSON.stringify(target));
  for (const op of ops) {
    const keys = String(op.path ?? '').split('/').slice(1).map((k) => k.replace(/~1/g, '/').replace(/~0/g, '~'));
    const last = keys.pop();
    if (last === undefined) throw new Error(`Invalid JSON Patch path: ${op.path}`);
    let parent = doc;
    for (const k of keys) {
      parent = parent?.[k];
      if (parent === undefined || parent === null) throw new Error(`JSON Patch path not found: ${op.path}`);
    }
    if (op.op === 'add' && Array.isArray(parent)) parent.splice(last === '-' ? parent.length : Number(last), 0, op.value);
    else if (op.op === 'add' || op.op === 'replace') parent[last] = op.value;
    else if (op.op === 'remove' && Array.isArray(parent)) parent.splice(Number(last), 1);
    else if (op.op === 'remove') delete parent[last];
    else if (op.op === 'test') {
      if (JSON.stringify(parent[last]) !== JSON.stringify(op.value)) throw new Error(`JSON Patch test failed at ${op.path}`);
    } else throw new Error(`Unsupported JSON Patch operation: ${op.op}`);
  }
  return doc;
}

/** Minimal ref representation ({ uuid, display, links }) used for ?v=ref. */
function toRef(item: any, resource: string, port: number): Record<string, any> {
  return {
    uuid: item.uuid,
    display: item.display,
    links: [
      { rel: 'self', uri: `http://localhost:${port}/ws/rest/v1/${resource}/${item.uuid}` },
    ],
  };
}

/** Case-insensitive substring match against the record (name/identifier/display). */
function matchesQuery(item: any, q: string): boolean {
  return JSON.stringify(item).toLowerCase().includes(q.toLowerCase());
}

/** Read a non-negative integer query param, falling back to `fallback`. */
function intParam(value: unknown, fallback: number): number {
  const n = typeof value === 'string' ? parseInt(value, 10) : NaN;
  return Number.isFinite(n) && n >= 0 ? n : fallback;
}

/** Derive a display string for a freshly-created REST record. */
function deriveDisplay(resource: string, record: any): string {
  if (record.display) return record.display;
  if (resource === 'patient') {
    const id = record.identifiers?.[0]?.identifier;
    const person = record.person ?? {};
    const name =
      person.display ??
      (person.names?.[0]
        ? [person.names[0].givenName, person.names[0].familyName].filter(Boolean).join(' ')
        : undefined);
    return [id, name].filter(Boolean).join(' - ') || record.uuid;
  }
  if (resource === 'person') {
    const n = record.names?.[0];
    if (n) return [n.givenName, n.familyName].filter(Boolean).join(' ') || record.uuid;
  }
  return record.name || record.uuid;
}

/** Split a wildcard param into non-empty path segments. */
function segmentsOf(req: FastifyRequest): string[] {
  return String((req.params as Record<string, any>)['*'] ?? '')
    .split('?')[0]
    .split('/')
    .filter(Boolean);
}

const plugin: MockSystemPlugin = {
  name: 'openmrs',
  // OpenMRS uses HTTP Basic auth; reject requests with no credentials.
  auth: { required: true, schemes: ['basic'], exemptPaths: ['/ws/fhir2/R4/metadata'] },
  credential: {
    type: 'userpass',
    authHeader: { scheme: 'basic', userField: 'username', passField: 'password' },
    fields: [
      { name: 'instanceUrl', role: 'url' },
      { name: 'username', role: 'username', value: 'admin' },
      { name: 'password', role: 'secret', secret: { charset: 'alnum', length: 16 } },
    ],
  },

  usage,
  guide,

  overrides(app: FastifyInstance, store: DataStore, config: SystemConfig) {
    const port = config.port;

    // ---- Shared REST helpers -------------------------------------------

    /** Build a { results, links } list envelope with ?q=, ?v=ref, paging. */
    const listEnvelope = (resource: string, req: FastifyRequest): Record<string, any> => {
      const { q, v } = req.query as Record<string, string | undefined>;
      let items = store.list(resource);
      if (q) items = items.filter((it) => matchesQuery(it, q));
      const total = items.length;
      const startIndex = intParam((req.query as any).startIndex, 0);
      const limit = intParam((req.query as any).limit, 50);
      let page = items.slice(startIndex, startIndex + limit);
      if (v === 'ref') page = page.map((it) => toRef(it, resource, port));
      const body: Record<string, any> = { results: page };
      const links: any[] = [];
      const base = `http://localhost:${port}/ws/rest/v1/${resource}`;
      if (startIndex + limit < total) {
        links.push({ rel: 'next', uri: `${base}?startIndex=${startIndex + limit}&limit=${limit}` });
      }
      if (startIndex > 0) {
        links.push({ rel: 'prev', uri: `${base}?startIndex=${Math.max(0, startIndex - limit)}&limit=${limit}` });
      }
      if (links.length) body.links = links;
      return body;
    };

    const getOne = (
      collection: string,
      uuid: string,
      req: FastifyRequest,
      reply: FastifyReply,
      display = collection
    ): any => {
      const item = store.get(collection, uuid);
      if (item === undefined) {
        reply.code(404);
        return restNotFound();
      }
      const { v } = req.query as Record<string, string | undefined>;
      return v === 'ref' ? toRef(item, display, port) : item;
    };

    const createIn = (resource: string, body: any, reply: FastifyReply): any => {
      const src = (body ?? {}) as Record<string, any>;
      const uuid = typeof src.uuid === 'string' && src.uuid ? src.uuid : randomUUID();
      const record: Record<string, any> = { ...src, uuid };
      record.display = deriveDisplay(resource, record);
      store.create(resource, uuid, record);
      reply.code(201);
      return record;
    };

    const updateIn = (collection: string, uuid: string, body: any, reply: FastifyReply): any => {
      const updated = store.update(collection, uuid, (body ?? {}) as Record<string, any>);
      if (updated === undefined) {
        reply.code(404);
        return restNotFound();
      }
      return updated;
    };

    const deleteIn = (collection: string, uuid: string, reply: FastifyReply): any => {
      if (!store.destroy(collection, uuid)) {
        reply.code(404);
        return restNotFound();
      }
      reply.code(204);
      return null;
    };

    // ---- Spring controllers (session, configuration, conceptreferences) --
    // These are plain @Controllers in openmrs-module-webservices.rest, not
    // resources, so they get static routes ahead of the wildcard dispatcher
    // below. openfn-api-specs describes them in openmrs/supplement.json.
    const username = () => (config.username as string) || 'admin';
    let sessionLocale = 'en_GB';
    let sessionLocation: string | null = null;
    const ALLOWED_LOCALES = ['en_GB', 'fr', 'es', 'pt'];

    /** SessionController1_9.get(): user in USER_CUSTOM_REP, refs for location/provider. */
    const sessionBody = () => {
      const loc = sessionLocation ? store.get('location', sessionLocation) : undefined;
      return {
        authenticated: true,
        sessionId: 'mock-openmrs-session',
        locale: sessionLocale,
        allowedLocales: ALLOWED_LOCALES,
        user: {
          uuid: '61bc0a0a-0000-4000-8000-000000000001',
          display: username(),
          username: username(),
          systemId: 'admin',
          userProperties: { defaultLocale: sessionLocale },
          person: { uuid: '61bc0a0a-0000-4000-8000-000000000002', display: 'Super User' },
          privileges: [],
          roles: [
            { uuid: '8d94f852-c2cc-11de-8d13-0010c6dffd0f', display: 'System Developer', name: 'System Developer' },
          ],
          links: [{ rel: 'self', uri: `http://localhost:${port}/ws/rest/v1/user/61bc0a0a-0000-4000-8000-000000000001` }],
        },
        sessionLocation: loc ? toRef(loc, 'location', port) : null,
        currentProvider: null,
      };
    };

    app.get('/ws/rest/v1/session', async () => sessionBody());

    // POST /session: set the session locale and/or location, answer as GET does.
    app.post('/ws/rest/v1/session', async (req, reply) => {
      const body = (req.body ?? {}) as Record<string, string | undefined>;
      if (body.locale !== undefined) {
        if (!ALLOWED_LOCALES.includes(body.locale)) {
          reply.code(400);
          return { error: { message: `[ '${body.locale}' is not in the list of allowed locales.]`, code: 'org.openmrs.api.APIException', detail: '' } };
        }
        sessionLocale = body.locale;
      }
      if (body.sessionLocation !== undefined) {
        if (!store.get('location', body.sessionLocation)) {
          reply.code(400);
          return { error: { message: `[ '${body.sessionLocation}' is not the UUID of any location.]`, code: 'org.openmrs.api.APIException', detail: '' } };
        }
        sessionLocation = body.sessionLocation;
      }
      return sessionBody();
    });

    // DELETE /session: log out (204). Basic auth re-authenticates the next call.
    app.delete('/ws/rest/v1/session', async (_req, reply) => {
      sessionLocation = null;
      reply.code(204);
      return null;
    });

    app.get('/ws/rest/v1/loggedinusers', async () => [username()]);

    app.get('/ws/rest/v1/implementationid', async () => ({
      name: 'OpenFn Mock',
      description: 'OpenMRS mock served by openfn-mocker',
      implementationId: 'OPENFNMOCK',
      passphrase: 'mock-passphrase',
    }));

    app.get('/ws/rest/v1/localeandthemeconfiguration', async () => ({
      defaultLocale: 'en_GB',
      defaultTheme: 'green',
    }));

    app.get('/ws/rest/v1/visitconfiguration', async () => ({
      encounterVisitsAssignmentHandler: 'org.openmrs.api.handler.ExistingOrNewVisitAssignmentHandler',
      enableVisits: true,
      startAutoCloseVisitsTask: false,
      visitTypesToAutoClose: [],
    }));

    // AddressTemplateController2_0: the default (layout.address.defaults) template.
    app.get('/ws/rest/v1/addresstemplate', async () => ({
      displayName: 'Default address format',
      codeName: 'default',
      country: null,
      lines: [
        [{ isToken: 'IS_ADDR_TOKEN', displayText: 'Address', codeName: 'address1', displaySize: '40' }],
        [{ isToken: 'IS_ADDR_TOKEN', displayText: 'City/Village', codeName: 'cityVillage', displaySize: '10' },
         { isToken: 'IS_ADDR_TOKEN', displayText: 'Country', codeName: 'country', displaySize: '10' }],
      ],
      lineByLineFormat: ['address1', 'cityVillage country'],
      nameMappings: { address1: 'Address', cityVillage: 'City/Village', country: 'Country' },
      sizeMappings: { address1: '40', cityVillage: '10', country: '10' },
      elementDefaults: { country: 'Sierra Leone' },
      elementRegex: {},
      elementRegexFormats: {},
      requiredElements: [],
    }));

    // ConceptReferenceController1_9: resolve uuids and SOURCE:CODE mappings
    // in one call; unresolved references are simply left out.
    const resolveConceptReferences = (refs: string[], req: FastifyRequest): Record<string, any> => {
      const { v } = req.query as Record<string, string | undefined>;
      const out: Record<string, any> = {};
      const concepts = store.list('concept') as any[];
      for (const raw of refs) {
        const ref = raw.trim();
        if (!ref) continue;
        let hit = concepts.find((c) => c.uuid === ref);
        const idx = ref.indexOf(':');
        if (!hit && idx > 0 && idx < ref.length - 1) {
          const label = `${ref.slice(0, idx).toUpperCase()}: ${ref.slice(idx + 1)}`;
          hit = concepts.find((c) => (c.mappings ?? []).some((m: any) => String(m.display).toUpperCase() === label));
        }
        if (hit) out[ref] = v === 'ref' ? toRef(hit, 'concept', port) : hit;
      }
      return out;
    };
    app.get('/ws/rest/v1/conceptreferences', async (req) => {
      const { references } = req.query as Record<string, string | undefined>;
      return resolveConceptReferences(references ? references.split(',') : [], req);
    });
    app.post('/ws/rest/v1/conceptreferences', async (req) => {
      const body = (req.body ?? {}) as Record<string, any>;
      const refs = Array.isArray(body.references)
        ? body.references.map(String)
        : typeof body.references === 'string' ? body.references.split(',') : [];
      return resolveConceptReferences(refs, req);
    });

    // ---- OpenMRS REST API (/ws/rest/v1/**) -----------------------------
    // A single wildcard dispatcher covers every resource, subresource, id and
    // verb the generic adaptor can build.

    app.get('/ws/rest/v1/*', async (req, reply) => {
      const segs = segmentsOf(req);
      if (segs.length === 0) return { results: [] };
      if (segs.length === 1) return listEnvelope(segs[0], req);
      if (segs.length === 2) return getOne(segs[0], segs[1], req, reply, segs[0]);
      // Subresource list: /{resource}/{uuid}/{sub}
      if (segs.length === 3) {
        return { results: store.list(`${segs[0]}:${segs[1]}:${segs[2]}`) };
      }
      // Subresource item: /{resource}/{uuid}/{sub}/{subId}
      const coll = `${segs[0]}:${segs[1]}:${segs[2]}`;
      return getOne(coll, segs[3], req, reply, `${segs[0]}/${segs[1]}/${segs[2]}`);
    });

    app.post('/ws/rest/v1/*', async (req, reply) => {
      const segs = segmentsOf(req);
      if (segs.length === 1) return createIn(segs[0], req.body, reply);
      if (segs.length === 2) return updateIn(segs[0], segs[1], req.body, reply);
      // Subresource create: /{resource}/{uuid}/{sub}
      if (segs.length === 3) {
        const coll = `${segs[0]}:${segs[1]}:${segs[2]}`;
        const body = (req.body ?? {}) as Record<string, any>;
        const uuid = typeof body.uuid === 'string' && body.uuid ? body.uuid : randomUUID();
        const record = { ...body, uuid };
        store.create(coll, uuid, record);
        reply.code(201);
        return record;
      }
      // Subresource update: /{resource}/{uuid}/{sub}/{subId}
      const coll = `${segs[0]}:${segs[1]}:${segs[2]}`;
      return updateIn(coll, segs[3], req.body, reply);
    });

    app.put('/ws/rest/v1/*', async (req, reply) => {
      const segs = segmentsOf(req);
      // Full replace of an existing record: /{resource}/{uuid}.
      if (segs.length === 2) {
        const [resource, uuid] = segs;
        const record: Record<string, any> = { ...((req.body ?? {}) as Record<string, any>), uuid };
        record.display = deriveDisplay(resource, record);
        store.replace(resource, uuid, record);
        return record;
      }
      // Collection root: fall back to create (like POST).
      if (segs.length === 1) return createIn(segs[0], req.body, reply);
      reply.code(404);
      return restNotFound();
    });

    app.delete('/ws/rest/v1/*', async (req, reply) => {
      const segs = segmentsOf(req);
      if (segs.length === 2) return deleteIn(segs[0], segs[1], reply);
      if (segs.length === 4) {
        const coll = `${segs[0]}:${segs[1]}:${segs[2]}`;
        return deleteIn(coll, segs[3], reply);
      }
      reply.code(404);
      return restNotFound();
    });

    // ---- FHIR R4 module (/ws/fhir2/R4/{Type}) --------------------------
    // Shaped after the FHIR2 module's HAPI servlet, as openfn-api-specs
    // describes it (the `fhir2 *` groups of the openmrs spec): searches are
    // paged (10 per page unless _count says otherwise) with `_getpages` links
    // the adaptor's fhir.get follows, an unknown search parameter is a 400,
    // delete answers an informational OperationOutcome and leaves the
    // resource 410 Gone, and /metadata needs no login.
    const FHIR = '/ws/fhir2/R4';
    const fhirUrl = `http://localhost:${port}${FHIR}`;
    const collectionOf = (type: string): string | undefined => FHIR_TYPES[type]?.collection;
    const unknownType = (type: string, reply: FastifyReply) => {
      reply.code(404);
      return fhirOperationOutcome(
        `Unknown resource type '${type}' - Server knows how to handle: [${Object.keys(FHIR_TYPES).join(', ')}]`,
        'not-supported'
      );
    };

    // The module's patch formats, which Fastify would otherwise hand over as text.
    for (const type of ['application/fhir+json', 'application/json-patch+json', 'application/merge-patch+json']) {
      try {
        app.addContentTypeParser(type, { parseAs: 'string' }, (_req: unknown, body: string, done: (err: Error | null, body?: any) => void) => {
          try {
            done(null, body && body.length ? JSON.parse(body) : {});
          } catch (e) {
            done(e as Error);
          }
        });
      } catch {
        /* already registered on this instance */
      }
    }

    /** One page of a result set as a searchset Bundle, with paging links. */
    const page = (
      searchId: string,
      items: Array<{ resource: any; mode: 'match' | 'include' }>,
      offset: number,
      count: number,
      selfUrl: string
    ): Record<string, any> => {
      const link: Array<{ relation: string; url: string }> = [{ relation: 'self', url: selfUrl }];
      const pageUrl = (o: number) =>
        `${fhirUrl}?_getpages=${searchId}&_getpagesoffset=${o}&_count=${count}&_bundletype=searchset`;
      if (offset + count < items.length) link.push({ relation: 'next', url: pageUrl(offset + count) });
      if (offset > 0) link.push({ relation: 'previous', url: pageUrl(Math.max(0, offset - count)) });
      return {
        resourceType: 'Bundle',
        id: randomUUID(),
        type: 'searchset',
        total: items.length,
        link,
        entry: items.slice(offset, offset + count).map(({ resource, mode }) => ({
          fullUrl: `${fhirUrl}/${resource.resourceType}/${resource.id}`,
          resource,
          search: { mode },
        })),
      };
    };

    /** Run a stored search description again (searches are stateless here). */
    const runSearch = (search: FhirSearch): Array<{ resource: any; mode: 'match' | 'include' }> => {
      if (search.op === 'everything') {
        const patient = store.get('fhir_patient', search.id!);
        if (!patient) return [];
        const about = (r: any) => refId(r.subject?.reference) === search.id;
        return [
          { resource: patient, mode: 'match' as const },
          ...['fhir_encounter', 'fhir_observation', 'fhir_condition'].flatMap((c) =>
            store.list(c, about).map((resource) => ({ resource, mode: 'include' as const }))
          ),
        ];
      }
      const collection = collectionOf(search.type)!;
      let items = store.list(collection, (r) => fhirMatches(search.type, r, search.query));
      if (search.op === 'lastn') {
        // The newest `max` observations for each code.
        const max = intParam(search.query.max, 1) || 1;
        const byCode = new Map<string, any[]>();
        for (const o of items) {
          const key = o.code?.coding?.[0]?.code ?? o.code?.text ?? '';
          byCode.set(key, [...(byCode.get(key) ?? []), o]);
        }
        items = [...byCode.values()].flatMap((group) =>
          group.sort((a, b) => String(b.effectiveDateTime ?? '').localeCompare(String(a.effectiveDateTime ?? ''))).slice(0, max)
        );
      }
      return items.map((resource) => ({ resource, mode: 'match' as const }));
    };

    const pageSize = (raw: unknown): number => Math.min(intParam(raw, FHIR_DEFAULT_PAGE), FHIR_MAX_PAGE);

    /** Answer a search: reject unknown parameters, then return its first page. */
    const answerSearch = (search: FhirSearch, rawCount: unknown, req: FastifyRequest, reply: FastifyReply) => {
      const allowed = new Set([...FHIR_CONTROL_PARAMS, ...(search.op === 'lastn' ? FHIR_LASTN_PARAMS : FHIR_TYPES[search.type].params)]);
      const unknown = Object.keys(search.query).filter((k) => !allowed.has(k.split(/[:.]/)[0]));
      if (unknown.length && search.op !== 'everything') {
        reply.code(400);
        return fhirOperationOutcome(
          `Invalid request: The FHIR endpoint on this server does not know how to handle ${req.method} operation[${search.type}] with parameters [[${unknown.join(', ')}]]`,
          'processing'
        );
      }
      const searchId = Buffer.from(JSON.stringify(search)).toString('base64url');
      return page(searchId, runSearch(search), 0, pageSize(rawCount), `http://localhost:${port}${req.url}`);
    };

    // Capabilities: the one FHIR endpoint that needs no login.
    app.get(`${FHIR}/metadata`, async () => ({
      resourceType: 'CapabilityStatement',
      status: 'active',
      date: new Date().toISOString(),
      publisher: 'Not provided',
      kind: 'instance',
      software: { name: 'HAPI FHIR Server', version: '5.7.9' },
      implementation: { description: 'HAPI FHIR', url: fhirUrl },
      fhirVersion: '4.0.1',
      format: ['application/fhir+xml', 'xml', 'application/fhir+json', 'json'],
      rest: [
        {
          mode: 'server',
          resource: Object.entries(FHIR_TYPES).map(([type, t]) => ({
            type,
            profile: `http://hl7.org/fhir/StructureDefinition/${type}`,
            interaction: ['create', 'delete', 'read', 'patch', 'search-type', 'update'].map((code) => ({ code })),
            searchParam: t.params.map((name) => ({ name, type: FHIR_PARAM_TYPES[name] ?? 'string' })),
            ...(t.operations ? { operation: t.operations.map((name) => ({ name, definition: `${fhirUrl}/OperationDefinition/${type}-${name}` })) } : {}),
          })),
        },
      ],
    }));

    // Paging: the `next` / `previous` links of every search Bundle land here.
    app.get(FHIR, async (req: FastifyRequest, reply: FastifyReply) => {
      const q = req.query as Record<string, string | undefined>;
      if (!q._getpages) {
        reply.code(400);
        return fhirOperationOutcome(
          'This is the base URL of FHIR server. Unable to handle this request, as it does not contain a resource type or operation name.',
          'processing'
        );
      }
      let search: FhirSearch | undefined;
      try {
        search = JSON.parse(Buffer.from(q._getpages, 'base64url').toString('utf8'));
      } catch {
        search = undefined;
      }
      if (!search || !collectionOf(search.type)) {
        reply.code(410);
        return fhirOperationOutcome(`Search ID "${q._getpages}" does not exist and may have expired`, 'processing');
      }
      return page(q._getpages, runSearch(search), intParam(q._getpagesoffset, 0), pageSize(q._count), `http://localhost:${port}${req.url}`);
    });

    // $everything: the patient plus what references them.
    app.get(`${FHIR}/Patient/:id/$everything`, async (req: FastifyRequest, reply: FastifyReply) => {
      const { id } = req.params as Record<string, string>;
      if (!store.get('fhir_patient', id)) {
        reply.code(404);
        return fhirOperationOutcome(`Resource of type Patient with ID ${id} is not known`);
      }
      return answerSearch({ type: 'Patient', op: 'everything', id, query: {} }, (req.query as any)._count, req, reply);
    });

    // $lastn: the newest observation(s) per code.
    app.get(`${FHIR}/Observation/$lastn`, async (req: FastifyRequest, reply: FastifyReply) => {
      const { _count, ...query } = req.query as Record<string, string>;
      return answerSearch({ type: 'Observation', op: 'lastn', query }, _count, req, reply);
    });

    for (const [type, { collection }] of Object.entries(FHIR_TYPES)) {
      const base = `${FHIR}/${type}`;

      // Search -> one page of a searchset Bundle.
      app.get(base, async (req: FastifyRequest, reply: FastifyReply) => {
        const { _count, ...query } = req.query as Record<string, string>;
        return answerSearch({ type, query }, _count, req, reply);
      });

      // Read -> resource, 404 for an unknown id, 410 once deleted.
      app.get(`${base}/:id`, async (req: FastifyRequest, reply: FastifyReply) => {
        const { id } = req.params as Record<string, string>;
        const item = store.get(collection, id);
        if (item === undefined) {
          const gone = store.get('fhir_deleted', `${type}/${id}`) !== undefined;
          reply.code(gone ? 410 : 404);
          return gone
            ? fhirOperationOutcome(`Resource of type ${type} with ID ${id} is gone/deleted`, 'deleted')
            : fhirOperationOutcome(`Resource of type ${type} with ID ${id} is not known`);
        }
        return item;
      });

      // Create -> 201 with server-assigned id.
      app.post(base, async (req: FastifyRequest, reply: FastifyReply) => {
        const body = (req.body ?? {}) as Record<string, any>;
        const id = typeof body.id === 'string' && body.id ? body.id : randomUUID();
        const record = { ...body, resourceType: type, id };
        store.create(collection, id, record);
        reply.code(201);
        reply.header('Location', `http://localhost:${port}${base}/${id}`);
        return record;
      });
    }

    // Search with the parameters in a form body (POST {Type}/_search).
    app.post(`${FHIR}/:type/_search`, async (req: FastifyRequest, reply: FastifyReply) => {
      const { type } = req.params as Record<string, string>;
      if (!collectionOf(type)) return unknownType(type, reply);
      const { _count, ...query } = { ...(req.query as Record<string, string>), ...((req.body ?? {}) as Record<string, string>) };
      return answerSearch({ type, query }, _count, req, reply);
    });

    // Update -> 200 with the stored resource. The body's id must match the URL.
    app.put(`${FHIR}/:type/:id`, async (req: FastifyRequest, reply: FastifyReply) => {
      const { type, id } = req.params as Record<string, string>;
      const collection = collectionOf(type);
      if (!collection) return unknownType(type, reply);
      const body = (req.body ?? {}) as Record<string, any>;
      if (!body.id || body.id !== id) {
        reply.code(400);
        return fhirOperationOutcome(body.id ? `${type} id does not match resource id.` : `${type} resource is missing id.`, 'processing');
      }
      if (store.get(collection, id) === undefined) {
        reply.code(404);
        return fhirOperationOutcome(`Resource of type ${type} with ID ${id} is not known`);
      }
      return store.replace(collection, id, { ...body, resourceType: type, id });
    });

    // Patch -> 200 with the patched resource. JSON Patch or JSON Merge Patch.
    app.patch(`${FHIR}/:type/:id`, async (req: FastifyRequest, reply: FastifyReply) => {
      const { type, id } = req.params as Record<string, string>;
      const collection = collectionOf(type);
      if (!collection) return unknownType(type, reply);
      const existing = store.get(collection, id);
      if (existing === undefined) {
        reply.code(404);
        return fhirOperationOutcome(`Resource of type ${type} with ID ${id} is not known`);
      }
      const contentType = String(req.headers['content-type'] ?? '').split(';')[0].trim().toLowerCase();
      let patched: any;
      try {
        if (contentType === 'application/merge-patch+json') patched = mergePatch(existing, req.body);
        else if (contentType === 'application/json-patch+json' && Array.isArray(req.body)) patched = jsonPatch(existing, req.body);
        else throw new Error(`Invalid Content-Type for PATCH operation: ${contentType || '(none)'}`);
      } catch (e) {
        reply.code(400);
        return fhirOperationOutcome((e as Error).message, 'processing');
      }
      return store.replace(collection, id, { ...patched, resourceType: type, id });
    });

    // Delete -> 200 with an informational OperationOutcome; later reads are 410.
    app.delete(`${FHIR}/:type/:id`, async (req: FastifyRequest, reply: FastifyReply) => {
      const { type, id } = req.params as Record<string, string>;
      const collection = collectionOf(type);
      if (!collection) return unknownType(type, reply);
      if (!store.destroy(collection, id)) {
        reply.code(404);
        return fhirOperationOutcome(`Resource of type ${type} with ID ${id} is not known`);
      }
      store.create('fhir_deleted', `${type}/${id}`, { id: `${type}/${id}` });
      return {
        resourceType: 'OperationOutcome',
        issue: [
          {
            severity: 'information',
            code: 'informational',
            details: {
              coding: [
                {
                  system: 'http://terminology.hl7.org/CodeSystem/operation-outcome',
                  code: 'MSG_DELETED',
                  display: 'This resource has been deleted',
                },
              ],
              text: 'This resource has been deleted',
            },
          },
        ],
      };
    });
  },

  seed,
};

export default plugin;
