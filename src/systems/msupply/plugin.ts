import type { FastifyInstance } from 'fastify';
import type { MockSystemPlugin, SystemConfig } from '../types.js';
import type { DataStore } from '../../store.js';
import { execute } from './graphql.js';
import { buildResolvers } from './resolvers.js';
import { seed } from './seed.js';
import { usage } from './usage.js';
import { guide } from './guide.js';

/**
 * mSupply / Open mSupply (open-source pharmaceutical supply-chain system). The
 * msupply adaptor talks GraphQL over a single POST /graphql endpoint: it first
 * runs an `authToken` query to get a Bearer token (unless a token is supplied),
 * then sends its query. `graphql.ts` runs the document, `resolvers.ts` holds the
 * root fields it can reach.
 *
 * As on the real server every answer is HTTP 200: a document that can't run
 * (syntax, an unknown field) answers `{ data: null, errors }`, and a refused
 * write answers a typed error inside `data`. The token is not checked.
 */
const plugin: MockSystemPlugin = {
  name: 'msupply',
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

  async overrides(app: FastifyInstance, store: DataStore, _config: SystemConfig) {
    const roots = buildResolvers(store);
    app.post('/graphql', async (req) => execute(req.body, roots));
  },

  seed,
};

export default plugin;
