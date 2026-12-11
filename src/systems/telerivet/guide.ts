import type { SystemGuide } from '../types.js';

/**
 * Sandbox guide for the telerivet system. The adaptor's one function, send(),
 * POSTs its argument as JSON to /v1/projects/{projectId}/messages/send with
 * the API key as the Basic-auth username. Both examples are that request: to
 * a phone number, and to an existing contact with message options.
 */
export const guide: SystemGuide = {
  title: 'Telerivet',
  docs: 'https://docs.openfn.org/adaptors/packages/telerivet-docs',
  blurb:
    'Telerivet\'s messaging API. The adaptor sends the API key as the Basic-auth username and POSTs every message to /v1/projects/{projectId}/messages/send; the reply is the queued Message (status "queued", direction "outgoing"). A send needs to_number or contact_id, and content unless it is a call or service message.',
  auth: 'API key (Basic auth username)',
  vars: { project_id: 'PJ2ad0100821a98bea' },
  examples: [
    {
      id: 'send',
      method: 'POST',
      path: '/v1/projects/{{project_id}}/messages/send',
      label: 'Send an SMS to a phone number',
      body: JSON.stringify(
        { to_number: '+16505550123', content: 'Your appointment is confirmed for Monday at 9am.' },
        null,
        2,
      ),
    },
    {
      id: 'sendToContact',
      method: 'POST',
      path: '/v1/projects/{{project_id}}/messages/send',
      label: 'Send to a contact with variables and a higher priority',
      body: JSON.stringify(
        {
          contact_id: 'CTa1299c3d0e371023',
          content: 'Hi [[contact.name]], your test results are ready.',
          replace_variables: true,
          priority: 2,
          vars: { case_id: 'C-1042' },
        },
        null,
        2,
      ),
    },
  ],
};
