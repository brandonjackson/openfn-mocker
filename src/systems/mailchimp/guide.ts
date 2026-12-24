import type { SandboxExample, SystemGuide } from '../types.js';
import { subscriberHash } from './shared.js';

/**
 * Sandbox guide for the mailchimp system. Paths match the Marketing API 3.0
 * resources the adaptor calls, by a named function or through get(), post() and
 * request(); the example ids are the cross-link targets for the usage examples'
 * `apiRef`. Delete examples use records seeded to be disposable (see seed.ts).
 */
const L = '/3.0/lists/list_seed01';
const ADA = `${L}/members/${subscriberHash('ada@example.com')}`;
const AMINA = `${L}/members/${subscriberHash('amina@example.org')}`;
const OLD = `${L}/members/${subscriberHash('old.contact@example.org')}`;
const TEST = `${L}/members/${subscriberHash('test.contact@example.org')}`;
const NEW = `${L}/members/${subscriberHash('samuel@example.org')}`;
const S = '/3.0/ecommerce/stores/store_001';
const A = '/3.0/automations/auto_welc1';
const LINK = subscriberHash('https://example.org/vaccination-days').slice(0, 10);

type Method = SandboxExample['method'];
const ex = (id: string, method: Method, path: string, label: string, body?: unknown): SandboxExample => ({
  id,
  method,
  path,
  label,
  ...(body === undefined ? {} : { body: JSON.stringify(body, null, 2) }),
});

export const guide: SystemGuide = {
  title: 'Mailchimp Marketing',
  docs: 'https://docs.openfn.org/adaptors/packages/mailchimp-docs',
  blurb:
    'Mailchimp Marketing API 3.0. The adaptor authenticates with HTTP Basic (any username + the API key as the password) against https://<server>.api.mailchimp.com/3.0. Covers audiences (lists) with their members, tags, segments, notes, events and merge fields; campaigns and their reports; e-commerce stores; templates, automations, batches and more. Member ids are the MD5 hash of the lowercased email (the subscriber_hash), and member routes also accept the email itself. Lists return 10 records at a time unless you set count; tagging, sending and deleting return 204 No Content.',
  auth: 'Basic (any username + API key)',
  examples: [
    ex('ping', 'GET', '/3.0/ping', 'Check the API key works (request)'),
    ex('account', 'GET', '/3.0/', 'Account details'),

    // Audiences
    ex('listLists', 'GET', '/3.0/lists', 'List audiences (listAudiences)'),
    ex('listNames', 'GET', '/3.0/lists?fields=lists.id,lists.name,total_items', 'Only the id and name of each audience'),
    ex('getList', 'GET', L, 'Audience info (listAudienceInfo)'),
    ex('createList', 'POST', '/3.0/lists', 'Create an audience', {
      name: 'Community health volunteers',
      permission_reminder: 'You signed up as a volunteer at one of our clinics.',
      email_type_option: false,
      contact: { company: 'Example Health Foundation', address1: '12 Clinic Road', city: 'Nairobi', country: 'KE' },
      campaign_defaults: { from_name: 'Example Health Foundation', from_email: 'updates@example.org', subject: 'Volunteer update', language: 'en' },
    }),
    ex('updateList', 'PATCH', L, 'Rename an audience', { name: 'Community newsletter' }),
    ex('deleteList', 'DELETE', '/3.0/lists/list_seed02', 'Delete an audience (204)'),
    ex('listGrowth', 'GET', `${L}/growth-history`, 'Audience growth by month'),
    ex('listActivity', 'GET', `${L}/activity`, 'Daily audience activity'),

    // Members
    ex('listMembers', 'GET', `${L}/members`, 'List members of an audience (listMembers)'),
    ex('listSubscribed', 'GET', `${L}/members?status=subscribed&count=2&offset=0`, 'Subscribed members, two at a time'),
    ex('addMember', 'POST', `${L}/members`, 'Add a member (addMember)', {
      email_address: 'grace@example.com',
      status: 'subscribed',
      merge_fields: { FNAME: 'Grace', LNAME: 'Hopper' },
      tags: ['Volunteers'],
    }),
    ex('getMember', 'GET', ADA, 'One member, by the MD5 hash of their email'),
    ex('getMemberByEmail', 'GET', `${L}/members/amina@example.org`, 'One member, by email address'),
    ex('updateMember', 'PATCH', AMINA, 'Update a member (updateMember)', { merge_fields: { COUNTRY: 'UG' } }),
    ex('upsertMember', 'PUT', NEW, 'Add a member, or update them if they exist', {
      email_address: 'samuel@example.org',
      status_if_new: 'subscribed',
      merge_fields: { FNAME: 'Samuel', LNAME: 'Otieno' },
    }),
    ex('batchMembers', 'POST', L, 'Bulk add/update members (upsertMembers)', {
      members: [
        { email_address: 'ada@example.com', status: 'subscribed' },
        { email_address: 'wanjiru@example.org', status: 'subscribed', merge_fields: { FNAME: 'Wanjiru' } },
      ],
      update_existing: true,
    }),
    ex('archiveMember', 'DELETE', OLD, 'Archive a member (archiveMember, 204)'),
    ex('deleteMember', 'POST', `${TEST}/actions/delete-permanent`, 'Permanently delete a member (deleteMember, 204)'),
    ex('searchMembers', 'GET', '/3.0/search-members?query=ada@example.com', 'Find a contact in any audience'),

    // Tags and segments
    ex('memberTags', 'GET', `${ADA}/tags`, "A member's tags"),
    ex('tag', 'POST', `${ADA}/tags`, 'Add or remove member tags (updateMemberTags, 204)', { tags: [{ name: 'VIP', status: 'active' }] }),
    ex('tagSearch', 'GET', `${L}/tag-search?name=Mal`, 'Find a tag by the start of its name'),
    ex('listSegments', 'GET', `${L}/segments?type=static`, 'List tags (static segments)'),
    ex('getSegment', 'GET', `${L}/segments/49390`, 'One segment, with its conditions'),
    ex('createSegment', 'POST', `${L}/segments`, 'Create a tag and give it to a member', { name: 'Nutrition workshop', static_segment: ['ada@example.com'] }),
    ex('createSavedSegment', 'POST', `${L}/segments`, 'Create a segment from a condition', {
      name: 'Contacts in Uganda',
      options: { match: 'all', conditions: [{ condition_type: 'TextMerge', field: 'COUNTRY', op: 'is', value: 'UG' }] },
    }),
    ex('updateSegment', 'PATCH', `${L}/segments/49382`, 'Rename a tag', { name: 'Malaria programme 2026' }),
    ex('segmentMembers', 'POST', `${L}/segments/49382`, 'Tag members in bulk (tagMembers)', { members_to_add: ['ada@example.com'] }),
    ex('listSegmentMembers', 'GET', `${L}/segments/49381/members`, 'Members with a tag'),
    ex('addSegmentMember', 'POST', `${L}/segments/49381/members`, 'Tag one member', { email_address: 'fatou@example.org' }),
    ex('removeSegmentMember', 'DELETE', `${L}/segments/49381/members/${subscriberHash('amina@example.org')}`, 'Remove a tag from one member (204)'),
    ex('deleteSegment', 'DELETE', `${L}/segments/49383`, 'Delete a tag (204)'),

    // Events and notes
    ex('listEvents', 'GET', `${ADA}/events`, "A member's events"),
    ex('addEvent', 'POST', `${ADA}/events`, 'Record an event for a member (204)', { name: 'attended_workshop', properties: { topic: 'Nutrition' } }),
    ex('listNotes', 'GET', `${ADA}/notes`, "A member's notes"),
    ex('addNote', 'POST', `${ADA}/notes`, 'Add a note to a member', { note: 'Attended the nutrition workshop.' }),
    ex('updateNote', 'PATCH', `${ADA}/notes/301`, 'Edit a note', { note: 'Prefers to be contacted in the afternoon.' }),
    ex('deleteNote', 'DELETE', `${ADA}/notes/302`, 'Delete a note (204)'),

    // Audience setup
    ex('listMergeFields', 'GET', `${L}/merge-fields`, 'List merge fields (custom contact fields)'),
    ex('createMergeField', 'POST', `${L}/merge-fields`, 'Add a merge field', { tag: 'FACILITY', name: 'Facility', type: 'text' }),
    ex('updateMergeField', 'PATCH', `${L}/merge-fields/3`, 'Rename a merge field', { name: 'Country of residence' }),
    ex('deleteMergeField', 'DELETE', `${L}/merge-fields/4`, 'Delete a merge field (204)'),
    ex('listInterestCategories', 'GET', `${L}/interest-categories`, 'List interest groups'),
    ex('createInterestCategory', 'POST', `${L}/interest-categories`, 'Create an interest group', { title: 'Preferred language', type: 'radio' }),
    ex('listInterests', 'GET', `${L}/interest-categories/cat_topics/interests`, 'Options in an interest group'),
    ex('createInterest', 'POST', `${L}/interest-categories/cat_topics/interests`, 'Add an option to an interest group', { name: 'Maternal health' }),
    ex('listWebhooks', 'GET', `${L}/webhooks`, 'List audience webhooks'),
    ex('createWebhook', 'POST', `${L}/webhooks`, 'Send new subscribers to an OpenFn webhook', {
      url: 'https://app.openfn.org/i/your-webhook-id',
      events: { subscribe: true, unsubscribe: true },
      sources: { user: true, admin: true, api: false },
    }),
    ex('deleteWebhook', 'DELETE', `${L}/webhooks/hook_seed1`, 'Delete a webhook (204)'),

    // Campaigns
    ex('listCampaigns', 'GET', '/3.0/campaigns?status=sent', 'Sent campaigns'),
    ex('getCampaign', 'GET', '/3.0/campaigns/camp_sent1', 'One campaign'),
    ex('createCampaign', 'POST', '/3.0/campaigns', 'Create a draft campaign for a tag', {
      type: 'regular',
      recipients: { list_id: 'list_seed01', segment_opts: { saved_segment_id: 49381 } },
      settings: { subject_line: 'Volunteer training dates', title: 'Volunteer training', from_name: 'Example Health Foundation', reply_to: 'updates@example.org' },
    }),
    ex('updateCampaign', 'PATCH', '/3.0/campaigns/camp_draft', "Change a draft's subject line", {
      settings: { subject_line: 'New opening hours in March', from_name: 'Example Health Foundation', reply_to: 'updates@example.org' },
    }),
    ex('getContent', 'GET', '/3.0/campaigns/camp_sent1/content', "A campaign's content"),
    ex('setContent', 'PUT', '/3.0/campaigns/camp_draft/content', 'Write the content of a draft', { html: '<h1>Opening hours</h1><p>Clinics open at 08:00 in March.</p>' }),
    ex('sendChecklist', 'GET', '/3.0/campaigns/camp_draft/send-checklist', 'Is a campaign ready to send?'),
    ex('testCampaign', 'POST', '/3.0/campaigns/camp_draft/actions/test', 'Send a test email (204)', { test_emails: ['ada@example.com'], send_type: 'html' }),
    ex('replicateCampaign', 'POST', '/3.0/campaigns/camp_sent1/actions/replicate', 'Copy a campaign'),
    ex('sendCampaign', 'POST', '/3.0/campaigns/camp_draft/actions/send', 'Send a campaign (204)'),
    ex('scheduleCampaign', 'POST', '/3.0/campaigns/camp_next1/actions/schedule', 'Schedule a campaign, on a quarter hour (204)', { schedule_time: '2027-05-01T06:15:00+00:00' }),
    ex('unscheduleCampaign', 'POST', '/3.0/campaigns/camp_sched/actions/unschedule', 'Turn a scheduled campaign back into a draft (204)'),
    ex('deleteCampaign', 'DELETE', '/3.0/campaigns/camp_old01', 'Delete a campaign (204)'),
    ex('searchCampaigns', 'GET', '/3.0/search-campaigns?query=vaccination', 'Search campaigns by title or subject'),
    ex('listCampaignFolders', 'GET', '/3.0/campaign-folders', 'List campaign folders'),
    ex('createCampaignFolder', 'POST', '/3.0/campaign-folders', 'Create a campaign folder', { name: 'Appeals' }),

    // Reports
    ex('listReports', 'GET', '/3.0/reports', 'Reports for every sent campaign'),
    ex('getReport', 'GET', '/3.0/reports/camp_sent1', 'Opens, clicks and bounces of one campaign'),
    ex('clickDetails', 'GET', '/3.0/reports/camp_sent1/click-details', 'Clicks per link'),
    ex('clickMembers', 'GET', `/3.0/reports/camp_sent1/click-details/${LINK}/members`, 'Who clicked a link'),
    ex('openDetails', 'GET', '/3.0/reports/camp_sent1/open-details', 'Who opened a campaign'),
    ex('emailActivity', 'GET', '/3.0/reports/camp_sent1/email-activity', 'Every open, click and bounce, by recipient'),
    ex('memberEmailActivity', 'GET', `/3.0/reports/camp_sent1/email-activity/${subscriberHash('ada@example.com')}`, 'What one recipient did'),
    ex('sentTo', 'GET', '/3.0/reports/camp_sent1/sent-to', 'Who a campaign was sent to'),
    ex('unsubscribed', 'GET', '/3.0/reports/camp_sent1/unsubscribed', 'Who unsubscribed from a campaign'),

    // E-commerce
    ex('listStores', 'GET', '/3.0/ecommerce/stores', 'List stores'),
    ex('getStore', 'GET', S, 'One store'),
    ex('createStore', 'POST', '/3.0/ecommerce/stores', 'Connect a store to an audience', { id: 'store_002', list_id: 'list_seed01', name: 'Kisumu Shop', currency_code: 'KES' }),
    ex('updateStore', 'PATCH', S, 'Mark a store as syncing', { is_syncing: true }),
    ex('listCustomers', 'GET', `${S}/customers?email_address=ada@example.com`, 'Find a customer by email'),
    ex('getCustomer', 'GET', `${S}/customers/cust_001`, 'One customer, with order totals'),
    ex('createCustomer', 'POST', `${S}/customers`, 'Add a customer', { id: 'cust_003', email_address: 'fatou@example.org', opt_in_status: true, first_name: 'Fatou', last_name: 'Diallo' }),
    ex('upsertCustomer', 'PUT', `${S}/customers/cust_004`, 'Add or update a customer', { id: 'cust_004', email_address: 'samuel@example.org', opt_in_status: false }),
    ex('updateCustomer', 'PATCH', `${S}/customers/cust_002`, 'Update a customer', { company: 'Kisumu Clinic' }),
    ex('deleteCustomer', 'DELETE', `${S}/customers/cust_old`, 'Delete a customer (204)'),
    ex('listProducts', 'GET', `${S}/products`, 'List products'),
    ex('getProduct', 'GET', `${S}/products/net_001`, 'One product, with its variants'),
    ex('createProduct', 'POST', `${S}/products`, 'Add a product', { id: 'soap_001', title: 'Soap bar', variants: [{ id: 'soap_001_std', title: 'Standard', sku: 'SOAP', price: 80, inventory_quantity: 200 }] }),
    ex('updateProduct', 'PATCH', `${S}/products/kit_001`, 'Update a product', { title: 'First aid kit (20 pieces)' }),
    ex('deleteProduct', 'DELETE', `${S}/products/old_001`, 'Delete a product (204)'),
    ex('listAllOrders', 'GET', '/3.0/ecommerce/orders?campaign_id=camp_sent1', 'Orders that came from a campaign, in any store'),
    ex('listOrders', 'GET', `${S}/orders?customer_id=cust_001`, "One customer's orders"),
    ex('getOrder', 'GET', `${S}/orders/order_001`, 'One order'),
    ex('createOrder', 'POST', `${S}/orders`, 'Record an order', {
      id: 'order_003',
      customer: { id: 'cust_001' },
      currency_code: 'KES',
      order_total: 1950,
      lines: [{ id: '1', product_id: 'net_001', product_variant_id: 'net_001_std', quantity: 3, price: 650 }],
    }),
    ex('updateOrder', 'PATCH', `${S}/orders/order_002`, 'Mark an order as shipped', { fulfillment_status: 'shipped', tracking_number: 'KE123456' }),
    ex('deleteOrder', 'DELETE', `${S}/orders/order_old`, 'Delete an order (204)'),

    // Templates
    ex('listTemplates', 'GET', '/3.0/templates?type=user', "List the account's own templates"),
    ex('getTemplate', 'GET', '/3.0/templates/10001', 'One template'),
    ex('createTemplate', 'POST', '/3.0/templates', 'Create a template from HTML', { name: 'Clinic notice', html: '<h1>Notice</h1><p>*|MC:SUBJECT|*</p>' }),
    ex('updateTemplate', 'PATCH', '/3.0/templates/10001', 'Update a template', { name: 'Monthly newsletter v2', html: '<h1>Newsletter</h1>' }),
    ex('deleteTemplate', 'DELETE', '/3.0/templates/10002', 'Delete a template (204)'),
    ex('listTemplateFolders', 'GET', '/3.0/template-folders', 'List template folders'),
    ex('createTemplateFolder', 'POST', '/3.0/template-folders', 'Create a template folder', { name: 'Invitations' }),

    // Automations and journeys
    ex('listAutomations', 'GET', '/3.0/automations', 'List classic automations'),
    ex('getAutomation', 'GET', A, 'One automation'),
    ex('listAutomationEmails', 'GET', `${A}/emails`, "An automation's emails"),
    ex('queueAutomationEmail', 'POST', `${A}/emails/aemail_001/queue`, 'Start an automation for a subscriber', { email_address: 'ada@example.com' }),
    ex('listAutomationQueue', 'GET', `${A}/emails/aemail_001/queue`, 'Subscribers waiting for an automation email'),
    ex('pauseAutomation', 'POST', `${A}/actions/pause-all-emails`, 'Pause an automation (204)'),
    ex('startAutomation', 'POST', `${A}/actions/start-all-emails`, 'Start an automation (204)'),
    ex('triggerJourney', 'POST', '/3.0/customer-journeys/journeys/1001/steps/2001/actions/trigger', 'Trigger a customer journey step for a contact (204)', { email_address: 'ada@example.com' }),

    // Batches
    ex('batch', 'POST', '/3.0/batches', 'Start a batch operation (startBatch)', {
      operations: [
        { method: 'POST', path: '/lists/list_seed01/members', body: JSON.stringify({ email_address: 'batch.one@example.org', status: 'subscribed' }) },
        { method: 'POST', path: '/lists/list_seed01/members', body: JSON.stringify({ email_address: 'batch.two@example.org', status: 'subscribed' }) },
      ],
    }),
    ex('listBatches', 'GET', '/3.0/batches', 'List batches (listBatches)'),
    ex('getBatch', 'GET', '/3.0/batches/batch_sd01', "A batch's progress"),
    ex('listBatchWebhooks', 'GET', '/3.0/batch-webhooks', 'List batch webhooks'),
    ex('createBatchWebhook', 'POST', '/3.0/batch-webhooks', 'Be told when batches finish', { url: 'https://app.openfn.org/i/your-webhook-id' }),
    ex('deleteBatchWebhook', 'DELETE', '/3.0/batch-webhooks/bhook_sd01', 'Delete a batch webhook (204)'),

    // Files, landing pages, domains
    ex('listFiles', 'GET', '/3.0/file-manager/files?type=image', 'Images in the file manager'),
    ex('getFile', 'GET', '/3.0/file-manager/files/2001', "One file's details"),
    ex('uploadFile', 'POST', '/3.0/file-manager/files', 'Upload a file', { name: 'schedule.txt', folder_id: 21, file_data: 'VmFjY2luYXRpb24gZGF5cw==' }),
    ex('listFileFolders', 'GET', '/3.0/file-manager/folders', 'File manager folders'),
    ex('createFileFolder', 'POST', '/3.0/file-manager/folders', 'Create a file manager folder', { name: 'Posters' }),
    ex('listLandingPages', 'GET', '/3.0/landing-pages', 'List landing pages'),
    ex('getLandingPage', 'GET', '/3.0/landing-pages/page_seed1', 'One landing page'),
    ex('publishLandingPage', 'POST', '/3.0/landing-pages/page_seed1/actions/publish', 'Publish a landing page (204)'),
    ex('unpublishLandingPage', 'POST', '/3.0/landing-pages/page_seed1/actions/unpublish', 'Take a landing page down (204)'),
    ex('listDomains', 'GET', '/3.0/verified-domains', 'Sending domains'),
    ex('getDomain', 'GET', '/3.0/verified-domains/example.org', 'Is a domain verified?'),
    ex('createDomain', 'POST', '/3.0/verified-domains', 'Add a sending domain', { verification_email: 'admin@clinic.example.com' }),
    ex('verifyDomain', 'POST', '/3.0/verified-domains/clinic.example.com/actions/verify', 'Verify a domain with the emailed code', { code: '1a2b3c' }),
  ],
};
