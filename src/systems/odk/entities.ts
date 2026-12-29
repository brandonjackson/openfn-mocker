import { randomUUID } from 'node:crypto';
import type { FastifyRequest } from 'fastify';
import type { DataStore } from '../../store.js';
import { answer, filtered, isTrue, type Feed, type Row } from './odata.js';
import { problem } from './problem.js';
import { ACTOR_ID, actor, frame } from './seed.js';

/**
 * Datasets (Entity Lists) and their Entities, following getodk/central-backend's
 * lib/resources/{datasets,entities,odata-entities}.js and lib/data/entity.js:
 *  - property values are strings, and only declared properties are accepted;
 *  - every change adds a version; an update names the version it is based on
 *    (`baseVersion`) or forces its way with `force=true`;
 *  - a create without a uuid is given one, and a deleted uuid is not reusable;
 *  - bulk writes apply completely or not at all.
 */

type Route = (method: 'GET' | 'POST' | 'PATCH' | 'DELETE', url: string, handler: (c: Ctx) => unknown) => void;
export interface Ctx {
  params: Record<string, string>;
  query: Record<string, any>;
  body: Row;
  req: FastifyRequest;
  url: string;
  extended: boolean;
  type: (mime: string) => void;
}

const UUID = /^(uuid:)?([0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12})$/i;
const SYSTEM_COLUMNS = ['__id', '__system/createdAt', '__system/updatedAt', '__system/deletedAt', '__system/creatorId', '__system/conflict'];
const now = () => new Date().toISOString();
const odataName = (name: string) => name.replace(/[^\p{L}\d_]/gu, '_').replace(/^(\d)/, '_$1');

/** One CSV document, fields quoted where they need to be. */
export function csv(header: string[], rows: unknown[][]): string {
  const cell = (v: unknown) => {
    const text = v === null || v === undefined ? '' : String(v);
    return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
  };
  return [header, ...rows].map((r) => r.map(cell).join(',') + '\n').join('');
}

export function entityRoutes(route: Route, store: DataStore, log: (action: string, acteeId: string, details: Row) => void): void {
  const base = '/v1/projects/:projectId/datasets';
  const dataset = ({ params }: Ctx): Row => {
    const found = store.get('datasets', `${params.projectId}/${params.name}`);
    if (!found) throw problem.notFound();
    return found;
  };
  /** Newest first, as every Central list is. */
  const entitiesOf = (ds: Row, deleted = false): Row[] =>
    store.list('entities', (e) => e.dataset === ds.name && e.projectId === ds.projectId && !!e.deletedAt === deleted).reverse();
  const entity = (c: Ctx, deleted = false): Row => {
    const found = entitiesOf(dataset(c), deleted).find((e) => e.uuid === c.params.uuid.replace(/^uuid:/, ''));
    if (!found) throw problem.notFound();
    return found;
  };
  const current = (e: Row): Row => e.versions[e.versions.length - 1];
  const version = (v: Row, withData = true) => {
    const { data, dataReceived, source, ...meta } = v;
    return frame(
      { ...meta, ...(withData ? { data, dataReceived } : {}) },
      'baseVersion', 'userAgent', 'conflictingProperties', 'branchId', 'trunkVersion', 'branchBaseVersion'
    );
  };
  const view = (e: Row, extended: boolean, withData = true) => ({
    uuid: e.uuid, createdAt: e.createdAt, updatedAt: e.updatedAt, deletedAt: e.deletedAt, creatorId: e.creatorId, conflict: e.conflict,
    ...(extended ? { creator: actor(store, e.creatorId) } : {}),
    currentVersion: version({ ...current(e), current: true }, withData),
  });

  // --------------------------------------------------------------- datasets
  const listed = (ds: Row) => ({ name: ds.name, createdAt: ds.createdAt, projectId: ds.projectId, approvalRequired: ds.approvalRequired, ownerOnly: ds.ownerOnly, deletedAt: null });
  const metadata = (ds: Row) => {
    const all = entitiesOf(ds);
    return {
      ...listed(ds),
      lastUpdate: all.map((e) => e.updatedAt ?? e.createdAt).sort().at(-1) ?? ds.createdAt,
      linkedForms: ds.linkedForms, sourceForms: ds.sourceForms, draftLinkedForms: [], draftSourceForms: [],
      properties: ds.properties.map((p: Row) => ({ name: p.name, publishedAt: p.publishedAt, odataName: odataName(p.name), forms: p.forms })),
    };
  };
  route('GET', base, ({ params, extended }) =>
    store.list('datasets', (d) => d.projectId === Number(params.projectId)).map((ds) => {
      const all = entitiesOf(ds);
      return { ...listed(ds), ...(extended ? { entities: all.length, lastEntity: all[0]?.createdAt ?? null, conflicts: all.filter((e) => e.conflict).length } : {}) };
    })
  );
  route('POST', base, ({ params, body }) => {
    const { name } = body;
    if (typeof name !== 'string' || !/^(?!__)[\p{L}:_][\p{L}:\d_-]*$/u.test(name)) throw problem.unexpectedValue('name', name, 'This is not a valid dataset name.');
    const projectId = Number(params.projectId);
    if (store.get('datasets', `${projectId}/${name}`)) throw problem.notUnique(['name', 'projectId'], [name, projectId]);
    const ds = {
      name, projectId, createdAt: now(), approvalRequired: body.approvalRequired ?? false, ownerOnly: body.ownerOnly ?? false,
      properties: [], linkedForms: [], sourceForms: [],
    };
    log('dataset.create', name, { properties: [] });
    return metadata(store.create('datasets', `${projectId}/${name}`, ds));
  });
  route('GET', `${base}/:name`, (c) => metadata(dataset(c)));
  route('POST', `${base}/:name/properties`, (c) => {
    const ds = dataset(c);
    const { name } = c.body;
    if (typeof name !== 'string' || !/^(?!__)(?!name$)(?!label$)[\p{L}_][\p{L}\d._-]*$/iu.test(name)) throw problem.unexpectedValue('name', name, 'This is not a valid property name.');
    if (ds.properties.some((p: Row) => p.name === name)) throw problem.notUnique(['name', 'datasetId'], [name, 1]);
    store.replace('datasets', `${ds.projectId}/${ds.name}`, { ...ds, properties: [...ds.properties, { name, publishedAt: now(), forms: [] }] });
    return { success: true };
  });

  // --------------------------------------------------------------- entities
  const parse = (ds: Row, body: Row, create: boolean) => {
    const keys = ['label', 'uuid', 'data'];
    if (Object.keys(body).some((k) => !keys.includes(k))) throw problem.unexpectedAttributes(keys, Object.keys(body));
    for (const [k, v] of Object.entries(body.data ?? {})) {
      if (typeof v !== 'string') throw problem.invalidType(k, 'string');
      if (!ds.properties.some((p: Row) => p.name === k)) throw problem.invalidEntity(`You specified the dataset property [${k}] which does not exist.`);
    }
    if (body.label !== undefined && body.label !== null) {
      if (typeof body.label !== 'string') throw problem.invalidType('label', 'string');
      if (!body.label.trim()) throw problem.unexpectedValue('label', '(empty string)', 'Label cannot be blank.');
    } else if (create) {
      throw problem.missingParameter('label');
    }
    if (!create && !Object.keys(body.data ?? {}).length && !body.label) throw problem.invalidEntity('No entity data or label provided.');
    return { label: body.label as string | undefined, data: { ...body.data } as Row };
  };
  const uuidOf = (body: Row, generate: boolean): string => {
    if (generate && (body.uuid === undefined || body.uuid === null || body.uuid === '')) return randomUUID();
    if (body.uuid && typeof body.uuid !== 'string') throw problem.invalidType('uuid', 'string');
    if (!body.uuid) throw problem.missingParameter('uuid');
    const match = UUID.exec(body.uuid);
    if (!match) throw problem.invalidType('uuid', 'valid version 4 UUID');
    return match[2].toLowerCase();
  };
  const assertFree = (uuid: string) => {
    const taken = store.get('entities', uuid);
    if (taken?.deletedAt) throw problem.entityDeleted([uuid]);
    if (taken) throw problem.notUnique(['uuid'], [uuid]);
  };
  const insert = (ds: Row, uuid: string, { label, data }: { label?: string; data: Row }, req: FastifyRequest, source: Row) => {
    const createdAt = now();
    log('entity.create', ds.name, { entity: { uuid, dataset: ds.name } });
    return store.create('entities', uuid, {
      uuid, dataset: ds.name, projectId: ds.projectId, creatorId: ACTOR_ID, createdAt, updatedAt: null, deletedAt: null, conflict: null,
      versions: [{ label, data, dataReceived: { ...data, label }, version: 1, creatorId: ACTOR_ID, userAgent: req.headers['user-agent'] ?? null, createdAt, source }],
    });
  };
  const revise = (e: Row, { label, data }: { label?: string; data: Row }, req: FastifyRequest, source: Row) => {
    const last = current(e);
    const createdAt = now();
    log('entity.update.version', e.dataset, { entity: { uuid: e.uuid, dataset: e.dataset } });
    return store.replace('entities', e.uuid, {
      ...e, updatedAt: createdAt,
      versions: [...e.versions, {
        label: label ?? last.label, data: { ...last.data, ...data }, dataReceived: { ...data, ...(label ? { label } : {}) },
        version: last.version + 1, baseVersion: last.version, creatorId: ACTOR_ID, userAgent: req.headers['user-agent'] ?? null, createdAt, source,
      }],
    });
  };

  const entities = `${base}/:name/entities`;
  route('GET', entities, (c) => entitiesOf(dataset(c), isTrue(c.query.deleted)).map((e) => view(e, c.extended, false)));
  route('GET', `${entities}/creators`, (c) => [...new Set(entitiesOf(dataset(c)).map((e) => e.creatorId))].map((id) => actor(store, id)));
  route('POST', entities, (c) => {
    const ds = dataset(c);
    const { entities: creates, updates, source } = c.body;
    if (!creates && !updates) {
      const partial = parse(ds, c.body, true);
      const uuid = uuidOf(c.body, true);
      assertFree(uuid);
      return view(insert(ds, uuid, partial, c.req, {}), false);
    }
    for (const [key, rows] of Object.entries({ entities: creates, updates })) {
      if (rows && !Array.isArray(rows)) throw problem.unexpectedAttributes([`${key}: [...]`], ['not an array']);
    }
    // Check everything first: a bulk write is one transaction.
    const toCreate = (creates ?? []).map((e: Row) => ({ uuid: uuidOf(e, true), partial: parse(ds, e, true) }));
    const toUpdate = (updates ?? []).map((e: Row) => ({ partial: parse(ds, e, false), uuid: uuidOf(e, false) }));
    if (!toCreate.length && !toUpdate.length) throw problem.unexpectedAttributes(['entities: [...] or updates: [...]'], ['no entities or updates']);
    for (const [rows, where] of [[toCreate, 'creates'], [toUpdate, 'updates']] as const) {
      const twice = rows.find((r: Row, i: number) => rows.findIndex((x: Row) => x.uuid === r.uuid) < i);
      if (twice) throw problem.invalidEntity(`UUID (${twice.uuid}) appears more than once in ${where}.`);
    }
    const both = toUpdate.find((u: Row) => toCreate.some((x: Row) => x.uuid === u.uuid));
    if (both) throw problem.invalidEntity(`UUID (${both.uuid}) appears in both creates and updates.`);
    if (!source) throw problem.missingParameter('source');
    if (!source.name) throw problem.missingParameter('source.name');
    if (typeof source.name !== 'string') throw problem.invalidType('name', 'string');
    if (source.size !== undefined && source.size !== null && typeof source.size !== 'number') throw problem.invalidType('size', 'number');
    toCreate.forEach((e: Row) => assertFree(e.uuid));
    const live = entitiesOf(ds);
    if (toUpdate.some((u: Row) => !live.some((e) => e.uuid === u.uuid))) throw problem.entityUpdateFailed();
    const origin = { ...source, count: toCreate.length + toUpdate.length, created: toCreate.length, updated: toUpdate.length };
    toCreate.forEach((e: Row) => insert(ds, e.uuid, e.partial, c.req, origin));
    toUpdate.forEach((u: Row) => revise(store.get('entities', u.uuid), u.partial, c.req, origin));
    return { success: true };
  });
  route('POST', `${entities}/bulk-delete`, (c) => {
    const live = entitiesOf(dataset(c)).filter((e) => (c.body.ids ?? []).includes(e.uuid));
    live.forEach((e) => store.replace('entities', e.uuid, { ...e, deletedAt: now() }));
    return { count: live.length };
  });
  route('POST', `${entities}/bulk-restore`, (c) => {
    const gone = entitiesOf(dataset(c), true).filter((e) => (c.body.ids ?? []).includes(e.uuid));
    gone.forEach((e) => store.replace('entities', e.uuid, { ...e, deletedAt: null }));
    return { count: gone.length };
  });
  route('GET', `${entities}/:uuid`, (c) => view(entity(c), c.extended));
  route('PATCH', `${entities}/:uuid`, (c) => {
    const e = entity(c);
    const have = String(current(e).version);
    if (c.query.baseVersion !== have && !isTrue(c.query.force)) throw problem.versionConflict(have, c.query.baseVersion);
    const { uuid, ...body } = c.body;
    return view(revise(e, parse(dataset(c), body, false), c.req, {}), false);
  });
  route('DELETE', `${entities}/:uuid`, (c) => {
    const e = entity(c);
    store.replace('entities', e.uuid, { ...e, deletedAt: now() });
    log('entity.delete', e.dataset, { uuid: e.uuid });
    return { success: true };
  });
  route('POST', `${entities}/:uuid/restore`, (c) => {
    const e = entity(c, true);
    store.replace('entities', e.uuid, { ...e, deletedAt: null });
    return { success: true };
  });
  route('GET', `${entities}/:uuid/versions`, (c) => {
    const { versions } = entity(c);
    return versions.map((v: Row, i: number) => {
      const changed = (since?: Row) => (since ? Object.keys(v.dataReceived).filter((k) => ({ ...since.data, label: since.label } as Row)[k] !== v.dataReceived[k]) : []);
      return {
        ...version({ ...v, current: i === versions.length - 1 }),
        ...(c.extended ? { creator: actor(store, v.creatorId) } : {}),
        source: v.source, conflict: null, resolved: false, baseDiff: changed(versions[i - 1]), serverDiff: changed(versions[i - 1]), lastGoodVersion: false,
      };
    });
  });
  route('GET', `${entities}/:uuid/diffs`, (c) => {
    const states = entity(c).versions.map((v: Row) => ({ label: v.label, ...v.data }));
    return states.slice(1).map((now: Row, i: number) =>
      Object.keys(now).filter((k) => now[k] !== states[i][k]).map((k) => ({ ...(states[i][k] === undefined ? {} : { old: states[i][k] }), new: now[k], propertyName: k }))
    );
  });

  // ------------------------------------------------------------------ feeds
  const row = (ds: Row) => (e: Row): Row => ({
    __id: e.uuid,
    label: current(e).label,
    __system: {
      createdAt: e.createdAt, creatorId: String(e.creatorId), creatorName: actor(store, e.creatorId).displayName, updates: e.versions.length - 1,
      updatedAt: e.updatedAt, deletedAt: e.deletedAt, version: current(e).version, conflict: e.conflict,
    },
    ...Object.fromEntries(ds.properties.map((p: Row) => [odataName(p.name), current(e).data[p.name] ?? ''])),
  });
  const feed = (ds: Row): Feed => ({
    rows: [...entitiesOf(ds), ...entitiesOf(ds, true)].map(row(ds)), columns: SYSTEM_COLUMNS, table: 'Entities',
    selectable: ['__id', '__system', 'label', ...ds.properties.map((p: Row) => p.name)],
  });
  route('GET', `${base}/:name.svc`, (c) => {
    dataset(c);
    return { '@odata.context': `${c.url}/$metadata`, value: [{ name: 'Entities', kind: 'EntitySet', url: 'Entities' }] };
  });
  route('GET', `${base}/:name.svc/Entities`, (c) => answer(feed(dataset(c)), c.query, c.url));
  route('GET', `${entities}.csv`, (c) => {
    const ds = dataset(c);
    c.type('text/csv');
    const names = ds.properties.map((p: Row) => p.name);
    return csv(
      ['__id', 'label', ...names, '__createdAt', '__creatorId', '__creatorName', '__updates', '__updatedAt', '__version'],
      filtered(feed(ds), c.query.$filter).map((r) => [
        r.__id, r.label, ...names.map((n: string) => r[odataName(n)]),
        r.__system.createdAt, r.__system.creatorId, r.__system.creatorName, r.__system.updates, r.__system.updatedAt, r.__system.version,
      ])
    );
  });
}
