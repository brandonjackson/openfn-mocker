import { describe, it, expect, afterAll } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { createSystemServer } from '../src/server.js';
import kobotoolbox from '../src/systems/kobotoolbox/plugin.js';
import { examplePng } from '../src/systems/shared/attachments.js';

const config = { port: 0, baseURL: 'http://localhost:4016' };
const ASSET_UID = 'aHousehold01Q1';

const apps: FastifyInstance[] = [];
async function server() {
  const { app, store } = await createSystemServer(kobotoolbox, config, { logLevel: 'silent' });
  apps.push(app);
  return { app, store };
}

afterAll(async () => {
  await Promise.all(apps.map((a) => a.close()));
});

describe('kobotoolbox (DRF-style envelopes)', () => {
  it('GET /api/v2/assets/ returns seed assets in { count, next, previous, results }', async () => {
    const { app } = await server();
    const res = await app.inject({ method: 'GET', url: '/api/v2/assets/?format=json' });
    expect(res.statusCode).toBe(200);
    const body = res.json();
    // 3 deployed surveys + 1 draft.
    expect(body.count).toBe(4);
    expect(body.next).toBeNull();
    expect(body.previous).toBeNull();
    expect(Array.isArray(body.results)).toBe(true);
    const asset = body.results.find((a: any) => a.uid === ASSET_UID);
    expect(asset).toBeTruthy();
    expect(asset.asset_type).toBe('survey');
    expect(asset.deployment__active).toBe(true);
    expect(asset.has_deployment).toBe(true);
    expect(asset.url).toContain(`/api/v2/assets/${ASSET_UID}/`);
    // Live submission count reflects seeded submissions.
    expect(asset.deployment__submission_count).toBe(5);
    // Full Asset serializer fields a real /assets/ response returns.
    expect(asset.kind).toBe('asset');
    expect(asset.deployment_status).toBe('deployed');
    // KPI's openrosa backend link set; a draft has none.
    expect(Object.keys(asset.deployment__data_download_links).sort()).toEqual(
      ['csv', 'csv_legacy', 'xls', 'xls_legacy', 'zip_legacy']
    );
    const draft = body.results.find((a: any) => a.uid === 'aMarketPrice04');
    expect(draft.has_deployment).toBe(false);
    expect(draft.deployment__data_download_links).toEqual({});
    expect(asset.data).toBe(`${asset.url}data/`);
    expect(asset.owner).toContain('/api/v2/users/');
    expect(Array.isArray(asset.summary.columns)).toBe(true);
    expect(asset.summary.columns).toContain('household_head_name');
    expect(asset.deployment__last_submission_time).toBeTruthy();
    expect(typeof asset.version_id).toBe('string');
  });

  it('GET /api/v2/assets/:uid/ returns a single asset', async () => {
    const { app } = await server();
    const res = await app.inject({ method: 'GET', url: `/api/v2/assets/${ASSET_UID}/` });
    expect(res.statusCode).toBe(200);
    expect(res.json().uid).toBe(ASSET_UID);
  });

  it('GET unknown asset returns 404 with DRF detail', async () => {
    const { app } = await server();
    const res = await app.inject({ method: 'GET', url: '/api/v2/assets/aNope/' });
    expect(res.statusCode).toBe(404);
    expect(res.json().detail).toBe('Not found.');
  });

  it('GET /api/v2/assets/:uid/data/ returns submissions in DRF envelope', async () => {
    const { app } = await server();
    const res = await app.inject({ method: 'GET', url: `/api/v2/assets/${ASSET_UID}/data/` });
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.count).toBe(5);
    expect(Array.isArray(body.results)).toBe(true);
    expect(body.results.length).toBe(5);
    // Every submission belongs to this asset and has an integer _id.
    for (const s of body.results) {
      expect(s._xform_id_string).toBe(ASSET_UID);
      expect(Number.isInteger(s._id)).toBe(true);
    }
    // Standard Kobo submission metadata is present.
    const first = body.results[0];
    expect(first['meta/instanceID']).toBe(`uuid:${first._uuid}`);
    expect(first._status).toBe('submitted_via_web');
    expect(Array.isArray(first._attachments)).toBe(true);
    expect(Array.isArray(first._geolocation)).toBe(true);
    expect(first).toHaveProperty('__version__');
  });

  it('supports ?start=&limit= pagination with next link', async () => {
    const { app } = await server();
    const res = await app.inject({
      method: 'GET',
      url: `/api/v2/assets/${ASSET_UID}/data/?start=0&limit=2`,
    });
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.count).toBe(5);
    expect(body.results.length).toBe(2);
    expect(body.next).toContain('start=2');
    expect(body.previous).toBeNull();
  });

  it('GET single submission via /data/:id/', async () => {
    const { app } = await server();
    const listRes = await app.inject({ method: 'GET', url: `/api/v2/assets/${ASSET_UID}/data/` });
    const first = listRes.json().results[0];
    const res = await app.inject({
      method: 'GET',
      url: `/api/v2/assets/${ASSET_UID}/data/${first._id}/`,
    });
    expect(res.statusCode).toBe(200);
    expect(res.json()._id).toBe(first._id);
  });

  it('duplicating a submission assigns a new _id and is readable back', async () => {
    const { app } = await server();
    const dupRes = await app.inject({
      method: 'POST',
      url: `/api/v2/assets/${ASSET_UID}/data/12001/duplicate/`,
    });
    expect(dupRes.statusCode).toBe(200);
    const copy = dupRes.json();
    expect(Number.isInteger(copy._id)).toBe(true);
    expect(copy._id).not.toBe(12001);
    expect(typeof copy._uuid).toBe('string');
    // The copy points back at the submission it was made from, and carries its
    // survey answers but not its media.
    expect(copy['meta/deprecatedID']).toContain('uuid:');
    expect(copy._attachments).toEqual([]);

    // Read back via the single-submission endpoint.
    const readRes = await app.inject({
      method: 'GET',
      url: `/api/v2/assets/${ASSET_UID}/data/${copy._id}/`,
    });
    expect(readRes.statusCode).toBe(200);
    expect(readRes.json()._xform_id_string).toBe(ASSET_UID);

    // Count now reflects the copy (5 -> 6) on both the data list and the asset.
    const dataRes = await app.inject({ method: 'GET', url: `/api/v2/assets/${ASSET_UID}/data/` });
    expect(dataRes.json().count).toBe(6);
    const assetRes = await app.inject({ method: 'GET', url: `/api/v2/assets/${ASSET_UID}/` });
    expect(assetRes.json().deployment__submission_count).toBe(6);
  });

  it('404s when duplicating a submission that is not on this asset', async () => {
    const { app } = await server();
    const res = await app.inject({
      method: 'POST',
      url: `/api/v2/assets/aClinicVisit02/data/12001/duplicate/`,
    });
    expect(res.statusCode).toBe(404);
    expect(res.json().detail).toBe('Not found.');
  });

  it('every submission attachment carries its uid and base file name', async () => {
    const { app } = await server();
    const res = await app.inject({ method: 'GET', url: `/api/v2/assets/${ASSET_UID}/data/` });
    const withMedia = res.json().results.filter((r: any) => r._attachments.length);
    expect(withMedia.length).toBeGreaterThan(0);
    for (const sub of withMedia) {
      for (const att of sub._attachments) {
        expect(att.uid).toMatch(/^att/);
        expect(att.media_file_basename).toBe('example.png');
        expect(att.filename).toContain(att.media_file_basename);
      }
    }
  });

  it('getForms: ?asset_type=survey filters the asset list', async () => {
    const { app } = await server();
    const res = await app.inject({
      method: 'GET',
      url: '/api/v2/assets/?format=json&asset_type=survey',
    });
    expect(res.statusCode).toBe(200);
    expect(res.json().count).toBe(4);
    const none = await app.inject({
      method: 'GET',
      url: '/api/v2/assets/?asset_type=question',
    });
    expect(none.json().count).toBe(0);
  });

  it('tolerates the double-slashed paths the adaptor emits', async () => {
    const { app } = await server();
    const res = await app.inject({
      method: 'GET',
      url: `/api/v2//assets/${ASSET_UID}/data//?format=json`,
    });
    expect(res.statusCode).toBe(200);
    expect(res.json().count).toBe(5);
  });

  it('getDeploymentInfo: GET /api/v2/assets/:uid/deployment/', async () => {
    const { app } = await server();
    const res = await app.inject({
      method: 'GET',
      url: `/api/v2/assets/${ASSET_UID}/deployment/`,
    });
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.active).toBe(true);
    expect(body.submission_count).toBe(5);
    expect(body.identifier).toContain(`/api/v2/assets/${ASSET_UID}/`);
    // DeploymentResponse embeds the full Asset object (required field).
    expect(body.asset.uid).toBe(ASSET_UID);
    expect(body.asset.kind).toBe('asset');
    expect(body.backend).toBe('openrosa');
  });

  it('getSubmissions: ?query= (Mongo filter) and ?sort= work', async () => {
    const { app } = await server();
    const query = encodeURIComponent(JSON.stringify({ water_source: 'borehole' }));
    const res = await app.inject({
      method: 'GET',
      url: `/api/v2/assets/${ASSET_UID}/data/?query=${query}`,
    });
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.results.every((s: any) => s.water_source === 'borehole')).toBe(true);

    const sort = encodeURIComponent(JSON.stringify({ household_size: -1 }));
    const sorted = await app.inject({
      method: 'GET',
      url: `/api/v2/assets/${ASSET_UID}/data/?sort=${sort}`,
    });
    const sizes = sorted.json().results.map((s: any) => s.household_size);
    expect(sizes).toEqual([...sizes].sort((a: number, b: number) => b - a));
  });

  it('http.* create/update/delete asset round-trips', async () => {
    const { app } = await server();
    const create = await app.inject({
      method: 'POST',
      url: '/api/v2/assets/',
      payload: { name: 'New Survey', asset_type: 'survey' },
    });
    expect(create.statusCode).toBe(201);
    const uid = create.json().uid;
    expect(typeof uid).toBe('string');

    // A draft has no deployment yet.
    const none = await app.inject({ method: 'GET', url: `/api/v2/assets/${uid}/deployment/` });
    expect(none.statusCode).toBe(404);
    const early = await app.inject({
      method: 'PATCH',
      url: `/api/v2/assets/${uid}/deployment/`,
      payload: { active: false },
    });
    expect(early.statusCode).toBe(405);

    // Deploy it (active as asked), then confirm deployment info flips active.
    const deploy = await app.inject({
      method: 'POST',
      url: `/api/v2/assets/${uid}/deployment/`,
      payload: { active: true },
    });
    expect(deploy.statusCode).toBe(200);
    expect(deploy.json().active).toBe(true);
    expect(deploy.json().asset.deployment_status).toBe('deployed');

    // A second POST is refused: KPI wants PATCH for an existing deployment.
    const again = await app.inject({
      method: 'POST',
      url: `/api/v2/assets/${uid}/deployment/`,
      payload: { active: true },
    });
    expect(again.statusCode).toBe(405);

    // PATCH { active: false } archives it.
    const archive = await app.inject({
      method: 'PATCH',
      url: `/api/v2/assets/${uid}/deployment/`,
      payload: { active: false },
    });
    expect(archive.statusCode).toBe(200);
    expect(archive.json().active).toBe(false);
    expect(archive.json().asset.deployment_status).toBe('archived');

    // PUT needs asset_type, and keeps the fields it does not send.
    const badPut = await app.inject({
      method: 'PUT',
      url: `/api/v2/assets/${uid}/`,
      payload: { name: 'No type' },
    });
    expect(badPut.statusCode).toBe(400);
    const put = await app.inject({
      method: 'PUT',
      url: `/api/v2/assets/${uid}/`,
      payload: { name: 'Put Survey', asset_type: 'survey' },
    });
    expect(put.statusCode).toBe(200);
    expect(put.json().name).toBe('Put Survey');
    expect(put.json().has_deployment).toBe(true);

    const patch = await app.inject({
      method: 'PATCH',
      url: `/api/v2/assets/${uid}/`,
      payload: { name: 'Renamed Survey' },
    });
    expect(patch.json().name).toBe('Renamed Survey');

    const del = await app.inject({ method: 'DELETE', url: `/api/v2/assets/${uid}/` });
    expect(del.statusCode).toBe(204);
  });

  it('bulk PATCH updates submissions by id', async () => {
    const { app } = await server();
    const list = await app.inject({ method: 'GET', url: `/api/v2/assets/${ASSET_UID}/data/` });
    const ids = list.json().results.slice(0, 2).map((s: any) => s._id);
    const res = await app.inject({
      method: 'PATCH',
      url: `/api/v2/assets/${ASSET_UID}/data/bulk/`,
      payload: { payload: { submission_ids: ids, data: { reviewed: true, 'meta/instanceID': 'x' } } },
    });
    expect(res.statusCode).toBe(200);
    expect(res.json().successes).toBe(2);
    expect(res.json().results).toHaveLength(2);
    expect(res.json().results[0].status_code).toBe(201);

    // KPI reads everything from `payload`; a bare body is a 400.
    const bare = await app.inject({
      method: 'PATCH',
      url: `/api/v2/assets/${ASSET_UID}/data/bulk/`,
      payload: { submission_ids: ids, data: { reviewed: true } },
    });
    expect(bare.statusCode).toBe(400);

    const check = await app.inject({
      method: 'GET',
      url: `/api/v2/assets/${ASSET_UID}/data/${ids[0]}/`,
    });
    expect(check.json().reviewed).toBe(true);
    // The edit is a new instance: new instanceID, old one kept as deprecatedID,
    // and the protected meta/ key in the edit was ignored.
    const before = list.json().results[0];
    expect(check.json()['meta/instanceID']).not.toBe(before['meta/instanceID']);
    expect(check.json()['meta/instanceID']).not.toBe('x');
    expect(check.json()['meta/deprecatedID']).toBe(before['meta/instanceID']);
    expect(check.json()['meta/rootUuid']).toBe(before['meta/rootUuid']);
  });

  it('surfaces a submission attachment and downloads its bytes', async () => {
    const { app } = await server();
    // The first Household Survey submission carries a media attachment in
    // _attachments, with a download_url pointing at the v2 attachment endpoint.
    const sub = await app.inject({
      method: 'GET',
      url: `/api/v2/assets/${ASSET_UID}/data/12001/`,
    });
    expect(sub.statusCode).toBe(200);
    const attachments = sub.json()._attachments;
    expect(Array.isArray(attachments)).toBe(true);
    expect(attachments).toHaveLength(1);
    expect(attachments[0].mimetype).toBe('image/png');
    expect(attachments[0].id).toBe(300001);

    const dl = await app.inject({
      method: 'GET',
      url: `/api/v2/assets/${ASSET_UID}/data/12001/attachments/300001/`,
    });
    expect(dl.statusCode).toBe(200);
    expect(dl.headers['content-type']).toContain('image/png');
    // Raw bytes match the fixture; the adaptor base64-encodes them via parseAs.
    expect(Buffer.compare(dl.rawPayload, examplePng.bytes())).toBe(0);

    const missing = await app.inject({
      method: 'GET',
      url: `/api/v2/assets/${ASSET_UID}/data/12001/attachments/999999/`,
    });
    expect(missing.statusCode).toBe(404);
  });
});

describe('kobotoolbox project routes', () => {
  const A = `/api/v2/assets/${ASSET_UID}`;
  async function client() {
    const { app } = await server();
    return async (method: any, url: string, payload?: any) => {
      const res = await app.inject({ method, url, payload });
      let body: any = res.body;
      try {
        body = res.json();
      } catch {
        /* CSV, or no body */
      }
      return { status: res.statusCode, body, headers: res.headers };
    };
  }

  it('reviews submissions, and finds them again by review status', async () => {
    const call = await client();
    const query = encodeURIComponent(JSON.stringify({ '_validation_status.uid': 'validation_status_approved' }));
    const approved = async () => (await call('GET', `${A}/data/?query=${query}`)).body.results.map((r: any) => r._id);
    expect(await approved()).toEqual([12001]);

    const one = await call('PATCH', `${A}/data/12002/validation_status/`, { 'validation_status.uid': 'validation_status_approved' });
    expect(one.body).toMatchObject({ uid: 'validation_status_approved', label: 'Approved' });
    expect(Number.isInteger(one.body.timestamp)).toBe(true);

    const many = await call('PATCH', `${A}/data/validation_statuses/`, {
      payload: { submission_ids: [12003, 12004], 'validation_status.uid': 'validation_status_approved' },
    });
    expect(many.body.detail).toBe('2 submissions have been updated');
    expect(await approved()).toEqual([12001, 12002, 12003, 12004]);

    expect((await call('PATCH', `${A}/data/12002/validation_status/`, { 'validation_status.uid': 'nope' })).status).toBe(400);
    expect((await call('DELETE', `${A}/data/12002/validation_status/`)).status).toBe(204);
    expect((await call('GET', `${A}/data/12002/validation_status/`)).body).toEqual({});
  });

  it('bulk actions refuse a batch with a foreign id, and need confirm to touch everything', async () => {
    const call = await client();
    // 12006 belongs to the clinic form.
    expect((await call('DELETE', `${A}/data/bulk/`, { payload: { submission_ids: [12001, 12006] } })).status).toBe(400);
    expect((await call('DELETE', `${A}/data/bulk/`, { payload: {} })).status).toBe(400);
    expect((await call('GET', `${A}/data/`)).body.count).toBe(5);
    expect((await call('DELETE', `${A}/data/bulk/`, { payload: { query: { district: 'Bo' } } })).body.detail).toBe('3 submissions have been deleted');
    expect((await call('DELETE', `${A}/data/bulk/`, { payload: { confirm: true } })).body.detail).toBe('2 submissions have been deleted');
  });

  it('registers a REST Service, validates it, and retries failed deliveries', async () => {
    const call = await client();
    const made = await call('POST', `${A}/hooks/`, { name: 'n', endpoint: 'https://example.org/i/1', uid: 'mine' });
    expect(made.status).toBe(201);
    expect(made.body.uid).not.toBe('mine');
    expect(made.body).toMatchObject({ active: true, export_type: 'json', success_count: 0 });
    expect((await call('POST', `${A}/hooks/`, { name: 'n', endpoint: 'http://example.org' })).body).toEqual({ endpoint: ['Unsecured endpoint is not allowed'] });
    expect((await call('POST', `${A}/hooks/`, { endpoint: 'https://example.org' })).status).toBe(400);

    const hook = `${A}/hooks/hOpenFnIntake`;
    expect((await call('GET', `${hook}/`)).body).toMatchObject({ success_count: 1, failed_count: 2 });
    expect((await call('GET', `${hook}/logs/?status=0`)).body.count).toBe(2);
    expect((await call('PATCH', `${hook}/logs/hlFailed02/retry/`)).body).toEqual({ detail: 'OK', status_code: 200 });
    expect((await call('PATCH', `${hook}/logs/hlFailed02/retry/`)).status).toBe(400);
    expect((await call('PATCH', `${hook}/retry/`)).body.pending_uids).toEqual(['hlFailed03']);
    expect((await call('PATCH', `${hook}/retry/`)).status).toBe(304);
    // A hook is only reachable through its own form.
    expect((await call('GET', '/api/v2/assets/aClinicVisit02/hooks/hOpenFnIntake/')).status).toBe(404);
  });

  it('exports: created, then complete, and the link serves the CSV', async () => {
    const call = await client();
    const settings = {
      type: 'csv', lang: '_xml', group_sep: '/', multiple_select: 'both', hierarchy_in_labels: false,
      fields_from_all_versions: true, fields: ['household_head_name', 'district'], query: { district: 'Bo' },
    };
    const made = await call('POST', `${A}/exports/`, settings);
    expect(made.status).toBe(201);
    expect(made.body).toMatchObject({ status: 'created', result: null });
    const done = (await call('GET', `${A}/exports/${made.body.uid}/`)).body;
    expect(done.status).toBe('complete');
    const file = await call('GET', new URL(done.result).pathname);
    expect(String(file.body).trim().split('\n')).toEqual([
      '"household_head_name";"district"', '"Jane Doe";"Bo"', '"John Smith";"Bo"', '"Fatmata Bangura";"Bo"',
    ]);
    expect((await call('POST', `${A}/exports/`, { type: 'csv' })).status).toBe(400);

    const now = await call('GET', `${A}/export-settings/esWeeklyCsv/data/?format=csv`);
    expect(now.status).toBe(302);
    expect((await call('GET', new URL(String(now.headers.location)).pathname)).body).toContain('"_submission_time"');
    expect((await call('GET', `${A}/export-settings/esWeeklyCsv/data/?format=pdf`)).status).toBe(400);
  });

  it('sharing grants what a permission implies, and revokes what depends on it', async () => {
    const call = await client();
    const held = async (user: string) =>
      (await call('GET', `${A}/permission-assignments/`)).body
        .filter((p: any) => p.user.endsWith(`/${user}/`))
        .map((p: any) => p.permission.split('/').at(-2))
        .sort();
    const user = 'http://localhost:4016/api/v2/users/clinicteam/';
    const perm = (c: string) => `http://localhost:4016/api/v2/permissions/${c}/`;
    const made = await call('POST', `${A}/permission-assignments/`, { user, permission: perm('change_submissions') });
    expect(made.status).toBe(201);
    expect(await held('clinicteam')).toEqual(['add_submissions', 'change_submissions', 'view_asset', 'view_submissions']);

    const view = (await call('GET', `${A}/permission-assignments/`)).body
      .find((p: any) => p.user === user && p.permission === perm('view_submissions'));
    expect((await call('DELETE', new URL(view.url).pathname)).status).toBe(204);
    expect(await held('clinicteam')).toEqual(['add_submissions', 'view_asset']);

    // A bulk assignment is the whole list; the owner is never on it.
    await call('POST', `${A}/permission-assignments/bulk/`, [{ user, permission: perm('view_asset') }]);
    expect(await held('clinicteam')).toEqual(['view_asset']);
    expect(await held('supervisor')).toEqual([]);
    expect(await held('fieldteam')).toContain('manage_asset');
    expect((await call('DELETE', `${A}/permission-assignments/bulk/`, { username: 'fieldteam' })).status).toBe(409);
  });

  it('a content change makes an undeployed version, and shows in the history', async () => {
    const call = await client();
    await call('PATCH', `${A}/`, { content: JSON.stringify({ survey: [{ type: 'text', name: 'village', label: 'Village' }] }) });
    const versions = (await call('GET', `${A}/versions/`)).body.results;
    expect(versions.map((v: any) => v.version_number)).toEqual(['1.1', '1']);
    expect(versions[0].date_deployed).toBe(false);
    expect((await call('GET', `${A}/content/`)).body.data.survey[0]).toMatchObject({ $autoname: 'village', label: ['Village'] });
    await call('PATCH', `${A}/deployment/`, { version_id: versions[0].uid });
    expect((await call('GET', `${A}/versions/`)).body.results[0].version_number).toBe('2');
    const history = (await call('GET', `${A}/history/`)).body.results.map((h: any) => h.action);
    expect(history.slice(0, 2)).toEqual(['redeploy', 'update-content']);
  });

  it('media files take a data URL, once per file name', async () => {
    const call = await client();
    const body = {
      file_type: 'form_media', description: 'default', metadata: { filename: 'districts.csv' },
      base64Encoded: `data:text/csv;base64,${Buffer.from('name\nbo\n').toString('base64')}`,
    };
    const made = await call('POST', `${A}/files/`, body);
    expect(made.status).toBe(201);
    const file = await call('GET', new URL(made.body.content).pathname);
    expect(file.body).toBe('name\nbo\n');
    expect(file.headers['content-type']).toContain('text/csv');
    expect((await call('POST', `${A}/files/`, body)).status).toBe(400);
    expect((await call('POST', `${A}/files/`, { ...body, metadata: { filename: 'b.csv' }, base64Encoded: 'bmFtZQ==' })).status).toBe(400);
  });

  it('counts, asset search and bulk archive', async () => {
    const call = await client();
    expect((await call('GET', `${A}/counts/?days=36500`)).body).toEqual({ daily_submission_counts: { '2024-01-15': 5 }, total_submission_count: 5 });
    expect((await call('GET', '/api/v2/assets/aMarketPrice04/counts/')).status).toBe(404);
    const found = await call('GET', '/api/v2/assets/?q=asset_type:survey AND tags__name:health');
    expect(found.body.results.map((a: any) => a.uid)).toEqual(['aClinicVisit02']);
    expect((await call('GET', '/api/v2/assets/?limit=1')).body.next).toContain('start=1');
    const res = await call('POST', '/api/v2/assets/bulk/', { payload: { asset_uids: [ASSET_UID], action: 'archive' } });
    expect(res.body.detail).toBe('1 project has been archived');
    expect((await call('GET', `${A}/deployment/`)).body.active).toBe(false);
  });
});
