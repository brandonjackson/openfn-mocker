import type { FastifyInstance } from 'fastify';
import type { MockSystemPlugin, SystemConfig } from '../types.js';
import type { DataStore } from '../../store.js';
import { seed, nowIso, makeId } from './seed.js';
import { usage } from './usage.js';
import { guide } from './guide.js';
import { registerCollections } from './collections.js';
import { registerPayouts } from './payouts.js';
import { FlutterwaveError, fail, ok, paged, select } from './shared.js';

/**
 * Flutterwave payments. Unlike the other fintech systems here, the flutterwave
 * adaptor authenticates directly with `Authorization: Bearer <secretKey>` — there
 * is NO token-exchange step. It POSTs to three v4 resources and reads the `data`
 * field of each response envelope (`{ status, message, data }`):
 *  - createCustomer      → POST /customers
 *  - initiatePayment     → POST /charges
 *  - createPaymentMethod → POST /payment-methods
 * It has no generic request function, but a workflow can reach the rest of v4 with
 * the http adaptor and the same key, so the mock serves the whole API. Here: the
 * lookups a workflow commonly makes: customers / charges / payment methods /
 * refunds by id, banks and mobile networks, bank account resolution, wallet
 * balances and fee quotes. Orders, virtual accounts, chargebacks and settlements
 * are in collections.ts; transfers, recipients, senders and rates in payouts.ts.
 */

/** Drop the mock's internal `country` index from a reference-data record. */
function withoutCountry<T extends Record<string, any>>(r: T): Omit<T, 'country'> {
  const { country: _country, ...rest } = r;
  return rest;
}

const plugin: MockSystemPlugin = {
  name: 'flutterwave',
  credential: {
    type: 'apikey',
    fields: [
      { name: 'baseUrl', role: 'url' },
      { name: 'secretKey', role: 'secret', secret: { charset: 'alnum', length: 32, prefix: 'sk_test_' } },
    ],
  },

  usage,
  guide,

  async overrides(app: FastifyInstance, store: DataStore, _config: SystemConfig) {
    app.setErrorHandler((err, _req, reply) => {
      if (err instanceof FlutterwaveError) return reply.code(err.status).send(err.body);
      return reply.send(err);
    });

    registerCollections(app, store);
    registerPayouts(app, store);

    // --- Customers ---
    app.get('/customers', async (req) =>
      paged(select(store.list('customers'), {}, []), (req.query ?? {}) as Record<string, any>, 'Customers retrieved')
    );

    app.get('/customers/:id', async (req, reply) => {
      const id = String((req.params as Record<string, any>).id);
      const found = store.get('customers', id);
      if (!found) {
        reply.code(404);
        return fail('RESOURCE_NOT_FOUND', '10404', 'Customer not found');
      }
      return ok(found, 'Customer fetched');
    });

    app.post('/customers', async (req, reply) => {
      const body = (req.body ?? {}) as Record<string, any>;
      const id = makeId('cus');
      const customer = {
        id,
        type: 'customer',
        name: body.name ?? null,
        email: body.email ?? null,
        phone: body.phone ?? null,
        ...(body.address ? { address: body.address } : {}),
        meta: body.meta ?? {},
        created_datetime: nowIso(),
      };
      store.create('customers', id, customer);
      reply.code(201);
      return ok(customer, 'Customer created');
    });

    // --- Charges (initiatePayment) ---
    // Flutterwave returns 201 with the pending charge; settlement happens async.
    app.post('/charges', async (req, reply) => {
      const body = (req.body ?? {}) as Record<string, any>;
      const id = makeId('chg');
      const charge = {
        id,
        type: 'charge',
        status: 'pending',
        amount: body.amount ?? null,
        currency: body.currency ?? 'NGN',
        customer_id: body.customer_id ?? null,
        payment_method_id: body.payment_method_id ?? null,
        reference: body.reference ?? makeId('ref'),
        next_action: { type: 'redirect_url', redirect_url: { url: '/checkout/' + id } },
        created_datetime: nowIso(),
      };
      store.create('charges', id, charge);
      reply.code(201);
      return ok(charge, 'Charge initiated');
    });

    app.get('/charges', async (req) => {
      const q = (req.query ?? {}) as Record<string, any>;
      return paged(select(store.list('charges'), q, ['status', 'reference', 'customer_id', 'payment_method_id', 'order_id']), q, 'Charges fetched');
    });

    app.get('/charges/:id', async (req, reply) => {
      const id = String((req.params as Record<string, any>).id);
      const found = store.get('charges', id);
      if (!found) {
        reply.code(404);
        return fail('RESOURCE_NOT_FOUND', '10404', 'Charge not found');
      }
      return ok(found, 'Charge fetched');
    });

    // --- Refunds ---
    // A refund may not exceed what is left of a succeeded charge.
    app.post('/refunds', async (req, reply) => {
      const body = (req.body ?? {}) as Record<string, any>;
      const charge = body.charge_id ? store.get('charges', String(body.charge_id)) : undefined;
      if (!charge) {
        reply.code(404);
        return fail('RESOURCE_NOT_FOUND', '10404', 'Charge not found');
      }
      const refunded = store
        .list('refunds', (r) => r.charge_id === charge.id)
        .reduce((sum, r) => sum + Number(r.amount_refunded), 0);
      const amount = Number(body.amount);
      if (charge.status !== 'succeeded' || !(amount > 0) || amount > Number(charge.amount) - refunded) {
        reply.code(400);
        return fail('REQUEST_NOT_VALID', '10400', 'Refund amount exceeds the refundable balance of the charge');
      }
      const id = makeId('rfd');
      const refund = {
        id,
        amount_refunded: amount,
        reason: body.reason ?? 'requested_by_customer',
        status: 'new',
        charge_id: charge.id,
        meta: body.meta ?? {},
        created_datetime: nowIso(),
      };
      store.create('refunds', id, refund);
      reply.code(201);
      return ok(refund, 'Refund created');
    });

    app.get('/refunds', async (req) => {
      const q = (req.query ?? {}) as Record<string, any>;
      return paged(select(store.list('refunds'), q, []), q, 'Refunds fetched');
    });

    app.get('/refunds/:id', async (req, reply) => {
      const id = String((req.params as Record<string, any>).id);
      const found = store.get('refunds', id);
      if (!found) {
        reply.code(404);
        return fail('RESOURCE_NOT_FOUND', '10404', 'Refund not found');
      }
      return ok(found, 'Refund fetched');
    });

    // --- Reference data: banks and mobile networks, by country ---
    app.get('/banks', async (req) => {
      const country = String(((req.query ?? {}) as Record<string, any>).country ?? '').toUpperCase();
      return ok(store.list('banks', (b) => b.country === country).map(withoutCountry), 'Banks fetched');
    });

    app.get('/banks/:id/branches', async (req, reply) => {
      const id = String((req.params as Record<string, any>).id);
      if (!store.get('banks', id)) {
        reply.code(404);
        return fail('RESOURCE_NOT_FOUND', '10404', 'Bank not found');
      }
      return ok(store.list('bank_branches', (b) => b.bank_id === id).map(({ bank_id: _bank, ...b }) => b), 'Bank branches fetched');
    });

    app.get('/mobile-networks', async (req) => {
      const country = String(((req.query ?? {}) as Record<string, any>).country ?? '').toUpperCase();
      return ok(store.list('mobile_networks', (n) => n.country === country).map(withoutCountry), 'Mobile networks fetched');
    });

    // --- Bank account look-up ---
    app.post('/banks/account-resolve', async (req, reply) => {
      const body = (req.body ?? {}) as Record<string, any>;
      const account = (body.account ?? {}) as Record<string, any>;
      const found = store.get('bank_accounts', `${account.code}:${account.number}`);
      if (!found) {
        reply.code(400);
        return fail('REQUEST_NOT_VALID', '10400', 'Account could not be resolved');
      }
      return ok(found, 'Account resolved');
    });

    // --- Wallet balances ---
    app.get('/wallets/balances', async () => ok(store.list('wallet_balances'), 'Wallet balances fetched'));

    app.get('/wallets/balances/:currency', async (req, reply) => {
      const currency = String((req.params as Record<string, any>).currency).toUpperCase();
      const found = store.get('wallet_balances', currency);
      if (!found) {
        reply.code(404);
        return fail('RESOURCE_NOT_FOUND', '10404', `No ${currency} wallet`);
      }
      return ok(found, 'Wallet balance fetched');
    });

    // --- Fee quote ---
    // A flat mock schedule: 1.4% processing fee (capped at 2000) plus 7.5% VAT on it.
    app.get('/fees', async (req, reply) => {
      const q = (req.query ?? {}) as Record<string, any>;
      const amount = Number(q.amount);
      if (!(amount > 0) || !q.currency || !q.payment_method) {
        reply.code(400);
        return fail('REQUEST_NOT_VALID', '10400', 'amount, currency and payment_method are required');
      }
      const processing = Math.min(Math.round(amount * 0.014 * 100) / 100, 2000);
      const vat = Math.round(processing * 0.075 * 100) / 100;
      return ok(
        { charge_amount: amount + processing + vat, fee: [{ type: 'processing', amount: processing }, { type: 'vat', amount: vat }] },
        'Fees fetched'
      );
    });

    // --- Payment methods ---
    app.get('/payment-methods', async (req) =>
      paged(select(store.list('payment_methods'), {}, []), (req.query ?? {}) as Record<string, any>, 'Payment methods retrieved')
    );

    app.get('/payment-methods/:id', async (req, reply) => {
      const id = String((req.params as Record<string, any>).id);
      const found = store.get('payment_methods', id);
      if (!found) {
        reply.code(404);
        return fail('RESOURCE_NOT_FOUND', '10404', 'Payment method not found');
      }
      return ok(found, 'Payment method fetched');
    });

    app.post('/payment-methods', async (req, reply) => {
      const body = (req.body ?? {}) as Record<string, any>;
      const id = makeId('pmt');
      const method = {
        id,
        type: body.type ?? 'card',
        customer_id: body.customer_id ?? null,
        ...body,
        created_datetime: nowIso(),
      };
      method.id = id; // keep our id even if the body carried one
      store.create('payment_methods', id, method);
      reply.code(201);
      return ok(method, 'Payment method created');
    });
  },

  seed,
};

export default plugin;
