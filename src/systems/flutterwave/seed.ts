import { randomUUID } from 'node:crypto';
import type { DataStore } from '../../store.js';
import type { SystemConfig } from '../types.js';

/**
 * Flutterwave seed. Seeds customers, a payment method, charges, wallet balances,
 * bank / mobile-network reference data, and one of everything the payout and
 * collection routes read, so reads work on first boot; writes add to the same
 * collections. Ids use Flutterwave's v4 `cus_` / `pmt_` prefix style.
 */

export function nowIso(): string {
  return new Date().toISOString();
}

export function seed(store: DataStore, _config: SystemConfig): void {
  const customers = [
    {
      id: 'cus_00000000000001',
      type: 'customer',
      name: { first: 'Ada', last: 'Lovelace' },
      email: 'ada@example.com',
      phone: { country_code: '234', number: '8012345678' },
      created_datetime: nowIso(),
    },
    {
      id: 'cus_00000000000002',
      type: 'customer',
      name: { first: 'Grace', last: 'Hopper' },
      email: 'grace@example.com',
      phone: { country_code: '234', number: '8087654321' },
      created_datetime: nowIso(),
    },
  ];
  for (const c of customers) store.create('customers', c.id, c);

  const paymentMethods = [
    {
      id: 'pmt_00000000000001',
      type: 'card',
      customer_id: 'cus_00000000000001',
      card: { first_six: '553188', last_four: '2950', expiry: '09/32', type: 'MASTERCARD' },
      created_datetime: nowIso(),
    },
  ];
  for (const p of paymentMethods) store.create('payment_methods', p.id, p);

  // A settled card charge, so lookups and refunds have something to act on.
  const charges = [
    {
      id: 'chg_00000000000001',
      type: 'charge',
      status: 'succeeded',
      amount: 25000,
      currency: 'NGN',
      customer_id: 'cus_00000000000001',
      payment_method_id: 'pmt_00000000000001',
      reference: 'order-1000',
      fees: [{ type: 'vat', amount: 26.25 }, { type: 'app', amount: 350 }],
      settled: true,
      disputed: false,
      meta: {},
      created_datetime: nowIso(),
    },
  ];
  for (const c of charges) store.create('charges', c.id, c);

  // An earlier partial refund on that charge, for refund lookups.
  store.create('refunds', 'rfd_00000000000001', {
    id: 'rfd_00000000000001',
    amount_refunded: 2500,
    reason: 'duplicate',
    status: 'completed',
    charge_id: 'chg_00000000000001',
    meta: {},
    created_datetime: nowIso(),
  });

  // Reference data the v4 lookups return (a slice of the real lists).
  const banks = [
    { id: 'bnk_044', code: '044', name: 'Access Bank', country: 'NG' },
    { id: 'bnk_058', code: '058', name: 'Guaranty Trust Bank', country: 'NG' },
    { id: 'bnk_057', code: '057', name: 'Zenith Bank', country: 'NG' },
    { id: 'bnk_GH280100', code: 'GH280100', name: 'Access Bank Ghana', country: 'GH' },
    { id: 'bnk_KE01', code: '01', name: 'Kenya Commercial Bank', country: 'KE' },
  ];
  for (const b of banks) store.create('banks', b.id, b);

  store.create('bank_branches', 'brn_GH280103', { id: 'brn_GH280103', bank_id: 'bnk_GH280100', code: 'GH280103', name: 'Accra Main', swift_code: 'ABNGGHAC', bic: 'ABNGGHAC' });
  store.create('bank_branches', 'brn_GH280104', { id: 'brn_GH280104', bank_id: 'bnk_GH280100', code: 'GH280104', name: 'Kumasi', swift_code: 'ABNGGHAC', bic: 'ABNGGHAC' });

  // The `network` values the vendor's docs list per country (17 December 2026).
  const networks = [
    { id: 'mnw_mtn_gh', network: 'MTN', name: 'MTN Mobile Money', country: 'GH' },
    { id: 'mnw_airteltigo_gh', network: 'AIRTELTIGO', name: 'AirtelTigo Money', country: 'GH' },
    { id: 'mnw_telecel_gh', network: 'TELECEL', name: 'TELECEL(VODAFONE)', country: 'GH' },
    { id: 'mnw_vodafone_gh', network: 'VODAFONE', name: 'Vodafone Cash', country: 'GH' },
    { id: 'mnw_mps_ke', network: 'MPS', name: 'M-Pesa', country: 'KE' },
    { id: 'mnw_airtel_ke', network: 'Airtel', name: 'Airtel Money', country: 'KE' },
    { id: 'mnw_mtn_ug', network: 'MTN', name: 'MTN Mobile Money', country: 'UG' },
    { id: 'mnw_airtel_ug', network: 'Airtel', name: 'Airtel Money', country: 'UG' },
  ];
  for (const n of networks) store.create('mobile_networks', n.id, n);

  // Bank accounts the account-resolve lookup knows, keyed `<code>:<number>`.
  store.create('bank_accounts', '044:0690000031', { bank_code: '044', account_number: '0690000031', account_name: 'Ada Lovelace' });

  const balances = [
    { currency: 'NGN', available_balance: 1250000.5 },
    { currency: 'GHS', available_balance: 8400 },
    { currency: 'KES', available_balance: 152300 },
    { currency: 'USD', available_balance: 2100.75 },
  ];
  for (const b of balances) store.create('wallet_balances', b.currency, b);
  store.create('wallet_accounts', '00118468', { provider: 'flutterwave', identifier: '00118468', name: 'Community Health Trust' });

  // Payouts: a bank and a mobile money recipient, a sender, and one transfer per state.
  const bank = { type: 'bank', id: 'rcb_00000000000001', name: { first: 'Ada', last: 'Lovelace' }, currency: 'NGN', bank: { account_number: '0690000031', code: '044' } };
  const momo = { type: 'mobile_money', id: 'rcm_00000000000001', name: { first: 'Kofi', last: 'Mensah' }, currency: 'GHS', mobile_money: { network: 'MTN', country: 'GH', msisdn: '233241234567' } };
  const closed = { type: 'bank', id: 'rcb_00000000000002', name: { first: 'Closed', last: 'Account' }, currency: 'NGN', bank: { account_number: '0000000000', code: '058' } };
  for (const r of [bank, momo, closed]) store.create('recipients', r.id, r);
  store.create('senders', 'sdr_00000000000001', { id: 'sdr_00000000000001', name: { first: 'Grace', last: 'Hopper' }, email: 'grace@example.com', phone: { country_code: '234', number: '8087654321' }, address: { city: 'Lagos', country: 'NG', line1: '1 Example Street', postal_code: '100001', state: 'Lagos' } });
  store.create('rates', 'rex_00000000000001', { id: 'rex_00000000000001', rate: '1500.000000', source: { amount: '20.000000', currency: 'USD' }, destination: { amount: '30000', currency: 'NGN' }, created_datetime: nowIso() });

  const transfer = (n: number, fields: Record<string, any>): Record<string, any> => ({
    id: `trf_0000000000000${n}`, type: 'bank', action: 'instant', reference: `payout-100${n}`, narration: 'Stipend', source_currency: 'NGN', destination_currency: 'NGN',
    amount: { value: 15_000, applies_to: 'destination_currency' }, recipient: bank, meta: {}, created_datetime: nowIso(), ...fields,
  });
  const cost = { fee: { currency: 'NGN', value: 26.88 }, debit_information: { currency: 'NGN', actual_debit_amount: 15_026.88, rate_used: 1, vat: 0 } };
  const transfers = [
    transfer(1, { status: 'SUCCESSFUL', ...cost, extra_information: { amount_credited: '15000' } }),
    transfer(2, { status: 'FAILED', recipient: closed, ...cost, provider_response: { type: 'transfer_failed', code: '0309', message: 'We encountered an issue processing your transfer.' } }),
    transfer(3, { status: 'NEW', action: 'deferred' }),
    transfer(4, { status: 'NEW', action: 'deferred' }),
  ];
  for (const t of transfers) store.create('transfers', t.id!, t);
  store.create('wallet_transactions', undefined, {
    transaction_direction: 'debit', amount: { value: 15_026.88, currency: 'NGN' }, balance: { currency: 'NGN', before: 1_265_027.38, after: 1_250_000.5 },
    reference: 'stmt_00000000000001', remarks: 'Stipend', sent_amount: { value: 15_026.88, currency: 'NGN' }, transaction_type: 'transfer', transaction_date: nowIso(), transfer: transfers[0],
  });

  // Collections: a held order, a static account, a chargeback to answer and a settled day.
  store.create('orders', 'ord_00000000000001', {
    id: 'ord_00000000000001', amount: 8000, currency: 'NGN', reference: 'preauth-1001', customer_id: 'cus_00000000000001', payment_method_id: 'pmt_00000000000001',
    status: 'authorized', processor_response: { type: 'approved', code: '00' }, meta: {}, created_datetime: nowIso(),
  });
  store.create('charges', 'chg_00000000000002', {
    id: 'chg_00000000000002', type: 'charge', status: 'pending', amount: 4000, currency: 'NGN', customer_id: 'cus_00000000000001', payment_method_id: 'pmt_00000000000001',
    reference: 'order-1002', next_action: { type: 'requires_otp', requires_otp: {} }, meta: {}, created_datetime: nowIso(),
  });
  store.create('virtual_accounts', 'van_00000000000001', {
    id: 'van_00000000000001', amount: 0, account_number: '9988776655', reference: 'member-00017', account_bank_name: 'Flutterwave MFB', account_type: 'static', status: 'active',
    account_expiration_datetime: '3025-01-01T00:00:00.000Z', note: 'Please make a bank transfer to Ada Lovelace', customer_id: 'cus_00000000000001', created_datetime: nowIso(), meta: {}, currency: 'NGN', narration: 'Ada Lovelace',
  });
  store.create('chargebacks', 'cbk_00000000000001', {
    id: 'cbk_00000000000001', charge_id: 'chg_00000000000001', amount: 5000, stage: 'new', status: 'pending', type: 'local', comment: 'Customer says the service was not provided.', meta: {},
    due_datetime: new Date(Date.now() + 3 * 86_400_000).toISOString(), created_datetime: nowIso(), updated_datetime: nowIso(), provider: 'Mastercard', initiator: 'Cardholder',
  });
  store.create('settlements', 'stm_00000000000001', {
    id: 'stm_00000000000001', net_amount: 24_623.75, gross_amount: 25_000, currency: 'NGN', description: 'Daily settlement payout', meta: {}, status: 'completed', due_datetime: nowIso(),
    transaction_datetime: '2026-12-01T12:00:00.000Z', settlement_account: '0690000031', fees: [{ type: 'app', amount: 350 }, { type: 'vat', amount: 26.25 }], chargeback: 0, refund: 0, destination: 'wallet', charge_count: '1',
    charges: [{ id: 'chg_00000000000001', charged_amount: 25_000, customer_id: 'cus_00000000000001', settlement_amount: 24_623.75, payment_method_id: 'pmt_00000000000001', currency: 'NGN', charge_date: '2026-12-01' }],
    created_datetime: nowIso(),
  });
}

/** Short id with a Flutterwave-style prefix. */
export function makeId(prefix: string): string {
  return `${prefix}_${randomUUID().replace(/-/g, '').slice(0, 14)}`;
}
