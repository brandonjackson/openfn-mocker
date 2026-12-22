import { describe, it, expect } from 'vitest';
import { createSystemServer } from '../src/server.js';
import zata from '../src/systems/zata/plugin.js';

const config = { port: 0 };

const sale = {
  purchaseCode: '430341',
  paymentMethodID: 1,
  customerID: 1,
  transactionDate: '2024-03-05',
  customerTIN: '123456789',
  customerName: 'John Doe',
  customerPhone: '0788123456',
  items: [{ productID: 1, units: 2, unitPrice: 5900, discountRate: 0, batchNumber: 'MF-2401' }],
};

describe('zata', () => {
  it('records a sale (200) and returns its invoiceID, readable by id', async () => {
    const { app } = await createSystemServer(zata, config, { logLevel: 'silent' });
    const res = await app.inject({ method: 'POST', url: '/v1/transaction/sale', payload: sale });
    expect(res.statusCode).toBe(200);
    const { message, invoiceID } = res.json();
    expect(typeof message).toBe('string');
    expect(Number.isInteger(invoiceID)).toBe(true);

    const got = await app.inject({ method: 'GET', url: `/v1/transaction/${invoiceID}` });
    expect(got.statusCode).toBe(200);
    const txn = got.json();
    expect(txn.id).toBe(invoiceID);
    expect(txn.clientName).toBe('John Doe');
    expect(txn.clientTin).toBe('123456789');
    expect(txn.salesDate).toBe('2024-03-05');
    expect(txn.totAmt).toBe(11800);
    // VAT-inclusive 18% (tax type B): 11800 * 18 / 118 = 1800.
    expect(txn.taxblAmtB).toBe(11800);
    expect(txn.taxAmtB).toBe(1800);
    expect(txn.items).toHaveLength(1);
    expect(txn.items[0]).toMatchObject({ productName: 'Maize flour 5kg', units: 2, taxName: 'B', taxRate: 18 });
    await app.close();
  });

  it('rejects a sale missing required fields (422)', async () => {
    const { app } = await createSystemServer(zata, config, { logLevel: 'silent' });
    const res = await app.inject({ method: 'POST', url: '/v1/transaction/sale', payload: { note: 'x' } });
    expect(res.statusCode).toBe(422);
    expect(Object.keys(res.json().errors)).toEqual(
      expect.arrayContaining(['paymentMethodID', 'transactionDate', 'items'])
    );
    await app.close();
  });

  it('fetches the seeded transaction by id', async () => {
    const { app } = await createSystemServer(zata, config, { logLevel: 'silent' });
    const res = await app.inject({ method: 'GET', url: '/v1/transaction/1001' });
    expect(res.statusCode).toBe(200);
    const txn = res.json();
    expect(txn.id).toBe(1001);
    expect(txn.receiptTypeCode).toBe('S');
    expect(Array.isArray(txn.items)).toBe(true);
    await app.close();
  });

  it('lists transactions with pagination and date filters', async () => {
    const { app } = await createSystemServer(zata, config, { logLevel: 'silent' });
    const res = await app.inject({ method: 'GET', url: '/v1/transaction?perPage=1&page=1' });
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body).toMatchObject({ currentPage: 1, itemsPerPage: 1, pageItems: 1, total: 2, lastPage: 2 });
    expect(body.data[0]).toMatchObject({ id: 1002, invoiceType: 'NS', invoiceNumber: '2', itemsCount: 1 });

    const filtered = await app.inject({ method: 'GET', url: '/v1/transaction?fromDate=2024-01-02' });
    expect(filtered.json().data.map((t: any) => t.id)).toEqual([1002]);
    await app.close();
  });

  it('lists EBM product types', async () => {
    const { app } = await createSystemServer(zata, config, { logLevel: 'silent' });
    const res = await app.inject({ method: 'GET', url: '/v1/data/product-type' });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual(expect.arrayContaining([expect.objectContaining({ id: 3, name: 'Service' })]));
    await app.close();
  });

  it('returns 404 for an unknown transaction', async () => {
    const { app } = await createSystemServer(zata, config, { logLevel: 'silent' });
    const res = await app.inject({ method: 'GET', url: '/v1/transaction/999999' });
    expect(res.statusCode).toBe(404);
    expect(typeof res.json().message).toBe('string');
    await app.close();
  });

  const call = async (app: any, method: string, url: string, payload?: unknown) => {
    const res = await app.inject({ method, url, payload });
    return { status: res.statusCode, body: res.json() };
  };

  it('prices a basket without recording it', async () => {
    const { app } = await createSystemServer(zata, config, { logLevel: 'silent' });
    const items = [{ productID: 2, units: 3, unitPrice: 2950, discountRate: 10, batchNumber: 'CO-2401' }];
    const priced = await call(app, 'POST', '/v1/transaction/calculate', { items });
    // 8850 less 10% = 7965, of which 18/118 is VAT.
    expect(priced.body).toEqual([expect.objectContaining({ id: 2, discountAmount: 885, taxableAmount: 7965, taxAmount: 1215, purchasePrice: 2300 })]);
    expect((await call(app, 'GET', '/v1/transaction')).body.total).toBe(2);
    expect((await call(app, 'POST', '/v1/transaction/calculate', { items: [] })).status).toBe(422);
    expect((await call(app, 'POST', '/v1/transaction/calculate', { items: [{ ...items[0], productID: 99 }] })).status).toBe(404);
    await app.close();
  });

  it('refunds a sale once, and nets it out of the tax report', async () => {
    const { app } = await createSystemServer(zata, config, { logLevel: 'silent' });
    const report = async () => (await call(app, 'GET', '/v1/company/tax-report?startDate=2024-01-01&endDate=2024-01-31&groupBy=day')).body;
    const before = await report();
    expect(before.report.map((r: any) => r.period)).toEqual(['2024-01-01', '2024-01-02']);
    expect(before.totals).toMatchObject({ salesAmount: 76565, salesTaxAmount: 10215, vatPayable: 10215, exemptSales: 9600 });

    // A proforma is a quote: it is not a sale.
    expect((await call(app, 'POST', '/v1/transaction/proforma', { ...sale, transactionDate: '2024-01-03' })).status).toBe(200);
    expect((await report()).totals).toEqual(before.totals);

    const refund = await call(app, 'POST', '/v1/transaction/refund/1002', { transactionDate: '2024-01-03' });
    expect(refund.status).toBe(200);
    expect((await call(app, 'GET', `/v1/transaction/${refund.body.invoiceID}`)).body).toMatchObject({ type: 'NR', receiptTypeCode: 'R', originalInvoiceNumber: 2 });
    expect((await call(app, 'GET', '/v1/transaction/1002')).body.isRefunded).toBe(true);
    expect((await report()).totals.salesAmount).toBe(68600);

    expect((await call(app, 'POST', '/v1/transaction/refund/1002', { transactionDate: '2024-01-04' })).status).toBe(422);
    expect((await call(app, 'POST', '/v1/transaction/refund/1001', {})).status).toBe(422);
    expect((await call(app, 'POST', '/v1/transaction/refund/9', { transactionDate: '2024-01-04' })).status).toBe(404);
    expect((await call(app, 'GET', '/v1/company/tax-report?startDate=2024-02-01&endDate=2024-01-01')).status).toBe(422);
    await app.close();
  });

  it('adds a product, moves its stock by batch and shows it at the POS', async () => {
    const { app } = await createSystemServer(zata, config, { logLevel: 'silent' });
    const product = { name: 'Paracetamol', packagingUnitID: 1, quantityUnitID: 1, countryID: 2, taxID: 1, branchProductCategoryID: 1, hasStock: 'yes' };
    const { body } = await call(app, 'POST', '/v1/product', product);
    const pos = async () => (await call(app, 'GET', '/v1/product/pos?searchQuery=paracetamol')).body.data;
    expect(await pos()).toEqual([]);
    const batch = { batchNumber: 'PC-1', quantity: 10, salePrice: 500 };
    expect((await call(app, 'PUT', `/v1/product/increase-quantity/${body.productId}`, batch)).status).toBe(200);
    expect(await pos()).toEqual([expect.objectContaining({ batchNumber: 'PC-1', currentStock: 10, salePrice: 500, taxRate: 0 })]);
    expect((await call(app, 'PUT', `/v1/product/reduce-quantity/${body.productId}`, { batchNumber: 'PC-1', quantity: 11 })).status).toBe(422);
    expect((await call(app, 'PUT', `/v1/product/reduce-quantity/${body.productId}`, { batchNumber: 'PC-1', quantity: 4 })).status).toBe(200);
    expect((await call(app, 'GET', `/v1/product/${body.productId}`)).body).toMatchObject({ totalStock: 6, country: 'Kenya', tax: 'A' });
    expect((await call(app, 'POST', '/v1/product', { name: 'x' })).status).toBe(422);
    expect((await call(app, 'GET', '/v1/product/99')).status).toBe(404);
    await app.close();
  });

  it('keeps stock changes out of other servers', async () => {
    const first = await createSystemServer(zata, config, { logLevel: 'silent' });
    await call(first.app, 'PUT', '/v1/product/reduce-quantity/1', { batchNumber: 'MF-2401', quantity: 40 });
    await first.app.close();
    const { app } = await createSystemServer(zata, config, { logLevel: 'silent' });
    expect((await call(app, 'GET', '/v1/product/1')).body.totalStock).toBe(140);
    await app.close();
  });

  it('registers customers, suppliers, patients and expenses', async () => {
    const { app } = await createSystemServer(zata, config, { logLevel: 'silent' });
    const customer = await call(app, 'POST', '/v1/party/new-customer', { name: 'Clinic', includeCustomerId: true });
    expect(customer.body.customerId).toBe(3);
    expect((await call(app, 'POST', '/v1/party/new-customer', { name: 'Shop' })).body).not.toHaveProperty('customerId');
    expect((await call(app, 'POST', '/v1/party/new-customer', {})).body.errors.name).toHaveLength(1);
    await call(app, 'POST', '/v1/party/new-supplier', { name: 'Mill' });
    expect((await call(app, 'GET', '/v1/party?partyType=Supplier')).body.data.map((p: any) => p.name)).toEqual(['Example Mills Ltd', 'Mill']);

    const patient = { partyId: 3, insuranceId: 1, hasAffiliation: false, beneficiaryFirstName: 'Sam', beneficiaryLastName: 'Lee', gender: 'F', status: 'active' };
    expect((await call(app, 'POST', '/v1/patient', patient)).status).toBe(200);
    expect((await call(app, 'GET', '/v1/patient?searchQuery=lee')).body.data).toEqual([expect.objectContaining({ partyName: 'Clinic', insuranceName: 'Example Health Insurance' })]);

    const expense = await call(app, 'POST', '/v1/expense', { amount: 500, date: '2024-02-01', categoryID: 2, paymentModeID: 6 });
    expect((await call(app, 'GET', `/v1/expense/${expense.body.id}`)).body).toMatchObject({ category: { name: 'Utilities' }, paymentMode: { name: 'Mobile money' } });
    expect((await call(app, 'GET', '/v1/expense?toDate=2024-01-31')).body.total).toBe(1);
    await app.close();
  });

  it('initiates a ZataPay debit and reports its status', async () => {
    const { app } = await createSystemServer(zata, config, { logLevel: 'silent' });
    const debit = { amount: 100, account: '0788123456', bic: 'EXAMPLERW', account_name: 'John Doe' };
    const { body } = await call(app, 'POST', '/v1/zatapay/debit-initiate', debit);
    expect(body.external_reference).toMatch(/^pos-/);
    expect((await call(app, 'GET', `/v1/zatapay/payment-status?external_reference=${body.external_reference}`)).body.payment_id).toBe(body.payment_id);
    expect((await call(app, 'POST', '/v1/zatapay/debit-initiate', { ...debit, amount: 10 })).body.errors.amount).toHaveLength(1);
    expect((await call(app, 'GET', '/v1/zatapay/payment-status?external_reference=nope')).status).toBe(404);
    await app.close();
  });

  it('serves the v3 hospitality and property APIs in a data/meta envelope', async () => {
    const { app } = await createSystemServer(zata, config, { logLevel: 'silent' });
    const profile = (await call(app, 'GET', '/v3/dine/profile')).body.data.id;
    const placed = await call(app, 'POST', `/v3/dine/orders/${profile}`, { customerId: 1, paymentModeId: 1, price: 7500, dish: [{}] });
    expect(placed.status).toBe(201);
    const orders = (await call(app, 'GET', `/v3/dine/orders/${profile}?status=pending`)).body;
    expect(orders.meta.pagination.total).toBe(2);
    expect(orders.data[1]).toMatchObject({ id: placed.body.data.id, easyOrderId: 'ORD-0002', price: '7500.00' });
    expect((await call(app, 'GET', '/v3/dine/orders/nope')).status).toBe(404);

    const property = (await call(app, 'POST', '/v3/estate/properties', { name: 'Shops' })).body.data.id;
    expect((await call(app, 'POST', `/v3/estate/properties/${property}/units`, { unitName: 'Shop 1' })).status).toBe(201);
    expect((await call(app, 'GET', `/v3/estate/properties/${property}/units`)).body.data.map((u: any) => u.unitName)).toEqual(['Shop 1']);
    expect((await call(app, 'GET', '/v3/estate/properties/nope/units')).status).toBe(404);
    await app.close();
  });
});
