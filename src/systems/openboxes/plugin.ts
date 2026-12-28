import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { MockSystemPlugin, SystemConfig } from '../types.js';
import type { DataStore } from '../../store.js';
import { ADMIN_USER_ID, id32, seed } from './seed.js';
import { buildViews, parseDate, type Row } from './views.js';
import { usage } from './usage.js';
import { guide } from './guide.js';

/**
 * OpenBoxes (supply-chain / inventory Digital Public Good). The openboxes
 * adaptor is a generic client (get/post/request) hitting the OpenBoxes REST API
 * under /api. Routes, status codes and rules follow the real Grails app
 * (grails-app/controllers/org/pih/warehouse/UrlMappings.groovy and the
 * *ApiController classes it maps to):
 *  - Cookie login: POST /api/login answers 200 with the plain-text body
 *    "Authentication was successful" and a JSESSIONID cookie, which the adaptor
 *    splits off Set-Cookie and replays on every later request.
 *  - Payloads nest under a `data` key, except POST /api/products ({ product })
 *    and the category item routes (the bare category). Newer controllers repeat
 *    the status: { data, status, count? }.
 *  - POST and PUT both update, merging the posted fields. There is no PATCH, and
 *    a stock movement has no update on its item path: its header, lines,
 *    shipment and status each have their own POST.
 *  - Listing stock movements needs a `direction` and an `origin` or `destination`.
 *  - Issuing a stock movement (status DISPATCHED) takes its lines out of stock at
 *    the origin; completing a receipt puts them into stock at the destination.
 *  - Errors render as { errorCode, errorMessage, errorMessages? } (ErrorsController).
 */

/** An error the server answers with its own status and body. */
class ApiError extends Error {
  constructor(readonly status: number, message: string, readonly messages?: string[]) {
    super(message);
  }
  body(): Row {
    return { errorCode: this.status, errorMessage: this.message, ...(this.messages ? { errorMessages: this.messages } : {}) };
  }
}
const notFound = (resource: string, id: string) => new ApiError(404, `${resource} with identifier ${id} not found`);
const invalid = (...messages: string[]) => new ApiError(400, `Validation error. ${messages.join('. ')}`, messages);

const newId = () => id32(Math.random().toString(36).slice(2) + Date.now().toString(36));
const now = () => new Date().toISOString().replace(/\.\d+Z$/, 'Z');

type Ctx = { id: string; params: Row; query: Record<string, any>; body: Row; req: FastifyRequest; reply: FastifyReply };
type Handler = (c: Ctx) => unknown;

const plugin: MockSystemPlugin = {
  name: 'openboxes',
  credential: {
    type: 'userpass',
    fields: [
      { name: 'baseUrl', role: 'url' },
      { name: 'username', role: 'username', value: 'admin' },
      { name: 'password', role: 'secret', secret: { charset: 'alnum', length: 16 } },
    ],
  },

  usage,
  guide,

  async overrides(app: FastifyInstance, store: DataStore, _config: SystemConfig) {
    const v = buildViews(store);
    const { get, where } = v;

    // Every route is registered twice: under /api (where a real deployment
    // serves it, and where the guide examples point) and at the mount root. The
    // root copy exists because the credential's `baseUrl` is the mock's mount
    // path with no `/api` suffix, and the adaptor joins its paths onto baseUrl
    // (POST `/login`, get('products') -> /products); against a real server the
    // same calls land under /api because baseUrl ends in /api.
    const route = (method: 'GET' | 'POST' | 'PUT' | 'DELETE', path: string, handler: Handler) => {
      for (const url of [`/api${path}`, path]) {
        app.route({
          method,
          url,
          handler: async (req, reply) => {
            const params = req.params as Row;
            const body = req.body && typeof req.body === 'object' && !Array.isArray(req.body) ? { ...(req.body as Row) } : {};
            try {
              return await handler({ id: String(params.id ?? ''), params, query: req.query as Row, body, req, reply });
            } catch (err) {
              if (!(err instanceof ApiError)) throw err;
              return reply.code(err.status).send(err.body());
            }
          },
        });
      }
    };
    /** Creates and updates that answer 200 with nothing in the body. */
    const empty = (reply: FastifyReply, status = 200) => reply.code(status).send();

    const find = (collection: string, id: string, label: string): Row => {
      const r = get(collection, id);
      if (!r) throw notFound(label, id);
      return r;
    };
    /** A reference in a body: { origin: { id } }, { origin: 'id' } or { 'origin.id': 'id' }. */
    const refId = (body: Row, key: string): string | undefined => {
      const value = body[key];
      return (typeof value === 'string' ? value : value?.id) || body[`${key}.id`] || undefined;
    };
    /** The same, checked against the collection it points into. */
    const refTo = (body: Row, key: string, collection: string): string | undefined => {
      const id = refId(body, key);
      if (id && !get(collection, id)) throw invalid(`Property [${key}] refers to an unknown id [${id}]`);
      return id;
    };
    const page = (rows: any[], query: Row): any[] => {
      const offset = Math.max(0, Number.parseInt(query.offset ?? '0', 10) || 0);
      const max = Number.parseInt(query.max ?? '', 10);
      return Number.isFinite(max) && max >= 0 ? rows.slice(offset, offset + max) : rows.slice(offset);
    };
    const list = (value: unknown): string[] => (value === undefined ? [] : [value].flat().map(String));
    const contains = (term: unknown, ...values: unknown[]) => values.some((x) => String(x ?? '').toLowerCase().includes(String(term).toLowerCase()));
    /** The posted fields, minus the id and any reference handled on its own. */
    const plain = (body: Row, ...skip: string[]): Row =>
      Object.fromEntries(Object.entries(body).filter(([k]) => k !== 'id' && !k.includes('.') && !skip.includes(k)));

    // ------------------------------------------------------------- session

    // The adaptor reads response.headers["set-cookie"].split(";")[0], so
    // Set-Cookie is mandatory. Any credentials are accepted.
    route('POST', '/login', ({ reply }) => {
      reply.header('set-cookie', 'JSESSIONID=mock_openboxes_session; Path=/; HttpOnly');
      reply.code(200).type('text/html; charset=utf-8');
      return 'Authentication was successful';
    });
    route('POST', '/logout', ({ reply }) => {
      reply.type('text/html; charset=utf-8');
      return 'Logout was successful';
    });
    route('GET', '/status', () => ({ status: 'OK', database: { status: true, message: 'Database is available' } }));
    /** The location later requests work with; the first depot until one is chosen. */
    const currentLocation = (): string => get('session', 'current')?.locationId ?? id32('loc-depot-bo');
    route('POST', '/chooseLocation/:id', ({ id, reply }) => {
      const l = find('locations', id, 'Location');
      store.create('session', 'current', { id: 'current', locationId: id });
      reply.type('text/html; charset=utf-8');
      return `User Mr Administrator is now logged into ${l.name}`;
    });

    // ------------------------------------------------- generic item routes

    /** Does any other record point at this one? The database refuses to delete it then. */
    const referenced = (collection: string, id: string): boolean =>
      store
        .collections()
        .some((c) => c !== 'session' && where(c, (r) => !(c === collection && r.id === id) && Object.entries(r).some(([k, x]) => k.endsWith('Id') && x === id)).length > 0);

    /** GET/POST/PUT/DELETE on /<resource>/:id, for the resources that have all four. */
    const items = (
      path: string,
      collection: string,
      label: string,
      view: (r: Row) => Row,
      bind: (body: Row) => Row,
      opts: { wrap?: boolean; nullWhenMissing?: boolean; update?: boolean; remove?: boolean } = {}
    ) => {
      const answer = (r: Row) => (opts.wrap === false ? view(r) : { data: view(r) });
      route('GET', `${path}/:id`, ({ id }) => {
        const r = get(collection, id);
        // LocationApiController.read renders whatever Location.get returned.
        if (!r && opts.nullWhenMissing) return { data: null };
        return answer(r ?? find(collection, id, label));
      });
      const update: Handler = ({ id, body }) => {
        find(collection, id, label);
        return answer(store.update(collection, id, { ...bind(body), lastUpdated: now() }));
      };
      if (opts.update !== false) {
        route('POST', `${path}/:id`, update);
        route('PUT', `${path}/:id`, update);
      }
      if (opts.remove === false) return;
      route('DELETE', `${path}/:id`, ({ id, reply }) => {
        find(collection, id, label);
        if (referenced(collection, id)) throw new ApiError(500, 'Resource could not be deleted because of an existing association');
        store.destroy(collection, id);
        return empty(reply, 204);
      });
    };
    const create = (collection: string, body: Row, record: Row): Row => {
      const id = String(body.id ?? newId());
      return store.create(collection, id, { ...record, id });
    };
    const need = (body: Row, ...keys: string[]) => {
      const missing = keys.filter((k) => !(body[k] || refId(body, k)));
      if (missing.length) throw invalid(...missing.map((k) => `Property [${k}] cannot be null`));
    };

    // ------------------------------------------------------------ products

    const bindProduct = (body: Row): Row => {
      const categoryId = refTo(body, 'category', 'categories');
      return { ...plain(body, 'category', 'productType'), ...(categoryId ? { categoryId } : {}) };
    };
    route('GET', '/products', ({ query }) => {
      const categories = list(query.categoryId);
      const rows = store.list('products').filter(
        (p) =>
          (!query.q || contains(query.q, p.name, p.productCode, p.description)) &&
          (!categories.length || categories.includes(p.categoryId)) &&
          (query.includeInactive === 'true' || p.active !== false)
      );
      return { data: page(rows, query).map(v.product), totalCount: rows.length };
    });
    // ProductApiController.save renders { product } with associations as { id }.
    route('POST', '/products', ({ body }) => {
      need(body, 'name', 'category', 'productType');
      const at = now();
      const p = create('products', body, {
        productCode: `PC${1000 + store.count('products')}`, unitOfMeasure: null, pricePerUnit: null, lotAndExpiryControl: false, active: true, description: null, dateCreated: at, lastUpdated: at, ...bindProduct(body),
      });
      const { category, handlingIcons: _h, displayNames: _d, ...rest } = v.product(p);
      return { product: { ...rest, category: { id: p.categoryId ?? null }, productType: { id: refId(body, 'productType') }, createdBy: { id: ADMIN_USER_ID }, updatedBy: { id: ADMIN_USER_ID }, attributes: [] } };
    });
    route('GET', '/products/search', ({ query }) => ({
      data: store
        .list('products')
        .filter((p) => p.active !== false && contains(query.name ?? '', p.name, p.productCode))
        .map((p) => ({
          id: p.id, productCode: p.productCode, active: true, name: p.name, displayName: null, color: null, handlingIcons: [], lotAndExpiryControl: p.lotAndExpiryControl ?? false,
          exactMatch: String(p.productCode).toLowerCase() === String(query.name).toLowerCase(), unitOfMeasure: p.unitOfMeasure ?? null,
        })),
    }));
    const locationParam = (query: Row): string => query['location.id'] ?? currentLocation();
    route('GET', '/products/availableItems', ({ query }) => {
      const ids = [...list(query['product.id']), ...list(query.id)];
      if (!ids.length) throw new ApiError(400, 'Must specify at least one product');
      return { data: v.availableItems(ids, locationParam(query)) };
    });
    for (const name of ['availableItems', 'availableBins']) {
      route('GET', `/products/:id/${name}`, ({ id, query }) => {
        find('products', id, 'Product');
        return { data: v.availableItems([id], locationParam(query)) };
      });
    }
    // Availability across depots: a read, despite the verb. The lots travel in
    // the body as { productLots: [{ product, lotNumber }] }.
    route('POST', '/products/inventoryItems/getAvailabilityInAllDepots', ({ body }) => {
      if (!Array.isArray(body.productLots) || body.productLots.length === 0) throw invalid('productLots must contain at least one product lot');
      const data = [];
      for (const wanted of body.productLots as Row[]) {
        const lot = where('lots', (l) => l.productId === refId(wanted, 'product') && l.lotNumber === (wanted.lotNumber ?? null))[0];
        if (!lot) continue;
        const byDepot = new Map<string, number>();
        for (const s of where('stock', (x) => x.lotId === lot.id && x.quantity > 0)) byDepot.set(s.locationId, (byDepot.get(s.locationId) ?? 0) + s.quantity);
        const depots = [...byDepot].map(([locationId, quantityOnHand]) => ({ depot: v.locationSimple(get('locations', locationId)!), quantityOnHand }));
        data.push({ productId: lot.productId, lotNumber: lot.lotNumber, expirationDate: lot.expirationDate, quantityOnHand: depots.reduce((n, d) => n + d.quantityOnHand, 0), depots });
      }
      return { data };
    });
    items('/products', 'products', 'Product', v.product, bindProduct);

    const bindCategory = (body: Row): Row => {
      const parentId = refTo(body, 'parentCategory', 'categories');
      return { ...plain(body, 'parentCategory'), ...(parentId ? { parentId } : {}) };
    };
    route('GET', '/categories', () => ({ data: store.list('categories').map(v.category) }));
    route('POST', '/categories', ({ body }) => {
      need(body, 'name');
      return v.category(create('categories', body, { parentId: null, ...bindCategory(body) }));
    });
    // No update: the real action binds the request parameters rather than the JSON
    // body, so whether a JSON update has any effect there is unknown.
    items('/categories', 'categories', 'Category', v.category, bindCategory, { wrap: false, update: false });

    // ----------------------------------------------------------- locations

    const bindLocation = (body: Row): Row => {
      const [typeId, parentId, organizationId] = [refTo(body, 'locationType', 'locationTypes'), refTo(body, 'parentLocation', 'locations'), refTo(body, 'organization', 'organizations')];
      return {
        ...plain(body, 'locationType', 'parentLocation', 'organization', 'locationGroup', 'zone', 'manager', 'address'),
        ...(typeId ? { typeId } : {}), ...(parentId ? { parentId } : {}), ...(organizationId ? { organizationId } : {}),
      };
    };
    const typeCode = (l: Row) => get('locationTypes', l.typeId)?.locationTypeCode;
    // Bins and other internal locations are left out; `max` and `offset` are not read.
    route('GET', '/locations', ({ query }) => ({
      data: store
        .list('locations')
        .filter((l) => !l.parentId && l.active !== false && (!query.name || contains(query.name, l.name, l.locationNumber)) && (!query.locationTypeCode || typeCode(l) === query.locationTypeCode))
        .map(v.location),
    }));
    route('POST', '/locations', ({ body }) => {
      need(body, 'name', 'locationType');
      return { data: v.location(create('locations', body, { active: true, parentId: null, organizationId: null, locationNumber: `L${1000 + store.count('locations')}`, ...bindLocation(body) })) };
    });
    route('GET', '/locations/locationTypes', () => ({ data: store.list('locationTypes').map((t) => ({ ...v.locationType(t.id), supportedActivities: t.supportedActivities })) }));
    items('/locations', 'locations', 'Location', v.location, bindLocation, { nullWhenMissing: true });
    route('GET', '/internalLocations', ({ query }) => {
      const parent = query['location.id'];
      if (!parent) throw new ApiError(400, 'Must provide location.id as request parameter');
      return { data: where('locations', (l) => l.parentId === parent && l.active !== false).map((l) => ({ id: l.id, name: l.name, zoneId: null, zoneName: null })) };
    });
    route('GET', '/binLocations', ({ query }) => ({ data: where('locations', (l) => l.parentId === (query['parentLocation.id'] ?? currentLocation())).map(v.location) }));

    // ------------------------------------------------ organizations, people

    route('GET', '/organizations', ({ query }) => ({
      data: page(store.list('organizations').filter((o) => (!query.q || contains(query.q, o.name, o.code)) && (!query.roleType || list(query.roleType).includes(o.roleType))), query).map(v.organization),
    }));
    // Answers with just the new id.
    route('POST', '/organizations', ({ body }) => {
      need(body, 'name');
      const at = now();
      const o = create('organizations', body, { description: null, code: String(body.name).replace(/\W/g, '').slice(0, 4).toUpperCase(), roleType: null, dateCreated: at, lastUpdated: at, ...plain(body, 'defaultLocation', 'partyType') });
      return { data: { id: o.id } };
    });
    items('/organizations', 'organizations', 'Organization', v.organization, (body) => plain(body, 'defaultLocation', 'partyType'));

    route('GET', '/persons', ({ query }) => {
      const terms = String(query.name ?? '').split(/\s+/).filter(Boolean);
      const rows = store.list('persons').filter((p) => terms.every((t) => contains(t, p.firstName, p.lastName, p.email)) && (query.status === undefined || String(p.active ?? true) === query.status));
      return { data: page(rows, query).map(v.person) };
    });
    route('POST', '/persons', ({ body, reply }) => {
      need(body, 'firstName', 'lastName');
      reply.code(201);
      return { data: v.person(create('persons', body, { email: null, active: true, username: null, roles: null, locationRoles: [], ...plain(body) })) };
    });
    items('/persons', 'persons', 'Person', v.person, (body) => plain(body, 'username', 'roles'));
    route('GET', '/users', ({ query }) => ({
      data: where('persons', (p) => p.username !== null && (!query.searchTerm || contains(query.searchTerm, p.firstName, p.lastName, p.email, p.username))).map(v.person),
    }));
    // A user's global roles and location roles; ?facilityId= keeps only that location's.
    route('GET', '/users/:userId/roles', ({ params, query }) => {
      const user = get('persons', params.userId);
      if (!user?.username) throw notFound('User', params.userId);
      if (query.facilityId) find('locations', query.facilityId, 'Location');
      const role = (name: string, description: string) => ({ id: id32(`role-${name.toLowerCase()}`), name, roleType: `ROLE_${name.toUpperCase()}`, description });
      return {
        data: {
          roles: [role('Admin', 'Role that represents users with administrative privileges')],
          locationRoles: (user.locationRoles as Row[])
            .filter((lr) => !query.facilityId || lr.locationId === query.facilityId)
            .map((lr) => ({ id: lr.id, location: v.locationSimple(get('locations', lr.locationId)!), role: role('Manager', 'Role that represents managers who have unrestricted access to manage a location') })),
        },
        status: 200,
      };
    });

    // ------------------------------------------------------ stock movements

    /** A path id that must be a stock movement (its requisition's id). */
    const movementOf = (id: string): Row => find('stockMovements', id, 'StockMovement');
    const editable = (id: string): Row => {
      const m = movementOf(id);
      if (m.status === 'ISSUED') throw new ApiError(400, `Cannot change stock movement ${m.identifier}: it has already been shipped`);
      return m;
    };
    const readMovement = (id: string) => {
      const m = movementOf(id);
      return { data: v.movement(m), totalCount: v.linesOf(id).length };
    };
    const addLine = (movementId: string, input: Row): Row => {
      const productId = typeof input.product === 'object' || typeof input.product === 'string' ? refTo(input, 'product', 'products') : undefined;
      // Only `product: { id }` is read here; a "product.id" key is ignored by the real binder too.
      if (!productId) throw invalid('Property [product] cannot be null');
      const id = newId();
      return store.create('movementLines', id, {
        id, movementId, productId, quantityRequested: input.quantityRequested == null ? null : Number(input.quantityRequested), quantityRevised: null, reasonCode: null, comments: input.comments ?? null,
        sortOrder: input.sortOrder ?? v.linesOf(movementId).length, lotId: refId(input, 'inventoryItem') ?? null, quantityPicked: null, palletName: input.palletName ?? null, boxName: input.boxName ?? null,
        recipientId: refId(input, 'recipient') ?? null,
      });
    };

    route('GET', '/stockMovements', ({ query, reply }) => {
      const { direction, origin, destination } = query;
      if (!direction || (origin ?? null) === (destination ?? null)) {
        reply.code(400);
        return { errorMessages: ['Direction parameter is required. Origin and destination cannot be the same.'] };
      }
      if (direction !== 'INBOUND' && direction !== 'OUTBOUND') throw new ApiError(500, `No enum constant org.pih.warehouse.inventory.StockMovementDirection.${direction}`);
      const statuses = list(query.requisitionStatusCode);
      const receipts = list(query.receiptStatusCode);
      const rows = where(
        'stockMovements',
        (m) =>
          (!origin || m.originId === origin) &&
          (!destination || m.destinationId === destination) &&
          (!statuses.length || statuses.includes(m.status)) &&
          (!receipts.length || receipts.includes(v.shipmentStatus(m))) &&
          (!query.q || contains(query.q, m.identifier, m.description, v.movementName(m)))
      );
      return { data: page(rows, query).map((m) => v.movementRow(m, direction)), totalCount: rows.length };
    });

    route('POST', '/stockMovements', ({ body, reply }) => {
      need(body, 'origin', 'destination', 'requestedBy', 'dateRequested');
      const dateRequested = parseDate(body.dateRequested);
      if (!dateRequested) throw invalid(`Property [dateRequested] is not a date: ${body.dateRequested}`);
      const id = newId();
      const stocklistId = refTo(body, 'stocklist', 'stocklists') ?? null;
      store.create('stockMovements', id, {
        id, identifier: `SM-${String(store.count('stockMovements') + 1).padStart(4, '0')}`, description: body.description ?? null, status: 'CREATED', originId: refTo(body, 'origin', 'locations'),
        destinationId: refTo(body, 'destination', 'locations'), requestedById: refTo(body, 'requestedBy', 'persons'), dateRequested, dateCreated: now(), stocklistId, requestType: body.requestType ?? null,
        shipmentId: newId(), dateShipped: null, expectedDeliveryDate: null, shipmentType: null, trackingNumber: null, driverName: null, comments: null,
      });
      // A stock list copies its lines in.
      for (const i of where('stocklistItems', (x) => x.stocklistId === stocklistId)) addLine(id, { product: { id: i.productId }, quantityRequested: i.maxQuantity });
      for (const l of (body.lineItems ?? []) as Row[]) addLine(id, l);
      reply.code(201);
      return { data: v.movement(movementOf(id)) };
    });
    route('GET', '/stockMovements/:id', ({ id }) => readMovement(id));
    route('DELETE', '/stockMovements/:id', ({ id, reply }) => {
      editable(id);
      for (const l of v.linesOf(id)) store.destroy('movementLines', l.id);
      store.destroy('stockMovements', id);
      return empty(reply, 204);
    });

    route('GET', '/stockMovements/:id/stockMovementItems', ({ id, query }) => {
      movementOf(id);
      return { data: page(v.linesOf(id), query).map(v.movementLine) };
    });
    // Saves only the lines sent; the others stay as they are.
    route('POST', '/stockMovements/:id/updateItems', ({ id, body }) => {
      editable(id);
      for (const input of (body.lineItems ?? []) as Row[]) {
        const quantity = input.quantityRequested == null || input.quantityRequested === '' ? null : Number(input.quantityRequested);
        if (!input.id) {
          if (quantity || !body.removeEmptyItems) addLine(id, input);
          continue;
        }
        const l = get('movementLines', input.id);
        if (l?.movementId !== id) throw new ApiError(500, `Could not find stock movement item with ID ${input.id}`);
        if (body.removeEmptyItems && !quantity) store.destroy('movementLines', l!.id);
        else store.update('movementLines', l!.id, { quantityRequested: quantity, sortOrder: input.sortOrder ?? l!.sortOrder, quantityPicked: null });
      }
      return { data: v.movement(movementOf(id)) };
    });
    route('POST', '/stockMovements/:id/reviseItems', ({ id, body, reply }) => {
      editable(id);
      for (const input of (body.lineItems ?? []) as Row[]) {
        const l = get('movementLines', input.id);
        if (l?.movementId !== id) throw new ApiError(500, `Could not find stock movement item with ID ${input.id}`);
        const revised = Number(input.quantityRevised);
        if (revised === l!.quantityRequested) throw invalid('Quantity revised must differ from the quantity requested');
        if (revised !== 0 && !input.reasonCode) throw invalid('Property [cancelReasonCode] cannot be null');
        store.update('movementLines', l!.id, { quantityRevised: revised, reasonCode: input.reasonCode ?? null, comments: input.comments ?? null, quantityPicked: null });
      }
      return empty(reply);
    });
    route('DELETE', '/stockMovements/:id/removeAllItems', ({ id, reply }) => {
      editable(id);
      for (const l of v.linesOf(id)) store.destroy('movementLines', l.id);
      return empty(reply, 204);
    });
    // Answers 302 to the read route, as the real action does.
    route('POST', '/stockMovements/:id/updateRequisition', ({ id, body, req, reply }) => {
      editable(id);
      const refs = { originId: refTo(body, 'origin', 'locations'), destinationId: refTo(body, 'destination', 'locations'), requestedById: refTo(body, 'requestedBy', 'persons') };
      store.update('stockMovements', id, {
        ...Object.fromEntries(Object.entries(refs).filter(([, x]) => x)),
        ...(body.description !== undefined ? { description: body.description } : {}),
        ...(body.dateRequested ? { dateRequested: parseDate(body.dateRequested) } : {}),
      });
      return reply.code(302).header('location', req.url.replace(/\/updateRequisition.*$/, '')).send();
    });
    route('POST', '/stockMovements/:id/updateShipment', ({ id, body, reply }) => {
      movementOf(id);
      const text = Object.fromEntries(['trackingNumber', 'driverName', 'comments', 'description'].filter((k) => body[k] !== undefined).map((k) => [k, body[k]]));
      const dates = Object.fromEntries(['dateShipped', 'expectedDeliveryDate'].filter((k) => body[k]).map((k) => [k, parseDate(body[k])]));
      store.update('stockMovements', id, { ...text, ...dates });
      return empty(reply);
    });
    route('GET', '/stockMovements/:id/documents', ({ id }) => ({ data: v.documents(movementOf(id)) }));

    route('GET', '/stockMovements/:id/status', ({ id }) => ({ data: movementOf(id).status }));
    // What each status stores on the requisition (RequisitionStatus.fromStockMovementStatus).
    const STORED: Record<string, string> = {
      CREATED: 'CREATED', REQUESTED: 'VERIFYING', PENDING_APPROVAL: 'PENDING_APPROVAL', VALIDATED: 'VERIFYING', APPROVED: 'APPROVED', REJECTED: 'REJECTED', PICKING: 'PICKING', PICKED: 'PICKED',
      PACKED: 'CHECKING', CHECKING: 'CHECKING', DISPATCHED: 'ISSUED',
    };
    const ORDER = ['CREATED', 'VERIFYING', 'PICKING', 'PICKED', 'CHECKING', 'ISSUED'];
    /** First expiry, first out: pick each line from the lots its origin holds. */
    const pick = (m: Row) => {
      for (const l of v.linesOf(m.id)) {
        if (l.quantityPicked !== null) continue;
        const wanted = l.quantityRevised ?? l.quantityRequested ?? 0;
        const lot = v.availableItems([l.productId], m.originId)
          .filter((i) => i.quantityAvailable > 0)
          .sort((a, b) => get('lots', a['inventoryItem.id'])!.expirationDate.localeCompare(get('lots', b['inventoryItem.id'])!.expirationDate))[0];
        if (lot && wanted) store.update('movementLines', l.id, { lotId: lot['inventoryItem.id'], quantityPicked: Math.min(wanted, lot.quantityAvailable) });
      }
    };
    const move = (lotId: string, locationId: string, quantity: number) => {
      const held = where('stock', (s) => s.lotId === lotId && s.locationId === locationId);
      if (quantity > 0) {
        const s = held[0];
        if (s) store.update('stock', s.id, { quantity: s.quantity + quantity });
        else {
          const id = newId();
          store.create('stock', id, { id, lotId, locationId, binId: null, quantity });
        }
        return;
      }
      let left = -quantity;
      for (const s of held) {
        const taken = Math.min(left, s.quantity);
        store.update('stock', s.id, { quantity: s.quantity - taken });
        left -= taken;
      }
    };
    route('POST', '/stockMovements/:id/status', ({ id, body, reply }) => {
      const m = movementOf(id);
      if (body.rollback === true && m.status !== 'ISSUED') store.update('stockMovements', id, { status: 'CREATED' });
      const target = STORED[body.status];
      if (body.status && !target) throw new ApiError(400, `Cannot update status with invalid status ${body.status}`);
      if ((body.status === 'APPROVED' || body.status === 'REJECTED') && m.status !== 'PENDING_APPROVAL') {
        throw new ApiError(400, `Cannot update to status ${body.status} because request is not pending approval`);
      }
      if (!target) return empty(reply);
      if (body.status === 'PICKING') {
        if (!v.linesOf(id).length) throw invalid('Stock movement must have at least one line item');
        if (body.clearPicklist === true) for (const l of v.linesOf(id)) store.update('movementLines', l.id, { quantityPicked: null });
        if (body.createPicklist === true) pick(m);
      }
      if (body.status === 'DISPATCHED' && m.status !== 'ISSUED') {
        const lines = v.linesOf(id).filter((l) => v.quantityOf(l) > 0);
        if (!lines.length || lines.some((l) => l.quantityPicked === null)) throw new ApiError(400, 'There are no picked items to issue: create a picklist first (status PICKING with createPicklist)');
        for (const l of lines) move(l.lotId, m.originId, -l.quantityPicked);
        store.update('stockMovements', id, { dateShipped: m.dateShipped ?? now() });
      }
      // Moving to an earlier status is ignored; `rollback` does that.
      const from = ORDER.indexOf(movementOf(id).status);
      if (!ORDER.includes(target) || from < 0 || ORDER.indexOf(target) >= from) store.update('stockMovements', id, { status: target });
      return empty(reply);
    });

    route('GET', '/stockMovementItems', ({ query }) => {
      const id = String(query['stockMovement.id'] ?? '');
      movementOf(id);
      return { data: v.linesOf(id).map(v.movementLine) };
    });
    route('GET', '/stockMovementItems/:id', ({ id }) => {
      const l = get('movementLines', id);
      return { data: l ? v.movementLine(l) : null };
    });
    route('DELETE', '/stockMovementItems/:id/removeItem', ({ id, reply }) => {
      const l = get('movementLines', id);
      if (l) {
        editable(l.movementId);
        store.destroy('movementLines', id);
      }
      return empty(reply, 204);
    });

    // ----------------------------------------------------------- receiving

    /** The stock movement behind a shipment id. */
    const byShipment = (shipmentId: string): Row => {
      const m = where('stockMovements', (x) => x.shipmentId === shipmentId)[0];
      if (!m) throw notFound('Shipment', shipmentId);
      return m;
    };
    route('GET', '/partialReceiving/:id', ({ id }) => ({ data: v.partialReceipt(byShipment(id)) }));
    route('POST', '/partialReceiving/:id', ({ id, body }) => {
      const m = byShipment(id);
      if (m.status !== 'ISSUED') throw new ApiError(400, `Shipment ${m.identifier} has not been shipped yet`);
      const status = body.receiptStatus ?? 'PENDING';
      const complete = (r: Row) => {
        for (const i of r.items as Row[]) {
          const l = get('movementLines', i.lineId)!;
          if (l.lotId && i.quantityReceived) move(l.lotId, m.destinationId, i.quantityReceived);
        }
      };
      if (status === 'ROLLBACK') {
        for (const r of where('receipts', (x) => x.shipmentId === id)) {
          if (r.receiptStatus === 'RECEIVED') {
            for (const i of r.items as Row[]) {
              const l = get('movementLines', i.lineId)!;
              if (l.lotId) move(l.lotId, m.destinationId, -i.quantityReceived);
            }
          }
          store.destroy('receipts', r.id);
        }
        return { data: v.partialReceipt(m) };
      }
      const pending = v.receiptsOf(id, 'PENDING')[0];
      const saved = new Map<string, Row>(((pending?.items ?? []) as Row[]).map((i) => [i.lineId, i]));
      for (const container of (body.containers ?? []) as Row[]) {
        for (const item of (container.shipmentItems ?? []) as Row[]) {
          if (item.quantityReceiving == null && !item.cancelRemaining) continue;
          const l = get('movementLines', item.shipmentItemId);
          if (l?.movementId !== m.id) throw invalid(`Unknown shipment item ${item.shipmentItemId}`);
          const receiving = Number(item.quantityReceiving ?? 0);
          const open = v.quantityOf(l!) - v.received(l!, id) - v.received(l!, id, 'quantityCanceled');
          if (receiving > open) throw invalid(`Cannot receive ${receiving} of shipment item ${l!.id}: ${open} remaining`);
          saved.set(l!.id, { id: saved.get(l!.id)?.id ?? newId(), lineId: l!.id, quantityReceived: receiving, quantityCanceled: item.cancelRemaining ? open - receiving : 0, comment: item.comment ?? null });
        }
      }
      const receiptId = pending?.id ?? newId();
      const at = now();
      const receipt: Row = {
        id: receiptId, receiptStatus: status === 'COMPLETED' ? 'RECEIVED' : 'PENDING', shipmentId: id, dateDelivered: parseDate(body.dateDelivered) ?? pending?.dateDelivered ?? at,
        recipientId: refId(body, 'recipient') ?? pending?.recipientId ?? ADMIN_USER_ID, dateCreated: pending?.dateCreated ?? at, lastUpdated: at, items: [...saved.values()],
      };
      store.create('receipts', receiptId, receipt);
      if (status !== 'COMPLETED') return { data: v.partialReceipt(m) };
      complete(receipt);
      return { data: {} };
    });
    // Receiving v2. The shipment id is the stock movement's associations.shipment.id.
    route('GET', '/receipts/v2/shipment/:shipmentId', ({ params }) => {
      byShipment(params.shipmentId);
      const receipts = where('receipts', (r) => r.shipmentId === params.shipmentId).map(v.receiptV2);
      return { data: receipts, status: 200, count: receipts.length };
    });

    // --------------------------------------------------------- stock lists

    const bindStocklist = (body: Row): Row => {
      const refs = { originId: refTo(body, 'origin', 'locations'), destinationId: refTo(body, 'destination', 'locations'), requestedById: refTo(body, 'requestedBy', 'persons') };
      return { name: body.name, ...Object.fromEntries(Object.entries(refs).filter(([, x]) => x)) };
    };
    route('GET', '/stocklists', ({ query }) => {
      const [origins, destinations] = [list(query.origin), list(query.destination)];
      const rows = where(
        'stocklists',
        (s) => s.isPublished === (query.isPublished !== 'false') && (!origins.length || origins.includes(s.originId)) && (!destinations.length || destinations.includes(s.destinationId)) && (!query.q || contains(query.q, s.name))
      );
      return { data: page(rows, { max: '10', ...query }).map(v.stocklistRow), totalCount: rows.length };
    });
    route('POST', '/stocklists', ({ body, reply }) => {
      need(body, 'name', 'origin', 'destination', 'requestedBy');
      reply.code(201);
      return { data: v.stocklist(create('stocklists', {}, { isPublished: false, replenishmentPeriod: null, dateCreated: now(), ...bindStocklist(body) })) };
    });
    // Deleting a stock list takes its lines with it.
    route('DELETE', '/stocklists/:id', ({ id, reply }) => {
      find('stocklists', id, 'Stocklist');
      if (where('stockMovements', (m) => m.stocklistId === id).length) {
        reply.code(400);
        return { errorMessages: [`Requisition ${id} could not be deleted`] };
      }
      for (const i of where('stocklistItems', (x) => x.stocklistId === id)) store.destroy('stocklistItems', i.id);
      store.destroy('stocklists', id);
      return empty(reply, 204);
    });
    items('/stocklists', 'stocklists', 'Stocklist', v.stocklist, (body) => {
      need(body, 'name');
      return bindStocklist(body);
    }, { remove: false });
    for (const [action, isPublished] of [['publish', true], ['unpublish', false]] as const) {
      route('POST', `/stocklists/:id/${action}`, ({ id, reply }) => {
        find('stocklists', id, 'Stocklist');
        store.update('stocklists', id, { isPublished });
        return empty(reply);
      });
    }
    // The product goes in the query string, the stock list and quantity in the body.
    route('POST', '/stocklistItems', ({ query, body, reply }) => {
      const product = find('products', String(query['product.id'] ?? ''), 'Product');
      const s = find('stocklists', String(body.stocklistId ?? ''), 'Stocklist');
      reply.code(201);
      return { data: v.stocklistItem(create('stocklistItems', {}, { stocklistId: s.id, productId: product.id, maxQuantity: body.maxQuantity ?? null })) };
    });
    items('/stocklistItems', 'stocklistItems', 'StocklistItem', v.stocklistItem, (body) => ({ maxQuantity: body.maxQuantity }));

    // ----------------------------------------- levels, orders, reason codes

    route('GET', '/facilities/:facilityId/inventory-levels', ({ params }) => {
      find('locations', params.facilityId, 'Location');
      return { data: where('inventoryLevels', (l) => l.locationId === params.facilityId).map(v.inventoryLevel) };
    });
    // Works on the session's location: the facility in the path is not read.
    route('GET', '/facilities/:facilityId/inventories/reorderReport', ({ query }) => {
      const here = currentLocation();
      const rows = where('inventoryLevels', (l) => l.locationId === here).map((l) => {
        const available = v.availableItems([l.productId], here).reduce((n, i) => n + i.quantityAvailable, 0);
        const p = v.product(get('products', l.productId)!);
        const quantityToOrder = Math.max(0, l.maxQuantity - available);
        const inventoryStatus = available <= 0 ? 'STOCK_OUT' : available <= l.minQuantity ? 'LOW_STOCK' : available <= l.reorderQuantity ? 'REORDER' : available <= l.maxQuantity ? 'IN_STOCK' : 'OVERSTOCK';
        return {
          inventoryStatus, product: p, tags: [], inventoryLevel: v.inventoryLevel(l), monthlyDemand: 0, finalQuantityAvailableToPromise: available, expiredQuantityAvailableToPromise: 0, quantityToOrder,
          unitCost: p.pricePerUnit, expectedReorderCost: Number((quantityToOrder * (p.pricePerUnit ?? 0)).toFixed(2)), available, level: l,
        };
      });
      const limit: Record<string, 'maxQuantity' | 'reorderQuantity' | 'minQuantity'> = { BELOW_MAXIMUM: 'maxQuantity', BELOW_REORDER: 'reorderQuantity', BELOW_MINIMUM: 'minQuantity' };
      const key = limit[query.inventoryLevelStatus];
      return { data: rows.filter((r) => !key || r.available <= r.level[key]).map(({ available: _a, level: _l, ...row }) => row) };
    });

    route('GET', '/purchaseOrders', ({ query }) => {
      const statuses = list(query.status);
      const rows = store.list('purchaseOrders').filter(
        (o) =>
          (!statuses.length || statuses.includes(o.status)) && (!query.origin || o.originId === query.origin) && (!query.destination || o.destinationId === query.destination) &&
          (!query.searchTerm || contains(query.searchTerm, o.orderNumber, o.name))
      );
      return { data: page(rows, query).map(v.orderSummary), totalPrice: rows.reduce((n, o) => n + v.orderTotal(o), 0), totalCount: rows.length };
    });
    route('GET', '/purchaseOrders/:id', ({ id }) => ({ data: v.order(find('purchaseOrders', id, 'Order')) }));

    // The vendor's default list (ReasonCode.listDefault). Whatever the activity, the mock answers this one.
    const REASONS: [string, string, number][] = [
      ['STOCKOUT', 'Stock-out', 1],
      ['LOW_STOCK', 'Low stock', 2],
      ['PACKAGE_SIZE', 'Package size contains different quantity', 6],
      ['APPROVED_CHANGE', 'Approved change', 22],
      ['EARLIER_EXPIRATION_DATE', 'Earlier expiration date', 23],
      ['SUPPLIED_BY_GOVERNMENT', 'Supplied by government', 21],
      ['COULD_NOT_LOCATE', 'Could not locate', 14],
      ['REQUEST_ERROR', 'Request error', 33],
      ['NOT_NEEDED_BASED_ON_CONSUMPTION', 'Not needed based on consumption', 34],
      ['BACKORDER', 'Backorder', 37],
      ['DUPLICATE_REQUEST', 'Duplicate Request', 38],
    ];
    const reasons = REASONS.map(([id, name, sortOrder]) => ({ id, name, sortOrder }));
    route('GET', '/reasonCodes', () => ({ data: reasons }));
    route('GET', '/reasonCodes/:id', ({ id }) => {
      const data = reasons.find((r) => r.id === id);
      if (!data) throw new ApiError(500, `No enum constant org.pih.warehouse.core.ReasonCode.${id}`);
      return { data };
    });
  },

  seed,
};

export default plugin;
