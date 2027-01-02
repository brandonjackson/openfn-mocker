import { describe, it, expect, afterAll } from 'vitest';
import { createSystemServer } from '../src/server.js';
import commcare from '../src/systems/commcare/plugin.js';

const config = { port: 0, domain: 'test-project', appId: 'app-001' };
const CASE_LIST = '/a/test-project/api/v0.5/case/';
const FORM_LIST = '/a/test-project/api/v0.5/form/';
const RECEIVER = '/a/test-project/receiver/';

const servers: Array<{ close: () => Promise<void> }> = [];
async function boot() {
  const { app, store } = await createSystemServer(commcare, config, { logLevel: 'silent' });
  servers.push(app);
  return { app, store };
}

afterAll(async () => {
  await Promise.all(servers.map((s) => s.close()));
});

describe('commcare (v0.5 Data API, Tastypie envelope)', () => {
  it('GET case list returns { meta, objects } with seeded cases', async () => {
    const { app } = await boot();
    const res = await app.inject({ method: 'GET', url: CASE_LIST });
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.meta).toMatchObject({ limit: 20, offset: 0, total_count: 6 });
    expect(body.meta.next).toBeNull();
    expect(body.meta.previous).toBeNull();
    expect(Array.isArray(body.objects)).toBe(true);
    expect(body.objects).toHaveLength(6);
    const first = body.objects[0];
    expect(first.case_id).toBe('case-0001');
    expect(first.closed).toBe(false);
    // Type, owner and external id are only under `properties`, as CommCare serves them.
    expect(first).not.toHaveProperty('case_type');
    expect(first).not.toHaveProperty('owner_id');
    expect(first.properties).toMatchObject({ case_type: 'patient', owner_id: 'owner-clinic-001', external_id: 'PAT-0001' });
    expect(first.properties.first_name).toBe('Jane');
  });

  it('supports ?type= and ?owner_id= filters', async () => {
    const { app } = await boot();
    const byOwner = await app.inject({
      method: 'GET',
      url: `${CASE_LIST}?owner_id=owner-clinic-002`,
    });
    const body = byOwner.json();
    expect(body.objects.every((c: any) => c.properties.owner_id === 'owner-clinic-002')).toBe(true);
    expect(body.objects.length).toBe(2);

    const byType = await app.inject({ method: 'GET', url: `${CASE_LIST}?type=nonexistent` });
    expect(byType.json().objects).toHaveLength(0);
    expect(byType.json().meta.total_count).toBe(0);
  });

  it('paginates with ?offset= and ?limit= and emits next/previous links', async () => {
    const { app } = await boot();
    const res = await app.inject({ method: 'GET', url: `${CASE_LIST}?limit=2&offset=0` });
    const body = res.json();
    expect(body.objects).toHaveLength(2);
    expect(body.meta.total_count).toBe(6);
    expect(body.meta.next).toBe('?limit=2&offset=2'); // a bare query string, as Tastypie builds it
    expect(body.meta.previous).toBeNull();
  });

  it('GET single case by case_id returns the case object (404 when missing)', async () => {
    const { app } = await boot();
    const ok = await app.inject({ method: 'GET', url: `${CASE_LIST}case-0003/` });
    expect(ok.statusCode).toBe(200);
    expect(ok.json().properties.first_name).toBe('Amina');

    const missing = await app.inject({ method: 'GET', url: `${CASE_LIST}nope-999/` });
    expect(missing.statusCode).toBe(404);
    expect(missing.body).toBe('');
  });

  it('GET form list and single form work', async () => {
    const { app } = await boot();
    const list = await app.inject({ method: 'GET', url: FORM_LIST });
    expect(list.statusCode).toBe(200);
    const body = list.json();
    expect(body.meta.total_count).toBe(3);
    expect(body.objects[0].id).toBe('form-0003'); // newest first
    expect(body.objects[0].form.meta.instanceID).toBe('form-0003');

    const single = await app.inject({ method: 'GET', url: `${FORM_LIST}form-0002/` });
    expect(single.statusCode).toBe(200);
    expect(single.json().app_id).toBe('app-001');
  });

  it('POST /receiver/ accepts OpenRosa XML and returns 201 submit_success XML', async () => {
    const { app } = await boot();
    const xml =
      '<?xml version="1.0"?><data xmlns="http://openrosa.org/formdesigner/X">' +
      '<name>Test Patient</name><meta><instanceID>uuid:abc-123</instanceID></meta></data>';
    const res = await app.inject({
      method: 'POST',
      url: RECEIVER,
      headers: { 'content-type': 'text/xml' },
      payload: xml,
    });
    expect(res.statusCode).toBe(201);
    expect(res.headers['content-type']).toContain('text/html');
    expect(res.headers['x-commcarehq-formid']).toBe('uuid:abc-123');
    expect(res.body).toContain('<OpenRosaResponse');
    expect(res.body).toContain('nature="submit_success"');

    // The submission was stored — form count grows from 3 to 4.
    const list = await app.inject({ method: 'GET', url: FORM_LIST });
    expect(list.json().meta.total_count).toBe(4);
  });

  it('generic get(): user / application / location resources use the Tastypie envelope', async () => {
    const { app } = await boot();
    const users = await app.inject({ method: 'GET', url: '/a/test-project/api/v0.5/user/' });
    expect(users.statusCode).toBe(200);
    expect(users.json().objects.length).toBe(2);
    expect(users.json().meta.total_count).toBe(2);

    const apps = await app.inject({ method: 'GET', url: '/a/test-project/api/v0.5/application/' });
    expect(apps.json().objects[0].name).toBe('Patient Registration App');

    const locs = await app.inject({ method: 'GET', url: '/a/test-project/api/v0.5/location/' });
    expect(locs.json().objects.length).toBe(3);
    expect(locs.json().objects[0].location_type).toMatch(/\/location_type\/1\/$/);

    const one = await app.inject({ method: 'GET', url: '/a/test-project/api/v0.5/location/loc-002/' });
    expect(one.statusCode).toBe(200);
    expect(one.json().name).toBe('Bo District');
  });

  it('a form creates, updates and closes cases; broken XML is a 422', async () => {
    const { app } = await boot();
    const submit = (payload: string) => app.inject({ method: 'POST', url: `${RECEIVER}app-001/`, headers: { 'content-type': 'text/xml' }, payload });
    const block = (inner: string) => `<data xmlns="http://x"><g><case case_id="c-9" user_id="u-1">${inner}</case></g><n a="1">x &amp; y</n><r>1</r><r>2</r></data>`;
    const res = await submit(block('<create><case_type>child</case_type><case_name>Baby</case_name><owner_id>o1</owner_id></create><update><dob>2026-01-01</dob></update><index><parent case_type="patient">case-0001</parent></index>'));
    expect(res.statusCode).toBe(201);
    const made = (await app.inject({ method: 'GET', url: `${CASE_LIST}c-9/?parent_cases__full=true` })).json();
    expect(made.properties).toMatchObject({ case_name: 'Baby', case_type: 'child', dob: '2026-01-01' });
    expect(made.indices).toEqual({ parent: { case_id: 'case-0001', case_type: 'patient', relationship: 'child' } });
    expect(made.parent_cases.parent.properties.case_name).toBe('Jane Doe');
    const form = (await app.inject({ method: 'GET', url: `${FORM_LIST}${res.headers['x-commcarehq-formid']}/` })).json();
    expect(form.form).toMatchObject({ '@xmlns': 'http://x', n: { '@a': '1', '#text': 'x & y' }, r: ['1', '2'] });

    await submit(block('<update><dob>2026-02-02</dob></update><close/>'));
    const closed = (await app.inject({ method: 'GET', url: `${CASE_LIST}c-9/` })).json();
    expect(closed).toMatchObject({ closed: true, properties: { case_name: 'Baby', dob: '2026-02-02' } });
    expect(closed.xform_ids).toHaveLength(2);

    for (const broken of ['<data><a></data>', 'not xml', '<a/><b/>']) expect((await submit(broken)).statusCode, broken).toBe(422);
  });

  it('cases and forms cannot be written through v0.5', async () => {
    const { app } = await boot();
    for (const url of [CASE_LIST, FORM_LIST]) {
      const res = await app.inject({ method: 'POST', url, payload: { case_type: 'patient' } });
      expect(res.statusCode).toBe(405);
      expect(res.headers.allow).toBe('GET');
    }
  });

  it('fetchReportData: GET configurablereportdata/:reportId/ returns report data', async () => {
    const { app } = await boot();
    const res = await app.inject({
      method: 'GET',
      url: '/a/test-project/api/v0.5/configurablereportdata/report-abc/?limit=10',
    });
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(Array.isArray(body.data)).toBe(true);
    expect(Array.isArray(body.columns)).toBe(true);
    expect(body.total_records).toBe(3);
  });

  it('bulk upload endpoints accept multipart and ack with { code, message }', async () => {
    const { app } = await boot();
    const xls = await app.inject({
      method: 'POST',
      url: '/a/test-project/importer/excel/bulk_upload_api/',
      headers: { 'content-type': 'multipart/form-data; boundary=xyz' },
      payload: '--xyz\r\nContent-Disposition: form-data; name="file"\r\n\r\ndata\r\n--xyz\r\nContent-Disposition: form-data; name="case_type"\r\n\r\npatient\r\n--xyz--',
    });
    expect(xls.statusCode).toBe(200);
    expect(xls.json().code).toBe(200);
    const status = await app.inject({ method: 'GET', url: new URL(xls.json().status_url).pathname });
    expect(status.json().state).toBe(2);

    const fixapi = await app.inject({
      method: 'POST',
      url: '/a/test-project/fixtures/fixapi/',
      headers: { 'content-type': 'multipart/form-data; boundary=xyz' },
      payload: '--xyz--',
    });
    expect(fixapi.statusCode).toBe(200);
    expect(fixapi.json().code).toBe(405); // refused, yet HTTP 200
  });
});

describe('commcare (current APIs: Case v2, Location v2, bulk form actions)', () => {
  const API = '/a/test-project/api';

  it('Case API v2: lists cases cursor-paged; next is a full URL carrying filters and cursor', async () => {
    const { app } = await boot();
    const first = await app.inject({ method: 'GET', url: `${API}/case/v2/?case_type=patient&limit=2` });
    expect(first.statusCode).toBe(200);
    const body = first.json();
    expect(body.matching_records).toBe(5);
    expect(body.cases.map((c: any) => c.case_id)).toEqual(['case-0001', 'case-0002']);
    expect(body.cases[0]).toMatchObject({ case_name: 'Jane Doe', external_id: 'PAT-0001', domain: 'test-project' });
    expect(body.cases[0].properties).not.toHaveProperty('case_name');
    const next = new URL(body.next);
    expect([...next.searchParams.keys()]).toEqual(['cursor']); // the filters are inside it
    const second = await app.inject({ method: 'GET', url: next.pathname + next.search });
    expect(second.json().cases.map((c: any) => c.case_id)).toEqual(['case-0003', 'case-0004']);
    const last = await app.inject({ method: 'GET', url: new URL(second.json().next).pathname + new URL(second.json().next).search });
    expect(last.json().cases).toHaveLength(1);
    expect(last.json()).not.toHaveProperty('next');
    expect((await app.inject({ method: 'GET', url: `${API}/case/v2/?type=patient` })).json().error).toBe("'type' is not a valid parameter.");
  });

  it('Case API v2: get by id, by comma-separated ids, by external id; bulk-fetch returns stubs for misses', async () => {
    const { app } = await boot();
    expect((await app.inject({ method: 'GET', url: `${API}/case/v2/case-0002` })).json().case_name).toBe('John Smith');
    const many = (await app.inject({ method: 'GET', url: `${API}/case/v2/case-0001,case-9999` })).json();
    expect(many).toMatchObject({ matching_records: 1, missing_records: 1 });
    expect((await app.inject({ method: 'GET', url: `${API}/case/v2/ext/PAT-0003/` })).json().case_id).toBe('case-0003');
    expect((await app.inject({ method: 'GET', url: `${API}/case/v2/ext/NOPE/` })).statusCode).toBe(404);
    const bulk = await app.inject({
      method: 'POST',
      url: `${API}/case/v2/bulk-fetch/`,
      payload: { case_ids: ['case-0001'], external_ids: ['NOPE'] },
    });
    expect(bulk.json().cases[1]).toEqual({ external_id: 'NOPE', error: 'not found' });
  });

  it('Case API v2: create, update and upsert write a form and are visible through v0.5', async () => {
    const { app } = await boot();
    const created = await app.inject({
      method: 'POST',
      url: `${API}/case/v2/`,
      payload: { case_type: 'patient', case_name: 'New Person', owner_id: 'o1', external_id: 'PAT-0100' },
    });
    expect(created.statusCode).toBe(200);
    const { form_id, case: c } = created.json();
    expect((await app.inject({ method: 'GET', url: `${API}/form/v1/${form_id}/` })).statusCode).toBe(200);
    const legacy = await app.inject({ method: 'GET', url: `${API}/v0.5/case/${c.case_id}/` });
    expect(legacy.json().properties.case_name).toBe('New Person');

    const missing = await app.inject({ method: 'POST', url: `${API}/case/v2/`, payload: { case_type: 'patient' } });
    expect(missing.statusCode).toBe(400);

    const updated = await app.inject({ method: 'PUT', url: `${API}/case/v2/case-0002`, payload: { properties: { village: 'Makeni' } } });
    expect(updated.json().case.properties).toMatchObject({ village: 'Makeni', first_name: 'John' });

    const upsert = await app.inject({
      method: 'PUT',
      url: `${API}/case/v2/`,
      payload: [
        { create: null, external_id: 'PAT-0001', properties: { age: '29' } },
        { create: null, external_id: 'PAT-0300', case_type: 'patient', case_name: 'Hawa', owner_id: 'o1' },
      ],
    });
    const cases = upsert.json().cases;
    expect(cases[0]).toMatchObject({ case_id: 'case-0001', properties: { age: '29' } });
    expect(cases[1].external_id).toBe('PAT-0300');
  });

  it('Case API v2: refuses what CommCare refuses, and changes nothing when it does', async () => {
    const { app } = await boot();
    const put = async (url: string, payload: any) => {
      const r = await app.inject({ method: 'PUT', url: `${API}/case/v2/${url}`, payload });
      return [r.statusCode, r.json().error];
    };
    // The vendor docs say `create` can be left out to upsert; the code says no.
    expect(await put('', [{ external_id: 'PAT-0001', properties: { age: '1' } }])).toEqual([400, "Error in row 1: A 'create' flag is required for each update."]);
    expect(await put('', { external_id: 'NEW', case_type: 'patient', case_name: 'N', owner_id: 'o' })).toEqual([400, "Could not find a case with external_id 'NEW'"]);
    expect(await put('case-9999', { properties: {} })).toEqual([400, "No case found with ID 'case-9999'"]);
    expect((await put('case-0001', { properties: { age: 30 } }))[1]).toBe("Error with case property 'age'. Values must be strings, received '30'");
    expect((await put('case-0001', { properties: { case_name: 'X' } }))[1]).toMatch(/must be specified at the top level/);
    expect((await put('case-0001', { village: 'Bo' }))[1]).toBe("'village' is not a valid field.");
    expect((await put('', [{ create: false, case_id: 'case-0001', properties: { age: '99' } }, { create: false, case_id: 'nope' }]))[0]).toBe(400);
    expect((await app.inject({ method: 'GET', url: `${API}/case/v2/case-0001` })).json().properties.age).toBe('28');
  });

  it('Case API v2: links cases made together, selects fields, filters on properties', async () => {
    const { app } = await boot();
    const res = await app.inject({ method: 'POST', url: `${API}/case/v2/`, payload: [
      { create: true, temporary_id: 'm', case_type: 'mother', case_name: 'M', owner_id: 'o' },
      { create: true, case_type: 'baby', case_name: 'B', owner_id: 'o', indices: { parent: { temporary_id: 'm', case_type: 'mother', relationship: 'child' } } },
    ] });
    const [mother, baby] = res.json().cases;
    expect(baby.indices.parent.case_id).toBe(mother.case_id);
    const kids = (await app.inject({ method: 'GET', url: `${API}/case/v2/?indices.parent=${mother.case_id}&fields=case_name` })).json();
    expect(kids.cases).toEqual([{ case_name: 'B' }]);
    const some = (await app.inject({ method: 'GET', url: `${API}/case/v2/?query=${encodeURIComponent('village = "Ngelehun" and age > 30')}&fields.properties=age` })).json();
    expect(some.cases).toEqual([{ properties: { age: '33' } }]);
  });

  it('Location API v1 (v0.5) is read-only; v2 creates, updates and bulk-upserts atomically', async () => {
    const { app } = await boot();
    expect((await app.inject({ method: 'POST', url: `${API}/v0.5/location/`, payload: { name: 'X' } })).statusCode).toBe(405);

    const facilities = (await app.inject({ method: 'GET', url: `${API}/location/v2/?location_type_code=facility` })).json();
    expect(facilities.objects.map((l: any) => l.name)).toEqual(['Ngelehun CHC', 'Bo Government Hospital']);
    expect(facilities.objects[0]).toMatchObject({ parent_location_id: 'loc-002', location_type_name: 'Facility' });

    const created = await app.inject({
      method: 'POST',
      url: `${API}/location/v2/`,
      payload: { name: 'Tikonko CHC', location_type_code: 'facility', parent_location_id: 'loc-002' },
    });
    expect(created.statusCode).toBe(201);
    expect(created.json().site_code).toBe('tikonko_chc');

    const bad = await app.inject({ method: 'POST', url: `${API}/location/v2/`, payload: { name: 'Y', location_type_code: 'facility', external_id: 'e' } });
    expect(bad.statusCode).toBe(400);
    expect(bad.json().error).toMatch(/Invalid fields/);

    // Atomic: the second item fails, so the first is not created either.
    const failing = await app.inject({
      method: 'PATCH',
      url: `${API}/location/v2/`,
      payload: { objects: [{ name: 'Gerihun CHP', location_type_code: 'facility' }, { location_id: 'nope', name: 'Z' }] },
    });
    expect(failing.statusCode).toBe(400);
    expect((await app.inject({ method: 'GET', url: `${API}/location/v2/?name=Gerihun%20CHP` })).json().objects).toHaveLength(0);

    const ok = await app.inject({
      method: 'PATCH',
      url: `${API}/location/v2/`,
      payload: { objects: [{ name: 'Gerihun CHP', location_type_code: 'facility' }, { location_id: 'loc-001', latitude: '8.1' }] },
    });
    expect(ok.statusCode).toBe(202);
    expect(ok.json()[1]).toBe('loc-001');
    expect((await app.inject({ method: 'GET', url: `${API}/location/v2/loc-001/` })).json().latitude).toBe('8.1');
  });

  it('bulk form action: archives forms, reports skips, and is pollable', async () => {
    const { app } = await boot();
    const start = await app.inject({
      method: 'POST',
      url: `${API}/form/v1/bulk-action/`,
      payload: { action: 'archive', form_ids: ['form-0003', 'form-9999', 'form-0003'] },
    });
    expect(start.statusCode).toBe(202);
    const job = start.json();
    expect(job).toMatchObject({ action: 'archive', status: 'pending', requested: 2 });
    const url = new URL(job.status_url);
    const done = (await app.inject({ method: 'GET', url: url.pathname })).json();
    expect(done).toMatchObject({ status: 'complete', succeeded: 1, skipped: { not_found: ['form-9999'] } });
    const forms = (await app.inject({ method: 'GET', url: `${API}/v0.5/form/` })).json();
    expect(forms.objects.map((f: any) => f.id)).not.toContain('form-0003');

    const del = await app.inject({ method: 'POST', url: `${API}/form/v1/bulk-action/`, payload: { action: 'delete', form_ids: ['form-0001'] } });
    const delJob = (await app.inject({ method: 'GET', url: new URL(del.json().status_url).pathname })).json();
    expect(delJob.skipped).toEqual({ not_archived: ['form-0001'] });

    expect((await app.inject({ method: 'POST', url: `${API}/form/v1/bulk-action/`, payload: { action: 'nuke', form_ids: ['a'] } })).statusCode).toBe(400);
    expect((await app.inject({ method: 'GET', url: `${API}/form/v1/bulk-action/0000/` })).statusCode).toBe(404);
  });
});

describe('commcare (the rest of the Data API)', () => {
  const API = '/a/test-project/api';
  const call = async (app: any, method: string, url: string, payload?: any) => {
    const r = await app.inject({ method, url: url.startsWith('/') ? url : `${API}/${url}`, payload });
    let body: any = r.body;
    try { body = r.json(); } catch { /* no JSON body */ }
    return { status: r.statusCode as number, body };
  };

  it('mobile workers: create returns only an id and drops bad fields; update refuses them', async () => {
    const { app } = await boot();
    const made = await call(app, 'POST', 'v0.5/user/', { username: 'new', password: 'x', role: 'Nope', first_name: 'New', phone_numbers: ['+232'] });
    expect(made.status).toBe(201);
    expect(Object.keys(made.body)).toEqual(['id']);
    const u = (await call(app, 'GET', `user/v1/${made.body.id}/`)).body;
    expect(u).toMatchObject({ username: 'new@test-project.commcarehq.org', role: '', default_phone_number: '232', resource_uri: `${API}/user/v1/${u.id}/` });
    expect(JSON.stringify(u)).not.toContain('password');
    expect((await call(app, 'POST', 'user/v1/', { username: 'new', password: 'x' })).body.error).toMatch(/already taken/);
    expect((await call(app, 'POST', 'user/v1/', { username: 'other' })).body.error).toBe('Password or connect username required');

    const bad = await call(app, 'PUT', `user/v1/${u.id}/`, { role: 'Nope', username: 'z', primary_location: 'loc-001' });
    expect(bad.status).toBe(400);
    expect(bad.body.error).toMatch(/role 'Nope'.*'username'.*must be provided together/);
    expect((await call(app, 'PUT', `v0.5/user/${u.id}/`, { role: 'CHW' })).body.role).toBe('CHW');

    expect((await call(app, 'POST', `user/v1/${u.id}/deactivate/`)).status).toBe(202);
    expect((await call(app, 'GET', 'user/v1/?archived=true')).body.objects.map((x: any) => x.id)).toContain(u.id);
    expect((await call(app, 'DELETE', `user/v1/${u.id}/`)).status).toBe(204);
    expect((await call(app, 'GET', `user/v1/${u.id}/`)).status).toBe(404);
  });

  it('web users are invited and changed, never created or deleted', async () => {
    const { app } = await boot();
    expect((await call(app, 'POST', 'v0.5/web-user/', {})).status).toBe(405);
    expect((await call(app, 'DELETE', 'v0.5/web-user/web-admin-01/')).status).toBe(405);
    expect((await call(app, 'POST', 'invitation/v1/', { email: 'A@b.co' })).body).toEqual({ errors: ["'role' is required for each user"] });
    expect((await call(app, 'POST', 'invitation/v1/', { email: 'A@b.co', role: 'Read Only' })).body.email).toBe('a@b.co');
    const r = await call(app, 'PATCH', 'web-user/v1/web-manager-02/', { role: 'Read Only' });
    expect(r).toMatchObject({ status: 202, body: { role: 'Read Only', primary_location_id: 'loc-002' } });
  });

  it('groups: a bulk create keeps the good ones and still answers 400', async () => {
    const { app } = await boot();
    const r = await call(app, 'PATCH', 'group/v1/', { objects: [{ name: 'Fresh' }, { name: 'Bo supervisors' }] });
    expect(r.status).toBe(400);
    expect(r.body[1]).toBe('A group with name Bo supervisors already exists');
    expect((await call(app, 'GET', `group/v1/${r.body[0]}/`)).body.name).toBe('Fresh');
    expect((await call(app, 'POST', 'group/v1/', {})).body).toEqual({ error_message: 'Name is required' });
  });

  it('lookup tables: v1 writes return no body, v2 rows come back; deleting a table takes its rows', async () => {
    const { app } = await boot();
    const made = await call(app, 'POST', 'lookup_table/v1/', { tag: 'vaccines', fields: [{ field_name: 'name' }] });
    expect(made).toEqual({ status: 201, body: '' });
    const table = (await call(app, 'GET', 'lookup_table/v1/')).body.objects.find((t: any) => t.tag === 'vaccines').id;
    const row = { data_type_id: table, fields: { name: { field_list: [{ field_value: 'BCG' }] } } };
    expect(await call(app, 'POST', 'lookup_table_item/v1/', row)).toEqual({ status: 201, body: '' });
    const v2 = (await call(app, 'POST', 'lookup_table_item/v2/', row)).body;
    expect(v2.sort_key).toBe(1);
    expect((await call(app, 'GET', 'fixture/v1/?fixture_type=vaccines')).body.objects[0].fields).toEqual({ name: 'BCG' });
    expect((await call(app, 'PUT', `lookup_table/v1/${table}/`, { tag: 'other' })).body.error).toBe('Lookup table tag cannot be changed');
    expect((await call(app, 'POST', 'lookup_table_item/v2/', { ...row, fields: { name: { field_list: [{ field_value: 3 }] } } })).status).toBe(400);
    await call(app, 'DELETE', `lookup_table/v1/${table}/`);
    expect((await call(app, 'GET', `lookup_table_item/v2/${v2.id}/`)).status).toBe(404);
  });

  it('reports follow the cases, and refuse more than 50 rows', async () => {
    const { app } = await boot();
    const url = 'configurablereportdata/v1/report-abc/';
    expect((await call(app, 'GET', `${url}?village=Makeni`)).body.data).toEqual([{ village: 'Makeni', cases: 1 }]);
    await call(app, 'PUT', 'case/v2/case-0001', { properties: { village: 'Makeni' } });
    expect((await call(app, 'GET', `${url}?village=Makeni`)).body.data).toEqual([{ village: 'Makeni', cases: 2 }]);
    expect((await call(app, 'GET', `${url}?limit=100`)).body).toEqual({ error: 'Limit may not exceed 50.' });
    expect((await call(app, 'GET', 'configurablereportdata/v1/nope/')).status).toBe(404);
  });

  it('each list pages the way CommCare pages it', async () => {
    const { app } = await boot();
    const meta = async (url: string) => (await call(app, 'GET', url)).body.meta;
    expect(await meta('application/v1/?limit=1')).toEqual({ limit: null, next: null, offset: 0, previous: null, total_count: 1 });
    expect(await meta('simplereportconfiguration/v1/')).toEqual({ total_count: 1 });
    expect(await meta('device-log/v1/?offset=100')).toMatchObject({ total_count: null, next: '?limit=20&offset=120' });
    expect(await meta('bulk-user/v1/?limit=2')).toMatchObject({ total_count: 2, next: null }); // there are four
    expect((await call(app, 'GET', 'user/v1/?limit=x')).status).toBe(400);

    const follow = async (url: string) => {
      const ids: any[] = [];
      for (let at: string | null = url, n = 0; at && n < 10; n++) {
        const { objects, meta: m }: { objects: any[]; meta: any } = (await call(app, 'GET', at)).body;
        ids.push(...objects.map((o) => o.id));
        at = m.next && new URL(m.next).pathname + new URL(m.next).search;
      }
      return ids;
    };
    expect(await follow('messaging-event/v1/?limit=2')).toEqual([501, 502, 503]);
    expect(await follow('ucr/v1/?data_source_id=d1a7c0e94b5f4a0c8e2f6b3d5c9a1e70&limit=2')).toHaveLength(5);
  });

  it('a custom inbound API turns a posted report into cases, and updates them next time', async () => {
    const { app } = await boot();
    const post = (n: number) => call(app, 'POST', 'case/custom/village-totals/', { data: [{ village: 'Bo', cases: n }] });
    const first = (await post(1)).body.cases[0];
    const second = (await post(2)).body.cases[0];
    expect(second.case_id).toBe(first.case_id);
    expect(second.properties.cases).toBe('2');
    expect((await call(app, 'POST', 'case/custom/nope/', {})).status).toBe(404);
  });
});
