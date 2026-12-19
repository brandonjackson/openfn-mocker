import { randomUUID } from 'node:crypto';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { MockSystemPlugin, SystemConfig } from '../types.js';
import type { DataStore } from '../../store.js';
import { paginate } from '../../engine/response-generator.js';
import { seed } from './seed.js';
import { usage } from './usage.js';
import { guide } from './guide.js';

const nowIso = (): string => new Date().toISOString();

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
      const forecast = {
        id: randomUUID(),
        facilityId: facility.id,
        programId: program.id,
        targetYear,
        status: 'DRAFT',
        catchmentPopulation,
        lineItems,
      };
      store.create('forecasts', forecast.id, forecast);
      reply.code(201);
      return forecast;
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
    app.get('/api/orders', async (req) => {
      const q = (req.query ?? {}) as Record<string, any>;
      const statuses = q.status === undefined ? null : ([] as string[]).concat(q.status);
      const rows = (store.list('orders') as Record<string, any>[]).filter(
        (o) =>
          (q.supplyingFacilityId === undefined || o.supplyingFacility?.id === q.supplyingFacilityId) &&
          (q.requestingFacilityId === undefined || o.requestingFacility?.id === q.requestingFacilityId) &&
          (q.programId === undefined || o.program?.id === q.programId) &&
          (statuses === null || statuses.includes(o.status))
      );
      return { ...springPage(rows, req), sort: [] };
    });

    app.get('/api/proofsOfDelivery', async (req) => {
      const q = (req.query ?? {}) as Record<string, any>;
      const rows = (store.list('proofsOfDelivery') as Record<string, any>[])
        .filter(
          (pod) =>
            (q.orderId === undefined || pod.orderId === q.orderId) &&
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
