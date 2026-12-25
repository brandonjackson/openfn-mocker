import type { SandboxExample, SystemGuide } from '../types.js';

/**
 * Sandbox guide for the stripe system. Paths match the core `/v1` REST
 * resources; listings use Stripe's `{ object: 'list', ... }` envelope and single
 * objects carry an `id` + `object` field. Bodies are form-encoded, as Stripe
 * requires (the mock also takes JSON). Examples run top to bottom, so a later one
 * may act on what an earlier one left.
 */

const get = (id: string, path: string, label: string): SandboxExample => ({ id, method: 'GET', path, label });

const del = (id: string, path: string, label: string): SandboxExample => ({ id, method: 'DELETE', path, label });

/** A form-encoded POST; brackets are left readable, as in Stripe's own docs. */
function post(id: string, path: string, label: string, form?: Record<string, string | number | boolean>): SandboxExample {
  if (!form) return { id, method: 'POST', path, label };
  const body = Object.entries(form).map(([k, v]) => `${k}=${encodeURIComponent(String(v))}`).join('&');
  return { id, method: 'POST', path, label, body, contentType: 'application/x-www-form-urlencoded' };
}

export const guide: SystemGuide = {
  title: 'Stripe',
  docs: 'https://docs.openfn.org/adaptors/packages/stripe-docs',
  blurb:
    'Online payments and billing. The adaptor authenticates with a Bearer secret key and reads the core /v1 REST API with generic list/get verbs; writes are form-encoded. Listings return the { object: "list", data: [...] } envelope, newest first. Confirming a payment creates a charge, a balance transaction and events; card 4000000000000002 is declined.',
  auth: 'API key (Bearer secret key)',
  examples: [
    // Customers
    get('listCustomers', '/v1/customers', 'List customers'),
    get('findCustomerByEmail', '/v1/customers?email=jane@example.com&limit=1', 'Find a customer by email'),
    get('searchCustomers', "/v1/customers/search?query=metadata['beneficiary_id']:'BEN-001'", 'Search customers by your own id in metadata'),
    post('createCustomer', '/v1/customers', 'Create a customer', { name: 'Amina Diallo', email: 'amina@example.com', 'metadata[beneficiary_id]': 'BEN-002' }),
    get('getCustomer', '/v1/customers/cus_seed01', 'Retrieve a customer'),
    post('updateCustomer', '/v1/customers/cus_seed01', 'Update a customer', { phone: '+15555550100', 'metadata[household_id]': 'HH-22' }),
    get('missingCustomer', '/v1/customers/cus_missing', 'Unknown id: 404 with the Stripe error envelope'),

    // Payment methods
    post('createPaymentMethod', '/v1/payment_methods', 'Create a card payment method', { type: 'card', 'card[number]': '4242424242424242', 'card[exp_month]': 8, 'card[exp_year]': 2034, 'card[cvc]': '314' }),
    post('attachPaymentMethod', '/v1/payment_methods/pm_card_visa/attach', 'Save a test card to a customer', { customer: 'cus_seed02' }),
    get('listPaymentMethods', '/v1/payment_methods?customer=cus_seed01&type=card', "List a customer's cards"),
    get('listCustomerPaymentMethods', '/v1/customers/cus_seed01/payment_methods', "List a customer's payment methods from the customer"),
    get('getPaymentMethod', '/v1/payment_methods/pm_seed01', 'Retrieve a payment method'),
    post('updatePaymentMethod', '/v1/payment_methods/pm_seed01', "Update a card's expiry", { 'card[exp_month]': 1, 'card[exp_year]': 2035 }),
    post('detachPaymentMethod', '/v1/payment_methods/pm_seed02/detach', 'Remove a card from a customer'),
    del('deleteCustomer', '/v1/customers/cus_seed03', 'Delete a duplicate customer'),

    // Products and prices
    get('listProducts', '/v1/products?active=true', 'List active products'),
    post('createProduct', '/v1/products', 'Create a product with its price', { name: 'School meals', description: 'Lunch for a term.', 'default_price_data[currency]': 'usd', 'default_price_data[unit_amount]': 6000 }),
    get('searchProducts', "/v1/products/search?query=name~'sponsor'", 'Search products by part of the name'),
    get('getProduct', '/v1/products/prod_seed01?expand[]=default_price', 'Retrieve a product with its default price'),
    post('updateProduct', '/v1/products/prod_seed02', 'Update a product', { description: 'One outpatient visit, medicines excluded.' }),
    del('deleteProduct', '/v1/products/prod_seed03', 'Delete a product that has no prices'),
    get('listPrices', '/v1/prices?product=prod_seed01', "List a product's prices"),
    post('createPrice', '/v1/prices', 'Create a yearly price', { product: 'prod_seed01', unit_amount: 25000, currency: 'usd', 'recurring[interval]': 'year', nickname: 'Yearly sponsorship' }),
    get('searchPrices', "/v1/prices/search?query=type:'recurring' AND active:'true'", 'Search active recurring prices'),
    get('getPrice', '/v1/prices/price_seed01', 'Retrieve a price'),
    post('updatePrice', '/v1/prices/price_seed02', 'Rename a price', { nickname: 'Outpatient fee' }),

    // Payments
    post('createPaymentIntent', '/v1/payment_intents', 'Create and confirm a payment', { amount: 4500, currency: 'usd', customer: 'cus_seed01', payment_method: 'pm_seed01', confirm: true, description: 'Community health programme fee' }),
    get('listPaymentIntents', '/v1/payment_intents?customer=cus_seed01', "List a customer's payments"),
    get('searchPaymentIntents', "/v1/payment_intents/search?query=status:'succeeded' AND amount>10000", 'Search payments over $100 that succeeded'),
    get('getPaymentIntent', '/v1/payment_intents/pi_seed01?expand[]=latest_charge', 'Retrieve a payment with its charge'),
    post('updatePaymentIntent', '/v1/payment_intents/pi_seed02', 'Add metadata to a payment', { 'metadata[visit_id]': 'V-881' }),
    post('confirmPaymentIntent', '/v1/payment_intents/pi_seed02/confirm', 'Confirm a payment', { receipt_email: 'jane@example.com' }),
    post('capturePaymentIntent', '/v1/payment_intents/pi_seed03/capture', 'Capture part of an authorized payment', { amount_to_capture: 6000 }),
    post('cancelPaymentIntent', '/v1/payment_intents/pi_seed04/cancel', 'Cancel an abandoned payment', { cancellation_reason: 'abandoned' }),
    post('declinedPayment', '/v1/payment_intents', 'A declined card: 402 with a card_error', { amount: 4500, currency: 'usd', payment_method: 'pm_card_chargeDeclined', confirm: true }),

    // Charges and refunds
    get('listCharges', '/v1/charges', 'List charges'),
    post('createCharge', '/v1/charges', 'Create a charge (returns the full charge object, status succeeded)', { amount: 5000, currency: 'usd', customer: 'cus_seed01' }),
    get('searchCharges', "/v1/charges/search?query=customer:'cus_seed01' AND refunded:'false'", "Search a customer's charges that are not refunded"),
    get('getCharge', '/v1/charges/ch_seed01', 'Retrieve a charge'),
    post('updateCharge', '/v1/charges/ch_seed01', 'Tag a charge once it is reconciled', { 'metadata[ledger_id]': 'GL-1042' }),
    post('captureCharge', '/v1/charges/ch_seed02/capture', 'Capture an authorized charge'),
    post('createRefund', '/v1/refunds', 'Refund part of a payment', { payment_intent: 'pi_seed01', amount: 1000, reason: 'requested_by_customer' }),
    get('listRefunds', '/v1/refunds?charge=ch_seed01', "List a charge's refunds"),
    get('getRefund', '/v1/refunds/re_seed01', 'Retrieve a refund'),
    post('updateRefund', '/v1/refunds/re_seed01', 'Tag a refund', { 'metadata[case_id]': 'CASE-7' }),

    // Invoices
    post('createInvoiceItem', '/v1/invoiceitems', "Add an item to a customer's next invoice", { customer: 'cus_seed02', amount: 3200, currency: 'usd', description: 'Syringes' }),
    get('listInvoiceItems', '/v1/invoiceitems?customer=cus_seed01', "List a customer's invoice items"),
    get('getInvoiceItem', '/v1/invoiceitems/ii_seed02', 'Retrieve an invoice item'),
    post('updateInvoiceItem', '/v1/invoiceitems/ii_seed02', 'Change the quantity of a draft item', { quantity: 2 }),
    del('deleteInvoiceItem', '/v1/invoiceitems/ii_seed03', 'Delete a pending invoice item'),
    post('createInvoice', '/v1/invoices', 'Draft an invoice from the pending items', { customer: 'cus_seed02', collection_method: 'send_invoice', days_until_due: 30, pending_invoice_items_behavior: 'include' }),
    get('listInvoices', '/v1/invoices?status=open', 'List open invoices'),
    get('searchInvoices', "/v1/invoices/search?query=total>10000", 'Search invoices over $100'),
    get('getInvoice', '/v1/invoices/in_seed01', 'Retrieve an invoice'),
    get('listInvoiceLines', '/v1/invoices/in_seed01/lines', "List an invoice's lines"),
    post('updateInvoice', '/v1/invoices/in_seed02', 'Update a draft invoice', { description: 'Follow-up visits, October' }),
    del('deleteInvoice', '/v1/invoices/in_seed03', 'Delete a draft invoice'),
    post('finalizeInvoice', '/v1/invoices/in_seed02/finalize', 'Finalize a draft invoice'),
    post('payInvoice', '/v1/invoices/in_seed02/pay', "Pay an invoice with the customer's default card"),
    post('sendInvoice', '/v1/invoices/in_seed01/send', 'Email an invoice for manual payment'),
    post('markUncollectible', '/v1/invoices/in_seed01/mark_uncollectible', 'Write an invoice off'),
    post('voidInvoice', '/v1/invoices/in_seed01/void', 'Void an invoice'),

    // Subscriptions
    post('createSubscription', '/v1/subscriptions', 'Subscribe a customer with a two-week trial', { customer: 'cus_seed02', 'items[0][price]': 'price_seed01', trial_period_days: 14 }),
    get('listSubscriptions', '/v1/subscriptions?customer=cus_seed01&status=active', "List a customer's active subscriptions"),
    get('searchSubscriptions', "/v1/subscriptions/search?query=metadata['child_id']:'CH-104'", 'Search subscriptions by metadata'),
    get('getSubscription', '/v1/subscriptions/sub_seed01', 'Retrieve a subscription'),
    get('listSubscriptionItems', '/v1/subscription_items?subscription=sub_seed01', "List a subscription's items"),
    post('updateSubscription', '/v1/subscriptions/sub_seed01', 'Cancel at the end of the period', { cancel_at_period_end: true }),
    del('cancelSubscription', '/v1/subscriptions/sub_seed01', 'Cancel a subscription now'),

    // Payment links and Checkout
    post('createPaymentLink', '/v1/payment_links', 'Create a shareable payment link', { 'line_items[0][price]': 'price_seed02', 'line_items[0][quantity]': 1 }),
    get('listPaymentLinks', '/v1/payment_links?active=true', 'List active payment links'),
    get('getPaymentLink', '/v1/payment_links/plink_seed01', 'Retrieve a payment link'),
    get('paymentLinkItems', '/v1/payment_links/plink_seed01/line_items', 'List what a payment link sells'),
    post('deactivatePaymentLink', '/v1/payment_links/plink_seed01', 'Deactivate a payment link', { active: false }),
    post('createCheckoutSession', '/v1/checkout/sessions', 'Create a Checkout page for a donation', { mode: 'payment', 'line_items[0][price]': 'price_seed02', 'line_items[0][quantity]': 1, success_url: 'https://example.org/thank-you', client_reference_id: 'donor-18' }),
    get('listCheckoutSessions', '/v1/checkout/sessions?status=open', 'List open Checkout sessions'),
    get('getCheckoutSession', '/v1/checkout/sessions/cs_test_seed01?expand[]=line_items', 'Retrieve a Checkout session with its items'),
    get('checkoutSessionItems', '/v1/checkout/sessions/cs_test_seed01/line_items', "List a Checkout session's items"),
    post('updateCheckoutSession', '/v1/checkout/sessions/cs_test_seed01', 'Add metadata to a Checkout session', { 'metadata[campaign]': 'school-meals-2026' }),
    post('expireCheckoutSession', '/v1/checkout/sessions/cs_test_seed01/expire', 'Expire a Checkout session'),

    // Coupons
    post('createCoupon', '/v1/coupons', 'Create a coupon', { id: 'NGO10', percent_off: 10, duration: 'forever', name: 'NGO discount' }),
    get('listCoupons', '/v1/coupons', 'List coupons'),
    get('getCoupon', '/v1/coupons/PARTNER25', 'Retrieve a coupon'),
    post('updateCoupon', '/v1/coupons/PARTNER25', 'Rename a coupon', { name: 'Partner clinics' }),
    del('deleteCoupon', '/v1/coupons/PARTNER25', 'Delete a coupon'),

    // Balance and payouts
    get('getBalance', '/v1/balance', 'Retrieve the account balance'),
    get('listBalanceTransactions', '/v1/balance_transactions?type=charge&limit=5', 'List recent charge transactions with their fees'),
    get('getBalanceTransaction', '/v1/balance_transactions/txn_seed01', 'Retrieve a balance transaction'),
    get('balanceTransactionOfRefund', '/v1/refunds/re_seed01?expand[]=balance_transaction', 'Retrieve a refund with its balance transaction'),
    post('createPayout', '/v1/payouts', 'Pay out to the bank account', { amount: 5000, currency: 'usd', description: 'Project account top-up' }),
    get('listPayouts', '/v1/payouts', 'List payouts'),
    get('getPayout', '/v1/payouts/po_seed01', 'Retrieve a payout'),
    post('updatePayout', '/v1/payouts/po_seed01', 'Tag a payout', { 'metadata[batch]': '2026-W47' }),
    post('cancelPayout', '/v1/payouts/po_seed02/cancel', 'Cancel a pending payout'),

    // Events and account
    get('listEvents', '/v1/events?type=invoice.*', 'List recent invoice events'),
    get('getEvent', '/v1/events/evt_seed01', 'Retrieve an event'),
    get('getAccount', '/v1/account', 'Retrieve your own account'),
    get('listAccounts', '/v1/accounts', 'List connected accounts'),
    get('getAccountById', '/v1/accounts/acct_seed01', 'Retrieve an account by id'),
  ],
};
