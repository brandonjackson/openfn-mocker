import { randomUUID } from 'node:crypto';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { MockSystemPlugin, SystemConfig } from '../types.js';
import type { DataStore } from '../../store.js';
import { paginate } from '../../engine/response-generator.js';
import { IDS, seed } from './seed.js';
import { usage } from './usage.js';
import { guide } from './guide.js';

const nowIso = (): string => new Date().toISOString();

/** One entry of a forecast's status history, made by the seeded user. */
const statusChange = (status: string, occurredDate: string): Record<string, any> => ({
  id: randomUUID(),
  status,
  authorId: IDS.userStoreManager,
  occurredDate,
});

/**
 * OpenLMIS v3 (logistics-management Digital Public Good). The openlmis adaptor
 * is a generic client (get/post/put/request) hitting relative paths under /api.
 * Faithful quirks:
 *  - OAuth2 token: POST /api/oauth/token returns `{ access_token, token_type,
 *    expires_in }` (accept-all; the bearer is ignored afterwards).
 *  - Reference-data list endpoints paginate with Spring Data's
 *    `{ content, totalElements, totalPages, size, number, ... }` envelope.
 */

/** Build a Spring Data REST page envelope around a slice of items. */
function springPage(all: any[], req: FastifyRequest): Record<string, any> {
  const q = (req.query ?? {}) as Record<string, any>;
  const size = intParam(q.size, all.length || 1);
  const number = intParam(q.page, 0);
  const page = paginate(all, { offset: number * size, limit: size });
  const totalPages = size > 0 ? Math.ceil(all.length / size) : 1;
  return {
    content: page.items,
    totalElements: all.length,
    totalPages,
    size,
    number,
    numberOfElements: page.items.length,
    first: number === 0,
    last: number >= totalPages - 1,
    sort: { sorted: false, empty: true, unsorted: true },
  };
}

function intParam(value: unknown, fallback: number): number {
  const n = typeof value === 'string' ? parseInt(value, 10) : NaN;
  return Number.isFinite(n) && n >= 0 ? n : fallback;
}

/**
 * Read a boolean query parameter. OpenLMIS declares `emergency` as a boolean,
 * but query values arrive as strings (and Fastify hands back an array when a
 * parameter repeats), so accept `true`/`false` in any case and fall back to
 * `false` the way an omitted flag behaves.
 */
function boolParam(value: unknown): boolean {
  const raw = Array.isArray(value) ? value[value.length - 1] : value;
  if (typeof raw === 'boolean') return raw;
  return typeof raw === 'string' && raw.trim().toLowerCase() === 'true';
}

/** The last value of a query parameter (Fastify hands back an array when it repeats). */
function last(value: unknown): string | undefined {
  const raw = Array.isArray(value) ? value[value.length - 1] : value;
  return raw === undefined || raw === null ? undefined : String(raw);
}

/** Every value of a repeatable query parameter. */
function many(value: unknown): string[] {
  if (value === undefined || value === null) return [];
  return (Array.isArray(value) ? value : [value]).map(String);
}

/**
 * GET /api/orderables filters (referencedata OrderableRepositoryImpl): id,
 * exactCode (exact, any of), code and name (case-insensitive substring),
 * program (program code, case-insensitive, any of), and tradeItemId /
 * commodityTypeId (any of), matched against the orderable's `identifiers`
 * map under the `tradeItem` and `commodityType` keys. All given filters AND.
 */
function searchOrderables(store: DataStore, req: FastifyRequest): any[] {
  const q = (req.query ?? {}) as Record<string, any>;
  const ids = many(q.id);
  const exactCodes = many(q.exactCode);
  const code = last(q.code)?.toLowerCase();
  const name = last(q.name)?.toLowerCase();
  const programs = many(q.program).map((p) => p.toLowerCase());
  const tradeItemIds = many(q.tradeItemId);
  const commodityTypeIds = many(q.commodityTypeId);
  const programCode = (programId: string): string =>
    String((store.get('programs', programId) as Record<string, any> | undefined)?.code ?? '').toLowerCase();
  return (store.list('orderables') as Record<string, any>[]).filter(
    (o) =>
      (ids.length === 0 || ids.includes(o.id)) &&
      (exactCodes.length === 0 || exactCodes.includes(o.productCode)) &&
      (code === undefined || String(o.productCode ?? '').toLowerCase().includes(code)) &&
      (name === undefined || String(o.fullProductName ?? '').toLowerCase().includes(name)) &&
      (programs.length === 0 || (o.programs ?? []).some((p: any) => programs.includes(programCode(p.programId)))) &&
      (tradeItemIds.length === 0 || tradeItemIds.includes(o.identifiers?.tradeItem)) &&
      (commodityTypeIds.length === 0 || commodityTypeIds.includes(o.identifiers?.commodityType))
  );
}

/**
 * A GTIN-8/12/13/14 with a valid check digit, zero-padded to the 14-digit form
 * OpenLMIS stores; null when it is not one.
 */
function normalizeGtin(value: unknown): string | null {
  const raw = typeof value === 'string' ? value.trim() : '';
  if (!/^(\d{8}|\d{12}|\d{13}|\d{14})$/.test(raw)) return null;
  const digits = raw.padStart(14, '0').split('').map(Number);
  const sum = digits.slice(0, 13).reduce((acc, d, i) => acc + d * (i % 2 === 0 ? 3 : 1), 0);
  return (10 - (sum % 10)) % 10 === digits[13] ? raw.padStart(14, '0') : null;
}

const plugin: MockSystemPlugin = {
  name: 'openlmis',
  credential: {
    type: 'userpass',
    fields: [
      { name: 'baseUrl', role: 'url' },
      { name: 'username', role: 'username', value: 'admin' },
      { name: 'password', role: 'secret', secret: { charset: 'alnum', length: 16 } },
      { name: 'clientId', role: 'static', value: 'user-client' },
      { name: 'clientSecret', role: 'secret', secret: { charset: 'hex', length: 32 } },
    ],
  },

  usage,
  guide,

  async overrides(app: FastifyInstance, store: DataStore, _config: SystemConfig) {
    // The openlmis adaptor's authorize() hardcodes `Content-Type: application/json`
    // on the token request but sends no body (grant_type/username/password ride in
    // the query string), and get()/put() likewise set that header with a null body.
    // Fastify's built-in JSON parser 400s on an empty body, so replace it (scoped to
    // this system) with one that treats an empty body as `{}`.
    app.removeContentTypeParser('application/json');
    app.addContentTypeParser(
      'application/json',
      { parseAs: 'string' },
      (_req: unknown, body: string, done: (err: Error | null, body?: any) => void) => {
        if (!body || body.trim() === '') {
          done(null, {});
          return;
        }
        try {
          done(null, JSON.parse(body));
        } catch (err) {
          done(err as Error, undefined);
        }
      }
    );

    // --- OAuth2 token (accept any client credentials). ---
    app.post('/api/oauth/token', async (_req, reply) => {
      reply.code(200);
      return {
        access_token: 'mock_openlmis_token',
        token_type: 'bearer',
        expires_in: 3600,
        scope: 'read write',
        referenceDataUserId: randomUUID(),
      };
    });

    // --- Paginated reference-data + requisitions (Spring page envelope). ---
    for (const collection of ['facilities', 'orderables', 'requisitions', 'programs', 'manufacturers'] as const) {
      app.get(`/api/${collection}`, async (req) =>
        springPage(collection === 'orderables' ? searchOrderables(store, req) : store.list(collection), req)
      );

      app.get(`/api/${collection}/:id`, async (req, reply) => {
        const id = String((req.params as Record<string, any>).id);
        const found = store.get(collection, id);
        if (found === undefined) {
          reply.code(404);
          return { message: `${collection} ${id} not found`, messageKey: 'error.notFound' };
        }
        return found;
      });

      // Update a resource (PUT is a full replace in the reference-data API).
      // The controllers reject a body whose id names another record (400), and
      // an orderable update saves a new version (meta.versionNumber + 1).
      app.put(`/api/${collection}/:id`, async (req, reply) => {
        const id = String((req.params as Record<string, any>).id);
        const body = (req.body ?? {}) as Record<string, any>;
        if (body.id !== undefined && body.id !== id) {
          reply.code(400);
          return { message: `id in the body (${body.id}) does not match the path (${id})`, messageKey: `referenceData.error.${collection}.id.mismatch` };
        }
        const existing = store.get(collection, id) as Record<string, any> | undefined;
        const record: Record<string, any> = { ...(existing ?? {}), ...body, id };
        if (collection === 'orderables') {
          record.meta = { versionNumber: Number(existing?.meta?.versionNumber ?? 0) + 1, lastUpdated: nowIso() };
        }
        store.create(collection, id, record);
        return record;
      });
    }

    // --- Create a manufacturer (referencedata; code, name and countryCode are
    // required by the vendor schema). ---
    app.post('/api/manufacturers', async (req, reply) => {
      const body = (req.body ?? {}) as Record<string, any>;
      const missing = ['code', 'name', 'countryCode'].filter((k) => typeof body[k] !== 'string' || !body[k]);
      if (missing.length) {
        reply.code(400);
        return { message: `${missing.join(', ')} required`, messageKey: 'referenceData.error.manufacturer.invalid' };
      }
      const id = randomUUID();
      const record = { active: true, address: null, email: null, extraData: null, ...body, id };
      store.create('manufacturers', id, record);
      reply.code(201);
      return record;
    });

    // --- Trade items (referencedata). GET /api/tradeItems filters by gtin, then
    // id, then classificationId AND manufacturerId, in that order of precedence;
    // PUT /api/tradeItems creates, or updates in place when the id is stored. ---
    app.get('/api/tradeItems', async (req) => {
      const q = (req.query ?? {}) as Record<string, any>;
      const all = store.list('tradeItems') as Record<string, any>[];
      const gtin = normalizeGtin(last(q.gtin));
      if (last(q.gtin) !== undefined) return springPage(all.filter((t) => gtin !== null && t.gtin === gtin).slice(0, 1), req);
      const ids = many(q.id);
      if (ids.length) return springPage(all.filter((t) => ids.includes(t.id)), req);
      const classificationId = last(q.classificationId);
      const fullMatch = boolParam(q.fullMatch);
      const manufacturerIds = many(q.manufacturerId);
      return springPage(
        all.filter(
          (t) =>
            (classificationId === undefined ||
              (t.classifications ?? []).some((c: any) =>
                fullMatch ? c.classificationId === classificationId : String(c.classificationId).includes(classificationId)
              )) &&
            (manufacturerIds.length === 0 || (t.manufacturer && manufacturerIds.includes(t.manufacturer.id)))
        ),
        req
      );
    });

    // --- Lots (referencedata LotController / LotService). GET /api/lots filters
    // by tradeItemId (ignored when tradeItemIdIgnored=true) or orderableId (its
    // trade item identifier) but not both (400), exactCode (else lotCode,
    // case-insensitive substring), id, expirationDate and an inclusive
    // expirationDateFrom/To range. POST creates (201), PUT /:id replaces. ---
    app.get('/api/lots', async (req, reply) => {
      const q = (req.query ?? {}) as Record<string, any>;
      const tradeItemIds = many(q.tradeItemId);
      const orderableIds = many(q.orderableId);
      if (tradeItemIds.length && orderableIds.length) {
        reply.code(400);
        return { message: 'orderableId and tradeItemId cannot be used together', messageKey: 'referenceData.error.lot.orderableIdAndTradeItemId.usedTogether' };
      }
      let byTradeItem: string[] | null = null;
      if (orderableIds.length) {
        byTradeItem = orderableIds
          .map((id) => (store.get('orderables', id) as Record<string, any> | undefined)?.identifiers?.tradeItem)
          .filter((t): t is string => typeof t === 'string' && store.get('tradeItems', t) !== undefined);
        if (!byTradeItem.length) return springPage([], req);
      } else if (tradeItemIds.length && !boolParam(q.tradeItemIdIgnored)) {
        byTradeItem = tradeItemIds.filter((t) => store.get('tradeItems', t) !== undefined);
        if (!byTradeItem.length) return springPage([], req);
      }
      const exactCodes = many(q.exactCode);
      const lotCode = last(q.lotCode)?.toUpperCase();
      const ids = many(q.id);
      const expirationDate = last(q.expirationDate);
      const from = last(q.expirationDateFrom);
      const to = last(q.expirationDateTo);
      return springPage(
        (store.list('lots') as Record<string, any>[]).filter(
          (l) =>
            (byTradeItem === null || byTradeItem.includes(l.tradeItemId)) &&
            (exactCodes.length ? exactCodes.includes(l.lotCode) : lotCode === undefined || String(l.lotCode).toUpperCase().includes(lotCode)) &&
            (ids.length === 0 || ids.includes(l.id)) &&
            (expirationDate === undefined || l.expirationDate === expirationDate) &&
            (from === undefined || (l.expirationDate ?? '') >= from) &&
            (to === undefined || (l.expirationDate != null && l.expirationDate <= to))
        ),
        req
      );
    });

    app.get('/api/lots/:id', async (req, reply) => {
      const id = String((req.params as Record<string, any>).id);
      const found = store.get('lots', id);
      if (found === undefined) {
        reply.code(404);
        return { message: 'Lot not found', messageKey: 'referenceData.error.lot.notFound' };
      }
      return found;
    });

    const saveLot = (id: string, body: Record<string, any>, reply: FastifyReply) => {
      const bad = (message: string, messageKey: string) => {
        reply.code(400);
        return { message, messageKey };
      };
      if (typeof body.lotCode !== 'string' || !body.lotCode.trim()) return bad('Lot code is required', 'referenceData.error.lot.lotCode.required');
      if (typeof body.tradeItemId !== 'string' || store.get('tradeItems', body.tradeItemId) === undefined) {
        return bad('Trade item is required', 'referenceData.error.lot.tradeItem.required');
      }
      const clash = (store.list('lots') as Record<string, any>[]).some(
        (l) => l.id !== id && l.tradeItemId === body.tradeItemId && String(l.lotCode).toLowerCase() === body.lotCode.toLowerCase()
      );
      if (clash) return bad('Lot code must be unique.', 'referenceData.error.lot.lotCode.mustBeUnique');
      const record = {
        id,
        lotCode: body.lotCode,
        expirationDate: body.expirationDate ?? null,
        manufactureDate: body.manufactureDate ?? null,
        tradeItemId: body.tradeItemId,
        active: body.active ?? true,
      };
      store.create('lots', id, record);
      return record;
    };

    app.post('/api/lots', async (req, reply) => {
      const result = saveLot(randomUUID(), (req.body ?? {}) as Record<string, any>, reply);
      if (reply.statusCode !== 400) reply.code(201);
      return result;
    });

    app.put('/api/lots/:id', async (req, reply) => {
      const id = String((req.params as Record<string, any>).id);
      if (store.get('lots', id) === undefined) {
        reply.code(404);
        return { message: `Could not find lot with ID: ${id}`, messageKey: 'referenceData.error.lot.notFound.with.id' };
      }
      return saveLot(id, (req.body ?? {}) as Record<string, any>, reply);
    });

    app.put('/api/tradeItems', async (req, reply) => {
      const body = (req.body ?? {}) as Record<string, any>;
      const bad = (message: string, messageKey: string) => {
        reply.code(400);
        return { message, messageKey };
      };
      const existing = typeof body.id === 'string' ? (store.get('tradeItems', body.id) as Record<string, any> | undefined) : undefined;
      const manufacturers = store.list('manufacturers') as Record<string, any>[];

      // The manufacturer link: an explicit `manufacturer` wins (found by id,
      // else by code; null removes the link); without the key the name in
      // manufacturerOfTradeItem is resolved, and a blank one removes the link.
      let linked: Record<string, any> | undefined;
      if ('manufacturer' in body) {
        const ref = body.manufacturer;
        if (ref !== null) {
          if (typeof ref !== 'object' || (!ref.id && !ref.code)) {
            return bad('manufacturer needs an id or a code', 'referenceData.error.tradeItem.manufacturer.idOrCodeRequired');
          }
          linked = manufacturers.find((m) => (ref.id ? m.id === ref.id : m.code === ref.code));
          if (!linked) return bad('manufacturer is not registered', 'referenceData.error.tradeItem.manufacturer.notFound');
        }
      } else if (typeof body.manufacturerOfTradeItem === 'string' && body.manufacturerOfTradeItem.trim() !== '') {
        linked = manufacturers.find((m) => m.name === body.manufacturerOfTradeItem);
        if (!linked) return bad('manufacturer is not registered', 'referenceData.error.tradeItem.manufacturer.notFound');
      }
      if (linked && linked.active === false && linked.id !== existing?.manufacturer?.id) {
        return bad('manufacturer is inactive', 'referenceData.error.tradeItem.manufacturer.inactive');
      }

      // gtin is taken from the request, so an omitted one clears it.
      let gtin: string | undefined;
      if (body.gtin !== undefined && body.gtin !== null) {
        const normalized = normalizeGtin(body.gtin);
        if (normalized === null) return bad('gtin must be a GTIN-8, 12, 13 or 14 with a valid check digit', 'referenceData.error.gtin.invalid');
        gtin = normalized;
      }

      // Classifications replace the stored list when sent; omitted, they stay.
      let classifications = existing?.classifications ?? [];
      if (Array.isArray(body.classifications)) {
        const systems = body.classifications.map((c: any) => c?.classificationSystem);
        const blank = body.classifications.some(
          (c: any) => !String(c?.classificationSystem ?? '').trim() || !String(c?.classificationId ?? '').trim()
        );
        if (blank || new Set(systems).size !== systems.length) {
          return bad(
            'each classification needs a distinct classificationSystem and a classificationId',
            'referenceData.error.tradeItem.classification.invalid'
          );
        }
        classifications = body.classifications.map((c: any) => ({
          classificationSystem: c.classificationSystem,
          classificationId: c.classificationId,
        }));
      }

      const id = existing?.id ?? (typeof body.id === 'string' && body.id ? body.id : randomUUID());
      const record: Record<string, any> = {
        id,
        manufacturerOfTradeItem: linked ? linked.name : null,
        manufacturer: linked ? { id: linked.id, code: linked.code, name: linked.name } : null,
        ...(gtin === undefined ? {} : { gtin }),
        classifications,
      };
      store.create('tradeItems', id, record);
      return record;
    });

    // --- Commodity types (referencedata CommodityTypeController). The search
    // matches every given filter: name and classificationId as any part,
    // ignoring case; classificationSystem whole, ignoring case; parentId the
    // direct children only. Ordered by name ignoring case unless sort is given.
    // Responses nest the parent chain and omit a null parent (NON_NULL). ---
    const commodityType = (id: string, depth = 0): Record<string, any> | undefined => {
      const row = store.get('commodityTypes', id) as Record<string, any> | undefined;
      if (!row) return undefined;
      const { parentId, ...rest } = row;
      const parent = parentId && depth < 10 ? commodityType(parentId, depth + 1) : undefined;
      return parent ? { ...rest, parent } : rest;
    };
    const commodityTypeNotFound = (reply: any, id: string) => {
      reply.code(404);
      return { message: `Commodity type with id ${id} not found`, messageKey: 'referenceData.error.commodityType.notFound.withId' };
    };
    const sortKeys: Record<string, (c: Record<string, any>) => string> = {
      name: (c) => String(c.name ?? ''),
      classificationSystem: (c) => String(c.classificationSystem ?? ''),
      classificationId: (c) => String(c.classificationId ?? ''),
      'parent.name': (c) => String(c.parent?.name ?? ''),
    };

    app.get('/api/commodityTypes', async (req, reply) => {
      const q = (req.query ?? {}) as Record<string, any>;
      const contains = (value: unknown, part: string | undefined) =>
        part === undefined || String(value ?? '').toLowerCase().includes(part.toLowerCase());
      const name = last(q.name);
      const system = last(q.classificationSystem);
      const classificationId = last(q.classificationId);
      const parentId = last(q.parentId);
      const rows = (store.list('commodityTypes') as Record<string, any>[])
        .filter(
          (c) =>
            contains(c.name, name) &&
            (system === undefined || String(c.classificationSystem).toLowerCase() === system.toLowerCase()) &&
            contains(c.classificationId, classificationId) &&
            (parentId === undefined || c.parentId === parentId)
        )
        .map((c) => commodityType(c.id)!);
      const orders = many(q.sort).length ? many(q.sort) : ['name'];
      for (const order of orders) {
        const [prop] = order.split(',');
        if (!sortKeys[prop]) {
          reply.code(400);
          return { message: `Cannot sort commodity types by ${prop}`, messageKey: 'referenceData.error.commodityType.sort.invalid' };
        }
      }
      rows.sort((a, b) => {
        for (const order of orders) {
          const [prop, dir] = order.split(',');
          const cmp = sortKeys[prop](a).toLowerCase().localeCompare(sortKeys[prop](b).toLowerCase());
          if (cmp !== 0) return dir?.toLowerCase() === 'desc' ? -cmp : cmp;
        }
        return 0;
      });
      return springPage(rows, req);
    });

    app.get('/api/commodityTypes/:id', async (req, reply) => {
      const id = String((req.params as Record<string, any>).id);
      return commodityType(id) ?? commodityTypeNotFound(reply, id);
    });

    // The ids of the trade items that may fulfill for a commodity type: those
    // classified under its classificationId.
    app.get('/api/commodityTypes/:id/tradeItems', async (req, reply) => {
      const id = String((req.params as Record<string, any>).id);
      const found = store.get('commodityTypes', id) as Record<string, any> | undefined;
      if (!found) return commodityTypeNotFound(reply, id);
      return (store.list('tradeItems') as Record<string, any>[])
        .filter((t) => (t.classifications ?? []).some((c: any) => c.classificationId === found.classificationId))
        .map((t) => t.id);
    });

    // PUT /api/commodityTypes creates, or replaces the stored one with the same
    // id. name, classificationSystem and classificationId are required, and a
    // parent must name a stored commodity type by id.
    app.put('/api/commodityTypes', async (req, reply) => {
      const body = (req.body ?? {}) as Record<string, any>;
      const missing = ['name', 'classificationSystem', 'classificationId'].filter(
        (k) => typeof body[k] !== 'string' || !body[k].trim()
      );
      if (missing.length) {
        reply.code(400);
        return { message: `${missing.join(', ')} required`, messageKey: 'referenceData.error.commodityType.invalid' };
      }
      let parentId: string | null = null;
      if (body.parent != null) {
        parentId = typeof body.parent.id === 'string' ? body.parent.id : null;
        if (!parentId || !store.get('commodityTypes', parentId)) {
          reply.code(400);
          return { message: 'parent commodity type not found', messageKey: 'referenceData.error.commodityType.parent.notFound' };
        }
      }
      const id = typeof body.id === 'string' && body.id ? body.id : randomUUID();
      if (parentId === id) {
        reply.code(400);
        return { message: 'a commodity type cannot be its own parent', messageKey: 'referenceData.error.commodityType.parent.invalid' };
      }
      store.create('commodityTypes', id, {
        id,
        name: body.name,
        classificationSystem: body.classificationSystem,
        classificationId: body.classificationId,
        parentId,
      });
      return commodityType(id);
    });

    // --- Population-based forecasting (Bottom-Up Quantification service). ---
    // Page reads of the three configuration resources, with the filters the
    // vendor RAML declares for each.
    const buqFilters: Record<string, string[]> = {
      populationSegments: [],
      forecastingSettings: ['programId', 'orderableId'],
      supplyRatios: ['vaccineOrderableId', 'supplyOrderableId'],
    };
    for (const [collection, filters] of Object.entries(buqFilters)) {
      app.get(`/api/${collection}`, async (req) => {
        const q = (req.query ?? {}) as Record<string, any>;
        const rows = store
          .list(collection)
          .filter((row: any) => filters.every((f) => q[f] === undefined || row[f] === String(q[f])));
        const page = springPage(rows, req);
        // The BUQ page schemas declare `sort` as an array of sort orders.
        return { ...page, sort: [] };
      });
    }

    // POST /api/forecasts/prepare builds a DRAFT forecast for a facility, program
    // and target year: one VACCINE line item per forecasting setting of the
    // program, and one SUPPLY line item per supply ratio of those vaccines. The
    // arithmetic is the usual target-population method (population x segment
    // share x doses x coverage, grossed up for wastage, plus buffer months); the
    // real service's rounding may differ.
    app.post('/api/forecasts/prepare', async (req, reply) => {
      const body = (req.body ?? {}) as Record<string, any>;
      const bad = (message: string, messageKey: string, code = 400) => {
        reply.code(code);
        return { message, messageKey };
      };
      const missing = ['facilityId', 'programId', 'targetYear'].filter((k) => body[k] === undefined || body[k] === null);
      if (missing.length) return bad(`${missing.join(', ')} required`, 'buq.error.forecast.missingField');
      const targetYear = Number(body.targetYear);
      if (!Number.isInteger(targetYear) || targetYear < 1900 || targetYear > 2999) {
        return bad('targetYear must be from 1900 to 2999', 'buq.error.forecast.targetYear.invalid');
      }
      const facility = store.get('facilities', String(body.facilityId)) as Record<string, any> | undefined;
      if (!facility) return bad(`facility ${body.facilityId} not found`, 'buq.error.facility.notFound', 404);
      const program = store.get('programs', String(body.programId)) as Record<string, any> | undefined;
      if (!program) return bad(`program ${body.programId} not found`, 'buq.error.program.notFound', 404);
      const catchmentPopulation = body.catchmentPopulation ?? facility.extraData?.catchmentPopulation;
      if (!Number.isInteger(catchmentPopulation) || catchmentPopulation < 0) {
        return bad(
          'catchmentPopulation is not in the body and the facility has no extraData.catchmentPopulation',
          'buq.error.forecast.catchmentPopulation.missing'
        );
      }

      const lineItems: Record<string, any>[] = [];
      const settings = store.list('forecastingSettings').filter((s: any) => s.programId === program.id);
      for (const s of settings as Record<string, any>[]) {
        const segment = store.get('populationSegments', s.populationSegmentId) as Record<string, any> | undefined;
        const bufferMonths = s.bufferMonths ?? 1;
        const targetPopulation = Math.round((catchmentPopulation * (segment?.populationPercentage ?? 0)) / 100);
        const annualDemand = Math.ceil(
          (targetPopulation * s.dosesPerTarget * (s.coveragePercentage / 100)) / (1 - s.wastagePercentage / 100)
        );
        const bufferStock = Math.ceil((annualDemand * bufferMonths) / 12);
        lineItems.push({
          id: randomUUID(),
          orderableId: s.orderableId,
          type: 'VACCINE',
          populationSegmentId: s.populationSegmentId,
          dosesPerTarget: s.dosesPerTarget,
          coveragePercentage: s.coveragePercentage,
          wastagePercentage: s.wastagePercentage,
          bufferMonths,
          targetPopulation,
          annualDemand,
          bufferStock,
          forecastedAmount: annualDemand + bufferStock,
        });
      }
      for (const vaccine of [...lineItems]) {
        const ratios = store.list('supplyRatios').filter((r: any) => r.vaccineOrderableId === vaccine.orderableId);
        for (const r of ratios as Record<string, any>[]) {
          lineItems.push({
            id: randomUUID(),
            orderableId: r.supplyOrderableId,
            type: 'SUPPLY',
            forecastedAmount: Math.ceil(vaccine.forecastedAmount * r.ratio),
          });
        }
      }
      // An existing DRAFT is recalculated in place and a REJECTED one goes back to
      // DRAFT; a forecast in any other status is refused.
      const existing = (store.list('forecasts') as Record<string, any>[]).find(
        (f) => f.facilityId === facility.id && f.programId === program.id && f.targetYear === targetYear
      );
      if (existing && existing.status !== 'DRAFT' && existing.status !== 'REJECTED') {
        return bad(
          `A forecast for this facility, program and year already exists with status ${existing.status}. Only a forecast in DRAFT or REJECTED can be prepared again.`,
          'buq.error.forecast.notDraft'
        );
      }
      const now = nowIso();
      const forecast = {
        id: existing?.id ?? randomUUID(),
        facilityId: facility.id,
        programId: program.id,
        targetYear,
        status: 'DRAFT',
        catchmentPopulation,
        supervisoryNodeId: null,
        createdDate: existing?.createdDate ?? now,
        modifiedDate: now,
        lineItems,
        statusChanges:
          existing?.status === 'DRAFT' ? existing.statusChanges : [...(existing?.statusChanges ?? []), statusChange('DRAFT', now)],
      };
      store.create('forecasts', forecast.id, forecast);
      reply.code(201);
      // Products of the program that neither have a setting nor come along with one.
      const covered = new Set(lineItems.map((l) => l.orderableId));
      const productsWithoutSetting = (store.list('orderables') as Record<string, any>[])
        .filter((o) => (o.programs ?? []).some((x: any) => x.programId === program.id) && !covered.has(o.id))
        .map(({ id, productCode, fullProductName }) => ({ id, productCode, fullProductName }));
      return { ...forecast, productsWithoutSetting };
    });

    // The forecast workflow and search (OLMIS-8470; ForecastController,
    // ForecastService and Forecast in openlmis-buq). Checks and message keys are
    // the service's own. Rights are not modelled: the caller holds them all.
    const FORECAST_STATUSES = ['DRAFT', 'REJECTED', 'SUBMITTED', 'AUTHORIZED', 'IN_APPROVAL', 'APPROVED'];
    const FORECAST_ACTIONS: Record<string, string[]> = {
      submit: ['DRAFT', 'REJECTED'],
      authorize: ['SUBMITTED'],
      approve: ['AUTHORIZED', 'IN_APPROVAL'],
      reject: ['AUTHORIZED', 'IN_APPROVAL'],
      delete: ['DRAFT'],
    };
    const forecastError = (reply: FastifyReply, code: number, key: string, message: string) => {
      reply.code(code);
      return { message, messageKey: `buq.error.forecast.${key}` };
    };
    /** Search results carry no line items or status history. */
    const forecastSummary = ({ lineItems: _l, statusChanges: _s, ...forecast }: Record<string, any>) => forecast;
    const forecastPage = (rows: Record<string, any>[], req: FastifyRequest) => ({
      ...springPage(
        rows.sort((a, b) => a.createdDate.localeCompare(b.createdDate) || a.id.localeCompare(b.id)).map(forecastSummary),
        req
      ),
      sort: [],
    });

    app.get('/api/forecasts', async (req, reply) => {
      const q = (req.query ?? {}) as Record<string, any>;
      const invalid = (name: string, value: unknown) =>
        forecastError(
          reply,
          400,
          'search.parameter.invalid',
          `Invalid forecast search parameter ${name}: ${value}. The parameters are facilityId, programId, targetYear (a year) and status (DRAFT, REJECTED, SUBMITTED, AUTHORIZED, IN_APPROVAL or APPROVED).`
        );
      const known = ['facilityId', 'programId', 'targetYear', 'status', 'page', 'size', 'sort', 'access_token'];
      const unknown = Object.keys(q).find((k) => !known.includes(k));
      if (unknown) return invalid(unknown, q[unknown]);
      const targetYear = last(q.targetYear);
      if (targetYear !== undefined && !/^\s*\d+\s*$/.test(targetYear)) return invalid('targetYear', targetYear);
      const statuses = many(q.status).map((s) => s.trim());
      const badStatus = statuses.find((s) => !FORECAST_STATUSES.includes(s));
      if (badStatus !== undefined) return invalid('status', badStatus);
      const rows = (store.list('forecasts') as Record<string, any>[]).filter(
        (f) =>
          (q.facilityId === undefined || f.facilityId === last(q.facilityId)) &&
          (q.programId === undefined || f.programId === last(q.programId)) &&
          (targetYear === undefined || f.targetYear === Number(targetYear)) &&
          (!statuses.length || statuses.includes(f.status))
      );
      return forecastPage(rows, req);
    });

    app.get('/api/forecasts/forApproval', async (req, reply) => {
      const programId = last((req.query as Record<string, any>).programId);
      if (!programId) {
        reply.code(400);
        return { message: "Required request parameter 'programId' is not present", messageKey: 'buq.error.missingParameter' };
      }
      const waiting = (store.list('forecasts') as Record<string, any>[]).filter(
        (f) => f.programId === programId && FORECAST_ACTIONS.approve.includes(f.status)
      );
      return forecastPage(waiting, req);
    });

    /** The forecast in the path, or null after answering 404 (unknown) or 400 (wrong status for the action). */
    const findForecast = (req: FastifyRequest, reply: FastifyReply, action?: string) => {
      const id = String((req.params as Record<string, any>).id);
      const forecast = store.get('forecasts', id) as Record<string, any> | undefined;
      if (!forecast) return { error: forecastError(reply, 404, 'notFound', `Forecast not found for ID: ${id}.`) };
      if (action && !FORECAST_ACTIONS[action].includes(forecast.status)) {
        return { error: forecastError(reply, 400, 'status.invalid', `Cannot ${action} a forecast in status ${forecast.status}.`) };
      }
      return { forecast };
    };

    app.get('/api/forecasts/:id', async (req, reply) => {
      const { forecast, error } = findForecast(req, reply);
      return forecast ?? error;
    });

    app.delete('/api/forecasts/:id', async (req, reply) => {
      const { forecast, error } = findForecast(req, reply, 'delete');
      if (!forecast) return error;
      store.destroy('forecasts', forecast.id);
      return reply.code(204).send();
    });

    const moveForecast = (forecast: Record<string, any>, status: string, patch: Record<string, any> = {}, change = {}) => {
      const now = nowIso();
      const moved = {
        ...forecast,
        ...patch,
        status,
        modifiedDate: now,
        statusChanges: [...forecast.statusChanges, { ...statusChange(status, now), ...change }],
      };
      store.create('forecasts', forecast.id, moved);
      return moved;
    };

    app.post('/api/forecasts/:id/submit', async (req, reply) => {
      const { forecast, error } = findForecast(req, reply, 'submit');
      return forecast ? moveForecast(forecast, 'SUBMITTED') : error;
    });

    app.post('/api/forecasts/:id/authorize', async (req, reply) => {
      const { forecast, error } = findForecast(req, reply, 'authorize');
      return forecast ? moveForecast(forecast, 'AUTHORIZED', { supervisoryNodeId: IDS.supervisoryNodeBo }) : error;
    });

    // Approval ends at a node with a supply line or without a parent. The one
    // seeded node, Bo district, has no parent, so one approval is final.
    app.post('/api/forecasts/:id/approve', async (req, reply) => {
      const { forecast, error } = findForecast(req, reply, 'approve');
      return forecast ? moveForecast(forecast, 'APPROVED') : error;
    });

    app.post('/api/forecasts/:id/reject', async (req, reply) => {
      const { forecast, error } = findForecast(req, reply, 'reject');
      if (!forecast) return error;
      const body = (req.body ?? {}) as Record<string, any>;
      const reasons = body.rejectionReasonIds;
      if (!Array.isArray(reasons) || !reasons.length || reasons.some((r) => r === null)) {
        return forecastError(
          reply,
          400,
          'rejection.reasonRequired',
          'A rejection needs at least one rejection reason, and every reason needs an id.'
        );
      }
      return moveForecast(
        forecast,
        'REJECTED',
        { supervisoryNodeId: null },
        { rejection: { rejectionReasonIds: [...new Set(reasons.map(String))], generalComments: body.generalComments ?? null } }
      );
    });

    // --- Create a facility (referencedata). `code`, `geographicZone`, `type`,
    // `active` and `enabled` are required; the zone and type are references to
    // existing records, resolved here from the ones seeded facilities use. ---
    app.post('/api/facilities', async (req, reply) => {
      const body = (req.body ?? {}) as Record<string, any>;
      const bad = (message: string, messageKey: string) => {
        reply.code(400);
        return { message, messageKey };
      };
      if (typeof body.code !== 'string' || !body.code) return bad('code is required', 'referenceData.error.facility.code.required');
      const known = store.list('facilities') as Record<string, any>[];
      if (known.some((f) => f.code === body.code)) return bad(`facility code ${body.code} is already used`, 'referenceData.error.facility.code.duplicated');
      const zone = known.map((f) => f.geographicZone).find((z) => z?.id === body.geographicZone?.id);
      if (!zone) return bad('geographicZone does not exist', 'referenceData.error.geographicZone.notFound');
      const type = known.map((f) => f.type).find((x) => x?.id === body.type?.id);
      if (!type) return bad('type does not exist', 'referenceData.error.facilityType.notFound');
      const id = randomUUID();
      const record = { active: true, enabled: true, supportedPrograms: [], ...body, geographicZone: zone, type, id };
      store.create('facilities', id, record);
      reply.code(201);
      return record;
    });

    // --- Requisition search and workflow (requisition service). Search and the
    // workflow actions answer with the BasicRequisitionDto, not the full one. ---
    const basicRequisition = (r: Record<string, any>) => {
      const facility = store.get('facilities', r.facility?.id) as Record<string, any> | undefined;
      const program = store.get('programs', r.program?.id) as Record<string, any> | undefined;
      return {
        id: r.id,
        code: r.code ?? null,
        emergency: Boolean(r.emergency),
        reportOnly: false,
        ...(r.createdDate ? { createdDate: r.createdDate } : {}),
        ...(r.modifiedDate ? { modifiedDate: r.modifiedDate } : {}),
        status: r.status,
        statusChanges: r.statusChanges ?? null,
        processingPeriod: r.processingPeriod,
        facility: facility ? { id: facility.id, code: facility.code, name: facility.name } : r.facility,
        program: program ? { id: program.id, code: program.code, name: program.name } : r.program,
        extraData: r.extraData ?? {},
      };
    };

    app.get('/api/requisitions/search', async (req) => {
      const q = (req.query ?? {}) as Record<string, any>;
      const statuses = q.requisitionStatus === undefined ? null : ([] as string[]).concat(q.requisitionStatus);
      const rows = (store.list('requisitions') as Record<string, any>[]).filter(
        (r) =>
          (q.code === undefined || r.code === String(q.code)) &&
          (q.facility === undefined || r.facility?.id === q.facility) &&
          (q.program === undefined || r.program?.id === q.program) &&
          (statuses === null || statuses.includes(r.status)) &&
          (q.emergency === undefined || Boolean(r.emergency) === boolParam(q.emergency)) &&
          (q.modifiedDateFrom === undefined || (r.modifiedDate ?? '9999') >= String(q.modifiedDateFrom)) &&
          (q.modifiedDateTo === undefined || (r.modifiedDate ?? '') <= `${q.modifiedDateTo}T23:59:59Z`)
      );
      return { ...springPage(rows.map(basicRequisition), req), sort: [] };
    });

    // submit: INITIATED|REJECTED -> SUBMITTED; authorize: SUBMITTED -> AUTHORIZED;
    // approve: AUTHORIZED|IN_APPROVAL -> APPROVED. Any other starting status is a 400.
    const transitions: Record<string, { from: string[]; to: string }> = {
      submit: { from: ['INITIATED', 'REJECTED'], to: 'SUBMITTED' },
      authorize: { from: ['SUBMITTED'], to: 'AUTHORIZED' },
      approve: { from: ['AUTHORIZED', 'IN_APPROVAL'], to: 'APPROVED' },
    };
    for (const [action, { from, to }] of Object.entries(transitions)) {
      app.post(`/api/requisitions/:id/${action}`, async (req, reply) => {
        const id = String((req.params as Record<string, any>).id);
        const found = store.get('requisitions', id) as Record<string, any> | undefined;
        if (!found) {
          reply.code(404);
          return { message: `requisition ${id} not found`, messageKey: 'requisition.error.requisition.notFound' };
        }
        if (!from.includes(found.status)) {
          reply.code(400);
          return {
            message: `cannot ${action} a requisition in status ${found.status}`,
            messageKey: `requisition.error.${action}.invalidStatus`,
          };
        }
        const now = new Date().toISOString();
        const record = {
          ...found,
          status: to,
          modifiedDate: now,
          statusChanges: { ...(found.statusChanges ?? {}), [to]: { changeDate: now } },
        };
        store.create('requisitions', id, record);
        return basicRequisition(record);
      });
    }

    // --- Orders and proofs of delivery (fulfillment service). ---
    const ORDER_TYPES = ['REQUISITION', 'REQUISITION_LESS', 'TRANSFER_REQUEST', 'TRANSFER_PUSH'];
    const invalidType = (value: unknown, reply: FastifyReply) => {
      const bad = many(value).find((t) => !ORDER_TYPES.includes(t));
      if (bad === undefined) return null;
      reply.code(400);
      return {
        message: `The provided order type is not valid: ${bad}. Valid types: ${ORDER_TYPES.join(', ')}`,
        messageKey: 'fulfillment.error.order.invalidType',
      };
    };
    /** The list row (BasicOrderDto): an order without its line items. */
    const basicOrder = ({ orderLineItems: _l, statusMessages: _m, lastUpdaterId: _u, ...order }: Record<string, any>) => order;

    app.get('/api/orders', async (req, reply) => {
      const q = (req.query ?? {}) as Record<string, any>;
      const invalid = invalidType(q.type, reply);
      if (invalid) return invalid;
      const types = many(q.type);
      // requisitionless=true is REQUISITION_LESS and false is REQUISITION; transfers match neither.
      const byRequisition = q.requisitionless === undefined ? null : boolParam(q.requisitionless) ? 'REQUISITION_LESS' : 'REQUISITION';
      const statuses = q.status === undefined ? null : ([] as string[]).concat(q.status);
      const rows = (store.list('orders') as Record<string, any>[]).filter(
        (o) =>
          (q.supplyingFacilityId === undefined || o.supplyingFacility?.id === q.supplyingFacilityId) &&
          (q.requestingFacilityId === undefined || o.requestingFacility?.id === q.requestingFacilityId) &&
          (q.programId === undefined || o.program?.id === q.programId) &&
          (!types.length || types.includes(o.type)) &&
          (byRequisition === null || o.type === byRequisition) &&
          (statuses === null || statuses.includes(o.status))
      );
      return { ...springPage(rows.map(basicOrder), req), sort: [] };
    });

    app.get('/api/orders/:id', async (req, reply) => {
      const id = String((req.params as Record<string, any>).id);
      const order = store.get('orders', id);
      if (order) return order;
      reply.code(404);
      return { message: `Unable to find an order with ID: ${id}`, messageKey: 'fulfillment.error.order.notFound' };
    });

    // --- Stock transfers between facilities (fulfillment TransferController).
    // A partner request drafts an order (CREATING, quantities in dispensing
    // units) that sending turns into packs and ORDERED; a push ships stock at
    // once (SHIPPED) and opens its proof of delivery. Checks run in the
    // service's order, with its message keys. ---
    const transferError = (reply: FastifyReply, key: string, message: string) => {
      reply.code(400);
      return { message, messageKey: `fulfillment.error.${key}` };
    };
    // Valid sources and destinations are configured in stock management; here
    // every two seeded facilities that support the program are partners.
    const supports = (facility: any, programId: string): boolean =>
      (facility?.supportedPrograms ?? []).some((p: any) => p.id === programId);
    const partnersOf = (facilityId: string, programId: string): any[] =>
      supports(store.get('facilities', facilityId), programId)
        ? store.list('facilities', (f) => f.id !== facilityId && supports(f, programId))
        : [];
    const basicFacility = (id: string) => {
      const { code, name, active, enabled } = store.get('facilities', id) as Record<string, any>;
      return { id, code, name, active, enabled };
    };
    const checkPair = (from: string, to: string, programId: string, reply: FastifyReply) => {
      if (partnersOf(from, programId).some((f) => f.id === to)) return null;
      const name = (collection: string, id: string): string => store.get(collection, id)?.name ?? id;
      return transferError(
        reply,
        'transfer.invalidPair',
        `Facility ${name('facilities', from)} cannot transfer stock to facility ${name('facilities', to)} for program ${name('programs', programId)}. Check configuration of valid sources and destinations.`
      );
    };
    const required = (fields: Record<string, unknown>, reply: FastifyReply) => {
      const field = Object.keys(fields).find((k) => !fields[k]);
      return field ? transferError(reply, 'transfer.required', `The field ${field} is required for a transfer`) : null;
    };
    const lineItem = (orderableId: string, quantity: number) => {
      const orderable = store.get('orderables', orderableId) as Record<string, any>;
      return { id: randomUUID(), orderable, orderedQuantity: quantity, totalDispensingUnits: quantity * orderable.netContent };
    };
    const newTransfer = (type: string, status: string, supplying: string, receiving: string, programId: string, items: any[]) => {
      const id = randomUUID();
      const now = nowIso();
      const template = store.get('orders', IDS.transferRequestAct) as Record<string, any>;
      const { id: _id, code, name, active, periodsSkippable, showNonFullSupplyTab } = store.get('programs', programId) as Record<string, any>;
      const facility = basicFacility(receiving);
      return {
        id,
        externalId: null,
        emergency: false,
        facility,
        processingPeriod: null,
        createdDate: now,
        createdBy: template.createdBy,
        program: { id: programId, code, name, active, periodsSkippable, showNonFullSupplyTab },
        requestingFacility: facility,
        receivingFacility: facility,
        supplyingFacility: basicFacility(supplying),
        orderCode: `ORDER-${id}`,
        status,
        type,
        quotedCost: 0,
        orderLineItems: items,
        statusMessages: [],
        lastUpdaterId: IDS.userStoreManager,
        lastUpdater: { id: IDS.userStoreManager, href: null },
        lastUpdatedDate: now,
      };
    };

    app.get('/api/transfers/partners', async (req, reply) => {
      const q = (req.query ?? {}) as Record<string, any>;
      const invalid = required({ facilityId: q.facilityId, programId: q.programId, direction: q.direction }, reply);
      if (invalid) return invalid;
      return partnersOf(String(q.facilityId), String(q.programId)).map((f) => basicFacility(f.id));
    });

    // Line items of a request, or the validation error OrderValidator gives.
    const requestLines = (body: Record<string, any>, reply: FastifyReply): { items: any[] } | { error: any } => {
      const lines: any[] = body.orderLineItems ?? [];
      const ids = lines.map((l) => l.orderable?.id);
      if (new Set(ids).size !== ids.length) {
        reply.code(400);
        return { error: { message: 'Order contains duplicated products', messageKey: 'fulfillment.validationError.orderables.mustBeUnique' } };
      }
      const unknown = ids.find((id) => !store.get('orderables', String(id)));
      if (ids.length && unknown !== undefined) {
        return {
          error: transferError(reply, 'orderRequisitionLess.orderables.notFound', `Orderable ${unknown} not found for a requisition-less order line item during send`),
        };
      }
      if (lines.some((l) => !Number.isInteger(l.orderedQuantity))) {
        reply.code(400);
        return { error: { message: 'Order item quantity is required', messageKey: 'fulfillment.validationError.order.lineItems.quantity.required' } };
      }
      return { items: lines.map((l) => lineItem(l.orderable.id, l.orderedQuantity)) };
    };

    app.post('/api/transfers/requests', async (req, reply) => {
      const body = (req.body ?? {}) as Record<string, any>;
      const requesting = body.requestingFacility?.id;
      const supplying = body.supplyingFacility?.id;
      const programId = body.program?.id;
      const invalid =
        required({ requestingFacility: requesting, supplyingFacility: supplying, program: programId }, reply) ??
        checkPair(supplying, requesting, programId, reply);
      if (invalid) return invalid;
      const lines = requestLines(body, reply);
      if ('error' in lines) return lines.error;
      const order = newTransfer('TRANSFER_REQUEST', 'CREATING', supplying, requesting, programId, lines.items);
      store.create('orders', order.id, order);
      reply.code(201);
      return order;
    });

    /** Shared by update and send: save the body's line items on a drafted request. */
    const saveRequest = (req: FastifyRequest, reply: FastifyReply): { order: Record<string, any> } | { error: any } => {
      const id = String((req.params as Record<string, any>).id);
      const found = store.get('orders', id) as Record<string, any> | undefined;
      if (!found) {
        reply.code(404);
        return { error: { message: `Unable to find an order with ID: ${id}`, messageKey: 'fulfillment.error.order.notFound' } };
      }
      if (found.type !== 'TRANSFER_REQUEST') {
        return { error: transferError(reply, 'transfer.notTransferRequest', `Order ${id} is not a transfer request`) };
      }
      const lines = requestLines((req.body ?? {}) as Record<string, any>, reply);
      if ('error' in lines) return lines;
      if (found.status !== 'CREATING') {
        return {
          error: transferError(reply, 'orderUpdate.invalidStatus', 'Incorrect order status. You can manually update only orders with CREATING status'),
        };
      }
      return { order: { ...found, orderLineItems: lines.items, lastUpdatedDate: nowIso() } };
    };

    app.put('/api/transfers/requests/:id', async (req, reply) => {
      const saved = saveRequest(req, reply);
      if ('error' in saved) return saved.error;
      store.create('orders', saved.order.id, saved.order);
      return saved.order;
    });

    app.put('/api/transfers/requests/:id/send', async (req, reply) => {
      const saved = saveRequest(req, reply);
      if ('error' in saved) return saved.error;
      const { order } = saved;
      if (!order.orderLineItems.some((l: any) => l.orderedQuantity > 0)) {
        return transferError(reply, 'transfer.nothingToSend', 'Nothing to send: add at least one product with a quantity greater than zero');
      }
      // Every seeded orderable rounds a part pack up.
      const orderLineItems = order.orderLineItems.map((l: any) =>
        lineItem(l.orderable.id, Math.ceil(l.orderedQuantity / l.orderable.netContent))
      );
      store.create('orders', order.id, { ...order, orderLineItems, status: 'ORDERED' });
      return reply.code(200).send();
    });

    app.post('/api/transfers/send', async (req, reply) => {
      const body = (req.body ?? {}) as Record<string, any>;
      const { supplyingFacilityId, receivingFacilityId, programId } = body;
      const invalid =
        required({ supplyingFacilityId, receivingFacilityId, programId }, reply) ??
        checkPair(supplyingFacilityId, receivingFacilityId, programId, reply);
      if (invalid) return invalid;
      const lines: any[] = body.lineItems ?? [];
      if (!lines.length) {
        return transferError(reply, 'transfer.nothingToSend', 'Nothing to send: add at least one product with a quantity greater than zero');
      }
      const seen = new Set<string>();
      const packs = new Map<string, number>();
      for (const { orderable, lotId = null, quantity } of lines) {
        const missingField = required({ 'lineItems.orderable': orderable?.id, 'lineItems.orderable.versionNumber': orderable?.versionNumber }, reply);
        if (missingField) return missingField;
        if (!(quantity > 0)) {
          return transferError(reply, 'transfer.invalidQuantity', `Quantity of orderable ${orderable.id} must be greater than zero, but was ${quantity ?? null}`);
        }
        const key = `${orderable.id}/${lotId}`;
        if (seen.has(key)) {
          return transferError(reply, 'transfer.duplicateLineItem', `Orderable ${orderable.id} with lot ${lotId} is listed more than once`);
        }
        seen.add(key);
        packs.set(orderable.id, (packs.get(orderable.id) ?? 0) + quantity);
      }
      const unknown = lines.find((l) => store.get('orderables', l.orderable.id)?.meta?.versionNumber !== l.orderable.versionNumber);
      if (unknown) {
        const { id, versionNumber } = unknown.orderable;
        return transferError(reply, 'transfer.orderableNotFound', `Orderable ${id} in version ${versionNumber} was not found`);
      }
      // Stock management rejects an issue larger than the stock on hand, and then nothing is saved.
      const items = [...packs].map(([id, quantity]) => lineItem(id, quantity));
      const issues = items.map((item) => ({
        units: item.totalDispensingUnits,
        code: item.orderable.productCode as string,
        card: store.list(
          'stockCards',
          (c) => c.facilityId === supplyingFacilityId && c.programId === programId && c.orderableId === item.orderable.id
        )[0],
      }));
      const short = issues.find(({ card, units }) => (card?.stockOnHand ?? 0) < units);
      if (short) {
        reply.code(400);
        return {
          message: `Not enough stock of ${short.code}: ${short.card?.stockOnHand ?? 0} on hand, ${short.units} to issue`,
          messageKey: 'stockmanagement.error.event.debit.quantity.exceed.stockOnHand',
        };
      }
      for (const { card, units } of issues) {
        store.create('stockCards', card.id, { ...card, stockOnHand: card.stockOnHand - units, processedDate: nowIso().slice(0, 10) });
      }
      const order = newTransfer('TRANSFER_PUSH', 'SHIPPED', supplyingFacilityId, receivingFacilityId, programId, items);
      store.create('orders', order.id, order);
      const podId = randomUUID();
      store.create('proofsOfDelivery', podId, {
        id: podId,
        status: 'INITIATED',
        shipment: { id: randomUUID(), href: null },
        orderId: order.id,
        lineItems: lines.map((l) => ({
          id: randomUUID(),
          orderable: { id: l.orderable.id, href: null, versionNumber: l.orderable.versionNumber },
          ...(l.lotId ? { lot: { id: l.lotId, href: null } } : {}),
          quantityAccepted: null,
          quantityRejected: null,
          useVvm: false,
        })),
        deliveredBy: null,
        receivedDate: null,
      });
      reply.code(201);
      return order;
    });

    app.get('/api/proofsOfDelivery', async (req, reply) => {
      const q = (req.query ?? {}) as Record<string, any>;
      const invalid = invalidType(q.type, reply);
      if (invalid) return invalid;
      const types = many(q.type);
      const rows = (store.list('proofsOfDelivery') as Record<string, any>[])
        .filter(
          (pod) =>
            (q.orderId === undefined || pod.orderId === q.orderId) &&
            (!types.length || types.includes(store.get('orders', pod.orderId)?.type)) &&
            (q.shipmentId === undefined || pod.shipment?.id === q.shipmentId)
        )
        .map(({ orderId: _orderId, ...pod }) => pod);
      return { ...springPage(rows, req), sort: [] };
    });

    // --- Stock on hand (stockmanagement v2 summaries): one entry per product
    // with a stock card at the facility under the program. ---
    app.get('/api/v2/stockCardSummaries', async (req, reply) => {
      const q = (req.query ?? {}) as Record<string, any>;
      if (!q.facilityId || !q.programId) {
        reply.code(400);
        return { message: 'facilityId and programId are required', messageKey: 'stockmanagement.error.stockCardSummaries.missingParameters' };
      }
      const ref = (resource: string, id: string) => ({ id, href: `/api/${resource}/${id}` });
      const rows = (store.list('stockCards') as Record<string, any>[])
        .filter(
          (c) =>
            c.facilityId === q.facilityId &&
            c.programId === q.programId &&
            (q.orderableId === undefined || ([] as string[]).concat(q.orderableId).includes(c.orderableId)) &&
            (!boolParam(q.nonEmptyOnly) || c.stockOnHand > 0)
        )
        .map((c) => ({
          orderable: ref('orderables', c.orderableId),
          stockOnHand: c.stockOnHand,
          canFulfillForMe: [
            {
              stockCard: ref('stockCards', c.id),
              orderable: ref('orderables', c.orderableId),
              stockOnHand: c.stockOnHand,
              processedDate: c.processedDate,
            },
          ],
        }));
      return { ...springPage(rows, req), sort: [] };
    });

    // --- Record a stock event by code (stockmanagement public API): facility,
    // program and orderable are codes, not UUIDs. Answers 201 with the new
    // event's id as a bare JSON string. The mock stores the event but does not
    // move stock on hand: whether a reason debits or credits is configuration
    // the mock does not carry. ---
    app.post('/api/public/stockEvents', async (req, reply) => {
      const body = (req.body ?? {}) as Record<string, any>;
      const bad = (message: string, messageKey: string) => {
        reply.code(400);
        return { message, messageKey };
      };
      const facility = (store.list('facilities') as Record<string, any>[]).find((f) => f.code === body.facility);
      if (!facility) return bad(`facility ${body.facility} not found`, 'stockmanagement.error.event.facility.invalid');
      const program = (store.list('programs') as Record<string, any>[]).find((p) => p.code === body.program);
      if (!program) return bad(`program ${body.program} not found`, 'stockmanagement.error.event.program.invalid');
      if (!Array.isArray(body.items) || body.items.length === 0) {
        return bad('at least one item is required', 'stockmanagement.error.event.noLineItems');
      }
      const orderables = store.list('orderables') as Record<string, any>[];
      for (const item of body.items as Record<string, any>[]) {
        if (!orderables.some((o) => o.productCode === item?.orderable)) {
          return bad(`orderable ${item?.orderable} not found`, 'stockmanagement.error.event.orderable.invalid');
        }
        if (!Number.isInteger(item.quantity) || item.quantity < 0) {
          return bad('quantity must be a non-negative integer', 'stockmanagement.error.event.quantity.invalid');
        }
      }
      const id = randomUUID();
      store.create('stockEvents', id, { ...body, id, facilityId: facility.id, programId: program.id });
      reply.code(201).type('application/json');
      return JSON.stringify(id);
    });

    // Every initiated requisition gets a human-readable code (OLMIS-8447). The
    // service's default REQUISITION_CODE_PATTERN is
    // REQ-{facilityCode}-{programCode}-{date:yyyyMM}-{seq:4}, with the counter
    // kept per facility, program, year and month.
    const requisitionCode = (facilityId: unknown, programId: unknown): string => {
      const facility = store.get('facilities', String(facilityId)) as Record<string, any> | undefined;
      const program = store.get('programs', String(programId)) as Record<string, any> | undefined;
      const prefix = `REQ-${facility?.code ?? 'UNKNOWN'}-${program?.code ?? 'UNKNOWN'}-${nowIso().slice(0, 7).replace('-', '')}-`;
      const used = (store.list('requisitions') as Record<string, any>[])
        .map((r) => (typeof r.code === 'string' && r.code.startsWith(prefix) ? Number(r.code.slice(prefix.length)) : 0))
        .reduce((a, b) => Math.max(a, b), 0);
      return `${prefix}${String(used + 1).padStart(4, '0')}`;
    };

    // --- Create a requisition (POST /api/requisitions/initiate is the real
    // trigger; accept a plain POST /api/requisitions for the generic adaptor). ---
    app.post('/api/requisitions', async (req, reply) => {
      const body = (req.body ?? {}) as Record<string, any>;
      const id = typeof body.id === 'string' && body.id ? body.id : randomUUID();
      const record = { status: 'INITIATED', emergency: false, ...body, id };
      store.create('requisitions', id, record);
      reply.code(201);
      return record;
    });

    // POST /api/requisitions/initiate?program=&facility=&emergency= — OpenLMIS's
    // real initiate endpoint; creates a skeleton requisition. The spec marks
    // program, facility and emergency as required query parameters; the mock is
    // lenient about their presence (like the rest of its accept-all surface) but
    // honours every one of them.
    app.post('/api/requisitions/initiate', async (req, reply) => {
      const q = (req.query ?? {}) as Record<string, any>;
      const id = randomUUID();
      const record = {
        id,
        code: requisitionCode(q.facility, q.program),
        status: 'INITIATED',
        emergency: boolParam(q.emergency),
        program: { id: q.program },
        facility: { id: q.facility },
        processingPeriod: { id: q.processingPeriod },
        requisitionLineItems: [],
      };
      store.create('requisitions', id, record);
      reply.code(201);
      return record;
    });
  },

  seed,
};

export default plugin;
