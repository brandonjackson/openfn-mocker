import type { FastifyInstance } from 'fastify';
import type { MockSystemPlugin, SystemConfig } from '../types.js';
import type { DataStore } from '../../store.js';
import { seed } from './seed.js';
import { usage } from './usage.js';
import { guide } from './guide.js';

/**
 * Telerivet's REST API (api.telerivet.com). The telerivet adaptor exposes one
 * API function, send(), which POSTs a JSON body to
 * /v1/projects/{projectId}/messages/send with the API key as the Basic-auth
 * username (no password). It has no generic request helper, so that one
 * operation is the whole surface a job can reach.
 *
 * The response is the spec's Message object for a freshly queued outgoing
 * message. Errors use Telerivet's envelope: { error: { message, code, param } }.
 */

const FROM_NUMBER = '+16505550001';
const PHONE_ID = 'PN4d246818d0ecd1fa';

function id(prefix: string): string {
  let out = '';
  for (let i = 0; i < 16; i++) out += Math.floor(Math.random() * 16).toString(16);
  return prefix + out;
}

/** A stable contact id for a phone number, so repeat sends reach the same contact. */
function contactIdFor(number: string): string {
  let h = 0;
  for (const ch of number) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return 'CT' + h.toString(16).padStart(8, '0') + 'a1299c3d';
}

function error(code: string, message: string, param?: string) {
  return { error: { message, code, ...(param ? { param } : {}) } };
}

const TYPES = ['text', 'sms', 'mms', 'ussd', 'call', 'chat', 'service'];

const plugin: MockSystemPlugin = {
  name: 'telerivet',
  // A key is required, so the sandbox and the conformance run attach one and
  // reach the 200 responses. `/v1` is exempt from the shared enforcement only
  // so the handler can answer a missing key itself, with Telerivet's error
  // envelope instead of the mock's generic 401 body.
  auth: { required: true, schemes: ['basic'], exemptPaths: ['/v1'] },
  credential: {
    type: 'apikey',
    authHeader: { scheme: 'basic', userField: 'apiKey' },
    fields: [
      { name: 'baseUrl', role: 'url' },
      { name: 'projectId', role: 'static', value: '{{project_id}}' },
      { name: 'apiKey', role: 'secret', secret: { charset: 'alnum', length: 32 } },
    ],
  },
  // The adaptor builds its URL from a literal https://api.telerivet.com and
  // reads no base URL from the credential (the `baseUrl` field above is
  // inert), so `pnpm test:usage` aliases that host to the mock. See src/systems/types.ts `hostAliases` and the README's
  // "Local network aliasing".
  hostAliases: ['api.telerivet.com'],

  usage,
  guide,

  async overrides(app: FastifyInstance, _store: DataStore, config: SystemConfig) {
    app.post('/v1/projects/:projectId/messages/send', async (req, reply) => {
      // Telerivet answers a missing key with its own error envelope.
      if (!req.headers.authorization) {
        reply.code(401);
        return error('unauthorized', 'An API key is required (HTTP Basic auth, API key as the username).');
      }

      const { projectId } = req.params as { projectId: string };
      if (config.project_id && projectId !== config.project_id) {
        reply.code(404);
        return error('not_found', `Project ${projectId} not found`);
      }

      const body = (req.body ?? {}) as Record<string, any>;
      const type = body.message_type ?? 'text';
      if (!TYPES.includes(type)) {
        reply.code(400);
        return error('invalid_param', `message_type must be one of: ${TYPES.join(', ')}`, 'message_type');
      }
      if (!body.to_number && !body.contact_id) {
        reply.code(400);
        return error('missing_param', 'Either to_number or contact_id is required', 'to_number');
      }
      const needsContent = !['call', 'service', 'mms'].includes(type);
      if (needsContent && (typeof body.content !== 'string' || body.content === '')) {
        reply.code(400);
        return error('missing_param', 'content is required', 'content');
      }

      const now = Math.floor(Date.now() / 1000);
      const messageId = id('SM');
      const toNumber = body.to_number ? String(body.to_number) : '+16505550123';
      return {
        id: messageId,
        direction: 'outgoing',
        status: 'queued',
        // `text` means "the route's default text type", which is SMS here.
        message_type: type === 'text' ? 'sms' : type,
        source: 'api',
        time_created: now,
        time_sent: null,
        time_updated: now,
        from_number: FROM_NUMBER,
        to_number: toNumber,
        ...(typeof body.content === 'string' ? { content: body.content } : {}),
        starred: false,
        simulated: false,
        vars: body.vars && typeof body.vars === 'object' ? body.vars : {},
        priority: Number.isInteger(body.priority) ? body.priority : 1,
        send_attempts: 0,
        track_clicks: body.track_clicks === true,
        phone_id: PHONE_ID,
        contact_id: body.contact_id ? String(body.contact_id) : contactIdFor(toNumber),
        ...(body.route_id ? { route_id: String(body.route_id) } : {}),
        project_id: projectId,
        url: `https://telerivet.com/p/${projectId}/message/${messageId}`,
      };
    });
  },

  seed,
};

export default plugin;
