import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { DataStore } from '../../store.js';
import {
  type Rec,
  bodyOf,
  crud,
  hexId,
  invalid,
  isEmail,
  missing,
  nextId,
  noContent,
  notFound,
  nowIso,
  page,
  params,
  problem,
  query,
  subscriberHash,
} from './shared.js';
import { segmentMembers } from './audiences.js';

/**
 * Campaigns and their reports.
 *
 * Sending is instant: a sent campaign gets one `recipients` row per subscribed
 * member it reached, and every report is computed from those rows. Nobody opens
 * or clicks a campaign sent to the mock, so only the seeded one has activity.
 */

/** What one member did with one sent campaign. */
export interface Recipient {
  campaign_id: string;
  email_id: string;
  email_address: string;
  merge_fields: Rec;
  vip: boolean;
  /** Times of each open. */
  opens: string[];
  clicks: { url: string; timestamp: string }[];
  bounce?: 'hard' | 'soft';
  unsubscribed?: string;
}

const TYPES = ['regular', 'plaintext', 'absplit', 'rss', 'variate'];
const rate = (n: number, d: number) => (d ? Math.round((n / d) * 10000) / 10000 : 0);
const sum = (ns: number[]) => ns.reduce((a, b) => a + b, 0);
const latest = (times: string[]) => [...times].sort().at(-1);

const recipientsOf = (store: DataStore, id: string): Recipient[] => store.list('recipients', (r) => r.campaign_id === id);

function summary(rows: Recipient[]): Rec {
  const delivered = rows.filter((r) => !r.bounce).length;
  const openers = rows.filter((r) => r.opens.length).length;
  const clickers = rows.filter((r) => r.clicks.length).length;
  return {
    opens: sum(rows.map((r) => r.opens.length)),
    unique_opens: openers,
    open_rate: rate(openers, delivered),
    clicks: sum(rows.map((r) => r.clicks.length)),
    subscriber_clicks: clickers,
    click_rate: rate(clickers, delivered),
  };
}

/** Audience and segment a campaign goes to, with the members it would reach now. */
function audience(store: DataStore, campaign: Rec): { list?: Rec; members: Rec[] } {
  const list = store.get('lists', String(campaign.recipients?.list_id ?? ''));
  if (!list) return { members: [] };
  const segmentId = campaign.recipients?.segment_opts?.saved_segment_id;
  if (segmentId === undefined) return { list, members: segmentMembers(store, list.id) };
  const segment = store.get('segments', `${list.id}/${segmentId}`);
  return { list, members: segment ? segmentMembers(store, list.id, segment) : [] };
}

function campaignView(store: DataStore, campaign: Rec): Rec {
  const { list, members } = audience(store, campaign);
  const rows = recipientsOf(store, campaign.id);
  const { segment_opts, list_id } = campaign.recipients ?? {};
  return {
    ...campaign,
    emails_sent: rows.length,
    recipients: {
      list_id: list_id ?? '',
      list_is_active: !!list,
      list_name: list?.name ?? '',
      segment_text: '',
      recipient_count: campaign.status === 'sent' ? rows.length : members.length,
      ...(segment_opts ? { segment_opts } : {}),
    },
    ...(campaign.status === 'sent' ? { report_summary: summary(rows) } : {}),
  };
}

function report(store: DataStore, campaign: Rec): Rec {
  const rows = recipientsOf(store, campaign.id);
  const s = summary(rows);
  const list = store.get('lists', campaign.recipients.list_id);
  const opened = latest(rows.flatMap((r) => r.opens));
  const clicked = latest(rows.flatMap((r) => r.clicks.map((c) => c.timestamp)));
  return {
    id: campaign.id,
    campaign_title: campaign.settings.title ?? '',
    type: campaign.type,
    list_id: campaign.recipients.list_id,
    list_is_active: !!list,
    list_name: list?.name ?? '',
    subject_line: campaign.settings.subject_line ?? '',
    preview_text: campaign.settings.preview_text ?? '',
    emails_sent: rows.length,
    abuse_reports: 0,
    unsubscribed: rows.filter((r) => r.unsubscribed).length,
    send_time: campaign.send_time,
    bounces: {
      hard_bounces: rows.filter((r) => r.bounce === 'hard').length,
      soft_bounces: rows.filter((r) => r.bounce === 'soft').length,
      syntax_errors: 0,
    },
    forwards: { forwards_count: 0, forwards_opens: 0 },
    opens: { opens_total: s.opens, unique_opens: s.unique_opens, open_rate: s.open_rate, ...(opened ? { last_open: opened } : {}) },
    clicks: {
      clicks_total: s.clicks,
      unique_clicks: sum(rows.map((r) => new Set(r.clicks.map((c) => c.url)).size)),
      unique_subscriber_clicks: s.subscriber_clicks,
      click_rate: s.click_rate,
      ...(clicked ? { last_click: clicked } : {}),
    },
    delivery_status: { enabled: false },
  };
}

/** Fields every per-recipient report row carries. */
const who = (r: Recipient, campaign: Rec): Rec => ({
  campaign_id: campaign.id,
  list_id: campaign.recipients.list_id,
  list_is_active: true,
  email_id: r.email_id,
  email_address: r.email_address,
});

const linkId = (url: string) => subscriberHash(url).slice(0, 10);

const toText = (html: string) =>
  html
    .replace(/<(br|\/p|\/h[1-6]|\/li)\s*\/?>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .trim();

export function registerCampaigns(app: FastifyInstance, store: DataStore): void {
  const base = '/3.0/campaigns';
  const view = (c: Rec) => campaignView(store, c);
  const get = (req: FastifyRequest): Rec | undefined => store.get('campaigns', params(req).id);

  const recipientErrors = (body: Rec) =>
    body.recipients && !store.get('lists', String(body.recipients.list_id)) ? [{ field: 'recipients.list_id', message: 'The list does not exist.' }] : [];

  crud(app, store, {
    base,
    idParam: 'id',
    collection: 'campaigns',
    listKey: 'campaigns',
    ops: ['list', 'get', 'create', 'delete'],
    check: (body) => [...(TYPES.includes(body.type) ? [] : [{ field: 'type', message: `Value must be one of: ${TYPES.join(', ')}.` }]), ...recipientErrors(body)],
    build: (body) => ({
      id: hexId(),
      web_id: nextId(store, 'campaigns', 'web_id', 900001),
      create_time: nowIso(),
      archive_url: '',
      long_archive_url: '',
      status: 'save',
      content_type: 'template',
      ...body,
      recipients: body.recipients ?? {},
      settings: { title: '', use_conversation: false, to_name: '', folder_id: '', authenticate: true, auto_footer: false, inline_css: false, ...body.settings },
      tracking: { opens: true, html_clicks: true, text_clicks: false, ...body.tracking },
    }),
    filter: (req, c) => {
      const q = query(req);
      return (
        (!q.status || c.status === q.status) &&
        (!q.type || c.type === q.type) &&
        (!q.list_id || c.recipients.list_id === q.list_id) &&
        (!q.folder_id || c.settings.folder_id === q.folder_id) &&
        (!q.since_send_time || (c.send_time ?? '') >= new Date(q.since_send_time).toISOString()) &&
        (!q.before_send_time || (c.send_time !== undefined && c.send_time <= new Date(q.before_send_time).toISOString()))
      );
    },
    view,
  });

  app.patch(`${base}/:id`, async (req, reply) => {
    const campaign = get(req);
    if (!campaign) return notFound(reply);
    if (campaign.status !== 'save') return problem(reply, 400, 'Bad Request', 'Cannot update a campaign that is scheduled, sending or sent.');
    const body = bodyOf(req);
    // Mailchimp wants the sender again on every update, even an unrelated one.
    const sender = body.settings ? missing(body.settings, ['from_name', 'reply_to']).map((e) => ({ ...e, field: `settings.${e.field}` })) : [];
    const errors = [...missing(body, ['settings']), ...sender, ...recipientErrors(body)];
    if (errors.length) return invalid(reply, errors);
    return view(
      store.update('campaigns', campaign.id, {
        settings: { ...campaign.settings, ...body.settings },
        ...(body.recipients ? { recipients: body.recipients } : {}),
        ...(body.tracking ? { tracking: { ...campaign.tracking, ...body.tracking } } : {}),
      })
    );
  });

  // --- Content ---
  app.get(`${base}/:id/content`, async (req, reply) =>
    get(req) ? store.get('campaignContent', params(req).id) ?? { plain_text: '', html: '' } : notFound(reply)
  );

  // Set the content from `html`, `plain_text` or a template of the account.
  app.put(`${base}/:id/content`, async (req, reply) => {
    const campaign = get(req);
    if (!campaign) return notFound(reply);
    if (campaign.status === 'sent') return problem(reply, 400, 'Bad Request', 'Cannot change the content of a sent campaign.');
    const body = bodyOf(req);
    let html: string = body.html ?? '';
    if (body.template) {
      const template = store.get('templates', String(body.template.id));
      if (!template) return invalid(reply, [{ field: 'template.id', message: 'The template does not exist.' }]);
      html = template.html;
    }
    return store.replace('campaignContent', campaign.id, { plain_text: body.plain_text ?? toText(html), html, archive_html: html });
  });

  // --- Checklist and sending ---
  const checklist = (campaign: Rec): Rec => {
    const { list, members } = audience(store, campaign);
    const content = store.get('campaignContent', campaign.id);
    const { subject_line, from_name, reply_to } = campaign.settings;
    const item = (id: number, ok: boolean, heading: string, good: string, bad: string) => ({ type: ok ? 'success' : 'error', id, heading, details: ok ? good : bad });
    const items = [
      item(501, !!list && members.length > 0, 'List', `${members.length} recipients.`, 'Choose an audience with at least one subscribed contact.'),
      item(502, !!subject_line, 'Subject', String(subject_line ?? ''), 'Your campaign needs a subject line.'),
      item(503, !!from_name && isEmail(reply_to), 'From', `${from_name} <${reply_to}>`, 'Your campaign needs a from name and a reply-to address.'),
      item(504, !!(content?.html || content?.plain_text), 'Content', 'Your campaign has content.', 'Your campaign has no content yet.'),
    ];
    return { is_ready: items.every((i) => i.type === 'success'), items };
  };
  const notReady = (reply: FastifyReply) => problem(reply, 400, 'Bad Request', 'Your Campaign is not ready to send. Please review the send checklist.');

  app.get(`${base}/:id/send-checklist`, async (req, reply) => {
    const campaign = get(req);
    return campaign ? checklist(campaign) : notFound(reply);
  });

  app.post(`${base}/:id/actions/send`, async (req, reply) => {
    const campaign = get(req);
    if (!campaign) return notFound(reply);
    if (campaign.status === 'sent') return problem(reply, 400, 'Bad Request', 'This campaign has already been sent.');
    if (!checklist(campaign).is_ready) return notReady(reply);
    for (const m of audience(store, campaign).members) {
      const row: Recipient = { campaign_id: campaign.id, email_id: m.id, email_address: m.email_address, merge_fields: m.merge_fields, vip: m.vip, opens: [], clicks: [] };
      store.replace('recipients', `${campaign.id}/${m.id}`, row);
    }
    store.update('campaigns', campaign.id, { status: 'sent', send_time: nowIso() });
    return noContent(reply);
  });

  app.post(`${base}/:id/actions/schedule`, async (req, reply) => {
    const campaign = get(req);
    if (!campaign) return notFound(reply);
    const when = new Date(bodyOf(req).schedule_time ?? NaN);
    if (Number.isNaN(when.getTime()) || when.getUTCMinutes() % 15 !== 0 || when.getUTCSeconds() !== 0) {
      return invalid(reply, [{ field: 'schedule_time', message: 'Campaigns may only be scheduled to send on the quarter-hour (:00, :15, :30, :45).' }]);
    }
    if (campaign.status !== 'save') return problem(reply, 400, 'Bad Request', 'Only a draft campaign can be scheduled.');
    if (!checklist(campaign).is_ready) return notReady(reply);
    store.update('campaigns', campaign.id, { status: 'schedule', send_time: when.toISOString() });
    return noContent(reply);
  });

  app.post(`${base}/:id/actions/unschedule`, async (req, reply) => {
    const campaign = get(req);
    if (!campaign) return notFound(reply);
    if (campaign.status !== 'schedule') return problem(reply, 400, 'Bad Request', 'This campaign is not scheduled.');
    const { send_time: _t, ...draft } = campaign;
    store.replace('campaigns', campaign.id, { ...draft, status: 'save' });
    return noContent(reply);
  });

  app.post(`${base}/:id/actions/test`, async (req, reply) => {
    if (!get(req)) return notFound(reply);
    const { test_emails, send_type } = bodyOf(req);
    const errors = [
      ...(Array.isArray(test_emails) && test_emails.length && test_emails.every(isEmail) ? [] : [{ field: 'test_emails', message: 'Please provide valid email addresses.' }]),
      ...(['html', 'plaintext'].includes(send_type) ? [] : [{ field: 'send_type', message: 'Value must be one of: html, plaintext.' }]),
    ];
    return errors.length ? invalid(reply, errors) : noContent(reply);
  });

  app.post(`${base}/:id/actions/replicate`, async (req, reply) => {
    const campaign = get(req);
    if (!campaign) return notFound(reply);
    const { send_time: _t, ...rest } = campaign;
    const copy = {
      ...rest,
      id: hexId(),
      web_id: nextId(store, 'campaigns', 'web_id'),
      status: 'save',
      create_time: nowIso(),
      settings: { ...campaign.settings, title: `${campaign.settings.title} (copy 01)` },
    };
    store.create('campaigns', copy.id, copy);
    const content = store.get('campaignContent', campaign.id);
    if (content) store.create('campaignContent', copy.id, content);
    return view(copy);
  });

  // --- Search ---
  app.get('/3.0/search-campaigns', async (req, reply) => {
    const q = (query(req).query ?? '').trim().toLowerCase();
    if (!q) return invalid(reply, [{ field: 'query', message: 'This value should not be blank.' }]);
    const hits = store.list('campaigns', (c) => `${c.settings.title} ${c.settings.subject_line ?? ''}`.toLowerCase().includes(q));
    return { results: hits.map((c) => ({ campaign: view(c), snippet: c.settings.subject_line ?? '' })), total_items: hits.length };
  });

  // --- Folders ---
  crud(app, store, {
    base: '/3.0/campaign-folders',
    idParam: 'folderId',
    collection: 'campaignFolders',
    listKey: 'folders',
    ops: ['list', 'create'],
    required: ['name'],
    build: (body) => ({ id: hexId(), name: body.name }),
    view: (f) => ({ ...f, count: store.list('campaigns', (c) => c.settings.folder_id === f.id).length }),
  });

  // --- Reports: only sent campaigns have one ---
  const sent = (req: FastifyRequest) => {
    const c = get(req);
    return c?.status === 'sent' ? c : undefined;
  };
  app.get('/3.0/reports', async (req) => {
    const q = query(req);
    const all = store.list(
      'campaigns',
      (c) => c.status === 'sent' && (!q.type || c.type === q.type) && (!q.since_send_time || c.send_time >= new Date(q.since_send_time).toISOString())
    );
    return { reports: page(req, all).map((c) => report(store, c)), total_items: all.length };
  });
  app.get('/3.0/reports/:id', async (req, reply) => {
    const c = sent(req);
    return c ? report(store, c) : notFound(reply);
  });

  /** A report listing one row per recipient, for those `pick` returns a row for. */
  const rowsReport = (path: string, key: string, pick: (r: Recipient, c: Rec) => Rec | undefined, extra: (rows: Recipient[]) => Rec = () => ({})) =>
    app.get(`/3.0/reports/:id/${path}`, async (req, reply) => {
      const c = sent(req);
      if (!c) return notFound(reply);
      const rows = recipientsOf(store, c.id);
      const all = rows.map((r) => pick(r, c)).filter((r): r is Rec => !!r);
      return { [key]: page(req, all), campaign_id: c.id, ...extra(rows), total_items: all.length };
    });

  const activity = (r: Recipient, c: Rec): Rec => ({
    ...who(r, c),
    activity: [
      ...r.opens.map((timestamp) => ({ action: 'open', timestamp })),
      ...r.clicks.map(({ url, timestamp }) => ({ action: 'click', timestamp, url })),
      ...(r.bounce ? [{ action: 'bounce', type: r.bounce, timestamp: c.send_time }] : []),
    ].sort((a, b) => a.timestamp.localeCompare(b.timestamp)),
  });

  rowsReport('sent-to', 'sent_to', (r, c) => ({
    ...who(r, c),
    merge_fields: r.merge_fields,
    vip: r.vip,
    status: r.bounce ?? 'sent',
    open_count: r.opens.length,
    ...(r.opens.length ? { last_open: latest(r.opens) } : {}),
  }));
  rowsReport(
    'open-details',
    'members',
    (r, c) =>
      r.opens.length
        ? { ...who(r, c), merge_fields: r.merge_fields, vip: r.vip, opens_count: r.opens.length, opens: r.opens.map((timestamp) => ({ timestamp, is_proxy_open: false })) }
        : undefined,
    (rows) => ({ total_opens: sum(rows.map((r) => r.opens.length)) })
  );
  rowsReport('email-activity', 'emails', activity);
  rowsReport('unsubscribed', 'unsubscribes', (r, c) =>
    r.unsubscribed ? { ...who(r, c), merge_fields: r.merge_fields, vip: r.vip, timestamp: r.unsubscribed, reason: 'None given' } : undefined
  );

  app.get('/3.0/reports/:id/email-activity/:hash', async (req, reply) => {
    const c = sent(req);
    const r = c && (store.get('recipients', `${c.id}/${params(req).hash}`) as Recipient | undefined);
    return c && r ? activity(r, c) : notFound(reply);
  });

  app.get('/3.0/reports/:id/click-details', async (req, reply) => {
    const c = sent(req);
    if (!c) return notFound(reply);
    const rows = recipientsOf(store, c.id);
    const clicks = rows.flatMap((r) => r.clicks.map((k) => ({ ...k, who: r.email_id })));
    const people = new Set(clicks.map((k) => k.who)).size;
    const links = [...new Set(clicks.map((k) => k.url))].map((url) => {
      const on = clicks.filter((k) => k.url === url);
      const unique = new Set(on.map((k) => k.who)).size;
      return {
        id: linkId(url),
        url,
        total_clicks: on.length,
        click_percentage: rate(on.length, clicks.length),
        unique_clicks: unique,
        unique_click_percentage: rate(unique, people),
        last_click: latest(on.map((k) => k.timestamp)),
        campaign_id: c.id,
      };
    });
    return { urls_clicked: page(req, links), campaign_id: c.id, total_items: links.length };
  });

  app.get('/3.0/reports/:id/click-details/:linkId/members', async (req, reply) => {
    const c = sent(req);
    const link = params(req).linkId;
    const all = c ? recipientsOf(store, c.id).filter((r) => r.clicks.some((k) => linkId(k.url) === link)) : [];
    if (!c || !all.length) return notFound(reply);
    return {
      members: page(req, all).map((r) => ({
        ...who(r, c),
        merge_fields: r.merge_fields,
        vip: r.vip,
        clicks: r.clicks.filter((k) => linkId(k.url) === link).length,
        url_id: link,
      })),
      campaign_id: c.id,
      total_items: all.length,
    };
  });
}
