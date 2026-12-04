import { describe, it, expect, afterAll } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { createSystemServer } from '../src/server.js';
import dhis2 from '../src/systems/dhis2/plugin.js';

const config = { port: 0, version: '2.39' };
const openServers: FastifyInstance[] = [];

async function boot() {
  const { app, store } = await createSystemServer(dhis2, config, { logLevel: 'silent' });
  openServers.push(app);
  return { app, store };
}

afterAll(async () => {
  await Promise.all(openServers.map((a) => a.close()));
});

describe('dhis2', () => {
  it('GET /api/system/info returns version + contextPath', async () => {
    const { app } = await boot();
    const res = await app.inject({ method: 'GET', url: '/api/system/info' });
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.version).toBe('2.39');
    expect(typeof body.serverDate).toBe('string');
    expect(body.contextPath).toContain('http://localhost:');
    // The one field DHIS2's own spec marks required on this resource.
    expect(body.sessionTimeout).toBe(3600);
  });

  it('serves the metadata fields DHIS2 marks required on each resource', async () => {
    const { app } = await boot();
    const ous = await app.inject({ method: 'GET', url: '/api/organisationUnits?fields=*' });
    for (const ou of ous.json().organisationUnits) {
      expect(ou.aggregationType).toBe('NONE');
      // openingDate is a date-time, not a bare calendar date.
      expect(ou.openingDate).toMatch(/T\d{2}:\d{2}:\d{2}/);
    }

    const program = await app.inject({ method: 'GET', url: '/api/programs/IpHINAT79UW' });
    const p = program.json();
    for (const field of [
      'accessLevel',
      'featureType',
      'version',
      'expiryDays',
      'completeEventsExpiryDays',
      'openDaysAfterCoEndDate',
      'maxTeiCountToReturn',
      'minAttributesRequiredToSearch',
    ]) {
      expect(p[field]).toBeDefined();
    }
    // Nested metadata stays an id-only reference, as DHIS2 returns it unfiltered.
    expect(p.trackedEntityType).toEqual({ id: 'nEenWmSyUEp' });

    const tet = await app.inject({ method: 'GET', url: '/api/trackedEntityTypes/nEenWmSyUEp' });
    expect(tet.json().featureType).toBe('NONE');
    expect(tet.json().minAttributesRequiredToSearch).toBe(1);
  });

  it('GET /api/organisationUnits returns pager + resource-typed array with seed data', async () => {
    const { app } = await boot();
    const res = await app.inject({ method: 'GET', url: '/api/organisationUnits?fields=id,name,level,parent' });
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.pager).toMatchObject({ page: 1, pageSize: 50, pageCount: 1, total: 3 });
    expect(Array.isArray(body.organisationUnits)).toBe(true);
    expect(body.organisationUnits).toHaveLength(3);
    const facility = body.organisationUnits.find((o: any) => o.name === 'Ngelehun CHC');
    expect(facility.parent.id).toBe('O6uvpzGd5pu');
    expect(facility.level).toBe(3);
  });

  it('supports ?filter=field:eq:value', async () => {
    const { app } = await boot();
    const res = await app.inject({
      method: 'GET',
      url: '/api/organisationUnits?filter=' + encodeURIComponent('name:eq:Bo'),
    });
    const body = res.json();
    expect(body.pager.total).toBe(1);
    // A list with no `fields` renders DHIS2's ID_NAME preset.
    expect(body.organisationUnits[0]).toEqual({ id: 'O6uvpzGd5pu', displayName: 'Bo' });
  });

  it('supports ?paging=false (no pager, all items)', async () => {
    const { app } = await boot();
    const res = await app.inject({ method: 'GET', url: '/api/dataElements?paging=false&fields=id,name,valueType' });
    const body = res.json();
    expect(body.pager).toBeUndefined();
    expect(body.dataElements).toHaveLength(5);
    expect(body.dataElements[0].valueType).toBeTruthy();
  });

  it('GET single org unit by uid returns the object directly; 404 when missing', async () => {
    const { app } = await boot();
    const ok = await app.inject({ method: 'GET', url: '/api/organisationUnits/DiszpKrYNg8' });
    expect(ok.statusCode).toBe(200);
    expect(ok.json().name).toBe('Ngelehun CHC');

    const missing = await app.inject({ method: 'GET', url: '/api/organisationUnits/doesNotExist' });
    expect(missing.statusCode).toBe(404);
    expect(missing.json().httpStatusCode).toBe(404);
  });

  it('programs list includes a program with two stages', async () => {
    const { app } = await boot();
    const res = await app.inject({ method: 'GET', url: '/api/programs?fields=id,programStages[id,name]' });
    const prog = res.json().programs.find((p: any) => p.id === 'IpHINAT79UW');
    expect(prog.programStages).toHaveLength(2);
    expect(prog.programStages[0]).toEqual({ id: 'A03MvHHogjR', name: 'Birth' });
    // Unexpanded, a nested collection comes back as id-only references.
    const single = await app.inject({ method: 'GET', url: '/api/programs/IpHINAT79UW' });
    expect(single.json().programStages).toEqual([{ id: 'A03MvHHogjR' }, { id: 'ZzYYXq4fJie' }]);
  });

  it('POST /api/trackedEntityInstances (legacy) returns ImportSummaries and is read-back-able', async () => {
    const { app, store } = await boot();
    const res = await app.inject({
      method: 'POST',
      url: '/api/trackedEntityInstances',
      payload: {
        trackedEntityType: 'nEenWmSyUEp',
        orgUnit: 'DiszpKrYNg8',
        attributes: [{ attribute: 'w75KJ2mc4zz', value: 'Jane' }],
      },
    });
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.httpStatusCode).toBe(200);
    expect(body.response.responseType).toBe('ImportSummaries');
    expect(body.response.status).toBe('SUCCESS');
    expect(body.response.imported).toBe(1);
    expect(body.response.importSummaries[0].responseType).toBe('ImportSummary');
    expect(body.response.importSummaries[0].importCount.imported).toBe(1);
    const uid = body.response.importSummaries[0].reference;
    expect(res.headers.location).toContain(`/api/trackedEntityInstances/${uid}`);
    // 11-char uid, first char a letter.
    expect(uid).toMatch(/^[A-Za-z][A-Za-z0-9]{10}$/);

    // Read back via the list.
    const list = await app.inject({ method: 'GET', url: '/api/trackedEntityInstances' });
    const found = list
      .json()
      .trackedEntityInstances.find((t: any) => t.trackedEntityInstance === uid);
    expect(found).toBeTruthy();
    expect(found.orgUnit).toBe('DiszpKrYNg8');
    expect(store.get('trackedEntityInstances', uid)).toBeTruthy();
  });

  it('POST /api/events stores under the event uid', async () => {
    const { app } = await boot();
    const res = await app.inject({
      method: 'POST',
      url: '/api/events',
      payload: {
        program: 'IpHINAT79UW',
        programStage: 'A03MvHHogjR',
        orgUnit: 'DiszpKrYNg8',
        eventDate: '2024-02-01',
        status: 'COMPLETED',
        dataValues: [{ dataElement: 'qrur9Dvnyt5', value: '22' }],
      },
    });
    expect(res.statusCode).toBe(200);
    const uid = res.json().response.importSummaries[0].reference;
    const list = await app.inject({ method: 'GET', url: '/api/events' });
    expect(list.json().events.find((e: any) => e.event === uid)).toBeTruthy();
  });

  it('POST /api/dataValueSets reports imported count and reads back flattened dataValues', async () => {
    const { app } = await boot();
    const res = await app.inject({
      method: 'POST',
      url: '/api/dataValueSets',
      payload: {
        dataSet: 'pBOMPrpg1QX',
        period: '202401',
        orgUnit: 'DiszpKrYNg8',
        dataValues: [
          { dataElement: 'FTRrcoaog83', categoryOptionCombo: 'HllvX50cXC0', value: '120' },
          { dataElement: 'fbfJHSPpUQD', value: '10' },
        ],
      },
    });
    expect(res.statusCode).toBe(200);
    expect(res.json().response.importCount.imported).toBe(2);

    const read = await app.inject({ method: 'GET', url: '/api/dataValueSets' });
    expect(read.json().dataValues.length).toBeGreaterThanOrEqual(2);
  });

  it('POST /api/metadata ingests a bundle and returns stats', async () => {
    const { app } = await boot();
    const res = await app.inject({
      method: 'POST',
      url: '/api/metadata',
      payload: {
        organisationUnits: [{ id: 'newOrgUnit1', name: 'New Clinic', level: 3 }],
        dataElements: [{ name: 'New DE', valueType: 'TEXT' }, { name: 'Another DE', valueType: 'NUMBER' }],
      },
    });
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.status).toBe('OK');
    expect(body.response.responseType).toBe('ImportReport');
    expect(body.response.stats.created).toBe(3);
    expect(body.response.stats.total).toBe(3);
    expect(body.response.typeReports).toHaveLength(2);

    const ou = await app.inject({ method: 'GET', url: '/api/organisationUnits/newOrgUnit1' });
    expect(ou.statusCode).toBe(200);
    expect(ou.json().name).toBe('New Clinic');
  });

  it('trackedEntityTypes list has two seeded types', async () => {
    const { app } = await boot();
    const res = await app.inject({ method: 'GET', url: '/api/trackedEntityTypes' });
    expect(res.json().trackedEntityTypes).toHaveLength(2);
  });

  it('accepts an optional API version segment (/api/{version}/...)', async () => {
    const { app } = await boot();
    const res = await app.inject({ method: 'GET', url: '/api/42/organisationUnits' });
    expect(res.statusCode).toBe(200);
    // Same seeded org units as the versionless path, via the generic layer.
    expect(res.json().organisationUnits).toHaveLength(3);

    const info = await app.inject({ method: 'GET', url: '/api/40/system/info' });
    expect(info.statusCode).toBe(200);
    expect(info.json().version).toBe('2.39');
  });

  it('new Tracker API: POST /api/tracker imports and GET /api/tracker/:type reads back', async () => {
    const { app } = await boot();
    const res = await app.inject({
      method: 'POST',
      url: '/api/tracker',
      query: { async: 'false', importStrategy: 'CREATE_AND_UPDATE' },
      payload: {
        trackedEntities: [
          { trackedEntityType: 'nEenWmSyUEp', orgUnit: 'DiszpKrYNg8', attributes: [] },
        ],
        events: [{ program: 'IpHINAT79UW', orgUnit: 'DiszpKrYNg8', status: 'ACTIVE' }],
      },
    });
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.status).toBe('OK');
    expect(body.stats.created).toBe(2);
    expect(body.bundleReport.typeReportMap.TRACKED_ENTITY.stats.created).toBe(1);
    expect(body.bundleReport.typeReportMap.EVENT.stats.created).toBe(1);

    // The seed carries one tracked entity (PQfMcpmXeFE); the import adds one.
    const te = await app.inject({ method: 'GET', url: '/api/tracker/trackedEntities' });
    expect(te.statusCode).toBe(200);
    expect(te.json().instances).toHaveLength(2);
    expect(te.json().total).toBe(2);
  });

  it('serves the seeded tracked entity and the seeded legacy (≤2.40) tracked entity instance', async () => {
    const { app } = await boot();
    const te = await app.inject({ method: 'GET', url: '/api/tracker/trackedEntities/PQfMcpmXeFE' });
    expect(te.statusCode).toBe(200);
    expect(te.json().trackedEntity).toBe('PQfMcpmXeFE');

    const tei = await app.inject({ method: 'GET', url: '/api/trackedEntityInstances/LcRd6Nyaq7T' });
    expect(tei.statusCode).toBe(200);
    expect(tei.json().trackedEntityInstance).toBe('LcRd6Nyaq7T');
    expect(tei.json().attributes).toHaveLength(2);

    const put = await app.inject({
      method: 'PUT',
      url: '/api/trackedEntityInstances/LcRd6Nyaq7T',
      payload: { trackedEntityType: 'nEenWmSyUEp', orgUnit: 'DiszpKrYNg8', attributes: [] },
    });
    expect(put.statusCode).toBe(200);
    expect(put.json().response.responseType).toBe('ImportSummary');
    expect(put.json().response.importCount.updated).toBe(1);
  });

  it('GET /api/analytics returns a headers/rows grid', async () => {
    const { app } = await boot();
    const res = await app.inject({
      method: 'GET',
      url: '/api/analytics?dimension=dx:fbfJHSPpUQD&dimension=pe:202401',
    });
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(Array.isArray(body.headers)).toBe(true);
    expect(Array.isArray(body.rows)).toBe(true);
    expect(body.rows.length).toBeGreaterThanOrEqual(1);
    expect(body.metaData.items).toBeTruthy();
    // The grid describes its own dimensions.
    expect(body.width).toBe(body.headers.length);
    expect(body.headerWidth).toBe(body.headers.length);
    expect(body.visibleWidth).toBe(body.headers.length);
    expect(body.height).toBe(body.rows.length);
    expect(body.lastDataRow).toBe(false);
  });

  it('GET /api/schemas lists schemas; /api/schemas/:type returns one', async () => {
    const { app } = await boot();
    const all = await app.inject({ method: 'GET', url: '/api/schemas' });
    expect(all.json().schemas.length).toBeGreaterThan(0);
    const one = await app.inject({ method: 'GET', url: '/api/schemas/dataElement' });
    expect(one.statusCode).toBe(200);
    expect(one.json().plural).toBe('dataElements');
    expect(typeof one.json().order).toBe('number');
  });

  it('generic classic CRUD works for an unseeded resourceType (dataSets)', async () => {
    const { app } = await boot();
    const create = await app.inject({
      method: 'POST',
      url: '/api/dataSets',
      payload: { name: 'Monthly Report', periodType: 'Monthly' },
    });
    // A metadata create answers 201 Created with an ObjectReport.
    expect(create.statusCode).toBe(201);
    expect(create.json().response).toMatchObject({ responseType: 'ObjectReport', klass: 'org.hisp.dhis.dataset.DataSet' });
    const uid = create.json().response.uid;
    expect(uid).toMatch(/^[A-Za-z][A-Za-z0-9]{10}$/);

    const list = await app.inject({ method: 'GET', url: '/api/dataSets' });
    expect(list.json().dataSets.find((d: any) => d.id === uid)).toBeTruthy();

    const patch = await app.inject({
      method: 'PATCH',
      url: `/api/dataSets/${uid}`,
      payload: { name: 'Renamed Report' },
    });
    expect(patch.statusCode).toBe(200);
    const read = await app.inject({ method: 'GET', url: `/api/dataSets/${uid}` });
    expect(read.json().name).toBe('Renamed Report');

    // DHIS2's own PATCH body is an RFC 6902 JSON Patch.
    const jsonPatch = await app.inject({
      method: 'PATCH',
      url: `/api/dataSets/${uid}`,
      headers: { 'content-type': 'application/json-patch+json' },
      payload: JSON.stringify([{ op: 'replace', path: '/name', value: 'Patched Report' }]),
    });
    expect(jsonPatch.statusCode).toBe(200);
    expect(jsonPatch.json().response.responseType).toBe('ObjectReport');
    const reread = await app.inject({ method: 'GET', url: `/api/dataSets/${uid}` });
    expect(reread.json().name).toBe('Patched Report');

    const put = await app.inject({ method: 'PUT', url: '/api/dataSets/doesNotExist1', payload: { name: 'x' } });
    expect(put.statusCode).toBe(404);

    const del = await app.inject({ method: 'DELETE', url: `/api/dataSets/${uid}` });
    expect(del.statusCode).toBe(200);
    const gone = await app.inject({ method: 'GET', url: `/api/dataSets/${uid}` });
    expect(gone.statusCode).toBe(404);
  });
});
