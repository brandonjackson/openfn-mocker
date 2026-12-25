import type { DataStore } from '../../store.js';
import type { SystemConfig } from '../types.js';
import { StripeEngine } from './engine.js';
import { SEED_CREATED, unixNow } from './records.js';

/**
 * Stripe seed: a small foundation's test-mode account. Two customers (one with a
 * saved card), a sponsorship product with a monthly and a one-off price, a paid
 * clinic fee with a partial refund, an open invoice, a subscription, a payment
 * link, a checkout session, a coupon and a payout. Everything goes through the
 * engine, so balances, events and cross-references agree.
 */
export function seed(store: DataStore, _config: SystemConfig): void {
  const stripe = new StripeEngine(store);
  const day = 86_400;
  const t = SEED_CREATED;

  store.create('accounts', 'acct_seed01', {
    id: 'acct_seed01',
    object: 'account',
    business_type: 'non_profit',
    charges_enabled: true,
    country: 'US',
    created: t - 30 * day,
    default_currency: 'usd',
    details_submitted: true,
    email: 'finance@example.org',
    metadata: {},
    payouts_enabled: true,
    type: 'standard',
  });

  stripe.createCustomer({ name: 'Jane Doe', email: 'jane@example.com', metadata: { beneficiary_id: 'BEN-001' } }, 'cus_seed01', t);
  stripe.createCustomer({ name: 'John Smith', email: 'john@example.com' }, 'cus_seed02', t + day);
  stripe.createPaymentMethod({ type: 'card', card: { number: '4242424242424242', exp_month: 8, exp_year: 2034 }, billing_details: { name: 'Jane Doe', email: 'jane@example.com' } }, 'pm_seed01', t);
  stripe.attach('pm_seed01', 'cus_seed01');
  stripe.updateCustomer('cus_seed01', { invoice_settings: { default_payment_method: 'pm_seed01' } });

  stripe.createProduct({ name: 'Child sponsorship', description: 'Monthly support for school fees and meals.', metadata: { programme: 'EDU' } }, 'prod_seed01', t);
  stripe.createProduct({ name: 'Clinic consultation', description: 'One outpatient visit.', metadata: { programme: 'HEALTH' } }, 'prod_seed02', t);
  stripe.createPrice({ product: 'prod_seed01', currency: 'usd', unit_amount: 2500, recurring: { interval: 'month' }, nickname: 'Monthly sponsorship' }, 'price_seed01', t);
  stripe.createPrice({ product: 'prod_seed02', currency: 'usd', unit_amount: 2000, nickname: 'Consultation fee' }, 'price_seed02', t);
  stripe.updateProduct('prod_seed01', { default_price: 'price_seed01' });

  // A direct charge, partly refunded.
  stripe.createCharge({ amount: 2000, currency: 'usd', customer: 'cus_seed01', payment_method: 'pm_seed01', description: 'Clinic consultation fee', receipt_email: 'jane@example.com' }, 'ch_seed01', t + 3_600);
  stripe.createRefund({ charge: 'ch_seed01', amount: 500, reason: 'requested_by_customer' }, 're_seed01', t + day);

  // A succeeded payment, one still waiting for confirmation and one holding an authorization.
  stripe.createPaymentIntent({ amount: 50_000, currency: 'usd', customer: 'cus_seed01', payment_method: 'pm_seed01', description: 'Community health programme fee', confirm: true, metadata: { programme: 'HEALTH' } }, 'pi_seed01', t + 2 * day);
  stripe.createPaymentIntent({ amount: 1500, currency: 'usd', customer: 'cus_seed01', payment_method: 'pm_seed01', description: 'Lab test' }, 'pi_seed02', t + 3 * day);
  stripe.createPaymentIntent({ amount: 8000, currency: 'usd', customer: 'cus_seed01', payment_method: 'pm_seed01', capture_method: 'manual', confirm: true, description: 'Equipment deposit' }, 'pi_seed03', t + 3 * day);

  // Billing: an open invoice sent for manual payment, a draft, and an item waiting for the next one.
  stripe.createInvoice({ customer: 'cus_seed02', collection_method: 'send_invoice', days_until_due: 30, description: 'Quarterly clinic supplies' }, 'in_seed01', t + 4 * day);
  stripe.createInvoiceItem({ customer: 'cus_seed02', invoice: 'in_seed01', amount: 12_500, currency: 'usd', description: 'Gloves and masks' }, 'ii_seed01', t + 4 * day);
  stripe.finalize('in_seed01', t + 4 * day);
  stripe.createInvoice({ customer: 'cus_seed01', description: 'Follow-up visit' }, 'in_seed02', t + 5 * day);
  stripe.createInvoiceItem({ customer: 'cus_seed01', invoice: 'in_seed02', pricing: { price: 'price_seed02' } }, 'ii_seed02', t + 5 * day);
  stripe.createInvoiceItem({ customer: 'cus_seed01', amount: 750, currency: 'usd', description: 'Transport refund adjustment' }, 'ii_seed03', t + 6 * day);

  stripe.createSubscription({ customer: 'cus_seed01', items: [{ price: 'price_seed01' }], metadata: { child_id: 'CH-104' } }, 'sub_seed01', unixNow() - 5 * day);

  stripe.createPaymentLink({ line_items: [{ price: 'price_seed02', quantity: 1 }], metadata: { campaign: 'school-meals-2026' } }, 'plink_seed01');
  stripe.createSession({ mode: 'payment', line_items: [{ price: 'price_seed02', quantity: 1 }], success_url: 'https://example.org/donate/thank-you', client_reference_id: 'donor-17' }, 'cs_test_seed01');
  stripe.createCoupon({ percent_off: 25, duration: 'repeating', duration_in_months: 3, name: 'Community partner' }, 'PARTNER25', t);
  stripe.createPayout({ amount: 10_000, currency: 'usd', description: 'Weekly payout' }, 'po_seed01', t + 7 * day);
  stripe.createPayout({ amount: 2500, currency: 'usd', description: 'Petty cash' }, 'po_seed02');

  // Records with nothing depending on them, and an authorized charge to capture.
  stripe.createCustomer({ name: 'Duplicate Record', email: 'duplicate@example.com' }, 'cus_seed03', t + 8 * day);
  stripe.createPaymentMethod({ type: 'card', card: { number: '5555555555554444' } }, 'pm_seed02', t + 8 * day);
  stripe.attach('pm_seed02', 'cus_seed03');
  stripe.createProduct({ name: 'Discontinued kit' }, 'prod_seed03', t + 8 * day);
  stripe.createInvoice({ customer: 'cus_seed03', description: 'Raised in error' }, 'in_seed03', t + 8 * day);
  stripe.createPaymentIntent({ amount: 900, currency: 'usd', description: 'Abandoned donation' }, 'pi_seed04', t + 8 * day);
  stripe.createCharge({ amount: 3000, currency: 'usd', customer: 'cus_seed01', capture: false, description: 'Room deposit' }, 'ch_seed02', t + 8 * day);

  // Seeding just emitted every event at once: date each by its record, and give the first a known id.
  const events = store.list('events');
  store.collection('events').clear();
  events.forEach((e, i) => {
    const id = i === 0 ? 'evt_seed01' : e.id;
    store.create('events', id, { ...e, id, created: e.data.object.created ?? e.data.object.date ?? e.created });
  });
}
