import { describe, it, expect } from 'vitest';
import { createSystemServer } from '../src/server.js';
import chatgpt from '../src/systems/chatgpt/plugin.js';

const config = { port: 0 };
const headers = { authorization: 'Bearer sk-proj-test' };
const chat = {
  model: 'o3-mini-2025-01-31',
  messages: [{ role: 'user', content: 'Hello' }],
};
const research = {
  model: 'o3-deep-research',
  input: 'What is OpenFn?',
  tools: [{ type: 'web_search_preview' }],
};

describe('chatgpt', () => {
  it('answers a prompt with a chat completion', async () => {
    const { app } = await createSystemServer(chatgpt, config, { logLevel: 'silent' });
    const res = await app.inject({ method: 'POST', url: '/v1/chat/completions', headers, payload: chat });
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body).toMatchObject({ object: 'chat.completion', model: 'o3-mini-2025-01-31' });
    expect(body.id).toMatch(/^chatcmpl-/);
    expect(body.choices).toEqual([
      {
        index: 0,
        message: { role: 'assistant', content: 'This is a mock ChatGPT response.', refusal: null, annotations: [] },
        logprobs: null,
        finish_reason: 'stop',
      },
    ]);
    expect(body.usage.total_tokens).toBe(body.usage.prompt_tokens + body.usage.completion_tokens);
    await app.close();
  });

  it('cuts the completion short and reports length when it does not fit', async () => {
    const { app } = await createSystemServer(chatgpt, config, { logLevel: 'silent' });
    const res = await app.inject({
      method: 'POST',
      url: '/v1/chat/completions',
      headers,
      payload: { ...chat, max_completion_tokens: 2 },
    });
    const body = res.json();
    expect(body.choices[0].finish_reason).toBe('length');
    expect(body.choices[0].message.content).toBe('This is ');
    expect(body.usage.completion_tokens).toBe(2);
    await app.close();
  });

  it('rejects a prompt without messages with the API error envelope', async () => {
    const { app } = await createSystemServer(chatgpt, config, { logLevel: 'silent' });
    const res = await app.inject({
      method: 'POST',
      url: '/v1/chat/completions',
      headers,
      payload: { model: chat.model },
    });
    expect(res.statusCode).toBe(400);
    expect(res.json()).toEqual({
      error: {
        message: "Missing required parameter: 'messages'.",
        type: 'invalid_request_error',
        param: 'messages',
        code: 'missing_required_parameter',
      },
    });
    await app.close();
  });

  it('answers a deep research query with a web search call and a cited message', async () => {
    const { app } = await createSystemServer(chatgpt, config, { logLevel: 'silent' });
    const res = await app.inject({ method: 'POST', url: '/v1/responses', headers, payload: research });
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body).toMatchObject({
      object: 'response',
      status: 'completed',
      model: 'o3-deep-research',
      error: null,
      incomplete_details: null,
      instructions: null,
      tools: [{ type: 'web_search_preview' }],
    });
    expect(body.id).toMatch(/^resp_/);
    expect(body.output.map((item: { type: string }) => item.type)).toEqual(['web_search_call', 'message']);
    expect(body.output[0].action).toMatchObject({ type: 'search', query: 'What is OpenFn?' });
    const [content] = body.output[1].content;
    expect(content.type).toBe('output_text');
    const [citation] = content.annotations;
    expect(citation.type).toBe('url_citation');
    expect(content.text.slice(citation.start_index, citation.end_index)).toBe(citation.url);
    await app.close();
  });

  it('marks a response incomplete when max_output_tokens is too small', async () => {
    const { app } = await createSystemServer(chatgpt, config, { logLevel: 'silent' });
    const res = await app.inject({
      method: 'POST',
      url: '/v1/responses',
      headers,
      payload: { ...research, max_output_tokens: 3 },
    });
    const body = res.json();
    expect(body.status).toBe('incomplete');
    expect(body.incomplete_details).toEqual({ reason: 'max_output_tokens' });
    expect(body.output[1].content[0].annotations).toEqual([]);
    expect(body.usage.output_tokens).toBe(3);
    await app.close();
  });

  it('rejects a deep research model with no research tool', async () => {
    const { app } = await createSystemServer(chatgpt, config, { logLevel: 'silent' });
    const res = await app.inject({
      method: 'POST',
      url: '/v1/responses',
      headers,
      payload: { ...research, tools: [] },
    });
    expect(res.statusCode).toBe(400);
    expect(res.json().error).toMatchObject({ type: 'invalid_request_error', param: 'tools' });
    await app.close();
  });

  it('rejects a request without an API key', async () => {
    // autoAuth off so the harness doesn't attach a credential for us.
    const { app } = await createSystemServer(chatgpt, config, { logLevel: 'silent', autoAuth: false });
    for (const [url, payload] of [['/v1/chat/completions', chat], ['/v1/responses', research]] as const) {
      const res = await app.inject({ method: 'POST', url, payload });
      expect(res.statusCode).toBe(401);
      expect(res.json().error).toMatchObject({ type: 'invalid_request_error', param: null, code: null });
    }
    await app.close();
  });
});
