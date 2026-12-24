import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { DataStore } from '../../store.js';
import { type Rec, bodyOf, crud, invalid, isEmail, keyOf, missing, noContent, notFound, nowIso, page, params, problem, query, scoped } from './shared.js';

/**
 * E-commerce: stores and their customers, products and orders. Ids are the
 * shop's own (sent by the caller), unique within a store. An order carries its
 * customer, who is added to the store if new; `orders_count` and `total_spent`
 * are counted from the orders.
 */
export function registerCommerce(app: FastifyInstance, store: DataStore): void {
  const byStore = (p: Record<string, string>) => ({ store_id: p.storeId });
  const noStore = (req: FastifyRequest, reply: FastifyReply) => (store.get('stores', params(req).storeId) ? undefined : notFound(reply));

  crud(app, store, {
    base: '/3.0/ecommerce/stores',
    idParam: 'storeId',
    collection: 'stores',
    listKey: 'stores',
    ops: ['list', 'get', 'create', 'patch'],
    required: ['id', 'list_id', 'name', 'currency_code'],
    check: (body) => (!body.list_id || store.get('lists', body.list_id) ? [] : [{ field: 'list_id', message: 'The list does not exist.' }]),
    build: (body) => ({ platform: '', domain: '', is_syncing: false, ...body, created_at: nowIso(), updated_at: nowIso() }),
    change: (body) => ({ ...body, updated_at: nowIso() }),
    view: (s) => ({ ...s, list_is_active: !!store.get('lists', s.list_id) }),
  });

  // --- Customers ---
  const customerView = ({ store_id, ...c }: Rec): Rec => {
    const orders = store.list('orders', (o) => o.store_id === store_id && o.customer_id === c.id);
    return { ...c, orders_count: orders.length, total_spent: orders.reduce((t, o) => t + o.order_total, 0) };
  };
  const newCustomer = (body: Rec, scope: Rec) => ({ opt_in_status: false, company: '', first_name: '', last_name: '', ...body, ...scope, created_at: nowIso(), updated_at: nowIso() });
  crud(app, store, {
    base: '/3.0/ecommerce/stores/:storeId/customers',
    idParam: 'customerId',
    collection: 'customers',
    listKey: 'customers',
    ops: ['list', 'get', 'create', 'put', 'patch', 'delete'],
    scope: byStore,
    parent: noStore,
    check: (body) => (isEmail(body.email_address) ? [] : [{ field: 'email_address', message: 'Please provide a valid email address.' }]),
    build: newCustomer,
    change: (body) => ({ ...body, updated_at: nowIso() }),
    filter: (req, c) => !query(req).email_address || c.email_address.toLowerCase() === query(req).email_address.toLowerCase(),
    view: customerView,
    envelope: (s) => s,
  });

  // --- Products ---
  crud(app, store, {
    base: '/3.0/ecommerce/stores/:storeId/products',
    idParam: 'productId',
    collection: 'products',
    listKey: 'products',
    ops: ['list', 'get', 'create', 'patch', 'delete'],
    scope: byStore,
    parent: noStore,
    required: ['id', 'title', 'variants'],
    build: (body, scope) => ({
      currency_code: store.get('stores', scope.store_id).currency_code,
      description: '',
      type: '',
      vendor: '',
      images: [],
      ...body,
      variants: (body.variants as Rec[]).map((v) => ({ sku: '', price: 0, inventory_quantity: 0, ...v, created_at: nowIso(), updated_at: nowIso() })),
      ...scope,
    }),
    view: ({ store_id: _s, ...p }) => p,
    envelope: (s) => s,
  });

  // --- Orders ---
  const base = '/3.0/ecommerce/stores/:storeId/orders';
  const orderView = ({ customer_id, ...o }: Rec): Rec => {
    const customer = store.get('customers', keyOf({ store_id: o.store_id }, customer_id));
    return {
      ...o,
      ...(customer ? { customer: customerView(customer) } : {}),
      lines: o.lines.map(({ product: _p, ...l }: Rec) => {
        const product = store.get('products', keyOf({ store_id: o.store_id }, l.product_id));
        const variant = product?.variants.find((v: Rec) => v.id === l.product_variant_id);
        return { ...l, product_title: product?.title ?? '', product_variant_title: variant?.title ?? '' };
      }),
    };
  };
  const matching = (req: FastifyRequest, orders: Rec[]) => {
    const { customer_id, campaign_id } = query(req);
    return orders.filter((o) => (!customer_id || o.customer_id === customer_id) && (!campaign_id || o.campaign_id === campaign_id));
  };
  const orderKey = (req: FastifyRequest) => keyOf(byStore(params(req)), params(req).orderId);

  app.get('/3.0/ecommerce/orders', async (req) => {
    const all = matching(req, store.list('orders'));
    return { orders: page(req, all).map(orderView), total_items: all.length };
  });
  app.get(base, async (req, reply) => {
    const error = noStore(req, reply);
    if (error) return error;
    const all = matching(req, scoped(store, 'orders', byStore(params(req))));
    return { store_id: params(req).storeId, orders: page(req, all).map(orderView), total_items: all.length };
  });
  app.get(`${base}/:orderId`, async (req, reply) => {
    const order = store.get('orders', orderKey(req));
    return order ? orderView(order) : notFound(reply);
  });

  app.post(base, async (req, reply) => {
    const error = noStore(req, reply);
    if (error) return error;
    const scope = byStore(params(req));
    const { customer, ...order } = bodyOf(req);
    const errors = missing({ ...order, customer }, ['id', 'customer', 'currency_code', 'order_total', 'lines']);
    if (customer && !customer.id) errors.push({ field: 'customer.id', message: 'This value should not be blank.' });
    const customerKey = keyOf(scope, customer?.id);
    const known = store.get('customers', customerKey);
    if (customer?.id && !known && !isEmail(customer.email_address)) {
      errors.push({ field: 'customer.email_address', message: 'A new customer needs a valid email address.' });
    }
    (Array.isArray(order.lines) ? (order.lines as Rec[]) : []).forEach((l, i) => {
      if (!store.get('products', keyOf(scope, l.product_id))) errors.push({ field: `lines.item:${i}.product_id`, message: 'The product does not exist in this store.' });
    });
    if (errors.length) return invalid(reply, errors);
    const key = keyOf(scope, order.id);
    if (store.get('orders', key)) return problem(reply, 400, 'Bad Request', `An order with the ID "${order.id}" already exists.`);
    if (known) store.update('customers', customerKey, { ...customer, updated_at: nowIso() });
    else store.create('customers', customerKey, newCustomer(customer, scope));
    return orderView(store.create('orders', key, { processed_at_foreign: nowIso(), ...order, ...scope, customer_id: customer.id }));
  });

  app.patch(`${base}/:orderId`, async (req, reply) => {
    const { id: _id, customer: _customer, ...patch } = bodyOf(req);
    const order = store.update('orders', orderKey(req), { ...patch, updated_at_foreign: patch.updated_at_foreign ?? nowIso() });
    return order ? orderView(order) : notFound(reply);
  });
  app.delete(`${base}/:orderId`, async (req, reply) => (store.destroy('orders', orderKey(req)) ? noContent(reply) : notFound(reply)));
}
