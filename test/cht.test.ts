import { describe, it, expect } from 'vitest';
import { createSystemServer } from '../src/server.js';
import cht from '../src/systems/cht/plugin.js';

const config = { port: 0 };

describe('cht (Community Health Toolkit)', () => {
  it('creates a person via the Medic REST API', async () => {
    const { app } = await createSystemServer(cht, config, { logLevel: 'silent' });
    const res = await app.inject({
      method: 'POST',
      url: '/api/v1/people',
      payload: { name: 'New CHW', phone: '+23276111111' },
    });
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.ok).toBe(true);
    expect(body.id).toBeTruthy();
    const read = await app.inject({ method: 'GET', url: `/medic/${body.id}` });
    expect(read.json().type).toBe('person');
    await app.close();
  });

  it('serves the CouchDB _changes feed', async () => {
    const { app } = await createSystemServer(cht, config, { logLevel: 'silent' });
    const res = await app.inject({ method: 'GET', url: '/medic/_changes' });
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(Array.isArray(body.results)).toBe(true);
    expect(body.results.length).toBeGreaterThan(0);
    expect(body).toHaveProperty('last_seq');
    await app.close();
  });

  it('filters _changes by ?since=', async () => {
    const { app } = await createSystemServer(cht, config, { logLevel: 'silent' });
    const all = await app.inject({ method: 'GET', url: '/medic/_changes' });
    const total = all.json().results.length;
    const res = await app.inject({ method: 'GET', url: '/medic/_changes?since=2' });
    expect(res.json().results.length).toBe(total - 2);
    await app.close();
  });

  it('writes multiple docs via _bulk_docs', async () => {
    const { app } = await createSystemServer(cht, config, { logLevel: 'silent' });
    const res = await app.inject({
      method: 'POST',
      url: '/medic/_bulk_docs',
      payload: { docs: [{ _id: 'bulk-1', type: 'person' }, { type: 'clinic' }] },
    });
    expect(res.statusCode).toBe(201);
    const body = res.json();
    expect(Array.isArray(body)).toBe(true);
    expect(body.length).toBe(2);
    expect(body[0].ok).toBe(true);
    await app.close();
  });

  it('reads and updates app settings', async () => {
    const { app } = await createSystemServer(cht, config, { logLevel: 'silent' });
    const get = await app.inject({ method: 'GET', url: '/api/v1/settings' });
    expect(get.json().locale).toBe('en');
    const put = await app.inject({ method: 'PUT', url: '/api/v1/settings', payload: { locale: 'fr' } });
    expect(put.json().success).toBe(true);
    const after = await app.inject({ method: 'GET', url: '/api/v1/settings' });
    expect(after.json().locale).toBe('fr');
    await app.close();
  });

  it('exports contacts and reports as CSV downloads, as cht-core does', async () => {
    const { app } = await createSystemServer(cht, config, { logLevel: 'silent' });
    const contacts = await app.inject({ method: 'GET', url: '/api/v2/export/contacts' });
    expect(contacts.statusCode).toBe(200);
    expect(contacts.headers['content-type']).toMatch(/^text\/csv/);
    expect(contacts.headers['content-disposition']).toMatch(/^attachment; filename=contacts-\d{12}\.csv$/);
    const lines = contacts.body.trimEnd().split('\n');
    expect(lines[0]).toBe('id,rev,name,patient_id,type,contact_type,place_id');
    expect(lines.find((l) => l.startsWith('"person-chw-0001"'))).toMatch(
      /^"person-chw-0001","1-[0-9a-f]{32}","Aminata Kamara",,"person",,$/
    );
    // Contacts only: no forms, settings, targets or users.
    expect(lines.length).toBe(1 + 5);

    const reports = await app.inject({ method: 'GET', url: '/api/v2/export/reports' });
    expect(reports.headers['content-type']).toMatch(/^text\/csv/);
    const [header, row] = reports.body.trimEnd().split('\n');
    expect(header).toBe(
      '_id,form,patient_id,reported_date,from,contact.name,contact.parent.name,contact.parent.parent.name,contact.parent.parent.parent.name,babies_alive,delivery_date,edd,lmp_date,patient_id,patient_name'
    );
    expect(row).toBe(
      '"report-anc-0001","pregnancy",,1710000000000,"+23276000001","Aminata Kamara","Ngelehun Clinic A","Ngelehun CHC","Bo District",,,"2024-10-08","2024-01-01","person-patient-0001","Jane Doe"'
    );
    await app.close();
  });

  /** One server for the test, with a JSON request helper. */
  const start = async () => {
    const { app } = await createSystemServer(cht, config, { logLevel: 'silent' });
    const call = async (method: 'GET' | 'POST' | 'PUT' | 'DELETE', url: string, payload?: any, headers: Record<string, string> = {}) => {
      const res = await app.inject({ method, url, headers, ...(payload === undefined ? {} : { payload }) });
      let json: any;
      try {
        json = res.json();
      } catch {
        json = undefined;
      }
      return { status: res.statusCode, text: res.body, json, type: String(res.headers['content-type']) };
    };
    return { app, call };
  };

  it('registers a person under a place, storing a configured type as contact_type', async () => {
    const { app, call } = await start();
    const made = await call('POST', '/api/v1/person', { name: 'Hannah', type: 'person', parent: 'clinic-0001' });
    expect(made.status).toBe(200);
    expect(made.json).toMatchObject({ type: 'contact', contact_type: 'person', parent: { _id: 'clinic-0001', parent: { _id: 'hc-ngelehun', parent: { _id: 'district-bo' } } } });
    // The same document is in CouchDB, and in the list for its type.
    expect((await call('GET', `/medic/${made.json._id}`)).json.name).toBe('Hannah');
    const listed = await call('GET', '/api/v1/person?type=person');
    expect(listed.json.data.map((d: any) => d._id)).toContain(made.json._id);
    await app.close();
  });

  it('refuses a person with a missing or wrong parent, in plain text or JSON as asked', async () => {
    const { app, call } = await start();
    const none = await call('POST', '/api/v1/person', { name: 'Hannah', type: 'person' });
    expect(none.status).toBe(400);
    expect(none.type).toMatch(/^text\/plain/);
    expect(none.text).toBe('The [parent] field must have a [string] value.');
    const wrong = await call('POST', '/api/v1/person', { name: 'Hannah', type: 'person', parent: 'person-chw-0001' }, { accept: 'application/json' });
    expect(wrong.json).toEqual({ code: 400, error: 'Parent contact of type [person] is not allowed for type [person].' });
    expect((await call('POST', '/api/v1/place', { name: 'H', type: 'clinic' })).text).toBe('Place type [clinic] requires a parent contact.');
    await app.close();
  });

  it('updates a person only with the current _rev and unchanged read-only fields', async () => {
    const { app, call } = await start();
    const { json: person } = await call('GET', '/api/v1/person/person-patient-0001');
    const saved = await call('PUT', '/api/v1/person/person-patient-0001', { ...person, phone: '+23276999999' });
    expect(saved.json._rev).toMatch(/^2-/);
    const stale = await call('PUT', '/api/v1/person/person-patient-0001', { ...person, phone: '+1' });
    expect([stale.status, stale.text]).toEqual([400, 'The [_rev] fields must not be changed.']);
    const moved = await call('PUT', '/api/v1/person/person-patient-0001', { ...saved.json, parent: { _id: 'hc-ngelehun' } });
    expect(moved.text).toBe('Parent lineage does not match.');
    expect((await call('PUT', '/api/v1/person/person-patient-0001', { phone: '+1' })).text).toBe('Valid _id, _rev, and type fields must be provided.');
    await app.close();
  });

  it('pages with a cursor that is null on the last page', async () => {
    const { app, call } = await start();
    const first = (await call('GET', '/api/v1/person?type=person&limit=1')).json;
    expect(first.data.map((d: any) => d._id)).toEqual(['person-chw-0001']);
    const second = (await call('GET', `/api/v1/person?type=person&limit=1&cursor=${first.cursor}`)).json;
    expect(second.data.map((d: any) => d._id)).toEqual(['person-patient-0001']);
    expect((await call('GET', `/api/v1/person?type=person&limit=1&cursor=${second.cursor}`)).json).toEqual({ data: [], cursor: null });
    expect((await call('GET', '/api/v1/person?type=clinic')).status).toBe(400);
    expect((await call('GET', '/api/v1/person?type=person&limit=0')).status).toBe(400);
    await app.close();
  });

  it('fills in the lineage of a report: contact, patient and their places', async () => {
    const { app, call } = await start();
    const { json } = await call('GET', '/api/v1/report/report-anc-0001?with_lineage=true');
    expect(json.contact.parent.parent.name).toBe('Ngelehun CHC');
    expect(json.patient.name).toBe('Jane Doe');
    expect((await call('GET', '/api/v1/report/person-chw-0001')).status).toBe(404);
    const made = await call('POST', '/api/v1/report', { form: 'nope', contact: 'person-chw-0001' });
    expect(made.text).toBe('Invalid form value [nope].');
    await app.close();
  });

  it('takes a configured SMS form as JSON, and says why it cannot', async () => {
    const { app, call } = await start();
    const ok = await call('POST', '/api/v2/records', { _meta: { form: 'p', from: '+23276000001' }, patient_id: '55121', lmp: 12 });
    expect(ok.json.success).toBe(true);
    expect((await call('GET', `/medic/${ok.json.id}`)).json).toMatchObject({ form: 'P', fields: { patient_id: '55121', lmp: 12 }, contact: { _id: 'person-chw-0001' }, errors: [] });
    const unknown = await call('POST', '/api/v2/records', { _meta: { form: 'X' } });
    expect([unknown.status, unknown.text]).toEqual([500, 'Server error: "Form not found: X"']);
    await app.close();
  });

  it('hands queued messages to the SMS gateway and records their delivery', async () => {
    const { app, call } = await start();
    const { json } = await call('POST', '/api/sms', { messages: [{ id: 'g1', from: '+23276000002', content: 'hello' }] });
    expect(json.messages).toHaveLength(1);
    const state = async () => (await call('GET', '/medic/report-anc-0001')).json.tasks[0].state;
    expect(await state()).toBe('forwarded-to-gateway');
    expect((await call('POST', '/api/sms', { messages: [], updates: [{ id: json.messages[0].id, status: 'DELIVERED' }] })).json.messages).toEqual([]);
    expect(await state()).toBe('delivered');
    await app.close();
  });

  it('filters a report export by bracketed keys, and ignores a filter that arrives empty', async () => {
    const { app, call } = await start();
    const rows = async (query: string) => (await call('GET', `/api/v2/export/reports?${query}`)).text.trimEnd().split('\n').length - 1;
    expect(await rows('filters[forms][selected][0][code]=delivery')).toBe(1);
    expect(await rows('filters[date][from]=1711000000000')).toBe(1);
    // What the adaptor sends for `query: { filters: { ... } }`.
    expect(await rows('filters=')).toBe(2);
    await app.close();
  });

  it('exports a month of targets as a DHIS2 dataValueSet', async () => {
    const { app, call } = await start();
    const { json } = await call('GET', '/api/v2/export/dhis?filters[dataSet]=VMuFODsyWaO&filters[date][from]=1711929600000');
    expect(json).toMatchObject({ dataSet: 'VMuFODsyWaO', period: '202404' });
    expect(json.dataValues).toEqual([
      { dataElement: 'kB0ZBFisE0e', orgUnit: 'DiszpKrYNg8', value: 1 },
      { dataElement: 'fbfJHSPpUQD', orgUnit: 'DiszpKrYNg8', value: 0 },
    ]);
    expect((await call('GET', '/api/v2/export/dhis?filters[dataSet]=nope&filters[date][from]=1')).text).toBe('dataSet "nope" is not defined');
    await app.close();
  });

  it('creates users, refusing incomplete, duplicate and misplaced ones', async () => {
    const { app, call } = await start();
    const base = { username: 'chw_two', roles: ['chw'], place: 'hc-ngelehun', contact: 'person-chw-0001', phone: '+23276123456', token_login: true };
    const made = await call('POST', '/api/v3/users', base);
    expect(made.json).toMatchObject({ user: { id: 'org.couchdb.user:chw_two' }, 'user-settings': { id: 'org.couchdb.user:chw_two' } });
    expect(made.json.token_login.expiration_date).toBeGreaterThan(Date.now());
    expect((await call('POST', '/api/v3/users', base)).text).toBe('Username "chw_two" already taken.');
    expect((await call('POST', '/api/v3/users', { username: 'x', roles: ['chw'] })).text).toBe('Missing required fields: password, place, contact');
    expect((await call('POST', '/api/v3/users', { ...base, username: 'y', contact: 'hc-ngelehun' })).status).toBe(400);
    const many = await call('POST', '/api/v2/users', [{ username: 'ok_user', password: 'long-enough-1', roles: ['program_officer'] }, { username: 'bad' }]);
    expect(many.json[0].user.id).toBe('org.couchdb.user:ok_user');
    expect(many.json[1].error).toMatch(/^Missing required fields/);
    // An online role gains mm-online.
    expect((await call('GET', '/api/v2/users/ok_user')).json.roles).toEqual(['program_officer', 'mm-online']);
    await call('DELETE', '/api/v1/users/ok_user');
    expect((await call('GET', '/api/v2/users/ok_user')).status).toBe(404);
    await app.close();
  });

  it('keeps CouchDB revisions: conflicts, deletions and the changes feed', async () => {
    const { app, call } = await start();
    expect((await call('PUT', '/medic/clinic-0001', { type: 'clinic' })).json).toEqual({ error: 'conflict', reason: 'Document update conflict.' });
    const before = (await call('GET', '/medic/_changes')).json.last_seq;
    const doc = (await call('GET', '/medic/clinic-0001')).json;
    expect((await call('PUT', '/medic/clinic-0001', { ...doc, name: 'Renamed' })).status).toBe(201);
    const fresh = (await call('GET', '/medic/clinic-0001')).json;
    expect((await call('DELETE', `/medic/clinic-0001?rev=${fresh._rev}`)).status).toBe(200);
    expect((await call('GET', '/medic/clinic-0001')).json.reason).toBe('deleted');
    const since = (await call('GET', `/medic/_changes?since=${encodeURIComponent(before)}`)).json.results;
    // One row per document, at its latest change.
    expect(since).toHaveLength(1);
    expect(since[0]).toMatchObject({ id: 'clinic-0001', deleted: true });
    const mixed = await call('POST', '/medic/_bulk_docs', { docs: [{ _id: 'district-bo' }, { _id: 'new-doc' }] });
    expect(mixed.json.map((r: any) => r.error ?? 'ok')).toEqual(['conflict', 'ok']);
    await app.close();
  });

  it('answers views, selectors and id ranges', async () => {
    const { app, call } = await start();
    expect((await call('GET', '/medic/_design/medic-client/_view/reports_by_form?group=true')).json.rows).toEqual([
      { key: ['delivery'], value: 1 },
      { key: ['pregnancy'], value: 1 },
    ]);
    const one = await call('GET', `/medic/_design/medic-client/_view/reports_by_form?reduce=false&include_docs=true&key=${encodeURIComponent('["pregnancy"]')}`);
    expect(one.json.rows[0].doc._id).toBe('report-anc-0001');
    expect((await call('GET', '/medic/_design/medic-client/_view/nope')).status).toBe(404);
    const found = await call('POST', '/medic/_find', { selector: { type: 'data_record', 'fields.babies_alive': { $gte: 1 } }, fields: ['_id'] });
    expect(found.json.docs).toEqual([{ _id: 'report-delivery-0001' }]);
    expect((await call('POST', '/medic/_find', { selector: {}, sort: ['name'] })).json.error).toBe('no_usable_index');
    const range = await call('GET', '/medic/_all_docs?startkey=%22report-%22&endkey=%22report-z%22');
    expect(range.json.rows.map((r: any) => r.id)).toEqual(['report-anc-0001', 'report-delivery-0001']);
    await app.close();
  });

  it('serves the _changes POST the medicmobile adaptor makes', async () => {
    const { app, call } = await start();
    const { json } = await call('POST', '/medic/_changes?include_docs=true', {});
    expect(json.results.filter((r: any) => r.doc.form === 'pregnancy').map((r: any) => r.id)).toEqual(['report-anc-0001']);
    await app.close();
  });
});
