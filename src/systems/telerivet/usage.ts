import type { UsageExample } from '../types.js';

/**
 * Usage examples for the telerivet sandbox "Usage" tab. The adaptor exposes
 * one API function, send(sendData): sendData is the JSON body of Telerivet's
 * "send a message" request, so it takes any parameter that request accepts.
 */
export const usage: UsageExample[] = [
  {
    fn: 'send',
    signature: 'send(sendData)',
    description: 'Send an SMS to a phone number; the response is added to state.references.',
    code: "send({\n  to_number: '+16505550123',\n  content: 'Your appointment is confirmed for Monday at 9am.',\n});",
    apiRef: 'send',
  },
  {
    fn: 'send',
    signature: 'send(sendData)',
    description: 'Send to an existing contact, with variable substitution, a priority and custom variables.',
    code: "send({\n  contact_id: 'CTa1299c3d0e371023',\n  content: 'Hi [[contact.name]], your test results are ready.',\n  replace_variables: true,\n  priority: 2,\n  vars: { case_id: 'C-1042' },\n});",
    apiRef: 'sendToContact',
  },
];
