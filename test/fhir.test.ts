import { describe, it, expect, afterAll } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { createSystemServer } from '../src/server.js';
import fhir from '../src/systems/fhir/plugin.js';

const config = { port: 0, apiPath: 'fhir' };

const apps: FastifyInstance[] = [];
async function makeApp() {
  const { app, store } = await createSystemServer(fhir, config, { logLevel: 'silent' });
  apps.push(app);
  return { app, store };
}

afterAll(async () => {
  await Promise.all(apps.map((a) => a.close()));
});

describe('fhir (HAPI R4)', () => {
  it('GET /fhir/Patient returns a searchset Bundle of seeded patients', async () => {
    const { app } = await makeApp();
    const res = await app.inject({ method: 'GET', url: '/fhir/Patient' });
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.resourceType).toBe('Bundle');
    expect(body.type).toBe('searchset');
    expect(body.total).toBe(3);
    expect(body.link[0]).toMatchObject({ relation: 'self' });
    expect(body.entry).toHaveLength(3);
    expect(body.entry[0].search).toEqual({ mode: 'match' });
    expect(body.entry[0].resource.resourceType).toBe('Patient');
    expect(body.entry[0].fullUrl).toContain('/fhir/Patient/');
  });

  it('GET /fhir/Patient/:id returns the resource', async () => {
    const { app } = await makeApp();
    const res = await app.inject({ method: 'GET', url: '/fhir/Patient/pat-1' });
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.resourceType).toBe('Patient');
    expect(body.id).toBe('pat-1');
    expect(body.name[0].family).toBe('Doe');
  });

  it('GET a missing resource returns 404 OperationOutcome', async () => {
    const { app } = await makeApp();
    const res = await app.inject({ method: 'GET', url: '/fhir/Patient/does-not-exist' });
    expect(res.statusCode).toBe(404);
    const body = res.json();
    expect(body.resourceType).toBe('OperationOutcome');
    expect(body.issue[0].severity).toBe('error');
    expect(body.issue[0].code).toBe('not-found');
  });

  it('POST create assigns id + meta, sets Location, then reads back', async () => {
    const { app } = await makeApp();
    const create = await app.inject({
      method: 'POST',
      url: '/fhir/Patient',
      payload: {
        resourceType: 'Patient',
        name: [{ family: 'Newman', given: ['Nadia'] }],
        gender: 'female',
      },
    });
    expect(create.statusCode).toBe(201);
    const created = create.json();
    expect(typeof created.id).toBe('string');
    expect(created.id.length).toBeGreaterThan(0);
    expect(created.meta.versionId).toBe('1');
    expect(typeof created.meta.lastUpdated).toBe('string');
    expect(create.headers.location).toContain(`/fhir/Patient/${created.id}/_history/1`);

    const read = await app.inject({ method: 'GET', url: `/fhir/Patient/${created.id}` });
    expect(read.statusCode).toBe(200);
    expect(read.json().name[0].family).toBe('Newman');

    // And it appears in the search Bundle.
    const search = await app.inject({ method: 'GET', url: '/fhir/Patient' });
    const ids = search.json().entry.map((e: any) => e.resource.id);
    expect(ids).toContain(created.id);
  });

  it('PUT upserts a resource at a known id (201 new, 200 update)', async () => {
    const { app } = await makeApp();
    const put1 = await app.inject({
      method: 'PUT',
      url: '/fhir/Observation/obs-custom',
      payload: {
        resourceType: 'Observation',
        id: 'obs-custom',
        status: 'final',
        code: { text: 'Weight' },
        subject: { reference: 'Patient/pat-1' },
      },
    });
    expect(put1.statusCode).toBe(201);
    expect(put1.json().id).toBe('obs-custom');
    expect(put1.json().meta.versionId).toBe('1');

    const put2 = await app.inject({
      method: 'PUT',
      url: '/fhir/Observation/obs-custom',
      payload: { resourceType: 'Observation', id: 'obs-custom', status: 'amended', code: { text: 'Weight' } },
    });
    expect(put2.statusCode).toBe(200);
    expect(put2.json().meta.versionId).toBe('2');
    expect(put2.json().status).toBe('amended');
  });

  it('DELETE returns 200 OperationOutcome and removes the resource', async () => {
    const { app } = await makeApp();
    const del = await app.inject({ method: 'DELETE', url: '/fhir/Patient/pat-3' });
    expect(del.statusCode).toBe(200);
    expect(del.json().resourceType).toBe('OperationOutcome');
    // http.html: a deleted resource answers 410, where an unknown one is a 404.
    const read = await app.inject({ method: 'GET', url: '/fhir/Patient/pat-3' });
    expect(read.statusCode).toBe(410);
    expect(read.json().issue[0].code).toBe('deleted');
  });

  it('POST /fhir/Patient/_search behaves like GET search with params', async () => {
    const { app } = await makeApp();
    const res = await app.inject({
      method: 'POST',
      url: '/fhir/Patient/_search',
      payload: { name: 'Smith' },
    });
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.resourceType).toBe('Bundle');
    expect(body.total).toBe(1);
    expect(body.entry[0].resource.name[0].family).toBe('Smith');
  });

  it('GET search supports _id and name query params', async () => {
    const { app } = await makeApp();
    const byId = await app.inject({ method: 'GET', url: '/fhir/Patient?_id=pat-2' });
    expect(byId.json().total).toBe(1);
    expect(byId.json().entry[0].resource.id).toBe('pat-2');

    const byName = await app.inject({ method: 'GET', url: '/fhir/Patient?name=Doe' });
    expect(byName.json().total).toBe(1);
    expect(byName.json().entry[0].resource.name[0].family).toBe('Doe');
  });

  it('POST a transaction Bundle returns a transaction-response Bundle', async () => {
    const { app } = await makeApp();
    const res = await app.inject({
      method: 'POST',
      url: '/fhir',
      payload: {
        resourceType: 'Bundle',
        type: 'transaction',
        entry: [
          {
            resource: { resourceType: 'Patient', name: [{ family: 'Batch' }] },
            request: { method: 'POST', url: 'Patient' },
          },
          {
            request: { method: 'GET', url: 'Patient/pat-1' },
          },
        ],
      },
    });
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.resourceType).toBe('Bundle');
    expect(body.type).toBe('transaction-response');
    expect(body.entry).toHaveLength(2);
    expect(body.entry[0].response.status).toBe('201 Created');
    expect(body.entry[0].resource.resourceType).toBe('Patient');
    expect(body.entry[1].response.status).toBe('200 OK');
    expect(body.entry[1].resource.id).toBe('pat-1');

    // The created Patient is persisted and findable.
    const created = body.entry[0].resource.id;
    const read = await app.inject({ method: 'GET', url: `/fhir/Patient/${created}` });
    expect(read.statusCode).toBe(200);
  });

  it('seeds Encounter, Observation, Condition and Claim collections', async () => {
    const { store } = await makeApp();
    expect(store.count('Patient')).toBe(3);
    expect(store.count('Encounter')).toBe(2);
    expect(store.count('Observation')).toBe(5);
    expect(store.count('Condition')).toBe(1);
    expect(store.count('Claim')).toBe(1);
  });

  it('GET /fhir/metadata returns a CapabilityStatement', async () => {
    const { app } = await makeApp();
    const res = await app.inject({ method: 'GET', url: '/fhir/metadata' });
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.resourceType).toBe('CapabilityStatement');
    expect(body.fhirVersion).toBe('4.0.1');
    expect(body.rest[0].mode).toBe('server');
    const types = body.rest[0].resource.map((r: any) => r.type);
    expect(types).toContain('Patient');
    expect(types).toContain('Claim');
  });

  it('getClaim: GET /fhir/Claim (search) and /fhir/Claim/:id (read)', async () => {
    const { app } = await makeApp();
    const search = await app.inject({ method: 'GET', url: '/fhir/Claim' });
    expect(search.statusCode).toBe(200);
    expect(search.json().resourceType).toBe('Bundle');
    expect(search.json().total).toBe(1);

    const read = await app.inject({ method: 'GET', url: '/fhir/Claim/claim-1' });
    expect(read.statusCode).toBe(200);
    expect(read.json().resourceType).toBe('Claim');
    expect(read.json().patient.reference).toBe('Patient/pat-1');
  });

  it('GET /fhir/:resourceType/:id/_history returns a history Bundle', async () => {
    const { app } = await makeApp();
    const res = await app.inject({ method: 'GET', url: '/fhir/Patient/pat-1/_history' });
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.resourceType).toBe('Bundle');
    expect(body.type).toBe('history');
    expect(body.total).toBe(1);
    expect(body.entry[0].resource.id).toBe('pat-1');
    expect(body.entry[0].response.etag).toBe('W/"1"');

    // Versioned read returns the resource.
    const vread = await app.inject({ method: 'GET', url: '/fhir/Patient/pat-1/_history/1' });
    expect(vread.statusCode).toBe(200);
    expect(vread.json().resourceType).toBe('Patient');

    // History of a missing resource is a 404 OperationOutcome.
    const missing = await app.inject({ method: 'GET', url: '/fhir/Patient/nope/_history' });
    expect(missing.statusCode).toBe(404);
    expect(missing.json().resourceType).toBe('OperationOutcome');
  });

  /** Shorthands: a request against a fresh app, with the body parsed when there is one. */
  async function client() {
    const { app, store } = await makeApp();
    const call = async (method: string, url: string, payload?: unknown, headers: Record<string, string> = {}) => {
      const res = await app.inject({ method: method as 'GET', url: `/fhir${url}`, payload: payload as object, headers });
      return { status: res.statusCode, headers: res.headers, body: res.body ? JSON.parse(res.body) : undefined };
    };
    const ids = async (url: string): Promise<string[]> => ((await call('GET', url)).body.entry ?? []).map((e: any) => e.resource.id);
    return { app, store, call, ids };
  }

  describe('search', () => {
    it('reads tokens, dates, references and quantities the FHIR way', async () => {
      const { ids } = await client();
      expect(await ids('/Patient?identifier=MRN-001')).toEqual(['pat-1']);
      expect(await ids('/Patient?identifier=http://other|MRN-001')).toEqual([]);
      expect(await ids('/Patient?gender=male,female&birthdate=ge1996')).toEqual(['pat-1', 'pat-3']);
      expect(await ids('/Patient?birthdate=1996-03')).toEqual(['pat-1']);
      expect(await ids('/Patient?birthdate=gt1996')).toEqual(['pat-3']);
      expect(await ids('/Patient?birthdate=ge1988&birthdate=lt1990')).toEqual(['pat-2']);
      expect(await ids('/Encounter?date=gt2024-03-01')).toEqual(['enc-2']); // a period still open
      expect(await ids('/Condition?subject=Patient/pat-1')).toEqual(['cond-1']);
      expect(await ids('/Condition?patient=pat-1')).toEqual(['cond-1']);
      expect(await ids('/Observation?value-quantity=gt79')).toEqual(['obs-1']);
      expect(await ids('/Observation?value-quantity=37|http://unitsofmeasure.org|Cel')).toEqual(['obs-2']); // 37 covers 36.5 to 37.5
    });

    it('matches strings from the start of a word field, ignoring case', async () => {
      const { ids } = await client();
      expect(await ids('/Patient?name=kam')).toEqual(['pat-3']);
      expect(await ids('/Patient?name=mara')).toEqual([]);
      expect(await ids('/Patient?name:contains=mara')).toEqual(['pat-3']);
      expect(await ids('/Patient?name:exact=kamara')).toEqual([]);
    });

    it('supports :missing, :not, chaining, _has and _list', async () => {
      const { ids } = await client();
      expect(await ids('/Patient?general-practitioner:missing=true')).toEqual(['pat-2', 'pat-3']);
      expect(await ids('/Patient?gender:not=female')).toEqual(['pat-2']);
      expect(await ids('/Encounter?patient.name=smith')).toEqual(['enc-2']);
      expect(await ids('/Encounter?subject:Patient.identifier=MRN-001')).toEqual(['enc-1']);
      expect(await ids('/Patient?_has:Immunization:patient:vaccine-code=62')).toEqual(['pat-3']);
      expect(await ids('/Patient?_list=list-1')).toEqual(['pat-1', 'pat-3']);
    });

    it('sorts, pages with a next link, and counts', async () => {
      const { app, call, ids } = await client();
      expect(await ids('/Patient?_sort=-birthdate')).toEqual(['pat-3', 'pat-1', 'pat-2']);
      const first = (await call('GET', '/Patient?_sort=birthdate&_count=2')).body;
      expect(first.total).toBe(3);
      expect(first.entry.map((e: any) => e.resource.id)).toEqual(['pat-2', 'pat-1']);
      const next = new URL(first.link.find((l: any) => l.relation === 'next').url);
      const second = (await app.inject({ method: 'GET', url: next.pathname + next.search })).json();
      expect(second.entry.map((e: any) => e.resource.id)).toEqual(['pat-3']);
      expect(second.link.some((l: any) => l.relation === 'next')).toBe(false);
      const count = (await call('GET', '/Patient?_summary=count')).body;
      expect(count).toMatchObject({ total: 3 });
      expect(count.entry).toBeUndefined();
    });

    it('adds _include and _revinclude resources without counting them', async () => {
      const { call } = await client();
      const inc = (await call('GET', '/Encounter?_id=enc-1&_include=Encounter:patient')).body;
      expect(inc.total).toBe(1);
      expect(inc.entry.map((e: any) => [e.resource.resourceType, e.search.mode])).toEqual([['Encounter', 'match'], ['Patient', 'include']]);
      const rev = (await call('GET', '/Patient?_id=pat-3&_revinclude=Immunization:patient')).body;
      expect(rev.entry.filter((e: any) => e.search.mode === 'include')).toHaveLength(2);
    });

    it('refuses what it cannot honour instead of returning everything', async () => {
      const { call } = await client();
      const unknown = await call('GET', '/Patient?nationalId=1');
      expect(unknown.status).toBe(400);
      expect(unknown.body.issue[0].diagnostics).toContain('Unknown search parameter "nationalId"');
      expect((await call('GET', '/Observation?code-value-quantity=8480-6$gt5')).status).toBe(400);
      expect((await call('GET', '/Patient?birthdate=01/02/1990')).status).toBe(400);
      expect((await call('GET', '/Patients')).status).toBe(404);
    });

    it('searches compartments', async () => {
      const { ids, call } = await client();
      expect(await ids('/Patient/pat-2/Observation')).toEqual(['obs-2']);
      expect(await ids('/Patient/pat-3/*?_type=RelatedPerson')).toEqual(['rel-1']);
      expect((await call('GET', '/Patient/pat-1/Organization')).status).toBe(400);
      expect((await call('GET', '/Organization/org-1/Patient')).status).toBe(400);
    });
  });

  describe('writes', () => {
    it('requires a matching id on PUT', async () => {
      const { call } = await client();
      expect((await call('PUT', '/Patient/pat-1', { resourceType: 'Patient' })).status).toBe(400);
      expect((await call('PUT', '/Patient/pat-1', { resourceType: 'Patient', id: 'pat-2' })).status).toBe(400);
    });

    it('refuses bad codes, bad dates and the wrong type, and drops unknown elements', async () => {
      const { call } = await client();
      expect((await call('POST', '/Patient', { resourceType: 'Patient', gender: 'F' })).body.issue[0].diagnostics).toContain('gender');
      expect((await call('POST', '/Patient', { resourceType: 'Patient', birthDate: '15/03/1996' })).status).toBe(400);
      expect((await call('POST', '/Patient', { resourceType: 'Observation' })).status).toBe(400);
      const made = await call('POST', '/Patient', { resourceType: 'Patient', village: 'Bo', _birthDate: { id: 'x' }, deceasedBoolean: false });
      expect(made.status).toBe(201);
      expect(made.body).not.toHaveProperty('village');
      expect(made.body).toMatchObject({ _birthDate: { id: 'x' }, deceasedBoolean: false });
    });

    it('creates once with If-None-Exist', async () => {
      const { call } = await client();
      const body = { resourceType: 'Patient', identifier: [{ system: 'urn:x', value: '9' }] };
      const first = await call('POST', '/Patient', body, { 'if-none-exist': 'identifier=urn:x|9' });
      const again = await call('POST', '/Patient', body, { 'if-none-exist': 'identifier=urn:x|9' });
      expect([first.status, again.status]).toEqual([201, 200]);
      expect(again.body.id).toBe(first.body.id);
      expect((await call('POST', '/Patient', body, { 'if-none-exist': 'gender=female' })).status).toBe(412);
    });

    it('keeps every version, and guards updates with If-Match', async () => {
      const { call } = await client();
      const change = { resourceType: 'Patient', id: 'pat-1', gender: 'female' };
      expect((await call('PUT', '/Patient/pat-1', change, { 'if-match': 'W/"7"' })).status).toBe(412);
      const put = await call('PUT', '/Patient/pat-1', change, { 'if-match': 'W/"1"' });
      expect(put).toMatchObject({ status: 200, headers: { etag: 'W/"2"' } });
      expect((await call('GET', '/Patient/pat-1/_history/1')).body.name[0].family).toBe('Doe');
      await call('DELETE', '/Patient/pat-1');
      const history = (await call('GET', '/Patient/pat-1/_history')).body.entry;
      expect(history.map((e: any) => e.request.method)).toEqual(['DELETE', 'PUT', 'PUT']);
      expect(history[0].resource).toBeUndefined();
      // A PUT brings it back.
      expect((await call('PUT', '/Patient/pat-1', change)).status).toBe(201);
      expect((await call('GET', '/Patient/pat-1')).body.meta.versionId).toBe('4');
    });

    it('answers a conditional read with 304, and honours Prefer', async () => {
      const { app, call } = await client();
      const res = await app.inject({ method: 'GET', url: '/fhir/Patient/pat-1', headers: { 'if-none-match': 'W/"1"' } });
      expect([res.statusCode, res.body]).toEqual([304, '']);
      const made = await call('POST', '/Patient', { resourceType: 'Patient' }, { prefer: 'return=minimal' });
      expect(made.status).toBe(201);
      expect(made.body).toBeUndefined();
      expect(made.headers.location).toContain('/_history/1');
    });

    it('applies JSON Patch and FHIRPath Patch, and changes nothing when one fails', async () => {
      const { call } = await client();
      const json = { 'content-type': 'application/json-patch+json' };
      const ok = await call('PATCH', '/Patient/pat-2', [{ op: 'add', path: '/name/0/given/-', value: 'B' }, { op: 'remove', path: '/address' }], json);
      expect(ok.body.name[0].given).toEqual(['John', 'A', 'B']);
      expect(ok.body.address).toBeUndefined();
      const bad = await call('PATCH', '/Patient/pat-2', [{ op: 'replace', path: '/gender', value: 'other' }, { op: 'test', path: '/active', value: false }], json);
      expect(bad.status).toBe(400);
      expect((await call('GET', '/Patient/pat-2')).body).toMatchObject({ gender: 'male', meta: { versionId: '2' } });
      const operation = (...part: any[]) => ({ resourceType: 'Parameters', parameter: [{ name: 'operation', part }] });
      const add = operation({ name: 'type', valueCode: 'add' }, { name: 'path', valueString: 'Patient' }, { name: 'name', valueString: 'telecom' }, { name: 'value', valueContactPoint: { system: 'phone', value: '1' } });
      expect((await call('PATCH', '/Patient/pat-2', add)).body.telecom).toEqual([{ system: 'phone', value: '1' }]);
    });

    it('serves a Binary as bytes to a client that asks for its type', async () => {
      const { app } = await client();
      const raw = await app.inject({ method: 'GET', url: '/fhir/Binary/file-1', headers: { accept: 'application/pdf' } });
      expect(raw.headers['content-type']).toBe('application/pdf');
      expect(raw.rawPayload.subarray(0, 4).toString()).toBe('%PDF');
    });
  });

  describe('transactions', () => {
    const bundle = (type: string, entry: any[]) => ({ resourceType: 'Bundle', type, entry });

    it('links entries by fullUrl in any order, and resolves conditional references', async () => {
      const { call } = await client();
      const res = await call('POST', '', bundle('transaction', [
        { request: { method: 'POST', url: 'Encounter' }, resource: { resourceType: 'Encounter', status: 'planned', class: { code: 'AMB' }, subject: { reference: 'urn:uuid:a' } } },
        { fullUrl: 'urn:uuid:a', request: { method: 'POST', url: 'Patient' }, resource: { resourceType: 'Patient' } },
        { request: { method: 'POST', url: 'Condition' }, resource: { resourceType: 'Condition', subject: { reference: 'Patient?identifier=MRN-002' } } },
      ]));
      expect(res.status).toBe(200);
      const [encounter, patient, condition] = res.body.entry.map((e: any) => e.resource);
      expect(encounter.subject.reference).toBe(`Patient/${patient.id}`);
      expect(condition.subject.reference).toBe('Patient/pat-2');
    });

    it('undoes a transaction when one entry fails; a batch keeps the rest', async () => {
      const { call, store } = await client();
      const entries = [
        { request: { method: 'POST', url: 'Patient' }, resource: { resourceType: 'Patient' } },
        { request: { method: 'DELETE', url: 'Patient/pat-3' } },
        { request: { method: 'GET', url: 'Patient/nobody' } },
      ];
      const failed = await call('POST', '', bundle('transaction', entries));
      expect([failed.status, failed.body.resourceType]).toEqual([404, 'OperationOutcome']);
      expect(store.count('Patient')).toBe(3);
      expect((await call('GET', '/Patient/pat-3')).status).toBe(200);
      const batch = await call('POST', '', bundle('batch', entries));
      expect(batch.body.entry.map((e: any) => e.response.status)).toEqual(['201 Created', '200 OK', '404 Not Found']);
    });

    it('refuses a dangling placeholder and a Bundle of another type', async () => {
      const { call } = await client();
      const dangling = bundle('transaction', [{ request: { method: 'POST', url: 'Condition' }, resource: { resourceType: 'Condition', subject: { reference: 'urn:uuid:nope' } } }]);
      expect((await call('POST', '', dangling)).status).toBe(400);
      expect((await call('POST', '', bundle('collection', []))).status).toBe(400);
    });
  });

  describe('operations', () => {
    it('$everything is one patient, their records and what those cite', async () => {
      const { call } = await client();
      const got = (await call('GET', '/Patient/pat-3/$everything')).body.entry.map((e: any) => `${e.resource.resourceType}/${e.resource.id}`);
      expect(got).toEqual(expect.arrayContaining(['Patient/pat-3', 'Immunization/imm-1', 'RelatedPerson/rel-1', 'Organization/org-1']));
      expect(got).not.toContain('Patient/pat-1');
      const some = (await call('GET', '/Patient/pat-1/$everything?_type=Observation&start=2024-01-01')).body;
      expect(some.entry.map((e: any) => e.resource.id)).toEqual(['obs-1', 'obs-3', 'obs-5']);
    });

    it('$submit stores the claim and settles it', async () => {
      const { call, store } = await client();
      const claim = { ...(await call('GET', '/Claim/claim-1')).body };
      delete claim.id;
      const direct = await call('POST', '/Claim/$submit', claim);
      expect(direct.body).toMatchObject({ resourceType: 'ClaimResponse', outcome: 'complete', payment: { amount: { value: 25 } } });
      const wrapped = await call('POST', '/Claim/$submit', { resourceType: 'Parameters', parameter: [{ name: 'resource', resource: claim }] });
      expect(wrapped.body.resourceType).toBe('ClaimResponse');
      expect(store.count('Claim')).toBe(3);
      expect((await call('POST', '/Claim/$submit', { resourceType: 'Claim', status: 'active' })).status).toBe(400);
      expect((await call('GET', '/Claim/$submit')).status).toBe(400);
    });

    it('$validate reports every problem and saves nothing', async () => {
      const { call, store } = await client();
      const { body } = await call('POST', '/Patient/$validate', { resourceType: 'Patient', gender: 'F', name: { family: 'X' }, village: 'Bo' });
      expect(body.issue.map((i: any) => i.code)).toEqual(['code-invalid', 'structure', 'structure']);
      expect((await call('GET', '/Patient/pat-1/$validate')).body.issue[0].severity).toBe('information');
      expect(store.count('Patient')).toBe(3);
    });

    it('$evaluate-measure counts from the stored records', async () => {
      const { call } = await client();
      const url = '/Measure/measure-bp/$evaluate-measure?periodStart=2024-01-01&periodEnd=2024-12-31';
      const { body } = await call('GET', url);
      expect(body.group[0].population.map((p: any) => p.count)).toEqual([2, 1]);
      expect(body.group[0].measureScore.value).toBe(0.5);
      expect((await call('GET', `${url}&subject=Patient/pat-1`)).body).toMatchObject({ type: 'individual', group: [{ measureScore: { value: 1 } }] });
      expect((await call('GET', '/Measure/measure-bp/$evaluate-measure')).status).toBe(400);
    });

    it('refuses an operation it does not have', async () => {
      const { call } = await client();
      expect((await call('GET', '/Patient/$frobnicate')).status).toBe(400);
      expect((await call('GET', '/$everything')).status).toBe(400);
    });
  });
});
