import { randomUUID } from 'node:crypto';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { MockSystemPlugin, SystemConfig } from '../types.js';
import type { DataStore } from '../../store.js';
import { paginate } from '../../engine/response-generator.js';
import { seed } from './seed.js';
import { usage } from './usage.js';
import { guide } from './guide.js';

/**
 * OpenLMIS v3 (logistics-management Digital Public Good). The openlmis adaptor
 * is a generic client (get/post/put/request) hitting relative paths under /api.
 * Faithful quirks:
 *  - OAuth2 token: POST /api/oauth/token returns `{ access_token, token_type,
 *    expires_in }` (accept-all; the bearer is ignored afterwards).
 *  - Reference-data list endpoints paginate with Spring Data's
 *    `{ content, totalElements, totalPages, size, number, ... }` envelope.
 */

/** Build a Spring Data REST page envelope around a slice of items. */
function springPage(all: any[], req: FastifyRequest): Record<string, any> {
  const q = (req.query ?? {}) as Record<string, any>;
  const size = intParam(q.size, all.length || 1);
  const number = intParam(q.page, 0);
  const page = paginate(all, { offset: number * size, limit: size });
  const totalPages = size > 0 ? Math.ceil(all.length / size) : 1;
  return {
    content: page.items,
    totalElements: all.length,
    totalPages,
    size,
    number,
    numberOfElements: page.items.length,
    first: number === 0,
    last: number >= totalPages - 1,
    sort: { sorted: false, empty: true, unsorted: true },
  };
}

function intParam(value: unknown, fallback: number): number {
  const n = typeof value === 'string' ? parseInt(value, 10) : NaN;
  return Number.isFinite(n) && n >= 0 ? n : fallback;
}

/**
 * Read a boolean query parameter. OpenLMIS declares `emergency` as a boolean,
 * but query values arrive as strings (and Fastify hands back an array when a
 * parameter repeats), so accept `true`/`false` in any case and fall back to
 * `false` the way an omitted flag behaves.
 */
function boolParam(value: unknown): boolean {
  const raw = Array.isArray(value) ? value[value.length - 1] : value;
  if (typeof raw === 'boolean') return raw;
  return typeof raw === 'string' && raw.trim().toLowerCase() === 'true';
}

const plugin: MockSystemPlugin = {
  name: 'openlmis',
  credential: {
    type: 'userpass',
    fields: [
      { name: 'baseUrl', role: 'url' },
      { name: 'username', role: 'username', value: 'admin' },
      { name: 'password', role: 'secret', secret: { charset: 'alnum', length: 16 } },
      { name: 'clientId', role: 'static', value: 'user-client' },
      { name: 'clientSecret', role: 'secret', secret: { charset: 'hex', length: 32 } },
    ],
  },

  usage,
  guide,

  async overrides(app: FastifyInstance, store: DataStore, _config: SystemConfig) {
    // The openlmis adaptor's authorize() hardcodes `Content-Type: application/json`
    // on the token request but sends no body (grant_type/username/password ride in
    // the query string), and get()/put() likewise set that header with a null body.
    // Fastify's built-in JSON parser 400s on an empty body, so replace it (scoped to
    // this system) with one that treats an empty body as `{}`.
    app.removeContentTypeParser('application/json');
    app.addContentTypeParser(
      'application/json',
      { parseAs: 'string' },
      (_req: unknown, body: string, done: (err: Error | null, body?: any) => void) => {
        if (!body || body.trim() === '') {
          done(null, {});
          return;
        }
        try {
          done(null, JSON.parse(body));
        } catch (err) {
          done(err as Error, undefined);
        }
      }
    );

    // --- OAuth2 token (accept any client credentials). ---
    app.post('/api/oauth/token', async (_req, reply) => {
      reply.code(200);
      return {
        access_token: 'mock_openlmis_token',
        token_type: 'bearer',
        expires_in: 3600,
        scope: 'read write',
        referenceDataUserId: randomUUID(),
      };
    });

    // --- Paginated reference-data + requisitions (Spring page envelope). ---
    for (const collection of ['facilities', 'orderables', 'requisitions', 'programs', 'manufacturers'] as const) {
      app.get(`/api/${collection}`, async (req) => springPage(store.list(collection), req));

      app.get(`/api/${collection}/:id`, async (req, reply) => {
        const id = String((req.params as Record<string, any>).id);
        const found = store.get(collection, id);
        if (found === undefined) {
          reply.code(404);
          return { message: `${collection} ${id} not found`, messageKey: 'error.notFound' };
        }
        return found;
      });

      // Update a resource (PUT is a full replace in the reference-data API).
      app.put(`/api/${collection}/:id`, async (req) => {
        const id = String((req.params as Record<string, any>).id);
        const body = (req.body ?? {}) as Record<string, any>;
        const existing = store.get(collection, id);
        const record = { ...(existing ?? {}), ...body, id };
        store.create(collection, id, record);
        return record;
      });
    }

    // --- Create a manufacturer (referencedata; code, name and countryCode are
    // required by the vendor schema). ---
    app.post('/api/manufacturers', async (req, reply) => {
      const body = (req.body ?? {}) as Record<string, any>;
      const missing = ['code', 'name', 'countryCode'].filter((k) => typeof body[k] !== 'string' || !body[k]);
      if (missing.length) {
        reply.code(400);
        return { message: `${missing.join(', ')} required`, messageKey: 'referenceData.error.manufacturer.invalid' };
      }
      const id = randomUUID();
      const record = { active: true, address: null, email: null, extraData: null, ...body, id };
      store.create('manufacturers', id, record);
      reply.code(201);
      return record;
    });

    // --- Create a requisition (POST /api/requisitions/initiate is the real
    // trigger; accept a plain POST /api/requisitions for the generic adaptor). ---
    app.post('/api/requisitions', async (req, reply) => {
      const body = (req.body ?? {}) as Record<string, any>;
      const id = typeof body.id === 'string' && body.id ? body.id : randomUUID();
      const record = { status: 'INITIATED', emergency: false, ...body, id };
      store.create('requisitions', id, record);
      reply.code(201);
      return record;
    });

    // POST /api/requisitions/initiate?program=&facility=&emergency= — OpenLMIS's
    // real initiate endpoint; creates a skeleton requisition. The spec marks
    // program, facility and emergency as required query parameters; the mock is
    // lenient about their presence (like the rest of its accept-all surface) but
    // honours every one of them.
    app.post('/api/requisitions/initiate', async (req, reply) => {
      const q = (req.query ?? {}) as Record<string, any>;
      const id = randomUUID();
      const record = {
        id,
        status: 'INITIATED',
        emergency: boolParam(q.emergency),
        program: { id: q.program },
        facility: { id: q.facility },
        processingPeriod: { id: q.processingPeriod },
        requisitionLineItems: [],
      };
      store.create('requisitions', id, record);
      reply.code(201);
      return record;
    });
  },

  seed,
};

export default plugin;
