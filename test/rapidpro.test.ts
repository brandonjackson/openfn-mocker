import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { createSystemServer } from '../src/server.js';
import rapidpro from '../src/systems/rapidpro/plugin.js';
import { ID } from '../src/systems/rapidpro/seed.js';
import { fieldValue, normalizeUrn } from '../src/systems/rapidpro/model.js';
import type { DataStore } from '../src/store.js';

/** Expected errors are the ones RapidPro's own endpoint tests assert (temba/api/v2/tests). */
describe('rapidpro', () => {
  let app: FastifyInstance;
  let store: DataStore;
  beforeEach(async () => ({ app, store } = await createSystemServer(rapidpro, { port: 0 }, { logLevel: 'silent' })));
  afterEach(() => app.close());

  const call = async (method: 'GET' | 'POST' | 'DELETE', path: string, payload?: unknown): Promise<{ status: number; body: any }> => {
    const res = await app.inject({ method, url: `/api/v2/${path}`, ...(payload === undefined ? {} : { payload: payload as object }) });
    return { status: res.statusCode, body: res.body ? res.json() : undefined };
  };
  const get = async (path: string): Promise<any[]> => (await call('GET', path)).body.results;
  const post = (path: string, payload: unknown) => call('POST', path, payload);

  describe('contacts', () => {
    it('creates one (201) with every custom field present', async () => {
      const { status, body } = await post('contacts.json', { name: 'Hawa', urns: ['tel:+23276 999-999'], fields: { district: 'Kenema', anc_visits: 3, expected_delivery_date: '14-03-2027' } });
      expect(status).toBe(201);
      expect(body).toMatchObject({ name: 'Hawa', urns: ['tel:+23276999999'], status: 'active', language: null, flow: null });
      expect(body.fields).toEqual({ district: 'Kenema', facility: null, expected_delivery_date: '2027-03-14T00:00:00.000000+00:00', child_dob: null, household_id: null, anc_visits: '3' });
    });

    it('refuses a taken URN in the shape upsertContact branches on, then updates by ?urn=', async () => {
      const taken = await post('contacts.json', { name: 'Jane D.', urns: ['tel:+23276000001'] });
      expect(taken).toEqual({ status: 400, body: { urns: { 0: ['URN is in use by another contact.'] } } });
      // the adaptor does not encode the +, so it arrives as a space
      const updated = await post('contacts.json?urn=tel:+23276000001', { name: 'Jane D.', fields: { facility: 'Bo Government Hospital' } });
      expect(updated.status).toBe(200);
      expect(updated.body).toMatchObject({ uuid: ID.jane, name: 'Jane D.', fields: { district: 'Bo', facility: 'Bo Government Hospital' } });
      expect((await get('contacts.json')).length).toBe(4);
    });

    it('creates from ?urn= when nobody has it, but refuses urns in the body too', async () => {
      expect(await post('contacts.json?urn=tel:%2B23276555555', { name: 'New' })).toMatchObject({ status: 201, body: { urns: ['tel:+23276555555'] } });
      expect((await post('contacts.json?urn=tel:%2B23276555555', { urns: ['tel:+23276555556'] })).body).toEqual({ urns: ['Field not allowed when using URN in URL'] });
      expect(await post('contacts.json?urn=tel:12', { name: 'New' })).toEqual({ status: 400, body: { non_field_errors: ['Invalid URN: tel:12. Ensure phone numbers contain country codes.'] } });
      expect((await post('contacts.json?urn=nonsense', { name: 'New' })).body).toEqual({ detail: 'Invalid URN: nonsense' });
    });

    it('names what is wrong with a body', async () => {
      expect((await post('contacts.json', { urns: ['1234'] })).body).toEqual({ urns: { 0: ['Invalid URN: 1234. Ensure phone numbers contain country codes.'] } });
      expect((await post('contacts.json', { fields: { shoe_size: '42' } })).body).toEqual({ fields: ['Invalid contact field key: shoe_size'] });
      expect((await post('contacts.json', { groups: ['nope'] })).body).toEqual({ groups: ['No such object: nope'] });
      expect((await post('contacts.json', { groups: ['Bo Contacts'] })).body).toEqual({ groups: ['Contact group must not be query based: Bo Contacts'] });
      expect((await post('contacts.json', { language: 'english' })).status).toBe(400);
      expect((await post('contacts.json', [])).body).toEqual({ non_field_errors: ['Request body should be a single JSON object'] });
    });

    it('filters by urn, group and time, and refuses an id that is not a uuid', async () => {
      expect((await get('contacts.json?urn=tel:%2B23276000001')).map((c) => c.uuid)).toEqual([ID.jane]);
      expect((await get('contacts.json?group=ANC%20Mothers')).map((c) => c.uuid).sort()).toEqual([ID.jane, ID.amina].sort());
      expect(await get('contacts.json?group=nope')).toEqual([]);
      const [first, second] = await get('contacts.json');
      expect(first.modified_on > second.modified_on).toBe(true);
      expect((await get(`contacts.json?after=${first.modified_on}`)).map((c) => c.uuid)).toEqual([first.uuid]);
      expect(await get('contacts.json?after=yesterday')).toEqual([]);
      expect((await get('contacts.json?reverse=true')).at(-1)!.uuid).toBe(first.uuid);
      expect(await call('GET', 'contacts.json?uuid=jane')).toEqual({ status: 400, body: { detail: "Param 'uuid': jane is not a valid UUID." } });
    });

    it('moves a contact in and out of a smart group as its fields change', async () => {
      const inBo = async () => (await get('contacts.json?group=Bo%20Contacts')).map((c) => c.uuid);
      expect(await inBo()).toEqual([ID.jane]);
      await post(`contacts.json?uuid=${ID.amina}`, { fields: { district: 'Bo' } });
      expect((await inBo()).sort()).toEqual([ID.jane, ID.amina].sort());
    });

    it('deletes one, leaving a tombstone and freeing the number', async () => {
      expect((await call('DELETE', 'contacts.json?urn=tel:%2B23276000002')).status).toBe(204);
      expect((await call('DELETE', 'contacts.json?urn=tel:%2B23276000002')).status).toBe(404);
      expect(await get('contacts.json?deleted=true')).toMatchObject([{ uuid: ID.amina, name: null, status: null, urns: [], fields: {} }]);
      expect((await post('contacts.json', { urns: ['tel:+23276000002'] })).status).toBe(201);
      expect(await call('DELETE', 'contacts.json')).toEqual({ status: 400, body: { detail: 'URL must contain one of the following parameters: urn, uuid' } });
    });

    it('acts on contacts in bulk, by uuid or URN', async () => {
      expect((await post('contact_actions.json', { contacts: ['tel:+23276000003', ID.isata], action: 'add', group: 'anc mothers' })).status).toBe(204);
      expect((await get('groups.json?name=ANC%20Mothers'))[0].count).toBe(4);
      await post('contact_actions.json', { contacts: [ID.jane], action: 'block' });
      expect((await get(`contacts.json?uuid=${ID.jane}`))[0]).toMatchObject({ status: 'blocked', blocked: true, groups: [] });
      expect((await post('contact_actions.json', { contacts: [ID.jane], action: 'add', group: 'ANC Mothers' })).body.non_field_errors[0]).toMatch(/^Non-active contacts/);
      expect((await post('contact_actions.json', { contacts: [ID.jane], action: 'add' })).body).toEqual({ non_field_errors: ['For action "add" you should also specify a group'] });
      expect((await post('contact_actions.json', { contacts: ['tel:+23270000000'], action: 'block' })).body).toEqual({ contacts: ['No such object: tel:+23270000000'] });
    });

    it('expands urns and renders fields by type', async () => {
      expect((await get(`contacts.json?uuid=${ID.jane}&expand_urns=true`))[0].urns).toEqual([{ channel: { uuid: ID.channel, name: 'SMS Shortcode' }, scheme: 'tel', path: '+23276000001', display: null }]);
      expect(fieldValue(store, 'district', 'makeni')).toBe('Sierra Leone > Northern > Bombali');
      expect(fieldValue(store, 'number', 'many')).toBeNull();
      expect(normalizeUrn('tel:076 000 001')).toBe('tel:+23276000001');
      expect(normalizeUrn('+23276000001')).toBeUndefined();
    });
  });

  describe('flows', () => {
    it('starts one: contacts enter it, and a new number becomes a contact', async () => {
      const { status, body } = await post('flow_starts.json', { flow: ID.flowVisits, groups: [ID.groupMothers], urns: ['tel:+23276000009'], params: { clinic: 'Bo' } });
      expect(status).toBe(201);
      expect(body).toMatchObject({ status: 'pending', progress: { total: -1, started: 0 }, flow: { name: 'ANC Visit Reminders' }, params: { clinic: 'Bo' }, extra: { clinic: 'Bo' } });
      expect((await get(`flow_starts.json?uuid=${body.uuid}`))[0]).toMatchObject({ status: 'completed', progress: { total: 3, started: 3 } });
      const runs = await get(`runs.json?flow=${ID.flowVisits}`);
      expect(runs).toHaveLength(3);
      expect(runs[0]).toMatchObject({ start: { uuid: body.uuid }, exit_type: null, contact: { urn: 'tel:+23276000009', urn_display: '076 000009' } });
      expect((await get('contacts.json?urn=tel:%2B23276000009'))[0].flow.uuid).toBe(ID.flowVisits);
      expect((await get(`flows.json?uuid=${ID.flowVisits}`))[0].runs.waiting).toBe(3);
    });

    it('honours restart_participants and exclude_active, and interrupts the flow someone is in', async () => {
      await post('flow_starts.json', { flow: ID.flowVisits, contacts: [ID.jane] });
      await post('flow_starts.json', { flow: ID.flowVisits, contacts: [ID.jane], restart_participants: false });
      await post('flow_starts.json', { flow: ID.flowCheckIn, contacts: [ID.jane], exclude_active: true });
      expect(await get(`runs.json?flow=${ID.flowCheckIn}`)).toEqual([]);
      await post('flow_starts.json', { flow: ID.flowCheckIn, contacts: [ID.jane] });
      expect((await get(`runs.json?flow=${ID.flowVisits}`)).map((r) => r.exit_type)).toEqual(['interrupted']);
    });

    it('refuses a start with no flow or nobody to start', async () => {
      expect((await post('flow_starts.json', { contacts: [ID.jane] })).body).toEqual({ flow: ['This field is required.'] });
      expect((await post('flow_starts.json', { flow: 'ANC Visit Reminders', contacts: [ID.jane] })).body).toEqual({ flow: ['No such object: ANC Visit Reminders'] });
      expect((await post('flow_starts.json', { flow: ID.flowVisits })).body).toEqual({ non_field_errors: ['Must specify at least one group, contact or URN'] });
      expect((await post('flow_starts.json', { flow: ID.flowVisits, contacts: [ID.jane], params: [1] })).body).toEqual({ params: ['Must be a valid JSON object'] });
    });

    it('lists runs, leaving paths out on request', async () => {
      const [run] = await get(`runs.json?flow=${ID.flowReminder}`);
      expect(run.values.confirmed).toMatchObject({ value: 'YES', category: 'Yes' });
      expect(run.path).toHaveLength(2);
      expect((await get('runs.json?paths=false'))[0].path).toBeNull();
      expect((await call('GET', `runs.json?flow=${ID.flowReminder}&contact=${ID.jane}`)).body.detail).toBe('You may only specify one of the contact, flow parameters');
    });

    it('exports definitions with as many dependencies as asked for', async () => {
      const of = async (q: string) => (await call('GET', `definitions.json?${q}`)).body;
      const names = (rows: any[]) => rows.map((r) => r.name);
      expect(await of(`campaign=${ID.campaign}`)).toMatchObject({ flows: [], groups: [], fields: [] });
      expect(names((await of(`campaign=${ID.campaign}&dependencies=flows`)).flows)).toEqual(['ANC Visit Reminders']);
      const all = await of(`flow=${ID.flowVisits}&dependencies=all`);
      expect([names(all.campaigns), names(all.groups), names(all.fields)]).toEqual([['ANC Reminders'], ['ANC Mothers'], ['Expected Delivery Date']]);
      expect((await of('dependencies=xx')).detail).toBe('dependencies must be one of none, flows, all');
    });
  });

  describe('messages', () => {
    it('broadcasts to each recipient once, in their own language', async () => {
      const { status, body } = await post('broadcasts.json', { groups: ['ANC Mothers'], contacts: [ID.jane], text: { eng: 'Hello', kri: 'Kushe' } });
      expect(status).toBe(201);
      expect(body).toMatchObject({ status: 'pending', text: { eng: 'Hello', kri: 'Kushe' }, base_language: 'eng', attachments: { eng: [], kri: [] } });
      const sent = await get(`messages.json?broadcast=${body.id}`);
      expect(sent.map((m) => [m.contact.name, m.text]).sort()).toEqual([['Amina Kamara', 'Kushe'], ['Jane Doe', 'Hello']]);
      expect((await get('messages.json?folder=outbox')).length).toBe(2);
    });

    it('takes plain text as the default language, and says what is missing', async () => {
      expect((await post('broadcasts.json', { urns: ['tel:+23276000001'], text: 'Hi' })).body.text).toEqual({ eng: 'Hi' });
      expect((await post('broadcasts.json', { urns: ['tel:+23276000001'] })).body).toEqual({ non_field_errors: ['Must provide either text or attachments.'] });
      expect((await post('broadcasts.json', { text: 'Hi' })).body).toEqual({ non_field_errors: ['Must provide either urns, contacts or groups.'] });
      expect((await post('broadcasts.json', { urns: ['tel:+23276000001'], text: { eng: 'Hi' }, base_language: 'fra' })).body).toEqual({ non_field_errors: ['No text translation provided in base language.'] });
    });

    it('uploads media and attaches it to a message', async () => {
      const upload = (name: string, type: string) => app.inject({
        method: 'POST', url: '/api/v2/media.json', headers: { 'content-type': 'multipart/form-data; boundary=x' },
        payload: `--x\r\nContent-Disposition: form-data; name="${name}"; filename="a map.png"\r\nContent-Type: ${type}\r\n\r\n12345\r\n--x--\r\n`,
      });
      const made = await upload('file', 'image/png');
      expect(made.statusCode).toBe(201);
      expect(made.json()).toMatchObject({ content_type: 'image/png', filename: 'a map.png', size: 5 });
      expect((await upload('file', 'text/plain')).json()).toEqual({ file: ['Unsupported file type.'] });
      expect((await upload('data', 'image/png')).json()).toEqual({ file: ['No file was submitted.'] });
      const { uuid, url } = made.json();
      const sent = await post('messages.json', { contact: 'tel:+23276000001', attachments: [uuid], quick_replies: [{ text: 'Yes' }] });
      expect(sent).toMatchObject({ status: 201, body: { status: 'queued', attachments: [{ content_type: 'image/png', url }], media: `image/png:${url}`, quick_replies: [{ type: 'text', text: 'Yes' }] } });
      // an attachment string works as well as the uuid
      expect((await post('messages.json', { contact: ID.jane, attachments: [`image/png:${url}`] })).status).toBe(201);
    });

    it('validates a message', async () => {
      expect((await post('messages.json', { contact: 'nope', text: 'Hi' })).body).toEqual({ contact: ['No such object: nope'] });
      expect((await post('messages.json', { contact: ID.jane })).body).toEqual({ non_field_errors: ['Must provide either text or attachments.'] });
      expect((await post('messages.json', { contact: ID.jane, text: 'Hi', quick_replies: [{ type: 'url', text: 'Map' }] })).body)
        .toEqual({ quick_replies: { 0: { non_field_errors: ["Quick replies of type 'url' require 'text' and 'extra' values."] } } });
      const { uuid } = (await post('contacts.json', { name: 'No phone' })).body;
      expect((await post('messages.json', { contact: uuid, text: 'Hi' })).body).toMatchObject({ status: 'failed', urn: null, channel: null });
    });

    it('labels, archives and deletes incoming messages, reporting the ones that are gone', async () => {
      const act = (messages: unknown[], action: string, label?: string) => post('message_actions.json', { messages, action, ...(label ? { label } : {}) });
      expect((await act([ID.messageYes, ID.messageHours], 'label', 'reported')).status).toBe(204);
      expect((await get('labels.json?name=Reported'))[0].count).toBe(2);
      expect((await get('messages.json?label=Reported')).length).toBe(2);
      await act([ID.messageHours], 'archive');
      expect((await get('messages.json?folder=archived')).map((m) => m.visibility)).toEqual(['archived']);
      expect((await act([ID.messageHours], 'delete')).status).toBe(204);
      expect(await act([ID.messageHours, ID.messageYes], 'restore')).toEqual({ status: 200, body: { failures: [ID.messageHours] } });
      expect((await act([ID.messageReminder], 'archive')).body).toEqual({ messages: [`Not an incoming message: ${ID.messageReminder}`] });
      expect((await act([ID.messageYes], 'archive', 'Reported')).body).toEqual({ non_field_errors: ['For action "archive" you should not specify a label'] });
    });
  });

  describe('configuration', () => {
    it('keeps names unique, whatever the case, and leaves system objects alone', async () => {
      for (const [r, taken] of [['groups', 'anc mothers'], ['labels', 'follow UP'], ['topics', 'general']]) {
        expect((await post(`${r}.json`, { name: taken })).body).toEqual({ name: ['This field must be unique.'] });
        expect((await post(`${r}.json`, {})).body).toEqual({ name: ['This field is required.'] });
        expect((await post(`${r}.json`, { name: '"Hi"' })).body).toEqual({ name: ['Cannot contain the character: "'] });
      }
      expect(await post(`topics.json?uuid=${ID.topicGeneral}`, { name: 'X' })).toEqual({ status: 403, body: { detail: 'Cannot modify system object.' } });
      expect(await call('DELETE', `groups.json?uuid=${ID.groupTickets}`)).toEqual({ status: 403, body: { detail: 'Cannot delete system object.' } });
      expect((await post('groups.json', { name: 'Blocked' })).body).toEqual({ name: ['Is a reserved name.'] });
    });

    it('renames a group everywhere, and keeps one a campaign uses', async () => {
      expect((await post(`groups.json?uuid=${ID.groupMothers}`, { name: 'Mothers' })).status).toBe(200);
      expect((await get(`contacts.json?uuid=${ID.amina}`))[0].groups).toContainEqual({ uuid: ID.groupMothers, name: 'Mothers' });
      expect((await get('campaigns.json'))[0].group.name).toBe('Mothers');
      expect((await call('DELETE', `groups.json?uuid=${ID.groupMothers}`)).body.detail).toBe('Group is being used by campaigns which must be deleted first.');
      expect((await call('DELETE', `groups.json?uuid=${ID.groupChws}`)).status).toBe(204);
      expect((await post(`groups.json?uuid=${ID.groupChws}`, { name: 'Back' })).status).toBe(404);
    });

    it('creates fields and globals with keys made from their names', async () => {
      expect(await post('fields.json', { label: 'Blood-Group', value_type: 'numeric' })).toMatchObject({ status: 201, body: { key: 'blood_group', type: 'number', value_type: 'numeric' } });
      expect((await post('fields.json?key=blood_group', { name: 'Blood Type' })).body).toEqual({ non_field_errors: ["Field 'type' is required."] });
      expect((await post('fields.json', { name: 'Weight', type: 'decimal' })).body).toEqual({ type: ['"decimal" is not a valid choice.'] });
      expect((await post('fields.json?key=expected_delivery_date', { name: 'EDD', type: 'text' })).body).toEqual({ type: ["Can't change type of date field being used by campaign events."] });
      expect(await post('globals.json', { name: 'Stock Email', value: 'a@example.org' })).toMatchObject({ status: 201, body: { key: 'stock_email' } });
      expect((await post('globals.json', { value: '1' })).body).toEqual({ non_field_errors: ['Name is required when creating new global.'] });
      expect(await post('globals.json?key=hotline', { value: '116' })).toMatchObject({ status: 200, body: { name: 'Hotline', value: '116' } });
    });

    it('writes campaign events in full, on update too', async () => {
      const event = { campaign: ID.campaign, relative_to: 'child_dob', offset: 6, unit: 'weeks', delivery_hour: 9 };
      expect((await post('campaign_events.json', event)).body).toEqual({ non_field_errors: ['Flow or a message text required.'] });
      const made = await post('campaign_events.json', { ...event, message: 'Time for the first vaccines.' });
      expect(made).toMatchObject({ status: 201, body: { message: { eng: 'Time for the first vaccines.' }, flow: null, relative_to: { key: 'child_dob' } } });
      const moved = await post(`campaign_events.json?uuid=${made.body.uuid}`, { ...event, flow: ID.flowVisits });
      expect(moved).toMatchObject({ status: 200, body: { message: null, flow: { uuid: ID.flowVisits } } });
      const { campaign: _omitted, ...rest } = event;
      expect((await post(`campaign_events.json?uuid=${made.body.uuid}`, { ...rest, message: 'x' })).body).toEqual({ campaign: ['This field is required.'] });
      expect((await call('DELETE', `campaign_events.json?uuid=${made.body.uuid}`)).status).toBe(204);
      expect((await get('campaign_events.json?campaign=ANC%20Reminders')).length).toBe(2);
    });

    it('subscribes a URL to a resthook once', async () => {
      const sub = { resthook: 'new-registration', target_url: 'https://example.org/hook' };
      const made = await post('resthook_subscribers.json', sub);
      expect(made.status).toBe(201);
      expect((await post('resthook_subscribers.json', sub)).body).toEqual({ non_field_errors: ['URL is already subscribed to this event.'] });
      expect((await post('resthook_subscribers.json', { resthook: 'spam', target_url: 'nope' })).body).toEqual({ resthook: ['No resthook with slug: spam'], target_url: ['Enter a valid URL.'] });
      expect((await call('DELETE', `resthook_subscribers.json?id=${made.body.id}`)).status).toBe(204);
      expect((await call('DELETE', 'resthook_subscribers.json?id=x')).body).toEqual({ detail: 'Value for id must be an integer' });
    });

    it('files articles under sections', async () => {
      expect((await post('articles.json', { title: 'Fever', body: 'Go to a clinic.' })).body).toEqual({ body: ['A section has a description rather than a body.'] });
      const made = await post('articles.json', { title: 'Opening hours', section: ID.sectionVisits, body: 'Always.' });
      expect(made).toMatchObject({ status: 201, body: { slug: 'opening-hours-2', status: 'draft', published_on: null, section: { title: 'Clinic visits' } } });
      expect((await post(`articles.json?uuid=${made.body.uuid}`, { status: 'published' })).body.published_on).toMatch(/Z$/);
      expect((await call('DELETE', `articles.json?uuid=${ID.sectionVisits}`)).body.detail).toBe("A section with articles in it can't be deleted.");
    });
  });

  it('acts on tickets, reporting the ones left alone', async () => {
    const act = (tickets: string[], rest: object) => post('ticket_actions.json', { tickets, ...rest });
    expect(await act([ID.ticketAmina, ID.ticketClosed], { action: 'close' })).toEqual({ status: 200, body: { failures: [ID.ticketClosed] } });
    expect((await act([ID.ticketAmina], { action: 'reopen' })).status).toBe(204);
    expect((await act([ID.ticketAmina], { action: 'assign' })).body).toEqual({ non_field_errors: ['For action "assign" you must specify the assignee'] });
    expect((await act([ID.ticketMohamed], { action: 'assign', assignee: null })).status).toBe(204);
    expect((await get(`tickets.json?uuid=${ID.ticketMohamed}`))[0].assignee).toBeNull();
    expect((await act([ID.ticketMohamed], { action: 'change_topic', topic: ID.topicGeneral })).status).toBe(204);
    expect((await get('topics.json')).map((t) => [t.name, t.counts.open])).toEqual([['Referrals', 0], ['General', 2]]);
  });

  it('pages 250 at a time, keeping the filters', async () => {
    for (let i = 0; i < 260; i++) await post('contacts.json', { name: `C${i}`, groups: ['Community Health Workers'] });
    const first = (await call('GET', 'contacts.json?group=Community%20Health%20Workers')).body;
    expect([first.results.length, first.previous]).toEqual([250, null]);
    const next = new URL(first.next);
    const second = (await app.inject({ method: 'GET', url: next.pathname + next.search })).json();
    expect([second.results.length, second.next]).toEqual([11, null]);
    expect(await call('GET', 'contacts.json?cursor=zzz')).toEqual({ status: 404, body: { detail: 'Invalid cursor' } });
  });

  it('filters users by role, email and several uuids', async () => {
    const roles = async (q: string) => (await get(`users.json?${q}`)).map((u) => u.role).sort();
    expect(await roles('role=editor&role=operator')).toEqual(['editor', 'operator']);
    expect(await roles(`uuid=${ID.userAdmin}&uuid=${ID.userEditor}`)).toEqual(['administrator', 'editor']);
    expect(await roles('email=MARIAMA.koroma@dho.example.org')).toEqual(['operator']);
    expect(await call('GET', 'users.json?role=agent')).toEqual({ status: 400, body: { detail: 'role must be one of administrator, editor, operator, not agent' } });
  });

  it('pages archives by limit and offset, and takes JSON only', async () => {
    const { body } = await call('GET', 'archives.json?limit=3');
    expect([body.count, body.results.length]).toEqual([4, 3]);
    expect(body.next).toContain('offset=3');
    const form = await app.inject({ method: 'POST', url: '/api/v2/groups.json', headers: { 'content-type': 'application/x-www-form-urlencoded' }, payload: 'name=x' });
    expect(form.statusCode).toBe(415);
  });
});
