import type { DataStore } from '../../store.js';
import type { SystemConfig } from '../types.js';
import { daysAgo } from './model.js';

/**
 * RapidPro / TextIt seed (a messaging Digital Public Good): the workspace of a
 * district health office that texts mothers about antenatal visits and polls
 * community health workers. Everything has a real uuid, because RapidPro
 * refuses anything else (`?uuid=anc-group` is a 400). Records refer to each
 * other by uuid; `model.ts` renders the references and the counts.
 */

/** Uuids that examples and tests address. */
export const ID = {
  groupMothers: '6685e933-26e1-4363-a468-8f7268ab63a9',
  groupChws: '1281f10a-d5b3-4580-a0fe-92adb97c2d1a',
  groupBo: '3f3a1c9e-4b1d-4f0a-9c55-0d3d1b6f7a21',
  groupTickets: 'e8a3f8a4-52c1-4b0e-8d5f-1a7b2c3d4e5f',
  flowReminder: '5f05311e-8f81-4a67-a5b5-1501b6d6496a',
  flowRegistration: '09d23a05-47fe-41e4-bfe9-b8f6b119e9ab',
  flowVisits: 'f5901b62-ba76-4003-9c62-72fdacc1b7b7',
  flowPayment: '3c3f2b1a-9a43-4c8e-8e0c-5b1f0a6d2e71',
  flowCheckIn: '7d2e9c4b-1f6a-4b3d-a8e5-2c9f0b7e6d14',
  jane: 'a052b00c-15b3-48e6-9771-edbaa277a353',
  amina: 'b7c1d2e3-6f4a-4c5b-9a8d-0e1f2a3b4c5d',
  mohamed: 'c8d2e3f4-7a5b-4d6c-8b9e-1f2a3b4c5d6e',
  isata: 'd9e3f4a5-8b6c-4e7d-9caf-2a3b4c5d6e7f',
  labelFollowUp: 'fdd156ca-233a-48c1-896d-a9d594d59b95',
  labelReported: '5a4eb79e-1b1f-4ae3-8700-09384cca385f',
  campaign: 'f14e4ff0-724d-43fe-a953-1d16aefd1c00',
  eventFlow: '6a6d7531-6b44-4c45-8c33-957ddd8dfabc',
  eventMessage: '2b7e1516-28ae-4d2a-abf7-158809cf4f3c',
  channel: 'f49d3dd6-beef-40ba-b86b-f526c649175c',
  topicGeneral: '040edbfe-be55-48f3-864d-a4a7147c447b',
  topicReferrals: '9a8b001e-a913-486c-80f4-1356e23f582e',
  ticketAmina: '55b6606d-9e89-45d1-a3e2-dc11f19f78df',
  ticketMohamed: 'bef96b71-865d-480a-a660-33db466a210a',
  ticketClosed: '1c9d8b2e-7f60-4a35-b1c4-5d6e7f8091a2',
  messageYes: '0199bd3a-5e5d-7b5c-9e2a-1c2f4a6b8d01',
  messageReminder: '0199bd3a-6f1e-7a2b-8c3d-4e5f6a7b8c02',
  messageHours: '0199bd3b-1a2b-7c3d-8e4f-5a6b7c8d9e03',
  media: '020fb39a-4a1c-4b0d-9f0e-3b2a1c0d9e8f',
  sectionVisits: '71c4a2f0-3d5b-4e6a-8f7c-9b0a1d2e3f40',
  articleHours: '82d5b3a1-4e6c-4f7b-9a8d-0c1b2e3f4a51',
  userAdmin: '4f1d2c3b-5a69-4788-9a0b-1c2d3e4f5a6b',
  userEditor: '5a2e3d4c-6b7a-4899-8b1c-2d3e4f5a6b7c',
  userOperator: '6b3f4e5d-7c8b-49aa-9c2d-3e4f5a6b7c8d',
  nodeAsk: '99afcda7-f928-4d4a-ae83-c90c96deb76d',
  nodeThanks: '27a86a1b-6cc4-4ae3-b73d-89650966a82f',
} as const;

export const WORKSPACE = {
  uuid: '6a44ca78-a4c2-4862-a7d3-2932f9b3a7c3', name: 'District Health Office', country: 'SL', languages: ['eng', 'kri'],
  timezone: 'Africa/Freetown', date_style: 'day_first', anon: false, credits: { used: -1, remaining: -1 }, primary_language: 'eng',
};

const ADMIN = 'fatmata.conteh@dho.example.org';
const OPERATOR = 'mariama.koroma@dho.example.org';

export function seed(store: DataStore, _config: SystemConfig): void {
  const put = (collection: string, key: string, rows: Array<Record<string, any>>): void => {
    for (const r of rows) store.create(collection, String(r[key]), r);
  };

  put('boundaries', 'osm_id', [
    { osm_id: '192777', name: 'Sierra Leone', parent: null, level: 0, aliases: [], geometry: null },
    { osm_id: '3297983', name: 'Southern', parent: '192777', level: 1, aliases: ['South'], geometry: null },
    { osm_id: '3297982', name: 'Eastern', parent: '192777', level: 1, aliases: ['East'], geometry: null },
    { osm_id: '3297984', name: 'Northern', parent: '192777', level: 1, aliases: ['North'], geometry: null },
    {
      osm_id: '3297990', name: 'Bo', parent: '3297983', level: 2, aliases: [],
      geometry: { type: 'MultiPolygon', coordinates: [[[[-11.9, 7.7], [-11.4, 7.7], [-11.4, 8.3], [-11.9, 8.3], [-11.9, 7.7]]]] },
    },
    { osm_id: '3297991', name: 'Kenema', parent: '3297982', level: 2, aliases: [], geometry: null },
    { osm_id: '3297992', name: 'Bombali', parent: '3297984', level: 2, aliases: ['Makeni'], geometry: null },
  ]);

  put('groups', 'uuid', [
    { uuid: ID.groupTickets, name: 'Open Tickets', query: 'tickets > 0', status: 'ready', system: true, created_on: daysAgo(400) },
    { uuid: ID.groupMothers, name: 'ANC Mothers', query: null, status: 'ready', system: false, created_on: daysAgo(300) },
    { uuid: ID.groupChws, name: 'Community Health Workers', query: null, status: 'ready', system: false, created_on: daysAgo(290) },
    { uuid: ID.groupBo, name: 'Bo Contacts', query: 'fields.district = "Bo"', status: 'ready', system: false, created_on: daysAgo(200) },
  ]);

  const field = (key: string, name: string, type: string, days: number, extra: Record<string, any> = {}): Record<string, any> =>
    ({ key, name, type, featured: false, priority: 0, operator_access: 'view', created_on: daysAgo(days), ...extra });
  put('fields', 'key', [
    field('district', 'District', 'text', 300, { featured: true, priority: 10 }),
    field('facility', 'Facility', 'text', 299, { featured: true, priority: 5 }),
    field('expected_delivery_date', 'Expected Delivery Date', 'datetime', 298, { operator_access: 'edit' }),
    field('child_dob', 'Child DOB', 'datetime', 297, { operator_access: 'edit' }),
    field('household_id', 'Household ID', 'text', 296),
    field('anc_visits', 'ANC Visits', 'number', 295, { operator_access: 'edit' }),
  ]);

  const flow = (uuid: string, name: string, type: string, days: number, extra: Record<string, any> = {}): Record<string, any> => ({
    uuid, name, type, archived: false, labels: [], expires: 10080, results: [], parent_refs: [], fields: [], text: null,
    created_on: daysAgo(days), modified_on: daysAgo(days / 2), ...extra,
  });
  put('flows', 'uuid', [
    flow(ID.flowReminder, 'ANC Appointment Reminder', 'message', 280, {
      fields: ['district'], text: 'Can you come to your ANC visit tomorrow? Reply YES or NO.',
      results: [{ key: 'confirmed', name: 'Confirmed', categories: ['Yes', 'No', 'Other'], node_uuids: [ID.nodeAsk] }],
    }),
    flow(ID.flowRegistration, 'Patient Registration', 'message', 270, { fields: ['district', 'expected_delivery_date'], text: 'Welcome. What is your name?' }),
    flow(ID.flowVisits, 'ANC Visit Reminders', 'message', 260, { text: 'It is time for your next ANC visit.' }),
    flow(ID.flowPayment, 'Payment Confirmation Survey', 'message', 250, { expires: 4320, text: 'Did you receive your payment?' }),
    flow(ID.flowCheckIn, 'CHW Monthly Check-in', 'message', 240, { text: 'How many households did you visit this month?' }),
    flow('8e3f0a5c-2b7d-4c4e-9f96-3d0a1c8f7e25', 'Malaria Season Survey 2025', 'message', 500, { archived: true }),
  ]);

  const contact = (uuid: string, name: string | null, urn: string, days: number, extra: Record<string, any> = {}): Record<string, any> => ({
    uuid, name, language: 'eng', status: 'active', urns: [urn], email: null, email_verified_on: null, groups: [], notes: [], fields: {}, flow: null,
    created_on: daysAgo(days), modified_on: daysAgo(days / 10), last_seen_on: daysAgo(days / 8), deleted_on: null, ...extra,
  });
  put('contacts', 'uuid', [
    contact(ID.jane, 'Jane Doe', 'tel:+23276000001', 90, {
      email: 'jane.doe@example.org', email_verified_on: daysAgo(80), groups: [ID.groupMothers],
      fields: { district: 'Bo', facility: 'Ngelehun CHC', expected_delivery_date: `${daysAgo(-60).slice(0, 10)}T00:00:00.000000+00:00`, anc_visits: '2' },
      notes: [{ text: 'Prefers calls in the morning.', created_on: daysAgo(30), created_by: OPERATOR }],
    }),
    contact(ID.amina, 'Amina Kamara', 'tel:+23276000002', 80, { language: 'kri', groups: [ID.groupMothers], fields: { district: 'Kenema' } }),
    contact(ID.mohamed, 'Mohamed Sesay', 'tel:+23276000003', 70, { groups: [ID.groupChws], fields: { district: 'Makeni', facility: 'Makeni Clinic' } }),
    // Someone who texted in and was never registered: no name, no language.
    contact(ID.isata, null, 'tel:+23276000004', 5, { language: null }),
  ]);

  put('labels', 'uuid', [
    { uuid: ID.labelFollowUp, name: 'Follow up', created_on: daysAgo(200) },
    { uuid: ID.labelReported, name: 'Reported', created_on: daysAgo(190) },
  ]);

  put('campaigns', 'uuid', [{ uuid: ID.campaign, name: 'ANC Reminders', archived: false, group: ID.groupMothers, created_on: daysAgo(150) }]);
  const event = { campaign: ID.campaign, relative_to: 'expected_delivery_date', unit: 'days', delivery_hour: 9 };
  put('campaign_events', 'uuid', [
    { ...event, uuid: ID.eventFlow, offset: -30, flow: ID.flowVisits, message: null, created_on: daysAgo(149) },
    {
      ...event, uuid: ID.eventMessage, offset: -7, flow: null, created_on: daysAgo(148),
      message: { eng: 'Your due date is in one week. Please have your transport plan ready.' },
    },
  ]);

  put('globals', 'key', [
    { key: 'org_name', name: 'Org Name', value: 'District Health Office', modified_on: daysAgo(120) },
    { key: 'hotline', name: 'Hotline', value: '117', modified_on: daysAgo(20) },
  ]);

  put('channels', 'uuid', [{
    uuid: ID.channel, name: 'SMS Shortcode', address: '2020', type: 'external', country: 'SL', device: null, last_seen: null, created_on: daysAgo(400),
  }]);

  // Workspace users, one per role. The lowest role is `operator` (named `agent` until 2026-12).
  const team = { uuid: '7c405f6e-8d9c-4abb-8d3e-4f5a6b7c8d9e', name: 'Helpdesk' };
  put('users', 'uuid', [
    { uuid: ID.userAdmin, first_name: 'Fatmata', last_name: 'Conteh', email: ADMIN, role: 'administrator', team: null, avatar: null, created_on: daysAgo(400) },
    { uuid: ID.userEditor, first_name: 'Ibrahim', last_name: 'Bangura', email: 'ibrahim.bangura@dho.example.org', role: 'editor', team: null, avatar: null, created_on: daysAgo(390) },
    { uuid: ID.userOperator, first_name: 'Mariama', last_name: 'Koroma', email: OPERATOR, role: 'operator', team, avatar: null, created_on: daysAgo(380) },
  ]);

  const msg = (id: number, uuid: string, of: string, urn: string, direction: string, text: string, days: number, extra: Record<string, any> = {}): Record<string, any> => ({
    uuid, id, contact: of, urn, channel: ID.channel, direction, type: 'text', status: direction === 'in' ? 'handled' : 'delivered', segments: [], text,
    labels: [], flow: null, attachments: [], quick_replies: [], broadcast: null, archived: false,
    created_on: daysAgo(days), modified_on: daysAgo(days), sent_on: direction === 'in' ? null : daysAgo(days), ...extra,
  });
  put('messages', 'uuid', [
    msg(4001, ID.messageReminder, ID.jane, 'tel:+23276000001', 'out', 'Can you come to your ANC visit tomorrow? Reply YES or NO.', 3, { flow: ID.flowReminder, segments: [{ external_id: 'SM4001a1', status: 'delivered' }] }),
    msg(4002, ID.messageYes, ID.jane, 'tel:+23276000001', 'in', 'YES', 2.9, { flow: ID.flowReminder }),
    msg(4003, ID.messageHours, ID.amina, 'tel:+23276000002', 'in', 'When is the clinic open?', 2, { labels: [ID.labelFollowUp] }),
    msg(4004, '0199bd3b-2c3d-7e4f-9a5b-6c7d8e9f0a04', ID.isata, 'tel:+23276000004', 'in', 'Hello, my baby has a fever', 1),
  ]);

  put('runs', 'uuid', [{
    uuid: '7facea33-9fbc-4bdd-ba63-b2600cd4f69b', id: 9001, flow: ID.flowReminder, contact: ID.jane, start: null, responded: true,
    path: [{ node: ID.nodeAsk, time: daysAgo(3) }, { node: ID.nodeThanks, time: daysAgo(2.9) }],
    values: { confirmed: { name: 'Confirmed', value: 'YES', category: 'Yes', node: ID.nodeAsk, time: daysAgo(2.9) } },
    created_on: daysAgo(3), modified_on: daysAgo(2.9), exited_on: daysAgo(2.9), exit_type: 'completed',
  }]);

  put('topics', 'uuid', [
    { uuid: ID.topicGeneral, name: 'General', system: true, created_on: daysAgo(400) },
    { uuid: ID.topicReferrals, name: 'Referrals', system: false, created_on: daysAgo(100) },
  ]);
  const ticket = { topic: ID.topicGeneral, assignee: null, opened_by: null, opened_in: null, closed_on: null, notes: [] };
  put('tickets', 'uuid', [
    { ...ticket, uuid: ID.ticketClosed, contact: ID.jane, status: 'closed', opened_on: daysAgo(40), modified_on: daysAgo(38), closed_on: daysAgo(38), assignee: OPERATOR, opened_by: ADMIN },
    { ...ticket, uuid: ID.ticketMohamed, contact: ID.mohamed, status: 'open', topic: ID.topicReferrals, opened_on: daysAgo(6), modified_on: daysAgo(5), assignee: OPERATOR, opened_in: ID.flowCheckIn },
    { ...ticket, uuid: ID.ticketAmina, contact: ID.amina, status: 'open', opened_on: daysAgo(2), modified_on: daysAgo(2) },
  ]);

  // The helpdesk: a section holds articles.
  const article = { section: null, description: '', body: '', language: 'eng', status: 'published', created_on: daysAgo(60), modified_on: daysAgo(59), published_on: daysAgo(59) };
  put('articles', 'uuid', [
    { ...article, uuid: ID.sectionVisits, title: 'Clinic visits', slug: 'clinic-visits', description: 'When and where to come.' },
    { ...article, uuid: ID.articleHours, title: 'Opening hours', slug: 'opening-hours', section: ID.sectionVisits, body: 'Clinics open at 8:00 and close at 16:00, Monday to Friday.', created_on: daysAgo(58), modified_on: daysAgo(57), published_on: daysAgo(57) },
  ]);

  put('media', 'uuid', [{ uuid: ID.media, content_type: 'image/png', url: mediaUrl(ID.media, 'clinic-map.png'), filename: 'clinic-map.png', size: 68 }]);

  // Yesterday's records by day, last month's by month, as RapidPro archives them.
  const archive = (n: number, type: string, period: string, start: string, count: number): Record<string, any> => ({
    key: n, type, period, start_date: start, record_count: count, size: 24 + count * 41, hash: count ? `feca9988b7772c003204a28bd741d0d${n}` : null,
    download_url: count ? `https://archives.example.org/1/${type}_${period[0].toUpperCase()}${start.replace(/-/g, '')}.jsonl.gz` : null,
  });
  const day = daysAgo(95).slice(0, 10);
  const month = `${daysAgo(130).slice(0, 7)}-01`;
  put('archives', 'key', [archive(1, 'message', 'daily', day, 128), archive(2, 'run', 'daily', day, 0), archive(3, 'message', 'monthly', month, 3120), archive(4, 'run', 'monthly', month, 846)]);

  put('channel_events', 'id', [
    { id: 7001, type: 'new-conversation', contact: ID.isata, channel: ID.channel, extra: null, occurred_on: daysAgo(5), created_on: daysAgo(5) },
    { id: 7002, type: 'call-in-missed', contact: ID.amina, channel: ID.channel, extra: null, occurred_on: daysAgo(2.1), created_on: daysAgo(2.1) },
  ]);

  // Resthooks: flows call these by name, and RapidPro posts the run to every subscriber.
  put('resthooks', 'resthook', [
    { resthook: 'new-registration', created_on: daysAgo(180), modified_on: daysAgo(180) },
    { resthook: 'visit-confirmed', created_on: daysAgo(170), modified_on: daysAgo(170) },
  ]);
  put('resthook_subscribers', 'id', [{ id: 10404016, resthook: 'visit-confirmed', target_url: 'https://app.openfn.example.org/i/visit-confirmed', created_on: daysAgo(160) }]);
  put('resthook_events', 'id', [{
    id: 1, resthook: 'visit-confirmed', created_on: daysAgo(2.9),
    data: {
      flow: { uuid: ID.flowReminder, name: 'ANC Appointment Reminder' },
      contact: { uuid: ID.jane, name: 'Jane Doe', urn: 'tel:+23276000001' },
      channel: { uuid: ID.channel, name: 'SMS Shortcode' },
      run: { uuid: '7facea33-9fbc-4bdd-ba63-b2600cd4f69b', created_on: daysAgo(3) },
      input: { urn: 'tel:+23276000001', text: 'YES', attachments: [] },
      path: [{ node_uuid: ID.nodeAsk, arrived_on: daysAgo(3), exit_uuid: '207d919d-ac4d-451a-9892-3ceca16430ff' }],
      results: { confirmed: { node_uuid: ID.nodeAsk, name: 'Confirmed', category: 'Yes', value: 'YES', input: 'YES', created_on: daysAgo(2.9) } },
    },
  }]);
}

/** Where RapidPro would store an upload. The mock keeps no bytes, so these links lead nowhere. */
export const mediaUrl = (uuid: string, filename: string): string =>
  `https://media.example.org/orgs/1/media/${uuid.slice(0, 4)}/${uuid}/${encodeURIComponent(filename)}`;
