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

  async function client() {
    const { app } = await createSystemServer(flutterwave, config, { logLevel: 'silent' });
    const send = async (method: 'GET' | 'POST' | 'PUT', url: string, payload?: any) => {
      const res = await app.inject({ method, url, ...(payload ? { payload } : {}) });
      return { status: res.statusCode, body: res.json() };
    };
    const ngn = async (): Promise<number> => (await send('GET', '/wallets/balances/NGN')).body.data.available_balance;
    return { app, send, ngn };
  }

  const pay = (recipient_id: string, more: Record<string, any> = {}, value = 1000) => ({
    action: 'instant',
    payment_instruction: { source_currency: 'NGN', amount: { applies_to: 'destination_currency', value }, recipient_id },
    ...more,
  });

  it('answers a transfer as NEW, debits the wallet, and settles it by the next read', async () => {
    const { app, send, ngn } = await client();
    const before = await ngn();
    const made = await send('POST', '/transfers', pay('rcb_00000000000001', { reference: 'stipend-1' }));
    expect(made.status).toBe(201);
    expect(made.body.data.status).toBe('NEW');
    expect(await ngn()).toBeCloseTo(before - 1026.88, 2);
    expect((await send('GET', `/transfers/${made.body.data.id}`)).body.data.status).toBe('SUCCESSFUL');
    const again = await send('POST', '/transfers', pay('rcb_00000000000001', { reference: 'stipend-1' }));
    expect(again.status).toBe(409);
    expect(again.body.error.type).toBe('REFERENCE_ALREADY_EXISTS');
    expect((await send('POST', '/transfers', pay('rcb_00000000000001', {}, 1e9))).body.error.type).toBe('INSUFFICIENT_BALANCE');
    await app.close();
  });

  it('fails a transfer to a closed account, returns the money, and lets it be retried but not duplicated', async () => {
    const { app, send, ngn } = await client();
    const before = await ngn();
    const { id } = (await send('POST', '/transfers', pay('rcb_00000000000002'))).body.data;
    const read = (await send('GET', `/transfers/${id}`)).body.data;
    expect(read).toMatchObject({ status: 'FAILED', provider_response: { type: 'transfer_failed', code: '0309' } });
    expect(await ngn()).toBeCloseTo(before, 2);
    expect((await send('POST', `/transfers/${id}/retries`, { action: 'duplicate' })).body.error.type).toBe('REQUIRES_SUCCESSFUL_STATUS');
    const retry = await send('POST', `/transfers/${id}/retries`, { action: 'retry' });
    expect(retry.body.data).toMatchObject({ action: 'retry', status: 'NEW', retry: { parent_id: id } });
    await app.close();
  });

  it('holds a deferred transfer until it is initiated, and cannot restart a closed one', async () => {
    const { app, send, ngn } = await client();
    const before = await ngn();
    expect((await send('GET', '/transfers/trf_00000000000003')).body.data.status).toBe('NEW');
    expect((await send('PUT', '/transfers/trf_00000000000003', { initiate: true })).status).toBe(200);
    expect(await ngn()).toBeLessThan(before);
    expect((await send('GET', '/transfers/trf_00000000000003')).body.data.status).toBe('SUCCESSFUL');
    const closed = await send('PUT', '/transfers/trf_00000000000004', { close: true });
    expect(closed.body.data).toMatchObject({ action: 'closed', status: 'CANCELLED' });
    expect((await send('PUT', '/transfers/trf_00000000000004', { initiate: true })).body.error.type).toBe('INVALID_TRANSFER_STATUS');
    const soon = pay('rcb_00000000000001', { action: 'scheduled', disburse_option: { date_time: '2020-01-01 09:00:00', timezone: 'Africa/Lagos' } });
    expect((await send('POST', '/transfers', soon)).body.error.type).toBe('DISBURSETIME_RESTRICTION');
    await app.close();
  });

  it('takes both recipient type forms, and rejects a duplicate or an unknown network', async () => {
    const { app, send } = await client();
    const details = { bank: { account_number: '0123456789', code: '058' } };
    const guideForm = await send('POST', '/transfers/recipients', { type: 'bank_ngn', ...details });
    expect(guideForm.status).toBe(201);
    expect(guideForm.body.data).toMatchObject({ type: 'bank', currency: 'NGN' });
    const same = await send('POST', '/transfers/recipients', { type: 'bank', destination_currency: 'NGN', name: { first: 'A', last: 'B' }, ...details });
    expect(same.body.error.type).toBe('RECIPIENT_ALREADY_EXISTS');
    const network = await send('POST', '/transfers/recipients', { type: 'mobile_money_ghs', name: { first: 'Kofi', last: 'Mensah' }, mobile_money: { network: 'AIRTEL', msisdn: '233271234567' } });
    expect(network.body.error.validation_errors).toEqual([{ field_name: 'mobile_money.network', message: 'Invalid mobile network' }]);
    await app.close();
  });

  it('captures a held order once, leaving a charge', async () => {
    const { app, send } = await client();
    expect((await send('PUT', '/orders/ord_00000000000001', { action: 'capture' })).body.data.status).toBe('completed');
    expect((await send('PUT', '/orders/ord_00000000000001', { action: 'void' })).status).toBe(400);
    expect((await send('GET', '/charges?order_id=ord_00000000000001')).body.data).toHaveLength(1);
    await app.close();
  });

  it('authorizes a charge with a PIN, then an OTP', async () => {
    const { app, send } = await client();
    const url = '/charges/chg_00000000000002';
    const pin = await send('PUT', url, { authorization: { type: 'pin', pin: { nonce: 'abcdef123456', encrypted_pin: 'x' } } });
    expect(pin.body.data).toMatchObject({ status: 'pending', next_action: { type: 'requires_otp' } });
    const otp = await send('PUT', url, { authorization: { type: 'otp', otp: { code: '123456' } } });
    expect(otp.body.data.status).toBe('succeeded');
    expect(otp.body.data.next_action).toBeUndefined();
    await app.close();
  });

  it('pages lists by number and by cursor, and wants full date-times on settlements', async () => {
    const { app, send } = await client();
    const page = (await send('GET', '/customers?size=1&page=2')).body;
    expect(page.meta.page_info).toEqual({ total: 2, current_page: 2, total_pages: 2 });
    const first = (await send('GET', '/transfers?size=3')).body.data;
    expect(first.cursor.has_more_items).toBe(true);
    const next = (await send('GET', `/transfers?size=3&next=${first.cursor.next}`)).body.data;
    expect(next.transfers).toHaveLength(1);
    expect(first.transfers.map((t: any) => t.id)).not.toContain(next.transfers[0].id);
    expect((await send('GET', '/settlements?from=2026-12-01')).status).toBe(400);
    expect((await send('GET', '/settlements?from=2026-12-01T00:00:00Z')).body.data[0].charges).toBeUndefined();
    await app.close();
  });
});
