import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { parse } from 'yaml';
import { createSystemServer } from '../src/server.js';
import openfn from '../src/systems/openfn/plugin.js';
import { ID, OWNER } from '../src/systems/openfn/seed.js';

describe('openfn', () => {
  let app: FastifyInstance;
  beforeEach(async () => ({ app } = await createSystemServer(openfn, { port: 0 }, { logLevel: 'silent' })));
  afterEach(() => app.close());

  const call = async (method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE', path: string, payload?: unknown): Promise<{ status: number; body: any }> => {
    const res = await app.inject({ method, url: `/api/${path}`, ...(payload === undefined ? {} : { payload: payload as object }) });
    return { status: res.statusCode, body: res.body && String(res.headers['content-type']).includes('json') ? res.json() : res.body };
  };
  const names = (body: any): string[] => body.data.map((r: any) => r.attributes.name);
  const errors = (body: any): string[] => (body.errors ?? []).map((e: any) => `${e.pointer ?? e.parameter ?? e.path} ${e.code}`);
  const P = `projects/${ID.project}`;

  it('lists jobs as a paged JSON:API document, whose links lead to the rest', async () => {
    const first = (await call('GET', 'jobs?page_size=3')).body;
    expect(first.data[0]).toMatchObject({ type: 'jobs', id: ID.jobFetch, attributes: { name: 'Fetch patients' } });
    expect(first.links).toMatchObject({ prev: null, next: expect.stringContaining('page=2') });
    const next = new URL(first.links.next);
    const second = (await app.inject({ method: 'GET', url: next.pathname + next.search })).json();
    expect([second.data.length, second.links.next]).toEqual([2, null]);
    expect(names((await call('GET', `${P}/jobs`)).body)).not.toContain('Say hello');
    expect(names((await call('GET', `jobs?project_id=${ID.projectSandbox}`)).body)).toEqual(['Say hello']);
    expect((await call('POST', 'jobs', { name: 'x' })).status).toBe(404); // jobs are read-only
  });

  it('answers 403 for an unknown record named on its own, and 404 or 400 inside a project', async () => {
    const other = ID.jobFetch.replace(/1/g, '0');
    for (const path of ['jobs/nope', `runs/${other}`, `workflows/${other}`, `work_orders/${other}`, `credentials/${other}`, `projects/${other}`, `projects/${other}/runs`]) {
      expect((await call('GET', path)).body, path).toMatchObject({ status: 403, code: 'forbidden' });
    }
    expect((await call('GET', `${P}/jobs/${other}`)).body).toEqual({ type: 'about:blank', status: 404, title: 'Not Found', code: 'not_found', detail: 'Not found.' });
    expect((await call('GET', `${P}/jobs/${ID.jobSandbox}`)).status).toBe(404); // it is in the other project
    expect((await call('GET', `${P}/jobs/nope`)).body).toMatchObject({ code: 'invalid_parameter', errors: [{ path: 'id', code: 'type' }] });
  });

  it('filters runs, work orders and log lines, reporting every filter it cannot read', async () => {
    const runs = (await call('GET', `runs?state=failed,started&workflow_id=${ID.workflow}`)).body;
    expect(runs.data.map((r: any) => r.id)).toEqual([ID.runRunning, ID.runFailed]);
    expect(runs.meta).toEqual({ total_entries: 2, total_pages: 1, page_number: 1, page_size: 10 });
    expect(runs.links.self).toContain('state=failed%2Cstarted');
    expect((await call('GET', `work_orders?id=${ID.workOrderOk},${ID.workOrderFailed}`)).body.meta.total_entries).toBe(2);
    expect((await call('GET', `runs?inserted_after=${new Date(Date.now() - 3_600_000).toISOString()}`)).body.meta.total_entries).toBe(2);
    expect((await call('GET', `log_lines?run_id=${ID.runFailed}&level=error`)).body.data[1].attributes).toMatchObject({ source: 'ADA', message: expect.stringContaining('E1083') });
    const bad = await call('GET', 'runs?state=broken&workflow_id=x&inserted_after=yesterday');
    expect([bad.status, errors(bad.body).sort()]).toEqual([400, ['inserted_after type', 'state not_allowed', 'workflow_id type']]);
  });

  describe('workflows', () => {
    const valid = () => ({
      name: 'Reminders',
      triggers: [{ id: 't', type: 'webhook', enabled: true }],
      jobs: [{ id: 'a', name: 'A', body: 'fn(s => s);' }, { id: 'b', name: 'B', body: 'fn(s => s);' }],
      edges: [{ source_trigger_id: 't', target_job_id: 'a', condition_type: 'always' }, { source_job_id: 'a', target_job_id: 'b', condition_type: 'on_job_success' }] as any[],
    });
    const create = (body: unknown) => call('POST', `${P}/workflows`, body);

    it('creates one, replacing the ids that joined its parts', async () => {
      const { status, body: { workflow: w } } = await create(valid());
      expect(status).toBe(201);
      expect(w.jobs[0]).toMatchObject({ name: 'A', adaptor: '@openfn/language-common@latest', project_credential_id: null });
      expect(w.edges.map((e: any) => e.target_job_id)).toEqual(w.jobs.map((j: any) => j.id));
      expect(w.edges[0].source_trigger_id).toBe(w.triggers[0].id);
      expect(w.triggers[0]).toMatchObject({ webhook_reply: 'before_start', cron_expression: null });
      expect((await call('GET', `jobs/${w.jobs[1].id}`)).body.data.attributes.name).toBe('B');
    });

    it('says where each problem is', async () => {
      const w = valid();
      w.jobs[1] = { id: 'b', name: '', body: 'x' };
      w.edges.push({ source_job_id: 'b', target_job_id: 'a', condition_type: 'sometimes' });
      const { status, body } = await create({ ...w, name: 'Register patients' });
      expect([status, body.code]).toEqual([422, 'invalid']);
      expect(errors(body)).toEqual(['#/name taken', '#/jobs/1/name required', '#/edges/2/condition_type not_allowed', '#/edges/2/target_job_id cycle']);
      expect(errors((await create({ ...valid(), edges: [] })).body)).toEqual(['#/edges missing_trigger_edge']);
      expect(errors((await create({ ...valid(), jobs: [{ ...valid().jobs[0], adaptor: 'not an adaptor' }, valid().jobs[1]] })).body)).toEqual(['#/jobs/0/adaptor format']);
      expect((await create([])).body).toMatchObject({ status: 400, code: 'malformed' });
    });

    it('changes what is sent: a list replaces the stored one, but a trigger cannot be dropped', async () => {
      const path = `${P}/workflows/${ID.workflow}`;
      const paused = (await call('PUT', path, { triggers: [{ id: ID.trigger, enabled: false }] })).body.workflow;
      expect(paused).toMatchObject({ name: 'Register patients', triggers: [{ id: ID.trigger, type: 'webhook', enabled: false }] });
      expect(paused.jobs).toHaveLength(3);
      const kept = paused.jobs.slice(0, 2);
      const trimmed = (await call('PATCH', path, { jobs: kept })).body.workflow;
      expect([trimmed.jobs.length, trimmed.edges.length]).toEqual([2, 2]); // the alert job's edge went with it
      expect(errors((await call('PATCH', path, { triggers: [] })).body)).toContain('#/triggers trigger_removed');
      expect(errors((await call('PATCH', path, { id: ID.jobFetch })).body)).toEqual(['#/id mismatch']);
    });
  });

  it('creates and replaces a project under an id you choose', async () => {
    const id = 'd1d1d1d1-d1d1-4d1d-8d1d-d1d1d1d1d1d1';
    const members = [{ email: OWNER, role: 'owner' }];
    expect(errors((await call('PUT', `projects/${id}`, { name: 'My Project', owner: 'x' })).body)).toEqual(['#/owner unknown_key', '#/name format', '#/members one_owner']);
    expect(await call('PUT', `projects/${id}`, { name: 'my-project', members })).toMatchObject({ status: 201, body: { data: { attributes: { name: 'my-project', members } } } });
    expect(await call('PUT', `projects/${id}`, { name: 'renamed' })).toMatchObject({ status: 200, body: { data: { attributes: { name: 'renamed', members } } } });
    expect(errors((await call('PUT', `projects/${id}`, { name: 'health-data-pipeline' })).body)).toEqual(['#/name taken']);
  });

  it('round-trips a project through a provisioning document, and exports YAML', async () => {
    const doc = (await call('GET', `provision/${ID.project}`)).body.data;
    expect(doc.workflows.map((w: any) => w.name)).toEqual(['Register patients', 'Nightly stock report']);
    expect(doc.workflows[0].triggers[0]).toEqual({ id: ID.trigger, type: 'webhook', enabled: true, webhook_reply: 'before_start' });
    doc.workflows[0].jobs[0].body = 'fn(state => state);';
    doc.workflows[1] = { id: ID.workflowReport, delete: true };
    const { id, name, description, workflows } = doc;
    const res = await call('POST', 'provision', { id, name, description, workflows });
    expect(res.status).toBe(201);
    expect(res.body.data.workflows.map((w: any) => w.jobs[0].body)).toEqual(['fn(state => state);']);
    expect((await call('GET', `${P}/workflows`)).body.workflows).toHaveLength(1);

    expect(errors((await call('POST', 'provision', { id, name, workflows: [null], collections: [null] })).body)).toContain('#/workflows/0/id required');

    const yaml = parse((await call('GET', `provision/yaml?id=${ID.project}`)).body);
    expect(yaml.workflows['Register-patients'].jobs['Sync-to-DHIS2'].credential).toBe(`${OWNER}-DHIS2-production`);
    expect(Object.keys(yaml.workflows['Register-patients'].edges)).toContain('Sync-to-DHIS2->Alert-the-data-team');
    expect((await call('GET', 'provision/yaml')).body).toMatchObject({ code: 'invalid_parameter', errors: [{ parameter: 'id', code: 'required' }] });
  });

  it('keeps credentials without ever returning a secret', async () => {
    const made = await call('POST', 'credentials', {
      name: 'Twilio', schema: 'twilio', credential_bodies: [{ name: 'main', body: { authToken: 'hush' } }], project_credentials: [{ project_id: ID.project }],
    });
    expect(made).toMatchObject({ status: 201, body: { credential: { schema: '@openfn/language-twilio', user_id: ID.user, projects: [{ name: 'health-data-pipeline' }] }, errors: {} } });
    expect(JSON.stringify(made.body)).not.toContain('hush');
    expect((await call('GET', `${P}/credentials`)).body.credentials.map((c: any) => c.name)).toEqual(['DHIS2 production', 'Twilio']);
    expect(errors((await call('POST', 'credentials', { name: 'Twilio' })).body)).toEqual(['#/name taken', '#/schema required']);
    expect(errors((await call('PUT', `credentials/${ID.credential}`, { name: 'DHIS2', credential_bodies: [] })).body)).toEqual(['#/credential_bodies one_body']);
    expect((await call('DELETE', `credentials/${ID.credential}`)).body).toMatchObject({ status: 409, code: 'in_use' });
    expect((await call('DELETE', `credentials/${ID.credentialSpare}`)).status).toBe(204);
  });

  it('creates and renames a collection', async () => {
    const path = `${P}/collections/c1c1c1c1-c1c1-4c1c-8c1c-c1c1c1c1c1c1`;
    expect((await call('PUT', path, { name: 'ids' })).status).toBe(201);
    expect(await call('PUT', path, { name: 'patient-ids' })).toMatchObject({ status: 200, body: { data: { name: 'patient-ids', project_id: ID.project } } });
    expect(errors((await call('PUT', path, { name: 'Patient IDs' })).body)).toEqual(['#/name format']);
    expect((await call('PUT', `projects/${ID.projectSandbox}/collections/${ID.collection}`, { name: 'x' })).body.code).toBe('id_taken');
  });

  it('manages users', async () => {
    const user = { email: 'New@example.org', password: 'a long passphrase', first_name: 'N', last_name: 'U' };
    const made = await call('POST', 'users', user);
    expect(made).toMatchObject({ status: 201, body: { data: { type: 'users', attributes: { email: 'new@example.org', role: 'user' } } } });
    expect(errors((await call('POST', 'users', { ...user, password: 'short', last_name: '', age: 3 })).body).sort()).toEqual(['#/age unknown_key', '#/email taken', '#/last_name required', '#/password too_short']);
    expect((await call('GET', `users?email=${OWNER.toUpperCase()}`)).body.data).toHaveLength(1);
    expect(errors((await call('PATCH', `users/${ID.userEditor}`, { email: 'x@example.org' })).body)).toEqual(['#/email unknown_key']);
    expect((await call('GET', `users/${ID.project}`)).status).toBe(404);
  });

  it('exchanges a service account assertion for a token, form-encoded only', async () => {
    const form = { grant_type: 'client_credentials', client_assertion_type: 'urn:ietf:params:oauth:client-assertion-type:jwt-bearer', client_assertion: 'a.b.c', scope: 'users:read' };
    const send = (body: Record<string, string>) => app.inject({
      method: 'POST', url: '/api/oauth/token', headers: { 'content-type': 'application/x-www-form-urlencoded' }, payload: new URLSearchParams(body).toString(),
    });
    expect((await send(form)).json()).toMatchObject({ token_type: 'Bearer', expires_in: 300, scope: 'users:read' });
    expect((await send({ ...form, scope: 'everything' })).json().error).toBe('invalid_scope');
    expect((await send({ ...form, client_assertion: 'nope' })).statusCode).toBe(401);
    expect((await call('POST', 'oauth/token', form)).body.error).toBe('invalid_request');
  });
});
