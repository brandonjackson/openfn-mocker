import { createHash } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { buildServer } from '../src/app.js';
import { createSystemServer } from '../src/server.js';
import mailchimp from '../src/systems/mailchimp/plugin.js';

const md5 = (s: string) => createHash('md5').update(s).digest('hex');
const L = '/3.0/lists/list_seed01';
const ADA = `${L}/members/${md5('ada@example.com')}`;
const STORE = '/3.0/ecommerce/stores/store_001';

describe('mailchimp', () => {
  let app: FastifyInstance;
  beforeEach(async () => {
    ({ app } = await createSystemServer(mailchimp, { port: 0 }, { logLevel: 'silent' }));
  });
  afterEach(() => app.close());

  const call = async (method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE', url: string, payload?: any) => {
    const res = await app.inject({ method, url, ...(payload === undefined ? {} : { payload }) });
    return { status: res.statusCode, body: res.body ? res.json() : undefined };
  };

  it('serves every guide example, in order', async () => {
    for (const e of mailchimp.guide!.examples) {
      const res = await call(e.method, e.path, e.body ? JSON.parse(e.body) : undefined);
      expect(res.status, `${e.id}: ${JSON.stringify(res.body)}`).toBeLessThan(300);
    }
  });

  it('answers unknown records with a problem document', async () => {
    for (const path of ['/3.0/lists/nope', '/3.0/lists/nope/members', `${L}/members/nope`, '/3.0/campaigns/nope', '/3.0/reports/camp_draft', `${STORE}/orders/nope`]) {
      const res = await call('GET', path);
      expect(res.status, path).toBe(404);
      expect(res.body).toMatchObject({ status: 404, title: 'Resource Not Found' });
    }
  });

  it('pages lists and selects fields', async () => {
    const page = (await call('GET', `${L}/members?count=2&offset=1&fields=members.email_address,total_items`)).body;
    expect(page).toEqual({ members: [{ email_address: 'amina@example.org' }, { email_address: 'joseph@example.org' }], total_items: 6 });
    const without = (await call('GET', '/3.0/lists?exclude_fields=lists.stats,constraints')).body;
    expect(without.lists[0]).not.toHaveProperty('stats');
    expect(without.lists[0].contact.city).toBe('Nairobi');
    expect(without).not.toHaveProperty('constraints');
  });

  describe('members', () => {
    it('are keyed by the MD5 of the lowercased email, and found by email too', async () => {
      const added = await call('POST', `${L}/members`, { email_address: 'Grace@Example.com', status: 'subscribed', tags: ['Volunteers'] });
      expect(added.status).toBe(200);
      expect(added.body).toMatchObject({ id: md5('grace@example.com'), list_id: 'list_seed01', tags: [{ id: 49381, name: 'Volunteers' }] });
      expect((await call('GET', `${L}/members/grace%40example.com`)).body.id).toBe(added.body.id);
    });

    it('rejects duplicates, bad emails and bad statuses', async () => {
      expect((await call('POST', `${L}/members`, { email_address: 'ada@example.com', status: 'subscribed' })).body.title).toBe('Member Exists');
      const bad = await call('POST', `${L}/members`, { email_address: 'nope', status: 'maybe' });
      expect(bad.status).toBe(400);
      expect(bad.body.errors.map((e: any) => e.field)).toEqual(['email_address', 'status']);
    });

    it('belong to one audience', async () => {
      expect((await call('GET', '/3.0/lists/list_seed02/members')).body.total_items).toBe(0);
      expect((await call('GET', `/3.0/lists/list_seed02/members/${md5('ada@example.com')}`)).status).toBe(404);
    });

    it('PATCH keeps merge fields that were not sent', async () => {
      const { body } = await call('PATCH', ADA, { merge_fields: { COUNTRY: 'UG' } });
      expect(body.merge_fields).toEqual({ FNAME: 'Ada', LNAME: 'Lovelace', COUNTRY: 'UG' });
    });

    it('PUT adds with status_if_new, then updates', async () => {
      const url = `${L}/members/${md5('new@example.org')}`;
      expect((await call('PUT', url, { email_address: 'new@example.org' })).status).toBe(400);
      expect((await call('PUT', url, { email_address: 'new@example.org', status_if_new: 'pending' })).body.status).toBe('pending');
      const again = await call('PUT', url, { email_address: 'new@example.org', status_if_new: 'subscribed', vip: true });
      expect(again.body).toMatchObject({ status: 'pending', vip: true });
    });

    it('archives reversibly and deletes permanently', async () => {
      expect((await call('DELETE', ADA)).status).toBe(204);
      expect((await call('GET', ADA)).body.status).toBe('archived');
      expect((await call('DELETE', ADA)).status).toBe(405);
      expect((await call('GET', `${L}/members`)).body.total_items).toBe(5);
      expect((await call('POST', `${L}/members`, { email_address: 'ada@example.com', status: 'subscribed' })).body.status).toBe('subscribed');

      expect((await call('POST', `${ADA}/actions/delete-permanent`)).status).toBe(204);
      expect((await call('GET', ADA)).status).toBe(404);
      const back = await call('POST', `${L}/members`, { email_address: 'ada@example.com', status: 'subscribed' });
      expect(back.body.title).toBe('Forgotten Email Not Subscribed');
    });

    it('bulk add/update reports new, updated and failed members', async () => {
      const members = [{ email_address: 'ada@example.com', status: 'unsubscribed' }, { email_address: 'new@example.org', status: 'subscribed' }, { email_address: 'nope' }];
      const first = (await call('POST', L, { members, update_existing: true })).body;
      expect(first).toMatchObject({ total_created: 1, total_updated: 1, error_count: 1 });
      expect((await call('GET', ADA)).body.status).toBe('unsubscribed');
      const second = (await call('POST', L, { members: members.slice(0, 2) })).body;
      expect(second.errors.map((e: any) => e.error_code)).toEqual(['ERROR_CONTACT_EXISTS', 'ERROR_CONTACT_EXISTS']);
    });

    it('are found by search, exactly or in part', async () => {
      const exact = (await call('GET', '/3.0/search-members?query=ADA@example.com')).body;
      expect(exact.exact_matches.total_items).toBe(1);
      const partial = (await call('GET', '/3.0/search-members?query=odhiambo')).body;
      expect(partial.exact_matches.total_items).toBe(0);
      expect(partial.full_search.members[0].email_address).toBe('amina@example.org');
      expect((await call('GET', '/3.0/search-members')).status).toBe(400);
    });
  });

  describe('tags and segments', () => {
    it('tagging a member puts them in the static segment of that name', async () => {
      expect((await call('POST', `${ADA}/tags`, { tags: [{ name: 'VIP', status: 'active' }, { name: 'Volunteers', status: 'inactive' }] })).status).toBe(204);
      expect((await call('GET', `${ADA}/tags`)).body.tags.map((t: any) => t.name)).toEqual(['VIP']);
      const vip = (await call('GET', `${L}/tag-search?name=vi`)).body.tags[0];
      expect((await call('GET', `${L}/segments/${vip.id}`)).body).toMatchObject({ type: 'static', member_count: 1 });
      expect((await call('GET', `${L}/segments/49381`)).body.member_count).toBe(1);
    });

    it('batch add and remove report who changed', async () => {
      const { body } = await call('POST', `${L}/segments/49382`, { members_to_add: ['ada@example.com', 'nobody@example.org'], members_to_remove: ['amina@example.org'] });
      expect(body).toMatchObject({ total_added: 1, total_removed: 1, error_count: 1 });
      expect((await call('GET', `${L}/segments/49382/members`)).body.members.map((m: any) => m.email_address)).toEqual(['ada@example.com']);
    });

    it('saved segments follow their conditions and refuse manual members', async () => {
      const before = (await call('GET', `${L}/segments/49390`)).body.member_count;
      await call('PATCH', ADA, { merge_fields: { COUNTRY: 'UG' } });
      expect((await call('GET', `${L}/segments/49390`)).body.member_count).toBe(before - 1);
      expect((await call('POST', `${L}/segments/49390`, { members_to_add: ['ada@example.com'] })).status).toBe(400);
    });

    it('never exposes the internal member list', async () => {
      expect(JSON.stringify((await call('GET', `${L}/segments`)).body)).not.toContain('hashes');
    });
  });

  it('records events and notes on a member', async () => {
    expect((await call('POST', `${ADA}/events`, { name: 'x' })).status).toBe(400);
    expect((await call('POST', `${ADA}/events`, { name: 'visited_clinic', properties: { clinic: 'Kisumu' } })).status).toBe(204);
    expect((await call('GET', `${ADA}/events`)).body.events.at(-1)).toMatchObject({ name: 'visited_clinic', properties: { clinic: 'Kisumu' } });
    const note = (await call('POST', `${ADA}/notes`, { note: 'Called back.' })).body;
    expect((await call('GET', ADA)).body.last_note).toMatchObject({ note_id: note.id, note: 'Called back.' });
    expect((await call('DELETE', `${ADA}/notes/${note.id}`)).status).toBe(204);
  });

  describe('campaigns', () => {
    const settings = { title: 'T', subject_line: 'S', from_name: 'Clinic', reply_to: 'updates@example.org' };

    it('go from draft to sent, and then have a report', async () => {
      const { id } = (await call('POST', '/3.0/campaigns', { type: 'regular', recipients: { list_id: 'list_seed01', segment_opts: { saved_segment_id: 49381 } }, settings })).body;
      const send = () => call('POST', `/3.0/campaigns/${id}/actions/send`);
      expect((await send()).status).toBe(400);
      expect((await call('GET', `/3.0/campaigns/${id}/send-checklist`)).body.is_ready).toBe(false);
      await call('PUT', `/3.0/campaigns/${id}/content`, { template: { id: 10001 } });
      expect((await call('GET', `/3.0/reports/${id}`)).status).toBe(404);
      expect((await send()).status).toBe(204);
      expect((await send()).status).toBe(400);
      expect((await call('GET', `/3.0/campaigns/${id}`)).body).toMatchObject({ status: 'sent', emails_sent: 2 });
      expect((await call('GET', `/3.0/reports/${id}/sent-to`)).body.sent_to.map((r: any) => r.email_address)).toEqual(['ada@example.com', 'amina@example.org']);
    });

    it('need a known audience and type', async () => {
      const { status, body } = await call('POST', '/3.0/campaigns', { type: 'letter', recipients: { list_id: 'nope' }, settings });
      expect(status).toBe(400);
      expect(body.errors.map((e: any) => e.field)).toEqual(['type', 'recipients.list_id']);
    });

    it('are scheduled on the quarter hour only', async () => {
      const at = (schedule_time: string) => call('POST', '/3.0/campaigns/camp_draft/actions/schedule', { schedule_time });
      expect((await at('2027-05-01T06:10:00Z')).status).toBe(400);
      expect((await at('2027-05-01T06:45:00Z')).status).toBe(204);
      expect((await call('GET', '/3.0/campaigns/camp_draft')).body).toMatchObject({ status: 'schedule', send_time: '2027-05-01T06:45:00.000Z' });
      expect((await call('PATCH', '/3.0/campaigns/camp_draft', { settings })).status).toBe(400);
      expect((await call('POST', '/3.0/campaigns/camp_draft/actions/unschedule')).status).toBe(204);
      expect((await call('PATCH', '/3.0/campaigns/camp_draft', { settings })).body.settings.subject_line).toBe('S');
    });

    it('reports add up from recipient activity', async () => {
      const report = (await call('GET', '/3.0/reports/camp_sent1')).body;
      expect(report).toMatchObject({
        emails_sent: 4,
        unsubscribed: 1,
        bounces: { soft_bounces: 1 },
        opens: { opens_total: 3, unique_opens: 2, open_rate: 0.6667 },
        clicks: { clicks_total: 3, unique_clicks: 3, unique_subscriber_clicks: 2 },
      });
      const links = (await call('GET', '/3.0/reports/camp_sent1/click-details')).body.urls_clicked;
      expect(links[0]).toMatchObject({ url: 'https://example.org/vaccination-days', total_clicks: 2, unique_click_percentage: 1 });
      expect((await call('GET', `/3.0/reports/camp_sent1/click-details/${links[0].id}/members`)).body.total_items).toBe(2);
      expect((await call('GET', '/3.0/search-campaigns?query=VACCINATION')).body.results[0].campaign.id).toBe('camp_sent1');
    });
  });

  describe('e-commerce', () => {
    const order = { id: 'o9', customer: { id: 'c9', email_address: 'c9@example.org', opt_in_status: false }, currency_code: 'KES', order_total: 650, lines: [{ id: '1', product_id: 'net_001', product_variant_id: 'net_001_std', quantity: 1, price: 650 }] };

    it('an order adds its customer and counts towards their totals', async () => {
      const created = (await call('POST', `${STORE}/orders`, order)).body;
      expect(created).toMatchObject({ store_id: 'store_001', customer: { id: 'c9', orders_count: 1, total_spent: 650 } });
      expect(created.lines[0].product_title).toBe('Insecticide-treated net');
      expect((await call('POST', `${STORE}/orders`, order)).status).toBe(400);
      expect((await call('GET', `${STORE}/customers?email_address=c9@example.org`)).body.total_items).toBe(1);
    });

    it('an order needs products the store has', async () => {
      const { status, body } = await call('POST', `${STORE}/orders`, { ...order, lines: [{ ...order.lines[0], product_id: 'nope' }] });
      expect(status).toBe(400);
      expect(body.errors[0].field).toBe('lines.item:0.product_id');
    });
  });

  it('runs batch operations and reports the failures', async () => {
    const op = (email_address: string) => ({ method: 'POST', path: '/lists/list_seed01/members', body: JSON.stringify({ email_address, status: 'subscribed' }) });
    const batch = (await call('POST', '/3.0/batches', { operations: [op('b1@example.org'), op('ada@example.com')] })).body;
    expect(batch).toMatchObject({ status: 'pending', total_operations: 2, finished_operations: 0 });
    expect((await call('GET', `/3.0/batches/${batch.id}`)).body).toMatchObject({ status: 'finished', finished_operations: 2, errored_operations: 1 });
    expect((await call('GET', `${L}/members/b1@example.org`)).status).toBe(200);
  });

  it('starts an automation only for subscribed members', async () => {
    const queue = '/3.0/automations/auto_welc1/emails/aemail_001/queue';
    expect((await call('POST', queue, { email_address: 'joseph@example.org' })).status).toBe(400);
    expect((await call('POST', queue, { email_address: 'amina@example.org' })).body.id).toBe(md5('amina@example.org'));
    expect((await call('GET', queue)).body.total_items).toBe(1);
  });

  it('runs batch operations when mounted under /mailchimp', async () => {
    const { app: all } = await buildServer({ port: 0, systems: { mailchimp: { enabled: true } } } as any);
    const headers = { authorization: `Basic ${Buffer.from('any:key').toString('base64')}` };
    const operations = [{ method: 'DELETE', path: `lists/list_seed01/members/${md5('ada@example.com')}` }];
    const { id } = (await all.inject({ method: 'POST', url: '/mailchimp/3.0/batches', headers, payload: { operations } })).json();
    const done = (await all.inject({ method: 'GET', url: `/mailchimp/3.0/batches/${id}`, headers })).json();
    expect(done).toMatchObject({ status: 'finished', errored_operations: 0 });
    await all.close();
  });
});
