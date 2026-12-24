import type { DataStore } from '../../store.js';
import type { SystemConfig } from '../types.js';
import { type Rec, subscriberHash } from './shared.js';

/**
 * Mailchimp Marketing seed: a community health newsletter audience with its
 * members, tags and segments, one sent campaign with opens and clicks, a draft,
 * and a small store. The guide's delete examples use records seeded to be
 * disposable (the pilot audience, two test contacts, an old tag and so on).
 */
const LIST = 'list_seed01';
const PILOT = 'list_seed02';
const at = (day: string, time = '09:00:00') => `2026-${day}T${time}.000Z`;

export function seed(store: DataStore, _config: SystemConfig): void {
  store.create('account', 'account', {
    account_id: '8f14e45fceea167a5a36dedd4',
    login_id: '1001',
    account_name: 'Example Health Foundation',
    email: 'admin@example.org',
    first_name: 'Ada',
    last_name: 'Lovelace',
    username: 'examplehealth',
    role: 'owner',
    member_since: at('01-05'),
    pricing_plan_type: 'monthly',
    account_timezone: 'Africa/Nairobi',
    account_industry: 'Non-Profit',
    contact: { company: 'Example Health Foundation', addr1: '12 Clinic Road', addr2: '', city: 'Nairobi', state: '', zip: '00100', country: 'KE' },
    pro_enabled: false,
    last_login: at('03-01'),
  });

  // --- Audiences ---
  const list = (id: string, web_id: number, name: string): Rec =>
    store.create('lists', id, {
      id,
      web_id,
      name,
      contact: { company: 'Example Health Foundation', address1: '12 Clinic Road', address2: '', city: 'Nairobi', state: '', zip: '00100', country: 'KE', phone: '' },
      permission_reminder: 'You are receiving this email because you opted in.',
      use_archive_bar: true,
      campaign_defaults: { from_name: 'Example Health Foundation', from_email: 'updates@example.org', subject: '', language: 'en' },
      notify_on_subscribe: '',
      notify_on_unsubscribe: '',
      date_created: at('01-05'),
      list_rating: 3,
      email_type_option: false,
      visibility: 'prv',
      double_optin: false,
      has_welcome: false,
      marketing_permissions: false,
      modules: [],
    });
  list(LIST, 100001, 'Newsletter');
  list(PILOT, 100002, 'Pilot sign-ups');

  let webId = 700001;
  const member = (email: string, FNAME: string, LNAME: string, COUNTRY: string, extra: Rec = {}): Rec => {
    const id = subscriberHash(email);
    return store.create('members', `${LIST}/${id}`, {
      id,
      email_address: email,
      unique_email_id: id.slice(0, 10),
      contact_id: subscriberHash(`contact:${email}`),
      web_id: webId++,
      email_type: 'html',
      status: 'subscribed',
      merge_fields: { FNAME, LNAME, COUNTRY },
      interests: { int_vacc01: false, int_nutr01: false },
      stats: { avg_open_rate: 0, avg_click_rate: 0 },
      ip_signup: '',
      timestamp_signup: at('01-10'),
      ip_opt: '196.201.214.10',
      timestamp_opt: at('01-10'),
      date_added: at('01-10'),
      member_rating: 3,
      last_changed: at('02-01'),
      language: 'en',
      vip: false,
      source: 'API - Generic',
      list_id: LIST,
      ...extra,
    });
  };
  const ada = member('ada@example.com', 'Ada', 'Lovelace', 'KE', { vip: true, interests: { int_vacc01: true, int_nutr01: true } });
  const amina = member('amina@example.org', 'Amina', 'Odhiambo', 'KE', { interests: { int_vacc01: true, int_nutr01: false } });
  const joseph = member('joseph@example.org', 'Joseph', 'Mwangi', 'UG', { status: 'unsubscribed', unsubscribe_reason: 'None given' });
  const fatou = member('fatou@example.org', 'Fatou', 'Diallo', 'SN');
  member('old.contact@example.org', 'Old', 'Contact', 'KE');
  member('test.contact@example.org', 'Test', 'Contact', 'KE');

  // --- Tags (static segments) and a saved segment ---
  const segment = (id: number, name: string, extra: Rec) =>
    store.create('segments', `${LIST}/${id}`, { id, name, created_at: at('01-12'), updated_at: at('02-01'), list_id: LIST, ...extra });
  segment(49381, 'Volunteers', { type: 'static', hashes: [ada.id, amina.id] });
  segment(49382, 'Malaria programme', { type: 'static', hashes: [amina.id] });
  segment(49383, 'Old workshop', { type: 'static', hashes: [] });
  segment(49390, 'Contacts in Kenya', {
    type: 'saved',
    options: { match: 'all', conditions: [{ condition_type: 'TextMerge', field: 'COUNTRY', op: 'is', value: 'KE' }] },
  });

  const field = (merge_id: number, tag: string, name: string, extra: Rec = {}) =>
    store.create('mergeFields', `${LIST}/${merge_id}`, {
      merge_id,
      tag,
      name,
      type: 'text',
      required: false,
      default_value: '',
      public: false,
      display_order: merge_id + 1,
      options: { size: 25 },
      help_text: '',
      list_id: LIST,
      ...extra,
    });
  field(1, 'FNAME', 'First name');
  field(2, 'LNAME', 'Last name');
  field(3, 'COUNTRY', 'Country');
  field(4, 'OLDCODE', 'Old facility code');

  store.create('interestCategories', `${LIST}/cat_topics`, { list_id: LIST, id: 'cat_topics', title: 'Topics', display_order: 0, type: 'checkboxes' });
  [
    ['int_vacc01', 'Vaccination'],
    ['int_nutr01', 'Nutrition'],
  ].forEach(([id, name], display_order) =>
    store.create('interests', `${LIST}/cat_topics/${id}`, { category_id: 'cat_topics', list_id: LIST, id, name, display_order })
  );

  store.create('webhooks', `${LIST}/hook_seed1`, {
    id: 'hook_seed1',
    url: 'https://example.org/hooks/mailchimp',
    events: { subscribe: true, unsubscribe: true, profile: false, cleaned: true, upemail: false, campaign: false },
    sources: { user: true, admin: true, api: false },
    list_id: LIST,
    signing_enabled: true,
  });

  [301, 302].forEach((id, i) =>
    store.create('notes', `${LIST}/${ada.id}/${id}`, {
      id,
      created_at: at('02-10', `10:0${i}:00`),
      created_by: 'Ada Lovelace',
      updated_at: at('02-10', `10:0${i}:00`),
      note: ['Prefers to be contacted in the morning.', 'Duplicate note, please remove.'][i],
      list_id: LIST,
      email_id: ada.id,
      contact_id: ada.contact_id,
    })
  );
  store.create('events', 'event_seed01', { list_id: LIST, email_id: ada.id, name: 'completed_training', properties: { course: 'Cold chain basics' }, occurred_at: at('02-15') });

  [
    ['2026-02', 5, 1, 1],
    ['2026-01', 0, 5, 0],
  ].forEach(([month, existing, optins, unsubscribed]) =>
    store.create('growthHistory', `${LIST}/${month}`, {
      list_id: LIST,
      month,
      existing,
      imports: 0,
      optins,
      subscribed: Number(existing) + Number(optins) - Number(unsubscribed),
      unsubscribed,
      reconfirm: 0,
      cleaned: 0,
      pending: 0,
      deleted: 0,
      transactional: 0,
    })
  );
  store.create('listActivity', 'day_seed01', {
    list_id: LIST,
    day: '2026-02-20',
    emails_sent: 4,
    unique_opens: 2,
    recipient_clicks: 2,
    hard_bounce: 0,
    soft_bounce: 1,
    subs: 0,
    unsubs: 1,
    other_adds: 0,
    other_removes: 0,
  });

  // --- Campaigns ---
  store.create('campaignFolders', 'fold_seed1', { id: 'fold_seed1', name: 'Monthly updates' });
  const html = (title: string, body: string) => `<h1>${title}</h1><p>${body}</p>`;
  const campaign = (id: string, web_id: number, title: string, subject_line: string, extra: Rec = {}) => {
    store.create('campaigns', id, {
      id,
      web_id,
      type: 'regular',
      create_time: at('02-18'),
      archive_url: '',
      long_archive_url: '',
      status: 'save',
      content_type: 'template',
      recipients: { list_id: LIST },
      settings: {
        subject_line,
        preview_text: '',
        title,
        from_name: 'Example Health Foundation',
        reply_to: 'updates@example.org',
        use_conversation: false,
        to_name: '*|FNAME|*',
        folder_id: 'fold_seed1',
        authenticate: true,
        auto_footer: false,
        inline_css: false,
      },
      tracking: { opens: true, html_clicks: true, text_clicks: false },
      ...extra,
    });
    const body = html(subject_line, 'Find your nearest vaccination day at your local clinic.');
    store.create('campaignContent', id, { plain_text: `${subject_line}\nFind your nearest vaccination day at your local clinic.`, html: body, archive_html: body });
  };
  campaign('camp_sent1', 900001, 'February update', 'Vaccination days this month', { status: 'sent', send_time: at('02-20') });
  campaign('camp_draft', 900002, 'March update', 'Clinic opening hours in March');
  campaign('camp_sched', 900003, 'April update', 'Malaria season is coming', { status: 'schedule', send_time: at('04-01') });
  campaign('camp_next1', 900004, 'May update', 'New clinics near you');
  campaign('camp_old01', 900005, 'Unused draft', 'Unused draft');

  const DAYS = 'https://example.org/vaccination-days';
  const CLINICS = 'https://example.org/clinics';
  const received = (m: Rec, extra: Rec) =>
    store.create('recipients', `camp_sent1/${m.id}`, {
      campaign_id: 'camp_sent1',
      email_id: m.id,
      email_address: m.email_address,
      merge_fields: m.merge_fields,
      vip: m.vip,
      opens: [],
      clicks: [],
      ...extra,
    });
  received(ada, {
    opens: [at('02-20', '09:12:00'), at('02-21', '07:30:00')],
    clicks: [
      { url: DAYS, timestamp: at('02-20', '09:13:00') },
      { url: CLINICS, timestamp: at('02-21', '07:31:00') },
    ],
  });
  received(amina, { opens: [at('02-20', '10:05:00')], clicks: [{ url: DAYS, timestamp: at('02-20', '10:06:00') }] });
  received(joseph, { unsubscribed: at('02-20', '18:00:00') });
  received(fatou, { bounce: 'soft' });

  // --- Templates ---
  store.create('templateFolders', 'tfold_sd01', { id: 'tfold_sd01', name: 'Newsletters' });
  [
    [10001, 'Monthly newsletter'],
    [10002, 'Old invitation'],
  ].forEach(([id, name]) =>
    store.create('templates', String(id), {
      id,
      type: 'user',
      name,
      drag_and_drop: false,
      responsive: true,
      category: '',
      date_created: at('01-06'),
      date_edited: at('01-06'),
      created_by: 'Ada Lovelace',
      edited_by: 'Ada Lovelace',
      active: true,
      folder_id: 'tfold_sd01',
      thumbnail: '',
      share_url: '',
      content_type: 'html',
      html: html(String(name), 'News from your clinic.'),
    })
  );

  // --- Automations ---
  store.create('automations', 'auto_welc1', {
    id: 'auto_welc1',
    create_time: at('01-15'),
    start_time: at('01-16'),
    status: 'sending',
    emails_sent: 5,
    recipients: { list_id: LIST, list_is_active: true, list_name: 'Newsletter' },
    settings: { title: 'Welcome new volunteers', from_name: 'Example Health Foundation', reply_to: 'updates@example.org', use_conversation: false, to_name: '*|FNAME|*', authenticate: true, auto_footer: false, inline_css: false },
    tracking: { opens: true, html_clicks: true, text_clicks: false },
    trigger_settings: { workflow_type: 'api', workflow_title: 'Custom', workflow_emails_count: 1 },
    report_summary: { opens: 3, unique_opens: 3, open_rate: 0.6, clicks: 1, subscriber_clicks: 1, click_rate: 0.2 },
  });
  store.create('automationEmails', 'auto_welc1/aemail_001', {
    id: 'aemail_001',
    web_id: 910001,
    workflow_id: 'auto_welc1',
    position: 1,
    delay: { amount: 1, type: 'day', direction: 'after', action: 'api', action_description: 'subscribers are added by API', full_description: '1 day after subscribers are added by API' },
    create_time: at('01-15'),
    start_time: at('01-16'),
    status: 'sending',
    emails_sent: 5,
    content_type: 'template',
  });

  // --- Batches, files, landing pages, domains ---
  store.create('batches', 'batch_sd01', {
    id: 'batch_sd01',
    status: 'finished',
    total_operations: 2,
    finished_operations: 2,
    errored_operations: 0,
    submitted_at: at('02-01'),
    completed_at: at('02-01', '09:00:30'),
    response_body_url: '',
  });
  store.create('batchWebhooks', 'bhook_sd01', { id: 'bhook_sd01', url: 'https://example.org/hooks/batches', enabled: true, signing_enabled: true });
  store.create('fileFolders', '21', { id: 21, name: 'Logos', created_at: at('01-06'), created_by: 'Ada Lovelace' });
  store.create('files', '2001', {
    id: 2001,
    folder_id: 21,
    type: 'image',
    name: 'logo.png',
    full_size_url: 'https://files.example.com/mailchimp/2001/logo.png',
    thumbnail_url: 'https://files.example.com/mailchimp/2001/logo.png',
    size: 5120,
    created_at: at('01-06'),
    created_by: 'Ada Lovelace',
    width: 200,
    height: 80,
  });
  store.create('landingPages', 'page_seed1', {
    id: 'page_seed1',
    name: 'Volunteer sign-up',
    title: 'Become a community health volunteer',
    description: '',
    status: 'draft',
    list_id: LIST,
    web_id: 920001,
    created_by_source: 'Ada Lovelace',
    url: 'https://example.org/volunteer',
    created_at: at('01-20'),
    updated_at: at('01-20'),
    tracking: { track_with_mailchimp: true, enable_restricted_data_processing: false },
  });
  store.create('verifiedDomains', 'example.org', {
    domain: 'example.org',
    verified: true,
    authenticated: true,
    verification_email: 'admin@example.org',
    verification_sent: at('01-05'),
    status: 'AUTHENTICATED',
    is_free_email_provider: false,
  });

  // --- Store ---
  store.create('stores', 'store_001', {
    id: 'store_001',
    list_id: LIST,
    name: 'Health Supplies Shop',
    platform: 'custom',
    domain: 'shop.example.org',
    is_syncing: false,
    email_address: 'shop@example.org',
    currency_code: 'KES',
    money_format: 'KSh',
    primary_locale: 'en',
    timezone: 'Africa/Nairobi',
    phone: '',
    address: { address1: '12 Clinic Road', city: 'Nairobi', postal_code: '00100', country: 'Kenya', country_code: 'KE' },
    created_at: at('01-08'),
    updated_at: at('01-08'),
  });
  const customer = (id: string, m: Rec) =>
    store.create('customers', `store_001/${id}`, {
      id,
      email_address: m.email_address,
      opt_in_status: true,
      company: '',
      first_name: m.merge_fields.FNAME,
      last_name: m.merge_fields.LNAME,
      store_id: 'store_001',
      created_at: at('01-20'),
      updated_at: at('01-20'),
    });
  customer('cust_001', ada);
  customer('cust_002', amina);
  customer('cust_old', joseph);
  const product = (id: string, title: string, price: number) =>
    store.create('products', `store_001/${id}`, {
      id,
      currency_code: 'KES',
      title,
      handle: id,
      url: `https://shop.example.org/${id}`,
      description: '',
      type: 'Supplies',
      vendor: 'Example Health Foundation',
      variants: [{ id: `${id}_std`, title: 'Standard', sku: id.toUpperCase(), price, inventory_quantity: 40, created_at: at('01-08'), updated_at: at('01-08') }],
      images: [],
      store_id: 'store_001',
    });
  product('net_001', 'Insecticide-treated net', 650);
  product('kit_001', 'First aid kit', 1200);
  product('old_001', 'Discontinued thermometer', 300);
  const order = (id: string, customer_id: string, product_id: string, quantity: number, price: number, extra: Rec = {}) =>
    store.create('orders', `store_001/${id}`, {
      id,
      store_id: 'store_001',
      customer_id,
      financial_status: 'paid',
      fulfillment_status: 'shipped',
      currency_code: 'KES',
      order_total: quantity * price,
      processed_at_foreign: at('02-22'),
      lines: [{ id: '1', product_id, product_variant_id: `${product_id}_std`, quantity, price, discount: 0 }],
      ...extra,
    });
  order('order_001', 'cust_001', 'net_001', 2, 650, { campaign_id: 'camp_sent1' });
  order('order_002', 'cust_002', 'kit_001', 1, 1200);
  order('order_old', 'cust_002', 'net_001', 1, 650, { financial_status: 'cancelled' });
}
