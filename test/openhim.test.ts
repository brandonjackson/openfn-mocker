import { describe, it, expect } from 'vitest';
import { createSystemServer } from '../src/server.js';
import openhim from '../src/systems/openhim/plugin.js';

const config = { port: 0 };
const CHANNEL_CHW = '6368616e2d63687700000000';
const CLIENT_REPORTER = '636c69656e742d7265700000';
const TXN_1 = '74786e2d3100000000000000';

const basic = (user: string) => `Basic ${Buffer.from(`${user}:secret`).toString('base64')}`;

describe('openhim', () => {
  it('lists channels as a bare array', async () => {
    const { app } = await createSystemServer(openhim, config, { logLevel: 'silent' });
    const res = await app.inject({ method: 'GET', url: '/channels' });
    expect(res.statusCode).toBe(200);
    expect(Array.isArray(res.json())).toBe(true);
    expect(res.json().length).toBe(4);
    await app.close();
  });

  it('creates a client with 201 and a text confirmation, as core does', async () => {
    const { app } = await createSystemServer(openhim, config, { logLevel: 'silent' });
    const res = await app.inject({
      method: 'POST',
      url: '/clients',
      payload: { clientID: 'newclient', name: 'New Client', roles: ['x'] },
    });
    expect(res.statusCode).toBe(201);
    expect(res.headers['content-type']).toMatch(/^text\/plain/);
    expect(res.body).toBe('Client successfully created');
    const list = await app.inject({ method: 'GET', url: '/clients' });
    const created = list.json().find((c: any) => c.clientID === 'newclient');
    expect(created._id).toMatch(/^[0-9a-f]{24}$/);
    await app.close();
  });

  it('PUT merges into the stored doc and has no PATCH route', async () => {
    const { app } = await createSystemServer(openhim, config, { logLevel: 'silent' });
    const put = await app.inject({ method: 'PUT', url: `/clients/${CLIENT_REPORTER}`, payload: { roles: ['fhir'] } });
    expect(put.statusCode).toBe(200);
    expect(put.body).toBe('Successfully updated client.');
    const read = await app.inject({ method: 'GET', url: `/clients/${CLIENT_REPORTER}` });
    expect(read.json()).toMatchObject({ clientID: 'reporter', name: 'Facility Reporter', roles: ['fhir'] });
    const patch = await app.inject({ method: 'PATCH', url: `/clients/${CLIENT_REPORTER}`, payload: {} });
    expect(patch.statusCode).toBe(404);
    await app.close();
  });

  it('deletes a channel and then 404s it with a text message', async () => {
    const { app } = await createSystemServer(openhim, config, { logLevel: 'silent' });
    const del = await app.inject({ method: 'DELETE', url: `/channels/${CHANNEL_CHW}` });
    expect(del.statusCode).toBe(200);
    expect(del.body).toBe('The channel was successfully deleted');
    const missing = await app.inject({ method: 'GET', url: `/channels/${CHANNEL_CHW}` });
    expect(missing.statusCode).toBe(404);
    expect(missing.body).toBe(`We could not find a channel with Id:'${CHANNEL_CHW}'.`);
    await app.close();
  });

  it('builds a rerun task from tids, and lists tasks without their transactions', async () => {
    const { app } = await createSystemServer(openhim, config, { logLevel: 'silent' });
    const res = await app.inject({
      method: 'POST',
      url: '/tasks',
      headers: { authorization: basic('ops@example.org') },
      payload: { tids: [TXN_1], batchSize: 2, paused: true },
    });
    expect(res.statusCode).toBe(201);
    const id = res.body.match(/^User ops@example\.org created task with id ([0-9a-f]{24})$/)?.[1];
    expect(id).toBeTruthy();
    const task = (await app.inject({ method: 'GET', url: `/tasks/${id}` })).json();
    expect(task).toMatchObject({
      status: 'Paused',
      user: 'ops@example.org',
      batchSize: 2,
      remainingTransactions: 1,
      totalTransactions: 1,
      transactions: [{ tid: TXN_1, tstatus: 'Queued' }],
    });
    const list = (await app.inject({ method: 'GET', url: '/tasks' })).json();
    expect(list.every((t: any) => t.transactions === undefined)).toBe(true);
    await app.close();
  });

  it('reads transactions and 404s unknown ids', async () => {
    const { app } = await createSystemServer(openhim, config, { logLevel: 'silent' });
    const list = await app.inject({ method: 'GET', url: '/transactions' });
    expect(list.json().length).toBe(4);
    const one = await app.inject({ method: 'GET', url: `/transactions/${TXN_1}` });
    expect(one.json().status).toBe('Successful');
    const missing = await app.inject({ method: 'GET', url: '/transactions/nope' });
    expect(missing.statusCode).toBe(404);
    await app.close();
  });

  it('accepts a CHW encounter', async () => {
    const { app } = await createSystemServer(openhim, config, { logLevel: 'silent' });
    const res = await app.inject({
      method: 'POST',
      url: '/chw/encounter',
      payload: { patient: 'Jane Doe', observations: [{ code: 'temp', value: 37 }] },
    });
    expect(res.statusCode).toBe(201);
    expect(res.json().receivedAt).toBeTruthy();
    await app.close();
  });

  const open = async () => {
    const { app } = await createSystemServer(openhim, config, { logLevel: 'silent' });
    const call = (method: 'GET' | 'POST' | 'PUT' | 'DELETE', url: string, payload?: any) => app.inject({ method, url, payload });
    return { app, call };
  };
  const CHANNEL_DHIS2 = '6368616e2d64686973320000';

  it('filters, pages and trims transactions as core does', async () => {
    const { app, call } = await open();
    const find = async (filters: object, extra = '') =>
      (await call('GET', `/transactions?filters=${encodeURIComponent(JSON.stringify(filters))}${extra}`)).json();
    const [failed, ...others] = await find({ status: 'Failed' });
    expect(others).toEqual([]);
    expect(failed.response).toMatchObject({ status: 503 });
    expect(failed.response.body).toBeUndefined();
    expect((await find({ 'response.status': '5xx' }, '&filterRepresentation=full'))[0].response.body).toBe('Service Unavailable');
    expect(await find({ 'request.path': 'DHIS2' })).toHaveLength(2);
    expect(await find({ properties: { test: null } })).toHaveLength(1);
    expect(await find({ 'request.timestamp': JSON.stringify({ $gte: '2024-03-02T00:00Z' }) })).toHaveLength(2);
    expect(await find({}, '&filterRepresentation=bulkrerun')).toEqual({ count: 4 });
    const paged = (await call('GET', '/transactions?filterLimit=1&filterPage=1')).json();
    expect(paged.map((x: any) => x.request.timestamp)).toEqual(['2024-03-02T08:00:00.000Z']);
    expect((await call('GET', '/transactions?filters=nope')).statusCode).toBe(500);
    await app.close();
  });

  it('queues a bulk rerun of what the filters match', async () => {
    const { app, call } = await open();
    const res = await call('POST', '/bulkrerun', { filters: { status: 'Failed' }, batchSize: 3, pauseQueue: true });
    expect(res.json()).toEqual({ success: true, message: 'Tasks created for bulk rerun of transactions' });
    const task = (await call('GET', '/tasks')).json().at(-1);
    expect(task).toMatchObject({ status: 'Paused', totalTransactions: 1, batchSize: 3 });
    await call('POST', '/bulkrerun', { filters: { status: 'Processing' } });
    expect((await call('GET', '/tasks')).json()).toHaveLength(3);
    await app.close();
  });

  it('adds up metrics overall, per channel and per day', async () => {
    const { app, call } = await open();
    const march = 'startDate=2024-03-01T00:00:00Z&endDate=2024-03-31T00:00:00Z';
    const [all, ...rest] = (await call('GET', `/metrics?${march}`)).json();
    expect(rest).toEqual([]);
    expect(all).toMatchObject({ total: 3, successful: 2, failed: 1, minResp: 1000, maxResp: 10000, _id: { channelID: null } });
    expect(all.timestamp).toBeUndefined();
    const channels = (await call('GET', `/metrics/channels?${march}`)).json();
    expect(channels.map((m: any) => m.total).sort()).toEqual([1, 2]);
    const days = (await call('GET', `/metrics/timeseries/day?${march}`)).json();
    expect(days.map((m: any) => [m.timestamp, m.total])).toEqual([['2024-03-01T00:00:00.000Z', 1], ['2024-03-02T00:00:00.000Z', 2]]);
    // Saturday 2 March 2024, in the ninth week.
    expect(days[1]).toMatchObject({ avgResp: 6000, _id: { day: 6, week: 9, month: 2, year: 2024 } });
    expect((await call('GET', '/metrics')).statusCode).toBe(400);
    expect((await call('GET', `/metrics/channels/nope?${march}`)).statusCode).toBe(401);
    await app.close();
  });

  it('manages roles by name and keeps them apart from client ids', async () => {
    const { app, call } = await open();
    expect((await call('POST', '/roles', { name: 'chw' })).statusCode).toBe(409);
    expect((await call('POST', '/roles', {})).statusCode).toBe(400);
    expect((await call('POST', '/roles', { name: 'auditor' })).statusCode).toBe(201);
    expect((await call('PUT', '/roles/auditor', { name: 'operator' })).statusCode).toBe(400);
    expect((await call('PUT', '/roles/auditor', { name: 'inspector' })).body).toBe('Successfully updated role');
    expect((await call('GET', '/roles/auditor')).statusCode).toBe(404);
    expect((await call('GET', '/roles/inspector')).json().name).toBe('inspector');
    expect((await call('DELETE', '/roles/inspector')).statusCode).toBe(200);
    expect((await call('DELETE', '/roles/inspector')).statusCode).toBe(404);
    await app.close();
  });

  it('refuses to delete a contact group that an alert notifies', async () => {
    const { app, call } = await open();
    const linked = await call('DELETE', '/groups/6772702d6f70730000000000');
    expect(linked.statusCode).toBe(409);
    expect(linked.json().map((c: any) => c.name)).toEqual(['Nightly Facility Sync']);
    expect((await call('DELETE', '/groups/6772702d70696c6f74000000')).statusCode).toBe(200);
    expect((await call('GET', '/groups')).json()).toHaveLength(1);
    await app.close();
  });

  it('records channel updates in the change history', async () => {
    const { app, call } = await open();
    await call('PUT', `/channels/${CHANNEL_DHIS2}`, { name: 'DHIS2 Reporting', methods: ['POST'] });
    const [latest, ...older] = (await call('GET', `/channels/${CHANNEL_DHIS2}/audits`)).json();
    expect(latest.ops).toEqual([{ op: 'replace', path: '/methods', value: ['POST'] }]);
    expect(older).toHaveLength(2);
    await app.close();
  });

  it('registers, configures and tracks mediators', async () => {
    const { app, call } = await open();
    const urn = 'urn:mediator:test';
    const def = { urn, version: '1.0.0', name: 'Test', endpoints: [{ name: 'e', host: 'h', port: 1 }], configDefs: [{ param: 'token', type: 'password' }, { param: 'size', type: 'number' }], config: { token: 'one', size: 1 } };
    expect((await call('POST', '/mediators', { ...def, version: 'x' })).statusCode).toBe(400);
    expect((await call('POST', '/mediators', { ...def, endpoints: [] })).statusCode).toBe(400);
    expect((await call('POST', '/mediators', def)).statusCode).toBe(201);
    expect((await call('GET', '/heartbeat')).json().mediators[urn]).toBeNull();
    // The same version changes nothing; a newer one updates but keeps the config set.
    await call('POST', '/mediators', { ...def, name: 'Ignored' });
    expect((await call('GET', `/mediators/${urn}`)).json().name).toBe('Test');
    await call('POST', '/mediators', { ...def, version: '1.1.0', name: 'Newer', config: { size: 9 } });
    expect((await call('GET', `/mediators/${urn}`)).json()).toMatchObject({ name: 'Newer', config: { token: '**********', size: 1 } });
    expect((await call('PUT', `/mediators/${urn}/config`, { size: 'big' })).body).toBe('Expected config param size to be a number.');
    expect((await call('PUT', `/mediators/${urn}/config`, { nope: 1 })).statusCode).toBe(400);
    expect((await call('PUT', `/mediators/${urn}/config`, { token: '**********', size: 2 })).statusCode).toBe(200);
    expect((await call('POST', `/mediators/${urn}/heartbeat`, { uptime: 12, config: true })).json()).toEqual({ token: 'one', size: 2 });
    expect((await call('POST', `/mediators/${urn}/heartbeat`, { uptime: 13 })).body).toBe('');
    expect((await call('POST', `/mediators/${urn}/heartbeat`, {})).statusCode).toBe(400);
    expect((await call('GET', '/heartbeat')).json().mediators[urn]).toBe(13);
    await app.close();
  });

  it('installs the channels a mediator ships with', async () => {
    const { app, call } = await open();
    const at = '/mediators/urn:mediator:chw-encounters/channels';
    expect((await call('POST', at, ['Nope'])).statusCode).toBe(400);
    expect((await call('POST', at, ['CHW Referrals'])).statusCode).toBe(201);
    expect((await call('GET', '/channels')).json().map((c: any) => c.name)).toContain('CHW Referrals');
    await app.close();
  });

  it('exports, validates and imports metadata', async () => {
    const { app, call } = await open();
    const [exported] = (await call('GET', '/metadata')).json();
    expect(exported.Channels).toHaveLength(4);
    expect(JSON.stringify(exported)).not.toContain('"_id"');
    const payload = { Clients: [{ clientID: 'chw', name: 'Renamed' }, { clientID: 'emr', name: 'EMR' }, { clientID: 'x' }], Nope: [{}] };
    const statuses = async (url: string) => (await call('POST', url, payload)).json().map((r: any) => r.status);
    expect(await statuses('/metadata/validate')).toEqual(['Conflict', 'Valid', 'Error', 'Error']);
    expect((await call('GET', '/clients')).json()).toHaveLength(3);
    expect(await statuses('/metadata')).toEqual(['Updated', 'Inserted', 'Error', 'Error']);
    expect((await call('GET', '/clients')).json().map((c: any) => c.name)).toEqual(['Renamed', 'Facility Reporter', 'Retired Pilot App', 'EMR']);
    await app.close();
  });

  it('lists audits without participants and finds clients by domain and name', async () => {
    const { app, call } = await open();
    const [latest] = (await call('GET', '/audits?filterLimit=1')).json();
    expect(latest.eventIdentification.eventActionCode).toBe('E');
    expect(latest.activeParticipant).toBeUndefined();
    expect((await call('GET', `/audits/${latest._id}`)).json().activeParticipant).toHaveLength(1);
    const client = (await call('GET', '/clients/domain/chw.example.org')).json();
    expect(client.clientID).toBe('chw');
    expect((await call('GET', `/clients/${client._id}/clientName`)).json()).toEqual({ name: 'CHW Mobile App' });
    expect((await call('GET', `/clients/${client._id}/roles`)).statusCode).toBe(404);
    await app.close();
  });
});
