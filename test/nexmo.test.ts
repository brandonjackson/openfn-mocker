import { describe, it, expect } from 'vitest';
import { createSystemServer } from '../src/server.js';
import nexmo from '../src/systems/nexmo/plugin.js';

const config = { port: 0 };
const FORM = { 'content-type': 'application/x-www-form-urlencoded' };

describe('nexmo', () => {
  it('sends an SMS with parameters in the query string, as the nexmo SDK does', async () => {
    const { app, store } = await createSystemServer(nexmo, config, { logLevel: 'silent' });
    const before = store.count('messages');
    const res = await app.inject({
      method: 'POST',
      url: '/sms/json?from=OpenFn&to=%2B447700900000&text=Hello&api_key=mYaP1K3y&api_secret=supersecret',
      headers: FORM,
    });
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body['message-count']).toBe('1');
    expect(body.messages[0]).toMatchObject({ to: '447700900000', status: '0', network: '23410' });
    expect(body.messages[0]['message-id']).toMatch(/^[0-9A-F]{16,18}$/);
    expect(store.count('messages')).toBe(before + 1);
    await app.close();
  });

  it('sends an SMS with a form-encoded body and echoes client-ref', async () => {
    const { app } = await createSystemServer(nexmo, config, { logLevel: 'silent' });
    const res = await app.inject({ method: 'POST', url: '/sms/json', headers: FORM, payload: 'from=OpenFn&to=447700900000&text=Hi&client-ref=abc' });
    expect(res.json().messages[0]['client-ref']).toBe('abc');
    await app.close();
  });

  it('splits a long message into parts and debits the balance per part', async () => {
    const { app } = await createSystemServer(nexmo, config, { logLevel: 'silent' });
    const res = await app.inject({ method: 'POST', url: '/sms/json', headers: FORM, payload: `from=OpenFn&to=447700900000&text=${'a'.repeat(200)}` });
    const { messages } = res.json();
    expect(messages).toHaveLength(2);
    expect(Number(messages[1]['remaining-balance'])).toBeLessThan(Number(messages[0]['remaining-balance']));
    await app.close();
  });

  it('answers 200 with status 2 when a required parameter is missing', async () => {
    const { app } = await createSystemServer(nexmo, config, { logLevel: 'silent' });
    const res = await app.inject({ method: 'POST', url: '/sms/json', headers: FORM, payload: 'from=OpenFn&text=Hi' });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ 'message-count': '1', messages: [{ status: '2', 'error-text': 'Missing to param' }] });
    await app.close();
  });

  it('answers in XML for /sms/xml', async () => {
    const { app } = await createSystemServer(nexmo, config, { logLevel: 'silent' });
    const res = await app.inject({ method: 'POST', url: '/sms/xml', headers: FORM, payload: 'from=OpenFn&to=447700900000&text=Hi' });
    expect(res.headers['content-type']).toMatch(/text\/xml/);
    expect(res.body).toContain('<status>0</status>');
    await app.close();
  });
});
