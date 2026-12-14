import { describe, it, expect } from 'vitest';
import { createSystemServer } from '../src/server.js';
import inform from '../src/systems/inform/plugin.js';
import { exampleJpg } from '../src/systems/shared/attachments.js';

const config = { port: 0 };

describe('inform', () => {
  it('lists forms as a plain array (Ona has no envelope)', async () => {
    const { app } = await createSystemServer(inform, config, { logLevel: 'silent' });
    const res = await app.inject({ method: 'GET', url: '/api/v1/forms' });
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(Array.isArray(body)).toBe(true);
    expect(body.length).toBeGreaterThan(0);
    expect(body[0].formid).toBe(6225);
    await app.close();
  });

  it('lists submissions for a form', async () => {
    const { app } = await createSystemServer(inform, config, { logLevel: 'silent' });
    const res = await app.inject({ method: 'GET', url: '/api/v1/data/6225' });
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(Array.isArray(body)).toBe(true);
    expect(body.length).toBeGreaterThan(0);
    await app.close();
  });

  it('fetches a single submission by id', async () => {
    const { app } = await createSystemServer(inform, config, { logLevel: 'silent' });
    const res = await app.inject({ method: 'GET', url: '/api/v1/data/6225/7783155' });
    expect(res.statusCode).toBe(200);
    expect(res.json()._id).toBe(7783155);
    await app.close();
  });

  it('404s for an unknown attachment', async () => {
    const { app } = await createSystemServer(inform, config, { logLevel: 'silent' });
    const res = await app.inject({ method: 'GET', url: '/api/v1/media/does-not-exist' });
    expect(res.statusCode).toBe(404);
    await app.close();
  });

  it('fetches attachment metadata', async () => {
    const { app } = await createSystemServer(inform, config, { logLevel: 'silent' });
    const res = await app.inject({ method: 'GET', url: '/api/v1/media/621985' });
    expect(res.statusCode).toBe(200);
    expect(res.json().filename).toBe('photo.jpg');
    await app.close();
  });

  it('downloadAttachment: files/:id redirects to storage bytes', async () => {
    const { app } = await createSystemServer(inform, config, { logLevel: 'silent' });

    // GET files/:id redirects (302) with a location header pointing at the bytes.
    const meta = await app.inject({ method: 'GET', url: '/api/v1/files/621985?filename=photo.jpg' });
    expect(meta.statusCode).toBe(302);
    const location = meta.headers['location'] as string;
    expect(location).toBeTruthy();
    expect(location).toContain('/storage/621985');

    // The bytes route returns the real JPEG, byte-for-byte.
    const storagePath = new URL(location).pathname;
    const bytes = await app.inject({ method: 'GET', url: storagePath });
    expect(bytes.statusCode).toBe(200);
    expect(bytes.headers['content-type']).toContain('image/jpeg');
    expect(Buffer.compare(bytes.rawPayload, exampleJpg.bytes())).toBe(0);
    await app.close();
  });

  it('the /storage bytes route is reachable without auth (pre-signed URL)', async () => {
    // autoAuth: false drives the real enforcement path; /storage is exempt.
    const { app } = await createSystemServer(inform, config, {
      logLevel: 'silent',
      autoAuth: false,
    });
    // A normal API path still 401s without credentials...
    const gated = await app.inject({ method: 'GET', url: '/api/v1/forms' });
    expect(gated.statusCode).toBe(401);
    // ...but the storage bytes are reachable unauthenticated.
    const open = await app.inject({ method: 'GET', url: '/storage/621985' });
    expect(open.statusCode).toBe(200);
    expect(Buffer.compare(open.rawPayload, exampleJpg.bytes())).toBe(0);
    await app.close();
  });

  it('lists attachments, filtered by submission', async () => {
    const { app } = await createSystemServer(inform, config, { logLevel: 'silent' });
    const mine = await app.inject({ method: 'GET', url: '/api/v1/media?instance=7783155' });
    expect(mine.statusCode).toBe(200);
    expect(mine.json().map((m: any) => m.id)).toEqual([621985]);
    expect(mine.json()[0].download_url).toContain('/api/v1/files/621985?filename=photo.jpg');
    const none = await app.inject({ method: 'GET', url: '/api/v1/media?instance=7783156' });
    expect(none.json()).toEqual([]);
    await app.close();
  });

  it('lists, adds and removes submission labels', async () => {
    const { app } = await createSystemServer(inform, config, { logLevel: 'silent' });
    const url = '/api/v1/data/6225/7783155/labels';
    expect((await app.inject({ method: 'GET', url })).json()).toEqual(['verified']);
    const add = await app.inject({ method: 'POST', url, payload: { tags: 'follow-up, synced, verified' } });
    expect(add.statusCode).toBe(201);
    expect(add.json()).toEqual(['verified', 'follow-up', 'synced']);
    // The tags show on the submission itself.
    expect((await app.inject({ method: 'GET', url: '/api/v1/data/6225/7783155' })).json()._tags).toContain('synced');
    const nothing = await app.inject({ method: 'POST', url, payload: {} });
    expect(nothing.statusCode).toBe(200);
    const del = await app.inject({ method: 'DELETE', url: `${url}/follow-up` });
    expect(del.statusCode).toBe(200);
    expect(del.json()).toEqual(['verified', 'synced']);
    const absent = await app.inject({ method: 'DELETE', url: `${url}/follow-up` });
    expect(absent.statusCode).toBe(202);
    const wrongForm = await app.inject({ method: 'GET', url: '/api/v1/data/1/7783155/labels' });
    expect(wrongForm.statusCode).toBe(404);
    await app.close();
  });

  it('computes a form bounding box as [min_lng, min_lat, max_lng, max_lat]', async () => {
    const { app, store } = await createSystemServer(inform, config, { logLevel: 'silent' });
    const res = await app.inject({ method: 'GET', url: '/api/v1/forms/6225/bbox' });
    expect(res.json()).toEqual({ bbox: [-13.2317, 7.9552, -11.7383, 8.4657] });
    for (const s of store.list('submissions')) store.replace('submissions', String(s._id), { ...s, _geolocation: [null, null] });
    const empty = await app.inject({ method: 'GET', url: '/api/v1/forms/6225/bbox' });
    expect(empty.json()).toEqual({ bbox: null });
    expect((await app.inject({ method: 'GET', url: '/api/v1/forms/1/bbox' })).statusCode).toBe(404);
    await app.close();
  });

  it('counts submissions grouped by a field; group is required', async () => {
    const { app } = await createSystemServer(inform, config, { logLevel: 'silent' });
    const res = await app.inject({ method: 'GET', url: '/api/v1/stats/submissions/6225?group=district' });
    expect(res.json()).toEqual([
      { count: 1, district: 'Western Area' },
      { count: 1, district: 'Bo' },
    ]);
    const byDay = await app.inject({ method: 'GET', url: '/api/v1/stats/submissions/6225?group=_submission_time&name=day' });
    expect(byDay.json()).toEqual([{ count: 2, day: new Date().toISOString().slice(0, 10) }]);
    const missing = await app.inject({ method: 'GET', url: '/api/v1/stats/submissions/6225' });
    expect(missing.statusCode).toBe(400);
    await app.close();
  });
});
