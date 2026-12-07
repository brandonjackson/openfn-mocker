import { randomUUID } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import type { MockSystemPlugin, SystemConfig } from '../types.js';
import type { DataStore } from '../../store.js';
import { seed, nowIso } from './seed.js';
import { usage } from './usage.js';
import { guide } from './guide.js';
import { examplePng } from '../shared/attachments.js';

/**
 * Safaricom M-Pesa (Daraja API) — OAuth client-credentials.
 *
 * The mpesa adaptor first calls `GET /oauth/v1/generate?grant_type=client_credentials`
 * with HTTP Basic auth (consumer_key:consumer_secret) to mint a short-lived Bearer
 * token (cached for the process), then sends every other call as a POST under
 * `/mpesa/*` carrying `Authorization: Bearer <token>`.
 *
 * Daraja is asynchronous: STK push / B2B / status queries return only a
 * synchronous *acknowledgement* (`ResponseCode: "0"`) and the real outcome is
 * later POSTed to the caller's CallBackURL / ResultURL. We reproduce those ack
 * envelopes (HTTP 200, as Daraja does) but do not deliver the callbacks.
 * Covered: stkPush, checkTransactionStatus, registerUrl, remitTax, buyGoods,
 * plus the Daraja APIs a workflow reaches through the generic `request`: STK
 * push query, C2B v2 register/simulate, B2C, B2Pochi, account balance,
 * reversal, dynamic QR, B2B express checkout, pull transactions, B2B
 * Hakikisha (organisation lookup) and M-Pesa Ratiba standing orders.
 */

/** Random numeric string of `n` digits (for conversation ids etc.). */
function digits(n: number): string {
  let s = '';
  for (let i = 0; i < n; i++) s += Math.floor(Math.random() * 10);
  return s;
}

/** Daraja timestamp: YYYYMMDDHHmmss. */
function timestamp(): string {
  const d = new Date();
  const pad = (x: number) => String(x).padStart(2, '0');
  return (
    d.getFullYear().toString() +
    pad(d.getMonth() + 1) +
    pad(d.getDate()) +
    pad(d.getHours()) +
    pad(d.getMinutes()) +
    pad(d.getSeconds())
  );
}

/** The async ack envelope Daraja returns for B2C/B2B/status requests. */
function asyncAck(): Record<string, any> {
  return {
    OriginatorConversationID: `${digits(5)}-${digits(8)}-1`,
    ConversationID: `AG_${timestamp()}_${randomUUID().replace(/-/g, '').slice(0, 16)}`,
    ResponseCode: '0',
    ResponseDescription: 'Accept the service request successfully.',
  };
}

const plugin: MockSystemPlugin = {
  name: 'mpesa',
  credential: {
    type: 'apikey',
    fields: [
      { name: 'baseUrl', role: 'url' },
      { name: 'short_code', role: 'static', value: '600000' },
      { name: 'pass_key', role: 'secret', secret: { charset: 'hex', length: 64 } },
      { name: 'consumer_key', role: 'secret', secret: { charset: 'alnum', length: 47 } },
      { name: 'consumer_secret', role: 'secret', secret: { charset: 'alnum', length: 64 } },
    ],
  },

  usage,
  guide,

  async overrides(app: FastifyInstance, store: DataStore, _config: SystemConfig) {
    // --- OAuth token (called once before the first request, then cached) ---
    // GET /oauth/v1/generate?grant_type=client_credentials, Basic-authed. Daraja
    // returns the token as a string plus expires_in in seconds (also a string).
    app.get('/oauth/v1/generate', async () => ({
      access_token: randomUUID().replace(/-/g, ''),
      expires_in: '3599',
    }));

    // --- STK push (Lipa na M-Pesa Online) ---
    // POST /mpesa/stkpush/v1/processrequest → synchronous accept ack. We record
    // the push into `transactions` keyed by the generated CheckoutRequestID.
    app.post('/mpesa/stkpush/v1/processrequest', async (req, reply) => {
      const body = (req.body ?? {}) as Record<string, any>;
      const checkoutRequestID = `ws_CO_${timestamp()}${digits(6)}`;
      const merchantRequestID = `${digits(5)}-${digits(8)}-1`;
      store.create('transactions', checkoutRequestID, {
        CheckoutRequestID: checkoutRequestID,
        MerchantRequestID: merchantRequestID,
        BusinessShortCode: body.BusinessShortCode,
        Amount: body.Amount,
        PhoneNumber: body.PhoneNumber,
        AccountReference: body.AccountReference,
        status: 'pending',
        created_on: nowIso(),
      });
      reply.code(200);
      return {
        MerchantRequestID: merchantRequestID,
        CheckoutRequestID: checkoutRequestID,
        ResponseCode: '0',
        ResponseDescription: 'Success. Request accepted for processing',
        CustomerMessage: 'Success. Request accepted for processing',
      };
    });

    // --- Transaction status query ---
    // POST /mpesa/transactionstatus/v1/query → async ack (result arrives on the
    // ResultURL). Purely an acknowledgement, exactly like the live API.
    app.post('/mpesa/transactionstatus/v1/query', async (_req, reply) => {
      reply.code(200);
      return asyncAck();
    });

    // --- C2B register URL ---
    // POST /mpesa/c2b/v1/registerurl → confirmation/validation URL registration.
    app.post('/mpesa/c2b/v1/registerurl', async (_req, reply) => {
      reply.code(200);
      return {
        OriginatorCoversationID: `${digits(5)}-${digits(8)}-1`,
        ResponseCode: '0',
        ResponseDescription: 'Success',
      };
    });

    // --- B2B remit tax (KRA) ---
    app.post('/mpesa/b2b/v1/remittax', async (_req, reply) => {
      reply.code(200);
      return asyncAck();
    });

    // --- B2B buy goods (business pay bill / till) ---
    app.post('/mpesa/b2b/v1/paymentrequest', async (_req, reply) => {
      reply.code(200);
      return asyncAck();
    });

    // --- STK push query ---
    // POST /mpesa/stkpushquery/v1/query → the push's outcome, looked up by
    // CheckoutRequestID. A push the mock made itself is still pending, which
    // Daraja reports as HTTP 500 "The transaction is being processed".
    app.post('/mpesa/stkpushquery/v1/query', async (req, reply) => {
      const body = (req.body ?? {}) as Record<string, any>;
      const tx = store.get('transactions', String(body.CheckoutRequestID ?? '')) as Record<string, any> | undefined;
      if (!tx) {
        reply.code(400);
        return { requestId: `${digits(5)}-${digits(8)}-1`, errorCode: '400.002.02', errorMessage: 'Bad Request - Invalid CheckoutRequestID' };
      }
      if (tx.status === 'pending') {
        reply.code(500);
        return { requestId: `${digits(5)}-${digits(8)}-1`, errorCode: '500.001.1001', errorMessage: 'The transaction is being processed' };
      }
      reply.code(200);
      return {
        ResponseCode: '0',
        ResponseDescription: 'The service request has been accepted successsfully',
        MerchantRequestID: tx.MerchantRequestID,
        CheckoutRequestID: tx.CheckoutRequestID,
        ResultCode: String(tx.ResultCode ?? '0'),
        ResultDesc: tx.ResultDesc ?? 'The service request is processed successfully.',
      };
    });

    // --- C2B v2 register URL and simulate ---
    const c2bAck = (description: string) => ({
      OriginatorCoversationID: `${digits(5)}-${digits(8)}-1`,
      ResponseCode: '0',
      ResponseDescription: description,
    });
    app.post('/mpesa/c2b/v2/registerurl', async (_req, reply) => {
      reply.code(200);
      return c2bAck('Success');
    });
    app.post('/mpesa/c2b/v2/simulate', async (_req, reply) => {
      reply.code(200);
      return c2bAck('Accept the service request successfully.');
    });

    // --- B2C, B2Pochi, account balance and reversal: async acks ---
    for (const path of [
      '/mpesa/b2c/v3/paymentrequest',
      '/mpesa/b2pochi/v1/paymentrequest',
      '/mpesa/accountbalance/v1/query',
      '/mpesa/reversal/v1/request',
    ]) {
      app.post(path, async (_req, reply) => {
        reply.code(200);
        return asyncAck();
      });
    }

    // --- Dynamic QR ---
    // POST /mpesa/qrcode/v1/generate → a base64 PNG (the shared dummy image).
    app.post('/mpesa/qrcode/v1/generate', async (_req, reply) => {
      reply.code(200);
      return {
        ResponseCode: `AG_${timestamp().slice(0, 8)}_${randomUUID().replace(/-/g, '').slice(0, 20)}`,
        RequestID: `${digits(5)}-${digits(8)}-1`,
        ResponseDescription: 'QR Code Successfully Generated.',
        QRCode: examplePng.base64,
      };
    });

    // --- B2B express checkout (USSD push to a merchant) ---
    app.post('/v1/ussdpush/get-msisdn', async (_req, reply) => {
      reply.code(200);
      return { code: '0', status: 'USSD Initiated Successfully' };
    });

    // --- Pull transactions: register a shortcode, then query its C2B history ---
    app.post('/pulltransactions/v1/register', async (req, reply) => {
      const body = (req.body ?? {}) as Record<string, any>;
      reply.code(200);
      return {
        ResponseRefID: `${digits(5)}-${digits(8)}-1`,
        ResponseStatus: '1001',
        ShortCode: String(body.ShortCode ?? ''),
        ResponseDescription: 'ShortCode registered successfully',
      };
    });
    app.post('/pulltransactions/v1/query', async (req, reply) => {
      const body = (req.body ?? {}) as Record<string, any>;
      const start = Date.parse(String(body.StartDate ?? '').replace(' ', 'T'));
      const end = Date.parse(String(body.EndDate ?? '').replace(' ', 'T'));
      const rows = store.list('pulltransactions').filter((t: any) => {
        const at = Date.parse(t.trxDate);
        return (Number.isNaN(start) || at >= start) && (Number.isNaN(end) || at <= end);
      });
      const offset = Number(body.OffSetValue) || 0;
      reply.code(200);
      return {
        ResponseRefID: `${digits(5)}-${digits(8)}-1`,
        ResponseCode: '1000',
        ResponseMessage: 'Success',
        Response: [rows.slice(offset, offset + 1000)],
      };
    });

    // --- B2B Hakikisha: look up an organisation by shortcode ---
    app.post('/sfcverify/v1/query/info', async (req, reply) => {
      const body = (req.body ?? {}) as Record<string, any>;
      const org = store.get('organizations', String(body.Identifier ?? '')) as Record<string, any> | undefined;
      reply.code(200);
      if (!org) {
        return {
          ConversationID: `AG_${timestamp()}_${randomUUID().replace(/-/g, '').slice(0, 16)}`,
          ResponseCode: '1',
          ResponseMessage: 'Failed',
          DetailedMessage: 'The organization does not exist.',
        };
      }
      return {
        ConversationID: `AG_${timestamp()}_${randomUUID().replace(/-/g, '').slice(0, 16)}`,
        ResponseCode: '0',
        ResponseMessage: 'Success',
        DetailedMessage: 'Query Organization Information Success',
        OrganizationShortCode: org.shortCode,
        OrganizationName: org.name,
        ChargeProfileID: org.chargeProfileId,
      };
    });

    // --- M-Pesa Ratiba: create a standing order ---
    app.post('/standingorder/v1/createStandingOrderExternal', async (_req, reply) => {
      reply.code(200);
      const ack = { responseDescription: 'Request accepted for processing', responseCode: '200' };
      return {
        ResponseHeader: { responseRefID: randomUUID(), ...ack, ResultDesc: 'The service request is processed successfully.' },
        ResponseBody: ack,
      };
    });
  },

  seed,
};

export default plugin;
