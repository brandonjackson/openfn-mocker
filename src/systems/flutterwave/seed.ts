import { randomUUID } from 'node:crypto';
import type { DataStore } from '../../store.js';
import type { SystemConfig } from '../types.js';

/**
 * Flutterwave seed. Seeds customers, a payment method, a settled charge, wallet
 * balances and bank / mobile-network reference data so reads work on first boot; createCustomer / createPaymentMethod add to the same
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

  const networks = [
    { id: 'mnw_mtn_gh', network: 'MTN', name: 'MTN Mobile Money', country: 'GH' },
    { id: 'mnw_vodafone_gh', network: 'VODAFONE', name: 'Telecel Cash', country: 'GH' },
    { id: 'mnw_mpesa_ke', network: 'MPESA', name: 'M-Pesa', country: 'KE' },
    { id: 'mnw_mtn_ug', network: 'MTN', name: 'MTN Mobile Money', country: 'UG' },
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
}

/** Short id with a Flutterwave-style prefix. */
export function makeId(prefix: string): string {
  return `${prefix}_${randomUUID().replace(/-/g, '').slice(0, 14)}`;
}
