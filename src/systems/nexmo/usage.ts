import type { UsageExample } from '../types.js';

/**
 * Usage examples for the nexmo sandbox "Usage" tab. The adaptor's only
 * operation is sendSMS(from, toNumber, message); apiKey / apiSecret come from
 * the credential, so they never appear in the snippet.
 */
export const usage: UsageExample[] = [
  { fn: 'sendSMS', signature: 'sendSMS(from, toNumber, message)', description: 'Send an SMS through the Vonage (Nexmo) SMS API.',
    code: "sendSMS('OpenFn', '447700900000', 'Your appointment is confirmed for tomorrow at 10:00');", apiRef: 'send' },
];
