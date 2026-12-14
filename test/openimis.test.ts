import { describe, it, expect } from 'vitest';
import { createSystemServer } from '../src/server.js';
import openimis from '../src/systems/openimis/plugin.js';

const config = { port: 0 };
const BASE = '/api/api_fhir_r4';

describe('openimis (FHIR R4)', () => {
  it('POST /api/api_fhir_r4/login/ returns a token', async () => {
    const { app } = await createSystemServer(openimis, config, { logLevel: 'silent' });
    const res = await app.inject({ method: 'POST', url: `${BASE}/login/`, payload: { username: 'a', password: 'b' } });
    expect(res.statusCode).toBe(200);
    expect(res.json().token).toBe('mock_openimis_token');
    await app.close();
  });

  it('searches Patients (insurees) as a searchset Bundle', async () => {
    const { app } = await createSystemServer(openimis, config, { logLevel: 'silent' });
    const res = await app.inject({ method: 'GET', url: `${BASE}/Patient` });
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.resourceType).toBe('Bundle');
    expect(body.type).toBe('searchset');
    expect(body.total).toBe(3);
    await app.close();
  });

  it('reads a single insuree by id', async () => {
    const { app } = await createSystemServer(openimis, config, { logLevel: 'silent' });
    const res = await app.inject({ method: 'GET', url: `${BASE}/Patient/insuree-0001` });
    expect(res.statusCode).toBe(200);
    expect(res.json().name[0].family).toBe('Doe');
    await app.close();
  });

  it('creates a Contract (policy) with a server id', async () => {
    const { app } = await createSystemServer(openimis, config, { logLevel: 'silent' });
    const res = await app.inject({
      method: 'POST',
      url: `${BASE}/Contract`,
      payload: { resourceType: 'Contract', status: 'executed' },
    });
    expect(res.statusCode).toBe(201);
    expect(res.json().id).toBeTruthy();
    expect(res.json().meta.versionId).toBe('1');
    await app.close();
  });

  it('serves the router root: route name -> URL, including the CodeSystems', async () => {
    const { app } = await createSystemServer(openimis, config, { logLevel: 'silent' });
    const res = await app.inject({ method: 'GET', url: `${BASE}/` });
    expect(res.statusCode).toBe(200);
    const root = res.json();
    expect(root.login).toMatch(/\/api\/api_fhir_r4\/login\/$/);
    expect(root.Patient).toMatch(/\/api\/api_fhir_r4\/Patient\/$/);
    expect(root['CodeSystem/patient-profession']).toMatch(/\/CodeSystem\/patient-profession\/$/);
    await app.close();
  });

  it('reads the seeded family, facility, product and code list', async () => {
    const { app } = await createSystemServer(openimis, config, { logLevel: 'silent' });
    const groups = (await app.inject({ method: 'GET', url: `${BASE}/Group` })).json();
    expect(groups.entry[0].resource.member.length).toBe(2);
    const hf = (await app.inject({ method: 'GET', url: `${BASE}/Organization/hf-ngelehun` })).json();
    expect(hf.name).toBe('Ngelehun CHC');
    const plans = (await app.inject({ method: 'GET', url: `${BASE}/InsurancePlan` })).json();
    expect(plans.entry[0].resource.name).toBe('Basic Package');
    const cs = (await app.inject({ method: 'GET', url: `${BASE}/CodeSystem/patient-profession/` })).json();
    expect(cs.resourceType).toBe('CodeSystem');
    expect(cs.concept.length).toBe(cs.count);
    const byNumber = (await app.inject({ method: 'GET', url: `${BASE}/Patient?identifier=070707070` })).json();
    expect(byNumber.entry.map((e: any) => e.resource.id)).toEqual(['insuree-0001']);
    await app.close();
  });

  it('updates with PUT (404 for an unknown id) and deletes with 204', async () => {
    const { app } = await createSystemServer(openimis, config, { logLevel: 'silent' });
    const put = await app.inject({
      method: 'PUT',
      url: `${BASE}/Patient/insuree-0003`,
      payload: { resourceType: 'Patient', id: 'insuree-0003', gender: 'male', address: [{ district: 'Kenema' }] },
    });
    expect(put.statusCode).toBe(200);
    expect(put.json().address[0].district).toBe('Kenema');
    const unknown = await app.inject({ method: 'PUT', url: `${BASE}/Patient/nope`, payload: { resourceType: 'Patient' } });
    expect(unknown.statusCode).toBe(404);
    expect(unknown.json().resourceType).toBe('OperationOutcome');
    const del = await app.inject({ method: 'DELETE', url: `${BASE}/Patient/insuree-0003` });
    expect(del.statusCode).toBe(204);
    expect(del.body).toBe('');
    const again = await app.inject({ method: 'DELETE', url: `${BASE}/Patient/insuree-0003` });
    expect(again.statusCode).toBe(404);
    await app.close();
  });

  it('has no transaction, /metadata or _search endpoint (api_fhir_r4 is a DRF router)', async () => {
    const { app } = await createSystemServer(openimis, config, { logLevel: 'silent' });
    const tx = await app.inject({ method: 'POST', url: BASE, payload: { resourceType: 'Bundle', type: 'transaction', entry: [] } });
    expect(tx.statusCode).toBe(404);
    const search = await app.inject({ method: 'POST', url: `${BASE}/Patient/_search`, payload: {} });
    expect(search.statusCode).toBe(404);
    // /metadata falls through to the search route for a resource type nobody has: an empty Bundle, not a CapabilityStatement.
    const meta = await app.inject({ method: 'GET', url: `${BASE}/metadata` });
    expect(meta.json().resourceType).not.toBe('CapabilityStatement');
    await app.close();
  });
});
