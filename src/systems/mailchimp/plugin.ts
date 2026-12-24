import type { FastifyInstance } from 'fastify';
import type { MockSystemPlugin, SystemConfig } from '../types.js';
import type { DataStore } from '../../store.js';
import { registerAccount } from './account.js';
import { registerAudiences } from './audiences.js';
import { registerCampaigns } from './campaigns.js';
import { registerCommerce } from './commerce.js';
import { selectFields } from './shared.js';
import { seed } from './seed.js';
import { usage } from './usage.js';
import { guide } from './guide.js';

/**
 * Mailchimp Marketing API 3.0. The adaptor authenticates with HTTP Basic (any
 * username plus the API key as the password) against
 * `https://<server>.api.mailchimp.com/3.0`. Its named functions cover audiences
 * (lists), members, tags and batches; `get()`, `post()` and `request()` reach
 * the rest of the API.
 *
 * Members are keyed by the MD5 hash of their lowercased email (the
 * `subscriber_hash`), and any member route also takes the email address itself.
 * Every list route pages with `count` / `offset` (10 at a time by default) and
 * takes `fields` / `exclude_fields`. Errors are problem-detail documents.
 *
 * The routes live in audiences.ts, campaigns.ts (with reports), commerce.ts and
 * account.ts.
 */
const plugin: MockSystemPlugin = {
  name: 'mailchimp',
  auth: { required: true, schemes: ['basic'] },
  credential: {
    type: 'apikey',
    authHeader: { scheme: 'basic', user: 'anystring', passField: 'apiKey' },
    fields: [
      { name: 'baseUrl', role: 'url' },
      { name: 'server', role: 'static', value: 'us1' },
      { name: 'apiKey', role: 'secret', secret: { charset: 'hex', length: 32 } },
    ],
  },
  // The Mailchimp SDK builds https://<server>.api.mailchimp.com/3.0 (server is
  // the static `us1` here) and never reads a base URL (the `baseUrl` field above
  // is inert), so `pnpm test:usage` aliases the derived host to the mock. See
  // src/systems/types.ts `hostAliases`.
  hostAliases: ['us1.api.mailchimp.com'],

  usage,
  guide,

  async overrides(app: FastifyInstance, store: DataStore, _config: SystemConfig) {
    // Before the routes: a hook applies only to those registered after it.
    app.addHook('preSerialization', async (req, reply, payload) => (reply.statusCode < 300 ? selectFields(req, payload) : payload));
    registerAudiences(app, store);
    registerCampaigns(app, store);
    registerCommerce(app, store);
    registerAccount(app, store);
  },

  seed,
};

export default plugin;
