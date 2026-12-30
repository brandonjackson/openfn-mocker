import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { MockSystemPlugin, SystemConfig } from '../types.js';
import type { DataStore } from '../../store.js';
import { Bundles } from './bundle.js';
import { FhirError, operationOutcome } from './outcome.js';
import { operations, Input, type Call } from './operations.js';
import { COMPARTMENTS } from './r4.js';
import { Repository } from './repository.js';
import { RESOURCE_TYPES, searchParamsOf, subset, type Params, type Resource } from './search.js';
import { seed, DEFAULT_API_PATH } from './seed.js';
import { usage } from './usage.js';
import { guide } from './guide.js';

/**
 * A FHIR R4 server, modelled on the specification
 * (https://hl7.org/fhir/R4/http.html) and on HAPI where the specification leaves
 * a choice. Auth is none/Bearer (accept-all, handled by createSystemServer).
 *
 *   search.ts      search over HL7's own SearchParameter definitions (r4.ts)
 *   repository.ts  versioned read / create / update / patch / delete
 *   bundle.ts      searchsets, histories, transactions and batches
 *   operations.ts  the `$` operations
 *
 * Every R4 resource type is accepted, seeded or not. References are not checked
 * on write (HAPI does so by default; many servers do not), and terminology is
 * limited to the CodeSystems and ValueSets in the store.
 */

const FHIR_JSON = 'application/fhir+json; charset=utf-8';

/** GET forms: operations that change nothing and take only simple inputs. */
const POST_ONLY = new Set(['$meta-add', '$meta-delete', '$submit', '$match']);

function capabilityStatement(baseUrl: string, ops: string[]): Record<string, any> {
  const kinds: Record<string, string> = { t: 'token', r: 'reference', s: 'string', d: 'date', u: 'uri', q: 'quantity', n: 'number' };
  const interactions = ['read', 'vread', 'update', 'patch', 'delete', 'history-instance', 'history-type', 'create', 'search-type'].map((code) => ({ code }));
  return {
    resourceType: 'CapabilityStatement',
    status: 'active',
    date: new Date().toISOString(),
    publisher: 'openfn-mocker',
    kind: 'instance',
    software: { name: 'openfn-mocker FHIR', version: '2.0.0' },
    implementation: { description: 'openfn-mocker mock FHIR R4 server', url: baseUrl },
    fhirVersion: '4.0.1',
    format: ['application/fhir+json', 'json'],
    patchFormat: ['application/json-patch+json', 'application/fhir+json'],
    rest: [
      {
        mode: 'server',
        interaction: ['transaction', 'batch', 'search-system', 'history-system'].map((code) => ({ code })),
        resource: RESOURCE_TYPES.map((type) => {
          const params = [...searchParamsOf(type)].filter(([, d]) => kinds[d.type]).map(([name, d]) => ({ name, type: kinds[d.type] }));
          const operation = ops.filter((o) => o.startsWith(`${type}/`)).map((o) => ({ name: o.split('$')[1], definition: `http://hl7.org/fhir/OperationDefinition/${type}-${o.split('$')[1]}` }));
          return {
            type,
            versioning: 'versioned-update',
            readHistory: true,
            updateCreate: true,
            conditionalCreate: true,
            conditionalRead: 'full-support',
            conditionalUpdate: true,
            conditionalDelete: 'single',
            interaction: interactions,
            searchParam: [{ name: '_id', type: 'token' }, { name: '_lastUpdated', type: 'date' }, ...params],
            ...(operation.length ? { operation } : {}),
          };
        }),
        compartment: Object.keys(COMPARTMENTS).map((c) => `http://hl7.org/fhir/CompartmentDefinition/${c.toLowerCase()}`),
      },
    ],
  };
}

/**
 * The server as a plugin. `fhir`, `fhir-4` and `fhir-eswatini` are different
 * adaptors for the same API, so they share it and differ in name, guide and usage.
 * `resources` leaves out the routes an adaptor with only read, search, create,
 * update, delete and uploadBundle has no way to call: patches, conditional
 * writes, form-encoded searches, POSTed operations and whole-server reads.
 */
export const fhirPlugin = (identity: Pick<MockSystemPlugin, 'name' | 'usage' | 'guide'>, surface: 'full' | 'resources' = 'full'): MockSystemPlugin => ({
  ...identity,
  // FHIR auth is optional (open server, or Bearer). Do not gate requests.
  auth: { required: false },
  credential: {
    type: 'none',
    fields: [
      { name: 'baseUrl', role: 'url' },
      { name: 'apiPath', role: 'static', value: '' },
    ],
  },

  async overrides(app: FastifyInstance, store: DataStore, config: SystemConfig) {
    // apiPath may be explicitly empty (""), in which case the FHIR API lives at
    // the instance root — useful when the server is mounted at a /fhir prefix so
    // resources are served at /fhir/Patient rather than /fhir/fhir/Patient. An
    // omitted (null/undefined) apiPath falls back to the default.
    const apiPath = (config.apiPath != null ? String(config.apiPath) : DEFAULT_API_PATH).replace(/^\/+|\/+$/g, '');
    const base = apiPath ? `/${apiPath}` : '';
    const baseUrl = `http://localhost:${config.port}${base}`;

    const repo = new Repository(store);
    const bundles = new Bundles(repo, baseUrl);
    const ops = operations(repo, bundles);

    type Handler = (req: FastifyRequest, reply: FastifyReply) => unknown;
    /** Answer in FHIR JSON, and turn a FhirError into its OperationOutcome. */
    const fhir = (handler: Handler) => async (req: FastifyRequest, reply: FastifyReply): Promise<unknown> => {
      reply.type(FHIR_JSON);
      try {
        return await handler(req, reply);
      } catch (err) {
        if (!(err instanceof FhirError)) throw err;
        reply.code(err.status);
        return err.outcome();
      }
    };
    const path = (req: FastifyRequest): { type: string; id: string; vid: string } => req.params as any;
    const query = (req: FastifyRequest): Params => (req.query as Params) ?? {};
    const header = (req: FastifyRequest, name: string): string | undefined => req.headers[name] as string | undefined;
    /** The request path after the base, for a Bundle's links. */
    const here = (req: FastifyRequest): string => req.url.split('?')[0].replace(/^\/+/, '').slice(base ? base.length : 0);

    /** Send a resource with its version headers. */
    const send = (reply: FastifyReply, res: Resource, status = 200): Resource => {
      const { versionId = '1', lastUpdated } = res.meta ?? {};
      reply.code(status).header('ETag', `W/"${versionId}"`);
      if (lastUpdated) reply.header('Last-Modified', new Date(lastUpdated).toUTCString());
      return res;
    };
    /** Answer a write, honouring `Prefer: return=...`. */
    const wrote = (req: FastifyRequest, reply: FastifyReply, res: Resource, status: number): unknown => {
      send(reply, res, status);
      reply.header('Location', `${bundles.fullUrl(res)}/_history/${res.meta.versionId}`);
      const prefer = /return=(\w+)/.exec(header(req, 'prefer') ?? '')?.[1];
      if (prefer === 'minimal') return reply.send();
      if (prefer === 'OperationOutcome') return operationOutcome('information', 'informational', `Successfully ${status === 201 ? 'created' : 'updated'} resource "${res.resourceType}/${res.id}/_history/${res.meta.versionId}"`);
      return res;
    };
    /** Search parameters from the URL and, for POST _search, the form body. */
    const searchInput = (req: FastifyRequest): Params => ({ ...query(req), ...(req.method === 'POST' && req.body && typeof req.body === 'object' ? (req.body as Params) : {}) });

    /* ---- whole server ---- */

    const full = surface === 'full';

    if (full) app.get(`${base}/metadata`, fhir(() => capabilityStatement(baseUrl, Object.keys(ops))));
    app.post(base || '/', fhir((req) => bundles.process(req.body)));
    const searchAll = (req: FastifyRequest): unknown => {
      const params = searchInput(req);
      const types = ([] as unknown[]).concat(params._type ?? []).flatMap((t) => String(t).split(',')).filter(Boolean);
      types.forEach((t) => repo.assertType(t));
      return bundles.searchset((types.length ? types : RESOURCE_TYPES).flatMap((t) => repo.search.find(t, params)), params, '');
    };
    if (full) app.get(base || '/', fhir(searchAll));
    if (full) app.post(`${base}/_search`, fhir(searchAll));
    if (full) app.get(`${base}/_history`, fhir((req) => bundles.history(repo.allVersions(), query(req), '_history')));

    /* ---- one resource type ---- */

    const searchType = (req: FastifyRequest): unknown => {
      const { type } = path(req);
      repo.assertType(type);
      const params = searchInput(req);
      return bundles.searchset(repo.search.find(type, params), params, type);
    };
    app.get(`${base}/:type`, fhir((req) => (path(req).type.startsWith('$') ? operate(req, path(req).type) : searchType(req))));
    if (full) app.post(`${base}/:type/_search`, fhir(searchType));
    app.get(`${base}/:type/_history`, fhir((req) => {
      const { type } = path(req);
      repo.assertType(type);
      return bundles.history(repo.allVersions(type), query(req), `${type}/_history`);
    }));
    app.post(`${base}/:type`, fhir((req, reply) => {
      const { type } = path(req);
      if (type.startsWith('$')) return operate(req, type);
      const { created, resource } = repo.create(type, req.body, { ifNoneExist: header(req, 'if-none-exist') });
      return wrote(req, reply, resource, created ? 201 : 200);
    }));
    if (full) app.put(`${base}/:type`, fhir((req, reply) => {
      const { created, resource } = repo.updateMatching(path(req).type, query(req), req.body);
      return wrote(req, reply, resource, created ? 201 : 200);
    }));
    if (full) app.patch(`${base}/:type`, fhir((req, reply) => wrote(req, reply, repo.patchMatching(path(req).type, query(req), req.body), 200)));
    if (full) app.delete(`${base}/:type`, fhir((req) => {
      const { type } = path(req);
      const found = repo.match(type, query(req), 'DELETE');
      if (!found) return operationOutcome('information', 'informational', `Unable to find resource matching URL. Deletion failed: ${type}`);
      return deleted(type, found.id);
    }));

    /* ---- one resource ---- */

    const deleted = (type: string, id: string): unknown =>
      operationOutcome('information', 'informational', repo.delete(type, id) ? `Successfully deleted 1 resource(s): ${type}/${id}` : `Not deleted, resource ${type}/${id} was already deleted or does not exist.`);

    app.get(`${base}/:type/:id`, fhir((req, reply) => {
      const { type, id } = path(req);
      if (id.startsWith('$')) return operate(req, id, type);
      const res = repo.read(type, id);
      const etag = `W/"${res.meta?.versionId ?? '1'}"`;
      const since = header(req, 'if-modified-since');
      const unchanged = header(req, 'if-none-match') === etag || (since !== undefined && Math.floor(Date.parse(res.meta?.lastUpdated) / 1000) * 1000 <= Date.parse(since));
      if (unchanged) return reply.code(304).header('ETag', etag).removeHeader('content-type').send();
      send(reply, res);
      // A client that asks for the Binary's own type gets its bytes, not the resource.
      if (type === 'Binary' && res.data && header(req, 'accept')?.includes(res.contentType)) return reply.type(res.contentType).send(Buffer.from(res.data, 'base64'));
      return subset(res, query(req));
    }));
    app.put(`${base}/:type/:id`, fhir((req, reply) => {
      const { type, id } = path(req);
      const { created, resource } = repo.update(type, id, req.body, { ifMatch: header(req, 'if-match') });
      return wrote(req, reply, resource, created ? 201 : 200);
    }));
    if (full) app.patch(`${base}/:type/:id`, fhir((req, reply) => {
      const { type, id } = path(req);
      return wrote(req, reply, repo.patch(type, id, req.body, { ifMatch: header(req, 'if-match') }), 200);
    }));
    app.delete(`${base}/:type/:id`, fhir((req) => deleted(path(req).type, path(req).id)));
    app.get(`${base}/:type/:id/_history`, fhir((req) => {
      const { type, id } = path(req);
      return bundles.history(repo.history(type, id), query(req), `${type}/${id}/_history`);
    }));
    app.get(`${base}/:type/:id/_history/:vid`, fhir((req, reply) => {
      const { type, id, vid } = path(req);
      return send(reply, repo.readVersion(type, id, vid));
    }));

    /* ---- compartments, and operations on one resource ---- */

    app.get(`${base}/:type/:id/:member`, fhir((req) => {
      const { type, id } = path(req);
      const { member } = req.params as { member: string };
      if (member.startsWith('$')) return operate(req, member, type, id);
      const members = COMPARTMENTS[type];
      if (!members) throw new FhirError(400, 'not-supported', `${type} is not a compartment; use one of ${Object.keys(COMPARTMENTS).join(', ')}`);
      const params = query(req);
      const only = ([] as unknown[]).concat(params._type ?? []).flatMap((t) => String(t).split(','));
      if (member !== '*') repo.assertType(member);
      if (member !== '*' && !members[member]) throw new FhirError(400, 'not-supported', `${member} is not in the ${type} compartment`);
      const types = member === '*' ? Object.keys(members).filter((t) => !only.length || only.includes(t)) : [member];
      const found = types.flatMap((t) => repo.search.find(t, params)).filter((r) => repo.search.inCompartment(r, type, id));
      return bundles.searchset(found, params, `${type}/${id}/${member}`);
    }));
    if (full) app.post(`${base}/:type/:id`, fhir((req) => {
      const { type, id } = path(req);
      if (!id.startsWith('$')) throw new FhirError(405, 'not-supported', `POST is not allowed on ${type}/${id}; use PUT or PATCH`);
      return operate(req, id, type);
    }));
    if (full) app.post(`${base}/:type/:id/:member`, fhir((req) => {
      const { type, id } = path(req);
      return operate(req, (req.params as { member: string }).member, type, id);
    }));

    /* ---- operations ---- */

    function operate(req: FastifyRequest, name: string, type?: string, id?: string): unknown {
      if (type) repo.assertType(type);
      const handler = (type && ops[`${type}/${name}`]) || (type || name === '$meta' ? ops[name] : undefined);
      const onInstanceOnly = ['Encounter/$everything', 'Group/$everything', '$meta-add', '$meta-delete'];
      const known = handler && !(req.method === 'GET' && POST_ONLY.has(name)) && (id || !onInstanceOnly.some((o) => ops[o] === handler));
      if (!known) {
        throw new FhirError(400, 'not-supported', `Invalid request: The FHIR endpoint on this server does not know how to handle ${req.method} operation[${[type, id, name].filter(Boolean).join('/')}]`);
      }
      const call: Call = { type, id, query: query(req), body: req.body, path: here(req) };
      return handler(call, new Input(call));
    }
  },

  seed,
});

export default fhirPlugin({ name: 'fhir', usage, guide });
