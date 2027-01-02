import type { FastifyInstance } from 'fastify';
import type { MockSystemPlugin } from '../types.js';
import type { DataStore } from '../../store.js';
import { registerCaseV2 } from './case-v2.js';
import { registerCurrentApis } from './current-api.js';
import { registerDataApi } from './data-api.js';
import { registerOtherApis } from './other-api.js';
import { guide } from './guide.js';
import { seed } from './seed.js';
import { usage } from './usage.js';

/**
 * CommCare HQ (port 4011), after its source (dimagi/commcare-hq 242d100):
 *
 *   - data-api.ts     the Data API's resources, at `{resource}/v1/` and `v0.5/{resource}/`
 *   - case-v2.ts      Case API v2
 *   - current-api.ts  Location API v2 and bulk form actions
 *   - other-api.ts    form submission, uploads, messaging, OData and Enterprise feeds
 *
 * They share one store, so a case made by a form, by v2 or by an inbound API is
 * the same case everywhere. Auth is accept-all (handled by createSystemServer);
 * permissions, feature flags and rate limits are not enforced.
 */
const plugin: MockSystemPlugin = {
  name: 'commcare',
  // CommCare accepts HTTP Basic or an `Authorization: ApiKey <user>:<key>` header.
  auth: { required: true, schemes: ['basic', 'apikey'] },
  credential: {
    type: 'userpass',
    authHeader: { scheme: 'basic', userField: 'username', passField: 'password' },
    fields: [
      { name: 'hostUrl', role: 'url' },
      { name: 'domain', role: 'static', value: '{{domain}}' },
      { name: 'appId', role: 'static', value: 'abc123' },
      { name: 'username', role: 'email', value: 'user@test.com' },
      { name: 'password', role: 'secret', secret: { charset: 'alnum', length: 16 } },
    ],
  },

  usage,
  guide,

  async overrides(app: FastifyInstance, store: DataStore) {
    // submitXls / bulk send multipart/form-data; the parts are read in other-api.ts.
    try {
      app.addContentTypeParser(
        'multipart/form-data',
        { parseAs: 'string' },
        (_req: unknown, body: string, done: (err: Error | null, body?: any) => void) => done(null, body)
      );
    } catch {
      /* already registered */
    }
    registerCaseV2(app, store);
    registerCurrentApis(app, store);
    registerDataApi(app, store);
    registerOtherApis(app, store);
  },

  seed,
};

export default plugin;
