import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { MockSystemPlugin, SystemConfig } from '../types.js';
import type { DataStore } from '../../store.js';
import { seed } from './seed.js';
import { usage } from './usage.js';
import { guide } from './guide.js';

/**
 * OpenAI's API (api.openai.com/v1). The chatgpt adaptor exposes two API
 * functions, both through the `openai` SDK with the key as a Bearer token:
 *
 *   prompt(message, opts?)        client.chat.completions.create -> POST /v1/chat/completions
 *   deepResearch(message, opts?)  client.responses.create        -> POST /v1/responses
 *
 * It has no generic request helper, so those two operations are the whole
 * surface a job can reach.
 *
 * Responses are the spec's chat completion and Response objects with every
 * required key present (the Response's nullable keys are sent as explicit
 * nulls, as the real API does). Errors use the API's own envelope:
 * { error: { message, type, param, code } }.
 */

const REPLY = 'This is a mock ChatGPT response.';
const SOURCE = { title: 'OpenFn documentation', url: 'https://docs.openfn.org/' };
const REPORT = `This is a mock deep research report. Source: ${SOURCE.title} (${SOURCE.url}).`;

/** The tools one of which a deep research model must be given. */
const RESEARCH_TOOLS = ['web_search_preview', 'web_search', 'file_search', 'mcp'];

/** A rough token count: about four characters per token, never zero. */
function tokens(value: unknown): number {
  const text = typeof value === 'string' ? value : JSON.stringify(value ?? '');
  return Math.max(1, Math.ceil(text.length / 4));
}

function id(prefix: string, length = 29): string {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz123456789';
  let out = '';
  for (let i = 0; i < length; i++) out += alphabet[Math.floor(Math.random() * alphabet.length)];
  return prefix + out;
}

function error(message: string, param: string | null = null, code: string | null = null) {
  return { error: { message, type: 'invalid_request_error', param, code } };
}

function missing(param: string) {
  return error(`Missing required parameter: '${param}'.`, param, 'missing_required_parameter');
}

/**
 * The checks both endpoints share, starting with the API's own 401 envelope
 * for a missing key (see `auth` on the plugin). Returns the error body to
 * send, or undefined when the request may proceed.
 */
function reject(req: FastifyRequest, reply: FastifyReply, body: Record<string, any>) {
  if (!req.headers.authorization) {
    reply.code(401);
    return error(
      "You didn't provide an API key. You need to provide your API key in an Authorization header using Bearer auth (i.e. Authorization: Bearer YOUR_KEY).",
    );
  }
  if (typeof body.model !== 'string' || body.model === '') {
    reply.code(400);
    return error('you must provide a model parameter');
  }
  if (body.stream) {
    reply.code(400);
    return error('The mock does not stream responses; send the request without stream.', 'stream');
  }
  return undefined;
}

const plugin: MockSystemPlugin = {
  name: 'chatgpt',
  // A key is required, so the sandbox and the conformance run attach one and
  // reach the 200 responses. `/v1` is exempt from the shared enforcement only
  // so the handlers can answer a missing key themselves, with OpenAI's error
  // envelope instead of the mock's generic 401 body.
  auth: { required: true, schemes: ['bearer'], exemptPaths: ['/v1'] },
  credential: {
    type: 'apikey',
    authHeader: { scheme: 'bearer', passField: 'apiKey' },
    fields: [
      { name: 'baseUrl', role: 'url' },
      { name: 'apiKey', role: 'secret', secret: { charset: 'alnum', length: 48, prefix: 'sk-proj-' } },
    ],
  },
  // The adaptor passes `baseUrl` to the SDK, whose option is spelled `baseURL`,
  // so the credential's baseUrl never takes effect and every request goes to
  // api.openai.com. `pnpm test:usage` aliases that host to the mock. See
  // src/systems/types.ts `hostAliases` and the README's "Local network aliasing".
  hostAliases: ['api.openai.com'],

  usage,
  guide,

  async overrides(app: FastifyInstance, _store: DataStore, _config: SystemConfig) {
    app.post('/v1/chat/completions', async (req, reply) => {
      const body = (req.body ?? {}) as Record<string, any>;
      const rejected = reject(req, reply, body);
      if (rejected) return rejected;
      if (body.messages === undefined || body.messages === null) {
        reply.code(400);
        return missing('messages');
      }
      if (!Array.isArray(body.messages) || body.messages.length === 0) {
        reply.code(400);
        return error("Invalid 'messages': empty array. Expected an array with minimum length 1.", 'messages', 'empty_array');
      }

      // Honour the token limit the way the API does: a reply that does not fit
      // is cut short and reported with finish_reason 'length'.
      const limit = body.max_completion_tokens ?? body.max_tokens;
      const full = tokens(REPLY);
      const truncated = Number.isInteger(limit) && limit < full;
      const content = truncated ? REPLY.slice(0, Math.max(0, limit) * 4) : REPLY;
      const count = Number.isInteger(body.n) && body.n > 0 ? body.n : 1;
      const prompt = tokens(body.messages);
      const completion = (truncated ? Math.max(0, limit) : full) * count;

      return {
        id: id('chatcmpl-'),
        object: 'chat.completion',
        created: Math.floor(Date.now() / 1000),
        model: body.model,
        choices: Array.from({ length: count }, (_, index) => ({
          index,
          message: { role: 'assistant', content, refusal: null, annotations: [] },
          logprobs: null,
          finish_reason: truncated ? 'length' : 'stop',
        })),
        usage: {
          prompt_tokens: prompt,
          completion_tokens: completion,
          total_tokens: prompt + completion,
          prompt_tokens_details: { cached_tokens: 0, audio_tokens: 0 },
          completion_tokens_details: {
            reasoning_tokens: 0,
            audio_tokens: 0,
            accepted_prediction_tokens: 0,
            rejected_prediction_tokens: 0,
          },
        },
        service_tier: 'default',
        system_fingerprint: 'fp_openfnmock',
      };
    });

    app.post('/v1/responses', async (req, reply) => {
      const body = (req.body ?? {}) as Record<string, any>;
      const rejected = reject(req, reply, body);
      if (rejected) return rejected;
      if (body.input === undefined || body.input === null) {
        reply.code(400);
        return missing('input');
      }

      const tools: Array<Record<string, any>> = Array.isArray(body.tools) ? body.tools : [];
      const research = body.model.includes('deep-research');
      if (research && !tools.some((tool) => RESEARCH_TOOLS.some((type) => String(tool?.type).startsWith(type)))) {
        reply.code(400);
        return error(
          "Deep research models require at least one of 'web_search_preview', 'mcp', or 'file_search' tools.",
          'tools',
        );
      }

      const searches = tools.some((tool) => String(tool?.type).startsWith('web_search'));
      const answer = searches ? REPORT : REPLY;
      const full = tokens(answer);
      const limit = body.max_output_tokens;
      const truncated = Number.isInteger(limit) && limit < full;
      const text = truncated ? answer.slice(0, Math.max(0, limit) * 4) : answer;
      const query = typeof body.input === 'string' ? body.input : 'web search';
      const start = text.indexOf(SOURCE.url);

      const output: Array<Record<string, unknown>> = [];
      if (searches) {
        output.push({
          id: id('ws_', 48),
          type: 'web_search_call',
          status: 'completed',
          action: { type: 'search', query, queries: [query] },
        });
      }
      output.push({
        id: id('msg_', 48),
        type: 'message',
        status: truncated ? 'incomplete' : 'completed',
        role: 'assistant',
        content: [
          {
            type: 'output_text',
            text,
            // The cited source, when the (possibly cut) text still carries it whole.
            annotations:
              searches && start >= 0 && text.length >= start + SOURCE.url.length
                ? [
                    {
                      type: 'url_citation',
                      url: SOURCE.url,
                      title: SOURCE.title,
                      start_index: start,
                      end_index: start + SOURCE.url.length,
                    },
                  ]
                : [],
            logprobs: [],
          },
        ],
      });

      const now = Math.floor(Date.now() / 1000);
      const input = tokens(body.input) + (body.instructions ? tokens(body.instructions) : 0);
      const produced = truncated ? Math.max(0, limit) : full;

      return {
        id: id('resp_', 48),
        object: 'response',
        created_at: now,
        status: truncated ? 'incomplete' : 'completed',
        completed_at: truncated ? null : now,
        background: false,
        error: null,
        incomplete_details: truncated ? { reason: 'max_output_tokens' } : null,
        instructions: body.instructions ?? null,
        max_output_tokens: Number.isInteger(limit) ? limit : null,
        max_tool_calls: null,
        model: body.model,
        output,
        parallel_tool_calls: true,
        previous_response_id: null,
        reasoning: { effort: body.reasoning?.effort ?? 'medium', summary: body.reasoning?.summary ?? null },
        service_tier: 'default',
        temperature: 1,
        text: { format: { type: 'text' }, verbosity: 'medium' },
        tool_choice: 'auto',
        tools,
        top_p: 1,
        truncation: 'disabled',
        usage: {
          input_tokens: input,
          input_tokens_details: { cached_tokens: 0, cache_write_tokens: 0 },
          output_tokens: produced,
          output_tokens_details: { reasoning_tokens: 0 },
          total_tokens: input + produced,
        },
        user: null,
        metadata: body.metadata ?? {},
        access_programs: null,
      };
    });
  },

  seed,
};

export default plugin;
