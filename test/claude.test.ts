import { describe, it, expect } from 'vitest';
import { createSystemServer } from '../src/server.js';
import claude from '../src/systems/claude/plugin.js';

const config = { port: 0 };
const headers = { 'x-api-key': 'sk-ant-api03-test', 'anthropic-version': '2023-06-01' };
const payload = {
  model: 'claude-sonnet-4-6',
  max_tokens: 1024,
  messages: [{ role: 'user', content: 'Hello' }],
};

describe('claude', () => {
  it('answers a prompt with a Message carrying every required key', async () => {
    const { app } = await createSystemServer(claude, config, { logLevel: 'silent' });
    const res = await app.inject({ method: 'POST', url: '/v1/messages', headers, payload });
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body).toMatchObject({
      type: 'message',
      role: 'assistant',
      model: 'claude-sonnet-4-6',
      stop_reason: 'end_turn',
      stop_sequence: null,
      stop_details: null,
      diagnostics: null,
      container: null,
    });
    expect(body.id).toMatch(/^msg_/);
    expect(body.content).toEqual([{ type: 'text', text: 'This is a mock Claude response.', citations: null }]);
    expect(body.usage.input_tokens).toBeGreaterThan(0);
    expect(body.usage.output_tokens).toBeGreaterThan(0);
    await app.close();
  });

  it('cuts the reply short and reports max_tokens when it does not fit', async () => {
    const { app } = await createSystemServer(claude, config, { logLevel: 'silent' });
    const res = await app.inject({
      method: 'POST',
      url: '/v1/messages',
      headers,
      payload: { ...payload, max_tokens: 2 },
    });
    const body = res.json();
    expect(body.stop_reason).toBe('max_tokens');
    expect(body.usage.output_tokens).toBe(2);
    expect(body.content[0].text).toBe('This is ');
    await app.close();
  });

  it('rejects a request without max_tokens with the API error envelope', async () => {
    const { app } = await createSystemServer(claude, config, { logLevel: 'silent' });
    const { max_tokens: _omit, ...missing } = payload;
    const res = await app.inject({ method: 'POST', url: '/v1/messages', headers, payload: missing });
    expect(res.statusCode).toBe(400);
    expect(res.json()).toMatchObject({
      type: 'error',
      error: { type: 'invalid_request_error', message: 'max_tokens: Field required' },
    });
    await app.close();
  });

  it('rejects a request without an API key', async () => {
    const { app } = await createSystemServer(claude, config, { logLevel: 'silent', autoAuth: false });
    const res = await app.inject({ method: 'POST', url: '/v1/messages', payload });
    expect(res.statusCode).toBe(401);
    expect(res.json().error.type).toBe('authentication_error');
    await app.close();
  });
});
