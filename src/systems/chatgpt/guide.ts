import type { SystemGuide } from '../types.js';

/**
 * Sandbox guide for the chatgpt system. The adaptor's two functions go through
 * the openai SDK: prompt() calls client.chat.completions.create, i.e.
 * POST /v1/chat/completions, and deepResearch() calls client.responses.create,
 * i.e. POST /v1/responses. The examples are those requests: the bare payload
 * each function builds, and one with the options a job most often adds.
 */
export const guide: SystemGuide = {
  title: 'ChatGPT',
  docs: 'https://docs.openfn.org/adaptors/packages/chatgpt-docs',
  blurb:
    'OpenAI\'s API. The adaptor sends the API key as a Bearer token; prompt() POSTs to /v1/chat/completions and the reply is a chat completion whose text is at choices[0].message.content, while deepResearch() POSTs to /v1/responses and the reply is a Response whose output lists the web search call and then the message, with its sources as url_citation annotations. The mock echoes the requested model and cuts the reply short (finish_reason length, or status incomplete) when it would not fit the token limit.',
  auth: 'API key (Authorization: Bearer)',
  examples: [
    {
      id: 'prompt',
      method: 'POST',
      path: '/v1/chat/completions',
      label: 'Send a prompt',
      body: JSON.stringify(
        {
          model: 'o3-mini-2025-01-31',
          messages: [{ role: 'user', content: 'Summarise this patient record in one sentence.' }],
        },
        null,
        2,
      ),
    },
    {
      id: 'promptWithOptions',
      method: 'POST',
      path: '/v1/chat/completions',
      label: 'Send a prompt with another model and a token limit',
      body: JSON.stringify(
        {
          model: 'gpt-4o-mini',
          messages: [{ role: 'user', content: 'Normalise this phone number: 0712 345 678' }],
          max_completion_tokens: 256,
        },
        null,
        2,
      ),
    },
    {
      id: 'deepResearch',
      method: 'POST',
      path: '/v1/responses',
      label: 'Run a deep research query with web search',
      body: JSON.stringify(
        {
          model: 'o3-deep-research',
          input: 'What are the WHO-recommended first-line treatments for uncomplicated malaria?',
          tools: [{ type: 'web_search_preview' }],
        },
        null,
        2,
      ),
    },
    {
      id: 'deepResearchWithOptions',
      method: 'POST',
      path: '/v1/responses',
      label: 'Run a deep research query with instructions and a cheaper model',
      body: JSON.stringify(
        {
          model: 'o4-mini-deep-research',
          input: 'Compare DHIS2 and OpenMRS as sources for facility-level HIV indicators.',
          tools: [{ type: 'web_search_preview' }],
          instructions: 'Answer in a short table and cite every source.',
        },
        null,
        2,
      ),
    },
  ],
};
