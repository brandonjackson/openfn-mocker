import type { DataStore } from '../../store.js';
import type { SystemConfig } from '../types.js';

/**
 * OpenBoxes seed (supply-chain / inventory Digital Public Good). Seeds a couple
 * of depots (locations), products, and a stock movement — the resources the
 * openboxes adaptor reads and writes. OpenBoxes ids are 32-char hex strings and
 * every response nests payloads under a `data` key.
 *
 * Also seeded, for the read endpoints a receiving or stock-visibility workflow
 * calls: the admin user's global and location roles, the shipment behind the
 * stock movement (its id is at `associations.shipment.id`, as
 * StockMovement.toJson writes it) with one completed partial receipt, and the
 * lots of two products with the depots holding them.
 */

/** The seeded admin user's id (a stock OpenBoxes install creates it as "1"). */
export const ADMIN_USER_ID = '1';

export function id32(seed: string): string {
  let hex = '';
  for (let i = 0; i < seed.length && hex.length < 32; i++) hex += seed.charCodeAt(i).toString(16);
  return (hex + '00000000000000000000000000000000').slice(0, 32);
}

export function seed(store: DataStore, _config: SystemConfig): void {
  const locations = [
    { id: id32('loc-depot-bo'), name: 'Bo District Medical Store', locationNumber: 'BO-DMS', locationType: { name: 'Depot' }, active: true },
    { id: id32('loc-ngelehun'), name: 'Ngelehun CHC', locationNumber: 'NG-CHC', locationType: { name: 'Ward' }, active: true },
    { id: id32('loc-depot-kenema'), name: 'Kenema District Medical Store', locationNumber: 'KE-DMS', locationType: { name: 'Depot' }, active: true },
  ];
  const simple = (l: (typeof locations)[number]) => ({ id: l.id, name: l.name, locationNumber: l.locationNumber, active: l.active });
  const [depotBo, ngelehun, depotKenema] = locations;
  for (const l of locations) store.create('locations', l.id, l);

  const products = [
    { id: id32('prod-act'), productCode: 'MAL-ACT-001', name: 'Artemether/Lumefantrine 20/120mg', category: { name: 'Antimalarials' }, unitOfMeasure: 'EA', active: true },
    { id: id32('prod-ors'), productCode: 'ORS-001', name: 'Oral Rehydration Salts', category: { name: 'Essential Medicines' }, unitOfMeasure: 'EA', active: true },
    { id: id32('prod-rdt'), productCode: 'MAL-RDT-001', name: 'Malaria Rapid Diagnostic Test', category: { name: 'Diagnostics' }, unitOfMeasure: 'EA', active: true },
  ];
  for (const p of products) store.create('products', p.id, p);

  store.create('stockMovements', id32('sm-0001'), {
    id: id32('sm-0001'),
    name: 'SL-2024-0001',
    identifier: 'SL-2024-0001',
    origin: { id: id32('loc-depot-bo'), name: 'Bo District Medical Store' },
    destination: { id: id32('loc-ngelehun'), name: 'Ngelehun CHC' },
    dateRequested: '03/10/2024',
    statusCode: 'DISPATCHED',
    associations: {
      requisition: { id: id32('sm-0001'), requestNumber: 'SL-2024-0001', status: 'ISSUED' },
      shipment: { id: id32('shp-0001'), shipmentNumber: 'SL-2024-0001', status: 'PARTIALLY_RECEIVED' },
      shipments: [{ id: id32('shp-0001'), shipmentNumber: 'SL-2024-0001', status: 'PARTIALLY_RECEIVED' }],
      documents: [],
    },
    lineItems: [
      {
        id: id32('smi-0001-1'),
        product: { id: id32('prod-act'), productCode: 'MAL-ACT-001', name: 'Artemether/Lumefantrine 20/120mg' },
        quantityRequested: 500,
        quantityShipped: 500,
        sortOrder: 0,
      },
      {
        id: id32('smi-0001-2'),
        product: { id: id32('prod-rdt'), productCode: 'MAL-RDT-001', name: 'Malaria Rapid Diagnostic Test' },
        quantityRequested: 300,
        quantityShipped: 300,
        sortOrder: 1,
      },
    ],
  });

  // --- Users and their roles (GET /api/users/:userId/roles) ---
  const admin = {
    id: ADMIN_USER_ID, name: 'Mr Administrator', email: 'admin@example.org', phoneNumber: '+23276000100',
    dateCreated: '2024-01-02T09:00:00Z', lastUpdated: '2024-01-02T09:00:00Z', active: true,
  };
  const roleAdmin = { id: id32('role-admin'), name: 'Admin', roleType: 'ROLE_ADMIN', description: 'Role that represents users with administrative privileges' };
  const roleManager = { id: id32('role-manager'), name: 'Manager', roleType: 'ROLE_MANAGER', description: 'Role that represents managers who have unrestricted access to manage a location' };
  store.create('users', admin.id, {
    ...admin,
    username: 'admin',
    roles: [roleAdmin],
    locationRoles: [
      { id: id32('lr-admin-bo'), location: simple(depotBo), role: roleManager },
      { id: id32('lr-admin-kenema'), location: simple(depotKenema), role: roleManager },
    ],
  });

  // --- Inventory lots and the depots holding them (POST .../getAvailabilityInAllDepots) ---
  const lots = [
    { id: id32('lot-act-1'), productId: id32('prod-act'), lotNumber: 'ACT-2024-A', expirationDate: '2026-08-31',
      depots: [{ depot: simple(depotBo), quantityOnHand: 1200 }, { depot: simple(depotKenema), quantityOnHand: 800 }] },
    { id: id32('lot-act-2'), productId: id32('prod-act'), lotNumber: 'ACT-2024-B', expirationDate: '2027-01-31',
      depots: [{ depot: simple(depotKenema), quantityOnHand: 450 }] },
    { id: id32('lot-rdt-1'), productId: id32('prod-rdt'), lotNumber: 'RDT-2024-A', expirationDate: '2026-03-31',
      depots: [{ depot: simple(depotBo), quantityOnHand: 300 }] },
  ];
  for (const lot of lots) store.create('lots', lot.id, lot);

  // --- Receiving v2: one completed partial receipt of the seeded shipment ---
  // (300 of the 500 ACT shipped and all 300 RDTs were received at Ngelehun CHC.)
  const lotRef = (lot: (typeof lots)[number], product: (typeof products)[number]) => ({
    id: lot.id,
    product: { id: product.id, productCode: product.productCode, name: product.name },
    lotNumber: lot.lotNumber,
    expirationDate: lot.expirationDate,
  });
  const receiptId = id32('rcp-0001');
  store.create('receipts', receiptId, {
    id: receiptId,
    receiptStatus: 'RECEIVED',
    shipmentId: id32('shp-0001'),
    dateDelivered: '2024-03-14T10:30:00Z',
    recipientId: admin.id,
    dateCreated: '2024-03-14T10:35:00Z',
    lastUpdated: '2024-03-14T10:50:00Z',
    receiptItems: [
      {
        id: id32('rci-0001-1'), receiptId, shipmentItemId: id32('smi-0001-1'), recipient: admin,
        productLot: lotRef(lots[0], products[0]), binLocation: simple(ngelehun),
        quantityReceived: 300, quantityCanceled: 0, comment: 'Two cartons still in transit', isSplitItem: false,
      },
      {
        id: id32('rci-0001-2'), receiptId, shipmentItemId: id32('smi-0001-2'), recipient: admin,
        productLot: lotRef(lots[2], products[2]), binLocation: simple(ngelehun),
        quantityReceived: 300, quantityCanceled: 0, isSplitItem: false,
      },
    ],
  });
}
