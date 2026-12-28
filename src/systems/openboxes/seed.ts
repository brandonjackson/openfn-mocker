import type { DataStore } from '../../store.js';
import type { SystemConfig } from '../types.js';

/**
 * OpenBoxes seed (supply-chain / inventory Digital Public Good): two depots and
 * a health centre, a supplier, products in categories, stock by lot and bin, a
 * published stock list and an emergency one, a purchase order, and three stock
 * movements: one shipped and partly received, one being prepared, one entered
 * twice.
 *
 * Records are stored flat and linked by id; `views.ts` renders them the way
 * OpenBoxes does. Ids are 32-char hex strings, except the admin user (a stock
 * OpenBoxes install creates it as "1").
 */
export const ADMIN_USER_ID = '1';

export function id32(seed: string): string {
  let hex = '';
  for (let i = 0; i < seed.length && hex.length < 32; i++) hex += seed.charCodeAt(i).toString(16);
  return (hex + '00000000000000000000000000000000').slice(0, 32);
}

export const DEPOT_ACTIVITIES = ['MANAGE_INVENTORY', 'ADJUST_INVENTORY', 'SEND_STOCK', 'RECEIVE_STOCK', 'PLACE_REQUEST', 'FULFILL_REQUEST', 'PICK_STOCK', 'PUTAWAY_STOCK', 'PARTIAL_RECEIVING'];

export function seed(store: DataStore, _config: SystemConfig): void {
  const put = (collection: string, records: Array<Record<string, any> & { id: string }>) => {
    for (const r of records) store.create(collection, r.id, r);
  };

  const depot = id32('type-depot'), ward = id32('type-ward'), supplierType = id32('type-supplier'), bin = id32('type-bin');
  put('locationTypes', [
    { id: depot, name: 'Depot', description: 'Depot', locationTypeCode: 'DEPOT', supportedActivities: DEPOT_ACTIVITIES },
    { id: ward, name: 'Ward', description: 'Ward', locationTypeCode: 'WARD', supportedActivities: ['RECEIVE_STOCK', 'PLACE_REQUEST', 'PARTIAL_RECEIVING'] },
    { id: supplierType, name: 'Supplier', description: 'Supplier', locationTypeCode: 'SUPPLIER', supportedActivities: ['FULFILL_ORDER', 'SEND_STOCK', 'EXTERNAL'] },
    { id: bin, name: 'Bin Location', description: 'Bin location', locationTypeCode: 'BIN_LOCATION', supportedActivities: ['PICK_STOCK', 'PUTAWAY_STOCK'] },
  ]);

  const org = (id: string, code: string, name: string, partyRole: string) => ({ id, code, name, description: null, roleType: partyRole, dateCreated: '2024-01-02T09:00:00Z', lastUpdated: '2024-01-02T09:00:00Z' });
  const moh = id32('org-moh'), pharmaco = id32('org-pharmaco');
  put('organizations', [
    org(moh, 'MOHS', 'Ministry of Health and Sanitation', 'ROLE_ORGANIZATION'),
    org(pharmaco, 'PHCO', 'Pharmaco Supplies', 'ROLE_SUPPLIER'),
  ]);

  const location = (id: string, name: string, locationNumber: string, typeId: string, over: Record<string, any> = {}) => ({
    id, name, locationNumber, typeId, description: null, active: true, parentId: null, organizationId: moh, sortOrder: null, ...over,
  });
  const bo = id32('loc-depot-bo'), ngelehun = id32('loc-ngelehun'), kenema = id32('loc-depot-kenema');
  const binA = id32('bin-bo-a1'), binB = id32('bin-bo-b1');
  put('locations', [
    location(bo, 'Bo District Medical Store', 'BO-DMS', depot),
    location(ngelehun, 'Ngelehun CHC', 'NG-CHC', ward),
    location(kenema, 'Kenema District Medical Store', 'KE-DMS', depot),
    location(id32('loc-pharmaco'), 'Pharmaco Supplies', 'PHCO', supplierType, { organizationId: pharmaco }),
    location(binA, 'A-01', 'BO-A-01', bin, { parentId: bo }),
    location(binB, 'B-01', 'BO-B-01', bin, { parentId: bo }),
  ]);

  const antimalarials = id32('cat-antimalarials'), essential = id32('cat-essential'), diagnostics = id32('cat-diagnostics'), root = id32('cat-root');
  const category = (id: string, name: string, parentId: string | null) => ({ id, name, parentId, description: null, sortOrder: 0 });
  put('categories', [
    category(root, 'ROOT', null),
    category(antimalarials, 'Antimalarials', root),
    category(essential, 'Essential Medicines', root),
    category(diagnostics, 'Diagnostics', root),
  ]);

  const act = id32('prod-act'), ors = id32('prod-ors'), rdt = id32('prod-rdt');
  const product = (id: string, productCode: string, name: string, categoryId: string, pricePerUnit: number) => ({
    id, productCode, name, categoryId, pricePerUnit, description: null, unitOfMeasure: 'EA', lotAndExpiryControl: true, active: true,
    dateCreated: '2024-01-05T08:00:00Z', lastUpdated: '2024-01-05T08:00:00Z',
  });
  put('products', [
    product(act, 'MAL-ACT-001', 'Artemether/Lumefantrine 20/120mg', antimalarials, 1.2),
    product(ors, 'ORS-001', 'Oral Rehydration Salts', essential, 0.1),
    product(rdt, 'MAL-RDT-001', 'Malaria Rapid Diagnostic Test', diagnostics, 0.45),
  ]);

  // --- People. A user is a person with a username and roles. ---
  put('persons', [
    {
      id: ADMIN_USER_ID, firstName: 'Mr', lastName: 'Administrator', email: 'admin@example.org', username: 'admin', phoneNumber: '+23276000100', active: true, roles: ['ROLE_ADMIN'],
      locationRoles: [{ id: id32('lr-admin-bo'), locationId: bo }, { id: id32('lr-admin-kenema'), locationId: kenema }],
    },
    { id: id32('person-fatmata'), firstName: 'Fatmata', lastName: 'Koroma', email: 'fatmata@example.org', username: null, phoneNumber: '+23276000101', active: true, roles: null, locationRoles: [] },
  ]);

  // --- Stock: each lot, and how much of it each depot (and bin) holds ---
  put('lots', [
    { id: id32('lot-act-1'), productId: act, lotNumber: 'ACT-2024-A', expirationDate: '2027-08-31' },
    { id: id32('lot-act-2'), productId: act, lotNumber: 'ACT-2024-B', expirationDate: '2028-01-31' },
    { id: id32('lot-rdt-1'), productId: rdt, lotNumber: 'RDT-2024-A', expirationDate: '2027-03-31' },
    { id: id32('lot-ors-1'), productId: ors, lotNumber: 'ORS-2024-A', expirationDate: '2028-06-30' },
  ]);
  const stock = (id: string, lotId: string, locationId: string, binId: string | null, quantity: number) => ({ id: id32(id), lotId: id32(lotId), locationId, binId, quantity });
  put('stock', [
    stock('stk-1', 'lot-act-1', bo, binA, 1200),
    stock('stk-2', 'lot-act-1', kenema, null, 800),
    stock('stk-3', 'lot-act-2', kenema, null, 450),
    stock('stk-4', 'lot-rdt-1', bo, binB, 300),
    stock('stk-5', 'lot-ors-1', bo, binB, 5000),
  ]);
  const level = (id: string, productId: string, minQuantity: number, reorderQuantity: number, maxQuantity: number) => ({ id: id32(id), productId, locationId: bo, minQuantity, reorderQuantity, maxQuantity });
  put('inventoryLevels', [level('lvl-act', act, 1000, 1500, 4000), level('lvl-rdt', rdt, 500, 1000, 3000), level('lvl-ors', ors, 1000, 2000, 6000)]);

  // --- Stock list: what Ngelehun CHC is resupplied with every month ---
  put('stocklists', [
    { id: id32('stl-ngelehun'), name: 'Ngelehun monthly resupply', originId: bo, destinationId: ngelehun, requestedById: ADMIN_USER_ID, isPublished: true, replenishmentPeriod: 30, dateCreated: '2024-02-01T08:00:00Z' },
    { id: id32('stl-emergency'), name: 'Ngelehun emergency kit', originId: bo, destinationId: ngelehun, requestedById: ADMIN_USER_ID, isPublished: false, replenishmentPeriod: null, dateCreated: '2024-02-05T08:00:00Z' },
  ]);
  put('stocklistItems', [
    { id: id32('sli-act'), stocklistId: id32('stl-ngelehun'), productId: act, maxQuantity: 500 },
    { id: id32('sli-ors-kit'), stocklistId: id32('stl-emergency'), productId: ors, maxQuantity: 1000 },
    { id: id32('sli-rdt'), stocklistId: id32('stl-ngelehun'), productId: rdt, maxQuantity: 300 },
  ]);

  // --- Purchase order placed with the supplier ---
  put('purchaseOrders', [
    { id: id32('po-0001'), orderNumber: 'PO-2024-0001', name: 'Antimalarials Q2', status: 'PLACED', originId: id32('loc-pharmaco'), destinationId: bo, dateOrdered: '2024-03-01T00:00:00Z', orderedById: ADMIN_USER_ID,
      items: [{ id: id32('poi-0001-1'), productId: act, quantity: 5000, unitPrice: 1.1 }, { id: id32('poi-0001-2'), productId: rdt, quantity: 2000, unitPrice: 0.4 }] },
  ]);

  // --- Stock movements. `status` is the requisition's. ---
  const movement = (id: string, identifier: string, status: string, shipmentId: string, dateRequested: string, over: Record<string, any> = {}) => ({
    id, identifier, description: 'Monthly resupply', status, originId: bo, destinationId: ngelehun, requestedById: ADMIN_USER_ID, dateRequested, dateCreated: dateRequested, stocklistId: null, requestType: null,
    shipmentId, dateShipped: null, expectedDeliveryDate: null, shipmentType: 'Land', trackingNumber: null, driverName: null, comments: null, ...over,
  });
  const line = (id: string, movementId: string, productId: string, quantityRequested: number, sortOrder: number, lotId: string | null = null) => ({
    id: id32(id), movementId, productId, quantityRequested, quantityRevised: null, reasonCode: null, comments: null, sortOrder, lotId, quantityPicked: null, palletName: null, boxName: null, recipientId: null,
  });
  put('stockMovements', [
    movement(id32('sm-0001'), 'SL-2024-0001', 'ISSUED', id32('shp-0001'), '2024-03-10', { dateShipped: '2024-03-12T08:00:00Z', expectedDeliveryDate: '2024-03-14T08:00:00Z', driverName: 'Sahr Bangura' }),
    movement(id32('sm-0002'), 'SL-2024-0002', 'CREATED', id32('shp-0002'), '2024-04-10'),
    movement(id32('sm-0003'), 'SL-2024-0003', 'CREATED', id32('shp-0003'), '2024-04-11', { description: 'Entered twice by mistake' }),
  ]);
  put('movementLines', [
    { ...line('smi-0001-1', id32('sm-0001'), act, 500, 0, id32('lot-act-1')), quantityPicked: 500 },
    { ...line('smi-0001-2', id32('sm-0001'), rdt, 300, 1, id32('lot-rdt-1')), quantityPicked: 300 },
    line('smi-0002-1', id32('sm-0002'), act, 400, 0),
    line('smi-0003-1', id32('sm-0003'), act, 400, 0),
    line('smi-0003-2', id32('sm-0003'), rdt, 100, 1),
  ]);

  // --- Receiving: one completed receipt. 300 of the 500 ACT shipped and all 300 RDTs arrived. ---
  put('receipts', [
    {
      id: id32('rcp-0001'), receiptStatus: 'RECEIVED', shipmentId: id32('shp-0001'), dateDelivered: '2024-03-14T10:30:00Z', recipientId: ADMIN_USER_ID,
      dateCreated: '2024-03-14T10:35:00Z', lastUpdated: '2024-03-14T10:50:00Z',
      items: [
        { id: id32('rci-0001-1'), lineId: id32('smi-0001-1'), quantityReceived: 300, quantityCanceled: 0, comment: 'Two cartons still in transit' },
        { id: id32('rci-0001-2'), lineId: id32('smi-0001-2'), quantityReceived: 300, quantityCanceled: 0 },
      ],
    },
  ]);
}
