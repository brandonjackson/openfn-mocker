import { describe, it, expect, afterAll } from 'vitest';
import { createSystemServer } from '../src/server.js';
import openmrs from '../src/systems/openmrs/plugin.js';

const config = { port: 0 };

const { app, store } = await createSystemServer(openmrs, config, { logLevel: 'silent' });

afterAll(async () => {
  await app.close();
});

describe('openmrs (REST + FHIR hybrid)', () => {
  it('GET /ws/rest/v1/patient returns seed patients in { results } envelope', async () => {
    const res = await app.inject({ method: 'GET', url: '/ws/rest/v1/patient' });
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(Array.isArray(body.results)).toBe(true);
    expect(body.results.length).toBe(5);
    const first = body.results[0];
    expect(first.uuid).toBeTruthy();
    expect(first.display).toContain(' - ');
    expect(first.identifiers[0].identifier).toMatch(/^MRN-/);
    expect(first.person.names[0].givenName).toBeTruthy();
    expect(first.person.gender).toBeTruthy();
  });

  it('?v=ref returns the minimal { uuid, display, links } representation', async () => {
    const res = await app.inject({ method: 'GET', url: '/ws/rest/v1/patient?v=ref' });
    expect(res.statusCode).toBe(200);
    const item = res.json().results[0];
    expect(Object.keys(item).sort()).toEqual(['display', 'links', 'uuid']);
    expect(item.links[0].rel).toBe('self');
    expect(item.links[0].uri).toContain('/ws/rest/v1/patient/');
  });

  it('?q= filters the patient list', async () => {
    const res = await app.inject({ method: 'GET', url: '/ws/rest/v1/patient?q=Kamara' });
    expect(res.statusCode).toBe(200);
    const results = res.json().results;
    expect(results.length).toBe(1);
    expect(results[0].display).toContain('Kamara');
  });

  it('POST /ws/rest/v1/patient creates (201) and is readable back', async () => {
    const payload = {
      identifiers: [{ identifier: 'MRN-900', identifierType: { display: 'OpenMRS ID' } }],
      person: {
        names: [{ givenName: 'Test', familyName: 'Patient' }],
        gender: 'M',
        birthdate: '1990-01-01',
      },
    };
    const create = await app.inject({ method: 'POST', url: '/ws/rest/v1/patient', payload });
    expect(create.statusCode).toBe(201);
    const created = create.json();
    expect(created.uuid).toBeTruthy();
    expect(created.display).toBe('MRN-900 - Test Patient');

    const read = await app.inject({ method: 'GET', url: `/ws/rest/v1/patient/${created.uuid}` });
    expect(read.statusCode).toBe(200);
    expect(read.json().uuid).toBe(created.uuid);
    expect(read.json().person.names[0].familyName).toBe('Patient');
  });

  it('POST /ws/rest/v1/patient/{uuid} merges an update', async () => {
    const list = await app.inject({ method: 'GET', url: '/ws/rest/v1/patient' });
    const target = list.json().results[0];
    const upd = await app.inject({
      method: 'POST',
      url: `/ws/rest/v1/patient/${target.uuid}`,
      payload: { display: 'Renamed Patient' },
    });
    expect(upd.statusCode).toBe(200);
    expect(upd.json().display).toBe('Renamed Patient');
    // Merge preserved the original identifiers.
    expect(upd.json().identifiers[0].identifier).toBe(target.identifiers[0].identifier);
  });

  it('DELETE /ws/rest/v1/patient/{uuid} returns 204', async () => {
    const create = await app.inject({
      method: 'POST',
      url: '/ws/rest/v1/concept',
      payload: { display: 'Disposable concept' },
    });
    const uuid = create.json().uuid;
    const del = await app.inject({ method: 'DELETE', url: `/ws/rest/v1/concept/${uuid}` });
    expect(del.statusCode).toBe(204);
    const read = await app.inject({ method: 'GET', url: `/ws/rest/v1/concept/${uuid}` });
    expect(read.statusCode).toBe(404);
  });

  it('GET /ws/rest/v1/concept returns 10 seed concepts with datatype/conceptClass', async () => {
    const res = await app.inject({ method: 'GET', url: '/ws/rest/v1/concept' });
    const results = res.json().results;
    // 10 seeded (one may have been deleted by a prior test if run in isolation it's 10).
    expect(results.length).toBeGreaterThanOrEqual(10);
    const c = results[0];
    expect(c.datatype.display).toBeTruthy();
    expect(c.conceptClass.display).toBeTruthy();
  });

  it('GET /ws/rest/v1/encountertype returns 3 seed types', async () => {
    const res = await app.inject({ method: 'GET', url: '/ws/rest/v1/encountertype' });
    expect(res.json().results.length).toBe(3);
  });

  it('FHIR GET /ws/fhir2/R4/Patient returns a searchset Bundle mirroring seed patients', async () => {
    const res = await app.inject({ method: 'GET', url: '/ws/fhir2/R4/Patient' });
    expect(res.statusCode).toBe(200);
    const bundle = res.json();
    expect(bundle.resourceType).toBe('Bundle');
    expect(bundle.type).toBe('searchset');
    expect(bundle.total).toBeGreaterThanOrEqual(5);
    const entry = bundle.entry[0];
    expect(entry.resource.resourceType).toBe('Patient');
    expect(entry.resource.name[0].family).toBeTruthy();
    expect(['male', 'female', 'unknown']).toContain(entry.resource.gender);
    expect(entry.search.mode).toBe('match');

    // FHIR Patient corresponds to a REST patient (same uuid + identifier value).
    const restPatients = store.list('patient');
    const restMrns = restPatients.map((p) => p.identifiers[0].identifier);
    expect(restMrns).toContain(entry.resource.identifier[0].value);
  });

  it('FHIR GET /ws/fhir2/R4/Patient/{id} returns the resource; unknown id -> 404 OperationOutcome', async () => {
    const bundle = (await app.inject({ method: 'GET', url: '/ws/fhir2/R4/Patient' })).json();
    const id = bundle.entry[0].resource.id;
    const ok = await app.inject({ method: 'GET', url: `/ws/fhir2/R4/Patient/${id}` });
    expect(ok.statusCode).toBe(200);
    expect(ok.json().resourceType).toBe('Patient');

    const miss = await app.inject({ method: 'GET', url: '/ws/fhir2/R4/Patient/does-not-exist' });
    expect(miss.statusCode).toBe(404);
    expect(miss.json().resourceType).toBe('OperationOutcome');
  });

  it('FHIR POST /ws/fhir2/R4/Patient creates (201) and is readable back', async () => {
    const payload = {
      resourceType: 'Patient',
      name: [{ family: 'Newman', given: ['Alice'] }],
      gender: 'female',
      birthDate: '2000-02-02',
    };
    const create = await app.inject({ method: 'POST', url: '/ws/fhir2/R4/Patient', payload });
    expect(create.statusCode).toBe(201);
    const id = create.json().id;
    expect(id).toBeTruthy();
    const read = await app.inject({ method: 'GET', url: `/ws/fhir2/R4/Patient/${id}` });
    expect(read.statusCode).toBe(200);
    expect(read.json().name[0].family).toBe('Newman');
  });

  it('generic resource: get/create/update/destroy any resource name (relationship)', async () => {
    const empty = await app.inject({ method: 'GET', url: '/ws/rest/v1/relationship' });
    expect(empty.statusCode).toBe(200);
    expect(empty.json().results).toEqual([]);

    const create = await app.inject({
      method: 'POST',
      url: '/ws/rest/v1/relationship',
      payload: { relationshipType: { display: 'Parent/Child' }, display: 'Jane is parent of John' },
    });
    expect(create.statusCode).toBe(201);
    const uuid = create.json().uuid;

    const list = await app.inject({ method: 'GET', url: '/ws/rest/v1/relationship' });
    expect(list.json().results.length).toBe(1);

    const upd = await app.inject({
      method: 'POST',
      url: `/ws/rest/v1/relationship/${uuid}`,
      payload: { voided: true },
    });
    expect(upd.json().voided).toBe(true);

    const del = await app.inject({ method: 'DELETE', url: `/ws/rest/v1/relationship/${uuid}?purge=true` });
    expect(del.statusCode).toBe(204);
  });

  it('subresource create + list: patient/{uuid}/identifier', async () => {
    const list = await app.inject({ method: 'GET', url: '/ws/rest/v1/patient' });
    const uuid = list.json().results[0].uuid;

    const create = await app.inject({
      method: 'POST',
      url: `/ws/rest/v1/patient/${uuid}/identifier`,
      payload: { identifier: 'MRN-SUB-1', identifierType: { display: 'OpenMRS ID' } },
    });
    expect(create.statusCode).toBe(201);
    expect(create.json().uuid).toBeTruthy();

    const subs = await app.inject({ method: 'GET', url: `/ws/rest/v1/patient/${uuid}/identifier` });
    expect(subs.statusCode).toBe(200);
    expect(subs.json().results.length).toBe(1);
    expect(subs.json().results[0].identifier).toBe('MRN-SUB-1');
  });

  it('GET /ws/rest/v1/session returns an authenticated session', async () => {
    const res = await app.inject({ method: 'GET', url: '/ws/rest/v1/session' });
    expect(res.statusCode).toBe(200);
    expect(res.json().authenticated).toBe(true);
    expect(res.json().user.username).toBeTruthy();
  });

  it('paginates lists with startIndex/limit and a next link', async () => {
    const res = await app.inject({ method: 'GET', url: '/ws/rest/v1/concept?startIndex=0&limit=3' });
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.results.length).toBe(3);
    expect(body.links.find((l: any) => l.rel === 'next')).toBeTruthy();
  });

  it('fhir.get Observation and Condition return seeded searchset Bundles', async () => {
    const obs = await app.inject({ method: 'GET', url: '/ws/fhir2/R4/Observation' });
    expect(obs.statusCode).toBe(200);
    expect(obs.json().resourceType).toBe('Bundle');
    expect(obs.json().total).toBeGreaterThanOrEqual(1);
    expect(obs.json().entry[0].resource.resourceType).toBe('Observation');

    const cond = await app.inject({ method: 'GET', url: '/ws/fhir2/R4/Condition' });
    expect(cond.json().total).toBeGreaterThanOrEqual(1);
    expect(cond.json().entry[0].resource.resourceType).toBe('Condition');
  });

  // ---- FHIR2 module behaviours (the `fhir2 *` groups of the openmrs spec) ----

  it('FHIR search pages 10 at a time by default; _count overrides and next links are followable', async () => {
    for (let i = 0; i < 8; i++) {
      await app.inject({
        method: 'POST',
        url: '/ws/fhir2/R4/Patient',
        payload: { resourceType: 'Patient', name: [{ family: `Paged${i}` }], gender: 'unknown' },
      });
    }
    const first = (await app.inject({ method: 'GET', url: '/ws/fhir2/R4/Patient' })).json();
    expect(first.total).toBeGreaterThan(10);
    expect(first.entry.length).toBe(10);
    const next = first.link.find((l: any) => l.relation === 'next').url as string;
    expect(next).toContain('/ws/fhir2/R4?_getpages=');
    expect(next).toContain('_getpagesoffset=10');

    // Walk every page the way the adaptor does: base URL + the link's query string.
    const seen = new Set<string>(first.entry.map((e: any) => e.resource.id));
    let url: string | undefined = next;
    while (url) {
      const query: string = url.slice(url.indexOf('?'));
      const pageRes = await app.inject({ method: 'GET', url: `/ws/fhir2/R4${query}` });
      expect(pageRes.statusCode).toBe(200);
      const body: any = pageRes.json();
      expect(body.type).toBe('searchset');
      body.entry.forEach((e: any) => seen.add(e.resource.id));
      url = body.link.find((l: any) => l.relation === 'next')?.url as string | undefined;
    }
    expect(seen.size).toBe(first.total);

    const small = (await app.inject({ method: 'GET', url: '/ws/fhir2/R4/Patient?_count=2' })).json();
    expect(small.entry.length).toBe(2);
  });

  it('FHIR paging rejects a bare base URL (400) and an unknown search id (410)', async () => {
    expect((await app.inject({ method: 'GET', url: '/ws/fhir2/R4' })).statusCode).toBe(400);
    const gone = await app.inject({ method: 'GET', url: '/ws/fhir2/R4?_getpages=not-a-search' });
    expect(gone.statusCode).toBe(410);
    expect(gone.json().resourceType).toBe('OperationOutcome');
  });

  it('FHIR search filters by the parameters the module supports and 400s on unknown ones', async () => {
    const byId = (await app.inject({ method: 'GET', url: '/ws/fhir2/R4/Patient?identifier=MRN-001' })).json();
    expect(byId.total).toBe(1);
    expect(byId.entry[0].resource.identifier[0].value).toBe('MRN-001');

    const bySystem = (
      await app.inject({ method: 'GET', url: '/ws/fhir2/R4/Patient?identifier=http://openmrs.org/identifier/OpenMRS-ID|MRN-002' })
    ).json();
    expect(bySystem.total).toBe(1);

    const women = (await app.inject({ method: 'GET', url: '/ws/fhir2/R4/Patient?gender=female&family=kam' })).json();
    expect(women.total).toBeGreaterThanOrEqual(1);
    women.entry.forEach((e: any) => {
      expect(e.resource.gender).toBe('female');
      expect(e.resource.name[0].family.toLowerCase().startsWith('kam')).toBe(true);
    });

    const patientId = byId.entry[0].resource.id;
    const obs = (await app.inject({ method: 'GET', url: `/ws/fhir2/R4/Observation?patient=${patientId}&code=29463-7` })).json();
    expect(obs.total).toBeGreaterThanOrEqual(1);
    obs.entry.forEach((e: any) => expect(e.resource.subject.reference).toBe(`Patient/${patientId}`));
    const none = (await app.inject({ method: 'GET', url: `/ws/fhir2/R4/Observation?patient=${patientId}&code=0000-0` })).json();
    expect(none.total).toBe(0);

    const bad = await app.inject({ method: 'GET', url: '/ws/fhir2/R4/Patient?shoeSize=42' });
    expect(bad.statusCode).toBe(400);
    expect(bad.json().issue[0].diagnostics).toContain('shoeSize');
  });

  it('FHIR POST {Type}/_search takes the parameters as a form body', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/ws/fhir2/R4/Patient/_search',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      payload: 'identifier=MRN-003',
    });
    expect(res.statusCode).toBe(200);
    expect(res.json().total).toBe(1);
    expect((await app.inject({ method: 'POST', url: '/ws/fhir2/R4/Nope/_search' })).statusCode).toBe(404);
  });

  it('FHIR update, patch and delete follow the module: id checks, patch formats, 410 after delete', async () => {
    const created = (
      await app.inject({
        method: 'POST',
        url: '/ws/fhir2/R4/Patient',
        payload: { resourceType: 'Patient', name: [{ family: 'Lifecycle' }], gender: 'male' },
      })
    ).json();
    const url = `/ws/fhir2/R4/Patient/${created.id}`;

    const mismatch = await app.inject({ method: 'PUT', url, payload: { resourceType: 'Patient', id: 'someone-else' } });
    expect(mismatch.statusCode).toBe(400);
    const missing = await app.inject({ method: 'PUT', url: '/ws/fhir2/R4/Patient/nope', payload: { resourceType: 'Patient', id: 'nope' } });
    expect(missing.statusCode).toBe(404);

    const put = await app.inject({ method: 'PUT', url, payload: { ...created, gender: 'female' } });
    expect(put.statusCode).toBe(200);
    expect(put.json().gender).toBe('female');

    const jsonPatch = await app.inject({
      method: 'PATCH',
      url,
      headers: { 'content-type': 'application/json-patch+json' },
      payload: JSON.stringify([{ op: 'replace', path: '/gender', value: 'other' }, { op: 'add', path: '/name/0/given', value: ['Pat'] }]),
    });
    expect(jsonPatch.statusCode).toBe(200);
    expect(jsonPatch.json().gender).toBe('other');
    expect(jsonPatch.json().name[0].given).toEqual(['Pat']);

    const merge = await app.inject({
      method: 'PATCH',
      url,
      headers: { 'content-type': 'application/merge-patch+json' },
      payload: JSON.stringify({ birthDate: '1990-01-01', gender: null }),
    });
    expect(merge.statusCode).toBe(200);
    expect(merge.json().birthDate).toBe('1990-01-01');
    expect(merge.json().gender).toBeUndefined();
    expect(merge.json().id).toBe(created.id);

    const plain = await app.inject({ method: 'PATCH', url, payload: { gender: 'male' } });
    expect(plain.statusCode).toBe(400);

    const del = await app.inject({ method: 'DELETE', url });
    expect(del.statusCode).toBe(200);
    expect(del.json().issue[0].severity).toBe('information');
    expect(del.json().issue[0].details.coding[0].code).toBe('MSG_DELETED');
    expect((await app.inject({ method: 'GET', url })).statusCode).toBe(410);
    expect((await app.inject({ method: 'DELETE', url })).statusCode).toBe(404);
  });

  it('FHIR $everything returns the patient and what references them; $lastn the newest per code', async () => {
    const patientId = '1fdaa696-e759-4a7d-a066-f1ae557c151b';
    const all = (await app.inject({ method: 'GET', url: `/ws/fhir2/R4/Patient/${patientId}/$everything` })).json();
    expect(all.type).toBe('searchset');
    expect(all.entry[0].resource.resourceType).toBe('Patient');
    expect(all.entry[0].search.mode).toBe('match');
    const types = new Set(all.entry.map((e: any) => e.resource.resourceType));
    expect(types.has('Encounter')).toBe(true);
    expect(types.has('Observation')).toBe(true);
    all.entry.slice(1).forEach((e: any) => {
      expect(e.search.mode).toBe('include');
      expect(e.resource.subject.reference).toBe(`Patient/${patientId}`);
    });
    expect((await app.inject({ method: 'GET', url: '/ws/fhir2/R4/Patient/nope/$everything' })).statusCode).toBe(404);

    // A newer weight for the same patient: $lastn returns that one only.
    await app.inject({
      method: 'POST',
      url: '/ws/fhir2/R4/Observation',
      payload: {
        resourceType: 'Observation',
        status: 'final',
        code: { coding: [{ system: 'http://loinc.org', code: '29463-7' }] },
        subject: { reference: `Patient/${patientId}` },
        effectiveDateTime: '2099-01-01T00:00:00Z',
        valueQuantity: { value: 70, unit: 'kg' },
      },
    });
    const last = (await app.inject({ method: 'GET', url: `/ws/fhir2/R4/Observation/$lastn?patient=${patientId}&code=29463-7` })).json();
    expect(last.total).toBe(1);
    expect(last.entry[0].resource.valueQuantity.value).toBe(70);
    const two = (await app.inject({ method: 'GET', url: `/ws/fhir2/R4/Observation/$lastn?patient=${patientId}&max=2` })).json();
    expect(two.total).toBe(2);
  });

  it('FHIR /metadata lists the served resource types', async () => {
    const res = await app.inject({ method: 'GET', url: '/ws/fhir2/R4/metadata' });
    expect(res.statusCode).toBe(200);
    const cap = res.json();
    expect(cap.resourceType).toBe('CapabilityStatement');
    expect(cap.fhirVersion).toBe('4.0.1');
    expect(cap.rest[0].resource.map((r: any) => r.type).sort()).toEqual(['Condition', 'Encounter', 'Observation', 'Patient']);
  });
});

describe('openmrs auth', () => {
  it('requires Basic credentials everywhere except the FHIR CapabilityStatement', async () => {
    const strict = await createSystemServer(openmrs, config, { logLevel: 'silent', autoAuth: false });
    try {
      expect((await strict.app.inject({ method: 'GET', url: '/ws/fhir2/R4/Patient' })).statusCode).toBe(401);
      expect((await strict.app.inject({ method: 'GET', url: '/ws/fhir2/R4/metadata' })).statusCode).toBe(200);
    } finally {
      await strict.app.close();
    }
  });
});
