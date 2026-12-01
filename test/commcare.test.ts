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
    expect(body.meta).toMatchObject({ limit: 20, offset: 0, total_count: 5 });
    expect(body.meta.next).toBeNull();
    expect(body.meta.previous).toBeNull();
    expect(Array.isArray(body.objects)).toBe(true);
    expect(body.objects).toHaveLength(5);
    const first = body.objects[0];
    expect(first.case_id).toBe('case-0001');
    expect(first.case_type).toBe('patient');
    expect(first.closed).toBe(false);
    expect(first.properties.first_name).toBe('Jane');
  });

  it('supports ?type= and ?owner_id= filters', async () => {
    const { app } = await boot();
    const byOwner = await app.inject({
      method: 'GET',
      url: `${CASE_LIST}?owner_id=owner-clinic-002`,
    });
    const body = byOwner.json();
    expect(body.objects.every((c: any) => c.owner_id === 'owner-clinic-002')).toBe(true);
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
    expect(body.meta.total_count).toBe(5);
    expect(typeof body.meta.next).toBe('string');
    expect(body.meta.next).toContain('offset=2');
    expect(body.meta.previous).toBeNull();
  });

  it('GET single case by case_id returns the case object (404 when missing)', async () => {
    const { app } = await boot();
    const ok = await app.inject({ method: 'GET', url: `${CASE_LIST}case-0003/` });
    expect(ok.statusCode).toBe(200);
    expect(ok.json().properties.first_name).toBe('Amina');

    const missing = await app.inject({ method: 'GET', url: `${CASE_LIST}nope-999/` });
    expect(missing.statusCode).toBe(404);
  });

  it('GET form list and single form work', async () => {
    const { app } = await boot();
    const list = await app.inject({ method: 'GET', url: FORM_LIST });
    expect(list.statusCode).toBe(200);
    const body = list.json();
    expect(body.meta.total_count).toBe(3);
    expect(body.objects[0].form.meta.instanceID).toContain('uuid:');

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
    expect(res.headers['content-type']).toContain('text/xml');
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

  it('generic post(): creates a record readable back via the same resource', async () => {
    const { app } = await boot();
    const create = await app.inject({
      method: 'POST',
      url: '/a/test-project/api/v0.5/user/',
      payload: { id: 'user-new-99', username: 'new@test-project.commcarehq.org', first_name: 'New' },
    });
    expect(create.statusCode).toBe(201);
    const list = await app.inject({ method: 'GET', url: '/a/test-project/api/v0.5/user/' });
    expect(list.json().objects.some((u: any) => u.id === 'user-new-99')).toBe(true);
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
      payload: '--xyz\r\nContent-Disposition: form-data; name="file"\r\n\r\ndata\r\n--xyz--',
    });
    expect(xls.statusCode).toBe(200);
    expect(xls.json().code).toBe(200);

    const fixapi = await app.inject({
      method: 'POST',
      url: '/a/test-project/fixtures/fixapi/',
      headers: { 'content-type': 'multipart/form-data; boundary=xyz' },
      payload: '--xyz--',
    });
    expect(fixapi.statusCode).toBe(200);
    expect(fixapi.json().message).toBeTruthy();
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
    expect(next.searchParams.get('case_type')).toBe('patient');
    const second = await app.inject({ method: 'GET', url: next.pathname + next.search });
    expect(second.json().cases.map((c: any) => c.case_id)).toEqual(['case-0003', 'case-0004']);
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
    const { xform_id, case: c } = created.json();
    expect(xform_id).toBeTruthy();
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
        { external_id: 'PAT-0001', properties: { age: '29' } },
        { external_id: 'PAT-0300', case_type: 'patient', case_name: 'Hawa', owner_id: 'o1' },
      ],
    });
    const cases = upsert.json().cases;
    expect(cases[0]).toMatchObject({ case_id: 'case-0001', properties: { age: '29' } });
    expect(cases[1].external_id).toBe('PAT-0300');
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
