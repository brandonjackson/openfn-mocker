import type { FastifyReply } from 'fastify';
import type { DataStore } from '../../store.js';
import type { SystemConfig } from '../types.js';
import { genUid } from './seed.js';
import { ADMIN_USER } from './metadata.js';
import { fieldsOf, listEnvelope, many, pageOf, selectFields, unpaged, type Query } from './query.js';

/**
 * The DHIS2 endpoints that are not plain metadata CRUD: tracker, aggregate data
 * values, analytics, the data store, the current user, system settings and so
 * on. They live in one table because DHIS2 serves each of them twice, at
 * /api/{path} and at /api/{version}/{path}: the plugin registers every entry as
 * its own route, and its /api/* wildcard looks a versioned path up here.
 *
 * Read responses are modelled on ones captured from the project's own 2.43.3
 * demo instance (play.im.dhis2.org) in December 2026; write responses on the
 * developer guide at docs.dhis2.org.
 */

export interface ServiceRequest {
  params: Record<string, string>;
  query: Query;
  body: any;
}

export interface Service {
  method: 'GET' | 'POST' | 'PUT' | 'DELETE';
  /** Path under /api, with `:name` segments ('/dataStore/:namespace/:key'). */
  path: string;
  handler: (req: ServiceRequest, reply: FastifyReply) => unknown;
}

const isObject = (v: unknown): v is Record<string, any> => v !== null && typeof v === 'object' && !Array.isArray(v);

/** DHIS2's error WebMessage. */
export function errorMessage(reply: FastifyReply, code: 404 | 409, message: string, errorCode?: string) {
  reply.code(code);
  return {
    httpStatus: code === 404 ? 'Not Found' : 'Conflict',
    httpStatusCode: code,
    status: 'ERROR',
    message,
    ...(errorCode ? { errorCode } : {}),
  };
}

export const notFound = (reply: FastifyReply, type: string, id: string) =>
  errorMessage(reply, 404, `${type} with id ${id} could not be found.`, 'E1005');

/** A success WebMessage; `errorCode` is absent, as DHIS2 only sets it on errors. */
function webMessage(message: string, extra: Record<string, unknown> = {}, code: 200 | 201 = 200) {
  return { httpStatus: code === 201 ? 'Created' : 'OK', httpStatusCode: code, status: 'OK', message, ...extra };
}

const importSummary = (counts: Partial<Record<'imported' | 'updated' | 'ignored' | 'deleted', number>>, extra = {}) =>
  webMessage('Import was successful.', {
    response: {
      responseType: 'ImportSummary',
      status: 'SUCCESS',
      importCount: { imported: 0, updated: 0, ignored: 0, deleted: 0, ...counts },
      ...extra,
    },
  });

/**
 * New Tracker API (/api/tracker) object types, mapped to their store collection,
 * the id field carried inside each object, and the bundleReport type key.
 */
const TRACKER_TYPES: Record<string, { idField: string; reportType: string; label: string }> = {
  trackedEntities: { idField: 'trackedEntity', reportType: 'TRACKED_ENTITY', label: 'TrackedEntity' },
  events: { idField: 'event', reportType: 'EVENT', label: 'Event' },
  enrollments: { idField: 'enrollment', reportType: 'ENROLLMENT', label: 'Enrollment' },
  relationships: { idField: 'relationship', reportType: 'RELATIONSHIP', label: 'Relationship' },
};

/** Id of the "default" category option combo, which DHIS2 fills in when a data value names none. */
const DEFAULT_COC = 'HllvX50cXC0';

const PERIOD_TYPES = [
  { name: 'Daily', displayName: 'Daily', isoDuration: 'P1D', isoFormat: 'yyyyMMdd', frequencyOrder: 1 },
  { name: 'Weekly', displayName: 'Weekly', isoDuration: 'P7D', isoFormat: 'yyyyWn', frequencyOrder: 7 },
  { name: 'Monthly', displayName: 'Monthly', isoDuration: 'P1M', isoFormat: 'yyyyMM', frequencyOrder: 30 },
  { name: 'Quarterly', displayName: 'Quarterly', isoDuration: 'P3M', isoFormat: 'yyyyQn', frequencyOrder: 91 },
  { name: 'Yearly', displayName: 'Yearly', isoDuration: 'P1Y', isoFormat: 'yyyy', frequencyOrder: 365 },
];

/** The metadata types /api/schemas and /api/resources describe: name, plural, Java class, import order. */
const SCHEMAS: [string, string, string, number][] = [
  ['dataElement', 'dataElements', 'dataelement.DataElement', 1300],
  ['organisationUnit', 'organisationUnits', 'organisationunit.OrganisationUnit', 1310],
  ['program', 'programs', 'program.Program', 1320],
  ['trackedEntityType', 'trackedEntityTypes', 'trackedentity.TrackedEntityType', 1330],
  ['dataSet', 'dataSets', 'dataset.DataSet', 1340],
  ['optionSet', 'optionSets', 'option.OptionSet', 1350],
  ['option', 'options', 'option.Option', 1360],
];

/** 'trackedEntityTypes' -> 'Tracked Entity Types'. */
const titleCase = (s: string) => s.replace(/([A-Z])/g, ' $1').replace(/^./, (c) => c.toUpperCase());

/** '202401' -> 'January 2024'; other period types keep their ISO id. */
function periodName(pe: string): string {
  const m = /^(\d{4})(0[1-9]|1[0-2])$/.exec(pe);
  if (!m) return pe;
  return new Date(Date.UTC(+m[1], +m[2] - 1, 1)).toLocaleString('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' });
}

/** A stable number for a dx/pe/ou cell nothing was reported for, so the same query repeats its answer. */
function demoValue(key: string): number {
  let h = 0;
  for (const ch of key) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return 20 + (h % 180);
}

const HEADER = (name: string, column: string, valueType = 'TEXT', type = 'java.lang.String', meta = true) => ({
  name,
  column,
  valueType,
  type,
  hidden: false,
  meta,
});

export function services(store: DataStore, config: SystemConfig, baseUrl: string): Service[] {
  const version = (config.version as string) || '2.39';
  /** 2.41 renamed the tracker export's `instances` to the type's own name and moved paging into `pager`. */
  const minor = Number(/^(?:2\.)?(\d+)/.exec(version)?.[1] ?? 39);

  const systemInfo = () => ({
    version,
    revision: '9d9dcf1',
    serverDate: new Date().toISOString(),
    contextPath: baseUrl,
    // The session lifetime in seconds: the one field DHIS2 marks required on
    // this resource, plus the locale/calendar context a client reads with it.
    sessionTimeout: 3600,
    calendar: 'iso8601',
    dateFormat: 'yyyy-mm-dd',
    serverTimeZoneId: 'Etc/UTC',
  });

  // --- org unit helpers ---------------------------------------------------
  const orgUnit = (id: string) => store.get('organisationUnits', id);
  const levelOf = (nameOrNumber: string): number | undefined =>
    /^\d+$/.test(nameOrNumber)
      ? Number(nameOrNumber)
      : store.list('organisationUnitLevels').find((l) => l.id === nameOrNumber)?.level;
  /** Resolve an `ou:` dimension: uids, `LEVEL-2` and `OU_GROUP-<uid>`. */
  const resolveOrgUnits = (items: string[]): any[] => {
    const levels = items.filter((i) => i.startsWith('LEVEL-')).map((i) => levelOf(i.slice(6)));
    const groups = items.filter((i) => i.startsWith('OU_GROUP-')).map((i) => i.slice(9));
    const named = items.filter((i) => !i.startsWith('LEVEL-') && !i.startsWith('OU_GROUP-'));
    const inBoundary = (ou: any) => named.length === 0 || named.some((id) => String(ou.path ?? '').includes(id));
    if (!levels.length && !groups.length) return named.map(orgUnit).filter(Boolean);
    return store.list('organisationUnits').filter(
      (ou) =>
        inBoundary(ou) &&
        (levels.includes(ou.level) ||
          groups.some((g) => (store.get('organisationUnitGroups', g)?.organisationUnits ?? []).some((o: any) => o.id === ou.id)))
    );
  };
  const nameOf = (id: string): string | undefined => {
    for (const c of ['dataElements', 'indicators', 'dataSets', 'programIndicators', 'organisationUnits']) {
      const hit = store.get(c, id);
      if (hit) return hit.name;
    }
    return undefined;
  };

  // --- aggregate data values ----------------------------------------------
  /** Every stored data value, flattened out of the sets it arrived in. */
  const allDataValues = () =>
    store.list('dataValueSets').flatMap((set) =>
      (Array.isArray(set?.dataValues) ? set.dataValues : []).map((dv: any) => ({
        set,
        value: { period: set.period, orgUnit: set.orgUnit, ...dv },
      }))
    );
  const sameCell = (v: any, q: { de?: string; pe?: string; ou?: string; co?: string }) =>
    v.dataElement === q.de && v.period === q.pe && v.orgUnit === q.ou && (v.categoryOptionCombo ?? DEFAULT_COC) === (q.co ?? DEFAULT_COC);

  const analytics = (query: Query) => {
    const dims = new Map(
      [...many(query.dimension), ...many(query.filter)].map((d) => {
        const [name, ...rest] = d.split(':');
        return [name, rest.join(':').split(';').filter(Boolean)] as const;
      })
    );
    const dx = dims.get('dx') ?? [];
    const pe = dims.get('pe') ?? [];
    const ou = resolveOrgUnits(dims.get('ou') ?? []);
    const values = allDataValues().map((d) => d.value);
    const headers = [HEADER('dx', 'Data'), HEADER('pe', 'Period'), HEADER('ou', 'Organisation unit')].filter((h) => dims.has(h.name));
    headers.push(HEADER('value', 'Value', 'NUMBER', 'java.lang.Double', false));
    const cells = (list: string[], present: boolean) => (present ? list : ['']);
    const rows: string[][] = [];
    for (const x of cells(dx, dims.has('dx'))) {
      for (const p of cells(pe, dims.has('pe'))) {
        for (const o of cells(ou.map((u) => u.id), dims.has('ou'))) {
          // Values reported to this mock roll up the hierarchy; anything else gets a stable demo number.
          const reported = values.filter(
            (v) => v.dataElement === x && (!p || v.period === p) && (!o || String(orgUnit(v.orgUnit)?.path ?? v.orgUnit).includes(o))
          );
          const value = reported.length ? reported.reduce((n, v) => n + Number(v.value), 0) : demoValue(x + p + o);
          rows.push([...(dims.has('dx') ? [x] : []), ...(dims.has('pe') ? [p] : []), ...(dims.has('ou') ? [o] : []), `${value}.0`]);
        }
      }
    }
    const items: Record<string, { name: string }> = {};
    for (const x of dx) items[x] = { name: nameOf(x) ?? x };
    for (const p of pe) items[p] = { name: periodName(p) };
    for (const o of ou) items[o.id] = { name: o.name };
    return {
      headers,
      metaData: {
        items: { ...items, dx: { name: 'Data' }, pe: { name: 'Period' }, ou: { name: 'Organisation unit' } },
        dimensions: { dx, pe, ou: ou.map((o) => o.id), co: [] },
      },
      rows,
      // The grid reports its own dimensions: `width`/`headerWidth` count the
      // columns, `visibleWidth` the non-hidden ones and `height` the rows.
      // `lastDataRow` is a flag, not an index.
      width: headers.length,
      height: rows.length,
      headerWidth: headers.length,
      visibleWidth: headers.length,
      lastDataRow: false,
    };
  };

  /** Line-listed events (/api/analytics/events/query/{program}). */
  const eventAnalytics = (program: string, query: Query) => {
    const headers = [
      HEADER('psi', 'Event'),
      HEADER('ps', 'Program stage'),
      HEADER('eventdate', 'Report date', 'DATETIME', 'java.time.LocalDateTime'),
      HEADER('ouname', 'Organisation unit name'),
      HEADER('ou', 'Organisation unit'),
    ];
    const all = store
      .list('events')
      .filter((e) => e.program === program && (!query.stage || e.programStage === query.stage))
      .map((e) => [
        String(e.event),
        String(e.programStage ?? ''),
        String(e.occurredAt ?? e.eventDate ?? '').replace('T', ' '),
        String(orgUnit(e.orgUnit)?.name ?? ''),
        String(e.orgUnit ?? ''),
      ]);
    const { page, pageSize, pageCount, slice } = pageOf(all, query);
    return {
      headers,
      metaData: {
        pager: { page, pageSize, pageCount, total: all.length },
        items: { [program]: { name: store.get('programs', program)?.name ?? program } },
        dimensions: { pe: [], ou: [...new Set(slice.map((r) => r[4]))] },
      },
      rows: slice,
      width: headers.length,
      height: slice.length,
      headerWidth: headers.length,
      visibleWidth: headers.length,
      lastDataRow: false,
    };
  };

  // --- tracker ---------------------------------------------------------------
  const TRACKER_COUNT = { CREATE: 'created', UPDATE: 'updated', DELETE: 'deleted' } as const;

  /** POST /api/tracker: import trackedEntities/events/enrollments/relationships. */
  const importTracker = (body: any, query: Query) => {
    const strategy = String(query.importStrategy ?? 'CREATE_AND_UPDATE').toUpperCase();
    const stats = () => ({ created: 0, updated: 0, deleted: 0, ignored: 0, total: 0 });
    const totals = stats();
    const typeReportMap: Record<string, any> = {};
    for (const [key, meta] of Object.entries(TRACKER_TYPES)) {
      const items: any[] = Array.isArray(body?.[key]) ? body[key] : [];
      if (!items.length) continue;
      const own = stats();
      const objectReports = items.map((item, index) => {
        const o = isObject(item) ? item : {};
        const uid = o[meta.idField] ? String(o[meta.idField]) : genUid();
        const exists = store.get(key, uid) !== undefined;
        let outcome: keyof typeof own;
        if (strategy === 'DELETE') {
          // DHIS2 rejects an unknown uid (409, E1063 and friends); the mock
          // counts it as ignored, so a job can be tried with a made-up uid.
          outcome = store.destroy(key, uid) ? TRACKER_COUNT.DELETE : 'ignored';
        } else {
          // The mock merges an update into what it holds.
          store.create(key, uid, { ...(exists ? store.get(key, uid) : {}), ...o, [meta.idField]: uid });
          outcome = exists ? TRACKER_COUNT.UPDATE : TRACKER_COUNT.CREATE;
        }
        own[outcome]++;
        own.total++;
        totals[outcome]++;
        totals.total++;
        return { trackerType: meta.reportType, uid, index, errorReports: [] };
      });
      typeReportMap[meta.reportType] = { trackerType: meta.reportType, stats: own, objectReports };
    }
    return {
      status: 'OK',
      validationReport: { errorReports: [], warningReports: [] },
      stats: totals,
      bundleReport: { status: 'OK', stats: totals, typeReportMap },
    };
  };

  const listTracker = (type: string, query: Query) => {
    const wanted = {
      program: many(query.program).join(),
      programStage: many(query.programStage).join(),
      trackedEntity: many(query.trackedEntity).join(),
      trackedEntityType: many(query.trackedEntityType).join(),
      status: many(query.status).join(),
    };
    const orgUnits = many(query.orgUnits ?? query.orgUnit).flatMap((v) => v.split(/[,;]/)).filter(Boolean);
    const mode = String(query.orgUnitMode ?? query.ouMode ?? 'SELECTED').toUpperCase();
    const inOrgUnits = (id: string | undefined): boolean => {
      if (!orgUnits.length || mode === 'ALL' || mode === 'ACCESSIBLE') return true;
      if (id && orgUnits.includes(id)) return true;
      const path = String(orgUnit(String(id))?.path ?? '');
      if (mode === 'DESCENDANTS') return orgUnits.some((o) => path.includes(o));
      if (mode === 'CHILDREN') return orgUnits.some((o) => orgUnit(String(id))?.parent?.id === o);
      return false;
    };
    // `filter=<attribute uid>:<operator>:<value>` on tracked entities.
    const attributeFilters = type === 'trackedEntities' ? many(query.filter).map((f) => f.split(':')) : [];
    if (type === 'relationships') {
      // A relationship names its items under `from` and `to`, each wrapped in its own type.
      const of = [query.trackedEntity, query.enrollment, query.event].filter(Boolean).map(String);
      const touches = (r: any, id: string) =>
        [r.from, r.to].some((side) => Object.entries(side ?? {}).some(([kind, item]: [string, any]) => (item?.[kind] ?? item) === id));
      return trackerPage(type, store.list(type, (r) => of.every((id) => touches(r, id))), query);
    }
    const items = store.list(type).filter((o) => {
      // A tracked entity names no program of its own: it is in one by ownership.
      const program = o.program ?? o.programOwners?.[0]?.program;
      if (wanted.program && program && program !== wanted.program) return false;
      for (const k of ['programStage', 'trackedEntity', 'trackedEntityType', 'status'] as const) {
        if (wanted[k] && o[k] !== undefined && !wanted[k].split(/[,;]/).includes(o[k])) return false;
      }
      if (query.updatedAfter && o.updatedAt && String(o.updatedAt) < String(query.updatedAfter)) return false;
      return (
        inOrgUnits(o.orgUnit) &&
        attributeFilters.every(([attribute, op, ...v]) => {
          const value = String(o.attributes?.find((a: any) => a.attribute === attribute)?.value ?? '').toLowerCase();
          const want = v.join(':').toLowerCase();
          return op === 'like' || op === 'ilike' ? value.includes(want) : op === 'eq' ? value === want : true;
        })
      );
    });
    return trackerPage(type, items, query);
  };

  const trackerPage = (type: string, items: any[], query: Query) => {
    const { page, pageSize, pageCount, slice } = pageOf(items, query);
    const rendered = (unpaged(query) ? items : slice).map((o) => (fieldsOf(query) ? selectFields(o, query, true) : o));
    if (minor <= 40) return { instances: rendered, page, pageSize, total: items.length };
    if (unpaged(query)) return { [type]: rendered };
    const totals = String(query.totalPages) === 'true' ? { total: items.length, pageCount } : {};
    return { pager: { page, pageSize, ...totals }, [type]: rendered };
  };

  // --- data store ---------------------------------------------------------------
  // One store collection for every namespace, so a reset clears them all.
  const entryId = (p: Record<string, string>) => `${p.namespace}/${p.key}`;
  const entriesOf = (namespace: string) => store.list('dataStore', (e) => e.namespace === namespace);
  const noNamespace = (reply: FastifyReply, ns: string) => errorMessage(reply, 404, `Namespace not found: '${ns}'`, 'E1005');
  const noKey = (reply: FastifyReply, p: Record<string, string>) =>
    errorMessage(reply, 404, `Key '${p.key}' not found in namespace '${p.namespace}'`, 'E1005');

  const settings = (): Record<string, unknown> =>
    Object.fromEntries(store.list('systemSettings').map((s) => [s.key, s.value]));

  const schemas = SCHEMAS.map(([name, plural, klass, order]) => ({
    name,
    singular: name,
    plural,
    klass: `org.hisp.dhis.${klass}`,
    metadata: true,
    // The schema's rank in DHIS2's metadata import order: what an importer sorts a payload by.
    order,
    href: `${baseUrl}/api/schemas/${name}`,
  }));

  return [
    // ---- system and current user
    { method: 'GET', path: '/system/info', handler: systemInfo },
    {
      method: 'GET',
      path: '/system/ping',
      handler: (_req, reply) => {
        // A bare word under a JSON content type, as DHIS2 sends it.
        reply.type('application/json;charset=UTF-8');
        return 'pong';
      },
    },
    {
      method: 'GET',
      path: '/system/id',
      handler: ({ query }) => ({ codes: Array.from({ length: Math.min(10000, Math.max(1, Number(query.limit) || 1)) }, genUid) }),
    },
    { method: 'GET', path: '/me', handler: ({ query }) => selectFields({ ...store.get('users', ADMIN_USER.id), authorities: ['ALL'], twoFactorType: 'NOT_ENABLED', settings: { keyUiLocale: 'en', keyDbLocale: 'en' }, programs: store.list('programs').map((p) => p.id), dataSets: store.list('dataSets').map((d) => d.id) }, query, false) },
    { method: 'GET', path: '/me/authorities', handler: () => ['ALL', 'F_DATAVALUE_ADD', 'F_TRACKED_ENTITY_INSTANCE_SEARCH_IN_ALL_ORGUNITS'] },
    {
      method: 'GET',
      path: '/userLookup',
      handler: ({ query }) => {
        const q = String(query.query ?? '').toLowerCase();
        const users = store
          .list('users')
          .filter((u) => [u.id, u.username, u.name].some((v) => String(v ?? '').toLowerCase().includes(q)))
          .map((u) => ({ id: u.id, username: u.username, firstName: u.firstName, surname: u.surname, displayName: u.name }));
        return { users };
      },
    },
    {
      method: 'GET',
      path: '/systemSettings',
      handler: ({ query }) => {
        const keys = many(query.key);
        return Object.fromEntries(Object.entries(settings()).filter(([k]) => !keys.length || keys.includes(k)));
      },
    },

    // ---- metadata beyond CRUD
    {
      method: 'GET',
      path: '/schemas',
      handler: () => ({ schemas }),
    },
    {
      method: 'GET',
      path: '/schemas/:type',
      handler: ({ params, query }, reply) => {
        const found = schemas.find((s) => s.name === params.type || s.plural === params.type);
        return found ? selectFields(found, query, false) : errorMessage(reply, 404, `Type ${params.type} does not exist.`, 'E1005');
      },
    },
    {
      method: 'GET',
      path: '/resources',
      handler: () => ({
        resources: schemas.map((s) => ({
          displayName: titleCase(s.plural),
          singular: s.singular,
          plural: s.plural,
          href: `${baseUrl}/api/${s.plural}`,
        })),
      }),
    },
    { method: 'GET', path: '/periodTypes', handler: () => ({ periodTypes: PERIOD_TYPES }) },
    {
      method: 'GET',
      path: '/metadata',
      // Export: `?dataElements=true&fields=...&filter=...` names the types to
      // include (or `dataElements=id:eq:...` filters just that one).
      handler: ({ query }) => {
        const out: Record<string, unknown> = {
          system: { id: 'eed3d451-4ff5-4193-b951-ffcc68954299', rev: '9d9dcf1', version, date: new Date().toISOString() },
        };
        for (const [type, wanted] of Object.entries(query)) {
          if (!store.collections().includes(type) || String(wanted) === 'false') continue;
          const own = String(wanted) === 'true' ? {} : { filter: wanted };
          // An export renders whole objects unless `fields` narrows them.
          const q = { filter: query.filter, order: query.order, fields: query[`${type}:fields`] ?? query.fields ?? ':owner', ...own, paging: 'false' };
          Object.assign(out, listEnvelope(type, store.list(type), q, ''));
        }
        return out;
      },
    },
    {
      method: 'GET',
      path: '/organisationUnits/:id/children',
      handler: ({ params, query }, reply) => {
        if (!orgUnit(params.id)) return notFound(reply, 'OrganisationUnit', params.id);
        const children = store.list('organisationUnits', (o) => o.parent?.id === params.id);
        return listEnvelope('organisationUnits', children, query, `${baseUrl}/api/organisationUnits/${params.id}/children`);
      },
    },
    {
      method: 'GET',
      path: '/geoFeatures',
      handler: ({ query }) => {
        const items = many(query.ou).flatMap((v) => v.replace(/^ou:/, '').split(';'));
        return resolveOrgUnits(items)
          .filter((o) => o.geometry)
          .map((o) => ({
            id: o.id,
            code: o.code,
            na: o.name,
            hcd: store.list('organisationUnits').some((c) => c.parent?.id === o.id),
            hcu: Boolean(o.parent),
            le: o.level,
            pg: String(o.path).split('/').filter(Boolean).slice(0, -1).join('/'),
            ...(o.parent ? { pi: o.parent.id, pn: orgUnit(o.parent.id)?.name } : {}),
            ty: o.geometry.type === 'Point' ? 1 : 2,
            co: JSON.stringify(o.geometry.coordinates),
            dimensions: {},
          }));
      },
    },
    {
      method: 'GET',
      path: '/dataItems',
      handler: ({ query }) => {
        const items = [
          ...store.list('dataElements', (d) => d.domainType === 'AGGREGATE').map((d) => ({ ...d, dimensionItemType: 'DATA_ELEMENT' })),
          ...store.list('indicators').map((i) => ({ ...i, dimensionItemType: 'INDICATOR' })),
          ...store.list('programIndicators').map((i) => ({ ...i, dimensionItemType: 'PROGRAM_INDICATOR', programId: i.program?.id })),
        ].map((i) => ({
          id: i.id,
          code: i.code,
          name: i.name,
          displayName: i.name,
          shortName: i.shortName,
          displayShortName: i.shortName,
          valueType: i.valueType,
          dimensionItemType: i.dimensionItemType,
          programId: i.programId,
        }));
        return listEnvelope('dataItems', items, query, `${baseUrl}/api/dataItems`, true);
      },
    },
    {
      method: 'GET',
      path: '/sqlViews/:id/data',
      handler: ({ params, query }, reply) => {
        const view = store.get('sqlViews', params.id);
        if (!view) return notFound(reply, 'SqlView', params.id);
        // The seeded view lists data elements by value type (`?var=valueType:NUMBER`).
        const valueType = many(query.var).map((v) => v.split(':')).find(([k]) => k === 'valueType')?.[1];
        const cols = ['uid', 'name', 'shortname', 'code', 'valuetype'];
        const all = store
          .list('dataElements', (d) => !valueType || d.valueType === valueType)
          .map((d) => [d.id, d.name, d.shortName, d.code ?? '', d.valueType]);
        const { page, pageSize, pageCount, slice } = pageOf(all, query);
        return {
          pager: { page, total: all.length, pageSize, pageCount },
          listGrid: {
            title: view.name,
            subtitle: view.name,
            headers: cols.map((c) => ({ name: c, column: c, type: 'java.lang.String', hidden: false, meta: false })),
            metaData: {},
            rows: slice,
            width: cols.length,
            height: slice.length,
            headerWidth: cols.length,
            visibleWidth: cols.length,
            lastDataRow: false,
          },
        };
      },
    },
    {
      method: 'GET',
      path: '/sharing',
      handler: ({ query }, reply) => {
        const [type, id] = [String(query.type ?? ''), String(query.id ?? '')];
        const obj = store.get(`${type}s`, id);
        if (!obj) return errorMessage(reply, 404, `Object of type ${type} with ID ${id} was not found.`);
        const sharing = obj.sharing ?? {};
        return {
          meta: { allowPublicAccess: true, allowExternalAccess: false },
          object: {
            id: obj.id,
            name: obj.name,
            displayName: obj.name,
            publicAccess: sharing.public ?? 'rw------',
            user: { id: ADMIN_USER.id, name: ADMIN_USER.name },
            userGroupAccesses: Object.values(sharing.userGroups ?? {}).map((g: any) => ({
              id: g.id,
              name: store.get('userGroups', g.id)?.name ?? g.id,
              displayName: store.get('userGroups', g.id)?.name ?? g.id,
              access: g.access,
            })),
            userAccesses: Object.values(sharing.users ?? {}),
          },
        };
      },
    },

    // ---- aggregate data
    {
      method: 'GET',
      path: '/dataValueSets',
      // A DataValueSet: the requested dataSet / period / orgUnit plus their data values.
      handler: ({ query }) => {
        const children = String(query.children) === 'true';
        const dataValues = allDataValues()
          .filter(({ set, value: v }) => {
            if (query.period && !many(query.period).includes(v.period)) return false;
            if (query.dataSet && !many(query.dataSet).includes(set.dataSet)) return false;
            const at = many(query.orgUnit);
            const path = String(orgUnit(v.orgUnit)?.path ?? v.orgUnit);
            return !at.length || at.includes(v.orgUnit) || (children && at.some((o) => path.includes(o)));
          })
          .map((d) => d.value);
        const out: Record<string, any> = {};
        for (const k of ['dataSet', 'period', 'orgUnit']) if (typeof query[k] === 'string') out[k] = query[k];
        return { ...out, dataValues };
      },
    },
    {
      method: 'POST',
      path: '/dataValueSets',
      handler: ({ body }) => {
        const b = isObject(body) ? body : {};
        const uid = genUid();
        store.create('dataValueSets', uid, { id: uid, ...b });
        return importSummary({ imported: Array.isArray(b.dataValues) ? b.dataValues.length : 1 }, { reference: uid });
      },
    },
    {
      method: 'GET',
      path: '/dataValues',
      // One value, as an array holding the single string.
      handler: ({ query }, reply) => {
        const hit = allDataValues().reverse().find((d) => sameCell(d.value, query));
        return hit ? [String(hit.value.value)] : errorMessage(reply, 404, 'Data value does not exist', 'E1005');
      },
    },
    {
      method: 'POST',
      path: '/dataValues',
      // Everything travels in the query string: ?de=&pe=&ou=&co=&value=
      handler: ({ query: q }, reply) => {
        for (const [k, label] of [['de', 'Data element'], ['pe', 'Period'], ['ou', 'Organisation unit']] as const) {
          if (!q[k]) return errorMessage(reply, 409, `${label} not specified`);
        }
        const hit = allDataValues().find((d) => sameCell(d.value, q));
        if (hit) for (const v of hit.set.dataValues) {
          if (sameCell({ period: hit.set.period, orgUnit: hit.set.orgUnit, ...v }, q)) v.value = q.value;
        } else {
          const uid = genUid();
          const dv = { dataElement: q.de, categoryOptionCombo: q.co ?? DEFAULT_COC, value: q.value };
          store.create('dataValueSets', uid, { id: uid, dataSet: q.ds, period: q.pe, orgUnit: q.ou, dataValues: [dv] });
        }
        reply.code(201);
        return reply.send();
      },
    },
    {
      method: 'GET',
      path: '/completeDataSetRegistrations',
      handler: ({ query }) => {
        const children = String(query.children) === 'true';
        const at = many(query.orgUnit);
        const completeDataSetRegistrations = store
          .list('completeDataSetRegistrations')
          .filter((r) => (!query.dataSet || many(query.dataSet).includes(r.dataSet)) && (!query.period || many(query.period).includes(r.period)))
          .filter((r) => {
            const path = String(orgUnit(r.organisationUnit)?.path ?? '');
            return !at.length || at.includes(r.organisationUnit) || (children && at.some((o) => path.includes(o)));
          });
        // DHIS2 leaves the list out when nothing matches.
        return completeDataSetRegistrations.length ? { completeDataSetRegistrations } : {};
      },
    },
    {
      method: 'POST',
      path: '/completeDataSetRegistrations',
      handler: ({ body }) => {
        const items: any[] = Array.isArray(body?.completeDataSetRegistrations) ? body.completeDataSetRegistrations : [];
        const counts = { imported: 0, updated: 0 };
        for (const r of items) {
          const key = [r.dataSet, r.period, r.organisationUnit].join('/');
          counts[store.get('completeDataSetRegistrations', key) ? 'updated' : 'imported']++;
          store.create('completeDataSetRegistrations', key, {
            date: new Date().toISOString().slice(0, 10),
            storedBy: ADMIN_USER.username,
            attributeOptionCombo: DEFAULT_COC,
            completed: true,
            ...r,
          });
        }
        return importSummary(counts);
      },
    },

    // ---- analytics
    { method: 'GET', path: '/analytics', handler: ({ query }) => analytics(query) },
    {
      method: 'GET',
      path: '/analytics/events/query/:program',
      handler: ({ params, query }) => eventAnalytics(params.program, query),
    },
    {
      method: 'POST',
      path: '/resourceTables/analytics',
      handler: () => {
        const id = genUid();
        return webMessage('Initiated ANALYTICS_TABLE', {
          response: {
            responseType: 'JobConfigurationWebMessageResponse',
            name: 'inMemoryAnalyticsJob',
            id,
            created: new Date().toISOString(),
            jobType: 'ANALYTICS_TABLE',
            jobStatus: 'SCHEDULED',
            jobParameters: { skipResourceTables: false },
            relativeNotifierEndpoint: `/api/system/tasks/ANALYTICS_TABLE/${id}`,
          },
        });
      },
    },

    // ---- tracker
    {
      method: 'POST',
      path: '/tracker',
      handler: ({ body, query }) => {
        const report = importTracker(body, query);
        // `async=true` queues a job and answers with its id; its report is at
        // /api/tracker/jobs/{id}/report. DHIS2 is async unless told otherwise;
        // the mock answers a request that does not say with the report itself.
        if (String(query.async) !== 'true') return report;
        const id = genUid();
        store.create('trackerJobs', id, { id, report, time: new Date().toISOString() });
        return webMessage('Tracker job added', {
          response: { responseType: 'TrackerJob', id, location: `${baseUrl}/api/tracker/jobs/${id}` },
        });
      },
    },
    {
      method: 'GET',
      path: '/tracker/jobs/:id',
      handler: ({ params }) => {
        const job = store.get('trackerJobs', params.id);
        if (!job) return [];
        const s = job.report.stats;
        const message = `Import complete with status OK, ${s.created} created, ${s.updated} updated, ${s.deleted} deleted, ${s.ignored} ignored`;
        return [{ uid: params.id, id: params.id, level: 'INFO', category: 'TRACKER_IMPORT_JOB', time: job.time, message, completed: true }];
      },
    },
    {
      method: 'GET',
      path: '/tracker/jobs/:id/report',
      handler: ({ params }, reply) => store.get('trackerJobs', params.id)?.report ?? notFound(reply, 'Tracker job', params.id),
    },
    ...Object.entries(TRACKER_TYPES).flatMap(([type, meta]): Service[] => [
      { method: 'GET', path: `/tracker/${type}`, handler: ({ query }) => listTracker(type, query) },
      {
        method: 'GET',
        path: `/tracker/${type}/:id`,
        handler: ({ params, query }, reply) => {
          const item = store.get(type, params.id);
          if (!item) return notFound(reply, meta.label, params.id);
          return fieldsOf(query) ? selectFields(item, query, false) : item;
        },
      },
    ]),

    // ---- data store
    { method: 'GET', path: '/dataStore', handler: () => [...new Set(store.list('dataStore').map((e) => e.namespace))] },
    {
      method: 'GET',
      path: '/dataStore/:namespace',
      handler: ({ params, query }, reply) => {
        const entries = entriesOf(params.namespace);
        if (!entries.length) return noNamespace(reply, params.namespace);
        const fields = fieldsOf(query);
        if (fields === undefined) return entries.map((e) => e.key);
        // The query API: each entry's key plus the chosen paths of its value ('.' is the whole value).
        const { page, pageSize, slice } = pageOf(entries, query);
        const chosen = fields.split(',');
        return {
          pager: { page, pageSize },
          entries: slice.map((e) => ({
            key: e.key,
            ...(chosen.includes('.') ? { value: e.value } : Object.fromEntries(chosen.map((f) => [f, e.value?.[f] ?? null]))),
          })),
        };
      },
    },
    {
      method: 'GET',
      path: '/dataStore/:namespace/:key',
      handler: ({ params }, reply) => {
        const entry = store.get('dataStore', entryId(params));
        if (!entry) return noKey(reply, params);
        reply.type('application/json;charset=UTF-8');
        return JSON.stringify(entry.value);
      },
    },
    {
      method: 'POST',
      path: '/dataStore/:namespace/:key',
      handler: ({ params, body }, reply) => {
        if (store.get('dataStore', entryId(params))) {
          return errorMessage(reply, 409, `Key '${params.key}' already exists in namespace '${params.namespace}'`);
        }
        store.create('dataStore', entryId(params), { namespace: params.namespace, key: params.key, value: body });
        reply.code(201);
        return webMessage(`Key '${params.key}' created.`, {}, 201);
      },
    },
    {
      method: 'PUT',
      path: '/dataStore/:namespace/:key',
      // An upsert since 2.38: 201 for a new key, 200 for an existing one.
      handler: ({ params, body }, reply) => {
        const exists = store.get('dataStore', entryId(params)) !== undefined;
        store.create('dataStore', entryId(params), { namespace: params.namespace, key: params.key, value: body });
        reply.code(exists ? 200 : 201);
        return webMessage(`Key '${params.key}' ${exists ? 'updated' : 'created'}.`, {}, exists ? 200 : 201);
      },
    },
    {
      method: 'DELETE',
      path: '/dataStore/:namespace/:key',
      handler: ({ params }, reply) => {
        if (!store.destroy('dataStore', entryId(params))) return noKey(reply, params);
        return webMessage(`Key '${params.key}' deleted from namespace '${params.namespace}'.`);
      },
    },
  ];
}

/** Find the service a path (split into segments, version removed) names. */
export function matchService(
  table: Service[],
  method: string,
  segs: string[]
): { service: Service; params: Record<string, string> } | undefined {
  let best: { service: Service; params: Record<string, string> } | undefined;
  for (const service of table) {
    const want = service.path.split('/').filter(Boolean);
    if (service.method !== method || want.length !== segs.length) continue;
    const params: Record<string, string> = {};
    const hit = want.every((w, i) => {
      if (!w.startsWith(':')) return w === segs[i];
      params[w.slice(1)] = segs[i];
      return true;
    });
    // Literal segments beat parameters, as in the router.
    if (hit && (!best || Object.keys(params).length < Object.keys(best.params).length)) best = { service, params };
  }
  return best;
}
