import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { MockSystemPlugin, SystemConfig } from '../types.js';
import type { DataStore } from '../../store.js';
import { EXPANDABLE, StripeEngine, listOf } from './engine.js';
import { StripeError, createdMatches, invalid, parseParams, searchPredicate } from './params.js';
import { seed } from './seed.js';
import { usage } from './usage.js';
import { guide } from './guide.js';

/**
 * Stripe payments and billing. The adaptor authenticates with a Bearer secret key
 * and reaches the core REST API under `/v1`; writes are form-encoded with
 * bracketed keys, and the mock takes the same parameters as JSON (see
 * params.ts). Listings use Stripe's list envelope with cursor paging
 * (`limit`, `starting_after`, `ending_before`), newest first; `expand[]` swaps an
 * id for the object. What the endpoints do is in engine.ts.
 */

type Rec = Record<string, any>;

interface Resource {
  /** Path under /v1. */
  path: string;
  collection: string;
  /** Query parameters that filter the listing by equality. */
  filters?: string[];
  search?: boolean;
  create?: (params: Rec) => Rec;
  update?: (id: string, params: Rec) => Rec;
  remove?: (id: string, params: Rec) => Rec;
  /** POST /v1/<path>/:id/<action> */
  actions?: Record<string, (id: string, params: Rec) => Rec>;
}

const plugin: MockSystemPlugin = {
  name: 'stripe',
  auth: { required: true, schemes: ['bearer'] },
  credential: {
    type: 'apikey',
    authHeader: { scheme: 'bearer', value: 'sk_test_mock' },
    fields: [
      { name: 'baseUrl', role: 'url' },
      { name: 'apiKey', role: 'secret', secret: { charset: 'alnum', length: 24, prefix: 'sk_test_' } },
      { name: 'apiVersion', role: 'static', value: 'v1' },
    ],
  },

  usage,
  guide,

  async overrides(app: FastifyInstance, store: DataStore, _config: SystemConfig) {
    const stripe = new StripeEngine(store);

    app.setErrorHandler((err, _req, reply) => {
      if (err instanceof StripeError) return reply.code(err.status).send({ error: err.body });
      return reply.send(err);
    });

    /** Query and body parameters together (a DELETE may carry either). */
    const params = (req: FastifyRequest): Rec => ({ ...parseParams(req.query), ...parseParams(req.body) });
    const idOf = (req: FastifyRequest): string => String((req.params as Rec).id);

    /** Records whose status depends on the clock are settled as they are read. */
    const views: Record<string, (r: Rec) => Rec> = {
      balance_transactions: (r) => stripe.balanceTransaction(r),
      payouts: (r) => stripe.payout(r),
    };

    /** Replace the ids named by `expand[]` (dotted paths, `data.` for lists) with their objects. */
    function expand(value: Rec, paths: string[] | undefined): Rec {
      if (!paths?.length) return value;
      const out = structuredClone(value);
      const walk = (node: any, [key, ...rest]: string[], full: string): void => {
        if (key === undefined || node === null || typeof node !== 'object') return;
        if (Array.isArray(node)) return node.forEach((n) => walk(n, [key, ...rest], full));
        if (key === 'line_items' && (node.object === 'checkout.session' || node.object === 'payment_link')) {
          const base = node.object === 'payment_link' ? 'payment_links' : 'checkout/sessions';
          node.line_items = listOf(`/v1/${base}/${node.id}/line_items`, stripe.lineItems(node.id));
          return;
        }
        if (!(key in node)) throw invalid(`This property cannot be expanded (${full}).`, 'expand');
        const collection = EXPANDABLE[key];
        if (typeof node[key] === 'string' && collection) {
          const found = store.get(collection, node[key]);
          if (found) node[key] = structuredClone((views[collection] ?? ((r: Rec) => r))(found));
        }
        walk(node[key], rest, full);
      };
      for (const p of paths) walk(out, p.split('.'), p);
      return out;
    }

    function page(url: string, rows: Rec[], p: Rec): Rec {
      const limit = p.limit ?? 10;
      if (!Number.isInteger(limit) || limit < 1) throw invalid('Invalid integer: limit must be at least 1.', 'limit', 'parameter_invalid_integer');
      if (limit > 100) throw invalid('This value must be less than or equal to 100 (it currently is \'' + limit + '\').', 'limit');
      const indexOf = (id: string, param: string): number => {
        const at = rows.findIndex((r) => r.id === id);
        if (at < 0) throw invalid(`No such object: '${id}'`, param, 'resource_missing');
        return at;
      };
      if (p.ending_before) {
        const before = rows.slice(0, indexOf(p.ending_before, 'ending_before'));
        return listOf(url, before.slice(-limit), before.length > limit);
      }
      const rest = p.starting_after ? rows.slice(indexOf(p.starting_after, 'starting_after') + 1) : rows;
      return listOf(url, rest.slice(0, limit), rest.length > limit);
    }

    /** Newest first; records made in the same second keep their creation order, reversed. */
    const newestFirst = (rows: Rec[]): Rec[] => [...rows].reverse().sort((a, b) => (b.created ?? b.date ?? 0) - (a.created ?? a.date ?? 0));

    /** Equality, plus the `charge.*` wildcard the event list takes. */
    const matches = (value: any, wanted: any): boolean =>
      String(wanted).endsWith('.*') ? String(value).startsWith(String(wanted).slice(0, -1)) : String(value) === String(wanted);

    /** Canceled subscriptions are left out unless asked for; `all` and `ended` are filters of their own. */
    function subscriptionShown(s: Rec, status: string | undefined): boolean {
      if (status === undefined) return s.status !== 'canceled';
      if (status === 'all') return true;
      if (status === 'ended') return s.status === 'canceled' || s.status === 'incomplete_expired';
      return s.status === status;
    }

    function register(r: Resource): void {
      const base = `/v1/${r.path}`;
      const view = views[r.collection] ?? ((x: Rec) => x);

      app.get(base, async (req) => {
        const p = params(req);
        const rows = store.list(r.collection).map(view).filter((row) =>
          createdMatches(row.created ?? row.date, p.created) &&
          (r.filters ?? []).every((f) => p[f] === undefined || matches(row[f], p[f]))
        );
        const shown = r.collection === 'subscriptions' ? rows.filter((s) => subscriptionShown(s, p.status)) : rows;
        return expand(page(base, newestFirst(shown), p), p.expand);
      });

      if (r.search) {
        app.get(`${base}/search`, async (req) => {
          const p = params(req);
          const matches = newestFirst(store.list(r.collection).map(view).filter(searchPredicate(p.query)));
          const limit = Math.min(Math.max(Number(p.limit ?? 10) || 10, 1), 100);
          const start = p.page ? Number(p.page) || 0 : 0;
          const more = matches.length > start + limit;
          return expand({ object: 'search_result', url: `${base}/search`, has_more: more, next_page: more ? String(start + limit) : null, data: matches.slice(start, start + limit) }, p.expand);
        });
      }

      app.get(`${base}/:id`, async (req) => {
        return expand(view(stripe.find(r.collection, idOf(req))), params(req).expand);
      });

      if (r.create) {
        const create = r.create;
        app.post(base, async (req) => expand(create(params(req)), params(req).expand));
      }
      if (r.update) {
        const update = r.update;
        app.post(`${base}/:id`, async (req) => expand(update(idOf(req), params(req)), params(req).expand));
      }
      if (r.remove) {
        const remove = r.remove;
        app.delete(`${base}/:id`, async (req) => remove(idOf(req), params(req)));
      }
      for (const [action, run] of Object.entries(r.actions ?? {})) {
        app.post(`${base}/:id/${action}`, async (req) => expand(run(idOf(req), params(req)), params(req).expand));
      }
    }

    const resources: Resource[] = [
      {
        path: 'customers', collection: 'customers', filters: ['email'], search: true,
        create: (p) => stripe.createCustomer(p),
        update: (id, p) => stripe.updateCustomer(id, p),
        remove: (id) => stripe.deleteCustomer(id),
      },
      {
        path: 'products', collection: 'products', filters: ['active', 'url'], search: true,
        create: (p) => stripe.createProduct(p),
        update: (id, p) => stripe.updateProduct(id, p),
        remove: (id) => stripe.deleteProduct(id),
      },
      {
        path: 'prices', collection: 'prices', filters: ['active', 'currency', 'product', 'type'], search: true,
        create: (p) => stripe.createPrice(p),
        update: (id, p) => stripe.updatePrice(id, p),
      },
      {
        path: 'payment_methods', collection: 'payment_methods', filters: ['customer', 'type'],
        create: (p) => stripe.createPaymentMethod(p),
        update: (id, p) => stripe.updatePaymentMethod(id, p),
        actions: {
          attach: (id, p) => {
            if (!p.customer) throw invalid('Missing required param: customer.', 'customer', 'parameter_missing');
            return stripe.attach(id, p.customer);
          },
          detach: (id) => stripe.detach(id),
        },
      },
      {
        path: 'payment_intents', collection: 'payment_intents', filters: ['customer'], search: true,
        create: (p) => stripe.createPaymentIntent(p),
        update: (id, p) => stripe.updatePaymentIntent(id, p),
        actions: {
          confirm: (id, p) => stripe.confirm(id, p),
          capture: (id, p) => stripe.capture(id, p),
          cancel: (id, p) => stripe.cancelIntent(id, p),
        },
      },
      {
        path: 'charges', collection: 'charges', filters: ['customer', 'payment_intent', 'transfer_group'], search: true,
        create: (p) => stripe.createCharge(p),
        update: (id, p) => stripe.updateCharge(id, p),
        actions: { capture: (id, p) => stripe.captureCharge(id, p.amount) },
      },
      {
        path: 'refunds', collection: 'refunds', filters: ['charge', 'payment_intent'],
        create: (p) => stripe.createRefund(p),
        update: (id, p) => stripe.updateRefund(id, p),
      },
      {
        path: 'invoiceitems', collection: 'invoiceitems', filters: ['customer', 'invoice'],
        create: (p) => stripe.createInvoiceItem(p),
        update: (id, p) => stripe.updateInvoiceItem(id, p),
        remove: (id) => stripe.deleteInvoiceItem(id),
      },
      {
        path: 'invoices', collection: 'invoices', filters: ['collection_method', 'customer', 'status'], search: true,
        create: (p) => stripe.createInvoice(p),
        update: (id, p) => stripe.updateInvoice(id, p),
        remove: (id) => stripe.deleteInvoice(id),
        actions: {
          finalize: (id) => stripe.finalize(id),
          pay: (id, p) => stripe.pay(id, p),
          send: (id) => stripe.send(id),
          void: (id) => stripe.closeInvoice(id, 'void'),
          mark_uncollectible: (id) => stripe.closeInvoice(id, 'uncollectible'),
        },
      },
      {
        path: 'subscriptions', collection: 'subscriptions', filters: ['collection_method', 'customer'], search: true,
        create: (p) => stripe.createSubscription(p),
        update: (id, p) => stripe.updateSubscription(id, p),
        remove: (id, p) => stripe.cancelSubscription(id, p),
      },
      {
        path: 'payment_links', collection: 'payment_links', filters: ['active'],
        create: (p) => stripe.createPaymentLink(p),
        update: (id, p) => stripe.updatePaymentLink(id, p),
      },
      {
        path: 'checkout/sessions', collection: 'sessions', filters: ['customer', 'payment_intent', 'payment_link', 'status', 'subscription'],
        create: (p) => stripe.createSession(p),
        update: (id, p) => stripe.updateSession(id, p),
        actions: { expire: (id) => stripe.expireSession(id) },
      },
      {
        path: 'coupons', collection: 'coupons',
        create: (p) => stripe.createCoupon(p),
        update: (id, p) => stripe.updateCoupon(id, p),
        remove: (id) => stripe.deleteCoupon(id),
      },
      {
        path: 'payouts', collection: 'payouts', filters: ['status', 'destination'],
        create: (p) => stripe.createPayout(p),
        update: (id, p) => stripe.updatePayout(id, p),
        actions: { cancel: (id) => stripe.cancelPayout(id) },
      },
      { path: 'balance_transactions', collection: 'balance_transactions', filters: ['currency', 'source', 'type'] },
      { path: 'events', collection: 'events', filters: ['type'] },
      { path: 'accounts', collection: 'accounts' },
    ];
    for (const r of resources) register(r);

    // --- Reads that hang off one record ---
    app.get('/v1/balance', async () => stripe.balance());
    app.get('/v1/account', async () => stripe.find('accounts', 'acct_seed01'));

    app.get('/v1/customers/:id/payment_methods', async (req) => {
      const customer = stripe.find('customers', idOf(req));
      const p = params(req);
      const rows = store.list('payment_methods', (m) => m.customer === customer.id && (p.type === undefined || m.type === p.type));
      return page(`/v1/customers/${customer.id}/payment_methods`, newestFirst(rows), p);
    });

    app.get('/v1/invoices/:id/lines', async (req) => {
      const invoice = stripe.find('invoices', idOf(req));
      return page(`/v1/invoices/${invoice.id}/lines`, invoice.lines.data, params(req));
    });

    for (const [path, collection] of [['checkout/sessions', 'sessions'], ['payment_links', 'payment_links']] as const) {
      app.get(`/v1/${path}/:id/line_items`, async (req) => {
        const owner = stripe.find(collection, idOf(req));
        return page(`/v1/${path}/${owner.id}/line_items`, stripe.lineItems(owner.id), params(req));
      });
    }

    app.get('/v1/subscription_items', async (req) => {
      const p = params(req);
      if (!p.subscription) throw invalid('Missing required param: subscription.', 'subscription', 'parameter_missing');
      return page('/v1/subscription_items', stripe.find('subscriptions', p.subscription, 'subscription').items.data, p);
    });
  },

  seed,
};

export default plugin;
