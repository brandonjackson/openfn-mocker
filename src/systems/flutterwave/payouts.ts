import type { FastifyInstance } from 'fastify';
import type { DataStore } from '../../store.js';
import { makeId, nowIso } from './seed.js';
import { FlutterwaveError, cursored, notFound, notValid, ok, postToWallet, requireFields, round, select, type Rec } from './shared.js';

/**
 * Payouts: transfer recipients and senders, conversion rates, and transfers.
 *
 * A transfer always answers `NEW`; an instant one has settled by the next time it
 * is read, while a deferred one waits for `PUT /transfers/{id}` and a scheduled one
 * for its time. The source wallet is debited (amount plus a flat mock fee) when the
 * transfer starts processing. Account number or msisdn `0000000000` always fails, so
 * a workflow's failure path can be run. Errors use the codes in Flutterwave's v4
 * error guide.
 */

const METHODS = ['bank', 'mobile_money', 'wallet', 'cash_pickup', 'crypto'];

/** Units of each currency per US dollar (fixed, so conversions are repeatable). */
const PER_USD: Record<string, number> = { USD: 1, NGN: 1500, GHS: 12.5, KES: 129, UGX: 3700, RWF: 1440, TZS: 2600, ZMW: 27, XAF: 600, XOF: 600, ZAR: 18, EGP: 48, ETB: 125, MWK: 1735, EUR: 0.92, GBP: 0.79, USDC: 1, USDT: 1 };

/** Flat payout fee per currency. */
const FEES: Record<string, number> = { NGN: 26.88, GHS: 10, KES: 100, USD: 5 };

/** Country whose mobile networks apply, by destination currency. */
const COUNTRY: Record<string, string> = { GHS: 'GH', KES: 'KE', UGX: 'UG' };

const FAILING_ACCOUNT = '0000000000';

function rateBetween(source: string, destination: string): number {
  const [a, b] = [PER_USD[source], PER_USD[destination]];
  if (!a || !b) throw new FlutterwaveError(422, 'RATE_UNAVAILABLE_ERROR', '501422', 'The exchange rate is currently not available.');
  return b / a;
}

export function registerPayouts(app: FastifyInstance, store: DataStore): void {
  const query = (req: any): Rec => (req.query ?? {}) as Rec;
  const bodyOf = (req: any): Rec => (req.body ?? {}) as Rec;
  const idOf = (req: any): string => String((req.params as Rec).id);

  // --- Recipients ---
  function checkNetwork(recipient: Rec, currency: string, field: string): void {
    const country = recipient.mobile_money?.country ?? COUNTRY[currency];
    const known = store.list('mobile_networks', (n) => n.country === country);
    if (recipient.mobile_money && known.length > 0 && !known.some((n) => n.network === recipient.mobile_money.network)) {
      throw notValid(field, 'Invalid mobile network');
    }
  }

  /** Accepts `type: "bank"` with `destination_currency`, and the combined `type: "bank_ngn"`. */
  function buildRecipient(body: Rec, currencyHint?: string, prefix = ''): Rec {
    const combined = /^(bank|mobile_money)_([a-z]{3})$/.exec(String(body.type ?? ''));
    const type = combined ? combined[1]! : (body.type ?? METHODS.find((m) => body[m]));
    if (!METHODS.includes(type)) throw notValid(`${prefix}type`, 'must be a supported recipient type');
    const currency = (combined ? combined[2]! : (body.destination_currency ?? currencyHint ?? '')).toUpperCase();
    if (!currency) throw notValid(`${prefix}destination_currency`, 'must not be null');
    if (!body[type]) throw notValid(`${prefix}${type}`, 'must not be null');
    if (type === 'bank') requireFields(body, 'bank.account_number', 'bank.code');
    if (type === 'mobile_money') requireFields(body, 'mobile_money.network', 'mobile_money.msisdn');
    checkNetwork(body, currency, `${prefix}mobile_money.network`);
    // A known Nigerian account is named from the bank's records when the caller gives no name.
    const holder = type === 'bank' ? store.get('bank_accounts', `${body.bank.code}:${body.bank.account_number}`)?.account_name : undefined;
    const [first, ...last] = String(holder ?? 'Account Holder').split(' ');
    const details = type === 'mobile_money' ? { country: COUNTRY[currency] ?? 'NG', ...body.mobile_money } : body[type];
    return {
      type,
      id: makeId({ bank: 'rcb', mobile_money: 'rcm', wallet: 'rcw', cash_pickup: 'rcc', crypto: 'rcx' }[type as string]!),
      name: body.name ?? { first, last: last.join(' ') },
      currency,
      ...Object.fromEntries(['national_identification', 'phone', 'date_of_birth', 'email', 'address'].filter((k) => body[k]).map((k) => [k, body[k]])),
      [type]: details,
    };
  }

  app.get('/transfers/recipients', async (req) => cursored([...store.list('recipients')].reverse(), query(req), 'recipients', 'Recipients fetched'));

  app.post('/transfers/recipients', async (req, reply) => {
    const recipient = buildRecipient(bodyOf(req));
    const same = store.list('recipients', (r) => r.type === recipient.type && r.currency === recipient.currency && JSON.stringify(r[r.type]) === JSON.stringify(recipient[recipient.type]));
    if (same.length) throw new FlutterwaveError(409, 'RECIPIENT_ALREADY_EXISTS', '270409', 'A recipient with the provided details already exists.');
    store.create('recipients', recipient.id, recipient);
    reply.code(201);
    return ok(recipient, 'Recipient created');
  });

  app.get('/transfers/recipients/:id', async (req) => {
    const found = store.get('recipients', idOf(req));
    if (!found) throw notFound('Recipient');
    return ok(found, 'Recipient fetched');
  });

  app.delete('/transfers/recipients/:id', async (req) => {
    if (!store.destroy('recipients', idOf(req))) throw notFound('Recipient');
    return { status: 'success', message: 'Recipient deleted' };
  });

  // --- Senders ---
  const SENDER_FIELDS = ['name', 'national_identification', 'phone', 'date_of_birth', 'email', 'address'];

  function buildSender(body: Rec): Rec {
    return { id: makeId('sdr'), ...Object.fromEntries(SENDER_FIELDS.filter((k) => body[k]).map((k) => [k, body[k]])) };
  }

  app.get('/transfers/senders', async (req) => cursored([...store.list('senders')].reverse(), query(req), 'senders', 'Senders fetched'));

  app.post('/transfers/senders', async (req, reply) => {
    const body = bodyOf(req);
    requireFields(body, 'type', 'name');
    if (!['generic_sender', 'bank_egp', 'bank_gbp', 'bank_eur', 'bank_ngn'].includes(body.type)) {
      throw new FlutterwaveError(400, 'UNKNOWN_SENDER_TYPE', '281400', 'The provided sender type is invalid or unsupported.');
    }
    if (body.type !== 'generic_sender') requireFields(body, 'phone', 'email', 'address');
    const sender = buildSender(body);
    store.create('senders', sender.id, sender);
    reply.code(201);
    return ok(sender, 'Sender created');
  });

  app.get('/transfers/senders/:id', async (req) => {
    const found = store.get('senders', idOf(req));
    if (!found) throw notFound('Sender');
    return ok(found, 'Sender fetched');
  });

  app.delete('/transfers/senders/:id', async (req) => {
    if (!store.destroy('senders', idOf(req))) throw notFound('Sender');
    return { status: 'success', message: 'Sender deleted' };
  });

  // --- Rates ---
  app.post('/transfers/rates', async (req, reply) => {
    const body = bodyOf(req);
    requireFields(body, 'source.currency', 'destination.currency', 'destination.amount');
    const places = body.precision ?? 6;
    const rate = rateBetween(body.source.currency, body.destination.currency);
    const record = {
      id: makeId('rex'),
      rate: rate.toFixed(places),
      source: { amount: (Number(body.destination.amount) / rate).toFixed(places), currency: body.source.currency },
      destination: { amount: String(body.destination.amount), currency: body.destination.currency },
      created_datetime: nowIso(),
    };
    store.create('rates', record.id, record);
    reply.code(201);
    return ok(record, 'Rate created');
  });

  app.get('/transfers/rates/:id', async (req) => {
    const found = store.get('rates', idOf(req));
    if (!found) throw new FlutterwaveError(404, 'RATE_NOT_FOUND', '301404', 'The specified rate could not be found.');
    return ok(found, 'Rate conversion fetched');
  });

  // --- Transfers ---
  /** Debit the wallet and record what the transfer cost. */
  function start(t: Rec): Rec {
    const rate = rateBetween(t.source_currency, t.destination_currency);
    const inSource = t.amount.applies_to === 'source_currency' ? t.amount.value : t.amount.value / rate;
    const credited = t.amount.applies_to === 'source_currency' ? t.amount.value * rate : t.amount.value;
    const fee = t.type === 'wallet' ? 0 : (FEES[t.source_currency] ?? 0);
    const debit = round(inSource + fee);
    const wallet = store.get('wallet_balances', t.source_currency);
    if (!wallet) throw new FlutterwaveError(400, 'MERCHANT_WALLET_NOT_FOUND', '212400', 'The wallet for the specified destination currency could not be found.');
    if (wallet.available_balance < debit) throw new FlutterwaveError(400, 'INSUFFICIENT_BALANCE', '0307', 'You do not have sufficient funds.');
    const started = {
      ...t,
      fee: { currency: t.source_currency, value: fee },
      debit_information: { currency: t.source_currency, actual_debit_amount: debit, rate_used: round(rate, 6), vat: 0 },
      extra_information: { amount_credited: String(round(credited)) },
    };
    postToWallet(store, { currency: t.source_currency, amount: -debit, type: 'transfer', remarks: t.narration ?? 'Transfer', transfer: started });
    return started;
  }

  /** What a transfer looks like by the time it is read. */
  function settled(t: Rec): Rec {
    if (t.status !== 'NEW') return t;
    let next = t;
    if (t.action === 'scheduled' && !t.debit_information) {
      if (Date.parse(`${t.disburse_option.date_time.replace(' ', 'T')}Z`) > Date.now()) return t;
      next = start(t);
    } else if (!t.debit_information) return t; // deferred, waiting to be initiated
    const account = next.recipient.bank?.account_number ?? next.recipient.mobile_money?.msisdn;
    if (account === FAILING_ACCOUNT) {
      const debit = next.debit_information;
      postToWallet(store, { currency: debit.currency, amount: debit.actual_debit_amount, type: 'reversal', remarks: `Reversal of ${next.reference}` });
      next = { ...next, status: 'FAILED', provider_response: { type: 'transfer_failed', code: '0309', message: 'We encountered an issue processing your transfer.' } };
    } else {
      next = { ...next, status: 'SUCCESSFUL', payment_information: { proof: next.id } };
    }
    return store.replace('transfers', t.id, next);
  }

  function createTransfer(body: Rec, recipient: Rec, sender: Rec | undefined, destination: string, extra: Rec = {}): Rec {
    const instruction = body.payment_instruction;
    const reference = body.reference ?? makeId('ref').replace('_', '-');
    if (store.list('transfers', (t) => t.reference === reference).length) {
      throw new FlutterwaveError(409, 'REFERENCE_ALREADY_EXISTS', '201409', 'A transfer with the provided reference already exists.');
    }
    if (body.action === 'scheduled') checkSchedule(body.disburse_option);
    if (!(Number(instruction.amount.value) >= 1)) throw notValid('payment_instruction.amount.value', 'must be greater than or equal to 1');
    const t: Rec = {
      id: makeId('trf'),
      type: recipient.type,
      action: body.action,
      reference,
      status: 'NEW',
      narration: body.narration ?? 'Transfer',
      source_currency: instruction.source_currency,
      destination_currency: destination,
      amount: instruction.amount,
      ...(body.disburse_option ? { disburse_option: body.disburse_option } : {}),
      ...(body.callback_url ? { callback_url: body.callback_url } : {}),
      recipient,
      ...(sender ? { sender } : {}),
      meta: body.meta ?? {},
      created_datetime: nowIso(),
      ...extra,
    };
    const stored = ['deferred', 'scheduled'].includes(t.action) ? t : start(t);
    return store.create('transfers', stored.id, stored);
  }

  function checkSchedule(option: Rec | undefined): void {
    if (!option) throw new FlutterwaveError(400, 'REQUIRES_DISBURSE_OPTION', '204400', 'Scheduled payouts require a `disburse_option` object.');
    if (!option.timezone) throw new FlutterwaveError(400, 'REQUIRES_TIMEZONE', '205400', 'The `disburse_option` object requires a `timezone` parameter.');
    if (!option.date_time) throw new FlutterwaveError(400, 'REQUIRES_DATETIME', '206400', 'The `disburse_option` object requires a `date_time` parameter.');
    if (!/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(option.date_time)) {
      throw new FlutterwaveError(400, 'INVALID_DISBURSE_DATETIME', '231400', 'The `date_time` value must use the `YYYY-MM-DD HH:MM:SS` 24-hour format.');
    }
    if (Date.parse(`${option.date_time.replace(' ', 'T')}Z`) < Date.now() + 30 * 60_000) {
      throw new FlutterwaveError(400, 'DISBURSETIME_RESTRICTION', '207400', 'For scheduled payouts, the `date_time` value must be more than 30 minutes in the future.');
    }
  }

  const AMOUNT_FIELDS = ['action', 'payment_instruction.source_currency', 'payment_instruction.amount.value', 'payment_instruction.amount.applies_to'];

  function checkAction(action: any): void {
    if (!['instant', 'deferred', 'scheduled'].includes(action)) {
      throw new FlutterwaveError(400, 'INVALID_DISBURSE_ACTION', '208400', 'The specified disburse action is invalid.');
    }
  }

  app.post('/transfers', async (req, reply) => {
    const body = bodyOf(req);
    requireFields(body, ...AMOUNT_FIELDS, 'payment_instruction.recipient_id');
    checkAction(body.action);
    const { recipient_id, sender_id } = body.payment_instruction;
    const recipient = store.get('recipients', recipient_id);
    if (!recipient) throw new FlutterwaveError(400, 'RECIPIENT_NOT_FOUND', '270400', 'The specified recipient could not be found.');
    const sender = sender_id ? store.get('senders', sender_id) : undefined;
    if (sender_id && !sender) throw new FlutterwaveError(400, 'SENDER_NOT_FOUND', '280400', 'The specified sender could not be found.');
    const t = createTransfer(body, recipient, sender, recipient.currency);
    reply.code(201);
    return ok(t, 'Transfer created');
  });

  // The recipient and sender come inline, and are not saved for reuse.
  app.post('/direct-transfers', async (req, reply) => {
    const body = bodyOf(req);
    requireFields(body, ...AMOUNT_FIELDS, 'payment_instruction.destination_currency', 'payment_instruction.recipient');
    checkAction(body.action);
    const { recipient, sender, destination_currency } = body.payment_instruction;
    const built = buildRecipient({ ...recipient, type: recipient.type ?? body.type }, destination_currency, 'payment_instruction.recipient.');
    const t = createTransfer(body, built, sender ? buildSender(sender) : undefined, destination_currency);
    reply.code(201);
    return ok(t, 'Transfer created');
  });

  app.get('/transfers', async (req) => {
    const q = query(req);
    const rows = store.list('transfers').map(settled).filter((t) =>
      (q.recipient_id === undefined || t.recipient.id === q.recipient_id) && (q.sender_id === undefined || t.sender?.id === q.sender_id)
    );
    return cursored(select(rows, q, ['action', 'type', 'status', 'source_currency', 'destination_currency']), q, 'transfers', 'Transfers fetched');
  });

  const transfer = (id: string): Rec => {
    const t = store.get('transfers', id);
    if (!t) throw new FlutterwaveError(404, 'TRANSFER_NOT_FOUND', '301404', 'The specified transfer could not be found.');
    return t;
  };

  app.get('/transfers/:id', async (req) => ok(settled(transfer(idOf(req))), 'Transfer fetched'));

  // Start, reschedule or close a deferred or scheduled transfer.
  app.put('/transfers/:id', async (req) => {
    const body = bodyOf(req);
    const t = settled(transfer(idOf(req)));
    if (!['deferred', 'scheduled'].includes(t.action)) {
      throw new FlutterwaveError(400, 'TRANSFER_NOT_DEFERRED_SCHEDULED', '303400', 'The transfer cannot be updated because it is not deferred or scheduled.');
    }
    if (t.status !== 'NEW' || t.debit_information) {
      throw new FlutterwaveError(400, 'INVALID_TRANSFER_STATUS', '302400', 'The transfer cannot be updated because it is not in `NEW` status.');
    }
    let next = t;
    if (body.close) next = { ...t, status: 'CANCELLED' };
    else if (body.initiate) next = start(t);
    else if (body.disburse_option) {
      checkSchedule(body.disburse_option);
      next = { ...t, action: 'scheduled', disburse_option: body.disburse_option };
    } else throw notValid('initiate', 'one of initiate, close or disburse_option is required');
    store.replace('transfers', t.id, next);
    return ok(
      { id: t.id, action: body.close ? 'closed' : next.action, status: next.status, ...(next.disburse_option ? { disburse_option: next.disburse_option } : {}), updated_datetime: nowIso() },
      'Transfer updated'
    );
  });

  app.post('/transfers/:id/retries', async (req, reply) => {
    const body = bodyOf(req);
    const parent = settled(transfer(idOf(req)));
    if (!['retry', 'duplicate'].includes(body.action)) throw new FlutterwaveError(400, 'INVALID_DISBURSE_ACTION', '208400', 'The specified disburse action is invalid.');
    if (['deferred', 'scheduled'].includes(parent.action)) throw new FlutterwaveError(400, 'SCHEDULED_DEFERRED_NOT_ALLOWED', '403400', 'A scheduled or deferred transfer cannot be retried or duplicated.');
    if (body.action === 'retry' && parent.status !== 'FAILED') throw new FlutterwaveError(400, 'REQUIRES_FAILED_STATUS', '404400', 'You can only retry a failed transfer.');
    if (body.action === 'duplicate' && parent.status !== 'SUCCESSFUL') throw new FlutterwaveError(400, 'REQUIRES_SUCCESSFUL_STATUS', '401400', 'You can only duplicate a successful transfer.');
    if (body.action === 'retry' && store.list('transfers', (t) => t.retry?.parent_id === parent.id).some((t) => settled(t).status !== 'FAILED')) {
      throw new FlutterwaveError(400, 'POSSIBLE_DUPLICATE_RETRIES', '405400', 'A retry already exists for this transfer and has not failed.');
    }
    const t = createTransfer(
      { action: body.action, reference: body.reference, narration: parent.narration, callback_url: body.callback_url ?? parent.callback_url, meta: body.meta ?? parent.meta, payment_instruction: { source_currency: parent.source_currency, amount: parent.amount } },
      parent.recipient,
      parent.sender,
      parent.destination_currency,
      { [body.action]: { parent_id: parent.id, parent_reference: parent.reference } }
    );
    reply.code(201);
    return ok(t, body.action === 'retry' ? 'Transfer retried' : 'Transfer duplicated');
  });

  // --- Wallet statement and account look-up ---
  app.get('/wallets/statement', async (req) => {
    const q = query(req);
    requireFields(q, 'currency');
    const rows = store.list('wallet_transactions', (t) => t.amount.currency === String(q.currency).toUpperCase());
    return cursored(select(rows, q, [], 'transaction_date'), q, 'transactions', 'Wallet statement fetched');
  });

  app.post('/wallets/account-resolve', async (req) => {
    const body = bodyOf(req);
    requireFields(body, 'provider', 'identifier');
    const found = store.get('wallet_accounts', String(body.identifier));
    if (!found) throw notValid('identifier', 'wallet account could not be resolved');
    return ok(found, 'Wallet account resolved');
  });
}
