import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { createSystemServer } from '../src/server.js';
import primero from '../src/systems/primero/plugin.js';
import { ID } from '../src/systems/primero/seed.js';

const config = { port: 0, baseUrl: 'http://localhost:4017' };
let app: FastifyInstance;
beforeEach(async () => { ({ app } = await createSystemServer(primero, config, { logLevel: 'silent' })); });
afterEach(async () => { await app.close(); });

const basic = (user: string) => `Basic ${Buffer.from(`${user}:mock`).toString('base64')}`;
async function call(method: 'GET' | 'POST' | 'PATCH' | 'DELETE', path: string, data?: unknown, user = 'primero') {
  const res = await app.inject({ method, url: `/api/v2${path}`, headers: { authorization: basic(user) }, ...(data === undefined ? {} : { payload: { data } as object }) });
  return { status: res.statusCode, body: res.body && /json/.test(String(res.headers['content-type'])) ? res.json() : res.body, headers: res.headers };
}
const get = (path: string, user?: string) => call('GET', path, undefined, user);
const jane = `/cases/${ID.jane}`, kofi = `/cases/${ID.kofi}`, amina = `/cases/${ID.amina}`;

describe('primero sign-in', () => {
  it('returns no token, only a session cookie', async () => {
    const res = await app.inject({ method: 'POST', url: '/api/v2/tokens', payload: { user: { user_name: 'caseworker1', password: 'mock' } } });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ id: 2, user_name: 'caseworker1', group_permission: 'self' });
    expect(String(res.headers['set-cookie'])).toContain('_app_session=');
  });
  it('refuses a sign-in without credentials, and the "Bearer undefined" that follows from reading a token', async () => {
    expect((await app.inject({ method: 'POST', url: '/api/v2/tokens', payload: {} })).statusCode).toBe(401);
    const res = await app.inject({ method: 'GET', url: '/api/v2/cases', headers: { authorization: 'Bearer undefined' } });
    expect(res.statusCode).toBe(401);
    expect(res.json().error).toContain('basicAuth');
  });
});

describe('primero records', () => {
  it('keeps fields flat, beside id and enabled', async () => {
    const { body } = await get(jane);
    expect(body.data).toMatchObject({ id: ID.jane, enabled: true, name_first: 'Jane', age: 12, flag_count: 1 });
    expect(body.data).not.toHaveProperty('data');
    expect(body.data).not.toHaveProperty('unique_identifier');
  });
  it('drops fields no form has, so a doubly wrapped body creates an empty case', async () => {
    const { status, body } = await call('POST', '/cases', { data: { name_first: 'Lost' }, favourite_colour: 'blue' });
    expect(status).toBe(200);
    expect(body.data.name_first).toBeUndefined();
    const saved = await get(`/cases/${body.data.id}`);
    expect(JSON.stringify(saved.body)).not.toMatch(/Lost|blue/);
  });
  it('checks types and options, naming what was refused', async () => {
    const { status, body } = await call('POST', '/cases', { age: 'ten', sex: 'F', protection_concerns: ['neglect', 'nope'], date_of_birth: '02/06/2011' });
    expect(status).toBe(422);
    expect(body.errors[0]).toMatchObject({ status: 422, resource: '/api/v2/cases', message: 'Invalid Record JSON' });
    expect(body.errors[0].detail.sort()).toEqual(['/age', '/date_of_birth', '/protection_concerns', '/sex']);
  });
  it('answers 204 when the client chose the id, and 409 when it is taken', async () => {
    const id = '11111111-2222-4333-8444-555555555555';
    expect((await call('POST', '/cases', { id, name_first: 'Mine' })).status).toBe(204);
    expect((await get(`/cases/${id}`)).body.data.name_first).toBe('Mine');
    expect((await call('POST', '/cases', { id })).status).toBe(409);
  });
  it('answers an update with what changed, and logs it', async () => {
    const { body } = await call('PATCH', jane, { age: 13, sex: 'female' });
    expect(body.data.age).toBe(13);
    expect(body.data).not.toHaveProperty('sex');
    const history = (await get(`${jane}/record_history?filters[field_names][0]=age`)).body.data;
    expect(history[0]).toMatchObject({ action: 'update', user_name: 'primero', record_changes: [{ age: { from: 12, to: 13 } }] });
  });
  it('merges subforms by unique_id', async () => {
    await call('PATCH', jane, { services_section: [{ unique_id: ID.service, service_implemented: 'implemented' }, { service_type: 'education_service' }] });
    const services = (await get(jane)).body.data.services_section;
    expect(services).toHaveLength(2);
    expect(services[0]).toMatchObject({ service_type: 'psychosocial_service', service_implemented: 'implemented' });
    await call('PATCH', jane, { services_section: [{ unique_id: ID.service, _destroy: true }] });
    expect((await get(jane)).body.data.services_section).toHaveLength(1);
  });
  it('filters on lists, ranges, nulls and indexed values, and ignores what is not a field', async () => {
    const ids = async (q: string) => (await get(`/cases?${q}`)).body.data.map((c: { id: string }) => c.id).sort();
    expect(await ids('age=9..12')).toEqual([ID.jane, ID.kofi].sort());
    expect(await ids('risk_level=low,medium')).toEqual([ID.kofi, ID.samuel].sort());
    expect(await ids('protection_concerns[0]=neglect&protection_concerns[1]=separated')).toEqual([ID.jane, ID.kofi].sort());
    expect(await ids('national_id_no=not_null')).toEqual([ID.jane]);
    expect(await ids('registration_date=2024-02-01..2024-03-31')).toEqual([ID.kofi, ID.amina].sort());
    expect(await ids(`case_id=${ID.jane}`)).toEqual([ID.jane]);
    expect(await ids('remote=true')).toHaveLength(4);
  });
  it('pages, caps per at 1000 and sorts newest first', async () => {
    const { body } = await get('/cases?per=3&page=2');
    expect(body.metadata).toEqual({ total: 4, per: 3, page: 2 });
    expect(body.data[0].id).toBe(ID.jane);
    expect((await get('/cases?per=5000')).body.metadata.per).toBe(1000);
  });
  it('answers 404 for an unknown record', async () => {
    const { status, body } = await get('/cases/nope');
    expect(status).toBe(404);
    expect(body.errors[0]).toMatchObject({ message: 'Not Found', detail: "Couldn't find Child with 'id'=nope" });
  });
  it('disables rather than deletes', async () => {
    expect((await call('DELETE', jane)).body).toEqual({ data: { id: ID.jane } });
    expect((await get(jane)).body.data.enabled).toBe(false);
  });
  it('a new form field becomes writable', async () => {
    await call('PATCH', '/forms/3', { fields: [{ name: 'concern_source', type: 'text_field', display_name: { en: 'Source' } }] });
    expect((await call('PATCH', jane, { concern_source: 'Teacher' })).body.data.concern_source).toBe('Teacher');
  });
});

describe('primero referrals and transfers', () => {
  it('needs consent, or consent_overridden', async () => {
    const refused = await call('POST', `${kofi}/referrals`, { transitioned_to: 'social_worker2' });
    expect(refused.status).toBe(422);
    expect(refused.body.errors[0]).toMatchObject({ message: ['transition.errors.consent'], detail: 'consent' });
    expect((await call('POST', `${kofi}/referrals`, { transitioned_to: 'social_worker2', consent_overridden: true })).status).toBe(200);
  });
  it('needs a recipient who can receive it', async () => {
    const { status, body } = await call('POST', `${jane}/transfers`, { transitioned_to: 'health_worker1' });
    expect(status).toBe(422);
    expect(body.errors[0].detail).toBe('transitioned_to');
  });
  it('closes only an accepted referral, and asks how it went', async () => {
    const path = `${jane}/referrals/${ID.referral}`;
    expect((await call('PATCH', path, { status: 'done', success_status: 'successful' })).body.data.status).toBe('in_progress');
    expect((await call('PATCH', path, { status: 'accepted' })).body.data.status).toBe('accepted');
    expect((await call('PATCH', path, { status: 'done' })).status).toBe(422);
    const done = await call('PATCH', path, { status: 'done', success_status: 'successful', service_implemented: 'implemented' });
    expect(done.body.data).toMatchObject({ status: 'done', record_type: 'case', data: { success_status: 'successful' } });
    expect((await get(jane)).body.data.services_section[0].service_implemented).toBe('implemented');
  });
  it('bulk referral finds no ids in a doubly wrapped body and still answers 200', async () => {
    expect((await call('POST', '/cases/referrals', { data: { ids: [ID.jane], transitioned_to: 'primero_cp' } })).body).toEqual({ data: [] });
    expect((await call('POST', '/cases/referrals', { ids: [ID.jane, ID.amina], transitioned_to: 'primero_cp' })).body.data).toHaveLength(2);
  });
  it('accepting a transfer changes the owner of the case and its incidents', async () => {
    await call('POST', `${amina}/incidents`, { incident_ids: [ID.exploitation] });
    await call('PATCH', `${amina}/transfers/${ID.transfer}`, { status: 'accepted' });
    expect((await get(amina)).body.data).toMatchObject({ owned_by: 'social_worker2', owned_by_agency_id: 'agency-moh', transfer_status: 'accepted' });
    expect((await get(`/incidents/${ID.exploitation}`)).body.data.owned_by).toBe('social_worker2');
  });
  it('accepting a transfer request creates the transfer', async () => {
    await call('PATCH', `${jane}/transfer_requests/${ID.request}`, { status: 'accepted' });
    expect((await get(`${jane}/transfers`)).body.data[0]).toMatchObject({ type: 'Transfer', transitioned_to: 'caseworker2', transitioned_by: 'caseworker1' });
  });
  it('bulk assign needs filters', async () => {
    expect((await call('POST', '/cases/assigns', { transitioned_to: 'caseworker2' })).status).toBe(422);
    await call('POST', '/cases/assigns', { filters: { risk_level: ['high'] }, transitioned_to: 'caseworker2' });
    expect((await get('/cases?owned_by=caseworker2')).body.metadata.total).toBe(3);
  });
});

describe('primero around a case', () => {
  it('fills an incident in from its case without saving it, and links existing ones', async () => {
    expect((await get(`${jane}/incidents/new`)).body.data).toMatchObject({ id: null, age: 12, sex: 'female', incident_case_id: ID.jane, owned_by: 'caseworker1' });
    expect((await call('POST', `${jane}/incidents`, { incident_ids: [ID.exploitation] })).status).toBe(204);
    expect((await get(`${jane}/incidents`)).body.data).toHaveLength(2);
  });
  it('approves an assessment and clears its alert', async () => {
    expect((await call('PATCH', `${kofi}/approvals/assessment`, { approval_status: 'requested' })).body.data.record.approval_status_assessment).toBe('pending');
    expect((await get(`${kofi}/alerts`)).body.data).toHaveLength(1);
    await call('PATCH', `${kofi}/approvals/assessment`, { approval_status: 'approved' });
    expect((await get(`${kofi}/alerts`)).body.data).toHaveLength(0);
    expect((await call('PATCH', `${kofi}/approvals/nonsense`, { approval_status: 'requested' })).status).toBe(404);
    expect((await call('PATCH', `${kofi}/approvals/closure`, { approval_status: 'maybe' })).status).toBe(422);
  });
  it('flags and unflags', async () => {
    expect((await call('PATCH', `${jane}/flags/1`, { unflag_message: 'Done' })).body.data).toMatchObject({ removed: true, unflagged_by: 'primero', record_type: 'cases', record: { flag_count: 0 } });
    expect((await call('POST', `${jane}/flags`, { date: '2026-01-01' })).status).toBe(422);
  });
  it('sends the attachment itself, and refuses a file of the wrong kind', async () => {
    const res = await get(`${jane}/attachments/1`);
    expect(res.headers['content-type']).toBe('image/png');
    expect((await call('POST', `${jane}/attachments`, { field_name: 'photos', attachment_type: 'image', file_name: 'x.png', attachment: 'aGVsbG8=' })).status).toBe(422);
    expect((await call('PATCH', `${jane}/attachments/1`, { file_name: 'y.png' })).body.errors[0].detail).toEqual(['file_name']);
  });
  it('matches a trace to a case', async () => {
    const found = (await get(`/traces/${ID.trace}/potential_matches`)).body.data;
    expect(found.record.type).toBe('trace');
    expect(found.potential_matches[0]).toMatchObject({ likelihood: 'likely', case: { id: ID.kofi } });
    await call('PATCH', `/traces/${ID.trace}`, { matched_case_id: ID.kofi });
    expect((await get(`${kofi}/traces`)).body.data).toHaveLength(1);
  });
  it('opens a case for a family member', async () => {
    const { body } = await call('POST', `/families/${ID.family}/case`, { family_member_id: ID.member });
    expect((await get(`/cases/${body.data.record.id}`)).body.data).toMatchObject({ name_first: 'Mohamed', age: 14, family_id: ID.family, family_number: 'FAM-0042' });
  });
  it('lists the tasks of the user who asks', async () => {
    const tasks = (await get('/tasks')).body;
    expect(tasks.data.map((t: { type: string; overdue: boolean }) => [t.type, t.overdue])).toEqual([['assessment', true], ['case_plan', false]]);
    expect((await get('/tasks', 'caseworker1')).body.data[0].type).toBe('service');
  });
  it('exports to CSV once the job has run', async () => {
    const made = (await call('POST', '/exports', { record_type: 'case', export_format: 'csv', filters: { sex: ['female'] } })).body.data;
    expect(made.status).toBe('job.status.processing');
    const ready = (await get(`/exports/${made.id}`)).body.data;
    const file = (await get(ready.export_file.replace('/api/v2', ''))).body.toString();
    expect(file.trim().split('\n')).toHaveLength(3);
  });
});

describe('primero configuration', () => {
  it('validates, then creates and updates', async () => {
    expect((await call('POST', '/lookups', { name: { fr: 'Ecole' } })).status).toBe(422);
    const made = (await call('POST', '/lookups', { name: { en: 'School Level' }, values: [{ id: 'a', display_text: { en: 'A' } }] })).body.data;
    expect(made).toMatchObject({ unique_id: 'lookup-school-level', locked: false });
    expect((await call('DELETE', '/lookups/2')).status).toBe(422);
    expect((await call('POST', '/agencies', { name: { en: 'X' } })).body.errors[0].detail).toBe('agency_code');
    expect((await call('POST', '/webhooks', { url: 'https://x.test', events: ['case.create'], role_unique_id: 'role-superuser' })).body.errors[0].detail).toBe('events');
  });
  it('shows a location in its hierarchy only when asked', async () => {
    expect((await get('/locations')).body.data[2]).toEqual({ id: 3, code: 'SL0101', type: 'district', disabled: false, name: expect.objectContaining({ en: 'Sierra Leone::Southern Province::Bo' }) });
    expect((await get('/locations?hierarchy=true')).body.data[2]).toMatchObject({ admin_level: 2, hierarchy: ['SL', 'SL01', 'SL0101'] });
  });
  it('filters forms and does not page them', async () => {
    const { body } = await get('/forms?record_type=case&exclude_subforms=true&per=1');
    expect(body.data).toHaveLength(7);
    expect(body).not.toHaveProperty('metadata');
  });
  it('serves the public routes without credentials, and nothing else', async () => {
    await app.close();
    ({ app } = await createSystemServer(primero, config, { logLevel: 'silent', autoAuth: false }));
    const open = (method: 'GET' | 'POST', url: string, payload?: object) => app.inject({ method, url, payload });
    expect((await open('GET', '/api/v2/primero')).statusCode).toBe(200);
    expect((await open('POST', '/api/v2/intakes/hotline', { data: { name: 'Adama', age: 11 } })).json().data).toMatchObject({ status: 'identified', age: 11 });
    expect((await open('GET', '/health')).statusCode).toBe(204);
    expect((await open('GET', '/api/v2/primero_modules')).statusCode).toBe(401);
  });
});
