import type { DataStore } from '../../store.js';
import type { SystemConfig } from '../types.js';

/**
 * Zata seed, shaped after Zata's own OpenAPI (openfn-api-specs
 * `specs/adaptors/zata/openapi.json`): Rwanda EBM sale invoices, the catalog
 * products they reference, and the EBM product types served at
 * `GET /api/v1/data/product-type`.
 *
 * Transactions are stored as one internal record per invoice; the plugin
 * projects it to the by-id shape (`Transaction_..._Response_200`: EBM codes,
 * per-tax-type taxable/tax amounts, line items) or to the list-row shape
 * (`invoiceType`, `totalAmount`, `itemsCount`, ...). Ids are integers, as the
 * spec's `{transactionId}` path parameter is. Amounts are whole Rwandan francs
 * and prices are VAT-inclusive, as on an EBM receipt.
 */

/** Seed transaction id, referenced by the guide's getTxn example and the usage snippets. */
export const SEED_TXN_ID = 1001;

/** EBM tax types: A exempt, B 18% VAT, C zero-rated (exports), D non-VAT. */
const TAX_RATES: Record<string, number> = { A: 0, B: 18, C: 0, D: 0 };

export interface SaleItemInput {
  productID: number;
  units: number;
  unitPrice: number;
  discountRate?: number;
  batchNumber?: string;
}

/** The documented `POST /api/v1/transaction/sale` body (subset the mock uses). */
export interface SaleInput {
  purchaseCode?: string;
  paymentMethodID: number;
  customerID?: number | null;
  customerTIN?: string | null;
  customerName?: string | null;
  customerPhone?: string | null;
  transactionDate: string;
  note?: string | null;
  payment_status?: string | null;
  transactionExternalReference?: string | null;
  items: SaleItemInput[];
}

/** One stock batch of a product (the spec's `productDetails[]`). */
export interface ProductBatch {
  id: number;
  currentStock: number;
  purchasePrice: number;
  salesPrice: number;
  discountRate: number;
  status: string;
  expireDate: string;
  batchNumber: string;
}

const batch = (id: number, batchNumber: string, currentStock: number, purchasePrice: number, salesPrice: number, expireDate: string): ProductBatch => ({
  id,
  currentStock,
  purchasePrice,
  salesPrice,
  discountRate: 0,
  status: 'active',
  expireDate,
  batchNumber,
});

/**
 * The catalog. Records keep lookup ids (`categoryID`, `quantityUnitID`, ...);
 * the plugin resolves them to names, as the product endpoints return both.
 */
export const products = [
  { id: 1, name: 'Maize flour 5kg', taxName: 'B', typeID: 2, categoryID: 1, quantityUnitID: 1, packagingUnitID: 2, countryID: 1, details: [batch(1, 'MF-2401', 140, 4800, 5900, '2027-01-31')] },
  { id: 2, name: 'Cooking oil 1L', taxName: 'B', typeID: 2, categoryID: 1, quantityUnitID: 3, packagingUnitID: 3, countryID: 1, details: [batch(2, 'CO-2401', 60, 2300, 2950, '2027-06-30')] },
  { id: 3, name: 'Fresh milk 1L', taxName: 'A', typeID: 2, categoryID: 1, quantityUnitID: 3, packagingUnitID: 3, countryID: 1, details: [batch(3, 'FM-2401', 48, 600, 800, '2026-12-31')] },
  { id: 4, name: 'Delivery service', taxName: 'B', typeID: 3, categoryID: 2, quantityUnitID: 1, packagingUnitID: 1, countryID: 1, details: [] as ProductBatch[] },
];

/**
 * Reference lists served at `GET /api/v1/data/*`: the ids that product and
 * transaction bodies use. Each entry has exactly the fields the spec documents.
 */
export const referenceData: Record<string, Array<{ id: number; name: string; [k: string]: unknown }>> = {
  'payment-mode': [
    { id: 1, name: 'Cash', description: 'Cash' },
    { id: 2, name: 'Credit', description: 'Credit sale, paid later' },
    { id: 5, name: 'Card', description: 'Debit or credit card' },
    { id: 6, name: 'Mobile money', description: 'Payment by mobile money' },
  ],
  'branch-product-category': [
    { id: 1, name: 'Groceries', slug: 'groceries', image: '', isCommon: true },
    { id: 2, name: 'Services', slug: 'services', image: '', isCommon: false },
  ],
  'product-category': [
    { id: 1, name: 'Groceries' },
    { id: 2, name: 'Services' },
  ],
  'product-tax': [
    { id: 1, name: 'A', rate: 0 },
    { id: 2, name: 'B', rate: 18 },
    { id: 3, name: 'C', rate: 0 },
    { id: 4, name: 'D', rate: 0 },
  ],
  'product-quantity-unit': [
    { id: 1, name: 'Pieces/item', code: 'U' },
    { id: 2, name: 'Kilogram', code: 'KG' },
    { id: 3, name: 'Litre', code: 'L' },
  ],
  'product-packaging-unit': [
    { id: 1, name: 'Net', code: 'NT' },
    { id: 2, name: 'Bag', code: 'BG' },
    { id: 3, name: 'Bottle', code: 'BO' },
  ],
  'product-country-origin': [
    { id: 1, name: 'Rwanda', code: 'RW' },
    { id: 2, name: 'Kenya', code: 'KE' },
    { id: 3, name: 'Uganda', code: 'UG' },
  ],
};

export const companies = [
  { id: 1, name: 'Example Trading Ltd', address: 'KN 4 Ave, Kigali', phone: '0788000001', email: 'accounts@example.com', tin: '100000001', branchesCount: 2, isDefault: true },
];

export const branches = [
  { id: 1, name: 'Kigali main branch', phone: '0788000001', email: 'kigali@example.com', address: 'KN 4 Ave, Kigali', branchCode: '00' },
  { id: 2, name: 'Huye branch', phone: '0788000002', email: 'huye@example.com', address: 'Huye', branchCode: '01' },
];

export const parties = [
  { id: 1, name: 'John Doe', phone: '0788123456', email: 'john.doe@example.com', tin: '123456789', address: 'Kigali', partyType: 'Customer', image: '' },
  { id: 2, name: 'Example Mills Ltd', phone: '0788000010', email: 'sales@example.org', tin: '100000010', address: 'Musanze', partyType: 'Supplier', image: '' },
];

export const expenseCategories = [
  { id: 1, name: 'Transport', description: 'Fuel, vehicle hire and delivery' },
  { id: 2, name: 'Utilities', description: 'Water, electricity and internet' },
];

export const insurances = [
  { id: 1, companyInsuranceId: 1, name: 'Example Health Insurance', code: 'EHI', rate: 85, insuranceTIN: '100000020', image: '', isGlobal: true, isCustom: false, isLinked: true },
];

/** Seeded ZataPay debit, for the payment-status example. */
export const SEED_PAYMENT_REF = 'pos-0d6b1c52-7f0e-4a55-9d0b-3f5f0c1a0401';

/** v3 (UUID-keyed) records: one hospitality profile and one property. */
export const V3_IDS = {
  dineProfile: '0d6b1c52-7f0e-4a55-9d0b-3f5f0c1a0001',
  dineOrder: '0d6b1c52-7f0e-4a55-9d0b-3f5f0c1a0101',
  property: '0d6b1c52-7f0e-4a55-9d0b-3f5f0c1a0201',
  unit: '0d6b1c52-7f0e-4a55-9d0b-3f5f0c1a0301',
};

/** EBM item type codes (RRA): what `GET /api/v1/data/product-type` lists. */
export const productTypes = [
  { id: 1, name: 'Raw Material', description: 'Raw material used to produce other goods' },
  { id: 2, name: 'Finished Product', description: 'Finished goods ready for sale' },
  { id: 3, name: 'Service', description: 'Service without stock' },
];

const pad = (n: number): string => String(n).padStart(2, '0');

/** 'YYYY-MM-DD HH:mm:ss' (UTC), the timestamp style of an EBM confirmation. */
export function ebmTimestamp(d = new Date()): string {
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())} ${pad(d.getUTCHours())}:${pad(
    d.getUTCMinutes()
  )}:${pad(d.getUTCSeconds())}`;
}

/** Price one line: its discount, and the VAT included in the discounted amount. */
export function priceLine(item: SaleItemInput, store: DataStore) {
  const product = store.get('products', String(item.productID));
  const taxName: string = product?.taxName ?? 'B';
  const taxRate = TAX_RATES[taxName] ?? 0;
  const discountRate = item.discountRate ?? 0;
  const gross = Math.round(item.units * item.unitPrice);
  const totalDiscount = Math.round((gross * discountRate) / 100);
  const totalAmount = gross - totalDiscount;
  const taxAmount = Math.round((totalAmount * taxRate) / (100 + taxRate));
  return { product, taxName, taxRate, discountRate, totalDiscount, totalAmount, taxAmount };
}

/**
 * Turn a sale request into the stored invoice: resolve product names and tax
 * types, apply discounts, and split VAT-inclusive totals per EBM tax type.
 */
export function buildTransaction(id: number, invoiceNumber: number, sale: SaleInput, store: DataStore) {
  const taxbl: Record<string, number> = { A: 0, B: 0, C: 0, D: 0 };
  const tax: Record<string, number> = { A: 0, B: 0, C: 0, D: 0 };
  const items = sale.items.map((item) => {
    const { product, taxName, taxRate, discountRate, totalDiscount, totalAmount, taxAmount } = priceLine(item, store);
    taxbl[taxName] += totalAmount;
    tax[taxName] += taxAmount;
    return {
      productName: product?.name ?? `Product ${item.productID}`,
      units: item.units,
      unitPrice: item.unitPrice,
      taxAmount,
      taxRate,
      taxName,
      totalAmount,
      totalDiscount,
      discountRate,
    };
  });
  const totAmt = items.reduce((sum, i) => sum + i.totalAmount, 0);
  const totTaxAmt = tax.A + tax.B + tax.C + tax.D;
  return {
    id,
    invoiceNumber,
    transactionExternalReference: sale.transactionExternalReference ?? '',
    originalInvoiceNumber: 0,
    clientTin: sale.customerTIN ?? '',
    clientName: sale.customerName ?? '',
    clientPhoneNumber: sale.customerPhone ?? '',
    salesTypeCode: 'N',
    receiptTypeCode: 'S',
    paymentTypeCode: pad(sale.paymentMethodID),
    salesStatusCode: '02',
    confirmationDate: ebmTimestamp(),
    type: 'NS',
    isRefunded: false,
    taxblAmtA: taxbl.A,
    taxblAmtB: taxbl.B,
    taxblAmtC: taxbl.C,
    taxblAmtD: taxbl.D,
    taxAmtA: tax.A,
    taxAmtB: tax.B,
    taxAmtC: tax.C,
    taxAmtD: tax.D,
    totTaxblAmt: totAmt,
    totTaxAmt,
    totAmt,
    salesDate: sale.transactionDate,
    note: sale.note ?? '',
    items,
    // List-row only fields.
    synced: true,
    status: 'approved',
    payment_status: sale.payment_status ?? 'paid',
  };
}

export function seed(store: DataStore, _config: SystemConfig): void {
  // Copied, because the stock endpoints change a batch in place on the stored record.
  for (const p of products) store.create('products', String(p.id), { ...p, details: p.details.map((d) => ({ ...d })) });
  for (const p of parties) store.create('parties', String(p.id), p);
  for (const c of expenseCategories) store.create('expenseCategories', String(c.id), c);
  store.create('expenses', '1', {
    id: 1,
    amount: 25000,
    description: 'Delivery van fuel',
    date: '2024-01-02',
    category_id: 1,
    payment_mode_id: 1,
    branch_id: 1,
    created_at: '2024-01-02T08:30:00Z',
    updated_at: '2024-01-02T08:30:00Z',
  });
  store.create('patients', '1', { id: 1, partyId: 1, insuranceId: 1, beneficiaryFirstName: 'Jane', beneficiaryLastName: 'Doe' });
  store.create('payments', SEED_PAYMENT_REF, {
    external_reference: SEED_PAYMENT_REF,
    payment_id: '0d6b1c52-7f0e-4a55-9d0b-3f5f0c1a0402',
    status: 'pending',
  });
  store.create('dineOrders', V3_IDS.dineOrder, {
    id: V3_IDS.dineOrder,
    easyOrderId: 'ORD-0001',
    userId: 1,
    status: 'pending',
    price: '7500.00',
    currency: 'RWF',
    date: '2024-01-02',
  });
  store.create('properties', V3_IDS.property, {
    id: V3_IDS.property,
    companyId: 1,
    branchId: 1,
    name: 'Kimihurura Apartments',
    type: 'residential',
    price: '450000.00',
    isAvailable: true,
    currency: 'RWF',
    createdAt: '2024-01-02T08:00:00Z',
  });
  store.create('units', V3_IDS.unit, {
    id: V3_IDS.unit,
    propertyId: V3_IDS.property,
    unitName: 'Apartment 1A',
    unitNumber: '1A',
    isAvailable: true,
    price: '450000.00',
    currency: 'RWF',
  });
  for (const t of productTypes) store.create('productTypes', String(t.id), t);

  const sales: Array<[number, number, SaleInput]> = [
    [
      SEED_TXN_ID,
      1,
      {
        purchaseCode: '430341',
        paymentMethodID: 1,
        customerID: 1,
        customerTIN: '123456789',
        customerName: 'John Doe',
        customerPhone: '0788123456',
        transactionDate: '2024-01-01',
        note: 'Weekly stock order',
        items: [
          { productID: 1, units: 10, unitPrice: 5900, discountRate: 0, batchNumber: 'MF-2401' },
          { productID: 3, units: 12, unitPrice: 800, discountRate: 0, batchNumber: 'FM-2401' },
        ],
      },
    ],
    [
      1002,
      2,
      {
        purchaseCode: '518276',
        paymentMethodID: 2,
        customerName: 'Walk-in customer',
        transactionDate: '2024-01-02',
        items: [{ productID: 2, units: 3, unitPrice: 2950, discountRate: 10, batchNumber: 'CO-2401' }],
      },
    ],
  ];
  for (const [id, invoiceNumber, sale] of sales) {
    store.create('transactions', String(id), buildTransaction(id, invoiceNumber, sale, store));
  }
}
