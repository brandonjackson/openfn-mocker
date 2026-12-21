import type { SystemGuide } from '../types.js';

const FORM = 'application/x-www-form-urlencoded';

/**
 * Sandbox guide for the nexmo system: its blurb and the runnable example
 * requests shown on the sandbox "API" tab. Referenced by the usage example's
 * `apiRef` cross-link.
 */
export const guide: SystemGuide = {
  title: 'Vonage (Nexmo) SMS',
  docs: 'https://docs.openfn.org/adaptors/packages/nexmo-docs',
  blurb:
    'The Vonage SMS API: one endpoint, POST /sms/json (or /sms/xml). The adaptor\'s sendSMS goes through the nexmo SDK, which hardcodes https://rest.nexmo.com and puts from, to, text, api_key and api_secret in the query string; a form-encoded body works too. Success is 200 with message-count and one messages[] entry per part, status "0". Errors are also 200, with a non-zero status and error-text (e.g. status "2", "Missing to param").',
  auth: 'api_key + api_secret parameters, or Basic (key:secret)',
  examples: [
    {
      id: 'send',
      method: 'POST',
      path: '/sms/json',
      label: 'Send an SMS (sendSMS): status "0" with the message id, price and remaining balance',
      contentType: FORM,
      body: 'api_key=mYaP1K3y&api_secret=supersecret&from=OpenFn&to=447700900000&text=Your+appointment+is+confirmed',
    },
    {
      id: 'send-missing-to',
      method: 'POST',
      path: '/sms/json',
      label: 'Send without a recipient: still 200, with status "2" and error-text "Missing to param"',
      contentType: FORM,
      body: 'api_key=mYaP1K3y&api_secret=supersecret&from=OpenFn&text=Hello',
    },
  ],
};
