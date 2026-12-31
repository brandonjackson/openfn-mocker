import type { SandboxExample, SystemGuide } from '../types.js';
import { ID } from './seed.js';

/**
 * Sandbox guide for the rapidpro system: its blurb and the runnable example
 * requests shown on the sandbox "API" tab. Co-located with this system's seed
 * data and imported onto the plugin (`MockSystemPlugin.guide`); rendered by the
 * sandbox and referenced by usage examples' `apiRef` cross-links.
 */
const get = (path: string, label: string): SandboxExample => ({ method: 'GET', path: `/api/v2/${path}`, label });
const post = (path: string, label: string, body: unknown, id?: string): SandboxExample =>
  ({ method: 'POST', path: `/api/v2/${path}`, label, body: JSON.stringify(body, null, 2), ...(id ? { id } : {}) });
const del = (path: string, label: string): SandboxExample => ({ method: 'DELETE', path: `/api/v2/${path}`, label });

export const guide: SystemGuide = {
  title: 'RapidPro / TextIt',
  docs: 'https://docs.openfn.org/adaptors/packages/rapidpro-docs',
  blurb:
    'Messaging & flow automation: a district health office that texts mothers about antenatal visits. The whole v2 API is here, under /api/v2 with .json suffixes and { next, previous, results } lists of 250. Starting a flow enters contacts into it, a broadcast queues a message to each recipient, and labels, groups and tickets keep their counts. Values are checked as RapidPro checks them: ids must be uuids, a contact field must exist before it is set, and creating a contact whose number is taken is a 400, which is what upsertContact looks for before it updates.',
  auth: 'Token',
  examples: [
    // Contacts
    post('contacts.json', 'Add a contact (addContact)', {
      name: 'Hawa Turay', language: 'eng', urns: ['tel:+23276123456'], groups: ['ANC Mothers'], fields: { district: 'Bo', expected_delivery_date: '2027-03-14' },
    }, 'addContact'),
    post('contacts.json', "Add a contact whose number is taken (400: upsertContact's cue to update instead)", { name: 'Jane Doe', urns: ['tel:+23276000001'] }),
    post('contacts.json?urn=tel:%2B23276000001', 'Update a contact by phone number (upsertContact)', { name: 'Jane Doe', fields: { facility: 'Bo Government Hospital' } }, 'upsertContact'),
    get('contacts.json', 'List contacts, last changed first'),
    get('contacts.json?group=ANC%20Mothers&after=2025-01-01', 'List the contacts in a group changed since a date'),
    post('contact_actions.json', 'Add contacts to a group in bulk', { contacts: ['tel:+23276000003', ID.isata], action: 'add', group: 'ANC Mothers' }),
    get('fields.json', 'List contact fields'),
    post('fields.json', 'Create a contact field', { name: 'Blood Group', type: 'text' }),
    get('groups.json', 'List contact groups with their sizes'),
    post('groups.json', 'Create a contact group', { name: 'Postnatal Mothers' }),
    get('boundaries.json', 'List the regions and districts used by location fields'),

    // Flows
    get('flows.json?archived=false', 'List active flows with their run counts'),
    post('flow_starts.json', 'Start a flow for a group and a phone number (startFlow)', {
      flow: ID.flowVisits, groups: [ID.groupMothers], urns: ['tel:+23276000009'], exclude_active: true, params: { clinic: 'Ngelehun CHC' },
    }, 'startFlow'),
    get('flow_starts.json', 'List flow starts and how far they got'),
    get(`runs.json?flow=${ID.flowReminder}&responded=true&paths=false`, 'List the answers people gave in a flow'),
    get(`definitions.json?flow=${ID.flowReminder}&dependencies=all`, 'Export a flow with everything it depends on'),
    get('archives.json?type=message&period=monthly', 'List monthly message archives to download'),

    // Messages
    post('broadcasts.json', 'Send a message to a group in two languages (sendBroadcast)', {
      groups: ['ANC Mothers'], text: { eng: 'Free measles vaccination this Saturday.', kri: 'Fri mizulz maklet dis Satide.' }, base_language: 'eng',
    }, 'sendBroadcast'),
    get('broadcasts.json', 'List broadcasts'),
    get('messages.json?folder=inbox', 'List inbox messages'),
    {
      method: 'POST', path: '/api/v2/media.json', label: 'Upload a picture to send', contentType: 'multipart/form-data; boundary=sandbox',
      body: ['--sandbox', 'Content-Disposition: form-data; name="file"; filename="clinic-map.png"', 'Content-Type: image/png', '', '(png bytes)', '--sandbox--', ''].join('\r\n'),
    },
    post('messages.json', 'Reply to one contact, with a picture and quick replies', {
      contact: ID.amina, text: 'We open at 8:00. Will you come tomorrow?', attachments: [ID.media], quick_replies: [{ text: 'Yes' }, { text: 'No' }],
    }),
    get('labels.json', 'List message labels'),
    post('labels.json', 'Create a message label', { name: 'Danger signs' }),
    post('message_actions.json', 'Label a message', { messages: [ID.messageHours], action: 'label', label: 'Danger signs' }),
    get('channels.json', 'List channels'),
    get('channel_events.json', 'List missed calls and new conversations'),

    // Campaigns
    get('campaigns.json', 'List campaigns'),
    post('campaigns.json', 'Create a campaign for a group', { name: 'Postnatal Follow-up', group: ID.groupMothers }),
    get('campaign_events.json?campaign=ANC%20Reminders', "List a campaign's messages and flows"),
    post('campaign_events.json', 'Add a message two weeks before the due date', {
      campaign: ID.campaign, relative_to: 'expected_delivery_date', offset: -14, unit: 'days', delivery_hour: 9, message: 'Two weeks to go. Do you have a plan for getting to the clinic?',
    }),
    del(`campaign_events.json?uuid=${ID.eventMessage}`, 'Remove a message from a campaign (204)'),

    // Tickets
    get('tickets.json', 'List tickets, last changed first'),
    post('ticket_actions.json', 'Assign a ticket to a member of staff', { tickets: [ID.ticketAmina], action: 'assign', assignee: 'mariama.koroma@dho.example.org' }),
    post('ticket_actions.json', 'Close tickets (200 lists any that were already closed)', { tickets: [ID.ticketMohamed, ID.ticketClosed], action: 'close' }),
    get('topics.json', 'List ticket topics with open and closed counts'),
    post('topics.json', 'Create a ticket topic', { name: 'Medicine stock' }),
    get('articles.json', 'List helpdesk sections and articles'),
    post('articles.json', 'Publish a helpdesk article', { title: 'What to bring', section: ID.sectionVisits, body: 'Bring your antenatal card and your phone.', status: 'published' }),

    // Resthooks
    get('resthooks.json', 'List resthooks (names a flow can call)'),
    get('resthook_subscribers.json', 'List who is told when a resthook is called'),
    post('resthook_subscribers.json', 'Send a resthook to an OpenFn webhook', { resthook: 'new-registration', target_url: 'https://app.openfn.example.org/i/new-registration' }),
    get('resthook_events.json?resthook=visit-confirmed', 'List what a resthook has sent'),
    del('resthook_subscribers.json?id=10404016', 'Stop sending a resthook to a URL (204)'),

    // Workspace
    get('.json', 'List the endpoints'),
    get('workspace.json', 'View the workspace'),
    get('org.json', 'View the workspace under its older name'),
    get('users.json?role=operator', 'List workspace users with the operator role'),
    get('globals.json', 'List globals'),
    post('globals.json?key=hotline', 'Change the value of a global', { value: '116' }),

    // Tidying up
    del('contacts.json?urn=tel:%2B23276123456', 'Delete a contact by phone number (204)'),
    get('contacts.json?deleted=true', 'List deleted contacts, to remove them elsewhere'),
    del(`groups.json?uuid=${ID.groupChws}`, 'Delete a group (204; 400 while a campaign uses it)'),
    del(`labels.json?uuid=${ID.labelReported}`, 'Delete a label (204)'),
    del(`articles.json?uuid=${ID.articleHours}`, 'Delete a helpdesk article (204)'),
  ],
};
