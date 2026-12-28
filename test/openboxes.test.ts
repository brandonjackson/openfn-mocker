import { describe, it, expect } from 'vitest';
import { createSystemServer } from '../src/server.js';
import openboxes from '../src/systems/openboxes/plugin.js';

const config = { port: 0 };
const boot = () => createSystemServer(openboxes, config, { logLevel: 'silent' });

describe('openboxes', () => {
  it('POST /api/login answers plain text and sets the session cookie', async () => {
    const { app } = await boot();
    const res = await app.inject({ method: 'POST', url: '/api/login', payload: { username: 'a', password: 'b' } });
    expect(res.statusCode).toBe(200);
    expect(res.headers['content-type']).toMatch(/^text\/html/);
    expect(res.body).toBe('Authentication was successful');
    expect(String(res.headers['set-cookie'])).toMatch(/^JSESSIONID=/);
    // The adaptor posts to `${baseUrl}/login`; the mount-root alias serves it.
    const root = await app.inject({ method: 'POST', url: '/login', payload: { username: 'a', password: 'b' } });
    expect(root.statusCode).toBe(200);
    await app.close();
  });

  it('lists products under { data, totalCount }, paged by max/offset', async () => {
    const { app } = await boot();
    const res = await app.inject({ method: 'GET', url: '/api/products' });
    expect(res.statusCode).toBe(200);
    expect(res.json().data.length).toBe(3);
    expect(res.json().totalCount).toBe(3);
    const paged = await app.inject({ method: 'GET', url: '/api/products?max=1&offset=1' });
    expect(paged.json().data.length).toBe(1);
    expect(paged.json().totalCount).toBe(3);
    await app.close();
  });

  it('creates a product as { product } (200), then reads, updates and deletes it', async () => {
    const { app, store } = await boot();
    const refused = await app.inject({ method: 'POST', url: '/api/products', payload: { name: 'No category' } });
    expect(refused.statusCode).toBe(400);
    expect(refused.json().errorMessages).toEqual(['Property [category] cannot be null', 'Property [productType] cannot be null']);
    const create = await app.inject({
      method: 'POST',
      url: '/api/products',
      payload: { productCode: 'NEW-001', name: 'New Product', category: { id: store.list('categories')[1].id }, productType: { id: 'DEFAULT' } },
    });
    expect(create.statusCode).toBe(200);
    const id = create.json().product.id;
    expect(id).toMatch(/^[0-9a-f]{32}$/);

    const read = await app.inject({ method: 'GET', url: `/api/products/${id}` });
    expect(read.json().data.name).toBe('New Product');

    const post = await app.inject({ method: 'POST', url: `/api/products/${id}`, payload: { description: 'd' } });
    expect(post.statusCode).toBe(200);
    expect(post.json().data).toMatchObject({ id, name: 'New Product', description: 'd' });

    const put = await app.inject({ method: 'PUT', url: `/api/products/${id}`, payload: { name: 'Renamed' } });
    expect(put.json().data).toMatchObject({ id, name: 'Renamed', description: 'd' });

    const del = await app.inject({ method: 'DELETE', url: `/api/products/${id}` });
    expect(del.statusCode).toBe(204);
    expect(del.body).toBe('');

    const gone = await app.inject({ method: 'GET', url: `/api/products/${id}` });
    expect(gone.statusCode).toBe(404);
    expect(gone.json()).toMatchObject({ errorCode: 404 });
    await app.close();
  });

  it('creates locations with 200', async () => {
    const { app, store } = await boot();
    const type = store.list('locationTypes', (t) => t.locationTypeCode === 'WARD')[0].id;
    const loc = await app.inject({ method: 'POST', url: '/api/locations', payload: { name: 'Ward X', locationType: { id: type } } });
    expect(loc.statusCode).toBe(200);
    expect(loc.json().data).toMatchObject({ name: 'Ward X', locationType: { locationTypeCode: 'WARD' }, hasPartialReceivingSupport: true });
    await app.close();
  });

  it('lists stock movements only with a direction and one end', async () => {
    const { app, store } = await boot();
    const origin = store.list('locations', (l) => l.name.startsWith('Bo '))[0].id;
    const list = (q: string) => app.inject({ method: 'GET', url: `/api/stockMovements${q}` });
    for (const q of ['', '?max=5', '?direction=OUTBOUND', `?origin=${origin}`]) expect((await list(q)).statusCode).toBe(400);
    const out = await list(`?direction=OUTBOUND&origin=${origin}&max=1`);
    expect([out.json().data.length, out.json().totalCount]).toEqual([1, 3]);
    expect(out.json().data[0].dateRequested).toBe('03/10/2024');
    const part = await list(`?direction=OUTBOUND&origin=${origin}&receiptStatusCode=PARTIALLY_RECEIVED`);
    expect(part.json().data.map((m: any) => m.identifier)).toEqual(['SL-2024-0001']);
    await app.close();
  });

  it('runs a resupply: stock list, revise, pick, ship, receive, moving stock', async () => {
    const { app, store } = await boot();
    const by = (c: string, test: (r: any) => boolean) => store.list(c, test)[0].id;
    const [bo, clinic, act] = [by('locations', (l) => l.name.startsWith('Bo ')), by('locations', (l) => l.name === 'Ngelehun CHC'), by('products', (p) => p.productCode === 'MAL-ACT-001')];
    const call = async (method: 'GET' | 'POST', url: string, payload?: any) => {
      const res = await app.inject({ method, url, payload });
      return { status: res.statusCode, body: res.body ? res.json() : undefined, headers: res.headers };
    };
    const held = async (location: string) =>
      (await call('GET', `/api/products/${act}/availableItems?location.id=${location}`)).body.data.reduce(([h, a]: number[], i: any) => [h + i.quantityOnHand, a + i.quantityAvailable], [0, 0]);

    const created = await call('POST', '/api/stockMovements', {
      'origin.id': bo, 'destination.id': clinic, 'requestedBy.id': '1', dateRequested: '04/15/2024', stocklist: { id: by('stocklists', (s) => s.isPublished) },
    });
    expect(created.status).toBe(201);
    const m = created.body.data;
    expect(m).toMatchObject({ statusCode: 'CREATED', lineItemCount: 2, name: 'BO-DMS-NG-CHC-15Apr2024-Ngelehunmonthlyresupply' });
    const line = m.lineItems.find((l: any) => l.product.id === act);

    const url = `/api/stockMovements/${m.id}`;
    expect((await call('POST', `${url}/status`, { status: 'DISPATCHED' })).status).toBe(400);
    // Revising needs a reason.
    expect((await call('POST', `${url}/reviseItems`, { lineItems: [{ id: line.id, quantityRevised: 450 }] })).status).toBe(400);
    expect((await call('POST', `${url}/reviseItems`, { lineItems: [{ id: line.id, quantityRevised: 450, reasonCode: 'LOW_STOCK' }] })).status).toBe(200);
    expect((await call('POST', `${url}/status`, { status: 'PICKING', createPicklist: true })).status).toBe(200);
    expect(await held(bo)).toEqual([1200, 750]);

    const shipped = await call('POST', `${url}/status`, { status: 'DISPATCHED' });
    expect([shipped.status, shipped.body]).toEqual([200, undefined]);
    expect((await call('GET', `${url}/status`)).body.data).toBe('ISSUED');
    expect(await held(bo)).toEqual([750, 750]);
    expect((await call('POST', `${url}/updateItems`, { lineItems: [] })).status).toBe(400);

    const shipment = `/api/partialReceiving/${m.associations.shipment.id}`;
    const receive = (quantityReceiving: number, receiptStatus: string) => call('POST', shipment, { receiptStatus, containers: [{ shipmentItems: [{ shipmentItemId: line.id, quantityReceiving }] }] });
    expect((await receive(451, 'COMPLETED')).status).toBe(400);
    // A pending receipt is only a draft; completing it moves the stock.
    expect((await receive(200, 'PENDING')).body.data.receiptId).not.toBeNull();
    expect(await held(clinic)).toEqual([0, 0]);
    expect((await receive(200, 'COMPLETED')).body.data).toEqual({});
    expect(await held(clinic)).toEqual([200, 200]);
    const left = (await call('GET', shipment)).body.data.containers[0].shipmentItems.find((i: any) => i.shipmentItemId === line.id);
    expect(left).toMatchObject({ quantityReceived: 200, quantityRemaining: 250, 'product.id': act });
    expect((await call('GET', url)).body.data.currentStatus).toBe('PARTIALLY_RECEIVED');

    await call('POST', shipment, { receiptStatus: 'ROLLBACK' });
    expect(await held(clinic)).toEqual([0, 0]);
    await app.close();
  });

  it('adds lines by product: { id } only, as the real binder reads them', async () => {
    const { app, store } = await boot();
    const m = store.list('stockMovements', (x) => x.identifier === 'SL-2024-0002')[0];
    const act = store.list('products')[0].id;
    const add = (line: any) => app.inject({ method: 'POST', url: `/api/stockMovements/${m.id}/updateItems`, payload: { lineItems: [line] } });
    expect((await add({ 'product.id': act, quantityRequested: 5 })).statusCode).toBe(400);
    const ok = await add({ product: { id: act }, quantityRequested: 5 });
    expect(ok.json().data.lineItemCount).toBe(2);
    const moved = await app.inject({ method: 'POST', url: `/api/stockMovements/${m.id}/updateRequisition`, payload: { description: 'x' } });
    expect([moved.statusCode, moved.headers.location]).toEqual([302, `/api/stockMovements/${m.id}`]);
    await app.close();
  });

  it('reports what to reorder at the chosen location', async () => {
    const { app, store } = await boot();
    const report = async (status: string) =>
      (await app.inject({ method: 'GET', url: `/api/facilities/any/inventories/reorderReport?inventoryLevelStatus=${status}` })).json().data.map((r: any) => [r.product.productCode, r.inventoryStatus, r.quantityToOrder]);
    expect(await report('BELOW_REORDER')).toEqual([['MAL-ACT-001', 'REORDER', 2800], ['MAL-RDT-001', 'LOW_STOCK', 2700]]);
    const kenema = store.list('locations', (l) => l.name.startsWith('Kenema'))[0].id;
    await app.inject({ method: 'POST', url: `/api/chooseLocation/${kenema}` });
    expect(await report('ALL_PRODUCTS')).toEqual([]);
    await app.close();
  });

  it('refuses to delete a record others refer to', async () => {
    const { app, store } = await boot();
    const res = await app.inject({ method: 'DELETE', url: `/api/products/${store.list('products')[0].id}` });
    expect(res.json()).toMatchObject({ errorCode: 500 });
    expect(store.count('products')).toBe(3);
    await app.close();
  });

  it('serves no PATCH, and no update for stock movements (as in the real API)', async () => {
    const { app, store } = await boot();
    const productId = store.list('products')[0].id;
    const smId = store.list('stockMovements')[0].id;
    expect((await app.inject({ method: 'PATCH', url: `/api/products/${productId}`, payload: {} })).statusCode).toBe(404);
    expect((await app.inject({ method: 'PUT', url: `/api/stockMovements/${smId}`, payload: {} })).statusCode).toBe(404);
    expect((await app.inject({ method: 'POST', url: `/api/stockMovements/${smId}`, payload: {} })).statusCode).toBe(404);
    await app.close();
  });

  it('reads a stock movement with its line-item count, and its line items', async () => {
    const { app, store } = await boot();
    const smId = store.list('stockMovements')[0].id;
    const read = await app.inject({ method: 'GET', url: `/api/stockMovements/${smId}` });
    expect(read.json().totalCount).toBe(2);
    const res = await app.inject({ method: 'GET', url: `/api/stockMovements/${smId}/stockMovementItems` });
    expect(res.statusCode).toBe(200);
    expect(res.json().data.length).toBe(2);
    await app.close();
  });

  it('lists a user\'s global and location roles, filtered by facility', async () => {
    const { app, store } = await boot();
    const res = await app.inject({ method: 'GET', url: '/api/users/1/roles' });
    expect(res.statusCode).toBe(200);
    expect(res.json().status).toBe(200);
    expect(res.json().data.roles.map((r: any) => r.roleType)).toEqual(['ROLE_ADMIN']);
    expect(res.json().data.locationRoles.length).toBe(2);
    const kenema = store.list('locations', (l) => l.name.startsWith('Kenema'))[0].id;
    const one = await app.inject({ method: 'GET', url: `/api/users/1/roles?facilityId=${kenema}` });
    expect(one.json().data.locationRoles.map((lr: any) => lr.location.id)).toEqual([kenema]);
    expect(one.json().data.roles.length).toBe(1);
    expect((await app.inject({ method: 'GET', url: '/api/users/nope/roles' })).statusCode).toBe(404);
    expect((await app.inject({ method: 'GET', url: '/api/users/1/roles?facilityId=nope' })).statusCode).toBe(404);
    // The adaptor's get('users/1/roles') lands on the mount-root alias.
    expect((await app.inject({ method: 'GET', url: '/users/1/roles' })).statusCode).toBe(200);
    await app.close();
  });

  it('lists the receipts of the shipment a stock movement points at', async () => {
    const { app, store } = await boot();
    const sm = store.list('stockMovements')[0];
    const read = await app.inject({ method: 'GET', url: `/api/stockMovements/${sm.id}` });
    const shipmentId = read.json().data.associations.shipment.id;
    const res = await app.inject({ method: 'GET', url: `/api/receipts/v2/shipment/${shipmentId}` });
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.count).toBe(1);
    expect(body.status).toBe(200);
    expect(body.data[0].receiptStatus).toBe('RECEIVED');
    expect(body.data[0].receiptItems.map((i: any) => i.quantityReceived)).toEqual([300, 300]);
    // Each receipt item points back at a line item of the movement.
    const lineIds = read.json().data.lineItems.map((li: any) => li.id);
    expect(body.data[0].receiptItems.every((i: any) => lineIds.includes(i.shipmentItemId))).toBe(true);
    expect((await app.inject({ method: 'GET', url: '/api/receipts/v2/shipment/nope' })).statusCode).toBe(404);
    await app.close();
  });

  it('reports lot availability across depots', async () => {
    const { app, store } = await boot();
    const act = store.list('products', (p) => p.productCode === 'MAL-ACT-001')[0].id;
    const url = '/api/products/inventoryItems/getAvailabilityInAllDepots';
    const res = await app.inject({
      method: 'POST',
      url,
      payload: { productLots: [{ product: act, lotNumber: 'ACT-2024-A' }, { product: { id: act }, lotNumber: 'ACT-2024-B' }, { product: act, lotNumber: 'NOPE' }] },
    });
    expect(res.statusCode).toBe(200);
    const data = res.json().data;
    expect(data.map((d: any) => [d.lotNumber, d.quantityOnHand, d.depots.length])).toEqual([
      ['ACT-2024-A', 2000, 2],
      ['ACT-2024-B', 450, 1],
    ]);
    expect(data[0].expirationDate).toBe('2027-08-31');
    expect((await app.inject({ method: 'POST', url, payload: {} })).statusCode).toBe(400);
    await app.close();
  });
});
