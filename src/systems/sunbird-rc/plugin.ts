import { randomUUID } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import type { MockSystemPlugin, SystemConfig } from '../types.js';
import type { DataStore } from '../../store.js';
import { seed, buildCredential, buildSchema, buildDidDoc, ISSUER_DID } from './seed.js';
import { usage } from './usage.js';
import { guide } from './guide.js';
import { examplePdf } from '../shared/attachments.js';

/**
 * Sunbird RC (Registry & Credentialing). The sunbird-rc adaptor exposes generic
 * REST verbs (get / post / put / del) plus credentialing helpers
 * (issueCredential / getCredential / downloadCredential). Registry records live
 * under /api/v1/<entity> and carry an `osid` (writes answer with the registry's
 * { id, params, responseCode, result } envelope, reads with the record); verifiable credentials are issued
 * at /credentials/issue and identified by a `did:rcw:` id. Auth is optional in
 * the real schema, so the mock accepts unauthenticated requests.
 */

/**
 * The registry's standard response envelope (dev.sunbirdrc.pojos.Response), as
 * returned by create / update / delete and by every error: the payload sits in
 * `result`, and `params.status` says whether the call succeeded.
 */
function envelope(action: 'create' | 'update' | 'delete' | 'read', result: unknown, errmsg = '') {
  const failed = errmsg !== '';
  return {
    id: `sunbird-rc.registry.${action}`,
    ver: '1.0',
    ets: Date.now(),
    params: { resmsgid: '', msgid: randomUUID(), err: '', status: failed ? 'UNSUCCESSFUL' : 'SUCCESSFUL', errmsg },
    responseCode: failed ? 'ERROR' : 'OK',
    result,
  };
}

/**
 * The registry's search filter semantics (dev.sunbirdrc.registry.util.
 * SearchUtil): each filter is `{ <field path>: { <operator>: value } }`, and a
 * record matches when every filter does. The mock covers the common operators.
 */
function matchesFilters(record: Record<string, any>, filters: Record<string, any>): boolean {
  return Object.entries(filters ?? {}).every(([path, cond]) => {
    const actual = path.split('.').reduce<any>((v, k) => (v == null ? v : v[k]), record);
    return Object.entries((cond ?? {}) as Record<string, any>).every(([op, expected]) => {
      const a = actual == null ? '' : String(actual);
      const e = String(expected);
      switch (op) {
        case 'eq': return a === e;
        case 'neq': return a !== e;
        case 'contains': return a.toLowerCase().includes(e.toLowerCase());
        case 'notContains': return !a.toLowerCase().includes(e.toLowerCase());
        case 'startsWith': return a.startsWith(e);
        case 'endsWith': return a.endsWith(e);
        case 'gt': return Number(actual) > Number(expected);
        case 'gte': return Number(actual) >= Number(expected);
        case 'lt': return Number(actual) < Number(expected);
        case 'lte': return Number(actual) <= Number(expected);
        case 'or': return Array.isArray(expected) && expected.map(String).includes(a);
        default: return true;
      }
    });
  });
}

/** The registry's paged search result (SearchResponse): totalCount + data. */
function searchResult(records: any[], limit = 100, offset = 0) {
  return { totalCount: records.length, data: records.slice(offset, offset + limit) };
}

const plugin: MockSystemPlugin = {
  name: 'sunbird-rc',
  credential: {
    type: 'apikey',
    authHeader: { scheme: 'bearer', value: 'mock-token' },
    fields: [
      { name: 'baseUrl', role: 'url' },
      { name: 'token', role: 'secret', secret: { charset: 'hex', length: 40 } },
    ],
  },

  usage,
  guide,

  async overrides(app: FastifyInstance, store: DataStore, _config: SystemConfig) {
    // --- Registry: list an entity type's records ---
    // The real registry scopes this to the caller's own records (osOwner); the
    // mock has no users, so the caller owns everything.
    app.get('/api/v1/:entity', async (req) => {
      const entity = String((req.params as Record<string, any>).entity);
      return searchResult(store.list(entity));
    });

    // --- Registry: search an entity type by filters ---
    app.post('/api/v1/:entity/search', async (req) => {
      const entity = String((req.params as Record<string, any>).entity);
      const body = (req.body ?? {}) as Record<string, any>;
      const hits = store.list(entity, (r) => matchesFilters(r, body.filters ?? {}));
      return searchResult(hits, Number(body.limit ?? 100), Number(body.offset ?? 0));
    });

    // --- Registry: create a record under an entity collection ---
    app.post('/api/v1/:entity', async (req, reply) => {
      const entity = String((req.params as Record<string, any>).entity);
      const body = (req.body ?? {}) as Record<string, any>;
      const osid = randomUUID();
      const record = {
        id: randomUUID(),
        ...body,
        osid,
      };
      store.create(entity, osid, record);
      reply.code(200);
      return envelope('create', { [entity]: { osid } });
    });

    // --- Registry: read a record by osid ---
    app.get('/api/v1/:entity/:id', async (req, reply) => {
      const params = req.params as Record<string, any>;
      const found = store.get(String(params.entity), String(params.id));
      if (!found) {
        reply.code(404);
        return envelope('read', '', `${params.entity} ${params.id} not found`);
      }
      return found;
    });

    // --- Registry: replace a record ---
    app.put('/api/v1/:entity/:id', async (req, reply) => {
      const params = req.params as Record<string, any>;
      const entity = String(params.entity);
      const id = String(params.id);
      const existing = store.get(entity, id);
      if (!existing) {
        reply.code(404);
        return envelope('update', '', `${entity} ${id} not found`);
      }
      const body = (req.body ?? {}) as Record<string, any>;
      const record = { ...body, id: existing.id, osid: id };
      store.replace(entity, id, record);
      return envelope('update', record);
    });

    // --- Registry: delete a record ---
    app.delete('/api/v1/:entity/:id', async (req, reply) => {
      const params = req.params as Record<string, any>;
      const id = String(params.id);
      const deleted = store.destroy(String(params.entity), id);
      if (!deleted) {
        reply.code(404);
        return envelope('delete', '', `${params.entity} ${id} not found`);
      }
      return envelope('delete', '');
    });

    // --- Credentialing: issue a verifiable credential ---
    // Returns 201 with the registry's `credentialResponse` envelope (the signed
    // VC plus its schema id, tags and audit fields), as the issuance API does.
    app.post('/credentials/issue', async (req, reply) => {
      const body = (req.body ?? {}) as Record<string, any>;
      const id = 'did:rcw:' + randomUUID();
      const input = (body.credential ?? {}) as Record<string, any>;
      const issued = buildCredential({
        id,
        credentialSubject: input.credentialSubject ?? {},
        credentialSchemaId: body.credentialSchemaId ?? null,
        tags: body.tags,
      });
      store.create('credentials', id, issued);
      reply.code(201);
      return issued;
    });

    // --- Credentialing: list credentials carrying any of the given tags ---
    // Newest first; each entry is the signed VC with its id (the issuance
    // envelope is not repeated), as CredentialsService.getCredentials does.
    app.get('/credentials', async (req, reply) => {
      const q = (req.query ?? {}) as Record<string, any>;
      if (!q.tags) {
        reply.code(400);
        return { statusCode: 400, message: 'tags is required', error: 'Bad Request' };
      }
      const tags = String(q.tags).split(',').map((t) => t.trim());
      const page = Math.max(1, parseInt(String(q.page ?? '1'), 10) || 1);
      const limit = Math.max(1, parseInt(String(q.limit ?? '10'), 10) || 10);
      return store
        .list('credentials', (c) => (c.tags ?? []).some((t: string) => tags.includes(t)))
        .sort((a, b) => String(b.credential.issuanceDate).localeCompare(String(a.credential.issuanceDate)))
        .slice((page - 1) * limit, page * limit)
        .map((c) => c.credential);
    });

    // --- Credentialing: verify a credential passed in the body ---
    // A VC this mock issued (known id, intact proof) is Active; anything else
    // fails the proof check, the way an unknown signer's would.
    app.post('/credentials/verify', async (req) => {
      const body = (req.body ?? {}) as Record<string, any>;
      const vc = (body.verifiableCredential ?? {}) as Record<string, any>;
      const stored = vc.id ? store.get('credentials', String(vc.id)) : undefined;
      const proofOk = !!stored && stored.credential.proof?.proofValue === vc.proof?.proofValue;
      const expired = !!vc.expirationDate && Date.parse(vc.expirationDate) < Date.now();
      const errors: string[] = [];
      if (!proofOk) errors.push('proof: signature could not be verified against the issuer DID');
      if (expired) errors.push('expired: credential has expired');
      // Each check is listed only when it passed (the spec's enum is just "OK").
      const checks: Record<string, string> = { active: 'OK', revoked: 'OK' };
      if (!expired) checks.expired = 'OK';
      if (proofOk) checks.proof = 'OK';
      return {
        status: !proofOk ? 'Revoked' : expired ? 'Expired' : 'Active',
        checks: [checks],
        warnings: [],
        errors,
      };
    });

    // --- Credentialing: read a credential by id ---
    // getCredential reads the JSON; downloadCredential requests the same path
    // with `Accept: application/pdf` (and parseAs base64) to get a rendered PDF —
    // so we content-negotiate and return the shared dummy PDF for that Accept.
    app.get('/credentials/:id', async (req, reply) => {
      const id = String((req.params as Record<string, any>).id);
      const found = store.get('credentials', id);
      if (!found) {
        reply.code(404);
        return { error: 'not_found' };
      }
      const accept = String((req.headers as Record<string, any>).accept ?? '');
      if (accept.includes('application/pdf')) {
        reply.type('application/pdf');
        return reply.send(examplePdf.bytes());
      }
      // The read returns the verifiable credential itself; the issuance
      // envelope around it (schema id, tags, audit fields) is not repeated.
      return found.credential;
    });

    // --- Credential schemas (credential-schema service) ---
    // Stored per version under `<id>@<version>`, the service's id_version key.
    app.get('/credential-schema', async (req) => {
      const q = (req.query ?? {}) as Record<string, any>;
      const tags = String(q.tags ?? '').split(',').filter(Boolean);
      const page = Math.max(1, parseInt(String(q.page ?? '1'), 10) || 1);
      const limit = Math.max(1, parseInt(String(q.limit ?? '10'), 10) || 10);
      return store
        .list('schemas', (s) => tags.length === 0 || (s.tags ?? []).some((t: string) => tags.includes(t)))
        .slice((page - 1) * limit, page * limit);
    });

    app.post('/credential-schema', async (req, reply) => {
      const body = (req.body ?? {}) as Record<string, any>;
      const input = (body.schema ?? {}) as Record<string, any>;
      if (!input.name || !input.schema) {
        reply.code(400);
        return { statusCode: 400, message: 'schema.name and schema.schema are required', error: 'Bad Request' };
      }
      const created = buildSchema({
        id: input.id ?? `did:schema:${randomUUID()}`,
        version: input.version ?? '1.0.0',
        name: input.name,
        author: input.author,
        schema: input.schema,
        tags: body.tags,
        status: body.status,
      });
      const key = `${created.schema.id}@${created.schema.version}`;
      if (store.get('schemas', key)) {
        reply.code(400);
        return { statusCode: 400, message: `schema ${key} already exists`, error: 'Bad Request' };
      }
      store.create('schemas', key, created);
      reply.code(201);
      return created;
    });

    app.get('/credential-schema/:id/:ver', async (req, reply) => {
      const p = req.params as Record<string, any>;
      const found = store.get('schemas', `${p.id}@${p.ver}`);
      if (!found) {
        reply.code(404);
        return { statusCode: 404, message: 'The record has not been found.', error: 'Not Found' };
      }
      return found;
    });

    // Lifecycle: publish / deprecate a schema version (no body).
    for (const [verb, status] of [['publish', 'PUBLISHED'], ['deprecate', 'DEPRECATED']] as const) {
      app.put(`/credential-schema/${verb}/:id/:ver`, async (req, reply) => {
        const p = req.params as Record<string, any>;
        const key = `${p.id}@${p.ver}`;
        const updated = store.update('schemas', key, { status, updatedAt: new Date().toISOString() });
        if (!updated) {
          reply.code(404);
          return { statusCode: 404, message: 'The record has not been found.', error: 'Not Found' };
        }
        return updated;
      });
    }

    // --- Identity service: DIDs ---
    app.post('/did/generate', async (req, reply) => {
      const body = req.body;
      if (!Array.isArray(body) || body.length === 0) {
        reply.code(400);
        return { statusCode: 400, message: 'Body must be a non-empty array of GenerateDidDTO', error: 'Bad Request' };
      }
      return body.map((item: Record<string, any>) => {
        const method = String(item.method ?? 'rcw');
        const doc = buildDidDoc(`did:${method}:${randomUUID()}`, item.alsoKnownAs ?? [], item.services ?? []);
        store.create('dids', doc.id, doc);
        return doc;
      });
    });

    app.get('/did/resolve/:id', async (req, reply) => {
      const id = String((req.params as Record<string, any>).id);
      const found = store.get('dids', id);
      if (!found) {
        reply.code(404);
        return { statusCode: 404, message: `DID ${id} not found`, error: 'Not Found' };
      }
      return found;
    });

    // --- Health (each NestJS service answers the Terminus shape) ---
    app.get('/health', async () => ({
      status: 'ok',
      info: { database: { status: 'up' } },
      error: {},
      details: { database: { status: 'up' } },
    }));

    // --- OID4VC service: issuer metadata and credential offers ---
    // Published schemas are the OID4VCI credential configurations, as
    // SchemaService.getOid4vciConfigs feeds issuerMetadata().
    const selfUrl = (req: { protocol: string; hostname: string }) => `${req.protocol}://${req.hostname}`;
    app.get('/.well-known/openid-credential-issuer', async (req) => {
      const base = selfUrl(req);
      const supported: Record<string, any> = {};
      for (const s of store.list('schemas', (x) => x.status === 'PUBLISHED')) {
        supported[s.schema.id] = {
          format: 'ldp_vc',
          scope: s.schema.name,
          display: [{ name: s.schema.name }],
          credential_definition: { type: ['VerifiableCredential', s.schema.name] },
        };
      }
      return {
        credential_issuer: base,
        authorization_servers: [base],
        credential_endpoint: `${base}/oid4vc/credential`,
        nonce_endpoint: `${base}/oid4vc/nonce`,
        deferred_credential_endpoint: `${base}/oid4vc/deferred`,
        notification_endpoint: `${base}/oid4vc/notification`,
        credential_configurations_supported: supported,
      };
    });

    app.post('/oid4vc/offer', async (req, reply) => {
      const body = (req.body ?? {}) as Record<string, any>;
      const configId = body.credential_configuration_id;
      const schema = configId
        ? store.list('schemas', (s) => s.schema.id === configId && s.status === 'PUBLISHED')[0]
        : undefined;
      if (!schema) {
        reply.code(400);
        return { statusCode: 400, message: `Credential configuration '${configId}' is not enabled for OID4VCI`, error: 'Bad Request' };
      }
      if (body.tx_code_required) {
        reply.code(400);
        return { statusCode: 400, message: 'tx_code_required offers are not supported', error: 'Bad Request' };
      }
      const id = randomUUID();
      const base = selfUrl(req);
      const offer = {
        credential_issuer: base,
        credential_configuration_ids: [configId],
        grants: {
          'urn:ietf:params:oauth:grant-type:pre-authorized_code': { 'pre-authorized_code': randomUUID().replace(/-/g, '') },
        },
      };
      store.create('offers', id, { offer, claims: body.claims ?? {}, issuer: ISSUER_DID });
      const offerUri = `${base}/oid4vc/offer/${id}`;
      reply.code(201);
      return {
        offer_id: id,
        credential_offer_uri: offerUri,
        credential_offer: offer,
        qr_data: `openid-credential-offer://?credential_offer_uri=${encodeURIComponent(offerUri)}`,
      };
    });
  },

  seed,
};

export default plugin;
