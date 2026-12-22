import { randomUUID } from 'node:crypto';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { MockSystemPlugin, SystemConfig } from '../types.js';
import type { DataStore } from '../../store.js';
import {
  branches,
  buildTransaction,
  companies,
  ebmTimestamp,
  insurances,
  priceLine,
  referenceData,
  seed,
  V3_IDS,
  type ProductBatch,
  type SaleInput,
  type SaleItemInput,
} from './seed.js';
import { usage } from './usage.js';
import { guide } from './guide.js';

/**
 * Zata (Rwanda EBM tax compliance). The zata adaptor exposes generic get /
 * post / put / request verbs and builds every URL as
 * `${baseUrl}/${apiVersion}/${path}`, with a default baseUrl of
 * `https://ebm.zata.rw/api`. The mock's mount stands for that baseUrl (which
 * already carries `/api`), so routes live under `/v1/...`; the conformance
 * ledger's `pathPrefix: "/api"` maps them onto the spec's `/api/v1/...` paths.
 *
 * Shapes follow Zata's own OpenAPI (openfn-api-specs `specs/adaptors/zata`):
 *   POST /v1/transaction/sale             -> 200 { message, invoiceID }
 *   GET  /v1/transaction/{transactionId}  -> the invoice (EBM codes, tax split, items)
 *   GET  /v1/transaction                  -> { data, currentPage, lastPage, itemsPerPage, pageItems, total }
 *   GET  /v1/data/product-type            -> [{ id, name, description }]
 *
 * Around the sale are the calls a sync job needs: the `data/*` lookups that
 * give a product or sale its ids, parties, products and their stock, refunds,
 * proformas, expenses, the VAT report, insured patients and ZataPay debits.
 * The v3 hospitality (`/v3/dine`) and property (`/v3/estate`) APIs use a
 * `{ data, meta }` envelope and UUIDs; a job reaches them with a credential
 * whose apiVersion is `v3`, or as `../v3/...` from a `v1` one.
 *
 * Sales don't draw down stock here; only the increase/reduce endpoints do.
 *
 * The real API also requires `companyId` / `branchId` headers on transaction
 * calls (`X-Company-Id` / `X-Branch-Id` on v3). The mock does not enforce them: the adaptor's `post()` drops its
 * options argument, so a job using `post('transaction/sale', body)` cannot send
 * headers at all.
 */

const DEFAULT_PER_PAGE = 20;

type Query = Record<string, string | undefined>;

const nextId = (store: DataStore, collection: string): number =>
  store.list(collection).reduce((max: number, r: any) => Math.max(max, Number(r.id)), 0) + 1;

function pageOf(rows: any[], q: Query) {
  const perPage = Math.max(1, Number.parseInt(q.perPage ?? '', 10) || DEFAULT_PER_PAGE);
  const page = Math.max(1, Number.parseInt(q.page ?? '', 10) || 1);
  return { data: rows.slice((page - 1) * perPage, page * perPage), page, perPage, lastPage: Math.max(1, Math.ceil(rows.length / perPage)) };
}

/** The v1 list envelope. */
function listPage(rows: any[], q: Query) {
  const { data, page, perPage, lastPage } = pageOf(rows, q);
  return { data, currentPage: page, lastPage, itemsPerPage: perPage, pageItems: data.length, total: rows.length };
}

/** The v3 envelopes: `{ data, meta }`, with `meta.pagination` on lists. */
const meta = () => ({ requestId: randomUUID(), timestamp: new Date().toISOString() });
function v3Page(rows: any[], q: Query) {
  const { data, page, perPage, lastPage } = pageOf(rows, q);
  return { data, meta: { ...meta(), pagination: { mode: 'page', page, perPage, total: rows.length, lastPage } } };
}

/** Case-insensitive `searchQuery` over the given fields. */
const matches = (record: any, search: string | undefined, fields: string[]): boolean =>
  !search || fields.some((f) => String(record[f] ?? '').toLowerCase().includes(search.toLowerCase()));

const notFound = (reply: FastifyReply, what: string) => {
  reply.code(404);
  return { message: `${what} not found` };
};

/** Laravel's 422 body for missing fields; null when every field is present. */
function missing(body: Record<string, any>, fields: string[], reply: FastifyReply) {
  const absent = fields.filter((f) => body[f] === undefined || body[f] === null || body[f] === '');
  if (!absent.length) return null;
  const errors = Object.fromEntries(absent.map((f) => [f, [`The ${f} field is required.`]]));
  reply.code(422);
  return { message: errors[absent[0]][0], errors };
}

const refName = (list: string, id: unknown): string => referenceData[list].find((r) => r.id === id)?.name ?? '';
const taxOf = (taxName: string) => referenceData['product-tax'].find((t) => t.name === taxName) as { id: number; rate: number } | undefined;
const stockOf = (p: any): number => p.details.reduce((sum: number, d: ProductBatch) => sum + d.currentStock, 0);
const itemCode = (p: any): string => `RW${p.typeID}NTU${String(p.id).padStart(7, '0')}`;

/** The by-id shape (`Transaction_1b4b..._Response_200`). */
function toDetail(t: any) {
  const { synced: _s, status: _st, payment_status: _p, ...detail } = t;
  return detail;
}

/** The list-row shape (`ApiV1TransactionGetResponsesContentApplicationJsonSchemaDataItems`). */
function toRow(t: any) {
  return {
    id: t.id,
    invoiceType: t.type,
    invoiceNumber: String(t.invoiceNumber),
    transactionExternalReference: t.transactionExternalReference,
    clientName: t.clientName,
    clientTin: t.clientTin,
    salesDate: t.salesDate,
    totalAmount: t.totAmt,
    synced: t.synced,
    isRefunded: t.isRefunded,
    status: t.status,
    payment_status: t.payment_status,
    itemsCount: t.items.length,
    paymentTypeCode: t.paymentTypeCode,
    taxAmtB: t.taxAmtB,
    taxblAmtB: t.taxblAmtB,
    totTaxAmt: t.totTaxAmt,
    totTaxblAmt: t.totTaxblAmt,
  };
}

/** Laravel-style validation of the documented required fields; null when valid. */
function validateSale(body: any): Record<string, string[]> | null {
  const errors: Record<string, string[]> = {};
  if (!Number.isInteger(body.paymentMethodID) || body.paymentMethodID < 1)
    errors.paymentMethodID = ['The payment method i d field is required.'];
  if (typeof body.transactionDate !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(body.transactionDate))
    errors.transactionDate = ['The transaction date field must be a valid date (YYYY-MM-DD).'];
  if (body.purchaseCode != null && String(body.purchaseCode).length !== 6)
    errors.purchaseCode = ['The purchase code field must be 6 characters.'];
  if (!Array.isArray(body.items) || body.items.length === 0) {
    errors.items = ['The items field is required.'];
  } else {
    body.items.forEach((item: any, i: number) => {
      for (const f of ['productID', 'units', 'unitPrice'])
        if (typeof item?.[f] !== 'number' || item[f] < 1) errors[`items.${i}.${f}`] = [`The items.${i}.${f} field is required.`];
    });
  }
  return Object.keys(errors).length ? errors : null;
}

const plugin: MockSystemPlugin = {
  name: 'zata',
  auth: { required: true, schemes: ['bearer'] },
  credential: {
    type: 'apikey',
    authHeader: { scheme: 'bearer', value: 'mock-token' },
    fields: [
      { name: 'baseUrl', role: 'url' },
      { name: 'apiToken', role: 'secret', secret: { charset: 'hex', length: 32 } },
      { name: 'apiVersion', role: 'static', value: 'v1' },
    ],
  },

  usage,
  guide,

  async overrides(app: FastifyInstance, store: DataStore, _config: SystemConfig) {
    const nextInvoice = () => ({
      id: Math.max(nextId(store, 'transactions'), 1001),
      invoiceNumber: store.list('transactions').reduce((max, t) => Math.max(max, t.invoiceNumber), 0) + 1,
    });

    // --- Create a sale invoice, or a proforma (a quote with the same body).
    // EBM receipt labels: NS normal sale, PS proforma sale, NR normal refund. ---
    const createInvoice = (type: 'NS' | 'PS', message: string) => async (req: FastifyRequest, reply: FastifyReply) => {
      const body = (req.body ?? {}) as Record<string, any>;
      const errors = validateSale(body);
      if (errors) {
        reply.code(422);
        return { message: Object.values(errors)[0][0], errors };
      }
      const { id, invoiceNumber } = nextInvoice();
      const invoice = buildTransaction(id, invoiceNumber, body as SaleInput, store);
      store.create('transactions', String(id), { ...invoice, type, salesTypeCode: type[0] });
      return { message, invoiceID: id };
    };
    app.post('/v1/transaction/sale', createInvoice('NS', 'Sale transaction created successfully'));
    app.post('/v1/transaction/proforma', createInvoice('PS', 'Proforma transaction created successfully'));

    // --- Refund a sale in full: a new invoice that points back at the original. ---
    app.post('/v1/transaction/refund/:transactionId', async (req, reply) => {
      const original = store.get('transactions', String((req.params as Query).transactionId));
      if (!original) return notFound(reply, 'Transaction');
      const body = (req.body ?? {}) as Record<string, any>;
      const invalid = missing(body, ['transactionDate'], reply);
      if (invalid) return invalid;
      if (original.type !== 'NS' || original.isRefunded) {
        reply.code(422);
        return { message: 'Only a sale that has not been refunded can be refunded' };
      }
      const { id, invoiceNumber } = nextInvoice();
      store.create('transactions', String(id), {
        ...original,
        id,
        invoiceNumber,
        originalInvoiceNumber: original.invoiceNumber,
        transactionExternalReference: body.transactionExternalReference ?? '',
        type: 'NR',
        receiptTypeCode: 'R',
        confirmationDate: ebmTimestamp(),
        salesDate: body.transactionDate,
        note: body.note ?? '',
      });
      store.create('transactions', String(original.id), { ...original, isRefunded: true });
      return { message: 'Refund transaction created successfully', invoiceID: id };
    });

    // --- Price a basket without recording it. ---
    app.post('/v1/transaction/calculate', async (req, reply) => {
      const items = ((req.body ?? {}) as { items?: SaleItemInput[] }).items;
      if (!Array.isArray(items) || !items.length) return missing({}, ['items'], reply);
      const unknown = items.find((i) => !store.get('products', String(i.productID)));
      if (unknown) return notFound(reply, `Product ${unknown.productID}`);
      return items.map((item) => {
        const { product, taxName, taxRate, discountRate, totalDiscount, totalAmount, taxAmount } = priceLine(item, store);
        const stock = product.details.find((d: ProductBatch) => d.batchNumber === item.batchNumber) ?? product.details[0];
        return {
          id: product.id,
          code: itemCode(product),
          name: product.name,
          units: item.units,
          unitPrice: item.unitPrice,
          batchNumber: item.batchNumber ?? '',
          movingUnit: (item as { movingUnit?: string }).movingUnit ?? 'main',
          packagingUnit: refName('product-packaging-unit', product.packagingUnitID),
          quantityUnit: refName('product-quantity-unit', product.quantityUnitID),
          purchasePrice: stock?.purchasePrice ?? 0,
          discountAmount: totalDiscount,
          discountRate,
          taxAmount,
          taxRate,
          taxableAmount: totalAmount,
          taxName,
          expireDate: stock?.expireDate ?? '',
        };
      });
    });

    // --- Read one transaction by id ---
    app.get('/v1/transaction/:transactionId', async (req, reply) => {
      const id = String((req.params as Record<string, string>).transactionId);
      const found = store.get('transactions', id);
      if (!found) {
        reply.code(404);
        return { message: 'Transaction not found' };
      }
      return toDetail(found);
    });

    // --- List transactions (paginated, filterable by date range and invoice type) ---
    app.get('/v1/transaction', async (req) => {
      const q = req.query as Record<string, string | undefined>;
      const rows = store
        .list(
          'transactions',
          (t) =>
            (!q.fromDate || t.salesDate >= q.fromDate) &&
            (!q.toDate || t.salesDate <= q.toDate) &&
            (!q.invoiceType || t.type === q.invoiceType) &&
            matches(t, q.searchQuery, ['invoiceNumber', 'clientName', 'clientTin', 'transactionExternalReference'])
        )
        .sort((a, b) => b.id - a.id)
        .map(toRow);
      return listPage(rows, q);
    });

    // --- EBM product types (the adaptor's own get() example) ---
    app.get('/v1/data/product-type', async () => store.list('productTypes'));

    // --- The other reference lists: payment modes, categories, taxes, units, countries. ---
    for (const [name, rows] of Object.entries(referenceData)) app.get(`/v1/data/${name}`, async () => rows);

    // --- Company and branches: the ids for the companyId / branchId headers. ---
    app.get('/v1/company', async (req) => ({ ...listPage(companies, req.query as Query), timestamp: new Date().toISOString() }));
    app.get('/v1/company/branch', async (req) => ({ ...listPage(branches, req.query as Query), timestamp: new Date().toISOString() }));

    // --- VAT report over the recorded invoices. Refunds count against sales and
    // proformas don't count. The mock records no purchases, so VAT on them is 0. ---
    app.get('/v1/company/tax-report', async (req, reply) => {
      const q = req.query as Query;
      const invoices = store.list(
        'transactions',
        (t) => t.type !== 'PS' && (!q.startDate || t.salesDate >= q.startDate) && (!q.endDate || t.salesDate <= q.endDate)
      );
      if (q.startDate && q.endDate && q.startDate > q.endDate) {
        reply.code(422);
        return { message: 'The end date must be a date after or equal to start date.' };
      }
      const groupBy = q.groupBy ?? 'month';
      const periodOf = (date: string) => date.slice(0, groupBy === 'year' ? 4 : groupBy === 'day' ? 10 : 7);
      const summarise = (rows: any[]) => {
        const sum = (field: string): number => rows.reduce((acc, t) => acc + (t.type === 'NR' ? -t[field] : t[field]), 0);
        return {
          salesAmount: sum('totAmt'),
          salesTaxableAmount: sum('totTaxblAmt'),
          salesTaxAmount: sum('totTaxAmt'),
          purchaseTaxAmount: 0,
          vatPayable: Math.max(0, sum('totTaxAmt')),
          vatCredit: Math.max(0, -sum('totTaxAmt')),
          taxableB: sum('taxblAmtB'),
          taxableC: sum('taxblAmtC'),
          zeroRatedSales: sum('taxblAmtC'),
          exemptSales: sum('taxblAmtA'),
        };
      };
      const totals = summarise(invoices);
      const periods = [...new Set(invoices.map((t) => periodOf(t.salesDate)))].sort();
      return {
        period: { startDate: q.startDate ?? '', endDate: q.endDate ?? '', groupBy },
        totals,
        breakdown: {
          taxableB: { code: 'B', salesAmount: totals.taxableB },
          taxableC: { code: 'C', salesAmount: totals.taxableC },
          zeroRated: { code: 'C', salesAmount: totals.zeroRatedSales },
          exempt: { code: 'A', salesAmount: totals.exemptSales },
        },
        report: periods.map((period) => ({ period, ...summarise(invoices.filter((t) => periodOf(t.salesDate) === period)) })),
      };
    });

    // --- Customers and suppliers. ---
    const createParty = (body: Record<string, any>, partyType: string): number => {
      const id = nextId(store, 'parties');
      const { name, phone = '', email = '', tin = '', address = '' } = body;
      store.create('parties', String(id), { id, name, phone: phone ?? '', email: email ?? '', tin: tin ?? '', address: address ?? '', partyType, image: '' });
      return id;
    };
    app.get('/v1/party', async (req) => {
      const q = req.query as Query;
      const rows = store.list(
        'parties',
        (p) => (!q.partyType || p.partyType === q.partyType) && matches(p, q.searchQuery, ['name', 'email', 'phone', 'tin', 'address'])
      );
      return listPage(rows, q);
    });
    app.post('/v1/party/new-customer', async (req, reply) => {
      const body = (req.body ?? {}) as Record<string, any>;
      const invalid = missing(body, ['name'], reply);
      if (invalid) return invalid;
      const customerId = createParty(body, 'Customer');
      return { message: 'Customer created successfully', ...(body.includeCustomerId ? { customerId } : {}) };
    });
    app.post('/v1/party/new-supplier', async (req, reply) => {
      const body = (req.body ?? {}) as Record<string, any>;
      const invalid = missing(body, ['name'], reply);
      if (invalid) return invalid;
      createParty(body, 'Supplier');
      return { message: 'Supplier created successfully' };
    });

    // --- Products and stock. ---
    const productNames = (p: any) => ({
      id: p.id,
      name: p.name,
      itemCode: itemCode(p),
      quantityUnit: refName('product-quantity-unit', p.quantityUnitID),
      packagingUnit: refName('product-packaging-unit', p.packagingUnitID),
      tax: p.taxName,
      image: '',
    });
    const typeName = (p: any): string => store.get('productTypes', String(p.typeID))?.name ?? '';

    app.post('/v1/product', async (req, reply) => {
      const body = (req.body ?? {}) as Record<string, any>;
      const invalid = missing(
        body,
        ['name', 'packagingUnitID', 'quantityUnitID', 'countryID', 'taxID', 'branchProductCategoryID', 'hasStock'],
        reply
      );
      if (invalid) return invalid;
      const id = nextId(store, 'products');
      store.create('products', String(id), {
        id,
        name: body.name,
        taxName: refName('product-tax', body.taxID) || 'B',
        typeID: body.typeID ?? 2,
        categoryID: body.branchProductCategoryID,
        quantityUnitID: body.quantityUnitID,
        packagingUnitID: body.packagingUnitID,
        countryID: body.countryID,
        details: [],
      });
      return { message: 'Product created successfully', productId: id };
    });

    // POS: one row per batch in stock.
    app.get('/v1/product/pos', async (req) => {
      const q = req.query as Query;
      const rows = store
        .list('products', (p) => matches(p, q.searchQuery, ['name']) && (!q.productBranchCategoryID || String(p.categoryID) === q.productBranchCategoryID))
        .flatMap((p) =>
          p.details
            .filter((d: ProductBatch) => d.currentStock > 0 && (!q.barcodeQuery || d.batchNumber === q.barcodeQuery))
            .map((d: ProductBatch) => ({
              ...productNames(p),
              soldInSubUnit: false,
              conversionFactor: 1,
              taxRate: taxOf(p.taxName)?.rate ?? 0,
              currentStock: d.currentStock,
              salePrice: d.salesPrice,
              batchNumber: d.batchNumber,
              expireDate: d.expireDate,
              discountRate: d.discountRate,
              hasInsurance: 'no',
            }))
        );
      return { ...listPage(rows, q), timestamp: new Date().toISOString() };
    });

    app.get('/v1/product/branch', async (req) => {
      const q = req.query as Query;
      const rows = store
        .list('products', (p) => matches(p, q.searchQuery, ['name']))
        .map((p) => ({ ...productNames(p), category: refName('product-category', p.categoryID), type: typeName(p), totalStock: stockOf(p) }));
      return { ...listPage(rows, q), timestamp: new Date().toISOString() };
    });

    app.get('/v1/product/:productId', async (req, reply) => {
      const p = store.get('products', String((req.params as Query).productId));
      if (!p) return notFound(reply, 'Product');
      return {
        ...productNames(p),
        category: refName('product-category', p.categoryID),
        categoryID: p.categoryID,
        quantityUnitID: p.quantityUnitID,
        packagingUnitID: p.packagingUnitID,
        country: refName('product-country-origin', p.countryID),
        countryID: p.countryID,
        taxID: taxOf(p.taxName)?.id,
        type: typeName(p),
        typeID: p.typeID,
        branchProductCategory: refName('branch-product-category', p.categoryID),
        branchProductCategoryID: p.categoryID,
        totalStock: stockOf(p),
        soldInSubUnit: false,
        conversionFactor: 1,
        hasInsurance: 'no',
        productDetails: p.details,
      };
    });

    // Stock moves by batch. Increasing an unknown batch opens it; reducing one
    // that isn't there, or by more than it holds, fails.
    app.put('/v1/product/increase-quantity/:productId', async (req, reply) => {
      const p = store.get('products', String((req.params as Query).productId));
      if (!p) return notFound(reply, 'Product');
      const body = (req.body ?? {}) as Record<string, any>;
      const invalid = missing(body, ['quantity', 'batchNumber'], reply);
      if (invalid) return invalid;
      const existing = p.details.find((d: ProductBatch) => d.batchNumber === body.batchNumber);
      const salesPrice = body.salePrice ?? existing?.salesPrice ?? 0;
      const details = existing
        ? p.details.map((d: ProductBatch) => (d === existing ? { ...d, currentStock: d.currentStock + body.quantity, salesPrice } : d))
        : [
            ...p.details,
            {
              id: p.id * 100 + p.details.length + 1,
              currentStock: body.quantity,
              purchasePrice: 0,
              salesPrice,
              discountRate: body.discountRate ?? 0,
              status: 'active',
              expireDate: '',
              batchNumber: body.batchNumber,
            },
          ];
      store.create('products', String(p.id), { ...p, details });
      return { message: 'Product quantity increased successfully' };
    });
    app.put('/v1/product/reduce-quantity/:productId', async (req, reply) => {
      const p = store.get('products', String((req.params as Query).productId));
      if (!p) return notFound(reply, 'Product');
      const body = (req.body ?? {}) as Record<string, any>;
      const invalid = missing(body, ['quantity', 'batchNumber'], reply);
      if (invalid) return invalid;
      const existing = p.details.find((d: ProductBatch) => d.batchNumber === body.batchNumber);
      if (!existing || existing.currentStock < body.quantity) {
        reply.code(422);
        return { message: existing ? 'Insufficient stock' : `Batch ${body.batchNumber} not found for this product` };
      }
      const details = p.details.map((d: ProductBatch) => (d === existing ? { ...d, currentStock: d.currentStock - body.quantity } : d));
      store.create('products', String(p.id), { ...p, details });
      return { message: 'Product quantity reduced successfully' };
    });

    // --- Expenses. ---
    app.get('/v1/expense/categories', async () => store.list('expenseCategories'));
    app.get('/v1/expense', async (req) => {
      const q = req.query as Query;
      const rows = store.list(
        'expenses',
        (e) => (!q.fromDate || e.date >= q.fromDate) && (!q.toDate || e.date <= q.toDate) && matches(e, q.searchQuery, ['description'])
      );
      return listPage(rows, q);
    });
    app.post('/v1/expense', async (req, reply) => {
      const body = (req.body ?? {}) as Record<string, any>;
      const invalid = missing(body, ['amount', 'date', 'categoryID', 'paymentModeID'], reply);
      if (invalid) return invalid;
      const id = nextId(store, 'expenses');
      const now = new Date().toISOString();
      store.create('expenses', String(id), {
        id,
        amount: body.amount,
        description: body.description ?? '',
        date: body.date,
        category_id: body.categoryID,
        payment_mode_id: body.paymentModeID,
        branch_id: 1,
        created_at: now,
        updated_at: now,
      });
      return { message: 'Expense created successfully', id };
    });
    app.get('/v1/expense/:expenseId', async (req, reply) => {
      const e = store.get('expenses', String((req.params as Query).expenseId));
      if (!e) return notFound(reply, 'Expense');
      const { created_at: _c, ...expense } = e;
      return {
        ...expense,
        refund_of_id: null,
        category: { id: e.category_id, name: store.get('expenseCategories', String(e.category_id))?.name ?? '' },
        paymentMode: { id: e.payment_mode_id, name: refName('payment-mode', e.payment_mode_id) },
      };
    });

    // --- Insured patients (pharmacy branches). ---
    app.get('/v1/insurance', async () => ({ data: insurances }));
    app.get('/v1/patient', async (req) => {
      const q = req.query as Query;
      const rows = store
        .list('patients')
        .map(({ id, partyId, insuranceId, beneficiaryFirstName, beneficiaryLastName }) => ({
          id,
          partyId,
          partyName: store.get('parties', String(partyId))?.name ?? '',
          insuranceId,
          insuranceName: insurances.find((i) => i.id === insuranceId)?.name ?? '',
          beneficiaryFirstName,
          beneficiaryLastName,
        }))
        .filter((p) => matches(p, q.searchQuery, ['partyName', 'insuranceName', 'beneficiaryFirstName', 'beneficiaryLastName']));
      return listPage(rows, q);
    });
    app.post('/v1/patient', async (req, reply) => {
      const body = (req.body ?? {}) as Record<string, any>;
      const invalid = missing(
        body,
        ['partyId', 'insuranceId', 'hasAffiliation', 'beneficiaryLastName', 'beneficiaryFirstName', 'gender', 'status'],
        reply
      );
      if (invalid) return invalid;
      const id = nextId(store, 'patients');
      store.create('patients', String(id), { ...body, id });
      return { message: 'Patient created successfully' };
    });

    // --- ZataPay: ask a customer's bank or mobile money account for payment, then
    // poll. The external_reference ("pos-...") goes on the sale as its
    // transactionExternalReference. The spec leaves the payment-status body
    // untyped, so the mock repeats the fields debit-initiate documents. No
    // customer is there to approve, so a debit stays pending. ---
    app.post('/v1/zatapay/debit-initiate', async (req, reply) => {
      const body = (req.body ?? {}) as Record<string, any>;
      const invalid = missing(body, ['amount', 'account', 'bic', 'account_name'], reply);
      if (invalid) return invalid;
      if (!(body.amount >= 50)) {
        reply.code(422);
        const message = 'The amount field must be at least 50.';
        return { message, errors: { amount: [message] } };
      }
      const payment = { external_reference: `pos-${randomUUID()}`, payment_id: randomUUID(), status: 'pending' };
      store.create('payments', payment.external_reference, payment);
      return { ...payment, awaiting_ussd: true, message: 'Payment initiated. Waiting for the customer to approve.' };
    });
    app.get('/v1/zatapay/payment-status', async (req, reply) => {
      const payment = store.get('payments', String((req.query as Query).external_reference));
      return payment ?? notFound(reply, 'Payment');
    });

    // --- v3 hospitality: the branch's dine profile and its orders. ---
    app.get('/v3/dine/profile', async () => ({
      data: {
        id: V3_IDS.dineProfile,
        name: 'Example Restaurant',
        companyId: 1,
        branchId: 1,
        dailyKotNumber: 1,
        hasDineIn: true,
        hasTakeAway: true,
        hasDelivery: false,
        updatedAt: '2024-01-02T08:00:00Z',
      },
      meta: meta(),
    }));
    app.get('/v3/dine/orders/:dineProfileId', async (req, reply) => {
      if ((req.params as Query).dineProfileId !== V3_IDS.dineProfile) return notFound(reply, 'Dine profile');
      const q = req.query as Query;
      const rows = store
        .list('dineOrders', (o) => (!q.status || o.status === q.status) && (!q.fromDate || o.date >= q.fromDate) && (!q.toDate || o.date <= q.toDate))
        .map(({ date: _date, ...order }) => order);
      return v3Page(rows, q);
    });
    app.post('/v3/dine/orders/:dineProfileId', async (req, reply) => {
      if ((req.params as Query).dineProfileId !== V3_IDS.dineProfile) return notFound(reply, 'Dine profile');
      const body = (req.body ?? {}) as Record<string, any>;
      const invalid = missing(body, ['customerId', 'paymentModeId', 'dish'], reply);
      if (invalid) return invalid;
      const id = randomUUID();
      store.create('dineOrders', id, {
        id,
        easyOrderId: `ORD-${String(store.list('dineOrders').length + 1).padStart(4, '0')}`,
        userId: body.userId ?? 1,
        status: body.status ?? 'pending',
        price: Number(body.price ?? 0).toFixed(2),
        currency: 'RWF',
        date: new Date().toISOString().slice(0, 10),
      });
      reply.code(201);
      return { data: { id }, meta: meta() };
    });

    // --- v3 property management: properties and their units. ---
    app.get('/v3/estate/properties', async (req) => v3Page(store.list('properties'), req.query as Query));
    app.post('/v3/estate/properties', async (req, reply) => {
      const body = (req.body ?? {}) as Record<string, any>;
      const invalid = missing(body, ['name'], reply);
      if (invalid) return invalid;
      const id = randomUUID();
      const { name, type = '', price = '0.00', isAvailable = true } = body;
      store.create('properties', id, { id, companyId: 1, branchId: 1, name, type, price, isAvailable, currency: 'RWF', createdAt: new Date().toISOString() });
      reply.code(201);
      return { data: { id, name, companyId: 1, branchId: 1 }, meta: meta() };
    });
    app.get('/v3/estate/properties/:propertyId', async (req, reply) => {
      const p = store.get('properties', String((req.params as Query).propertyId));
      if (!p) return notFound(reply, 'Property');
      const { id, name, companyId, branchId, price, currency } = p;
      return { data: { id, name, companyId, branchId, price, currency }, meta: meta() };
    });
    app.get('/v3/estate/properties/:propertyId/units', async (req, reply) => {
      const propertyId = String((req.params as Query).propertyId);
      if (!store.get('properties', propertyId)) return notFound(reply, 'Property');
      const rows = store.list('units', (u) => u.propertyId === propertyId).map(({ propertyId: _p, ...unit }) => unit);
      return v3Page(rows, req.query as Query);
    });
    app.post('/v3/estate/properties/:propertyId/units', async (req, reply) => {
      const propertyId = String((req.params as Query).propertyId);
      if (!store.get('properties', propertyId)) return notFound(reply, 'Property');
      const body = (req.body ?? {}) as Record<string, any>;
      const invalid = missing(body, ['unitName'], reply);
      if (invalid) return invalid;
      const id = randomUUID();
      const { unitName, unitNumber = '', price = '0.00', isAvailable = true } = body;
      store.create('units', id, { id, propertyId, unitName, unitNumber, isAvailable, price, currency: 'RWF' });
      reply.code(201);
      return { data: { id, unitName, propertyId }, meta: meta() };
    });
  },

  seed,
};

export default plugin;
