import { describe, it, expect } from 'vitest';
import { createSystemServer } from '../src/server.js';
import mpesa from '../src/systems/mpesa/plugin.js';

const config = { port: 0 };

describe('mpesa', () => {
  it('mints an OAuth access token', async () => {
    const { app } = await createSystemServer(mpesa, config, { logLevel: 'silent' });
    const res = await app.inject({
      method: 'GET',
      url: '/oauth/v1/generate?grant_type=client_credentials',
    });
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(typeof body.access_token).toBe('string');
    expect(body.access_token.length).toBeGreaterThan(0);
    await app.close();
  });

  it('accepts an STK push and records the transaction', async () => {
    const { app, store } = await createSystemServer(mpesa, config, { logLevel: 'silent' });
    const before = store.count('transactions');
    const res = await app.inject({
      method: 'POST',
      url: '/mpesa/stkpush/v1/processrequest',
      payload: { Amount: 1, PartyA: 254708374149, PhoneNumber: 254708374149, CallBackURL: '/cb' },
    });
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.ResponseCode).toBe('0');
    expect(typeof body.CheckoutRequestID).toBe('string');
    expect(store.count('transactions')).toBe(before + 1);
    await app.close();
  });

  it('returns an async ack for a transaction status query', async () => {
    const { app } = await createSystemServer(mpesa, config, { logLevel: 'silent' });
    const res = await app.inject({
      method: 'POST',
      url: '/mpesa/transactionstatus/v1/query',
      payload: { TransactionID: 'QGR7ABCD12', PartyA: 600000 },
    });
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.ResponseCode).toBe('0');
    expect(typeof body.ConversationID).toBe('string');
    await app.close();
  });

  it('registers C2B URLs', async () => {
    const { app } = await createSystemServer(mpesa, config, { logLevel: 'silent' });
    const res = await app.inject({
      method: 'POST',
      url: '/mpesa/c2b/v1/registerurl',
      payload: { ShortCode: 600426, ResponseType: 'Completed' },
    });
    expect(res.statusCode).toBe(200);
    expect(res.json().ResponseCode).toBe('0');
    await app.close();
  });

  it('seeds prior transactions', async () => {
    const { app, store } = await createSystemServer(mpesa, config, { logLevel: 'silent' });
    expect(store.count('transactions')).toBeGreaterThan(0);
    await app.close();
  });

  it('answers an STK push query: seeded push completed, a fresh push still processing', async () => {
    const { app } = await createSystemServer(mpesa, config, { logLevel: 'silent' });
    const done = await app.inject({
      method: 'POST',
      url: '/mpesa/stkpushquery/v1/query',
      payload: { BusinessShortCode: 174379, CheckoutRequestID: 'ws_CO_01012024090000000001' },
    });
    expect(done.statusCode).toBe(200);
    expect(done.json().ResultCode).toBe('0');
    const push = await app.inject({ method: 'POST', url: '/mpesa/stkpush/v1/processrequest', payload: { Amount: 1 } });
    const pending = await app.inject({
      method: 'POST',
      url: '/mpesa/stkpushquery/v1/query',
      payload: { CheckoutRequestID: push.json().CheckoutRequestID },
    });
    expect(pending.statusCode).toBe(500);
    expect(pending.json().errorMessage).toMatch(/being processed/);
    await app.close();
  });

  it('pulls seeded C2B transactions inside the date window', async () => {
    const { app } = await createSystemServer(mpesa, config, { logLevel: 'silent' });
    const res = await app.inject({
      method: 'POST',
      url: '/pulltransactions/v1/query',
      payload: { ShortCode: '600000', StartDate: '2026-11-01 00:00:00', EndDate: '2026-11-03 00:00:00', OffSetValue: '0' },
    });
    expect(res.statusCode).toBe(200);
    const rows = res.json().Response[0];
    expect(rows.map((r: any) => r.transactionId)).toEqual(['QGR7ABCD12', 'QGR7EFGH34']);
    await app.close();
  });

  it('looks up an organisation by shortcode (B2B Hakikisha)', async () => {
    const { app } = await createSystemServer(mpesa, config, { logLevel: 'silent' });
    const res = await app.inject({ method: 'POST', url: '/sfcverify/v1/query/info', payload: { IdentifierType: '4', Identifier: '572572' } });
    expect(res.json().OrganizationName).toBe('Kenya Revenue Authority');
    const miss = await app.inject({ method: 'POST', url: '/sfcverify/v1/query/info', payload: { IdentifierType: '4', Identifier: '999999' } });
    expect(miss.json().ResponseCode).toBe('1');
    await app.close();
  });

  it('returns async acks for B2C, B2Pochi, balance and reversal', async () => {
    const { app } = await createSystemServer(mpesa, config, { logLevel: 'silent' });
    for (const url of ['/mpesa/b2c/v3/paymentrequest', '/mpesa/b2pochi/v1/paymentrequest', '/mpesa/accountbalance/v1/query', '/mpesa/reversal/v1/request']) {
      const res = await app.inject({ method: 'POST', url, payload: {} });
      expect(res.statusCode).toBe(200);
      expect(res.json().ResponseCode).toBe('0');
    }
    await app.close();
  });
});
