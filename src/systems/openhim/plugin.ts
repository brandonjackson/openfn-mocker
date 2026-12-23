import { randomUUID } from 'node:crypto';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { MockSystemPlugin, SystemConfig } from '../types.js';
import type { DataStore } from '../../store.js';
import { seed, oid } from './seed.js';
import { usage } from './usage.js';
import { guide } from './guide.js';

/**
 * OpenHIM (health-information-mediator Digital Public Good). The openhim adaptor
 * mediates messages and manages the OpenHIM Core API: channels, clients, roles,
 * contact groups, mediators, transactions, rerun tasks, metrics, audits and
 * metadata export/import, plus a sample `/chw/encounter` route it posts clinical
 * encounters to. Records are Mongo documents keyed by a 24-hex `_id`; roles are
 * addressed by name and mediators by URN.
 *
 * Responses follow OpenHIM core (jembi/openhim-core-js, src/api/*.js): list and
 * read routes return JSON (bare arrays for lists), while create, update and
 * delete return a short text/plain confirmation ("Client successfully
 * created", 201) rather than the stored document, and a missing id is a 404
 * with a text message. Where core sets a status and no body, Koa answers the
 * status text ("Created", "OK", "Not Found"). Updates are PUT merges (Mongo
 * findByIdAndUpdate); core registers no PATCH routes. Auth is Basic (accept-all
 * here), and permissions are not modelled: the caller sees everything.
 */

/** Assign a Mongo-style _id to a posted body if it lacks one. */
function makeRecord(body: any): Record<string, any> {
  const base = body && typeof body === 'object' && !Array.isArray(body) ? { ...body } : {};
  if (!base._id) base._id = oid(randomUUID().replace(/-/g, '')).slice(0, 24);
  return base;
}

/** Send a text/plain body, as Koa does for a string `ctx.body`. */
function text(reply: FastifyReply, status: number, message: string): string {
  reply.code(status).type('text/plain; charset=utf-8');
  return message;
}

/** The authenticated user's email, from the Basic auth header (core uses ctx.authenticated.email). */
function userEmail(req: FastifyRequest): string {
  const auth = req.headers.authorization ?? '';
  if (auth.startsWith('Basic ')) {
    const user = Buffer.from(auth.slice(6), 'base64').toString('utf8').split(':')[0];
    if (user) return user;
  }
  return 'root@openhim.org';
}

/** Body of a PUT, minus its _id (core never moves a doc to a new id). */
function updateBody(body: any): Record<string, any> {
  const patch = body && typeof body === 'object' && !Array.isArray(body) ? { ...body } : {};
  delete patch._id;
  return patch;
}

interface Resource {
  collection: string;
  base: string;
  notFound(id: string): string;
  created(record: any, req: FastifyRequest): string;
  updated(id: string): string;
  deleted(id: string): string;
  /** Turn a POST body into the stored doc (default: the body plus an _id). */
  build?(body: any, req: FastifyRequest): Record<string, any>;
  /** Shape list items (core's task list projects out `transactions`). */
  listItem?(item: any): any;
  /** Called after a PUT with the doc as it was and the fields it changed. */
  afterUpdate?(id: string, before: any, patch: Record<string, any>): void;
}

/** GET list/item, POST, PUT and DELETE for one OpenHIM core resource. */
function registerResource(app: FastifyInstance, store: DataStore, r: Resource): void {
  const idOf = (req: FastifyRequest) => String((req.params as Record<string, string>).id);

  app.get(r.base, async () => {
    const items = store.list(r.collection);
    return r.listItem ? items.map(r.listItem) : items;
  });

  app.get(`${r.base}/:id`, async (req, reply) => {
    const id = idOf(req);
    const item = store.get(r.collection, id);
    return item === undefined ? text(reply, 404, r.notFound(id)) : item;
  });

  app.post(r.base, async (req, reply) => {
    const record = r.build ? r.build(req.body, req) : makeRecord(req.body);
    store.create(r.collection, String(record._id), record);
    return text(reply, 201, r.created(record, req));
  });

  app.put(`${r.base}/:id`, async (req, reply) => {
    const id = idOf(req);
    const patch = updateBody(req.body);
    const before = store.get(r.collection, id);
    if (before === undefined) return text(reply, 404, r.notFound(id));
    store.update(r.collection, id, patch);
    r.afterUpdate?.(id, before, patch);
    return text(reply, 200, r.updated(id));
  });

  app.delete(`${r.base}/:id`, async (req, reply) => {
    const id = idOf(req);
    if (!store.destroy(r.collection, id)) return text(reply, 404, r.notFound(id));
    return text(reply, 200, r.deleted(id));
  });
}

/** A rerun task doc built from a TaskCreateRequest ({ tids, batchSize?, paused? }), as core's addTask does. */
function buildTask(body: any, req: FastifyRequest): Record<string, any> {
  const tids: string[] = Array.isArray(body?.tids) ? body.tids.map(String) : [];
  return {
    _id: makeRecord({})._id,
    status: body?.paused ? 'Paused' : 'Queued',
    transactions: tids.map((tid) => ({ tid, tstatus: 'Queued' })),
    created: new Date().toISOString(),
    user: userEmail(req),
    remainingTransactions: tids.length,
    totalTransactions: tids.length,
    batchSize: typeof body?.batchSize === 'number' ? body.batchSize : 1,
  };
}

/** Every value at a dotted path, looking inside arrays as a Mongo query does. */
function valuesAt(doc: any, path: string[]): any[] {
  if (Array.isArray(doc)) return doc.flatMap((d) => valuesAt(d, path));
  if (path.length === 0) return [doc];
  return doc && typeof doc === 'object' && path[0] in doc ? valuesAt(doc[path[0]], path.slice(1)) : [];
}

/** Does a value satisfy a filter condition: a plain value, or $gte/$gt/$lte/$lt/$in/$ne/$exists operators? */
function satisfies(values: any[], condition: any): boolean {
  if (condition instanceof RegExp) return values.some((v) => condition.test(String(v)));
  if (condition && typeof condition === 'object' && !Array.isArray(condition)) {
    const compare: Record<string, (v: any, x: any) => boolean> = {
      $gte: (v, x) => v >= x,
      $gt: (v, x) => v > x,
      $lte: (v, x) => v <= x,
      $lt: (v, x) => v < x,
      $in: (v, x) => x.map(String).includes(String(v)),
    };
    return Object.entries(condition).every(([op, x]: [string, any]) => {
      if (op === '$exists') return values.length > 0 === Boolean(x);
      if (op === '$ne') return values.every((v) => String(v) !== String(x));
      // ISO strings of differing precision compare as dates, not as text.
      const comparable = (v: any) => (typeof v === 'string' && /^\d{4}-\d{2}/.test(v) ? Date.parse(v) : v);
      return Boolean(compare[op]) && values.some((v) => compare[op](comparable(v), op === '$in' ? x : comparable(x)));
    });
  }
  return values.some((v) => String(v) === String(condition));
}

/** Core's parseTransactionFilters: path filters are regexes, "5xx" a status range, timestamps JSON strings. */
function transactionMatcher(filters: Record<string, any>): (tx: any) => boolean {
  const conditions: [string, any][] = Object.entries(filters).map(([key, value]) => {
    if (key === 'request.timestamp' && typeof value === 'string') return [key, JSON.parse(value)];
    if (/request\.(path|querystring)$/.test(key)) return [key, new RegExp(value, 'i')];
    if (/response\.status$/.test(key) && /^[1-5]xx$/i.test(String(value))) {
      const from = Number(String(value)[0]) * 100;
      return [key, { $gte: from, $lt: from + 100 }];
    }
    if (key === 'properties') {
      const [name, wanted] = Object.entries(value)[0] ?? [];
      return [`properties.${name}`, wanted === null ? { $exists: true } : wanted];
    }
    if (key === 'childIDs' && typeof value === 'string') return [key, JSON.parse(value)];
    return [key, value];
  });
  return (tx) => conditions.every(([key, condition]) => satisfies(valuesAt(tx, key.split('.')), condition));
}

/** A list row: without a representation core leaves out bodies, headers, routes and orchestrations. */
function transactionRow(tx: any, representation: unknown): any {
  if (representation === 'full' || representation === 'fulltruncate' || representation === 'simpledetails') return tx;
  const { orchestrations: _o, routes: _r, ...row } = tx;
  for (const side of ['request', 'response']) {
    if (!row[side]) continue;
    const { body: _b, headers: _h, ...rest } = row[side];
    row[side] = rest;
  }
  return row;
}

const newestFirst = (a: any, b: any) =>
  String(b.request?.timestamp ?? '').localeCompare(String(a.request?.timestamp ?? ''));

/** Skip/limit as core does it: a limit of 0 (the default) means no limit. */
function pageOf<T>(rows: T[], q: Record<string, any>): T[] {
  const limit = parseInt(q.filterLimit, 10) || 0;
  const skip = (parseInt(q.filterPage, 10) || 0) * limit;
  return limit ? rows.slice(skip, skip + limit) : rows;
}

/** Transactions, bulk rerun and the metrics computed from them (src/api/transactions.js, metrics.js). */
function registerTransactions(app: FastifyInstance, store: DataStore): void {
  const idOf = (req: FastifyRequest) => String((req.params as Record<string, string>).id);
  const search = (filters: Record<string, any>) =>
    store.list('transactions').filter(transactionMatcher(filters)).sort(newestFirst);

  app.get('/transactions', async (req, reply) => {
    const q = req.query as Record<string, any>;
    let rows: any[];
    try {
      rows = search(q.filters ? JSON.parse(q.filters) : {});
    } catch (e) {
      return text(reply, 500, `Could not retrieve transactions via the API: ${e}`);
    }
    // The bulk-rerun view only counts what a rerun would touch.
    if (q.filterRepresentation === 'bulkrerun') return { count: rows.length };
    return pageOf(rows, q).map((tx) => transactionRow(tx, q.filterRepresentation));
  });

  app.get('/transactions/clients/:id', async (req) =>
    search({ clientID: idOf(req) }).map((tx) => transactionRow(tx, (req.query as Record<string, any>).filterRepresentation))
  );

  app.get('/transactions/:id', async (req, reply) => {
    const id = idOf(req);
    return store.get('transactions', id) ?? text(reply, 404, `Could not find transaction with ID: ${id}`);
  });

  app.post('/transactions', async (req, reply) => {
    const record = makeRecord(req.body);
    if (!record.status) {
      return text(reply, 500, 'Could not add a transaction via the API: ValidationError: status: Path `status` is required.');
    }
    store.create('transactions', record._id, record);
    return text(reply, 201, 'Created');
  });

  // Core reads the transaction's channel before anything else, so an unknown id
  // fails as a 500 rather than a 404, on update and on delete.
  app.put('/transactions/:id', async (req, reply) => {
    const id = idOf(req);
    if (store.update('transactions', id, updateBody(req.body)) === undefined) {
      return text(reply, 500, "Could not update transaction via the API: TypeError: Cannot read properties of null (reading 'channelID')");
    }
    return text(reply, 200, `Transaction with ID: ${id} successfully updated`);
  });

  app.delete('/transactions/:id', async (req, reply) => {
    if (!store.destroy('transactions', idOf(req))) {
      return text(reply, 500, "Could not remove transaction via the API: TypeError: Cannot read properties of null (reading 'channelID')");
    }
    return text(reply, 200, 'Transaction successfully deleted');
  });

  // Queue a rerun of every transaction that matches the filters.
  app.post('/bulkrerun', async (req, reply) => {
    const body = (req.body ?? {}) as Record<string, any>;
    let tids: string[];
    try {
      tids = search(body.filters ?? {}).map((tx) => tx._id);
    } catch (e) {
      return text(reply, 500, `Could not create rerun tasks via the API: ${e}`);
    }
    if (tids.length) {
      const task = buildTask({ tids, batchSize: body.batchSize, paused: body.pauseQueue }, req);
      store.create('tasks', task._id, task);
    }
    return { success: true, message: 'Tasks created for bulk rerun of transactions' };
  });

  const STATUS_KEYS: Record<string, string> = {
    Processing: 'processing',
    Successful: 'successful',
    Completed: 'completed',
    'Completed with error(s)': 'completedWErrors',
    Failed: 'failed',
  };

  /**
   * Core keeps running totals per channel in minute, hour and day buckets and
   * adds them up on request; the mock adds up the stored transactions. Without
   * a time series there is one row (per channel, if grouped), and core dates
   * its _id parts with the current time.
   */
  const metrics = (req: FastifyRequest, reply: FastifyReply, byChannel: boolean) => {
    const { timeSeries, channelID } = req.params as Record<string, string | undefined>;
    const q = req.query as Record<string, any>;
    if (channelID !== undefined && !store.get('channels', channelID)) return text(reply, 401, 'Unauthorized');
    if (!q.startDate || !q.endDate) return text(reply, 400, 'Both start and end date are required');
    const from = Date.parse(q.startDate);
    const to = Date.parse(q.endDate);
    const unit = timeSeries === 'minute' ? 16 : timeSeries === 'hour' || !timeSeries ? 13 : 10;
    const rows = new Map<string, Record<string, any>>();
    for (const tx of store.list('transactions')) {
      if (!tx.response?.timestamp || !tx.request?.timestamp) continue;
      if (channelID !== undefined && tx.channelID !== channelID) continue;
      const bucket = `${new Date(tx.request.timestamp).toISOString().slice(0, unit)}${'0000-00-00T00:00:00.000Z'.slice(unit)}`;
      const start = Date.parse(bucket);
      if (!(start >= from && start <= to)) continue;
      const key = `${timeSeries ? bucket : ''}|${byChannel ? tx.channelID : ''}`;
      const took = Date.parse(tx.response.timestamp) - Date.parse(tx.request.timestamp);
      const row =
        rows.get(key) ??
        { total: 0, avgResp: 0, minResp: took, maxResp: took, failed: 0, successful: 0, processing: 0, completed: 0, completedWErrors: 0, sum: 0, bucket, channel: tx.channelID };
      row.total++;
      row.sum += took;
      row.minResp = Math.min(row.minResp, took);
      row.maxResp = Math.max(row.maxResp, took);
      if (STATUS_KEYS[tx.status]) row[STATUS_KEYS[tx.status]]++;
      rows.set(key, row);
    }
    return [...rows.entries()]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([, { sum, bucket, channel, ...row }]) => {
        const at = timeSeries ? new Date(bucket) : new Date();
        const jan1 = new Date(Date.UTC(at.getUTCFullYear(), 0, 1));
        const dayOfYear = Math.floor((at.getTime() - jan1.getTime()) / 86_400_000);
        return {
          ...row,
          avgResp: sum / row.total,
          ...(timeSeries ? { timestamp: bucket } : {}),
          // moment's parts: day is the weekday and month counts from 0.
          _id: {
            channelID: byChannel ? channel : null,
            minute: at.getUTCMinutes(),
            hour: at.getUTCHours(),
            day: at.getUTCDay(),
            week: Math.floor((dayOfYear + jan1.getUTCDay()) / 7) + 1,
            month: at.getUTCMonth(),
            year: at.getUTCFullYear(),
          },
        };
      });
  };
  app.get('/metrics', async (req, reply) => metrics(req, reply, false));
  app.get('/metrics/channels', async (req, reply) => metrics(req, reply, true));
  app.get('/metrics/channels/:channelID', async (req, reply) => metrics(req, reply, true));
  app.get('/metrics/timeseries/:timeSeries', async (req, reply) => metrics(req, reply, false));
  app.get('/metrics/timeseries/:timeSeries/channels', async (req, reply) => metrics(req, reply, true));
  app.get('/metrics/timeseries/:timeSeries/channels/:channelID', async (req, reply) => metrics(req, reply, true));
}

/** Roles, contact groups, audits, server status and the extra channel and client reads. */
function registerAdmin(app: FastifyInstance, store: DataStore): void {
  const param = (req: FastifyRequest, name: string) => String((req.params as Record<string, string>)[name]);

  app.get('/about', async () => ({ currentCoreVersion: '8.5.1', serverTimezone: 'Etc/UTC' }));
  // A mediator that has not sent a heartbeat within the last minute reads as null.
  app.get('/heartbeat', async () => ({
    master: process.uptime(),
    mediators: Object.fromEntries(
      store
        .list('mediators')
        .map((m) => [m.urn, m._lastHeartbeat && Date.now() - Date.parse(m._lastHeartbeat) <= 60_000 ? m._uptime : null])
    ),
    now: Date.now(),
  }));

  // Roles are addressed by name, and may not share one with a clientID.
  const clashes = (name: unknown) => store.list('clients').some((c) => c.clientID === name);
  const roleNotFound = (reply: FastifyReply, name: string) => text(reply, 404, `Role ${name} does not exist`);
  app.get('/roles', async () => store.list('roles'));
  app.get('/roles/:name', async (req, reply) => {
    const name = param(req, 'name');
    return store.get('roles', name) ?? roleNotFound(reply, name);
  });
  app.post('/roles', async (req, reply) => {
    const role = makeRecord(req.body);
    if (!role.name) return text(reply, 400, 'Must specify a role name');
    if (clashes(role.name)) return text(reply, 409, 'Role name matches an existing clientID');
    if (store.get('roles', role.name)) {
      return text(reply, 400, `E11000 duplicate key error collection: openhim.roles index: name_1 dup key: { name: "${role.name}" }`);
    }
    store.create('roles', role.name, role);
    return text(reply, 201, 'Role successfully created');
  });
  app.put('/roles/:name', async (req, reply) => {
    const name = param(req, 'name');
    const patch = updateBody(req.body);
    if (patch.name && clashes(patch.name)) return text(reply, 409, 'Role name matches an existing clientID');
    if (patch.name && patch.name !== name && store.get('roles', patch.name)) {
      return text(reply, 400, 'Cannot rename role to existing role name');
    }
    const role = store.get('roles', name);
    if (!role) return roleNotFound(reply, name);
    store.destroy('roles', name);
    store.create('roles', patch.name ?? name, { ...role, ...patch });
    return text(reply, 200, 'Successfully updated role');
  });
  app.delete('/roles/:name', async (req, reply) => {
    const name = param(req, 'name');
    return store.destroy('roles', name) ? text(reply, 200, 'Successfully deleted role') : roleNotFound(reply, name);
  });

  // Contact groups: core confirms an update or delete without checking the id
  // exists, and refuses to delete a group that a channel alert still notifies.
  app.get('/groups', async () => store.list('contactGroups'));
  app.get('/groups/:id', async (req, reply) => {
    const id = param(req, 'id');
    return store.get('contactGroups', id) ?? text(reply, 404, `Contact Group with id '${id}' could not be found.`);
  });
  app.post('/groups', async (req, reply) => {
    const group = makeRecord(req.body);
    if (!group.group) {
      return text(reply, 400, 'Could not add a contact group via the API: ValidationError: group: Path `group` is required.');
    }
    store.create('contactGroups', group._id, group);
    return text(reply, 201, 'Contact Group successfully created');
  });
  app.put('/groups/:id', async (req, reply) => {
    store.update('contactGroups', param(req, 'id'), updateBody(req.body));
    return text(reply, 200, 'Successfully updated contact group.');
  });
  app.delete('/groups/:id', async (req, reply) => {
    const id = param(req, 'id');
    const linked = store.list('channels').filter((c) => (c.alerts ?? []).some((a: any) => (a.groups ?? []).includes(id)));
    if (linked.length) {
      reply.code(409);
      return linked;
    }
    store.destroy('contactGroups', id);
    return text(reply, 200, `Successfully removed contact group with ID '${id}'`);
  });

  app.get('/channels/:id/audits', async (req) =>
    store
      .list('channelAudits')
      .filter((a) => a.ref === param(req, 'id'))
      .sort((a, b) => b.date.localeCompare(a.date))
  );
  app.post('/channels/:id/trigger', async (req, reply) => {
    const id = param(req, 'id');
    return store.get('channels', id) ? text(reply, 200, 'OK') : text(reply, 404, `We could not find a channel with Id:'${id}'.`);
  });

  app.get('/clients/domain/:domain', async (req, reply) => {
    const domain = param(req, 'domain');
    return (
      store.list('clients').find((c) => c.clientDomain === domain) ??
      text(reply, 404, `Could not find client with clientDomain ${domain}`)
    );
  });
  // clientName is the one property core projects.
  app.get('/clients/:id/:property', async (req, reply) => {
    const property = param(req, 'property');
    if (property !== 'clientName') {
      return text(reply, 404, `The property (${property}) you are trying to retrieve is not found.`);
    }
    const client = store.get('clients', param(req, 'id'));
    return client ? { name: client.name } : text(reply, 404, `Client with id ${param(req, 'id')} could not be found.`);
  });

  app.get('/audits', async (req, reply) => {
    const q = req.query as Record<string, any>;
    try {
      const filters: Record<string, any> = q.filters ? JSON.parse(q.filters) : {};
      const when = 'eventIdentification.eventDateTime';
      if (typeof filters[when] === 'string') filters[when] = JSON.parse(filters[when]);
      const patient = 'participantObjectIdentification.participantObjectID';
      if (typeof filters[patient] === 'string') filters[patient] = new RegExp(JSON.parse(filters[patient]));
      const rows = store
        .list('audits')
        .filter((a) => Object.entries(filters).every(([key, x]) => satisfies(valuesAt(a, key.split('.')), x)))
        .sort((a, b) => b.eventIdentification.eventDateTime.localeCompare(a.eventIdentification.eventDateTime));
      const whole = q.filterRepresentation === 'full' || q.filterRepresentation === 'simpledetails';
      return pageOf(rows, q).map((audit) => {
        if (whole) return audit;
        const { participantObjectIdentification: _p, activeParticipant: _a, rawMessage: _r, ...row } = audit;
        return row;
      });
    } catch (e) {
      return text(reply, 500, `Could not retrieve audits via the API: ${e}`);
    }
  });
  app.get('/audits/:id', async (req, reply) => {
    const id = param(req, 'id');
    return store.get('audits', id) ?? text(reply, 404, `Could not find audits record with ID: ${id}`);
  });
}

/** Mediator registration, configuration and heartbeats (src/api/mediators.js), all keyed by URN. */
function registerMediators(app: FastifyInstance, store: DataStore): void {
  const urnOf = (req: FastifyRequest) => String((req.params as Record<string, string>).urn);
  const MASK = '**********';
  const passwords = (m: any): string[] => (m.configDefs ?? []).filter((d: any) => d.type === 'password').map((d: any) => d.param);
  /** Core never returns a password param's value when reading one mediator. */
  const masked = (m: any) => ({
    ...m,
    ...(m.config
      ? { config: Object.fromEntries(Object.entries(m.config).map(([k, v]) => [k, passwords(m).includes(k) ? MASK : v])) }
      : {}),
  });
  const semver = (v: unknown) => /^(\d+)\.(\d+)\.(\d+)(?:[-+].*)?$/.exec(String(v ?? ''))?.slice(1, 4).map(Number);
  const newer = (a: number[], b: number[]) => (a[0] - b[0] || a[1] - b[1] || a[2] - b[2]) > 0;

  app.get('/mediators', async () => store.list('mediators'));
  app.get('/mediators/:urn', async (req, reply) => {
    const mediator = store.get('mediators', urnOf(req));
    return mediator ? masked(mediator) : text(reply, 404, 'Not Found');
  });

  // Registering again updates the stored mediator only when the version is
  // newer, and keeps the config values already set.
  app.post('/mediators', async (req, reply) => {
    const mediator = makeRecord(req.body);
    const invalid = (message: string) => text(reply, 400, `Could not add Mediator via the API: ValidationError: ${message}`);
    if (!mediator.urn) return invalid('URN is required');
    const version = semver(mediator.version);
    if (!version) return invalid('Version is required. Must be in SemVer form x.y.z');
    const existing = store.get('mediators', mediator.urn);
    if (existing) {
      if (newer(version, semver(existing.version) ?? [0, 0, 0])) {
        const config = mediator.config || existing.config ? { ...mediator.config, ...existing.config } : undefined;
        store.create('mediators', mediator.urn, { ...existing, ...mediator, _id: existing._id, ...(config ? { config } : {}) });
      }
    } else {
      if (!mediator.endpoints?.length) return invalid('At least 1 endpoint is required');
      store.create('mediators', mediator.urn, mediator);
    }
    return text(reply, 201, 'Created');
  });

  app.delete('/mediators/:urn', async (req, reply) => {
    store.destroy('mediators', urnOf(req));
    return text(reply, 200, `Mediator with urn ${urnOf(req)} has been successfully removed by ${userEmail(req)}`);
  });

  // The config comes back when asked for, or when it changed since the last heartbeat.
  app.post('/mediators/:urn/heartbeat', async (req, reply) => {
    const mediator = store.get('mediators', urnOf(req));
    if (!mediator) return text(reply, 404, 'Not Found');
    const body = (req.body ?? {}) as Record<string, any>;
    if (body.uptime === undefined || body.uptime === null) return text(reply, 400, 'Bad Request');
    store.update('mediators', mediator.urn, { _lastHeartbeat: new Date().toISOString(), _uptime: body.uptime });
    const changed = mediator._configModifiedTS > mediator._lastHeartbeat;
    return (changed || body.config === true) && mediator.config ? mediator.config : text(reply, 200, '');
  });

  app.put('/mediators/:urn/config', async (req, reply) => {
    const mediator = store.get('mediators', urnOf(req));
    if (!mediator) return text(reply, 404, 'No mediator found for this urn.');
    const config = { ...((req.body ?? {}) as Record<string, any>) };
    for (const [param, value] of Object.entries(config)) {
      const def = (mediator.configDefs ?? []).find((d: any) => d.param === param);
      if (!def) return text(reply, 400, `No config definition found for parameter ${param}`);
      const scalar: Record<string, string> = { string: 'string', bigstring: 'string', password: 'string', number: 'number', bool: 'boolean' };
      if (!def.array && scalar[def.type] && typeof value !== scalar[def.type]) {
        const what: Record<string, string> = { bigstring: 'large string', bool: 'boolean', password: 'string representing a password' };
        return text(reply, 400, `Expected config param ${param} to be a ${what[def.type] ?? def.type}.`);
      }
      if (def.type === 'option' && !def.values.includes(value)) {
        return text(reply, 400, `Expected config param ${param} to be one of ${def.values}`);
      }
      // A masked password sent back unchanged keeps its stored value.
      if (def.type === 'password' && value === MASK) config[param] = mediator.config?.[param];
    }
    store.update('mediators', mediator.urn, { config, _configModifiedTS: new Date().toISOString() });
    return text(reply, 200, 'OK');
  });

  // Install the channels a mediator ships with: all of them, or those named.
  app.post('/mediators/:urn/channels', async (req, reply) => {
    const urn = urnOf(req);
    const mediator = store.get('mediators', urn);
    if (!mediator) return text(reply, 404, 'No mediator found for this urn.');
    const names: string[] = Array.isArray(req.body) ? req.body : [];
    const defaults: any[] = mediator.defaultChannelConfig ?? [];
    const chosen = names.length ? defaults.filter((c) => names.includes(c.name)) : defaults;
    if (chosen.length < names.length) {
      return text(
        reply,
        400,
        `Could not load mediator default channel config, one or more channels in the request body not found in the mediator config (urn: ${urn})`
      );
    }
    for (const { _id: _drop, ...channel } of chosen) {
      const record = makeRecord({ status: 'enabled', ...channel });
      store.create('channels', record._id, record);
    }
    return text(reply, 201, 'Created');
  });
}

/** Configuration export, validation and import (src/api/metadata.js). */
function registerMetadata(app: FastifyInstance, store: DataStore): void {
  /** Export key -> store collection, the field that identifies a doc, and the fields its model requires. */
  const COLLECTIONS: Record<string, { collection: string; uid: string; required: string[] }> = {
    Channels: { collection: 'channels', uid: 'name', required: ['name', 'urlPattern'] },
    Clients: { collection: 'clients', uid: 'clientID', required: ['clientID', 'name'] },
    Mediators: { collection: 'mediators', uid: 'urn', required: ['urn', 'version', 'name'] },
    Users: { collection: 'users', uid: 'email', required: ['firstname', 'surname', 'email'] },
    ContactGroups: { collection: 'contactGroups', uid: 'group', required: ['group'] },
  };
  /** A copy without any _id or __v, at any depth. */
  const strip = (x: any): any =>
    Array.isArray(x)
      ? x.map(strip)
      : x && typeof x === 'object'
        ? Object.fromEntries(Object.entries(x).filter(([k]) => k !== '_id' && k !== '__v').map(([k, v]) => [k, strip(v)]))
        : x;

  // The mock holds no passwords or keys, so those two collections export empty.
  app.get('/metadata', async () => [
    {
      ...Object.fromEntries(Object.entries(COLLECTIONS).map(([key, { collection }]) => [key, strip(store.list(collection))])),
      Passports: [],
      KeystoreModelAPI: [],
    },
  ]);

  const process = (body: any, save: boolean) =>
    Object.entries((body ?? {}) as Record<string, any>).flatMap(([model, docs]) =>
      (Array.isArray(docs) ? docs : []).map((record: any) => {
        const spec = COLLECTIONS[model];
        if (!spec) return { model, record, status: 'Error', message: 'Invalid Collection in Import Object' };
        const uid = record?.[spec.uid];
        const existing = store.list(spec.collection).find((d) => d[spec.uid] === uid);
        const result = (status: string, message = '') => ({ model, record, status, message, ...(uid === undefined ? {} : { uid }) });
        const missing = existing ? [] : spec.required.filter((k) => !record?.[k]);
        if (missing.length) {
          const why = missing.map((k) => `${k}: Path \`${k}\` is required.`).join(', ');
          return result('Error', save ? `validation failed: ${why}` : `Document Validation failed: ValidationError: ${why}`);
        }
        if (!save) return result(existing ? 'Conflict' : 'Valid');
        const doc = existing ? { ...existing, ...record, _id: existing._id } : makeRecord(record);
        store.create(spec.collection, spec.collection === 'mediators' ? doc.urn : doc._id, doc);
        return result(existing ? 'Updated' : 'Inserted');
      })
    );
  for (const [path, save] of [['/metadata', true], ['/metadata/validate', false]] as const) {
    app.post(path, async (req, reply) => {
      reply.code(201);
      return process(req.body, save);
    });
  }
}

const plugin: MockSystemPlugin = {
  name: 'openhim',
  credential: {
    type: 'userpass',
    fields: [
      { name: 'apiUrl', role: 'url' },
      { name: 'username', role: 'email', value: 'root@openhim.org' },
      { name: 'password', role: 'secret', secret: { charset: 'alnum', length: 16 } },
    ],
  },

  usage,
  guide,

  async overrides(app: FastifyInstance, store: DataStore, _config: SystemConfig) {
    // POST /chw/encounter — sample mediator route (createEncounter). Its body is
    // whatever the mediator behind the channel returns; this one echoes the
    // stored encounter.
    app.post('/chw/encounter', async (req, reply) => {
      const record = makeRecord(req.body);
      record.receivedAt = new Date().toISOString();
      store.create('encounters', String(record._id), record);
      reply.code(201);
      return record;
    });

    // Messages are core's own (src/api/channels.js, clients.js, tasks.js).
    registerResource(app, store, {
      collection: 'channels',
      base: '/channels',
      notFound: (id) => `We could not find a channel with Id:'${id}'.`,
      created: () => 'Channel successfully created',
      updated: () => 'The channel was successfully updated',
      deleted: () => 'The channel was successfully deleted',
      // Core's patch-history plugin records every change as a JSON Patch.
      afterUpdate: (id, before, patch) => {
        const ops = Object.keys(patch)
          .filter((k) => JSON.stringify(before[k]) !== JSON.stringify(patch[k]))
          .map((k) => ({ op: k in before ? 'replace' : 'add', path: `/${k}`, value: patch[k] }));
        if (!ops.length) return;
        const audit = makeRecord({ ref: id, ops, date: new Date().toISOString(), updatedBy: { name: 'Super User' } });
        store.create('channelAudits', audit._id, audit);
      },
    });
    registerResource(app, store, {
      collection: 'clients',
      base: '/clients',
      notFound: (id) => `Client with id ${id} could not be found.`,
      created: () => 'Client successfully created',
      updated: () => 'Successfully updated client.',
      deleted: (id) => `Successfully removed client with ID ${id}`,
    });
    registerResource(app, store, {
      collection: 'tasks',
      base: '/tasks',
      notFound: (id) => `We could not find a Task with this ID: ${id}.`,
      created: (task, req) => `User ${userEmail(req)} created task with id ${task._id}`,
      updated: () => 'The Task was successfully updated',
      deleted: () => 'The Task was successfully deleted',
      build: buildTask,
      listItem: ({ transactions: _transactions, ...rest }) => rest,
    });

    registerTransactions(app, store);
    registerAdmin(app, store);
    registerMediators(app, store);
    registerMetadata(app, store);
  },

  seed,
};

export default plugin;
