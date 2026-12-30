import { afterAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { createSystemServer } from '../src/server.js';
import fhir4 from '../src/systems/fhir-4/plugin.js';
import fhirEswatini from '../src/systems/fhir-eswatini/plugin.js';

const apps: FastifyInstance[] = [];
afterAll(async () => {
  await Promise.all(apps.map((a) => a.close()));
});

describe.each([fhir4, fhirEswatini])('$name', (plugin) => {
  const start = async () => {
    const { app } = await createSystemServer(plugin, { port: 0, apiPath: '' }, { logLevel: 'silent' });
    apps.push(app);
    return app;
  };

  it('serves the fhir clinic to read, search, create, update and delete', async () => {
    const app = await start();
    expect((await app.inject({ url: '/Patient/pat-1' })).json().name[0].family).toBe('Doe');
    expect((await app.inject({ url: '/Encounter?service-provider=Organization/org-1&_count=1' })).json().total).toBe(2);
    expect((await app.inject({ method: 'POST', url: '/Patient', payload: { resourceType: 'Patient' } })).statusCode).toBe(201);
    expect((await app.inject({ method: 'PUT', url: '/Patient/new', payload: { resourceType: 'Patient', id: 'new' } })).statusCode).toBe(201);
    expect((await app.inject({ method: 'DELETE', url: '/Patient/pat-3' })).statusCode).toBe(200);
  });

  it('takes the Bundle uploadBundle() sends: PUTs that cite each other by id', async () => {
    const app = await start();
    const entry = [
      { request: { method: 'PUT', url: 'Encounter/v' }, resource: { resourceType: 'Encounter', id: 'v', status: 'finished', class: { code: 'AMB' }, subject: { reference: 'Patient/p' } } },
      { request: { method: 'PUT', url: 'Patient/p' }, resource: { resourceType: 'Patient', id: 'p' } },
    ];
    const res = await app.inject({ method: 'POST', url: '/', payload: { resourceType: 'Bundle', type: 'transaction', entry } });
    expect(res.json().entry.map((e: any) => e.response.status)).toEqual(['201 Created', '201 Created']);
  });

  it('leaves out what the adaptor cannot call', async () => {
    const app = await start();
    expect((await app.inject({ method: 'PATCH', url: '/Patient/pat-1', payload: [] })).statusCode).toBe(404);
  });
});
