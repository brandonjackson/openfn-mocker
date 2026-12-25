import type { FastifyInstance } from 'fastify';
import type { DataStore } from '../../store.js';
import { makeId, nowIso } from './seed.js';
import { FlutterwaveError, notFound, notValid, ok, paged, requireFields, select, type Rec } from './shared.js';

/**
 * Collections beyond a plain charge: authorizing a charge, one-call
 * ("orchestrated") charges and orders, orders that hold funds until captured,
 * virtual accounts, chargebacks and settlements.
 *
 * Any well-formed OTP is accepted; a PIN is answered with a request for an OTP.
 */
export function registerCollections(app: FastifyInstance, store: DataStore): void {
  const query = (req: any): Rec => (req.query ?? {}) as Rec;
  const bodyOf = (req: any): Rec => (req.body ?? {}) as Rec;
  const find = (collection: string, id: unknown, what: string): Rec => {
    const found = store.get(collection, String(id));
    if (!found) throw notFound(what);
    return found;
  };
  const idOf = (req: any): string => String((req.params as Rec).id);

  // --- Customers ---
  app.put('/customers/:id', async (req) => {
    const current = find('customers', idOf(req), 'Customer');
    const body = bodyOf(req);
    const changes = Object.fromEntries(['name', 'phone', 'address', 'meta'].filter((k) => body[k] !== undefined).map((k) => [k, body[k]]));
    return ok(store.update('customers', current.id, changes), 'Customer updated');
  });

  app.post('/customers/search', async (req) => {
    const body = bodyOf(req);
    requireFields(body, 'email');
    const email = String(body.email).toLowerCase();
    return paged(store.list('customers', (c) => String(c.email).toLowerCase() === email), query(req), 'Customers fetched');
  });

  // --- Charge authorization ---
  app.put('/charges/:id', async (req) => {
    const charge = find('charges', idOf(req), 'Charge');
    const body = bodyOf(req);
    const next: Rec = { ...charge, meta: { ...(charge.meta ?? {}), ...(body.meta ?? {}) } };
    if (body.authorization) {
      if (charge.status !== 'pending') throw notValid('authorization', 'the charge is not awaiting authorization');
      const { type } = body.authorization;
      requireFields(body, `authorization.${type}`);
      if (type === 'otp' && !/^\d{4,8}$/.test(String(body.authorization.otp.code))) throw notValid('authorization.otp.code', 'must match "^\\d{4,8}$"');
      if (type === 'pin') next.next_action = { type: 'requires_otp', requires_otp: {} };
      else {
        delete next.next_action;
        Object.assign(next, { status: 'succeeded', processor_response: { type: 'approved', code: '00' } });
      }
    }
    return ok(store.replace('charges', charge.id, next), 'Charge updated');
  });

  // --- One-call charges and orders: the customer and payment method come inline ---
  function customerAndMethod(body: Rec): { customer: Rec; method: Rec } {
    requireFields(body, 'amount', 'currency', 'reference', 'customer.email', 'payment_method.type');
    const email = String(body.customer.email).toLowerCase();
    const known = store.list('customers', (c) => String(c.email).toLowerCase() === email)[0];
    const customer: Rec = known ?? { ...body.customer, id: makeId('cus'), type: 'customer', meta: body.customer.meta ?? {}, created_datetime: nowIso() };
    if (!known) store.create('customers', customer.id, customer);
    const method: Rec = { ...body.payment_method, id: makeId('pmt'), customer_id: customer.id, created_datetime: nowIso() };
    store.create('payment_methods', method.id, method);
    return { customer, method };
  }

  const redirect = (id: string): Rec => ({ type: 'redirect_url', redirect_url: { url: `/checkout/${id}` } });

  const billing = (c: Rec): Rec => Object.fromEntries(['email', 'name', 'phone'].filter((k) => c[k]).map((k) => [k, c[k]]));

  function uniqueReference(collection: string, reference: string): void {
    if (store.list(collection, (r) => r.reference === reference).length) {
      throw new FlutterwaveError(409, 'CHARGE_ALREADY_EXISTS', '1100409', 'Charge with reference already exists');
    }
  }

  app.post('/orchestration/direct-charges', async (req, reply) => {
    const body = bodyOf(req);
    uniqueReference('charges', body.reference);
    const { customer, method } = customerAndMethod(body);
    const id = makeId('chg');
    const charge = {
      id, type: 'charge', status: 'pending', amount: body.amount, currency: body.currency, reference: body.reference,
      customer_id: customer.id, payment_method_id: method.id, payment_method_details: method, billing_details: billing(customer),
      ...(body.redirect_url ? { redirect_url: body.redirect_url } : {}),
      next_action: redirect(id), meta: body.meta ?? {}, created_datetime: nowIso(),
    };
    store.create('charges', id, charge);
    reply.code(201);
    return ok(charge, 'Charge created');
  });

  // --- Orders: funds are held until the order is captured or voided ---
  function createOrder(body: Rec, customer: Rec, method: Rec): Rec {
    const id = makeId('ord');
    return store.create('orders', id, {
      id, amount: body.amount, currency: body.currency, reference: body.reference, customer_id: customer.id, payment_method_id: method.id,
      billing_details: billing(customer), payment_method_details: method, status: 'authorized',
      processor_response: { type: 'approved', code: '00' }, meta: body.meta ?? {},
      ...(body.redirect_url ? { redirect_url: body.redirect_url } : {}),
      created_datetime: nowIso(),
    });
  }

  app.post('/orchestration/direct-orders', async (req, reply) => {
    const body = bodyOf(req);
    uniqueReference('orders', body.reference);
    const { customer, method } = customerAndMethod(body);
    const order = createOrder(body, customer, method);
    reply.code(201);
    return ok(order, 'Order created');
  });

  app.get('/orders', async (req) => paged(select(store.list('orders'), query(req), ['status', 'customer_id', 'payment_method_id']), query(req), 'Orders fetched'));

  app.post('/orders', async (req, reply) => {
    const body = bodyOf(req);
    requireFields(body, 'amount', 'currency', 'reference', 'customer_id', 'payment_method_id');
    uniqueReference('orders', body.reference);
    const order = createOrder(body, find('customers', body.customer_id, 'Customer'), find('payment_methods', body.payment_method_id, 'Payment method'));
    reply.code(201);
    return ok(order, 'Order created');
  });

  app.get('/orders/:id', async (req) => ok(find('orders', idOf(req), 'Order'), 'Order fetched'));

  app.put('/orders/:id', async (req) => {
    const order = find('orders', idOf(req), 'Order');
    const { action, meta } = bodyOf(req);
    const next: Rec = { ...order, meta: { ...(order.meta ?? {}), ...(meta ?? {}) } };
    if (action !== undefined) {
      if (!['capture', 'void'].includes(action)) throw notValid('action', 'must be one of void, capture');
      if (order.status !== 'authorized') throw notValid('action', `an order that is ${order.status} cannot be changed`);
      next.status = action === 'capture' ? 'completed' : 'voided';
      if (action === 'capture') {
        const id = makeId('chg');
        store.create('charges', id, {
          id, type: 'charge', status: 'succeeded', amount: order.amount, currency: order.currency, reference: `${order.reference}-capture`,
          customer_id: order.customer_id, payment_method_id: order.payment_method_id, order_id: order.id, meta: {}, created_datetime: nowIso(),
        });
      }
    }
    return ok(store.replace('orders', order.id, next), 'Order updated');
  });

  // --- Virtual accounts ---
  app.get('/virtual-accounts', async (req) => paged(select(store.list('virtual_accounts'), query(req), ['reference']), query(req), 'Virtual accounts fetched'));

  app.post('/virtual-accounts', async (req, reply) => {
    const body = bodyOf(req);
    requireFields(body, 'reference', 'customer_id', 'currency', 'account_type');
    const customer = find('customers', body.customer_id, 'Customer');
    if (body.account_type === 'dynamic' && !(Number(body.amount) > 0)) throw notValid('amount', 'must be greater than 0 for a dynamic account');
    if (body.account_type === 'static' && body.currency === 'NGN' && !body.bvn && !body.nin) throw notValid('bvn', 'bvn or nin is required for a static NGN account');
    if (body.bvn !== undefined && !/^[1-9]\d{10}$/.test(String(body.bvn))) throw notValid('bvn', 'bvn must be exactly 11 characters long and a signed integer');
    const name = body.narration ?? [customer.name?.first, customer.name?.last].filter(Boolean).join(' ');
    const expiry = body.account_type === 'static' ? 1000 * 365 * 86_400 : (body.expiry ?? 3600);
    const id = makeId('van');
    // The bvn is taken but, as in the real API, not echoed back.
    const account = {
      id, amount: Number(body.amount ?? 0), account_number: `99${String(10_000_000 + store.count('virtual_accounts') * 7919).slice(0, 8)}`,
      reference: body.reference, account_bank_name: body.currency === 'GHS' ? 'Firstbank' : 'Flutterwave MFB', account_type: body.account_type,
      status: 'active', account_expiration_datetime: new Date(Date.now() + expiry * 1000).toISOString(), note: `Please make a bank transfer to ${name}`,
      customer_id: customer.id, created_datetime: nowIso(), meta: body.meta ?? {}, currency: body.currency, narration: name,
    };
    store.create('virtual_accounts', id, account);
    reply.code(201);
    return ok(account, 'Virtual account created');
  });

  app.get('/virtual-accounts/:id', async (req) => ok(find('virtual_accounts', idOf(req), 'Virtual account'), 'Virtual account fetched'));

  app.put('/virtual-accounts/:id', async (req) => {
    const account = find('virtual_accounts', idOf(req), 'Virtual account');
    const body = bodyOf(req);
    requireFields(body, 'action_type', body.action_type === 'update_status' ? 'status' : 'bvn');
    const changes: Rec = { meta: { ...account.meta, ...(body.meta ?? {}) } };
    if (body.action_type === 'update_status') changes.status = body.status;
    return ok(store.update('virtual_accounts', account.id, changes), 'Virtual account updated');
  });

  // --- Chargebacks ---
  app.get('/chargebacks', async (req) => paged(select(store.list('chargebacks'), query(req), ['status', 'charge_id']), query(req), 'Chargebacks fetched'));

  app.post('/chargebacks', async (req, reply) => {
    const body = bodyOf(req);
    requireFields(body, 'charge_id', 'amount', 'type', 'expiry');
    find('charges', body.charge_id, 'Charge');
    const { expiry, ...fields } = body;
    const id = makeId('cbk');
    const now = nowIso();
    const chargeback = { stage: 'new', status: 'pending', meta: {}, ...fields, id, due_datetime: new Date(Date.now() + Number(expiry) * 3_600_000).toISOString(), created_datetime: now, updated_datetime: now };
    store.create('chargebacks', id, chargeback);
    reply.code(201);
    return ok(chargeback, 'Chargeback created');
  });

  app.get('/chargebacks/:id', async (req) => ok(find('chargebacks', idOf(req), 'Chargeback'), 'Chargeback fetched'));

  app.put('/chargebacks/:id', async (req) => {
    const chargeback = find('chargebacks', idOf(req), 'Chargeback');
    const body = bodyOf(req);
    if (body.status === 'declined' && !body.uploaded_proof && !body.proof_data && !chargeback.uploaded_proof) throw notValid('uploaded_proof', 'proof is required to decline a chargeback');
    const { proof_data: _proof, ...changes } = body;
    if (changes.status === 'partially-accepted') changes.status = 'accepted';
    return ok(store.update('chargebacks', chargeback.id, { ...changes, id: chargeback.id, updated_datetime: nowIso() }), 'Chargeback updated');
  });

  // --- Settlements: the listing leaves out the charges, and filters on transaction_datetime ---
  app.get('/settlements', async (req) =>
    paged(select(store.list('settlements'), query(req), [], 'transaction_datetime').map(({ charges: _charges, ...s }) => s), query(req), 'Settlements fetched')
  );

  app.get('/settlements/:id', async (req) => {
    const settlement = find('settlements', idOf(req), 'Settlement');
    const { data, meta } = paged(settlement.charges, query(req), '');
    return { ...ok({ ...settlement, charges: data }, 'Settlement fetched'), meta };
  });

  // --- Webhooks ---
  app.post('/resend-webhook', async (req, reply) => {
    const body = bodyOf(req);
    requireFields(body, 'id', 'type');
    const collection = { 'charge.completed': 'charges', 'transfer.disburse': 'transfers', 'transfer.reversal': 'transfers', 'order.authorization': 'orders' }[String(body.type)];
    if (!collection) throw notValid('type', 'must be a supported webhook type');
    find(collection, body.id, 'Resource');
    reply.code(201);
    return { status: 'success', message: 'Webhook resent' };
  });
}
