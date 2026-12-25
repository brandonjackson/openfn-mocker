import { describe, it, expect } from 'vitest';
import { createSystemServer } from '../src/server.js';
import stripe from '../src/systems/stripe/plugin.js';
import { parseParams } from '../src/systems/stripe/params.js';

const config = { port: 0 };

describe('stripe', () => {
  it('lists seeded customers in a list envelope', async () => {
    const { app } = await createSystemServer(stripe, config, { logLevel: 'silent' });
    const res = await app.inject({ method: 'GET', url: '/v1/customers' });
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.object).toBe('list');
    expect(body.url).toBe('/v1/customers');
    expect(Array.isArray(body.data)).toBe(true);
    expect(body.data.length).toBeGreaterThan(0);
    await app.close();
  });

  it('creates a customer (200) with a cus_ id and object field', async () => {
    const { app } = await createSystemServer(stripe, config, { logLevel: 'silent' });
    const res = await app.inject({
      method: 'POST',
      url: '/v1/customers',
      payload: { name: 'Grace Hopper', email: 'grace@example.com' },
    });
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.object).toBe('customer');
    expect(body.id).toMatch(/^cus_/);
    expect(body.email).toBe('grace@example.com');
    await app.close();
  });

  it('retrieves a seeded customer by id', async () => {
    const { app } = await createSystemServer(stripe, config, { logLevel: 'silent' });
    const res = await app.inject({ method: 'GET', url: '/v1/customers/cus_seed01' });
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.id).toBe('cus_seed01');
    expect(body.name).toBe('Jane Doe');
    await app.close();
  });

  it('404s for an unknown customer with a Stripe error envelope', async () => {
    const { app } = await createSystemServer(stripe, config, { logLevel: 'silent' });
    const res = await app.inject({ method: 'GET', url: '/v1/customers/cus_missing' });
    expect(res.statusCode).toBe(404);
    const body = res.json();
    expect(body.error.type).toBe('invalid_request_error');
    expect(body.error.message).toBe("No such customer: 'cus_missing'");
    expect(body.error.code).toBe('resource_missing');
    await app.close();
  });

  it('creates a charge (200) that succeeded', async () => {
    const { app } = await createSystemServer(stripe, config, { logLevel: 'silent' });
    const res = await app.inject({
      method: 'POST',
      url: '/v1/charges',
      payload: { amount: 5000, currency: 'usd', customer: 'cus_seed01' },
    });
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.object).toBe('charge');
    expect(body.id).toMatch(/^ch_/);
    expect(body.status).toBe('succeeded');
    expect(body.amount).toBe(5000);
    await app.close();
  });

  /** A server plus helpers that speak Stripe's form encoding. */
  async function client() {
    const { app } = await createSystemServer(stripe, config, { logLevel: 'silent' });
    const send = async (method: 'GET' | 'POST' | 'DELETE', url: string, form?: Record<string, string | number | boolean>) => {
      const res = await app.inject({
        method,
        url,
        ...(form
          ? {
              headers: { 'content-type': 'application/x-www-form-urlencoded' },
              payload: Object.entries(form).map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`).join('&'),
            }
          : {}),
      });
      return { status: res.statusCode, body: res.json() };
    };
    return { app, get: (u: string) => send('GET', u), post: (u: string, f?: Record<string, any>) => send('POST', u, f), del: (u: string) => send('DELETE', u) };
  }

  it('reads bracketed form keys: nested objects, arrays, numbers, metadata kept as strings', () => {
    expect(
      parseParams({ 'items[0][price]': 'price_1', 'items[0][quantity]': '2', 'metadata[order]': '6735', active: 'false', 'expand[]': ['a', 'b'], '__proto__[x]': '1' })
    ).toEqual({ items: [{ price: 'price_1', quantity: 2 }], metadata: { order: '6735' }, active: false, expand: ['a', 'b'] });
    expect(parseParams({ 'expand[]': 'customer' }).expand).toEqual(['customer']);
  });

  it('merges metadata, deletes keys set to empty, and filters customers by email', async () => {
    const { app, get, post } = await client();
    const updated = await post('/v1/customers/cus_seed01', { 'metadata[household_id]': 'HH-1', 'metadata[beneficiary_id]': '' });
    expect(updated.body.metadata).toEqual({ household_id: 'HH-1' });
    const found = await get('/v1/customers?email=john@example.com');
    expect(found.body.data.map((c: any) => c.id)).toEqual(['cus_seed02']);
    await app.close();
  });

  it('pages newest first with limit and starting_after', async () => {
    const { app, get } = await client();
    const first = (await get('/v1/customers?limit=2')).body;
    expect(first.data.map((c: any) => c.id)).toEqual(['cus_seed03', 'cus_seed02']);
    expect(first.has_more).toBe(true);
    const rest = (await get('/v1/customers?limit=2&starting_after=cus_seed02')).body;
    expect(rest.data.map((c: any) => c.id)).toEqual(['cus_seed01']);
    expect(rest.has_more).toBe(false);
    expect((await get('/v1/customers?limit=2&ending_before=cus_seed01')).body.data.map((c: any) => c.id)).toEqual(['cus_seed03', 'cus_seed02']);
    expect((await get('/v1/customers?limit=500')).status).toBe(400);
    await app.close();
  });

  it('searches by metadata, substring, comparison and negation', async () => {
    const { app, get } = await client();
    const ids = async (path: string, query: string) => (await get(`/v1/${path}/search?query=${encodeURIComponent(query)}`)).body.data.map((r: any) => r.id);
    expect(await ids('customers', "metadata['beneficiary_id']:'BEN-001'")).toEqual(['cus_seed01']);
    expect(await ids('products', "name~'spons' OR name:'Discontinued kit'")).toEqual(['prod_seed03', 'prod_seed01']);
    expect(await ids('payment_intents', "status:'succeeded' AND amount>10000")).toEqual(['pi_seed01']);
    expect(await ids('customers', "-email~'jane' AND -email~'duplicate'")).toEqual(['cus_seed02']);
    expect((await get('/v1/customers/search?query=nonsense')).status).toBe(400);
    await app.close();
  });

  it('confirming a payment leaves a charge, a balance transaction with fees, and an event', async () => {
    const { app, get, post } = await client();
    const pending = (await get('/v1/balance')).body.pending[0].amount;
    const intent = await post('/v1/payment_intents', { amount: 1000, currency: 'usd', customer: 'cus_seed01' });
    expect(intent.body.status).toBe('requires_payment_method');
    expect((await post(`/v1/payment_intents/${intent.body.id}/confirm`)).body.error.code).toBe('payment_intent_unexpected_state');
    const done = await post(`/v1/payment_intents/${intent.body.id}/confirm`, { payment_method: 'pm_card_visa' });
    expect(done.body.status).toBe('succeeded');
    const read = await get(`/v1/payment_intents/${intent.body.id}?expand[]=latest_charge.balance_transaction`);
    expect(read.body.latest_charge.balance_transaction).toMatchObject({ amount: 1000, fee: 59, net: 941, status: 'pending' });
    expect((await get('/v1/balance')).body.pending[0].amount).toBe(pending + 941);
    expect((await get('/v1/events?type=payment_intent.succeeded')).body.data[0].data.object.id).toBe(intent.body.id);
    expect((await post(`/v1/payment_intents/${intent.body.id}/cancel`)).status).toBe(400);
    await app.close();
  });

  it('declines the test card with a 402 card_error and leaves the payment open', async () => {
    const { app, get, post } = await client();
    const res = await post('/v1/payment_intents', { amount: 1000, currency: 'usd', payment_method: 'pm_card_chargeDeclined', confirm: true });
    expect(res.status).toBe(402);
    expect(res.body.error).toMatchObject({ type: 'card_error', code: 'card_declined' });
    const intent = (await get(`/v1/payment_intents/${res.body.error.payment_intent.id}`)).body;
    expect(intent.status).toBe('requires_payment_method');
    expect(intent.latest_charge).toBeNull();
    await app.close();
  });

  it('refunds up to what is left of a charge', async () => {
    const { app, get, post } = await client();
    expect((await post('/v1/refunds', { charge: 'ch_seed01', amount: 1600 })).status).toBe(400); // 500 of 2000 already refunded
    expect((await post('/v1/refunds', { charge: 'ch_seed01' })).body.amount).toBe(1500);
    expect((await get('/v1/charges/ch_seed01')).body.refunded).toBe(true);
    expect((await post('/v1/refunds', { charge: 'ch_seed01' })).body.error.code).toBe('charge_already_refunded');
    await app.close();
  });

  it('drafts an invoice from pending items, finalizes and pays it once', async () => {
    const { app, get, post, del } = await client();
    await post('/v1/invoiceitems', { customer: 'cus_seed01', 'pricing[price]': 'price_seed02', quantity: 2 });
    const draft = (await post('/v1/invoices', { customer: 'cus_seed01', pending_invoice_items_behavior: 'include' })).body;
    expect(draft).toMatchObject({ status: 'draft', number: null, total: 4750 }); // 2 x 2000 plus the seeded 750
    expect((await post('/v1/invoices', { customer: 'cus_seed01' })).body.total).toBe(0);
    const paid = (await post(`/v1/invoices/${draft.id}/pay`)).body;
    expect(paid).toMatchObject({ status: 'paid', amount_paid: 4750, amount_remaining: 0 });
    expect(paid.number).toMatch(/-\d{4}$/);
    expect((await post(`/v1/invoices/${draft.id}/pay`)).status).toBe(400);
    expect((await del(`/v1/invoices/${draft.id}`)).status).toBe(400);
    expect((await get('/v1/payment_intents?customer=cus_seed01&limit=1')).body.data[0].amount).toBe(4750);
    await app.close();
  });

  it('bills a subscription, needs a card unless there is a trial, and hides canceled ones', async () => {
    const { app, get, post, del } = await client();
    const items = { 'items[0][price]': 'price_seed01' };
    expect((await post('/v1/subscriptions', { customer: 'cus_seed02', ...items })).status).toBe(400);
    const trial = (await post('/v1/subscriptions', { customer: 'cus_seed02', ...items, trial_period_days: 14 })).body;
    expect(trial.status).toBe('trialing');
    const sub = (await post('/v1/subscriptions?expand[]=latest_invoice', { customer: 'cus_seed01', ...items, 'items[0][quantity]': 2 })).body;
    expect(sub).toMatchObject({ status: 'active', latest_invoice: { status: 'paid', amount_paid: 5000 } });
    expect((await del(`/v1/subscriptions/${sub.id}`)).body.status).toBe('canceled');
    expect((await del(`/v1/subscriptions/${sub.id}`)).status).toBe(404);
    const listed = (await get('/v1/subscriptions?customer=cus_seed01')).body.data.map((s: any) => s.id);
    expect(listed).toEqual(['sub_seed01']);
    expect((await get('/v1/subscriptions?customer=cus_seed01&status=all')).body.data).toHaveLength(2);
    await app.close();
  });

  it('checks a price fits the Checkout mode, and expires a session once', async () => {
    const { app, post, get } = await client();
    const form = { 'line_items[0][price]': 'price_seed01', 'line_items[0][quantity]': 1, success_url: 'https://example.org' };
    expect((await post('/v1/checkout/sessions', { mode: 'payment', ...form })).status).toBe(400);
    const session = (await post('/v1/checkout/sessions', { mode: 'subscription', ...form })).body;
    expect(session).toMatchObject({ status: 'open', payment_status: 'unpaid', amount_total: 2500 });
    expect((await get(`/v1/checkout/sessions/${session.id}/line_items`)).body.data[0].price.id).toBe('price_seed01');
    expect((await post(`/v1/checkout/sessions/${session.id}/expire`)).body.status).toBe('expired');
    expect((await post(`/v1/checkout/sessions/${session.id}/expire`)).status).toBe(400);
    await app.close();
  });

  it('names the missing parameter, and answers 400 for an unknown id in a parameter', async () => {
    const { app, post } = await client();
    expect((await post('/v1/payment_intents', { currency: 'usd' })).body.error).toMatchObject({ code: 'parameter_missing', param: 'amount' });
    const unknown = await post('/v1/invoices', { customer: 'cus_nope' });
    expect(unknown.status).toBe(400);
    expect(unknown.body.error.code).toBe('resource_missing');
    expect((await post('/v1/payouts', { amount: 99_999_999, currency: 'usd' })).body.error.code).toBe('balance_insufficient');
    await app.close();
  });
});
