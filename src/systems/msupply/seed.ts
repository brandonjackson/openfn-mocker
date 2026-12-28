import type { DataStore } from '../../store.js';
import type { SystemConfig } from '../types.js';

/**
 * Open mSupply seed: one dispensing store (`store-a`, a district hospital) with
 * a supplier and two customers, a small catalogue, stock batches in two
 * locations, and the documents a workflow meets: an outbound shipment that has
 * shipped and one just started, an inbound shipment on its way, a requisition
 * sent and one in draft, a patient, and an unacknowledged cold-chain breach. Records are stored flat, linked by
 * id; `resolvers.ts` turns them into GraphQL objects.
 *
 * Stock on hand is not stored: it is the sum of an item's stock lines.
 */
export const STORE_ID = 'store-a';
export const USER_ID = 'user-admin';

/** Average monthly consumption per item, in units (ItemStatsNode). */
export const AMC: Record<string, number> = {
  'item-amox-500': 700,
  'item-para-500': 2500,
  'item-ors-sachet': 300,
  'item-measles-vac': 40,
};

export function seed(store: DataStore, _config: SystemConfig): void {
  const put = (collection: string, records: Array<Record<string, any> & { id: string }>) => {
    for (const r of records) store.create(collection, r.id, r);
  };

  put('stores', [
    { id: STORE_ID, code: 'BDH', storeName: 'Bo District Hospital', nameId: 'name-store-a', siteId: 2 },
    { id: 'store-b', code: 'CMS', storeName: 'Central Medical Store', nameId: 'supplier-1', siteId: 1 },
  ]);

  const name = (id: string, code: string, label: string, over: Record<string, any> = {}) => ({
    id, code, name: label, type: 'FACILITY', isCustomer: false, isSupplier: false, isManufacturer: false, isDonor: false,
    phone: null, email: null, address1: null, country: 'Sierra Leone', storeId: null, ...over,
  });
  put('names', [
    name('name-store-a', 'BDH', 'Bo District Hospital', { type: 'STORE', storeId: STORE_ID }),
    name('supplier-1', 'CMS', 'Central Medical Store', { type: 'STORE', isSupplier: true, storeId: 'store-b', email: 'orders@cms.example.org' }),
    name('customer-1', 'NGE', 'Ngelehun CHC', { isCustomer: true, phone: '+232 76 000 201' }),
    name('customer-2', 'TIK', 'Tikonko CHC', { isCustomer: true, phone: '+232 76 000 202' }),
  ]);

  const item = (id: string, code: string, label: string, unitName: string, defaultPackSize: number, over: Record<string, any> = {}) => ({
    id, code, name: label, unitName, defaultPackSize, type: 'STOCK', isVaccine: false, doses: 0, universalCode: '', masterListId: 'list-essential', ...over,
  });
  put('items', [
    item('item-amox-500', 'AMX500', 'Amoxicillin 500mg Capsules', 'Capsule', 100, { universalCode: '1a2b3c' }),
    item('item-para-500', 'PCM500', 'Paracetamol 500mg Tablets', 'Tablet', 1000),
    item('item-ors-sachet', 'ORS01', 'Oral Rehydration Salts Sachet', 'Sachet', 50),
    item('item-measles-vac', 'MEA10', 'Measles Vaccine 10 dose vial', 'Vial', 10, { isVaccine: true, doses: 10, masterListId: 'list-epi' }),
  ]);
  put('masterLists', [
    { id: 'list-essential', code: 'EML', name: 'Essential Medicines', description: 'National essential medicines list' },
    { id: 'list-epi', code: 'EPI', name: 'Immunisation', description: 'Vaccines and injection supplies' },
  ]);

  put('locations', [
    { id: 'loc-main', code: 'A1', name: 'Main shelf', onHold: false },
    { id: 'loc-fridge', code: 'F1', name: 'Vaccine fridge', onHold: false },
  ]);
  const batch = (id: string, itemId: string, lot: string, expiryDate: string, packSize: number, packs: number, cost: number, over: Record<string, any> = {}) => ({
    id, itemId, storeId: STORE_ID, batch: lot, expiryDate, packSize, availableNumberOfPacks: packs, totalNumberOfPacks: packs,
    costPricePerPack: cost, sellPricePerPack: cost, onHold: false, note: null, locationId: 'loc-main', supplierName: 'Central Medical Store', barcode: null, ...over,
  });
  put('stockLines', [
    batch('stock-amox-1', 'item-amox-500', 'AMX-2401', '2027-02-28', 100, 12, 4.5),
    batch('stock-amox-2', 'item-amox-500', 'AMX-2407', '2028-01-31', 100, 30, 4.8),
    batch('stock-para-1', 'item-para-500', 'PCM-2311', '2028-05-31', 1000, 15, 9),
    batch('stock-ors-1', 'item-ors-sachet', 'ORS-2402', '2027-01-31', 50, 16, 5, { availableNumberOfPacks: 15 }),
    batch('stock-measles-1', 'item-measles-vac', 'MV-2405', '2027-03-31', 10, 8, 22, { locationId: 'loc-fridge' }),
  ]);

  const invoice = (id: string, invoiceNumber: number, type: string, status: string, otherPartyId: string, over: Record<string, any> = {}) => ({
    id, invoiceNumber, type, status, otherPartyId, storeId: STORE_ID, theirReference: null, transportReference: null, comment: null, colour: null, onHold: false,
    requisitionId: null, createdDatetime: '2026-11-02T08:30:00Z', allocatedDatetime: null, pickedDatetime: null, shippedDatetime: null,
    deliveredDatetime: null, receivedDatetime: null, verifiedDatetime: null, ...over,
  });
  put('invoices', [
    invoice('outbound-1', 1, 'OUTBOUND_SHIPMENT', 'SHIPPED', 'customer-1', {
      theirReference: 'NGE-REQ-0042', allocatedDatetime: '2026-11-02T09:00:00Z', pickedDatetime: '2026-11-02T10:15:00Z', shippedDatetime: '2026-11-03T07:45:00Z',
    }),
    invoice('outbound-2', 2, 'OUTBOUND_SHIPMENT', 'NEW', 'customer-2', { createdDatetime: '2026-11-22T08:00:00Z' }),
    invoice('inbound-1', 1, 'INBOUND_SHIPMENT', 'SHIPPED', 'supplier-1', {
      theirReference: 'CMS-DN-7781', createdDatetime: '2026-11-20T06:00:00Z', shippedDatetime: '2026-11-20T06:00:00Z',
    }),
  ]);
  const line = (id: string, invoiceId: string, type: string, itemId: string, packs: number, over: Record<string, any> = {}) => ({
    id, invoiceId, type, itemId, numberOfPacks: packs, packSize: 100, batch: null, expiryDate: null, stockLineId: null, locationId: null,
    costPricePerPack: 0, sellPricePerPack: 0, taxPercentage: null, note: null, ...over,
  });
  put('invoiceLines', [
    line('outbound-1-line-1', 'outbound-1', 'STOCK_OUT', 'item-amox-500', 5, { stockLineId: 'stock-amox-1', batch: 'AMX-2401', expiryDate: '2027-02-28', costPricePerPack: 4.5, sellPricePerPack: 4.5 }),
    line('outbound-2-line-1', 'outbound-2', 'STOCK_OUT', 'item-ors-sachet', 1, { packSize: 50, stockLineId: 'stock-ors-1', batch: 'ORS-2402', expiryDate: '2027-01-31', costPricePerPack: 5, sellPricePerPack: 5 }),
    line('inbound-1-line-1', 'inbound-1', 'STOCK_IN', 'item-para-500', 10, { packSize: 1000, batch: 'PCM-2410', expiryDate: '2028-10-31', costPricePerPack: 9.2, sellPricePerPack: 9.2 }),
  ]);

  put('requisitions', [
    {
      id: 'requisition-1', requisitionNumber: 1, type: 'REQUEST', status: 'SENT', otherPartyId: 'supplier-1', storeId: STORE_ID, theirReference: null,
      comment: 'November resupply', colour: null, maxMonthsOfStock: 3, minMonthsOfStock: 1, expectedDeliveryDate: '2026-11-25', isEmergency: false,
      createdDatetime: '2026-11-10T08:00:00Z', sentDatetime: '2026-11-10T09:30:00Z', finalisedDatetime: null,
    },
    {
      id: 'requisition-2', requisitionNumber: 2, type: 'REQUEST', status: 'DRAFT', otherPartyId: 'supplier-1', storeId: STORE_ID, theirReference: null,
      comment: 'December resupply', colour: null, maxMonthsOfStock: 3, minMonthsOfStock: 1, expectedDeliveryDate: null, isEmergency: false,
      createdDatetime: '2026-12-01T08:00:00Z', sentDatetime: null, finalisedDatetime: null,
    },
  ]);
  put('requisitionLines', [
    { id: 'requisition-1-line-1', requisitionId: 'requisition-1', itemId: 'item-para-500', requestedQuantity: 10000, comment: null },
    { id: 'requisition-1-line-2', requisitionId: 'requisition-1', itemId: 'item-ors-sachet', requestedQuantity: 100, comment: null },
    { id: 'requisition-2-line-1', requisitionId: 'requisition-2', itemId: 'item-amox-500', requestedQuantity: 2000, comment: null },
  ]);

  put('patients', [
    {
      id: 'patient-1', code: 'NIN-100200', code2: null, firstName: 'Aminata', lastName: 'Kamara', gender: 'FEMALE', dateOfBirth: '1991-04-12',
      phone: '+232 76 000 301', address1: 'Tikonko Road, Bo', isDeceased: false, dateOfDeath: null, nextOfKinName: null, createdDatetime: '2026-02-03T09:00:00Z',
    },
  ]);

  put('sensors', [{ id: 'sensor-1', name: 'Fridge sensor', serial: 'BT-0012-F1', type: 'BLUE_MAESTRO', isActive: true, batteryLevel: 82, logInterval: 300, locationId: 'loc-fridge' }]);
  put('temperatureBreaches', [
    {
      id: 'breach-1', sensorId: 'sensor-1', locationId: 'loc-fridge', type: 'HOT_CONSECUTIVE', startDatetime: '2026-11-21T02:10:00Z',
      endDatetime: '2026-11-21T04:40:00Z', durationMilliseconds: 9000000, maxOrMinTemperature: 11.4, unacknowledged: true, comment: null,
    },
    {
      id: 'breach-2', sensorId: 'sensor-1', locationId: 'loc-fridge', type: 'COLD_CONSECUTIVE', startDatetime: '2026-10-05T01:00:00Z',
      endDatetime: '2026-10-05T01:45:00Z', durationMilliseconds: 2700000, maxOrMinTemperature: 0.6, unacknowledged: false, comment: 'Door left open during defrost',
    },
  ]);
}
