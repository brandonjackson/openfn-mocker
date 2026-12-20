import type { FastifyInstance, FastifyReply } from 'fastify';
import type { MockSystemPlugin, SystemConfig } from '../types.js';
import type { DataStore } from '../../store.js';
import { seed } from './seed.js';
import { usage } from './usage.js';
import { guide } from './guide.js';
import { registerFhir } from './fhir.js';

/**
 * OpenConceptLab (OCL) — open terminology management. The ocl adaptor reads the
 * OCL REST API by path: get(path) hits <baseUrl>/<path>, and getMappings builds
 * <baseUrl>/<ownerType>/<ownerId>/<repository>/<repositoryId>/<version>/mappings
 * (defaults orgs / collections / HEAD). Real OCL uses `Authorization: Token
 * <token>` — accept-all here. List endpoints return bare JSON arrays; single
 * resources return the object.
 *
 * Credential URL field: the adaptor's configuration-schema.json names it
 * `hostUrl`, but the *compiled adaptor* actually reads `state.configuration.baseUrl`
 * (an upstream inconsistency) — so we expose `baseUrl`, which is what the adaptor
 * dereferences to reach this mock.
 */

/**
 * OCL paginates in *headers*, not in the body: its list views serialize the page
 * as a bare JSON array and hang `num_found` / `num_returned` / `pages` /
 * `page_number` off the response (`ListWithHeadersMixin` in oclapi2). `next` and
 * `previous` are only present when such a page exists, which for the seeded
 * single page is never.
 */
function listPage(reply: FastifyReply, items: any[]): any[] {
  reply.header('num_found', String(items.length));
  reply.header('num_returned', String(items.length));
  reply.header('pages', '1');
  reply.header('page_number', '1');
  return items;
}

const plugin: MockSystemPlugin = {
  name: 'ocl',
  credential: {
    type: 'userpass',
    fields: [
      { name: 'baseUrl', role: 'url' },
      { name: 'username', role: 'username', value: 'admin' },
      { name: 'password', role: 'secret', secret: { charset: 'alnum', length: 16 } },
    ],
  },

  usage,
  guide,

  async overrides(app: FastifyInstance, store: DataStore, config: SystemConfig) {
    // --- FHIR R4 terminology service (fhir.openconceptlab.org in production). ---
    registerFhir(app, store, `http://localhost:${config.port}`);

    // --- Mappings (getMappings): both collections and sources repositories. ---
    const mappings = async (_req: unknown, reply: FastifyReply) => listPage(reply, store.list('mappings'));
    app.get('/orgs/:ownerId/collections/:repo/:version/mappings', mappings);
    app.get('/orgs/:ownerId/sources/:repo/:version/mappings', mappings);

    // --- Concepts. A versioned repo path and the plain get() path both work. ---
    const concepts = async (_req: unknown, reply: FastifyReply) => listPage(reply, store.list('concepts'));
    app.get('/orgs/:ownerId/collections/:repo/:version/concepts', concepts);
    app.get('/orgs/:ownerId/sources/:repo/concepts', concepts);

    // --- Source metadata / list ---
    app.get('/orgs/:ownerId/sources/:repo', async (req, reply) => {
      const { repo } = req.params as Record<string, any>;
      const found = store.get('sources', repo);
      if (found === undefined) {
        reply.code(404);
        return { detail: 'Not found.' };
      }
      return found;
    });
    app.get('/orgs/:ownerId/sources', async (_req, reply) => listPage(reply, store.list('sources')));

    // --- Source versions and a single concept within a source. ---
    app.get('/orgs/:ownerId/sources/:repo/versions', async (_req, reply) =>
      listPage(reply, store.list('sourceVersions')),
    );
    app.get('/orgs/:ownerId/sources/:repo/concepts/:concept', async (req, reply) => {
      const { concept } = req.params as Record<string, any>;
      const found = store.get('concepts', concept);
      if (found === undefined) {
        reply.code(404);
        return { detail: 'Not found.' };
      }
      return found;
    });

    // Mappings that start from one concept (e.g. CIEL -> ICD-10).
    app.get('/orgs/:ownerId/sources/:repo/concepts/:concept/mappings', async (req, reply) => {
      const { concept } = req.params as Record<string, any>;
      if (store.get('concepts', concept) === undefined) {
        reply.code(404);
        return { detail: 'Not found.' };
      }
      return listPage(reply, store.list('mappings', (m: any) => m.from_concept_code === concept));
    });

    // --- An org's collections, and its landing-page banner (OCL 2.3.290+). ---
    app.get('/orgs/:ownerId/collections', async (_req, reply) => listPage(reply, store.list('collections')));
    app.get('/orgs/:ownerId/banner', async (req, reply) => {
      const { ownerId } = req.params as Record<string, any>;
      const found = store.get('banners', ownerId);
      if (found === undefined) {
        reply.code(404);
        return { detail: 'Not found.' };
      }
      return found;
    });

    // --- Global (cross-owner) search. OCL's top-level list views take `q` as a
    // free-text search; here it matches id and display/name case-insensitively. ---
    const search = (items: any[], q: unknown) => {
      if (typeof q !== 'string' || q === '') return items;
      const needle = q.toLowerCase();
      return items.filter((i) =>
        [i.id, i.display_name, i.name, i.to_concept_name].some(
          (v) => typeof v === 'string' && v.toLowerCase().includes(needle),
        ),
      );
    };
    const globalList = (collection: string) => async (req: any, reply: FastifyReply) =>
      listPage(reply, search(store.list(collection), (req.query as Record<string, unknown>)?.q));
    app.get('/concepts', globalList('concepts'));
    app.get('/mappings', globalList('mappings'));
    app.get('/sources', globalList('sources'));
    app.get('/collections', globalList('collections'));
    app.get('/orgs', async (_req, reply) =>
      listPage(
        reply,
        store.list('orgs').map(({ id, name, url, type, description }: any) => ({ id, name, url, type, description })),
      ),
    );
    // Repositories of every kind (sources and collections together).
    app.get('/repos', async (req, reply) =>
      listPage(
        reply,
        search([...store.list('sources'), ...store.list('collections')], (req.query as Record<string, unknown>)?.q),
      ),
    );

    // --- A user's profile ---
    app.get('/users/:user', async (req, reply) => {
      const { user } = req.params as Record<string, any>;
      const found = store.get('users', user);
      if (found === undefined) {
        reply.code(404);
        return { detail: 'Not found.' };
      }
      return found;
    });

    // --- Organization metadata ---
    app.get('/orgs/:ownerId', async (req, reply) => {
      const { ownerId } = req.params as Record<string, any>;
      const found = store.get('orgs', ownerId);
      if (found === undefined) {
        reply.code(404);
        return { detail: 'Not found.' };
      }
      return found;
    });
  },

  seed,
};

export default plugin;
