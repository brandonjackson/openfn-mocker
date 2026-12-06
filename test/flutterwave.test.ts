import { describe, it, expect } from 'vitest';
import { createSystemServer } from '../src/server.js';
import flutterwave from '../src/systems/flutterwave/plugin.js';

const config = { port: 0 };

describe('flutterwave', () => {
  it('creates a customer (201) inside a data envelope', async () => {
    const { app } = await createSystemServer(flutterwave, config, { logLevel: 'silent' });
    const res = await app.inject({
      method: 'POST',
      url: '/customers',
      payload: { name: { first: 'Test', last: 'Person' }, email: 'test@example.com' },
    });
    expect(res.statusCode).toBe(201);
    const body = res.json();
    expect(body.status).toBe('success');
    expect(typeof body.data.id).toBe('string');
    expect(body.data.email).toBe('test@example.com');
    await app.close();
  });

  it('initiates a charge (201)', async () => {
    const { app } = await createSystemServer(flutterwave, config, { logLevel: 'silent' });
    const res = await app.inject({
      method: 'POST',
      url: '/charges',
      payload: { amount: 1000, currency: 'NGN', customer_id: 'cus_00000000000001' },
    });
    expect(res.statusCode).toBe(201);
    const body = res.json();
    expect(body.data.status).toBe('pending');
    expect(body.data.amount).toBe(1000);
    await app.close();
  });

  it('creates a payment method (201)', async () => {
    const { app } = await createSystemServer(flutterwave, config, { logLevel: 'silent' });
    const res = await app.inject({
      method: 'POST',
      url: '/payment-methods',
      payload: { type: 'card', customer_id: 'cus_00000000000001' },
    });
    expect(res.statusCode).toBe(201);
    expect(res.json().data.type).toBe('card');
    await app.close();
  });

  it('lists seeded customers', async () => {
    const { app } = await createSystemServer(flutterwave, config, { logLevel: 'silent' });
    const res = await app.inject({ method: 'GET', url: '/customers' });
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(Array.isArray(body.data)).toBe(true);
    expect(body.data.length).toBeGreaterThan(0);
    await app.close();
  });

  it('refunds a charge only up to its refundable balance', async () => {
    const { app } = await createSystemServer(flutterwave, config, { logLevel: 'silent' });
    // 25000 charged, 2500 already refunded in the seed.
    const over = await app.inject({
      method: 'POST',
      url: '/refunds',
      payload: { charge_id: 'chg_00000000000001', amount: 23000, reason: 'requested_by_customer' },
    });
    expect(over.statusCode).toBe(400);
    expect(over.json().status).toBe('failed');
    const ok = await app.inject({
      method: 'POST',
      url: '/refunds',
      payload: { charge_id: 'chg_00000000000001', amount: 22500, reason: 'requested_by_customer' },
    });
    expect(ok.statusCode).toBe(201);
    const read = await app.inject({ method: 'GET', url: `/refunds/${ok.json().data.id}` });
    expect(read.json().data.amount_refunded).toBe(22500);
    await app.close();
  });

  it('filters banks by country and resolves a known account', async () => {
    const { app } = await createSystemServer(flutterwave, config, { logLevel: 'silent' });
    const banks = (await app.inject({ method: 'GET', url: '/banks?country=NG' })).json().data;
    expect(banks.map((b: any) => b.code)).toContain('044');
    expect(banks[0].country).toBeUndefined();
    const hit = await app.inject({
      method: 'POST',
      url: '/banks/account-resolve',
      payload: { currency: 'NGN', account: { code: '044', number: '0690000031' } },
    });
    expect(hit.json().data.account_name).toBe('Ada Lovelace');
    const miss = await app.inject({
      method: 'POST',
      url: '/banks/account-resolve',
      payload: { currency: 'NGN', account: { code: '044', number: '0000000000' } },
    });
    expect(miss.statusCode).toBe(400);
    await app.close();
  });

  it('quotes fees and reads wallet balances', async () => {
    const { app } = await createSystemServer(flutterwave, config, { logLevel: 'silent' });
    const fees = (await app.inject({ method: 'GET', url: '/fees?amount=10000&currency=NGN&payment_method=card' })).json().data;
    expect(fees.charge_amount).toBe(10150.5);
    const ngn = (await app.inject({ method: 'GET', url: '/wallets/balances/ngn' })).json().data;
    expect(ngn.currency).toBe('NGN');
    const missing = await app.inject({ method: 'GET', url: '/wallets/balances/EUR' });
    expect(missing.statusCode).toBe(404);
    await app.close();
  });
});
