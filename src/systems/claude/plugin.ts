import type { FastifyInstance } from 'fastify';
import type { MockSystemPlugin, SystemConfig } from '../types.js';
import type { DataStore } from '../../store.js';
import { seed } from './seed.js';
import { usage } from './usage.js';
import { guide } from './guide.js';

/**
 * Anthropic's Claude API (api.anthropic.com). The claude adaptor exposes one
 * API function, prompt(), which calls client.messages.create in
 * @anthropic-ai/sdk: POST /v1/messages with the key in an `x-api-key` header
 * and an `anthropic-version` header. It has no generic request helper, so that
 * one operation is the whole surface a job can reach.
 *
 * Responses are the spec's Message object with every required key present
 * (stop_sequence, stop_details, diagnostics, container and the nullable usage
 * breakdowns are sent as explicit nulls, as the real API does). Errors use the
 * API's own envelope: { type: 'error', error: { type, message }, request_id }.
 */

const REPLY = 'This is a mock Claude response.';

/** A rough token count: about four characters per token, never zero. */
function tokens(value: unknown): number {
  const text = typeof value === 'string' ? value : JSON.stringify(value ?? '');
  return Math.max(1, Math.ceil(text.length / 4));
}

function id(prefix: string): string {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz123456789';
  let out = '';
  for (let i = 0; i < 24; i++) out += alphabet[Math.floor(Math.random() * alphabet.length)];
  return prefix + out;
}

function error(type: string, message: string) {
  return { type: 'error', error: { type, message }, request_id: id('req_') };
}

const plugin: MockSystemPlugin = {
  name: 'claude',
  // A key is required, so the sandbox and the conformance run attach one and
  // reach the 200 responses. `/v1` is exempt from the shared enforcement only
  // so the handler can answer a missing key itself, with Anthropic's error
  // envelope instead of the mock's generic 401 body.
  auth: { required: true, schemes: ['apikey', 'bearer'], exemptPaths: ['/v1'] },
  credential: {
    type: 'apikey',
    // The adaptor's SDK sends the key as `x-api-key`; the sandbox can only set
    // `Authorization`, which the handler accepts as well.
    authHeader: { scheme: 'bearer', passField: 'apiKey' },
    fields: [
      { name: 'baseUrl', role: 'url' },
      { name: 'apiKey', role: 'secret', secret: { charset: 'alnum', length: 95, prefix: 'sk-ant-api03-' } },
    ],
  },
  // The adaptor passes `baseUrl` to the SDK, whose option is spelled `baseURL`,
  // so the credential's baseUrl never takes effect and every request goes to
  // api.anthropic.com. `pnpm test:usage` aliases that host to the mock. See
  // src/systems/types.ts `hostAliases` and the README's "Local network aliasing".
  hostAliases: ['api.anthropic.com'],

  usage,
  guide,

  async overrides(app: FastifyInstance, _store: DataStore, _config: SystemConfig) {
    app.post('/v1/messages', async (req, reply) => {
      // The real API answers a missing key with 401 authentication_error.
      if (!req.headers['x-api-key'] && !req.headers.authorization) {
        reply.code(401);
        return error('authentication_error', 'x-api-key header is required');
      }

      const body = (req.body ?? {}) as Record<string, any>;
      for (const field of ['model', 'max_tokens', 'messages']) {
        if (body[field] === undefined || body[field] === null) {
          reply.code(400);
          return error('invalid_request_error', `${field}: Field required`);
        }
      }
      if (!Array.isArray(body.messages) || body.messages.length === 0) {
        reply.code(400);
        return error('invalid_request_error', 'messages: at least one message is required');
      }
      if (!Number.isInteger(body.max_tokens) || body.max_tokens < 1) {
        reply.code(400);
        return error('invalid_request_error', 'max_tokens: Input should be greater than or equal to 1');
      }

      // Honour max_tokens the way the API does: a reply that does not fit is
      // cut short and reported with stop_reason 'max_tokens'.
      const full = tokens(REPLY);
      const truncated = body.max_tokens < full;
      const text = truncated ? REPLY.slice(0, body.max_tokens * 4) : REPLY;

      return {
        id: id('msg_'),
        type: 'message',
        role: 'assistant',
        model: String(body.model),
        content: [{ type: 'text', text, citations: null }],
        stop_reason: truncated ? 'max_tokens' : 'end_turn',
        stop_sequence: null,
        stop_details: null,
        usage: {
          input_tokens: tokens(body.messages) + (body.system ? tokens(body.system) : 0),
          output_tokens: truncated ? body.max_tokens : full,
          cache_creation: null,
          cache_creation_input_tokens: null,
          cache_read_input_tokens: null,
          inference_geo: null,
          output_tokens_details: null,
          server_tool_use: null,
          service_tier: 'standard',
          speed: null,
        },
        diagnostics: null,
        container: null,
      };
    });
  },

  seed,
};

export default plugin;
