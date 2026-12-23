import { describe, it, expect } from 'vitest';
import { createSystemServer } from '../src/server.js';
import openlmis from '../src/systems/openlmis/plugin.js';
import { IDS } from '../src/systems/openlmis/seed.js';

const config = { port: 0 };

describe('openlmis', () => {
  it('POST /api/oauth/token returns an access_token', async () => {
    const { app } = await createSystemServer(openlmis, config, { logLevel: 'silent' });
    const res = await app.inject({ method: 'POST', url: '/api/oauth/token?grant_type=client_credentials' });
    expect(res.statusCode).toBe(200);
    expect(res.json().access_token).toBe('mock_openlmis_token');
    await app.close();
  });

  it('lists facilities in a Spring page envelope', async () => {
    const { app } = await createSystemServer(openlmis, config, { logLevel: 'silent' });
    const res = await app.inject({ method: 'GET', url: '/api/facilities' });
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(Array.isArray(body.content)).toBe(true);
    expect(body.totalElements).toBe(2);
    expect(body).toHaveProperty('totalPages');
    await app.close();
  });

  it('reads a single facility by id', async () => {
    const { app } = await createSystemServer(openlmis, config, { logLevel: 'silent' });
    const res = await app.inject({ method: 'GET', url: `/api/facilities/${IDS.facilityBo}` });
    expect(res.statusCode).toBe(200);
    expect(res.json().code).toBe('FAC001');
    await app.close();
  });

  it('initiates a requisition', async () => {
    const { app } = await createSystemServer(openlmis, config, { logLevel: 'silent' });
    const res = await app.inject({
      method: 'POST',
      url: `/api/requisitions/initiate?program=${IDS.programEpi}&facility=${IDS.facilityNgelehun}&emergency=false`,
    });
    expect(res.statusCode).toBe(201);
    expect(res.json().status).toBe('INITIATED');
    expect(res.json().emergency).toBe(false);
    await app.close();
  });

  it('honours the emergency flag when initiating a requisition', async () => {
    const { app } = await createSystemServer(openlmis, config, { logLevel: 'silent' });
    const res = await app.inject({
      method: 'POST',
      url: `/api/requisitions/initiate?program=${IDS.programEpi}&facility=${IDS.facilityNgelehun}&emergency=true`,
    });
    expect(res.statusCode).toBe(201);
    expect(res.json().emergency).toBe(true);
    await app.close();
  });

  it('404s an unknown orderable', async () => {
    const { app } = await createSystemServer(openlmis, config, { logLevel: 'silent' });
    const res = await app.inject({ method: 'GET', url: '/api/orderables/does-not-exist' });
    expect(res.statusCode).toBe(404);
    await app.close();
  });

  it('lists, reads and creates manufacturers', async () => {
    const { app } = await createSystemServer(openlmis, config, { logLevel: 'silent' });
    const list = await app.inject({ method: 'GET', url: '/api/manufacturers' });
    expect(list.json().totalElements).toBe(2);
    const one = await app.inject({ method: 'GET', url: `/api/manufacturers/${IDS.manufacturerCipla}` });
    expect(one.json().countryCode).toBe('IN');
    const created = await app.inject({
      method: 'POST',
      url: '/api/manufacturers',
      payload: { code: 'ABBOTT', name: 'Abbott Diagnostics', countryCode: 'US' },
    });
    expect(created.statusCode).toBe(201);
    expect(created.json().id).toBeTruthy();
    const invalid = await app.inject({ method: 'POST', url: '/api/manufacturers', payload: { name: 'No code' } });
    expect(invalid.statusCode).toBe(400);
    await app.close();
  });

  it('filters trade items and links a manufacturer on PUT', async () => {
    const { app } = await createSystemServer(openlmis, config, { logLevel: 'silent' });
    const all = await app.inject({ method: 'GET', url: '/api/tradeItems' });
    expect(all.json().totalElements).toBe(2);
    const byMaker = await app.inject({ method: 'GET', url: `/api/tradeItems?manufacturerId=${IDS.manufacturerCipla}` });
    expect(byMaker.json().content.map((t: any) => t.id)).toEqual([IDS.tradeItemCiplaAct]);
    // A GTIN-13 resolves the trade item stored in the 14-digit form.
    const byGtin = await app.inject({ method: 'GET', url: '/api/tradeItems?gtin=8809651234565' });
    expect(byGtin.json().content.map((t: any) => t.id)).toEqual([IDS.tradeItemSdbRdt]);

    const created = await app.inject({
      method: 'PUT',
      url: '/api/tradeItems',
      payload: { manufacturer: { code: 'CIPLA' }, gtin: '04012344' },
    });
    expect(created.statusCode).toBe(200);
    expect(created.json()).toMatchObject({
      manufacturerOfTradeItem: 'Cipla Ltd',
      manufacturer: { id: IDS.manufacturerCipla, code: 'CIPLA', name: 'Cipla Ltd' },
      gtin: '00000004012344',
    });
    // Updating in place: a null manufacturer removes the link, an omitted gtin clears it.
    const unlinked = await app.inject({
      method: 'PUT',
      url: '/api/tradeItems',
      payload: { id: created.json().id, manufacturer: null },
    });
    expect(unlinked.json()).toMatchObject({ id: created.json().id, manufacturer: null, manufacturerOfTradeItem: null });
    expect(unlinked.json().gtin).toBeUndefined();
    expect((await app.inject({ method: 'GET', url: '/api/tradeItems' })).json().totalElements).toBe(3);

    const unknown = await app.inject({ method: 'PUT', url: '/api/tradeItems', payload: { manufacturer: { code: 'NOPE' } } });
    expect(unknown.statusCode).toBe(400);
    const badGtin = await app.inject({ method: 'PUT', url: '/api/tradeItems', payload: { gtin: '04012345' } });
    expect(badGtin.statusCode).toBe(400);
    await app.close();
  });

  it('prepares a draft vaccine forecast from the catchment population', async () => {
    const { app } = await createSystemServer(openlmis, config, { logLevel: 'silent' });
    const settings = await app.inject({ method: 'GET', url: `/api/forecastingSettings?programId=${IDS.programEpi}` });
    expect(settings.json().content).toHaveLength(1);
    const none = await app.inject({ method: 'GET', url: `/api/forecastingSettings?programId=${IDS.programEssMeds}` });
    expect(none.json().totalElements).toBe(0);

    const res = await app.inject({
      method: 'POST',
      url: '/api/forecasts/prepare',
      payload: { facilityId: IDS.facilityNgelehun, programId: IDS.programEpi, targetYear: 2027, catchmentPopulation: 12500 },
    });
    expect(res.statusCode).toBe(201);
    const forecast = res.json();
    expect(forecast.status).toBe('DRAFT');
    const [vaccine, supply] = forecast.lineItems;
    // 12,500 x 3.5% = 438 infants; 438 x 0.9 / 0.5 = 789 doses (rounded up), plus 3 of 12 months' buffer.
    expect(vaccine).toMatchObject({ type: 'VACCINE', orderableId: IDS.orderableBcg, targetPopulation: 438, annualDemand: 789, bufferStock: 198, forecastedAmount: 987 });
    expect(supply).toMatchObject({ type: 'SUPPLY', orderableId: IDS.orderableBcgSyringe, forecastedAmount: 1086 });

    const noFacility = await app.inject({
      method: 'POST',
      url: '/api/forecasts/prepare',
      payload: { facilityId: 'nope', programId: IDS.programEpi, targetYear: 2027 },
    });
    expect(noFacility.statusCode).toBe(404);
    const badYear = await app.inject({
      method: 'POST',
      url: '/api/forecasts/prepare',
      payload: { facilityId: IDS.facilityNgelehun, programId: IDS.programEpi, targetYear: 27 },
    });
    expect(badYear.statusCode).toBe(400);
    await app.close();
  });

  it('takes a vaccine forecast through the workflow, a rejection and a new draft', async () => {
    const { app } = await createSystemServer(openlmis, config, { logLevel: 'silent' });
    const act = (id: string, action: string, payload?: any) => app.inject({ method: 'POST', url: `/api/forecasts/${id}/${action}`, payload });
    const prepare = (targetYear = 2027) =>
      app.inject({ method: 'POST', url: '/api/forecasts/prepare', payload: { facilityId: IDS.facilityNgelehun, programId: IDS.programEpi, targetYear, catchmentPopulation: 12500 } });
    const { id } = (await prepare()).json();
    expect((await act(id, 'approve')).json()).toEqual({ message: 'Cannot approve a forecast in status DRAFT.', messageKey: 'buq.error.forecast.status.invalid' });
    expect((await act(id, 'submit')).json().status).toBe('SUBMITTED');
    // Only a DRAFT or REJECTED forecast can be prepared again.
    expect((await prepare()).json().messageKey).toBe('buq.error.forecast.notDraft');
    expect((await act(id, 'authorize')).json()).toMatchObject({ status: 'AUTHORIZED', supervisoryNodeId: IDS.supervisoryNodeBo });
    expect((await act(id, 'reject', { rejectionReasonIds: [] })).statusCode).toBe(400);
    const rejected = (await act(id, 'reject', { rejectionReasonIds: ['r1', 'r1'] })).json();
    expect(rejected).toMatchObject({ status: 'REJECTED', supervisoryNodeId: null });
    expect(rejected.statusChanges.at(-1).rejection).toEqual({ rejectionReasonIds: ['r1'], generalComments: null });

    const again = (await prepare()).json();
    expect(again).toMatchObject({ id, status: 'DRAFT' });
    expect(again.statusChanges.map((s: any) => s.status)).toEqual(['DRAFT', 'SUBMITTED', 'AUTHORIZED', 'REJECTED', 'DRAFT']);
    for (const action of ['submit', 'authorize', 'approve']) expect((await act(id, action)).statusCode).toBe(200);
    const read = await app.inject({ method: 'GET', url: `/api/forecasts/${id}` });
    expect(read.json()).toMatchObject({ status: 'APPROVED', supervisoryNodeId: IDS.supervisoryNodeBo });
    expect(read.json().productsWithoutSetting).toBeUndefined();
    expect((await app.inject({ method: 'DELETE', url: `/api/forecasts/${id}` })).statusCode).toBe(400);
    expect((await act('nope', 'submit')).statusCode).toBe(404);
    await app.close();
  });

  it('searches vaccine forecasts and lists those waiting for approval', async () => {
    const { app } = await createSystemServer(openlmis, config, { logLevel: 'silent' });
    const get = (url: string) => app.inject({ method: 'GET', url: `/api/forecasts${url}` });
    const open = (await get('?targetYear=2026&status=DRAFT&status=SUBMITTED&size=10&page=0')).json();
    expect(open.content.map((f: any) => f.id)).toEqual([IDS.forecastDraft, IDS.forecastSubmitted]);
    expect(open.content[0].lineItems).toBeUndefined();
    expect(open.content[0].statusChanges).toBeUndefined();
    expect((await get(`?facilityId=${IDS.facilityBo}`)).json().totalElements).toBe(3);
    for (const bad of ['?status=NOPE', '?targetYear=soon', '?year=2026']) {
      expect((await get(bad)).json().messageKey).toBe('buq.error.forecast.search.parameter.invalid');
    }
    const waiting = (await get(`/forApproval?programId=${IDS.programEpi}`)).json();
    expect(waiting.content.map((f: any) => f.id).sort()).toEqual([IDS.forecastAuthorized, IDS.forecastRejectable]);
    expect((await get('/forApproval')).statusCode).toBe(400);
    expect((await app.inject({ method: 'DELETE', url: `/api/forecasts/${IDS.forecastDisposable}` })).statusCode).toBe(204);
    expect((await get(`/${IDS.forecastDisposable}`)).statusCode).toBe(404);
    await app.close();
  });

  it('walks a requisition through submit, authorize and approve', async () => {
    const { app } = await createSystemServer(openlmis, config, { logLevel: 'silent' });
    const early = await app.inject({ method: 'POST', url: `/api/requisitions/${IDS.requisitionEpi}/approve` });
    expect(early.statusCode).toBe(400);
    for (const [action, status] of [['submit', 'SUBMITTED'], ['authorize', 'AUTHORIZED'], ['approve', 'APPROVED']]) {
      const res = await app.inject({ method: 'POST', url: `/api/requisitions/${IDS.requisitionEpi}/${action}` });
      expect(res.statusCode).toBe(200);
      expect(res.json()).toMatchObject({ id: IDS.requisitionEpi, status, facility: { code: 'FAC002' }, program: { code: 'PRG002' } });
    }
    const search = await app.inject({ method: 'GET', url: `/api/requisitions/search?requisitionStatus=APPROVED&program=${IDS.programEpi}` });
    expect(search.json().content.map((r: any) => r.id)).toEqual([IDS.requisitionEpi]);
    const missing = await app.inject({ method: 'POST', url: '/api/requisitions/nope/submit' });
    expect(missing.statusCode).toBe(404);
    await app.close();
  });

  it('serves orders, proofs of delivery and stock on hand', async () => {
    const { app } = await createSystemServer(openlmis, config, { logLevel: 'silent' });
    const orders = await app.inject({ method: 'GET', url: `/api/orders?supplyingFacilityId=${IDS.facilityBo}&status=SHIPPED` });
    expect(orders.json().content[0].id).toBe(IDS.orderEssMeds);
    const none = await app.inject({ method: 'GET', url: '/api/orders?status=ORDERED' });
    expect(none.json().totalElements).toBe(0);
    const pods = await app.inject({ method: 'GET', url: `/api/proofsOfDelivery?orderId=${IDS.orderEssMeds}` });
    expect(pods.json().content[0]).toMatchObject({ id: IDS.podEssMeds, shipment: { id: IDS.shipmentEssMeds } });
    expect(pods.json().content[0]).not.toHaveProperty('orderId');

    const base = `/api/v2/stockCardSummaries?facilityId=${IDS.facilityNgelehun}&programId=${IDS.programEssMeds}`;
    const soh = await app.inject({ method: 'GET', url: base });
    expect(soh.json().content.map((s: any) => s.stockOnHand)).toEqual([1240, 0]);
    const nonEmpty = await app.inject({ method: 'GET', url: `${base}&nonEmptyOnly=true` });
    expect(nonEmpty.json().totalElements).toBe(1);
    const noParams = await app.inject({ method: 'GET', url: '/api/v2/stockCardSummaries' });
    expect(noParams.statusCode).toBe(400);
    await app.close();
  });

  it('records a stock event by code and creates a facility', async () => {
    const { app } = await createSystemServer(openlmis, config, { logLevel: 'silent' });
    const event = await app.inject({
      method: 'POST',
      url: '/api/public/stockEvents',
      payload: { facility: 'FAC002', program: 'PRG001', items: [{ orderable: 'C100', quantity: 240 }] },
    });
    expect(event.statusCode).toBe(201);
    expect(event.json()).toMatch(/^[0-9a-f-]{36}$/);
    const unknown = await app.inject({
      method: 'POST',
      url: '/api/public/stockEvents',
      payload: { facility: 'FAC002', program: 'PRG001', items: [{ orderable: 'NOPE', quantity: 1 }] },
    });
    expect(unknown.statusCode).toBe(400);

    const facility = await app.inject({
      method: 'POST',
      url: '/api/facilities',
      payload: { code: 'FAC003', name: 'Tikonko CHC', geographicZone: { id: IDS.geoZoneBo }, type: { id: IDS.facilityTypeHealthCenter }, active: true, enabled: true },
    });
    expect(facility.statusCode).toBe(201);
    expect(facility.json()).toMatchObject({ code: 'FAC003', geographicZone: { code: 'BO' }, type: { code: 'health_center' } });
    const badZone = await app.inject({
      method: 'POST',
      url: '/api/facilities',
      payload: { code: 'FAC004', geographicZone: { id: 'nope' }, type: { id: IDS.facilityTypeHealthCenter }, active: true, enabled: true },
    });
    expect(badZone.statusCode).toBe(400);
    await app.close();
  });

  it('codes requisitions and finds them by code', async () => {
    const { app } = await createSystemServer(openlmis, config, { logLevel: 'silent' });
    const found = await app.inject({ method: 'GET', url: '/api/requisitions/search?code=REQ-FAC002-PRG001-202403-0001' });
    expect(found.statusCode).toBe(200);
    expect(found.json().content.map((r: any) => r.id)).toEqual([IDS.requisitionEssMedsAuthorized]);
    expect(found.json().content[0].code).toBe('REQ-FAC002-PRG001-202403-0001');

    const url = `/api/requisitions/initiate?program=${IDS.programEpi}&facility=${IDS.facilityNgelehun}&emergency=false`;
    const month = new Date().toISOString().slice(0, 7).replace('-', '');
    const first = await app.inject({ method: 'POST', url });
    const second = await app.inject({ method: 'POST', url });
    expect(first.json().code).toBe(`REQ-FAC002-PRG002-${month}-0001`);
    expect(second.json().code).toBe(`REQ-FAC002-PRG002-${month}-0002`);
    await app.close();
  });

  it('versions an orderable on PUT and rejects a mismatched id', async () => {
    const { app } = await createSystemServer(openlmis, config, { logLevel: 'silent' });
    const res = await app.inject({
      method: 'PUT',
      url: `/api/orderables/${IDS.orderableRdt}`,
      payload: { id: IDS.orderableRdt, productCode: 'C200', netContent: 25, packRoundingThreshold: 5, roundToZero: true },
    });
    expect(res.statusCode).toBe(200);
    expect(res.json().meta.versionNumber).toBe(2);
    const mismatch = await app.inject({ method: 'PUT', url: `/api/facilities/${IDS.facilityBo}`, payload: { id: IDS.facilityNgelehun, code: 'FAC001' } });
    expect(mismatch.statusCode).toBe(400);
    await app.close();
  });

  it('searches, reads and registers commodity types', async () => {
    const { app } = await createSystemServer(openlmis, config, { logLevel: 'silent' });
    const all = (await app.inject({ method: 'GET', url: '/api/commodityTypes' })).json();
    expect(all.content.map((c: any) => c.name)).toEqual(['Anti-infective drugs', 'Antimalarials', 'Rapid diagnostic test kits']);
    const desc = (await app.inject({ method: 'GET', url: '/api/commodityTypes?sort=name,desc' })).json();
    expect(desc.content[0].name).toBe('Rapid diagnostic test kits');
    const children = (await app.inject({ method: 'GET', url: `/api/commodityTypes?parentId=${IDS.commodityTypeAntiInfectives}` })).json();
    expect(children.content.map((c: any) => c.id)).toEqual([IDS.commodityTypeAntimalarials]);
    const byName = (await app.inject({ method: 'GET', url: '/api/commodityTypes?name=RAPID&classificationSystem=unspsc' })).json();
    expect(byName.totalElements).toBe(1);
    expect((await app.inject({ method: 'GET', url: '/api/commodityTypes?sort=colour' })).statusCode).toBe(400);

    const one = await app.inject({ method: 'GET', url: `/api/commodityTypes/${IDS.commodityTypeAntimalarials}` });
    expect(one.statusCode).toBe(200);
    expect(one.json().parent.name).toBe('Anti-infective drugs');
    expect(one.json().parent).not.toHaveProperty('parent');
    expect((await app.inject({ method: 'GET', url: '/api/commodityTypes/00000000-0000-0000-0000-000000000000' })).statusCode).toBe(404);

    const items = await app.inject({ method: 'GET', url: `/api/commodityTypes/${IDS.commodityTypeAntimalarials}/tradeItems` });
    expect(items.json()).toEqual([IDS.tradeItemCiplaAct]);

    const created = await app.inject({
      method: 'PUT',
      url: '/api/commodityTypes',
      payload: { name: 'Antimycobacterials', classificationSystem: 'UNSPSC', classificationId: '51101600', parent: { id: IDS.commodityTypeAntiInfectives } },
    });
    expect(created.statusCode).toBe(200);
    expect(created.json().parent.id).toBe(IDS.commodityTypeAntiInfectives);
    expect((await app.inject({ method: 'GET', url: `/api/commodityTypes?parentId=${IDS.commodityTypeAntiInfectives}` })).json().totalElements).toBe(2);
    const orphan = await app.inject({ method: 'PUT', url: '/api/commodityTypes', payload: { name: 'X', classificationSystem: 'UNSPSC', classificationId: '1', parent: { id: 'nope' } } });
    expect(orphan.statusCode).toBe(400);
    expect((await app.inject({ method: 'PUT', url: '/api/commodityTypes', payload: { name: 'X' } })).statusCode).toBe(400);
    await app.close();
  });
  it('searches orderables by code, name, program, trade item and commodity type', async () => {
    const { app } = await createSystemServer(openlmis, config, { logLevel: 'silent' });
    const codes = async (qs: string) =>
      (await app.inject({ method: 'GET', url: `/api/orderables?${qs}` })).json().content.map((o: any) => o.productCode);
    expect(await codes(`commodityTypeId=${IDS.commodityTypeAntimalarials}`)).toEqual(['C100']);
    expect(await codes(`tradeItemId=${IDS.tradeItemSdbRdt}&tradeItemId=${IDS.tradeItemCiplaAct}`).then((c) => c.sort())).toEqual(['C100', 'C200']);
    expect(await codes(`tradeItemId=${IDS.tradeItemSdbRdt}&commodityTypeId=${IDS.commodityTypeAntimalarials}`)).toEqual([]);
    expect(await codes('code=c1')).toEqual(['C100']);
    expect(await codes('exactCode=V100&exactCode=V200').then((c) => c.sort())).toEqual(['V100', 'V200']);
    expect(await codes('name=bcg&program=prg002').then((c) => c.sort())).toEqual(['V100', 'V200']);
    expect(await codes('program=PRG001').then((c) => c.sort())).toEqual(['C100', 'C200']);
    expect((await codes('')).length).toBe(4);
    await app.close();
  });
  it('searches, reads, registers and updates lots', async () => {
    const { app } = await createSystemServer(openlmis, config, { logLevel: 'silent' });
    const codes = async (qs: string) =>
      (await app.inject({ method: 'GET', url: `/api/lots?${qs}` })).json().content.map((l: any) => l.lotCode).sort();
    expect(await codes('')).toEqual(['AL2601A', 'AL2607B', 'RDT2603']);
    expect(await codes(`tradeItemId=${IDS.tradeItemCiplaAct}`)).toEqual(['AL2601A', 'AL2607B']);
    expect(await codes(`tradeItemId=${IDS.tradeItemCiplaAct}&tradeItemIdIgnored=true`)).toHaveLength(3);
    expect(await codes(`orderableId=${IDS.orderableAct}&expirationDateFrom=2027-06-01`)).toEqual(['AL2607B']);
    expect(await codes(`orderableId=${IDS.orderableBcg}`)).toEqual([]);
    expect(await codes('lotCode=al26')).toEqual(['AL2601A', 'AL2607B']);
    expect(await codes('exactCode=RDT2603&lotCode=AL')).toEqual(['RDT2603']);
    expect(await codes('expirationDateTo=2027-03-31')).toEqual(['AL2601A', 'RDT2603']);
    const both = await app.inject({ method: 'GET', url: `/api/lots?tradeItemId=${IDS.tradeItemSdbRdt}&orderableId=${IDS.orderableRdt}` });
    expect(both.statusCode).toBe(400);

    const one = await app.inject({ method: 'GET', url: `/api/lots/${IDS.lotSdbRdt2603}` });
    expect(one.json().tradeItemId).toBe(IDS.tradeItemSdbRdt);
    expect((await app.inject({ method: 'GET', url: '/api/lots/00000000-0000-0000-0000-000000000000' })).statusCode).toBe(404);

    const lot = { lotCode: 'AL2612C', expirationDate: '2027-12-31', tradeItemId: IDS.tradeItemCiplaAct };
    const created = await app.inject({ method: 'POST', url: '/api/lots', payload: lot });
    expect(created.statusCode).toBe(201);
    expect(created.json()).toMatchObject({ ...lot, active: true, manufactureDate: null });
    const dup = await app.inject({ method: 'POST', url: '/api/lots', payload: { ...lot, lotCode: 'al2612c' } });
    expect(dup.json().messageKey).toBe('referenceData.error.lot.lotCode.mustBeUnique');
    const otherItem = await app.inject({ method: 'POST', url: '/api/lots', payload: { ...lot, tradeItemId: IDS.tradeItemSdbRdt } });
    expect(otherItem.statusCode).toBe(201);
    expect((await app.inject({ method: 'POST', url: '/api/lots', payload: { lotCode: 'X', tradeItemId: 'nope' } })).statusCode).toBe(400);
    expect((await app.inject({ method: 'POST', url: '/api/lots', payload: { tradeItemId: IDS.tradeItemSdbRdt } })).statusCode).toBe(400);

    const updated = await app.inject({ method: 'PUT', url: `/api/lots/${IDS.lotCiplaAct2601}`, payload: { lotCode: 'AL2601A', tradeItemId: IDS.tradeItemCiplaAct, active: false } });
    expect(updated.statusCode).toBe(200);
    expect(updated.json().active).toBe(false);
    expect((await app.inject({ method: 'PUT', url: '/api/lots/00000000-0000-0000-0000-000000000000', payload: lot })).statusCode).toBe(404);
    await app.close();
  });

  it('drafts, edits and sends a transfer request', async () => {
    const { app } = await createSystemServer(openlmis, config, { logLevel: 'silent' });
    const partners = await app.inject({
      method: 'GET',
      url: `/api/transfers/partners?facilityId=${IDS.facilityNgelehun}&programId=${IDS.programEssMeds}&direction=SEND`,
    });
    expect(partners.json().map((f: any) => f.code)).toEqual(['FAC001']);
    expect((await app.inject({ method: 'GET', url: '/api/transfers/partners' })).json().messageKey).toBe('fulfillment.error.transfer.required');

    const pair = { requestingFacility: { id: IDS.facilityBo }, supplyingFacility: { id: IDS.facilityNgelehun }, program: { id: IDS.programEssMeds } };
    const created = await app.inject({ method: 'POST', url: '/api/transfers/requests', payload: pair });
    expect(created.statusCode).toBe(201);
    const order = created.json();
    expect(order).toMatchObject({ type: 'TRANSFER_REQUEST', status: 'CREATING', externalId: null, processingPeriod: null, receivingFacility: { code: 'FAC001' } });
    const self = await app.inject({ method: 'POST', url: '/api/transfers/requests', payload: { ...pair, supplyingFacility: pair.requestingFacility } });
    expect(self.json().messageKey).toBe('fulfillment.error.transfer.invalidPair');

    const url = `/api/transfers/requests/${order.id}`;
    const line = (orderedQuantity: number) => ({ orderable: { id: IDS.orderableAct, versionNumber: 1 }, orderedQuantity });
    const edited = await app.inject({ method: 'PUT', url, payload: { orderLineItems: [line(60)] } });
    expect(edited.json().orderLineItems[0]).toMatchObject({ orderedQuantity: 60, orderable: { productCode: 'C100' } });
    expect((await app.inject({ method: 'PUT', url, payload: { orderLineItems: [line(1), line(2)] } })).statusCode).toBe(400);
    const nothing = await app.inject({ method: 'PUT', url: `${url}/send`, payload: { orderLineItems: [line(0)] } });
    expect(nothing.json().messageKey).toBe('fulfillment.error.transfer.nothingToSend');
    const sent = await app.inject({ method: 'PUT', url: `${url}/send`, payload: { orderLineItems: [line(60)] } });
    expect([sent.statusCode, sent.body]).toEqual([200, '']);
    expect((await app.inject({ method: 'GET', url: `/api/orders/${order.id}` })).json().status).toBe('ORDERED');
    const again = await app.inject({ method: 'PUT', url, payload: { orderLineItems: [line(1)] } });
    expect(again.json().messageKey).toBe('fulfillment.error.orderUpdate.invalidStatus');

    const notTransfer = await app.inject({ method: 'PUT', url: `/api/transfers/requests/${IDS.orderEssMeds}`, payload: {} });
    expect(notTransfer.json().messageKey).toBe('fulfillment.error.transfer.notTransferRequest');
    expect((await app.inject({ method: 'PUT', url: '/api/transfers/requests/nope', payload: {} })).statusCode).toBe(404);
    await app.close();
  });

  it('pushes stock to a partner: order, stock issue and proof of delivery', async () => {
    const { app } = await createSystemServer(openlmis, config, { logLevel: 'silent' });
    const onHand = async () =>
      (await app.inject({ method: 'GET', url: `/api/v2/stockCardSummaries?facilityId=${IDS.facilityNgelehun}&programId=${IDS.programEssMeds}` }))
        .json().content[0].stockOnHand;
    const send = (lineItems: unknown[]) =>
      app.inject({
        method: 'POST',
        url: '/api/transfers/send',
        payload: { programId: IDS.programEssMeds, supplyingFacilityId: IDS.facilityNgelehun, receivingFacilityId: IDS.facilityBo, lineItems },
      });
    const act = { id: IDS.orderableAct, versionNumber: 1 };
    const res = await send([{ orderable: act, lotId: IDS.lotCiplaAct2601, quantity: 30 }, { orderable: act, quantity: 10 }]);
    expect(res.statusCode).toBe(201);
    // One order line per product; the proof of delivery keeps the lots apart.
    expect(res.json()).toMatchObject({ type: 'TRANSFER_PUSH', status: 'SHIPPED', orderLineItems: [{ orderedQuantity: 40 }] });
    expect(await onHand()).toBe(1200);
    const pods = await app.inject({ method: 'GET', url: '/api/proofsOfDelivery?type=TRANSFER_PUSH' });
    expect(pods.json().content[0].lineItems).toHaveLength(2);

    // Rejected as a whole: the first line alone would have been possible.
    const short = await send([{ orderable: act, quantity: 5 }, { orderable: { id: IDS.orderableRdt, versionNumber: 1 }, quantity: 1 }]);
    expect(short.statusCode).toBe(400);
    expect(await onHand()).toBe(1200);
    const key = async (lines: unknown[]) => (await send(lines)).json().messageKey.split('.').pop();
    expect(await key([])).toBe('nothingToSend');
    expect(await key([{ orderable: act, quantity: 0 }])).toBe('invalidQuantity');
    expect(await key([{ orderable: act, quantity: 1 }, { orderable: act, quantity: 1 }])).toBe('duplicateLineItem');
    expect(await key([{ orderable: { ...act, versionNumber: 9 }, quantity: 1 }])).toBe('orderableNotFound');
    await app.close();
  });

  it('filters orders by type, and requisitionless leaves transfers out', async () => {
    const { app } = await createSystemServer(openlmis, config, { logLevel: 'silent' });
    const ids = async (qs: string) => (await app.inject({ method: 'GET', url: `/api/orders?${qs}` })).json().content.map((o: any) => o.id);
    expect(await ids('type=TRANSFER_REQUEST&type=TRANSFER_PUSH')).toEqual([IDS.transferRequestAct]);
    expect(await ids('requisitionless=false')).toEqual([IDS.orderEssMeds]);
    expect(await ids('requisitionless=true')).toEqual([]);
    expect((await app.inject({ method: 'GET', url: '/api/orders?type=GIFT' })).statusCode).toBe(400);
    expect((await app.inject({ method: 'GET', url: '/api/orders/nope' })).statusCode).toBe(404);
    await app.close();
  });
});
