import type { SystemGuide } from '../types.js';

/**
 * Sandbox guide for the flutterwave system. Paths match the v4 resources the
 * adaptor POSTs to; responses use Flutterwave's `{ status, message, data }`
 * envelope, which the adaptor unwraps to `data`.
 */
export const guide: SystemGuide = {
  title: 'Flutterwave',
  docs: 'https://docs.openfn.org/adaptors/packages/flutterwave-docs',
  blurb:
    'Pan-African payments and payouts. The adaptor authenticates with a Bearer secret key directly (no token exchange) and POSTs to /customers, /charges and /payment-methods. Responses use the { status, message, data } envelope and the adaptor keeps only data. A transfer answers NEW and has settled by the next read; paying account 0000000000 always fails.',
  auth: 'API key (Bearer secret key)',
  examples: [
    { id: 'listCustomers', method: 'GET', path: '/customers', label: 'List customers' },
    {
      id: 'createCustomer',
      method: 'POST',
      path: '/customers',
      label: 'Create a customer',
      body: JSON.stringify(
        { name: { first: 'Ada', last: 'Lovelace' }, email: 'ada@example.com', phone: { country_code: '234', number: '8012345678' } },
        null,
        2
      ),
    },
    {
      id: 'initiatePayment',
      method: 'POST',
      path: '/charges',
      label: 'Initiate a payment (charge)',
      body: JSON.stringify(
        { amount: 1000, currency: 'NGN', customer_id: 'cus_00000000000001', payment_method_id: 'pmt_00000000000001', reference: 'order-1001' },
        null,
        2
      ),
    },
    {
      id: 'createPaymentMethod',
      method: 'POST',
      path: '/payment-methods',
      label: 'Create a payment method',
      body: JSON.stringify(
        { type: 'card', customer_id: 'cus_00000000000001', card: { nonce: 'nonce-abc', encrypted_card_number: '****', expiry_month: 9, expiry_year: 32 } },
        null,
        2
      ),
    },
    { id: 'getCustomer', method: 'GET', path: '/customers/cus_00000000000001', label: 'Retrieve a customer' },
    { id: 'listCharges', method: 'GET', path: '/charges?customer_id=cus_00000000000001', label: "List a customer's charges" },
    { id: 'getCharge', method: 'GET', path: '/charges/chg_00000000000001', label: 'Retrieve a charge' },
    { id: 'listPaymentMethods', method: 'GET', path: '/payment-methods', label: 'List payment methods' },
    { id: 'getPaymentMethod', method: 'GET', path: '/payment-methods/pmt_00000000000001', label: 'Retrieve a payment method' },
    {
      id: 'createRefund',
      method: 'POST',
      path: '/refunds',
      label: 'Refund part of a charge',
      body: JSON.stringify({ charge_id: 'chg_00000000000001', amount: 5000, reason: 'requested_by_customer' }, null, 2),
    },
    { id: 'getRefund', method: 'GET', path: '/refunds/rfd_00000000000001', label: 'Retrieve a refund' },
    { id: 'listBanks', method: 'GET', path: '/banks?country=NG', label: 'List banks in Nigeria' },
    {
      id: 'resolveAccount',
      method: 'POST',
      path: '/banks/account-resolve',
      label: 'Look up a bank account holder',
      body: JSON.stringify({ currency: 'NGN', account: { code: '044', number: '0690000031' } }, null, 2),
    },
    { id: 'listMobileNetworks', method: 'GET', path: '/mobile-networks?country=GH', label: 'List mobile money networks in Ghana' },
    { id: 'walletBalances', method: 'GET', path: '/wallets/balances', label: 'Fetch wallet balances' },
    { id: 'walletBalance', method: 'GET', path: '/wallets/balances/NGN', label: 'Fetch the NGN wallet balance' },
    { id: 'getFees', method: 'GET', path: '/fees?amount=10000&currency=NGN&payment_method=card', label: 'Quote the fee for a card payment' },

    // Customers and charges
    {
      id: 'searchCustomers',
      method: 'POST',
      path: '/customers/search',
      label: 'Find a customer by email',
      body: JSON.stringify({ email: 'grace@example.com' }, null, 2),
    },
    {
      id: 'updateCustomer',
      method: 'PUT',
      path: '/customers/cus_00000000000002',
      label: "Update a customer's phone",
      body: JSON.stringify({ phone: { country_code: '234', number: '8099999999' } }, null, 2),
    },
    {
      id: 'authorizeCharge',
      method: 'PUT',
      path: '/charges/chg_00000000000002',
      label: 'Authorize a pending charge with an OTP',
      body: JSON.stringify({ authorization: { type: 'otp', otp: { code: '123456' } } }, null, 2),
    },
    {
      id: 'directCharge',
      method: 'POST',
      path: '/orchestration/direct-charges',
      label: 'Charge mobile money in one call (customer and method inline)',
      body: JSON.stringify({ amount: 50, currency: 'GHS', reference: 'momo-1001', customer: { email: 'kofi@example.com', name: { first: 'Kofi', last: 'Mensah' } }, payment_method: { type: 'mobile_money', mobile_money: { country_code: '233', network: 'MTN', phone_number: '241234567' } } }, null, 2),
    },
    { id: 'listRefunds', method: 'GET', path: '/refunds', label: 'List refunds' },

    // Orders: hold funds, then capture or void
    {
      id: 'createOrder',
      method: 'POST',
      path: '/orders',
      label: 'Hold funds on a saved card',
      body: JSON.stringify({ amount: 6000, currency: 'NGN', reference: 'preauth-1002', customer_id: 'cus_00000000000001', payment_method_id: 'pmt_00000000000001' }, null, 2),
    },
    {
      id: 'directOrder',
      method: 'POST',
      path: '/orchestration/direct-orders',
      label: 'Hold funds in one call',
      body: JSON.stringify({ amount: 7500, currency: 'NGN', reference: 'preauth-1003', customer: { email: 'ada@example.com' }, payment_method: { type: 'card', card: { nonce: 'abcdef123456', encrypted_card_number: '****', encrypted_expiry_month: '****', encrypted_expiry_year: '****' } } }, null, 2),
    },
    { id: 'listOrders', method: 'GET', path: '/orders?status=authorized', label: 'List orders waiting to be captured' },
    {
      id: 'captureOrder',
      method: 'PUT',
      path: '/orders/ord_00000000000001',
      label: 'Capture a held order',
      body: JSON.stringify({ action: 'capture' }, null, 2),
    },
    { id: 'getOrder', method: 'GET', path: '/orders/ord_00000000000001', label: 'Retrieve an order' },

    // Payouts
    {
      id: 'createRecipient',
      method: 'POST',
      path: '/transfers/recipients',
      label: 'Save a mobile money recipient',
      body: JSON.stringify({ type: 'mobile_money', destination_currency: 'KES', name: { first: 'Wanjiru', last: 'Kamau' }, mobile_money: { network: 'MPS', msisdn: '254712345678', country: 'KE' } }, null, 2),
    },
    { id: 'listRecipients', method: 'GET', path: '/transfers/recipients', label: 'List saved recipients' },
    { id: 'getRecipient', method: 'GET', path: '/transfers/recipients/rcb_00000000000001', label: 'Retrieve a recipient' },
    {
      id: 'createSender',
      method: 'POST',
      path: '/transfers/senders',
      label: 'Save a sender',
      body: JSON.stringify({ type: 'generic_sender', name: { first: 'Amina', last: 'Diallo' } }, null, 2),
    },
    { id: 'listSenders', method: 'GET', path: '/transfers/senders', label: 'List saved senders' },
    { id: 'getSender', method: 'GET', path: '/transfers/senders/sdr_00000000000001', label: 'Retrieve a sender' },
    {
      id: 'createTransfer',
      method: 'POST',
      path: '/transfers',
      label: 'Pay a saved recipient',
      body: JSON.stringify({ action: 'instant', reference: 'stipend-2001', narration: 'December stipend', payment_instruction: { source_currency: 'NGN', amount: { applies_to: 'destination_currency', value: 15000 }, recipient_id: 'rcb_00000000000001' } }, null, 2),
    },
    {
      id: 'directTransfer',
      method: 'POST',
      path: '/direct-transfers',
      label: 'Pay a mobile money wallet in one call',
      body: JSON.stringify({ action: 'instant', type: 'mobile_money', reference: 'stipend-2002', narration: 'December stipend', payment_instruction: { source_currency: 'NGN', destination_currency: 'GHS', amount: { applies_to: 'destination_currency', value: 200 }, recipient: { type: 'mobile_money', name: { first: 'Kofi', last: 'Mensah' }, mobile_money: { network: 'MTN', msisdn: '233241234567' } } } }, null, 2),
    },
    {
      id: 'invalidNetwork',
      method: 'POST',
      path: '/direct-transfers',
      label: 'AIRTEL is not a network in Ghana: 400 naming the field',
      body: JSON.stringify({ action: 'instant', payment_instruction: { source_currency: 'NGN', destination_currency: 'GHS', amount: { applies_to: 'destination_currency', value: 200 }, recipient: { type: 'mobile_money', name: { first: 'Kofi', last: 'Mensah' }, mobile_money: { network: 'AIRTEL', msisdn: '233271234567' } } } }, null, 2),
    },
    { id: 'listTransfers', method: 'GET', path: '/transfers?status=successful', label: 'List payouts that succeeded' },
    { id: 'getTransfer', method: 'GET', path: '/transfers/trf_00000000000001', label: 'Check the status of a payout' },
    { id: 'getFailedTransfer', method: 'GET', path: '/transfers/trf_00000000000002', label: 'See why a payout failed' },
    {
      id: 'retryTransfer',
      method: 'POST',
      path: '/transfers/trf_00000000000002/retries',
      label: 'Retry a failed payout',
      body: JSON.stringify({ action: 'retry', reference: 'payout-1002-retry' }, null, 2),
    },
    {
      id: 'initiateTransfer',
      method: 'PUT',
      path: '/transfers/trf_00000000000003',
      label: 'Release a deferred payout',
      body: JSON.stringify({ initiate: true }, null, 2),
    },
    {
      id: 'createRate',
      method: 'POST',
      path: '/transfers/rates',
      label: 'Quote a conversion: dollars needed to pay 30,000 naira',
      body: JSON.stringify({ source: { currency: 'USD' }, destination: { currency: 'NGN', amount: 30000 }, precision: 6 }, null, 2),
    },
    { id: 'getRate', method: 'GET', path: '/transfers/rates/rex_00000000000001', label: 'Retrieve a quoted rate' },
    { id: 'walletStatement', method: 'GET', path: '/wallets/statement?currency=NGN', label: 'List what moved the NGN balance' },
    {
      id: 'resolveWallet',
      method: 'POST',
      path: '/wallets/account-resolve',
      label: 'Look up a Flutterwave wallet',
      body: JSON.stringify({ provider: 'flutterwave', identifier: '00118468' }, null, 2),
    },
    { id: 'listBranches', method: 'GET', path: '/banks/bnk_GH280100/branches', label: 'List the branches of a Ghanaian bank' },

    // Virtual accounts
    {
      id: 'createVirtualAccount',
      method: 'POST',
      path: '/virtual-accounts',
      label: 'Issue a one-hour account for a bank transfer',
      body: JSON.stringify({ reference: 'invoice-3001', customer_id: 'cus_00000000000001', currency: 'NGN', account_type: 'dynamic', amount: 12000, expiry: 3600 }, null, 2),
    },
    { id: 'listVirtualAccounts', method: 'GET', path: '/virtual-accounts', label: 'List virtual accounts' },
    { id: 'getVirtualAccount', method: 'GET', path: '/virtual-accounts/van_00000000000001', label: 'Retrieve a virtual account' },
    {
      id: 'closeVirtualAccount',
      method: 'PUT',
      path: '/virtual-accounts/van_00000000000001',
      label: 'Deactivate a virtual account',
      body: JSON.stringify({ action_type: 'update_status', status: 'inactive' }, null, 2),
    },

    // Chargebacks, settlements and webhooks
    {
      id: 'createChargeback',
      method: 'POST',
      path: '/chargebacks',
      label: 'Record a chargeback',
      body: JSON.stringify({ charge_id: 'chg_00000000000001', amount: 1000, type: 'local', expiry: 48, comment: 'Charged twice' }, null, 2),
    },
    { id: 'listChargebacks', method: 'GET', path: '/chargebacks?status=pending', label: 'List chargebacks to answer' },
    { id: 'getChargeback', method: 'GET', path: '/chargebacks/cbk_00000000000001', label: 'Retrieve a chargeback' },
    {
      id: 'answerChargeback',
      method: 'PUT',
      path: '/chargebacks/cbk_00000000000001',
      label: 'Accept a chargeback',
      body: JSON.stringify({ status: 'accepted', comment: 'Refund agreed with the customer.' }, null, 2),
    },
    { id: 'listSettlements', method: 'GET', path: '/settlements?from=2026-11-30T00:00:00Z&to=2026-12-02T00:00:00Z', label: 'List settlements by transaction date' },
    { id: 'getSettlement', method: 'GET', path: '/settlements/stm_00000000000001', label: 'Retrieve a settlement with its charges' },
    {
      id: 'resendWebhook',
      method: 'POST',
      path: '/resend-webhook',
      label: 'Ask for a webhook again',
      body: JSON.stringify({ id: 'chg_00000000000001', type: 'charge.completed' }, null, 2),
    },
    { id: 'deleteRecipient', method: 'DELETE', path: '/transfers/recipients/rcb_00000000000002', label: 'Delete a recipient' },
    { id: 'deleteSender', method: 'DELETE', path: '/transfers/senders/sdr_00000000000001', label: 'Delete a sender' },
  ],
};
