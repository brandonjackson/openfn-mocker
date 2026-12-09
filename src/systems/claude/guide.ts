import type { SystemGuide } from '../types.js';

/**
 * Sandbox guide for the claude system. The adaptor's one function, prompt(),
 * calls client.messages.create in @anthropic-ai/sdk, i.e. POST /v1/messages
 * with an x-api-key header. Both examples are that request: the bare payload
 * prompt() builds, and one with the options a job most often adds.
 */
export const guide: SystemGuide = {
  title: 'Claude',
  docs: 'https://docs.openfn.org/adaptors/packages/claude-docs',
  blurb:
    'Anthropic\'s Claude Messages API. The adaptor sends the API key in an x-api-key header and POSTs every prompt to /v1/messages; the reply is a Message whose content is an array of blocks (text here). The mock echoes the requested model and stops with max_tokens when the reply would not fit.',
  auth: 'API key (x-api-key header)',
  examples: [
    {
      id: 'prompt',
      method: 'POST',
      path: '/v1/messages',
      label: 'Send a prompt',
      body: JSON.stringify(
        {
          model: 'claude-sonnet-4-6',
          max_tokens: 1024,
          messages: [{ role: 'user', content: 'Summarise this patient record in one sentence.' }],
        },
        null,
        2,
      ),
    },
    {
      id: 'promptWithOptions',
      method: 'POST',
      path: '/v1/messages',
      label: 'Send a prompt with a system prompt and a token limit',
      body: JSON.stringify(
        {
          model: 'claude-opus-4-8',
          max_tokens: 256,
          system: 'You are a data-cleaning assistant. Reply with JSON only.',
          messages: [{ role: 'user', content: 'Normalise this phone number: 0712 345 678' }],
        },
        null,
        2,
      ),
    },
  ],
};
