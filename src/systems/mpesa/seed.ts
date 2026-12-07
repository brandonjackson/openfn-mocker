import type { DataStore } from '../../store.js';
import type { SystemConfig } from '../types.js';

/**
 * M-Pesa (Daraja) seed. Daraja itself is fire-and-forget (results arrive on your
 * CallBackURL, not in a queryable list), so there is little durable state to
 * model. We seed a couple of prior STK-push transactions so a workflow can look
 * one up by CheckoutRequestID, and the mock records new pushes into the same
 * `transactions` collection.
 */

export function nowIso(): string {
  return new Date().toISOString();
}

export function seed(store: DataStore, _config: SystemConfig): void {
  const transactions = [
    {
      CheckoutRequestID: 'ws_CO_01012024090000000001',
      MerchantRequestID: '29115-34620561-1',
      BusinessShortCode: '600000',
      Amount: 100,
      PhoneNumber: 254708374149,
      status: 'completed',
      ResultCode: '0',
      ResultDesc: 'The service request is processed successfully.',
      MpesaReceiptNumber: 'QGR7ABCD12',
      created_on: nowIso(),
    },
    {
      CheckoutRequestID: 'ws_CO_01012024093000000002',
      MerchantRequestID: '29115-34620561-2',
      BusinessShortCode: '600000',
      Amount: 250,
      PhoneNumber: 254708374150,
      status: 'completed',
      ResultCode: '0',
      ResultDesc: 'The service request is processed successfully.',
      MpesaReceiptNumber: 'QGR7EFGH34',
      created_on: nowIso(),
    },
  ];
  for (const t of transactions) store.create('transactions', t.CheckoutRequestID, t);

  // C2B payments into the 600000 paybill, served by the Pull Transactions query.
  const pulls = [
    { transactionId: 'QGR7ABCD12', trxDate: '2026-11-02T09:00:12Z', msisdn: 254708374149, sender: 'MPESA', transactiontype: 'c2b-pay-bill-debit', billreference: 'INV-1042', amount: '100.00', organizationname: 'OpenFn Clinic Fees' },
    { transactionId: 'QGR7EFGH34', trxDate: '2026-11-02T09:31:40Z', msisdn: 254708374150, sender: 'MPESA', transactiontype: 'c2b-pay-bill-debit', billreference: 'INV-1043', amount: '250.00', organizationname: 'OpenFn Clinic Fees' },
    { transactionId: 'QGS2JKLM56', trxDate: '2026-11-04T15:12:03Z', msisdn: 254708374151, sender: 'MPESA', transactiontype: 'c2b-buy-goods-debit', billreference: '', amount: '75.00', organizationname: 'OpenFn Clinic Fees' },
  ];
  for (const p of pulls) store.create('pulltransactions', p.transactionId, p);

  // Organisations behind shortcodes, for the B2B Hakikisha lookup.
  const organizations = [
    { shortCode: '600000', name: 'OpenFn Clinic Fees', chargeProfileId: '1001' },
    { shortCode: '572572', name: 'Kenya Revenue Authority', chargeProfileId: '1003' },
  ];
  for (const o of organizations) store.create('organizations', o.shortCode, o);
}
