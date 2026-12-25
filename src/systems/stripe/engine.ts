import type { DataStore } from '../../store.js';
import { StripeError, invalid, mergeMetadata, pick, requireParams } from './params.js';
import { chargeRecord, customerRecord, makeId, unixNow } from './records.js';

/**
 * What Stripe does behind its endpoints: a confirmed payment intent leaves a
 * charge and a balance transaction, an invoice collects pending items and is
 * paid through a payment intent, a subscription bills its first period, a refund
 * or payout moves the balance, and each step is recorded as an event. The
 * plugin's routes and the seed both go through here, so seeded records relate to
 * each other the way real ones do.
 */

type Rec = Record<string, any>;
type Params = Record<string, any>;

const DAY = 86_400;
const PERIOD_DAYS: Record<string, number> = { day: 1, week: 7, month: 30, year: 365 };

/** Collections an id can be looked up in for `expand[]`, by the field that holds the id. */
export const EXPANDABLE: Record<string, string> = {
  customer: 'customers',
  product: 'products',
  default_price: 'prices',
  payment_method: 'payment_methods',
  default_payment_method: 'payment_methods',
  payment_intent: 'payment_intents',
  latest_charge: 'charges',
  charge: 'charges',
  balance_transaction: 'balance_transactions',
  latest_invoice: 'invoices',
  invoice: 'invoices',
  subscription: 'subscriptions',
};

/** Singular names used in "No such customer: 'cus_x'". */
export const SINGULAR: Record<string, string> = {
  customers: 'customer',
  products: 'product',
  prices: 'price',
  payment_methods: 'PaymentMethod',
  payment_intents: 'payment_intent',
  charges: 'charge',
  refunds: 'refund',
  invoices: 'invoice',
  invoiceitems: 'invoiceitem',
  subscriptions: 'subscription',
  payment_links: 'payment_link',
  sessions: 'checkout.session',
  coupons: 'coupon',
  payouts: 'payout',
  events: 'event',
  balance_transactions: 'balance transaction',
  accounts: 'account',
};

/** Stripe's ready-made test payment methods. */
const TEST_CARDS: Record<string, { brand: string; last4: string; declines?: boolean }> = {
  pm_card_visa: { brand: 'visa', last4: '4242' },
  pm_card_mastercard: { brand: 'mastercard', last4: '4444' },
  pm_card_amex: { brand: 'amex', last4: '8431' },
  pm_card_chargeDeclined: { brand: 'visa', last4: '0002', declines: true },
};

export function listOf(url: string, data: any[], hasMore = false): Rec {
  return { object: 'list', url, has_more: hasMore, data };
}

export class StripeEngine {
  constructor(private readonly store: DataStore) {}

  find(collection: string, id: string, param = 'id'): Rec {
    const found = this.store.get(collection, String(id));
    if (!found) {
      // An unknown id is a 404 in the path and a 400 in a parameter.
      throw new StripeError(param === 'id' ? 404 : 400, {
        type: 'invalid_request_error',
        code: 'resource_missing',
        doc_url: 'https://stripe.com/docs/error-codes/resource-missing',
        message: `No such ${SINGULAR[collection] ?? collection}: '${id}'`,
        param,
      });
    }
    return found;
  }

  private save(collection: string, record: Rec, event?: string): Rec {
    this.store.replace(collection, record.id, record);
    if (event) this.emit(event, record);
    return record;
  }

  emit(type: string, object: Rec): void {
    const id = makeId('evt_');
    this.store.create('events', id, {
      id,
      object: 'event',
      api_version: '2026-09-30.endive',
      created: unixNow(),
      data: { object: structuredClone(object) },
      livemode: false,
      pending_webhooks: 0,
      request: { id: makeId('req_'), idempotency_key: null },
      type,
    });
  }

  // --- Customers ---
  static readonly CUSTOMER_FIELDS = ['address', 'balance', 'description', 'email', 'name', 'phone', 'preferred_locales', 'shipping', 'tax_exempt'] as const;

  createCustomer(p: Params, id = makeId('cus_'), created = unixNow()): Rec {
    const customer = customerRecord({ ...pick(p, StripeEngine.CUSTOMER_FIELDS), id, created, metadata: mergeMetadata({}, p.metadata) });
    this.save('customers', customer, 'customer.created');
    if (p.payment_method) this.attach(p.payment_method, id);
    return this.applyInvoiceSettings(customer, p);
  }

  updateCustomer(id: string, p: Params): Rec {
    const current = this.find('customers', id);
    const next = { ...current, ...pick(p, StripeEngine.CUSTOMER_FIELDS), metadata: mergeMetadata(current.metadata, p.metadata) };
    return this.save('customers', this.applyInvoiceSettings(next, p), 'customer.updated');
  }

  private applyInvoiceSettings(customer: Rec, p: Params): Rec {
    const method = p.invoice_settings?.default_payment_method;
    if (!method) return customer;
    if (this.find('payment_methods', method, 'invoice_settings[default_payment_method]').customer !== customer.id) {
      throw invalid(`The customer does not have a payment method with the ID ${method}. The payment method must be attached to the customer.`, 'invoice_settings[default_payment_method]', 'resource_missing');
    }
    return this.save('customers', { ...customer, invoice_settings: { ...customer.invoice_settings, default_payment_method: method } });
  }

  deleteCustomer(id: string): Rec {
    const customer = this.find('customers', id);
    for (const s of this.store.list('subscriptions', (x) => x.customer === id && x.status !== 'canceled')) this.cancelSubscription(s.id);
    this.store.destroy('customers', id);
    this.emit('customer.deleted', customer);
    return { id, object: 'customer', deleted: true };
  }

  // --- Products and prices ---
  createProduct(p: Params, id = p.id ?? makeId('prod_'), created = unixNow()): Rec {
    requireParams(p, 'name');
    if (this.store.get('products', id)) throw invalid('Product already exists.', 'id', 'resource_already_exists');
    const product = this.save('products', {
      id,
      object: 'product',
      active: p.active ?? true,
      created,
      default_price: null,
      description: p.description ?? null,
      images: p.images ?? [],
      livemode: false,
      marketing_features: [],
      metadata: mergeMetadata({}, p.metadata),
      name: p.name,
      package_dimensions: null,
      shippable: p.shippable ?? null,
      statement_descriptor: p.statement_descriptor ?? null,
      tax_code: p.tax_code ?? null,
      type: 'service',
      unit_label: p.unit_label ?? null,
      updated: created,
      url: p.url ?? null,
    }, 'product.created');
    if (!p.default_price_data) return product;
    const price = this.createPrice({ ...p.default_price_data, product: id });
    return this.save('products', { ...product, default_price: price.id });
  }

  updateProduct(id: string, p: Params): Rec {
    const current = this.find('products', id);
    if (p.default_price && this.find('prices', p.default_price, 'default_price').product !== id) {
      throw invalid(`The price specified is not associated with this product (${id}).`, 'default_price');
    }
    const fields = ['active', 'default_price', 'description', 'images', 'name', 'shippable', 'statement_descriptor', 'tax_code', 'unit_label', 'url'];
    return this.save('products', { ...current, ...pick(p, fields), metadata: mergeMetadata(current.metadata, p.metadata), updated: unixNow() }, 'product.updated');
  }

  deleteProduct(id: string): Rec {
    const product = this.find('products', id);
    if (this.store.list('prices', (x) => x.product === id).length > 0) {
      throw invalid('This product cannot be deleted because it has one or more user-created prices.');
    }
    this.store.destroy('products', id);
    this.emit('product.deleted', product);
    return { id, object: 'product', deleted: true };
  }

  createPrice(p: Params, id = makeId('price_'), created = unixNow()): Rec {
    requireParams(p, 'currency');
    if (p.unit_amount === undefined && p.unit_amount_decimal === undefined && p.custom_unit_amount === undefined) {
      throw invalid('Prices require an `unit_amount` or `unit_amount_decimal` parameter to be set.', 'unit_amount', 'parameter_missing');
    }
    let product = p.product;
    if (p.product_data) product = this.createProduct(p.product_data).id;
    if (!product) throw invalid('You must specify either `product` or `product_data` when creating a price.', 'product', 'parameter_missing');
    this.find('products', product, 'product');
    const interval = p.recurring?.interval;
    if (p.recurring && !(interval in PERIOD_DAYS)) throw invalid('Invalid recurring[interval]: must be one of day, week, month, or year', 'recurring[interval]');
    const amount = p.unit_amount ?? (p.unit_amount_decimal === undefined ? null : Math.round(Number(p.unit_amount_decimal)));
    return this.save('prices', {
      id,
      object: 'price',
      active: p.active ?? true,
      billing_scheme: 'per_unit',
      created,
      currency: String(p.currency).toLowerCase(),
      custom_unit_amount: null,
      livemode: false,
      lookup_key: p.lookup_key ?? null,
      metadata: mergeMetadata({}, p.metadata),
      nickname: p.nickname ?? null,
      product,
      recurring: p.recurring ? { interval, interval_count: p.recurring.interval_count ?? 1, meter: null, trial_period_days: null, usage_type: 'licensed' } : null,
      tax_behavior: p.tax_behavior ?? 'unspecified',
      tiers_mode: null,
      transform_quantity: null,
      type: p.recurring ? 'recurring' : 'one_time',
      unit_amount: amount,
      unit_amount_decimal: amount === null ? null : String(amount),
    }, 'price.created');
  }

  /** A price's amount and currency never change; only these fields do. */
  updatePrice(id: string, p: Params): Rec {
    const current = this.find('prices', id);
    return this.save('prices', { ...current, ...pick(p, ['active', 'lookup_key', 'nickname', 'tax_behavior']), metadata: mergeMetadata(current.metadata, p.metadata) }, 'price.updated');
  }

  // --- Payment methods ---
  createPaymentMethod(p: Params, id = makeId('pm_'), created = unixNow()): Rec {
    requireParams(p, 'type');
    const method: Rec = {
      id,
      object: 'payment_method',
      allow_redisplay: 'unspecified',
      billing_details: { address: null, email: null, name: null, phone: null, tax_id: null, ...(p.billing_details ?? {}) },
      created,
      customer: null,
      livemode: false,
      metadata: mergeMetadata({}, p.metadata),
      type: p.type,
    };
    if (p.type === 'card') {
      requireParams(p, 'card');
      const number = String(p.card.number ?? '');
      const test = p.card.token ? TEST_CARDS[String(p.card.token).replace(/^tok_/, 'pm_card_')] : undefined;
      const brand = test?.brand ?? (number.startsWith('5') ? 'mastercard' : number.startsWith('3') ? 'amex' : 'visa');
      method.card = {
        brand,
        checks: { address_line1_check: null, address_postal_code_check: null, cvc_check: 'pass' },
        country: 'US',
        display_brand: brand,
        exp_month: p.card.exp_month ?? 12,
        exp_year: p.card.exp_year ?? 2034,
        fingerprint: id.slice(-16),
        funding: 'credit',
        generated_from: null,
        last4: test?.last4 ?? (number.slice(-4) || '4242'),
        networks: { available: [brand], preferred: null },
        three_d_secure_usage: { supported: true },
        wallet: null,
      };
    } else {
      method[p.type] = p[p.type] ?? {};
    }
    return this.save('payment_methods', method);
  }

  /** Resolve a payment method id, materialising Stripe's `pm_card_*` test ids. */
  private method(id: string): Rec {
    const test = TEST_CARDS[id];
    if (!test) return this.find('payment_methods', id, 'payment_method');
    const created = this.createPaymentMethod({ type: 'card', card: { number: test.last4 } });
    return this.save('payment_methods', { ...created, card: { ...created.card, brand: test.brand, display_brand: test.brand, networks: { available: [test.brand], preferred: null } } });
  }

  attach(id: string, customer: string): Rec {
    this.find('customers', customer, 'customer');
    const method = this.method(id);
    if (method.customer && method.customer !== customer) throw invalid('The payment method you provided has already been attached to a customer.', 'payment_method');
    return this.save('payment_methods', { ...method, customer }, 'payment_method.attached');
  }

  detach(id: string): Rec {
    const method = this.find('payment_methods', id);
    if (!method.customer) throw invalid('The payment method you provided is not attached to a customer so detachment is impossible.');
    const owner = this.store.get('customers', method.customer);
    if (owner?.invoice_settings.default_payment_method === id) {
      this.save('customers', { ...owner, invoice_settings: { ...owner.invoice_settings, default_payment_method: null } });
    }
    return this.save('payment_methods', { ...method, customer: null }, 'payment_method.detached');
  }

  updatePaymentMethod(id: string, p: Params): Rec {
    const m = this.find('payment_methods', id);
    return this.save('payment_methods', {
      ...m,
      billing_details: { ...m.billing_details, ...(p.billing_details ?? {}) },
      ...(m.card && p.card ? { card: { ...m.card, ...pick(p.card, ['exp_month', 'exp_year']) } } : {}),
      metadata: mergeMetadata(m.metadata, p.metadata),
    }, 'payment_method.updated');
  }

  // --- Balance ---
  private transact(type: string, amount: number, currency: string, source: string, created: number, fee = 0, description: string | null = null): string {
    // A charge and its transaction share the tail of their ids, as in Stripe.
    const id = type === 'charge' ? source.replace(/^ch_/, 'txn_') : makeId('txn_');
    this.store.create('balance_transactions', id, {
      id,
      object: 'balance_transaction',
      amount,
      available_on: type === 'charge' ? created + 2 * DAY : created,
      balance_type: 'payments',
      created,
      currency,
      description,
      exchange_rate: null,
      fee,
      fee_details: fee ? [{ amount: fee, application: null, currency, description: 'Stripe processing fees', type: 'stripe_fee' }] : [],
      net: amount - fee,
      reporting_category: type,
      source,
      status: 'available',
      type,
    });
    return id;
  }

  /** A charge's funds are pending for two days, then available. */
  balanceTransaction(t: Rec): Rec {
    return { ...t, status: t.available_on <= unixNow() ? 'available' : 'pending' };
  }

  balance(): Rec {
    const all = this.store.list('balance_transactions').map((t) => this.balanceTransaction(t));
    const currencies = [...new Set(['usd', ...all.map((t) => t.currency)])];
    const sum = (status: string): Rec[] =>
      currencies.map((currency) => {
        const amount = all.filter((t) => t.status === status && t.currency === currency).reduce((n, t) => n + t.net, 0);
        return { amount, currency, source_types: { card: amount } };
      });
    return { object: 'balance', available: sum('available'), livemode: false, pending: sum('pending') };
  }

  // --- Charges ---
  createCharge(p: Params, id = makeId('ch_'), created = unixNow()): Rec {
    requireParams(p, 'amount', 'currency');
    if (p.customer) this.find('customers', p.customer, 'customer');
    const currency = String(p.currency).toLowerCase();
    const captured = p.capture !== false;
    const method = p.payment_method ? this.store.get('payment_methods', p.payment_method) : undefined;
    const charge = chargeRecord({
      ...pick(p, ['description', 'receipt_email', 'statement_descriptor', 'shipping', 'transfer_group', 'payment_intent']),
      id,
      amount: p.amount,
      created,
      currency,
      customer: p.customer ?? null,
      captured,
      metadata: mergeMetadata({}, p.metadata),
      payment_method: method?.id ?? null,
      payment_method_details: method?.card ? { type: 'card', card: { brand: method.card.brand, last4: method.card.last4, exp_month: method.card.exp_month, exp_year: method.card.exp_year, funding: method.card.funding, country: method.card.country } } : null,
      ...(method ? { billing_details: method.billing_details } : {}),
      status: 'succeeded',
    });
    if (captured) charge.balance_transaction = this.settle(charge, created);
    return this.save('charges', charge, 'charge.succeeded');
  }

  private settle(charge: Rec, created: number): string {
    return this.transact('charge', charge.amount_captured, charge.currency, charge.id, created, Math.round(charge.amount_captured * 0.029) + 30, charge.description);
  }

  captureCharge(id: string, amount?: number): Rec {
    const charge = this.find('charges', id);
    if (charge.captured) throw invalid(`Charge ${id} has already been captured.`, undefined, 'charge_already_captured');
    const taken = amount ?? charge.amount;
    if (taken > charge.amount) throw invalid('Amount to capture cannot be greater than the authorized amount.', 'amount', 'amount_too_large');
    const next: Rec = { ...charge, captured: true, amount_captured: taken };
    next.balance_transaction = this.settle(next, unixNow());
    return this.save('charges', next, 'charge.captured');
  }

  updateCharge(id: string, p: Params): Rec {
    const c = this.find('charges', id);
    return this.save('charges', { ...c, ...pick(p, ['customer', 'description', 'receipt_email', 'shipping', 'transfer_group']), metadata: mergeMetadata(c.metadata, p.metadata) }, 'charge.updated');
  }

  // --- Refunds ---
  createRefund(p: Params, id = makeId('re_'), created = unixNow()): Rec {
    if (!p.charge && !p.payment_intent) throw invalid('One of the following params should be provided for this request: payment_intent or charge.');
    const chargeId = p.charge ?? this.find('payment_intents', p.payment_intent, 'payment_intent').latest_charge;
    if (!chargeId) throw invalid('This PaymentIntent does not have a successful charge to refund.', 'payment_intent');
    const charge = this.find('charges', chargeId, 'charge');
    const left = charge.amount_captured - charge.amount_refunded;
    if (left <= 0) throw invalid(`Charge ${charge.id} has already been refunded.`, undefined, 'charge_already_refunded');
    const amount = p.amount ?? left;
    if (!(amount > 0)) throw invalid('Invalid positive integer', 'amount', 'parameter_invalid_integer');
    if (amount > left) throw invalid(`Refund amount (${amount}) is greater than unrefunded amount on charge (${left})`, 'amount');
    const refund = this.save('refunds', {
      id,
      object: 'refund',
      amount,
      balance_transaction: this.transact('refund', -amount, charge.currency, id, created, 0, `REFUND FOR CHARGE${charge.description ? ` (${charge.description})` : ''}`),
      charge: charge.id,
      created,
      currency: charge.currency,
      metadata: mergeMetadata({}, p.metadata),
      payment_intent: charge.payment_intent,
      reason: p.reason ?? null,
      receipt_number: null,
      source_transfer_reversal: null,
      status: 'succeeded',
      transfer_reversal: null,
    }, 'refund.created');
    const refunded = charge.amount_refunded + amount;
    this.save('charges', { ...charge, amount_refunded: refunded, refunded: refunded >= charge.amount_captured }, 'charge.refunded');
    return refund;
  }

  updateRefund(id: string, p: Params): Rec {
    const r = this.find('refunds', id);
    return this.save('refunds', { ...r, metadata: mergeMetadata(r.metadata, p.metadata) }, 'refund.updated');
  }

  // --- Payment intents ---
  createPaymentIntent(p: Params, id = makeId('pi_'), created = unixNow()): Rec {
    requireParams(p, 'amount', 'currency');
    if (!Number.isInteger(p.amount) || p.amount <= 0) throw invalid('Invalid positive integer', 'amount', 'parameter_invalid_integer');
    if (p.customer) this.find('customers', p.customer, 'customer');
    const method = p.payment_method ? this.method(p.payment_method).id : null;
    const intent = this.save('payment_intents', {
      id,
      object: 'payment_intent',
      amount: p.amount,
      amount_capturable: 0,
      amount_received: 0,
      application: null,
      application_fee_amount: null,
      automatic_payment_methods: p.automatic_payment_methods?.enabled ? { allow_redirects: p.automatic_payment_methods.allow_redirects ?? 'always', enabled: true } : null,
      canceled_at: null,
      cancellation_reason: null,
      capture_method: p.capture_method ?? 'automatic_async',
      client_secret: `${id}_secret_mock`,
      confirmation_method: p.confirmation_method ?? 'automatic',
      created,
      currency: String(p.currency).toLowerCase(),
      customer: p.customer ?? null,
      description: p.description ?? null,
      last_payment_error: null,
      latest_charge: null,
      livemode: false,
      metadata: mergeMetadata({}, p.metadata),
      next_action: null,
      on_behalf_of: null,
      payment_method: method,
      payment_method_options: {},
      payment_method_types: p.payment_method_types ?? ['card'],
      processing: null,
      receipt_email: p.receipt_email ?? null,
      review: null,
      setup_future_usage: p.setup_future_usage ?? null,
      shipping: null,
      statement_descriptor: p.statement_descriptor ?? null,
      statement_descriptor_suffix: null,
      status: method ? 'requires_confirmation' : 'requires_payment_method',
      transfer_data: null,
      transfer_group: null,
    }, 'payment_intent.created');
    return p.confirm ? this.confirm(id, {}, created) : intent;
  }

  updatePaymentIntent(id: string, p: Params): Rec {
    const pi = this.find('payment_intents', id);
    if (['succeeded', 'canceled'].includes(pi.status) && (p.amount !== undefined || p.currency !== undefined || p.payment_method !== undefined)) {
      throw this.unexpectedState(pi, 'updated');
    }
    if (p.customer) this.find('customers', p.customer, 'customer');
    const next: Rec = { ...pi, ...pick(p, ['amount', 'currency', 'customer', 'description', 'receipt_email', 'setup_future_usage', 'statement_descriptor']), metadata: mergeMetadata(pi.metadata, p.metadata) };
    if (p.payment_method) Object.assign(next, { payment_method: this.method(p.payment_method).id, status: 'requires_confirmation' });
    return this.save('payment_intents', next);
  }

  private unexpectedState(pi: Rec, action: string): StripeError {
    return new StripeError(400, {
      type: 'invalid_request_error',
      code: 'payment_intent_unexpected_state',
      message: `This PaymentIntent's status is ${pi.status} and so it could not be ${action}.`,
      payment_intent: pi,
    });
  }

  confirm(id: string, p: Params, created = unixNow()): Rec {
    const pi = this.find('payment_intents', id);
    if (['succeeded', 'canceled', 'requires_capture'].includes(pi.status)) throw this.unexpectedState(pi, 'confirmed');
    const wanted = p.payment_method ?? pi.payment_method;
    if (!wanted) throw invalid('You cannot confirm this PaymentIntent because it\'s missing a payment method.', undefined, 'payment_intent_unexpected_state');
    const method = this.method(wanted);
    if (method.customer && method.customer !== pi.customer) {
      throw invalid(`The provided PaymentMethod belongs to customer ${method.customer}. Please include the Customer in the \`customer\` parameter on the PaymentIntent.`, 'payment_method');
    }
    if (method.card?.last4 === '0002') {
      const error = { type: 'card_error', code: 'card_declined', decline_code: 'generic_decline', message: 'Your card was declined.', payment_method: method };
      const failed = this.save('payment_intents', { ...pi, payment_method: null, status: 'requires_payment_method', last_payment_error: error }, 'payment_intent.payment_failed');
      throw new StripeError(402, { ...error, payment_intent: failed });
    }
    const manual = pi.capture_method === 'manual';
    const charge = this.createCharge({ amount: pi.amount, currency: pi.currency, customer: pi.customer ?? undefined, description: pi.description ?? undefined, receipt_email: p.receipt_email ?? pi.receipt_email ?? undefined, metadata: pi.metadata, payment_method: method.id, payment_intent: id, capture: !manual }, undefined, created);
    return this.save('payment_intents', {
      ...pi,
      ...pick(p, ['receipt_email']),
      payment_method: method.id,
      last_payment_error: null,
      latest_charge: charge.id,
      status: manual ? 'requires_capture' : 'succeeded',
      amount_capturable: manual ? pi.amount : 0,
      amount_received: manual ? 0 : pi.amount,
    }, manual ? 'payment_intent.amount_capturable_updated' : 'payment_intent.succeeded');
  }

  capture(id: string, p: Params): Rec {
    const pi = this.find('payment_intents', id);
    if (pi.status !== 'requires_capture') throw this.unexpectedState(pi, 'captured');
    const amount = p.amount_to_capture ?? pi.amount;
    this.captureCharge(pi.latest_charge, amount);
    return this.save('payment_intents', { ...pi, status: 'succeeded', amount_capturable: 0, amount_received: amount }, 'payment_intent.succeeded');
  }

  cancelIntent(id: string, p: Params): Rec {
    const pi = this.find('payment_intents', id);
    if (['succeeded', 'canceled'].includes(pi.status)) throw this.unexpectedState(pi, 'canceled');
    return this.save('payment_intents', { ...pi, status: 'canceled', amount_capturable: 0, canceled_at: unixNow(), cancellation_reason: p.cancellation_reason ?? null }, 'payment_intent.canceled');
  }

  // --- Invoice items and invoices ---
  createInvoiceItem(p: Params, id = makeId('ii_'), created = unixNow()): Rec {
    requireParams(p, 'customer');
    this.find('customers', p.customer, 'customer');
    if (p.invoice && this.find('invoices', p.invoice, 'invoice').status !== 'draft') throw invalid('You can only add items to a draft invoice.', 'invoice', 'invoice_not_editable');
    const priceId = p.pricing?.price;
    const price = priceId ? this.find('prices', priceId, 'pricing[price]') : undefined;
    if (!price && p.amount === undefined && p.unit_amount_decimal === undefined) throw invalid('You must provide one of `amount`, `pricing` or `price_data`.', 'amount', 'parameter_missing');
    const quantity = p.quantity ?? 1;
    const amount = price ? price.unit_amount * quantity : (p.amount ?? Math.round(Number(p.unit_amount_decimal) * quantity));
    const item = this.save('invoiceitems', {
      id,
      object: 'invoiceitem',
      amount,
      currency: price?.currency ?? String(p.currency ?? 'usd').toLowerCase(),
      customer: p.customer,
      date: created,
      description: p.description ?? (price ? this.store.get('products', price.product)?.name : null) ?? null,
      discountable: p.discountable ?? true,
      discounts: [],
      invoice: p.invoice ?? null,
      livemode: false,
      metadata: mergeMetadata({}, p.metadata),
      net_amount: amount,
      parent: null,
      period: { start: created, end: created },
      pricing: price ? { price_details: { price: price.id, product: price.product }, type: 'price_details', unit_amount_decimal: String(price.unit_amount) } : null,
      proration: false,
      quantity,
      quantity_decimal: String(quantity),
      tax_rates: [],
      test_clock: null,
    }, 'invoiceitem.created');
    if (p.invoice) this.refreshInvoice(p.invoice);
    return item;
  }

  deleteInvoiceItem(id: string): Rec {
    const item = this.find('invoiceitems', id);
    if (item.invoice && this.store.get('invoices', item.invoice)?.status !== 'draft') throw invalid('You can only delete invoice items on a draft invoice.', undefined, 'invoice_not_editable');
    this.store.destroy('invoiceitems', id);
    this.emit('invoiceitem.deleted', item);
    if (item.invoice) this.refreshInvoice(item.invoice);
    return { id, object: 'invoiceitem', deleted: true };
  }

  updateInvoiceItem(id: string, p: Params): Rec {
    const item = this.find('invoiceitems', id);
    if (item.invoice && this.store.get('invoices', item.invoice)?.status !== 'draft') throw invalid('You can only edit invoice items on a draft invoice.', undefined, 'invoice_not_editable');
    const quantity = p.quantity ?? item.quantity;
    const amount = p.amount ?? (item.pricing ? Number(item.pricing.unit_amount_decimal) * quantity : item.amount);
    const next = this.save('invoiceitems', { ...item, ...pick(p, ['description', 'discountable']), amount, net_amount: amount, quantity, quantity_decimal: String(quantity), metadata: mergeMetadata(item.metadata, p.metadata) });
    if (item.invoice) this.refreshInvoice(item.invoice);
    return next;
  }

  private line(item: Rec, invoice: string): Rec {
    return {
      id: `il_${item.id.replace(/^[a-z]+_/, '')}`,
      object: 'line_item',
      amount: item.amount,
      currency: item.currency,
      description: item.description,
      discount_amounts: [],
      discountable: item.discountable ?? true,
      discounts: [],
      invoice,
      livemode: false,
      metadata: item.metadata ?? {},
      parent: item.object === 'invoiceitem'
        ? { invoice_item_details: { invoice_item: item.id, proration: false, proration_details: null, subscription: null }, subscription_item_details: null, type: 'invoice_item_details' }
        : null,
      period: item.period,
      pretax_credit_amounts: [],
      pricing: item.pricing,
      quantity: item.quantity,
      subtotal: item.amount,
      taxes: [],
    };
  }

  /** Recompute a draft's totals from its lines. */
  private refreshInvoice(id: string, lines?: Rec[]): Rec {
    const invoice = this.find('invoices', id);
    const own = lines ?? invoice.lines.data.filter((l: Rec) => l.parent?.type !== 'invoice_item_details');
    const data = [...own, ...this.store.list('invoiceitems', (i) => i.invoice === id).map((i) => this.line(i, id))];
    const total = data.reduce((n, l) => n + l.amount, 0);
    return this.save('invoices', {
      ...invoice,
      lines: { ...listOf(`/v1/invoices/${id}/lines`, data), total_count: data.length },
      subtotal: total,
      subtotal_excluding_tax: total,
      total,
      total_excluding_tax: total,
      amount_due: Math.max(total, 0),
      amount_remaining: Math.max(total, 0) - invoice.amount_paid,
      currency: data[0]?.currency ?? invoice.currency,
    });
  }

  createInvoice(p: Params, id = makeId('in_'), created = unixNow(), subscriptionLines?: Rec[]): Rec {
    requireParams(p, 'customer');
    const customer = this.find('customers', p.customer, 'customer');
    const sent = p.collection_method === 'send_invoice';
    if (sent && p.days_until_due === undefined && p.due_date === undefined) {
      throw invalid('You must pass either `days_until_due` or `due_date` when `collection_method` is `send_invoice`.', 'days_until_due');
    }
    if (!sent && (p.days_until_due !== undefined || p.due_date !== undefined)) {
      throw invalid('You can only specify `days_until_due` or `due_date` if invoice collection_method is `send_invoice`.', p.due_date === undefined ? 'days_until_due' : 'due_date');
    }
    this.save('invoices', {
      id,
      object: 'invoice',
      account_country: 'US',
      account_name: 'Mock Foundation',
      amount_due: 0,
      amount_overpaid: 0,
      amount_paid: 0,
      amount_paid_off_stripe: 0,
      amount_remaining: 0,
      amount_shipping: 0,
      application: null,
      attempt_count: 0,
      attempted: false,
      auto_advance: p.auto_advance ?? false,
      automatic_tax: { disabled_reason: null, enabled: false, liability: null, provider: null, status: null },
      billing_reason: subscriptionLines ? 'subscription_create' : 'manual',
      collection_method: p.collection_method ?? 'charge_automatically',
      created,
      currency: String(p.currency ?? customer.currency ?? 'usd').toLowerCase(),
      custom_fields: null,
      customer: customer.id,
      customer_address: customer.address,
      customer_email: customer.email,
      customer_name: customer.name,
      customer_phone: customer.phone,
      customer_shipping: customer.shipping,
      customer_tax_exempt: customer.tax_exempt,
      customer_tax_ids: [],
      default_payment_method: p.default_payment_method ?? null,
      default_source: null,
      default_tax_rates: [],
      description: p.description ?? null,
      discounts: [],
      due_date: p.due_date ?? (p.days_until_due === undefined ? null : created + p.days_until_due * DAY),
      effective_at: null,
      ending_balance: null,
      footer: p.footer ?? null,
      from_invoice: null,
      hosted_invoice_url: null,
      invoice_pdf: null,
      issuer: { type: 'self' },
      last_finalization_error: null,
      latest_revision: null,
      lines: listOf(`/v1/invoices/${id}/lines`, []),
      livemode: false,
      metadata: mergeMetadata({}, p.metadata),
      next_payment_attempt: null,
      number: null,
      on_behalf_of: null,
      parent: p.subscription ? { quote_details: null, subscription_details: { metadata: {}, subscription: p.subscription }, type: 'subscription_details' } : null,
      payment_settings: { default_mandate: null, payment_method_options: null, payment_method_types: null },
      period_end: created,
      period_start: created,
      post_payment_credit_notes_amount: 0,
      pre_payment_credit_notes_amount: 0,
      receipt_number: null,
      shipping_cost: null,
      shipping_details: null,
      starting_balance: 0,
      statement_descriptor: null,
      status: 'draft',
      status_transitions: { finalized_at: null, marked_uncollectible_at: null, paid_at: null, voided_at: null },
      subtotal: 0,
      subtotal_excluding_tax: 0,
      test_clock: null,
      total: 0,
      total_discount_amounts: [],
      total_excluding_tax: 0,
      total_pretax_credit_amounts: [],
      total_taxes: [],
      webhooks_delivered_at: null,
    });
    if (p.pending_invoice_items_behavior === 'include') {
      for (const i of this.store.list('invoiceitems', (x) => x.customer === customer.id && x.invoice === null)) this.save('invoiceitems', { ...i, invoice: id });
    }
    const invoice = this.refreshInvoice(id, subscriptionLines?.map((l) => ({ ...l, invoice: id })));
    this.emit('invoice.created', invoice);
    return invoice;
  }

  updateInvoice(id: string, p: Params): Rec {
    const invoice = this.find('invoices', id);
    const draftOnly = ['collection_method', 'days_until_due', 'due_date', 'description', 'footer', 'auto_advance', 'default_payment_method'];
    if (invoice.status !== 'draft' && draftOnly.some((f) => p[f] !== undefined && f !== 'auto_advance')) {
      throw invalid('Finalized invoices can\'t be updated in this way', undefined, 'invoice_not_editable');
    }
    const next: Rec = { ...invoice, ...pick(p, ['collection_method', 'due_date', 'description', 'footer', 'auto_advance', 'default_payment_method']), metadata: mergeMetadata(invoice.metadata, p.metadata) };
    if (p.days_until_due !== undefined) next.due_date = unixNow() + p.days_until_due * DAY;
    return this.save('invoices', next, 'invoice.updated');
  }

  deleteInvoice(id: string): Rec {
    const invoice = this.find('invoices', id);
    if (invoice.status !== 'draft') throw invalid('You can only delete draft invoices.', undefined, 'invoice_not_editable');
    for (const i of this.store.list('invoiceitems', (x) => x.invoice === id)) this.store.destroy('invoiceitems', i.id);
    this.store.destroy('invoices', id);
    this.emit('invoice.deleted', invoice);
    return { id, object: 'invoice', deleted: true };
  }

  finalize(id: string, at = unixNow()): Rec {
    const invoice = this.find('invoices', id);
    if (invoice.status !== 'draft') throw invalid('This invoice is already finalized, you can\'t re-finalize a non-draft invoice.', undefined, 'invoice_not_editable');
    const customer = this.store.get('customers', invoice.customer);
    const sequence = customer?.next_invoice_sequence ?? 1;
    if (customer) this.save('customers', { ...customer, next_invoice_sequence: sequence + 1 });
    const open = this.save('invoices', {
      ...invoice,
      status: 'open',
      number: `${customer?.invoice_prefix ?? 'MOCK'}-${String(sequence).padStart(4, '0')}`,
      effective_at: at,
      ending_balance: 0,
      hosted_invoice_url: `https://invoice.stripe.com/i/acct_seed01/test_${id}`,
      invoice_pdf: `https://pay.stripe.com/invoice/acct_seed01/test_${id}/pdf`,
      status_transitions: { ...invoice.status_transitions, finalized_at: at },
    }, 'invoice.finalized');
    return open.amount_due === 0 ? this.markPaid(open, 0, at) : open;
  }

  private markPaid(invoice: Rec, amount: number, at: number): Rec {
    return this.save('invoices', {
      ...invoice,
      status: 'paid',
      attempted: true,
      amount_paid: amount,
      amount_remaining: 0,
      status_transitions: { ...invoice.status_transitions, paid_at: at },
    }, 'invoice.paid');
  }

  pay(id: string, p: Params = {}, at = unixNow()): Rec {
    let invoice = this.find('invoices', id);
    if (invoice.status === 'draft') invoice = this.finalize(id, at);
    if (invoice.status === 'paid') {
      if (invoice.amount_due === 0) return invoice;
      throw invalid('Invoice is already paid', undefined, 'invoice_already_paid');
    }
    if (invoice.status === 'void') throw invalid('This invoice is voided and can no longer be paid.', undefined, 'invoice_not_editable');
    if (p.paid_out_of_band) return { ...this.markPaid({ ...invoice, amount_paid_off_stripe: invoice.amount_due }, invoice.amount_due, at) };
    const customer = this.store.get('customers', invoice.customer);
    const method = p.payment_method ?? invoice.default_payment_method ?? customer?.invoice_settings.default_payment_method;
    if (!method) {
      throw invalid('There is no `default_payment_method` set on this Customer or Invoice. Please attach a payment method and set it as the default, or pass `payment_method`.', undefined, 'missing');
    }
    this.save('invoices', { ...invoice, attempted: true, attempt_count: invoice.attempt_count + 1 });
    this.createPaymentIntent({ amount: invoice.amount_due, currency: invoice.currency, customer: invoice.customer, description: `Payment for Invoice ${invoice.number}`, payment_method: method, confirm: true }, undefined, at);
    return this.markPaid(this.find('invoices', id), invoice.amount_due, at);
  }

  send(id: string): Rec {
    let invoice = this.find('invoices', id);
    if (invoice.collection_method !== 'send_invoice') throw invalid('You can only manually send an invoice if its collection method is \'send_invoice\'.');
    if (invoice.status === 'draft') invoice = this.finalize(id);
    this.emit('invoice.sent', invoice);
    return invoice;
  }

  closeInvoice(id: string, status: 'void' | 'uncollectible'): Rec {
    const invoice = this.find('invoices', id);
    if (!['open', 'uncollectible'].includes(invoice.status) || invoice.status === status) {
      throw invalid(`You can only pass in open invoices. This invoice isn't open.`, undefined, 'invoice_not_editable');
    }
    const field = status === 'void' ? 'voided_at' : 'marked_uncollectible_at';
    return this.save('invoices', {
      ...invoice,
      status,
      ...(status === 'void' ? { amount_remaining: 0, amount_due: 0 } : {}),
      status_transitions: { ...invoice.status_transitions, [field]: unixNow() },
    }, status === 'void' ? 'invoice.voided' : 'invoice.marked_uncollectible');
  }

  // --- Subscriptions ---
  private subscriptionItem(subscription: string, p: Params, start: number, id = makeId('si_')): Rec {
    const price = this.find('prices', p.price ?? '', 'items[0][price]');
    if (price.type !== 'recurring') throw invalid('The price specified is set to `type=one_time` but this field only accepts prices with `type=recurring`.', 'items[0][price]');
    const end = start + (PERIOD_DAYS[price.recurring.interval] ?? 30) * price.recurring.interval_count * DAY;
    return { id, object: 'subscription_item', billing_thresholds: null, created: start, current_period_end: end, current_period_start: start, discounts: [], metadata: mergeMetadata({}, p.metadata), price, quantity: p.quantity ?? 1, subscription, tax_rates: [] };
  }

  createSubscription(p: Params, id = makeId('sub_'), created = unixNow()): Rec {
    requireParams(p, 'customer');
    const customer = this.find('customers', p.customer, 'customer');
    if (!Array.isArray(p.items) || p.items.length === 0) throw invalid('Missing required param: items.', 'items', 'parameter_missing');
    const sent = p.collection_method === 'send_invoice';
    if (sent && p.days_until_due === undefined) throw invalid('You must pass `days_until_due` when `collection_method` is `send_invoice`.', 'days_until_due');
    const trialEnd = p.trial_period_days ? created + p.trial_period_days * DAY : (p.trial_end ?? null);
    const method = p.default_payment_method ?? customer.invoice_settings.default_payment_method;
    if (!method && !sent && trialEnd === null && p.payment_behavior !== 'default_incomplete') {
      throw invalid('This customer has no attached payment source or default payment method. Please consider adding a default payment method.', undefined, 'resource_missing');
    }
    const items: Rec[] = p.items.map((i: Params) => {
      const item = this.subscriptionItem(id, i, created);
      return trialEnd === null ? item : { ...item, current_period_end: trialEnd };
    });
    const currency = items[0]!.price.currency;
    const lines = items.map((i) => ({
      ...this.line({
        id: i.id,
        amount: trialEnd === null ? i.price.unit_amount * i.quantity : 0,
        currency,
        description: `${trialEnd === null ? `${i.quantity} × ` : 'Trial period for '}${this.store.get('products', i.price.product)?.name ?? i.price.product}`,
        period: { start: i.current_period_start, end: i.current_period_end },
        pricing: { price_details: { price: i.price.id, product: i.price.product }, type: 'price_details', unit_amount_decimal: i.price.unit_amount_decimal },
        quantity: i.quantity,
      }, ''),
      parent: { invoice_item_details: null, subscription_item_details: { invoice_item: null, proration: false, proration_details: null, subscription: id, subscription_item: i.id }, type: 'subscription_item_details' },
    }));
    let invoice = this.createInvoice({ customer: customer.id, currency, subscription: id, collection_method: p.collection_method, days_until_due: p.days_until_due, default_payment_method: p.default_payment_method }, undefined, created, lines);
    let status = trialEnd === null ? 'active' : 'trialing';
    if (trialEnd !== null) invoice = this.finalize(invoice.id, created);
    else if (!sent) {
      invoice = this.finalize(invoice.id, created);
      if (!method || p.payment_behavior === 'default_incomplete') status = 'incomplete';
      else if (invoice.status !== 'paid') {
        try {
          this.pay(invoice.id, { payment_method: method }, created);
        } catch (err) {
          if (!(err instanceof StripeError) || err.status !== 402) throw err;
          status = 'incomplete';
        }
      }
    }
    return this.save('subscriptions', {
      id,
      object: 'subscription',
      application: null,
      application_fee_percent: null,
      automatic_tax: { disabled_reason: null, enabled: false, liability: null },
      billing_cycle_anchor: trialEnd ?? created,
      billing_cycle_anchor_config: null,
      billing_mode: { type: 'flexible' },
      billing_schedules: [],
      billing_thresholds: null,
      cancel_at: p.cancel_at ?? null,
      cancel_at_period_end: p.cancel_at_period_end ?? false,
      canceled_at: null,
      cancellation_details: { comment: null, feedback: null, reason: null },
      collection_method: p.collection_method ?? 'charge_automatically',
      created,
      currency,
      customer: customer.id,
      days_until_due: p.days_until_due ?? null,
      default_payment_method: p.default_payment_method ?? null,
      default_source: null,
      default_tax_rates: [],
      description: p.description ?? null,
      discounts: [],
      ended_at: null,
      invoice_settings: { account_tax_ids: null, issuer: { type: 'self' } },
      items: { ...listOf(`/v1/subscription_items?subscription=${id}`, items), total_count: items.length },
      latest_invoice: invoice.id,
      livemode: false,
      metadata: mergeMetadata({}, p.metadata),
      next_pending_invoice_item_invoice: null,
      on_behalf_of: null,
      pause_collection: null,
      payment_settings: null,
      pending_invoice_item_interval: null,
      pending_setup_intent: null,
      pending_update: null,
      schedule: null,
      start_date: created,
      status,
      test_clock: null,
      transfer_data: null,
      trial_end: trialEnd,
      trial_settings: { end_behavior: { missing_payment_method: 'create_invoice' } },
      trial_start: trialEnd === null ? null : created,
    }, 'customer.subscription.created');
  }

  updateSubscription(id: string, p: Params): Rec {
    const s = this.find('subscriptions', id);
    if (s.status === 'canceled' && Object.keys(p).some((k) => k !== 'metadata' && k !== 'expand')) {
      throw invalid('A canceled subscription can only update its cancellation_details and metadata.');
    }
    const next: Rec = { ...s, ...pick(p, ['cancel_at', 'cancel_at_period_end', 'default_payment_method', 'description', 'days_until_due', 'pause_collection']), metadata: mergeMetadata(s.metadata, p.metadata) };
    if (p.cancel_at_period_end !== undefined) {
      next.cancel_at = p.cancel_at_period_end ? s.items.data[0].current_period_end : null;
      next.canceled_at = p.cancel_at_period_end ? unixNow() : null;
      next.cancellation_details = { comment: null, feedback: null, reason: p.cancel_at_period_end ? 'cancellation_requested' : null };
    }
    if (p.trial_end === 'now') Object.assign(next, { trial_end: unixNow(), status: 'active' });
    if (Array.isArray(p.items)) {
      let data: Rec[] = [...s.items.data];
      for (const change of p.items as Params[]) {
        const at = change.id ? data.findIndex((i) => i.id === change.id) : -1;
        if (change.id && at < 0) throw invalid(`No such subscription_item: '${change.id}'`, 'items[0][id]', 'resource_missing');
        if (at < 0) data.push(this.subscriptionItem(id, change, unixNow()));
        else if (change.deleted) data = data.filter((_, i) => i !== at);
        else data[at] = { ...data[at], ...(change.price ? { price: this.find('prices', change.price, 'items[0][price]') } : {}), quantity: change.quantity ?? data[at]!.quantity };
      }
      if (data.length === 0) throw invalid('A subscription must have at least one active plan.', 'items');
      next.items = { ...s.items, data, total_count: data.length };
    }
    return this.save('subscriptions', next, 'customer.subscription.updated');
  }

  cancelSubscription(id: string, p: Params = {}): Rec {
    const s = this.find('subscriptions', id);
    if (s.status === 'canceled') {
      throw new StripeError(404, { type: 'invalid_request_error', code: 'resource_missing', message: `No such subscription: '${id}'`, param: 'id' });
    }
    const now = unixNow();
    return this.save('subscriptions', {
      ...s,
      status: 'canceled',
      canceled_at: now,
      ended_at: now,
      cancellation_details: { comment: p.cancellation_details?.comment ?? null, feedback: p.cancellation_details?.feedback ?? null, reason: 'cancellation_requested' },
    }, 'customer.subscription.deleted');
  }

  // --- Payment links and checkout ---
  private items(owner: string, list: any): Rec[] {
    if (!Array.isArray(list) || list.length === 0) throw invalid('Missing required param: line_items.', 'line_items', 'parameter_missing');
    return list.map((l: Params, i) => {
      const price = l.price
        ? this.find('prices', l.price, `line_items[${i}][price]`)
        : l.price_data
          ? this.createPrice(l.price_data)
          : null;
      if (!price) throw invalid('You must specify either `price` or `price_data`.', `line_items[${i}]`, 'parameter_missing');
      const quantity = l.quantity ?? 1;
      const total = (price.unit_amount ?? 0) * quantity;
      return { id: makeId('li_'), object: 'item', amount_discount: 0, amount_subtotal: total, amount_tax: 0, amount_total: total, currency: price.currency, description: this.store.get('products', price.product)?.name ?? '', price, quantity, owner };
    });
  }

  lineItems(owner: string): Rec[] {
    return this.store.list('line_items', (i) => i.owner === owner).map(({ owner: _owner, ...i }) => i);
  }

  createPaymentLink(p: Params, id = makeId('plink_')): Rec {
    const items = this.items(id, p.line_items);
    for (const i of items) this.store.create('line_items', i.id, i);
    return this.save('payment_links', {
      id,
      object: 'payment_link',
      active: true,
      after_completion: p.after_completion ?? { hosted_confirmation: { custom_message: null }, type: 'hosted_confirmation' },
      allow_promotion_codes: p.allow_promotion_codes ?? false,
      application: null,
      application_fee_amount: null,
      application_fee_percent: null,
      automatic_tax: { enabled: false, liability: null },
      billing_address_collection: p.billing_address_collection ?? 'auto',
      consent_collection: null,
      currency: items[0]!.currency,
      custom_fields: [],
      custom_text: { after_submit: null, shipping_address: null, submit: null, terms_of_service_acceptance: null },
      customer_creation: 'if_required',
      inactive_message: p.inactive_message ?? null,
      invoice_creation: null,
      livemode: false,
      metadata: mergeMetadata({}, p.metadata),
      on_behalf_of: null,
      payment_intent_data: null,
      payment_method_collection: 'always',
      payment_method_types: null,
      phone_number_collection: { enabled: p.phone_number_collection?.enabled ?? false },
      restrictions: null,
      shipping_address_collection: null,
      shipping_options: [],
      submit_type: p.submit_type ?? 'auto',
      subscription_data: null,
      tax_id_collection: { enabled: false, required: 'never' },
      transfer_data: null,
      url: `https://buy.stripe.com/test_${id.replace(/^plink_/, '')}`,
    }, 'payment_link.created');
  }

  updatePaymentLink(id: string, p: Params): Rec {
    const link = this.find('payment_links', id);
    return this.save('payment_links', { ...link, ...pick(p, ['active', 'after_completion', 'allow_promotion_codes', 'inactive_message', 'submit_type']), metadata: mergeMetadata(link.metadata, p.metadata) }, 'payment_link.updated');
  }

  createSession(p: Params, id = makeId('cs_test_'), created = unixNow()): Rec {
    const items = p.mode === 'setup' ? [] : this.items(id, p.line_items);
    requireParams(p, 'mode');
    if (!['payment', 'setup', 'subscription'].includes(p.mode)) throw invalid('Invalid mode: must be one of payment, setup, or subscription', 'mode');
    if (p.mode === 'payment' && items.some((i) => i.price.type === 'recurring')) {
      throw invalid('You specified `payment` mode but passed a recurring price. Either switch to `subscription` mode or use only one-time prices.');
    }
    if (p.mode === 'subscription' && !items.some((i) => i.price.type === 'recurring')) {
      throw invalid('You must provide at least one recurring price in `subscription` mode.');
    }
    if (p.customer) this.find('customers', p.customer, 'customer');
    for (const i of items) this.store.create('line_items', i.id, i);
    const total = items.reduce((n, i) => n + i.amount_total, 0);
    return this.save('sessions', {
      id,
      object: 'checkout.session',
      after_expiration: null,
      allow_promotion_codes: null,
      amount_subtotal: p.mode === 'setup' ? null : total,
      amount_total: p.mode === 'setup' ? null : total,
      automatic_tax: { enabled: false, liability: null, provider: null, status: null },
      billing_address_collection: null,
      cancel_url: p.cancel_url ?? null,
      client_reference_id: p.client_reference_id ?? null,
      client_secret: null,
      consent: null,
      created,
      currency: items[0]?.currency ?? p.currency ?? null,
      custom_fields: [],
      custom_text: { after_submit: null, shipping_address: null, submit: null, terms_of_service_acceptance: null },
      customer: p.customer ?? null,
      customer_creation: p.mode === 'payment' && !p.customer ? (p.customer_creation ?? 'if_required') : null,
      customer_details: p.customer_email ? { address: null, email: p.customer_email, name: null, phone: null, tax_exempt: 'none', tax_ids: null } : null,
      customer_email: p.customer_email ?? null,
      expires_at: p.expires_at ?? created + DAY,
      invoice: null,
      livemode: false,
      locale: p.locale ?? null,
      metadata: mergeMetadata({}, p.metadata),
      mode: p.mode,
      payment_intent: null,
      payment_link: null,
      payment_method_collection: 'if_required',
      payment_method_types: p.payment_method_types ?? ['card'],
      payment_status: p.mode === 'setup' || total === 0 ? 'no_payment_required' : 'unpaid',
      setup_intent: null,
      shipping_address_collection: null,
      shipping_cost: null,
      shipping_options: [],
      status: 'open',
      submit_type: p.submit_type ?? null,
      subscription: null,
      success_url: p.success_url ?? null,
      total_details: { amount_discount: 0, amount_shipping: 0, amount_tax: 0 },
      url: `https://checkout.stripe.com/c/pay/${id}`,
    });
  }

  updateSession(id: string, p: Params): Rec {
    const s = this.find('sessions', id);
    return this.save('sessions', { ...s, metadata: mergeMetadata(s.metadata, p.metadata) });
  }

  expireSession(id: string): Rec {
    const s = this.find('sessions', id);
    if (s.status !== 'open') throw invalid(`Only Checkout Sessions with a status in ["open"] can be expired. This Checkout Session has a status of \`${s.status}\`.`);
    return this.save('sessions', { ...s, status: 'expired', url: null }, 'checkout.session.expired');
  }

  // --- Coupons ---
  createCoupon(p: Params, id = p.id ?? makeId('').toUpperCase().slice(0, 8), created = unixNow()): Rec {
    if (p.percent_off === undefined && p.amount_off === undefined) throw invalid('Must provide percent_off or amount_off.', 'percent_off', 'parameter_missing');
    if (p.amount_off !== undefined) requireParams(p, 'currency');
    if (p.duration === 'repeating') requireParams(p, 'duration_in_months');
    if (this.store.get('coupons', id)) throw invalid('Coupon already exists.', 'id', 'resource_already_exists');
    return this.save('coupons', {
      id,
      object: 'coupon',
      amount_off: p.amount_off ?? null,
      created,
      currency: p.amount_off === undefined ? null : String(p.currency).toLowerCase(),
      duration: p.duration ?? 'once',
      duration_in_months: p.duration_in_months ?? null,
      livemode: false,
      max_redemptions: p.max_redemptions ?? null,
      metadata: mergeMetadata({}, p.metadata),
      name: p.name ?? null,
      percent_off: p.percent_off ?? null,
      redeem_by: p.redeem_by ?? null,
      times_redeemed: 0,
      valid: true,
    }, 'coupon.created');
  }

  updateCoupon(id: string, p: Params): Rec {
    const c = this.find('coupons', id);
    return this.save('coupons', { ...c, ...pick(p, ['name']), metadata: mergeMetadata(c.metadata, p.metadata) }, 'coupon.updated');
  }

  deleteCoupon(id: string): Rec {
    const coupon = this.find('coupons', id);
    this.store.destroy('coupons', id);
    this.emit('coupon.deleted', coupon);
    return { id, object: 'coupon', deleted: true };
  }

  // --- Payouts ---
  createPayout(p: Params, id = makeId('po_'), created = unixNow()): Rec {
    requireParams(p, 'amount', 'currency');
    const currency = String(p.currency).toLowerCase();
    const available = this.balance().available.find((b: Rec) => b.currency === currency)?.amount ?? 0;
    if (!(p.amount > 0)) throw invalid('Invalid positive integer', 'amount', 'parameter_invalid_integer');
    if (p.amount > available) {
      throw invalid('You have insufficient funds in your Stripe account for this transfer. Your card balance is too low.', 'amount', 'balance_insufficient');
    }
    return this.save('payouts', {
      id,
      object: 'payout',
      amount: p.amount,
      application_fee: null,
      application_fee_amount: null,
      arrival_date: created + 2 * DAY,
      automatic: false,
      balance_transaction: this.transact('payout', -p.amount, currency, id, created, 0, p.description ?? 'STRIPE PAYOUT'),
      created,
      currency,
      description: p.description ?? null,
      destination: 'ba_seed01',
      failure_balance_transaction: null,
      failure_code: null,
      failure_message: null,
      livemode: false,
      metadata: mergeMetadata({}, p.metadata),
      method: p.method ?? 'standard',
      original_payout: null,
      reconciliation_status: 'not_applicable',
      reversed_by: null,
      source_type: 'card',
      statement_descriptor: p.statement_descriptor ?? null,
      status: 'pending',
      type: 'bank_account',
    }, 'payout.created');
  }

  payout(po: Rec): Rec {
    return po.status === 'pending' && po.arrival_date <= unixNow() ? { ...po, status: 'paid' } : po;
  }

  updatePayout(id: string, p: Params): Rec {
    const po = this.find('payouts', id);
    return this.payout(this.save('payouts', { ...po, metadata: mergeMetadata(po.metadata, p.metadata) }, 'payout.updated'));
  }

  cancelPayout(id: string): Rec {
    const po = this.payout(this.find('payouts', id));
    if (po.status !== 'pending') throw invalid(`Payouts can only be canceled while they are pending. This payout has a status of ${po.status}.`);
    const reversal = this.transact('payout_cancel', po.amount, po.currency, id, unixNow(), 0, 'STRIPE PAYOUT CANCEL');
    return this.save('payouts', { ...po, status: 'canceled', failure_balance_transaction: reversal }, 'payout.canceled');
  }
}
