import { describe, it, expect } from 'vitest';
import { createSystemServer } from '../src/server.js';
import surveycto from '../src/systems/surveycto/plugin.js';

const config = { port: 0 };

describe('surveycto', () => {
  it('fetches submissions as a bare array', async () => {
    const { app } = await createSystemServer(surveycto, config, { logLevel: 'silent' });
    const res = await app.inject({ method: 'GET', url: '/api/v1/forms/data/wide/json/my_form' });
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(Array.isArray(body)).toBe(true);
    expect(body.length).toBeGreaterThan(0);
    expect(typeof body[0].KEY).toBe('string');
    await app.close();
  });

  it('lists seeded datasets under a { data } envelope, omitting nextCursor on the last page', async () => {
    const { app } = await createSystemServer(surveycto, config, { logLevel: 'silent' });
    const res = await app.inject({ method: 'GET', url: '/api/v2/datasets' });
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(Array.isArray(body.data)).toBe(true);
    expect(body.data.length).toBeGreaterThan(0);
    // The vendor's CursorPaginatedResponse.nextCursor is a non-nullable string,
    // so a null value would fail conformance; the mock omits the key instead.
    expect(body.nextCursor).toBeUndefined();
    await app.close();
  });

  it('creates a dataset (collection POST, id from body)', async () => {
    const { app } = await createSystemServer(surveycto, config, { logLevel: 'silent' });
    const res = await app.inject({
      method: 'POST',
      url: '/api/v2/datasets',
      payload: { id: 'my_dataset', title: 'My Dataset' },
    });
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.id).toBe('my_dataset');
    expect(body.title).toBe('My Dataset');
    await app.close();
  });

  it('updates a dataset by id (item PUT)', async () => {
    const { app } = await createSystemServer(surveycto, config, { logLevel: 'silent' });
    const res = await app.inject({
      method: 'PUT',
      url: '/api/v2/datasets/my_dataset',
      payload: { title: 'Renamed' },
    });
    expect(res.statusCode).toBe(200);
    expect(res.json().id).toBe('my_dataset');
    await app.close();
  });

  it('upserts a dataset row (PATCH record)', async () => {
    const { app } = await createSystemServer(surveycto, config, { logLevel: 'silent' });
    const res = await app.inject({
      method: 'PATCH',
      url: '/api/v2/datasets/my_dataset/record',
      payload: { id: 'r1', name: 'Ada' },
    });
    expect(res.statusCode).toBe(200);
    expect(res.json().successful).toBe(true);
    await app.close();
  });

  it('exports submissions as CSV for fetchSubmissions({ format: "csv" })', async () => {
    const { app } = await createSystemServer(surveycto, config, { logLevel: 'silent' });
    const res = await app.inject({ method: 'GET', url: '/api/v1/forms/data/csv/my_form' });
    expect(res.statusCode).toBe(200);
    expect(res.headers['content-type']).toContain('text/csv');
    const [header, first] = res.body.split('\n');
    expect(header).toBe('"KEY","field_name","age","CompletionDate","SubmissionDate"');
    expect(first.startsWith('"uuid:seed01","Ada","36"')).toBe(true);
    await app.close();
  });

  it('pages dataset records with limit and nextCursor', async () => {
    const { app } = await createSystemServer(surveycto, config, { logLevel: 'silent' });
    const first = (await app.inject({ method: 'GET', url: '/api/v2/datasets/demographics/records?limit=2' })).json();
    expect(first).toMatchObject({ total: 3, limit: 2, nextCursor: 'P002' });
    expect(first.data.map((r: any) => r.recordId)).toEqual(['P001', 'P002']);
    expect(first.data[0]).toEqual({
      recordId: 'P001',
      values: { id: 'P001', name: 'Ada', age: '36', village: 'Kisumu' },
      modifiedAt: '2025-05-26T20:30:55.102Z',
    });

    const last = (
      await app.inject({ method: 'GET', url: '/api/v2/datasets/demographics/records?limit=2&cursor=P002' })
    ).json();
    expect(last.data.map((r: any) => r.recordId)).toEqual(['P003']);
    expect(last.nextCursor).toBeUndefined();

    const bad = await app.inject({ method: 'GET', url: '/api/v2/datasets/demographics/records?limit=5000' });
    expect(bad.statusCode).toBe(400);
    expect(bad.json().error.message).toBe('Invalid limit value. Must be between 1 and 1000.');
    await app.close();
  });

  it('gets one record by ?recordId=, and 404s with the error envelope', async () => {
    const { app } = await createSystemServer(surveycto, config, { logLevel: 'silent' });
    const ok = await app.inject({ method: 'GET', url: '/api/v2/datasets/demographics/record?recordId=P002' });
    expect(ok.json().values.name).toBe('Grace');
    const missing = await app.inject({ method: 'GET', url: '/api/v2/datasets/demographics/record?recordId=nope' });
    expect(missing.statusCode).toBe(404);
    expect(missing.json().error).toMatchObject({ code: 404, responseObject: null });
    const noDataset = await app.inject({ method: 'GET', url: '/api/v2/datasets/nope' });
    expect(noDataset.statusCode).toBe(404);
    await app.close();
  });

  it('an upserted record is readable, with values as strings', async () => {
    const { app } = await createSystemServer(surveycto, config, { logLevel: 'silent' });
    await app.inject({
      method: 'PATCH',
      url: '/api/v2/datasets/demographics/record?recordId=P009',
      payload: { id: 'P009', name: 'Amina', age: 33 },
    });
    const res = await app.inject({ method: 'GET', url: '/api/v2/datasets/demographics/record?recordId=P009' });
    expect(res.json().values).toEqual({ id: 'P009', name: 'Amina', age: '33' });
    const dataset = (await app.inject({ method: 'GET', url: '/api/v2/datasets/demographics' })).json();
    expect(dataset.totalRecords).toBe(4);
    await app.close();
  });

  describe('records/upload (uploadCsvRecords)', () => {
    const upload = (app: any, csv: string, metadata?: object) =>
      app.inject({
        method: 'POST',
        url: '/api/v2/datasets/demographics/records/upload',
        headers: { 'content-type': 'multipart/form-data; boundary=b' },
        payload:
          `--b\r\nContent-Disposition: form-data; name="file"; filename="data.csv"\r\nContent-Type: text/csv\r\n\r\n${csv}\r\n` +
          (metadata
            ? `--b\r\nContent-Disposition: form-data; name="metadata"; filename="metadata.json"\r\nContent-Type: application/json\r\n\r\n${JSON.stringify(metadata)}\r\n`
            : '') +
          '--b--\r\n',
      });
    const ids = async (app: any) =>
      (await app.inject({ method: 'GET', url: '/api/v2/datasets/demographics/records' }))
        .json()
        .data.map((r: any) => r.recordId);

    it('merges on the joining field', async () => {
      const { app } = await createSystemServer(surveycto, config, { logLevel: 'silent' });
      const res = await upload(app, 'id,name,age,village\r\nP003,Wanjiru,30,Eldoret\r\nP004,Achieng,52,Kisumu', {
        uploadMode: 'merge',
        joiningField: 'id',
      });
      expect(res.statusCode).toBe(200);
      expect(res.json()).toEqual({ successful: true, rowsUpdated: 2 });
      expect(await ids(app)).toEqual(['P001', 'P002', 'P003', 'P004']);
      const p3 = await app.inject({ method: 'GET', url: '/api/v2/datasets/demographics/record?recordId=P003' });
      expect(p3.json().values.age).toBe('30');
      await app.close();
    });

    it('clear replaces every record', async () => {
      const { app } = await createSystemServer(surveycto, config, { logLevel: 'silent' });
      await upload(app, 'id,name\r\nX1,"Otieno, J."', { uploadMode: 'clear' });
      expect(await ids(app)).toEqual(['X1']);
      const x1 = await app.inject({ method: 'GET', url: '/api/v2/datasets/demographics/record?recordId=X1' });
      expect(x1.json().values.name).toBe('Otieno, J.');
      await app.close();
    });

    it('merge without a joining field is a 400', async () => {
      const { app } = await createSystemServer(surveycto, config, { logLevel: 'silent' });
      const res = await upload(app, 'id,name\r\nX1,A', { uploadMode: 'merge' });
      expect(res.statusCode).toBe(400);
      expect(res.json().error.message).toBe('Please specify the unique field to use for merging.');
      await app.close();
    });

    it('404s for an unknown dataset', async () => {
      const { app } = await createSystemServer(surveycto, config, { logLevel: 'silent' });
      const res = await app.inject({
        method: 'POST',
        url: '/api/v2/datasets/nope/records/upload',
        headers: { 'content-type': 'multipart/form-data; boundary=b' },
        payload: '--b--\r\n',
      });
      expect(res.statusCode).toBe(404);
      await app.close();
    });
  });

  it('lists form ids, team ids and groups', async () => {
    const { app } = await createSystemServer(surveycto, config, { logLevel: 'silent' });
    expect((await app.inject({ method: 'GET', url: '/api/v2/forms/ids' })).json()).toEqual([
      'my_form',
      'household_survey',
      'follow_up',
    ]);
    expect((await app.inject({ method: 'GET', url: '/api/v2/teams/ids' })).json()).toEqual(['field-team-a', 'field-team-b']);
    const groups = (await app.inject({ method: 'GET', url: '/api/v2/groups?limit=2' })).json();
    expect(groups).toMatchObject({ total: 3, limit: 2, nextCursor: '2' });
    await app.close();
  });
});
