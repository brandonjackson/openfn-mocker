import { describe, it, expect } from 'vitest';
import { createSystemServer } from '../src/server.js';
import telerivet from '../src/systems/telerivet/plugin.js';

const config = { port: 0, project_id: 'PJ2ad0100821a98bea' };
const headers = { authorization: 'Basic ' + Buffer.from('test-api-key:').toString('base64') };
const url = '/v1/projects/PJ2ad0100821a98bea/messages/send';

describe('telerivet', () => {
  it('queues an outgoing SMS and returns the Message', async () => {
    const { app } = await createSystemServer(telerivet, config, { logLevel: 'silent' });
    const res = await app.inject({
      method: 'POST',
      url,
      headers,
      payload: { to_number: '+16505550123', content: 'hello world' },
    });
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body).toMatchObject({
      direction: 'outgoing',
      status: 'queued',
      message_type: 'sms',
      source: 'api',
      to_number: '+16505550123',
      content: 'hello world',
      time_sent: null,
      project_id: 'PJ2ad0100821a98bea',
    });
    expect(body.id).toMatch(/^SM[0-9a-f]{16}$/);
    expect(body.contact_id).toMatch(/^CT/);
    await app.close();
  });

  it('sends to a contact and keeps the vars and priority it was given', async () => {
    const { app } = await createSystemServer(telerivet, config, { logLevel: 'silent' });
    const res = await app.inject({
      method: 'POST',
      url,
      headers,
      payload: { contact_id: 'CTa1299c3d0e371023', content: 'hi', priority: 2, vars: { case_id: 'C-1042' } },
    });
    expect(res.json()).toMatchObject({
      contact_id: 'CTa1299c3d0e371023',
      priority: 2,
      vars: { case_id: 'C-1042' },
    });
    await app.close();
  });

  it('rejects a send with no recipient or no content using the API error envelope', async () => {
    const { app } = await createSystemServer(telerivet, config, { logLevel: 'silent' });
    const noRecipient = await app.inject({ method: 'POST', url, headers, payload: { content: 'hi' } });
    expect(noRecipient.statusCode).toBe(400);
    expect(noRecipient.json().error).toMatchObject({ code: 'missing_param', param: 'to_number' });
    const noContent = await app.inject({ method: 'POST', url, headers, payload: { to_number: '+16505550123' } });
    expect(noContent.statusCode).toBe(400);
    expect(noContent.json().error.param).toBe('content');
    await app.close();
  });

  it('answers 401 without an API key and 404 for another project', async () => {
    const { app } = await createSystemServer(telerivet, config, { logLevel: 'silent', autoAuth: false });
    const payload = { to_number: '+16505550123', content: 'hi' };
    const noKey = await app.inject({ method: 'POST', url, payload });
    expect(noKey.statusCode).toBe(401);
    expect(noKey.json().error.code).toBe('unauthorized');
    const other = await app.inject({ method: 'POST', url: '/v1/projects/PJ0000000000000000/messages/send', headers, payload });
    expect(other.statusCode).toBe(404);
    await app.close();
  });
});
