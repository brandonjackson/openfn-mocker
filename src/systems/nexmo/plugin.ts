import { randomBytes } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import type { MockSystemPlugin, SystemConfig } from '../types.js';
import type { DataStore } from '../../store.js';
import { seed, START_BALANCE, MESSAGE_PRICE, NETWORK } from './seed.js';
import { usage } from './usage.js';
import { guide } from './guide.js';

/**
 * Vonage (Nexmo) SMS API. The nexmo adaptor's only operation, `sendSMS(from,
 * to, message)`, goes through the `nexmo` npm SDK (2.9.1), which POSTs to
 * https://rest.nexmo.com/sms/json with every parameter (from, to, text,
 * api_key, api_secret) in the query string and an empty form-encoded body. The
 * vendor spec documents the same parameters as an
 * application/x-www-form-urlencoded body, so both are read here.
 *
 * Vonage answers 200 in both cases: success has `status: "0"` per message part;
 * a validation error has a non-zero status and `error-text` (status 2 for a
 * missing parameter), which the SDK turns into a rejected promise. Auth is
 * accept-all: api_key / api_secret parameters or Basic auth.
 */

/** Vonage's per-part limit for a plain-text (GSM-7) SMS before it is split. */
const PART_LENGTH = 160;
const CONCAT_PART_LENGTH = 153;

/** Vonage-style message id: 16-18 uppercase hex characters. */
function genMessageId(): string {
  return randomBytes(8).toString('hex').toUpperCase() + '0';
}

function partsFor(text: string): number {
  if (text.length <= PART_LENGTH) return 1;
  return Math.ceil(text.length / CONCAT_PART_LENGTH);
}

function xmlEscape(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

const plugin: MockSystemPlugin = {
  name: 'nexmo',
  credential: {
    type: 'apikey',
    // `baseUrl` is inert, as on twilio: the SDK ignores it (see hostAliases),
    // but it shows which mock the credential is for. The adaptor's schema
    // allows extra properties, so OpenFn accepts it.
    fields: [
      { name: 'baseUrl', role: 'url' },
      { name: 'apiKey', role: 'secret', secret: { charset: 'hex', length: 8 } },
      { name: 'apiSecret', role: 'secret', secret: { charset: 'alnum', length: 16 } },
    ],
  },
  // The nexmo SDK hardcodes https://rest.nexmo.com and the adaptor exposes no
  // base-URL field, so `pnpm test:usage` aliases that host to the mock. See
  // src/systems/types.ts `hostAliases` and the README's "Local network aliasing".
  hostAliases: ['rest.nexmo.com'],

  usage,
  guide,

  async overrides(app: FastifyInstance, store: DataStore, _config: SystemConfig) {
    let balance = START_BALANCE - store.count('messages') * MESSAGE_PRICE;

    // POST /sms/:format — send an SMS (format json or xml).
    app.post('/sms/:format', async (req, reply) => {
      const { format } = req.params as { format: string };
      if (format !== 'json' && format !== 'xml') {
        reply.code(404);
        return { type: 'NOT_FOUND', title: 'Not Found', detail: `Unknown response format: ${format}` };
      }
      const body = req.body && typeof req.body === 'object' ? (req.body as Record<string, any>) : {};
      const params: Record<string, any> = { ...(req.query as Record<string, any>), ...body };
      const str = (k: string) => (params[k] == null ? '' : String(params[k]));

      const missing = ['from', 'to'].find(k => !str(k)) ?? (!str('text') && !str('body') ? 'text' : undefined);
      reply.code(200);
      if (missing) {
        const err = { status: '2', 'error-text': `Missing ${missing} param` };
        if (format === 'xml') {
          reply.type('text/xml');
          return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<mt-submission-response><messages count="1"><message><status>2</status><errorText>${xmlEscape(err['error-text'])}</errorText></message></messages></mt-submission-response>`;
        }
        return { 'message-count': '1', messages: [err] };
      }

      const to = str('to').replace(/^\+/, '');
      const text = str('text') || str('body');
      const messages = [];
      for (let i = 0; i < partsFor(text); i++) {
        balance = Math.max(0, balance - MESSAGE_PRICE);
        const id = genMessageId();
        const m: Record<string, string> = {
          to,
          'message-id': id,
          status: '0',
          'remaining-balance': balance.toFixed(8),
          'message-price': MESSAGE_PRICE.toFixed(8),
          network: NETWORK,
        };
        if (str('client-ref')) m['client-ref'] = str('client-ref');
        if (str('account-ref')) m['account-ref'] = str('account-ref');
        store.create('messages', id, { ...m, from: str('from'), text });
        messages.push(m);
      }

      if (format === 'xml') {
        reply.type('text/xml');
        const items = messages
          .map(m => `<message><to>${m.to}</to><messageId>${m['message-id']}</messageId><status>0</status><remainingBalance>${m['remaining-balance']}</remainingBalance><messagePrice>${m['message-price']}</messagePrice><network>${m.network}</network></message>`)
          .join('');
        return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<mt-submission-response><messages count="${messages.length}">${items}</messages></mt-submission-response>`;
      }
      return { 'message-count': String(messages.length), messages };
    });
  },

  seed,
};

export default plugin;
