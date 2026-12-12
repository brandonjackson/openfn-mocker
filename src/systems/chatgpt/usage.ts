import type { UsageExample } from '../types.js';

/**
 * Usage examples for the chatgpt sandbox "Usage" tab. The adaptor exposes two
 * API functions. prompt(message, opts?) spreads opts over the default payload
 * ({ model: 'o3-mini-2025-01-31', messages }), so it takes any chat completion
 * parameter. deepResearch(message, opts?) spreads opts over
 * { model: 'o3-deep-research', input, tools: [{ type: 'web_search_preview' }] },
 * so it takes any Responses API parameter.
 */
export const usage: UsageExample[] = [
  {
    fn: 'prompt',
    signature: 'prompt(message, opts?)',
    description: 'Send a prompt to ChatGPT; the chat completion it returns is written to state.data.',
    code: "prompt('Summarise this patient record in one sentence.');",
    apiRef: 'prompt',
  },
  {
    fn: 'prompt',
    signature: 'prompt(message, opts?)',
    description: 'Override the model and cap the reply through opts (any chat completion parameter).',
    code: "prompt('Normalise this phone number: 0712 345 678', {\n  model: 'gpt-4o-mini',\n  max_completion_tokens: 256,\n});",
    apiRef: 'promptWithOptions',
  },
  {
    fn: 'deepResearch',
    signature: 'deepResearch(message, opts?)',
    description: 'Run a deep research query with web search; the Response it returns is written to state.data.',
    code: "deepResearch('What are the WHO-recommended first-line treatments for uncomplicated malaria?');",
    apiRef: 'deepResearch',
  },
  {
    fn: 'deepResearch',
    signature: 'deepResearch(message, opts?)',
    description: 'Override the model and add instructions through opts (any Responses API parameter).',
    code: "deepResearch('Compare DHIS2 and OpenMRS as sources for facility-level HIV indicators.', {\n  model: 'o4-mini-deep-research',\n  instructions: 'Answer in a short table and cite every source.',\n});",
    apiRef: 'deepResearchWithOptions',
  },
];
