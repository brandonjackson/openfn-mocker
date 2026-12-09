import type { UsageExample } from '../types.js';

/**
 * Usage examples for the claude sandbox "Usage" tab. The adaptor exposes one
 * API function, prompt(message, opts?): opts is spread over the default
 * payload ({ model: 'claude-sonnet-4-6', max_tokens: 1024, messages }), so it
 * takes any Messages API parameter.
 */
export const usage: UsageExample[] = [
  {
    fn: 'prompt',
    signature: 'prompt(message, opts?)',
    description: 'Send a prompt to Claude; the Message it returns is written to state.data.',
    code: "prompt('Summarise this patient record in one sentence.');",
    apiRef: 'prompt',
  },
  {
    fn: 'prompt',
    signature: 'prompt(message, opts?)',
    description: 'Override the model and add a system prompt through opts (any Messages API parameter).',
    code: "prompt('Normalise this phone number: 0712 345 678', {\n  model: 'claude-opus-4-8',\n  max_tokens: 256,\n  system: 'You are a data-cleaning assistant. Reply with JSON only.',\n});",
    apiRef: 'promptWithOptions',
  },
];
