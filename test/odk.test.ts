import { describe, it, expect } from 'vitest';
import { createSystemServer } from '../src/server.js';
import odk from '../src/systems/odk/plugin.js';
import { examplePng } from '../src/systems/shared/attachments.js';

const config = { port: 0 };

describe('odk (ODK Central)', () => {
  it('POST /v1/sessions returns a token', async () => {
    const { app } = await createSystemServer(odk, config, { logLevel: 'silent' });
    const res = await app.inject({ method: 'POST', url: '/v1/sessions', payload: { email: 'a@b.org', password: 'x' } });
    expect(res.statusCode).toBe(200);
    expect(typeof res.json().token).toBe('string');
    await app.close();
  });

  it('lists projects and forms with representative shapes', async () => {
    const { app } = await createSystemServer(odk, config, { logLevel: 'silent' });
    const projects = await app.inject({ method: 'GET', url: '/v1/projects' });
    expect(projects.json().length).toBe(1);
    const project = projects.json()[0];
    expect(typeof project.description).toBe('string');
    expect(typeof project.forms).toBe('number');

    const forms = await app.inject({ method: 'GET', url: '/v1/projects/1/forms' });
    expect(forms.json().length).toBe(3);
    const form = forms.json()[0];
    // hash is a required MD5 string in ODK — never null.
    expect(form.hash).toMatch(/^[0-9a-f]{32}$/);
    expect(form.reviewStates).toMatchObject({ received: expect.any(Number) });
    await app.close();
  });

  it('returns submissions in an OData envelope', async () => {
    const { app } = await createSystemServer(odk, config, { logLevel: 'silent' });
    const res = await app.inject({
      method: 'GET',
      url: '/v1/projects/1/forms/household-survey.svc/Submissions',
    });
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(Array.isArray(body.value)).toBe(true);
    expect(body.value.length).toBe(2);
    const row = body.value[0];
    expect(row.__id).toBeTruthy();
    expect(row._formId).toBeUndefined(); // internal field stripped
    // Every real OData row carries meta.instanceID and a full __system block.
    expect(row.meta.instanceID).toBe(row.__id);
    expect(row.__system.submissionDate).toBeTruthy();
    expect(row.__system).toHaveProperty('updatedAt');
    expect(row.__system).toHaveProperty('formVersion');
    await app.close();
  });

  it('lists and downloads a submission attachment', async () => {
    const { app } = await createSystemServer(odk, config, { logLevel: 'silent' });
    const base = '/v1/projects/1/forms/household-survey/submissions/uuid:sub-0001/attachments';

    const list = await app.inject({ method: 'GET', url: base });
    expect(list.statusCode).toBe(200);
    expect(list.json()).toEqual([{ name: 'example.png', exists: true }]);

    const dl = await app.inject({ method: 'GET', url: `${base}/example.png` });
    expect(dl.statusCode).toBe(200);
    expect(dl.headers['content-type']).toContain('image/png');
    // Raw bytes match the fixture; the adaptor base64-encodes them via parseAs.
    expect(Buffer.compare(dl.rawPayload, examplePng.bytes())).toBe(0);

    const missing = await app.inject({ method: 'GET', url: `${base}/nope.png` });
    expect(missing.statusCode).toBe(404);
    await app.close();
  });

  it('surfaces attachment counts in __system for a submission with media', async () => {
    const { app } = await createSystemServer(odk, config, { logLevel: 'silent' });
    const res = await app.inject({
      method: 'GET',
      url: '/v1/projects/1/forms/household-survey.svc/Submissions',
    });
    const withPhoto = res.json().value.find((r: any) => r.__id === 'uuid:sub-0001');
    expect(withPhoto.__system.attachmentsPresent).toBe(1);
    expect(withPhoto.__system.attachmentsExpected).toBe(1);
    expect(withPhoto.photo).toBe('example.png');
    await app.close();
  });

  it('sends null fields as null on REST resources, as Central\'s serializer does', async () => {
    const { app } = await createSystemServer(odk, config, { logLevel: 'silent' });
    // Frame.forApi() copies every readable column with ramda's pick, which keeps nulls.
    const project = (await app.inject({ method: 'GET', url: '/v1/projects' })).json()[0];
    expect(project).toMatchObject({ keyId: null, updatedAt: null, deletedAt: null });
    const submission = (await app.inject({ method: 'GET', url: '/v1/projects/1/forms/household-survey/submissions/uuid:sub-0001' })).json();
    expect(submission).toMatchObject({ updatedAt: null, reviewState: null, currentVersion: { instanceName: null } });
    const fields = (await app.inject({ method: 'GET', url: '/v1/projects/1/forms/household-survey/fields' })).json();
    expect(fields[0]).toEqual({ path: '/meta', name: 'meta', type: 'structure', binary: null, selectMultiple: null });
    await app.close();
  });

  it('comments on a submission and lists the comment back', async () => {
    const { app } = await createSystemServer(odk, config, { logLevel: 'silent' });
    const base = '/v1/projects/1/forms/household-survey/submissions/uuid:sub-0001/comments';
    const res = await app.inject({ method: 'POST', url: base, payload: { body: 'Checked.' } });
    expect(res.statusCode).toBe(200);
    const created = res.json();
    expect(created.body).toBe('Checked.');
    expect(typeof created.actorId).toBe('number');
    // The mock's own bookkeeping key never reaches the response.
    expect(created._instanceId).toBeUndefined();

    const list = await app.inject({ method: 'GET', url: base });
    expect(list.json().map((c: any) => c.body)).toEqual(['Checked.']);
    await app.close();
  });

  it('rejects a comment with no body, and 404s for an unknown submission', async () => {
    const { app } = await createSystemServer(odk, config, { logLevel: 'silent' });
    const base = '/v1/projects/1/forms/household-survey/submissions/uuid:sub-0001/comments';
    const bad = await app.inject({ method: 'POST', url: base, payload: {} });
    expect(bad.statusCode).toBe(400);
    const missing = await app.inject({
      method: 'POST',
      url: '/v1/projects/1/forms/household-survey/submissions/uuid:nope/comments',
      payload: { body: 'hi' },
    });
    expect(missing.statusCode).toBe(404);
    await app.close();
  });

  /** One server for the test, with a JSON request helper. */
  const start = async () => {
    const { app } = await createSystemServer(odk, config, { logLevel: 'silent' });
    const call = async (method: 'GET' | 'POST' | 'PATCH' | 'DELETE', url: string, payload?: any, headers: Record<string, string> = {}) => {
      const res = await app.inject({ method, url, headers, ...(payload === undefined ? {} : { payload }) });
      let json: any;
      try {
        json = res.json();
      } catch {
        json = undefined;
      }
      return { status: res.statusCode, json, text: res.body };
    };
    return { app, call };
  };
  const survey = '/v1/projects/1/forms/household-survey';
  const patients = '/v1/projects/1/datasets/patients';
  const musu = 'a1f3c1de-0b52-4c7e-9d3a-5f0e6b7c8d01';

  it('filters, counts and pages submissions as OData', async () => {
    const { app, call } = await start();
    const ids = async (query: string) => (await call('GET', `${survey}.svc/Submissions?${query}`)).json.value.map((r: any) => r.__id);
    const since = encodeURIComponent('2023-02-01T12:00:00.000Z');
    expect(await ids(`$filter=__system/submissionDate gt ${since}`)).toEqual(['uuid:sub-0002']);
    expect(await ids(`$filter=$root/Submissions/__system/submissionDate gt ${since}`)).toEqual(['uuid:sub-0002']);
    expect(await ids("$filter=not (__id eq 'uuid:sub-0002') and __system/reviewState eq null")).toEqual(['uuid:sub-0001']);
    expect(await ids('$filter=year(__system/submissionDate) lt 2023')).toEqual([]);
    expect(await ids('$orderby=__system/submissionDate asc')).toEqual(['uuid:sub-0001', 'uuid:sub-0002']);

    const first = (await call('GET', `${survey}.svc/Submissions?$top=1&$count=true`)).json;
    expect(first['@odata.count']).toBe(2);
    const rest = (await call('GET', new URL(first['@odata.nextLink']).pathname + new URL(first['@odata.nextLink']).search)).json;
    expect([...first.value, ...rest.value].map((r: any) => r.__id)).toEqual(['uuid:sub-0002', 'uuid:sub-0001']);
    expect('@odata.nextLink' in rest).toBe(false);

    // A form field is not filterable on the real server either.
    const bad = await call('GET', `${survey}.svc/Submissions?$filter=district eq 'Bo'`);
    expect([bad.status, bad.json.code]).toEqual([501, 501.5]);
    expect((await call('GET', `${survey}.svc/Submissions?$filter=__id eq`)).json.code).toBe(400.18);
    await app.close();
  });

  it('sets a review state, and refuses one Central does not know', async () => {
    const { app, call } = await start();
    const approved = await call('PATCH', `${survey}/submissions/uuid:sub-0001`, { reviewState: 'approved' });
    expect(approved.json.reviewState).toBe('approved');
    expect((await call('GET', `${survey}.svc/Submissions?$filter=__system/reviewState eq 'approved'`)).json.value).toHaveLength(1);
    expect((await call('PATCH', `${survey}/submissions/uuid:sub-0001`, { reviewState: 'ok' })).status).toBe(400);
    // The submission belongs to another form.
    expect((await call('PATCH', '/v1/projects/1/forms/clinic-visit/submissions/uuid:sub-0001', {})).status).toBe(404);
    await app.close();
  });

  it('creates a submission from its XML, once', async () => {
    const { app, call } = await start();
    const xml = (id: string, form = 'household-survey') =>
      `<data id="${form}" version="1"><meta><instanceID>${id}</instanceID></meta><head_name>A &amp; B</head_name><household_size>3</household_size></data>`;
    const post = (body: string) => call('POST', `${survey}/submissions`, body, { 'content-type': 'text/xml' });
    expect((await post(xml('uuid:new-1'))).json.instanceId).toBe('uuid:new-1');
    const row = (await call('GET', `${survey}.svc/Submissions?$filter=__id eq 'uuid:new-1'`)).json.value[0];
    expect(row).toMatchObject({ head_name: 'A & B', household_size: 3, district: null });
    expect((await post(xml('uuid:new-1'))).status).toBe(409);
    expect((await post(xml('uuid:new-2', 'clinic-visit'))).json.code).toBe(400.8);
    await call('PATCH', survey, { state: 'closed' });
    expect((await post(xml('uuid:new-3'))).json.code).toBe(409.2);
    await app.close();
  });

  it('hides a deleted submission until it is restored', async () => {
    const { app, call } = await start();
    const url = `${survey}/submissions/uuid:sub-0002`;
    expect((await call('DELETE', url)).json).toEqual({ success: true });
    expect((await call('GET', url)).status).toBe(404);
    expect((await call('GET', `${survey}.svc/Submissions`)).json.value).toHaveLength(1);
    expect((await call('GET', `${survey}.svc/Submissions?$filter=__system/deletedAt ne null`)).json.value).toHaveLength(1);
    await call('POST', `${url}/restore`);
    expect((await call('GET', url)).status).toBe(200);
    await app.close();
  });

  it('versions an Entity, and guards against a stale update', async () => {
    const { app, call } = await start();
    const url = `${patients}/entities/${musu}`;
    const stale = await call('PATCH', `${url}?baseVersion=1`, { data: { status: 'well' } });
    expect([stale.status, stale.json.code, stale.json.details]).toEqual([409, 409.15, { current: '2', provided: '1' }]);
    expect((await call('PATCH', url, { data: { status: 'well' } })).status).toBe(409);
    const saved = await call('PATCH', `${url}?baseVersion=2`, { data: { status: 'well' } });
    expect(saved.json.currentVersion).toMatchObject({ version: 3, baseVersion: 2, data: { name: 'Musu Koroma', status: 'well' }, dataReceived: { status: 'well' } });
    expect((await call('PATCH', `${url}?force=true`, { label: 'Musu K.' })).json.currentVersion.label).toBe('Musu K.');
    expect((await call('GET', `${url}/diffs`)).json).toEqual([
      [{ old: 'enrolled', new: 'ill', propertyName: 'status' }],
      [{ old: 'ill', new: 'well', propertyName: 'status' }],
      [{ old: 'Musu Koroma (34)', new: 'Musu K.', propertyName: 'label' }],
    ]);
    await app.close();
  });

  it('refuses an Entity Central would refuse', async () => {
    const { app, call } = await start();
    const code = async (body: any) => (await call('POST', `${patients}/entities`, body)).json.code;
    expect(await code({ data: { name: 'x' } })).toBe(400.2);
    expect(await code({ label: 'x', data: { age: 3 } })).toBe(400.11);
    expect(await code({ label: 'x', data: { nope: 'y' } })).toBe(400.28);
    expect(await code({ label: 'x', uuid: 'not-a-uuid' })).toBe(400.11);
    expect(await code({ label: 'x', uuid: musu })).toBe(409.3);
    expect(await code({ label: 'x', village: 'y' })).toBe(400.31);
    await call('DELETE', `${patients}/entities/${musu}`);
    expect(await code({ label: 'x', uuid: musu })).toBe(409.19);
    await app.close();
  });

  it('applies a bulk Entity write completely or not at all', async () => {
    const { app, call } = await start();
    const count = async () => (await call('GET', `${patients}/entities`)).json.length;
    const bulk = (body: any) => call('POST', `${patients}/entities`, body);
    const good = { label: 'New', data: { name: 'New' } };
    expect((await bulk({ entities: [good, { data: {} }], source: { name: 'x' } })).status).toBe(400);
    expect((await bulk({ entities: [good], updates: [{ uuid: '00000000-0000-4000-8000-000000000000', label: 'x' }], source: { name: 'x' } })).json.code).toBe(404.12);
    expect((await bulk({ entities: [good] })).json.code).toBe(400.2);
    expect(await count()).toBe(2);
    expect((await bulk({ entities: [good], updates: [{ uuid: musu, data: { status: 'well' } }], source: { name: 'emr.json', size: 1 } })).json).toEqual({ success: true });
    expect(await count()).toBe(3);
    expect((await call('GET', `${patients}/entities/${musu}`)).json.currentVersion.data.status).toBe('well');
    await app.close();
  });

  it('lists Entities with their data only through OData', async () => {
    const { app, call } = await start();
    expect((await call('GET', `${patients}/entities`)).json[0].currentVersion.data).toBeUndefined();
    const feed = (await call('GET', `${patients}.svc/Entities?$filter=__system/updatedAt ne null&$select=label,status`)).json;
    expect(feed.value).toEqual([{ label: 'Musu Koroma (34)', status: 'ill' }]);
    expect((await call('GET', `${patients}.svc/Entities?$select=nope`)).json.code).toBe(400.23);
    await app.close();
  });

  it('manages app users and extended metadata', async () => {
    const { app, call } = await start();
    const made = await call('POST', '/v1/projects/1/app-users', { displayName: 'CHW - Bo 02' });
    expect(made.json).toMatchObject({ type: 'field_key', projectId: 1, displayName: 'CHW - Bo 02' });
    expect(made.json.token).toHaveLength(64);
    const listed = await call('GET', '/v1/projects/1/app-users', undefined, { 'x-extended-metadata': 'true' });
    expect(listed.json).toHaveLength(3);
    expect(listed.json[0].createdBy.displayName).toBe('fieldworker');
    expect((await call('POST', '/v1/projects/1/app-users', {})).json.code).toBe(400.2);
    await app.close();
  });
});
