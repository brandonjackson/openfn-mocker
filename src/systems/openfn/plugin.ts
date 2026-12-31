import { randomUUID } from 'node:crypto';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { MockSystemPlugin, SystemConfig } from '../types.js';
import type { DataStore } from '../../store.js';
import { selfUrlBase } from '../shared/self-url.js';
import { ID, nowIso, seconds, seed } from './seed.js';
import { usage } from './usage.js';
import { guide } from './guide.js';
import { Check, Problem, buildWorkflow, isUuid, projectYaml, provisioned, publicWorkflow, remapIds, same, type Entry, type Rec } from './model.js';

/**
 * OpenFn platform (Lightning API). The openfn adaptor exposes thin generic verbs
 * (request / get / post) over the Lightning REST API at `${baseUrl}/api/...`,
 * authenticated with a Bearer access token.
 *
 * Every route Lightning's API.md lists, except POST /api/users/register, which
 * a stock Lightning answers with 501. Behaviour is read from Lightning's
 * controllers; `model.ts` holds the validation. What to know:
 *
 *  - Projects, users, jobs, work orders, runs and log lines are JSON:API
 *    documents; workflows and credentials are `{ workflow(s) }` and
 *    `{ credential(s) }`; errors are RFC 9457 problem documents.
 *  - Jobs are read-only: change them through their workflow, or provisioning.
 *  - Nothing here starts a run. That is a webhook, outside /api.
 *
 * Tokens. Lightning has two kinds, and no route set works with both: users need
 * a service account's token, while creating or deleting a credential and
 * provisioning need a personal one. This mock takes any token anywhere, and
 * answers an unknown record as each route does for the token it mostly serves:
 * 403 `forbidden` ("or it might not exist") for a project, and for a workflow,
 * job, run, work order or credential named on its own; 404 inside a project
 * and for a user.
 */
const plugin: MockSystemPlugin = {
  name: 'openfn',
  auth: { required: true, schemes: ['bearer'], exemptPaths: ['/api/oauth/token'] },
  credential: {
    type: 'apikey',
    authHeader: { scheme: 'bearer', value: 'mock-token' },
    fields: [
      { name: 'baseUrl', role: 'url' },
      { name: 'access_token', role: 'secret', secret: { charset: 'hex', length: 40 } },
    ],
  },

  usage,
  guide,

  async overrides(app: FastifyInstance, store: DataStore, config: SystemConfig) {
    type Handler = (req: FastifyRequest, reply: FastifyReply, params: Rec, query: Rec) => unknown;
    const route = (method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE', url: string, handler: Handler): void => {
      app.route({
        method, url: `/api${url}`,
        handler: async (req, reply) => {
          try {
            return await handler(req, reply, (req.params ?? {}) as Rec, (req.query ?? {}) as Rec);
          } catch (e) {
            if (!(e instanceof Problem)) throw e;
            reply.code(e.status);
            if (String(req.headers.accept ?? '').includes('application/problem+json')) reply.type('application/problem+json');
            return e.body;
          }
        },
      });
    };

    // --------------------------------------------------------- finding things

    const self = (req: FastifyRequest): string => selfUrlBase(req, config.port);
    const api = (req: FastifyRequest): string => { const s = self(req); return s.slice(0, s.indexOf('/api/') + 4); };
    const uuid = (value: unknown, where: Partial<Entry>): string => {
      if (!isUuid(value)) throw new Problem('invalid_parameter', [{ ...where, code: 'type', detail: 'is not a UUID' }]);
      return value.toLowerCase();
    };
    const project = (id: unknown): Rec => {
      const p = store.list('projects', (x) => same(x.id, id)).at(0);
      if (!p) throw new Problem('forbidden');
      return p;
    };
    const workflows = (): Rec[] => store.list('workflows', (w) => !w.deleted_at);
    const projectOf = (workflow_id: string): string | undefined => store.get('workflows', workflow_id)?.project_id;
    /** Jobs live in their workflow; everything that names one gets it with where it belongs. */
    const jobs = (): Rec[] => workflows().flatMap((w) => w.jobs.map((j: Rec) => ({ ...j, workflow_id: w.id })));

    /** `/projects/:project_id/<things>/:id` and `/<things>/:id`: one record, or the refusal each gives. */
    const showing = (path: string, rows: () => Rec[], projectId: (r: Rec) => string | undefined, answer: (req: FastifyRequest, r: Rec) => Rec): void => {
      route('GET', `/projects/:project_id${path}/:id`, (req, _reply, params) => {
        const p = project(params.project_id);
        const id = uuid(params.id, { path: 'id' });
        const hit = rows().find((r) => r.id === id && projectId(r) === p.id);
        if (!hit) throw new Problem('not_found');
        return answer(req, hit);
      });
      route('GET', `${path}/:id`, (req, _reply, params) => {
        const hit = rows().find((r) => same(r.id, params.id));
        if (!hit) throw new Problem('forbidden');
        return answer(req, hit);
      });
    };
    /** The same two places, for a list. */
    const listing = (path: string, list: (req: FastifyRequest, within: Rec | undefined, query: Rec) => unknown): void => {
      route('GET', `/projects/:project_id${path}`, (req, _reply, params, q) => list(req, project(params.project_id), q));
      route('GET', path, (req, _reply, _params, q) => list(req, q.project_id === undefined ? undefined : project(q.project_id), q));
    };

    // --------------------------------------------------------- JSON:API documents

    const page = (req: FastifyRequest, rows: Rec[], q: Rec, filters: Rec): { rows: Rec[]; meta: Rec; links: Rec } => {
      const number = (v: unknown, fallback: number): number => { const n = parseInt(String(v), 10); return n > 0 ? n : fallback; };
      const page_size = Math.min(number(q.page_size, 10), 100);
      const total_pages = Math.max(1, Math.ceil(rows.length / page_size));
      const page_number = Math.min(number(q.page, 1), total_pages);
      const inPath = (req.params ?? {}) as Rec;
      const at = (n: number): string => {
        const params = new URLSearchParams();
        for (const [k, v] of Object.entries({ ...filters, page: n, page_size }).sort(([a], [b]) => (a < b ? -1 : 1))) if (!(k in inPath)) params.set(k, [v].flat().join(','));
        return `${self(req)}?${params}`;
      };
      return {
        rows: rows.slice((page_number - 1) * page_size, page_number * page_size),
        meta: { total_entries: rows.length, total_pages, page_number, page_size },
        links: { self: at(page_number), first: at(1), last: at(total_pages), next: page_number < total_pages ? at(page_number + 1) : null, prev: page_number > 1 ? at(page_number - 1) : null },
      };
    };
    const ATTRIBUTES: Record<string, string[]> = {
      projects: ['name', 'description'], users: ['email', 'first_name', 'last_name', 'role'], jobs: ['name'],
      work_orders: ['state', 'last_activity', 'inserted_at', 'updated_at'], runs: ['state', 'started_at', 'finished_at', 'priority', 'error_type'],
      log_lines: ['source', 'level', 'message', 'timestamp', 'step_id', 'run_id'],
    };
    const resource = (req: FastifyRequest, type: string, r: Rec): Rec => ({
      type, id: r.id, attributes: Object.fromEntries(ATTRIBUTES[type].map((k) => [k, r[k] ?? null])),
      ...(type === 'users' || type === 'log_lines' ? {} : { relationships: {} }), ...(type === 'log_lines' ? {} : { links: { self: `${api(req)}/${type}/${r.id}` } }),
    });
    const listDoc = (req: FastifyRequest, type: string, rows: Rec[], q: Rec, filters: Rec = {}): Rec => {
      const p = page(req, rows, q, filters);
      return {
        data: p.rows.map((r) => resource(req, type, r)), ...(type === 'users' ? {} : { included: [] }),
        ...(['work_orders', 'runs', 'log_lines'].includes(type) ? { meta: p.meta } : {}), links: p.links,
      };
    };
    const showDoc = (type: string) => (req: FastifyRequest, r: Rec): Rec => ({ data: resource(req, type, r), included: [], links: { self: self(req) } });

    // --------------------------------------------------------- history: work orders, runs, log lines

    const RUN_STATES = ['available', 'claimed', 'started', 'success', 'failed', 'crashed', 'cancelled', 'killed', 'exception', 'lost'];
    const WORK_ORDER_STATES = ['rejected', 'pending', 'running', 'success', 'failed', 'crashed', 'cancelled', 'killed', 'exception', 'lost'];
    /** Read filters by name: an id, a time, a list of states, a log level. All that can't be read are reported together. */
    const filtering = (q: Rec, kinds: Record<string, 'id' | 'ids' | 'time' | string[]>, one = false): Rec => {
      const errors: Entry[] = [];
      const bad = (parameter: string, code: string, detail: string): void => { errors.push({ parameter, code, detail }); };
      const out: Rec = {};
      for (const [k, kind] of Object.entries(kinds)) {
        if (q[k] === undefined || q[k] === '') continue;
        const values = [q[k]].flat().flatMap((v) => (kind === 'id' || kind === 'time' || one ? [String(v)] : String(v).split(',').filter(Boolean)));
        if (kind === 'time') {
          const ms = Date.parse(/(Z|[+-]\d\d:?\d\d)$/.test(values[0]) ? values[0] : `${values[0].replace(' ', 'T')}Z`);
          if (!/^\d{4}-\d\d-\d\d[T ]\d\d:\d\d/.test(values[0]) || Number.isNaN(ms)) bad(k, 'type', 'is invalid');
          else out[k] = new Date(ms).toISOString();
        } else if (kind === 'id' || kind === 'ids') {
          if (values.some((v) => !isUuid(v))) bad(k, 'type', 'is invalid');
          else out[k] = kind === 'id' ? values[0].toLowerCase() : values.map((v) => v.toLowerCase());
        } else if (values.some((v) => !kind.includes(v))) bad(k, 'not_allowed', one ? 'is invalid' : 'has an invalid entry');
        else out[k] = one ? values[0] : values;
      }
      if (errors.length) throw new Problem('invalid_parameter', errors);
      return out;
    };
    const TIMES = { inserted_after: 'time', inserted_before: 'time', updated_after: 'time', updated_before: 'time' } as const;
    const inTime = (r: Rec, f: Rec): boolean =>
      (!f.inserted_after || r.inserted_at >= f.inserted_after) && (!f.inserted_before || r.inserted_at <= f.inserted_before) &&
      (!f.updated_after || r.updated_at >= f.updated_after) && (!f.updated_before || r.updated_at <= f.updated_before);
    const newest = (key: string) => (a: Rec, b: Rec): number => (a[key] < b[key] ? 1 : a[key] > b[key] ? -1 : 0);

    listing('/work_orders', (req, within, q) => {
      const f = filtering(q, { id: 'ids', state: WORK_ORDER_STATES, workflow_id: 'id', project_id: 'id', ...TIMES });
      const rows = store.list('work_orders', (w) =>
        (!within || projectOf(w.workflow_id) === within.id) && (!f.id || f.id.includes(w.id)) && (!f.state || f.state.includes(w.state)) &&
        (!f.workflow_id || w.workflow_id === f.workflow_id) && inTime(w, f));
      return listDoc(req, 'work_orders', rows.sort(newest('last_activity')), q, f);
    });
    showing('/work_orders', () => store.list('work_orders'), (w) => projectOf(w.workflow_id), showDoc('work_orders'));

    listing('/runs', (req, within, q) => {
      const f = filtering(q, { state: RUN_STATES, workflow_id: 'id', work_order_id: 'id', project_id: 'id', ...TIMES });
      const rows = store.list('runs', (r) =>
        (!within || projectOf(r.workflow_id) === within.id) && (!f.state || f.state.includes(r.state)) && (!f.workflow_id || r.workflow_id === f.workflow_id) &&
        (!f.work_order_id || r.work_order_id === f.work_order_id) && inTime(r, f));
      return listDoc(req, 'runs', rows.sort(newest('inserted_at')), q, f);
    });
    showing('/runs', () => store.list('runs'), (r) => projectOf(r.workflow_id), showDoc('runs'));

    route('GET', '/log_lines', (req, _reply, _params, q) => {
      const within = q.project_id === undefined ? undefined : project(q.project_id);
      const ids = filtering(q, { project_id: 'id', workflow_id: 'id', job_id: 'id', work_order_id: 'id', run_id: 'id', timestamp_after: 'time', timestamp_before: 'time' });
      const f = { ...ids, ...filtering(q, { level: ['success', 'always', 'info', 'warn', 'error', 'debug'] }, true) } as Rec;
      const rows = store.list('log_lines', (l) => {
        const run = store.get('runs', l.run_id);
        return (!within || projectOf(run.workflow_id) === within.id) && (!f.workflow_id || run.workflow_id === f.workflow_id) && (!f.work_order_id || run.work_order_id === f.work_order_id) &&
          (!f.job_id || l.job_id === f.job_id) && (!f.run_id || l.run_id === f.run_id) && (!f.level || l.level === f.level) &&
          (!f.timestamp_after || l.timestamp >= f.timestamp_after) && (!f.timestamp_before || l.timestamp <= f.timestamp_before);
      });
      return listDoc(req, 'log_lines', rows.sort(newest('timestamp')), q, f);
    });

    // --------------------------------------------------------- jobs and workflows

    listing('/jobs', (req, within, q) =>
      listDoc(req, 'jobs', jobs().filter((j) => !within || projectOf(j.workflow_id) === within.id), q, within ? { project_id: within.id } : {}));
    showing('/jobs', jobs, (j) => projectOf(j.workflow_id), showDoc('jobs'));

    // Workflows come whole, jobs and all, and are not paged.
    listing('/workflows', (_req, within) => ({
      workflows: workflows().filter((w) => !within || w.project_id === within.id).sort((a, b) => (a.name < b.name ? -1 : 1)).map(publicWorkflow),
    }));
    showing('/workflows', workflows, (w) => w.project_id, (_req, w) => ({ workflow: publicWorkflow(w) }));

    const object = (req: FastifyRequest): Rec => {
      if (!req.body || typeof req.body !== 'object' || Array.isArray(req.body)) throw new Problem('malformed');
      return req.body as Rec;
    };
    const matches = (check: Check, body: Rec, field: string, id: string): void => {
      if (field in body && !same(body[field], id)) check.at([field], 'mismatch', 'does not match the id in the path');
    };

    route('POST', '/projects/:project_id/workflows', (req, reply, params) => {
      const p = project(params.project_id);
      const body = object(req);
      const check = new Check();
      const { id: _client, ...rest } = remapIds(body);
      const w = buildWorkflow(store, undefined, { ...rest, project_id: p.id }, check);
      matches(check, body, 'project_id', p.id);
      check.refuse();
      reply.code(201);
      return { workflow: publicWorkflow(store.create('workflows', w.id, w)) };
    });
    // PUT and PATCH are the same: what is sent changes, and a list that is sent replaces the stored one.
    for (const method of ['PUT', 'PATCH'] as const) {
      route(method, '/projects/:project_id/workflows/:id', (req, _reply, params) => {
        const p = project(params.project_id);
        const id = uuid(params.id, { path: 'id' });
        const stored = workflows().find((w) => w.id === id && w.project_id === p.id);
        if (!stored) throw new Problem('not_found');
        const body = object(req);
        const check = new Check();
        const { id: _id, project_id: _project, ...rest } = body;
        const w = buildWorkflow(store, stored, rest, check);
        matches(check, body, 'project_id', p.id);
        matches(check, body, 'id', id);
        check.refuse();
        return { workflow: publicWorkflow(store.replace('workflows', id, w)) };
      });
    }

    // --------------------------------------------------------- projects

    const PROJECT_NAME = /^[a-z\-\d]+$/;
    const projectDoc = (req: FastifyRequest, p: Rec): Rec => {
      const doc = showDoc('projects')(req, p);
      doc.data.attributes.members = p.members;
      return doc;
    };
    const newProject = (values: Rec): Rec => ({
      allow_support_access: false, concurrency: null, scheduled_deletion: null, requires_mfa: false, retention_policy: 'retain_all', history_retention_period: null,
      dataclip_retention_period: null, color: null, env: 'main', parent_id: null, description: null, inserted_at: seconds(nowIso()), updated_at: seconds(nowIso()), ...values,
    });
    const nameTaken = (check: Check, body: Rec, id: string): void => {
      if (store.list('projects', (p) => p.id !== id && p.name === body.name).length) check.at(['name'], 'taken', 'has already been taken');
    };
    const userByEmail = (email: unknown): Rec | undefined => store.list('users', (u) => same(u.email, email)).at(0);

    route('GET', '/projects', (req, _reply, _params, q) => listDoc(req, 'projects', store.list('projects').sort((a, b) => (a.name < b.name ? -1 : 1)), q));
    route('GET', '/projects/:id', (req, _reply, params) => projectDoc(req, project(params.id)));
    // Create under an id you choose (201), or replace the name and description (200; members are only read when creating).
    route('PUT', '/projects/:id', (req, reply, params) => {
      const id = uuid(params.id, { path: 'id' });
      const existing = store.get('projects', id);
      const body = object(req);
      const check = new Check();
      check.keys(body, ['id', 'name', 'description', 'members', 'notify']);
      matches(check, body, 'id', id);
      if (check.text(body.name, ['name'], { format: PROJECT_NAME })) nameTaken(check, body, id);
      check.text(body.description, ['description'], { optional: true, max: 240 });
      const members: Rec[] = [];
      if (!existing) {
        (Array.isArray(body.members) ? body.members : []).forEach((m: any, i: number) => {
          const user = check.text(m?.email, ['members', i, 'email']) ? userByEmail(m.email) : undefined;
          if (m?.email && !user) check.at(['members', i, 'email'], 'not_found', 'names nothing you can see');
          if (!m?.role) check.at(['members', i, 'role'], 'required', "can't be blank");
          else if (!['viewer', 'editor', 'admin', 'owner'].includes(m.role)) check.at(['members', i, 'role'], 'not_allowed', 'is invalid');
          const first = members.findIndex((x) => x.email === user?.email);
          if (user && first >= 0) check.at(['members', i, 'email'], 'duplicate', `names the same user as #/members/${first}`);
          if (user) members.push({ email: user.email, role: m.role });
        });
        const owners = members.filter((m) => m.role === 'owner').length;
        if (!check.entries.some((e) => e.pointer?.startsWith('#/members')) && owners !== 1) {
          check.at(['members'], 'one_owner', owners ? 'A project can have only one owner.' : 'Every project must have exactly one owner.');
        }
      }
      check.refuse();
      const fields = { name: body.name, description: body.description ?? null, updated_at: seconds(nowIso()) };
      reply.code(existing ? 200 : 201);
      return projectDoc(req, existing ? store.replace('projects', id, { ...existing, ...fields }) : store.create('projects', id, newProject({ id, ...fields, members })));
    });

    // --------------------------------------------------------- provisioning: a whole project in one document

    route('GET', '/provision/yaml', (_req, reply, _params, q) => {
      if (q.id === undefined) throw new Problem('invalid_parameter', [{ parameter: 'id', code: 'required', detail: "can't be blank" }]);
      const yaml = projectYaml(store, project(q.id));
      reply.type('text/yaml; charset=utf-8');
      return yaml;
    });
    route('GET', '/provision/:id', (_req, _reply, params) => ({ data: provisioned(store, project(params.id)) }));
    // Everything has an id the caller chose. Lightning wants the whole project in the document; here,
    // a workflow left out of it is left alone.
    route('POST', '/provision', (req, reply) => {
      const body = object(req);
      const check = new Check();
      if (body.id !== undefined && body.id !== null && !isUuid(body.id)) throw new Problem('invalid', [{ pointer: '#/id', code: 'type', detail: 'is not a UUID' }]);
      check.text(body.id, ['id']);
      const existing = body.id ? store.get('projects', body.id.toLowerCase()) : undefined;
      const id = body.id?.toLowerCase();
      check.keys(body, ['id', 'name', 'description', 'workflows', 'collections', 'project_credentials', 'channels', 'allow_support_access', 'concurrency', 'scheduled_deletion', 'requires_mfa',
        'retention_policy', 'history_retention_period', 'dataclip_retention_period', 'color', 'env', 'parent_id', 'inserted_at', 'updated_at']);
      const named = { name: body.name ?? existing?.name, description: body.description === undefined ? existing?.description ?? null : body.description };
      if (check.text(named.name, ['name'], { format: PROJECT_NAME })) nameTaken(check, named, id);
      check.text(named.description, ['description'], { optional: true, max: 240 });

      const list = (key: string): Rec[] => (Array.isArray(body[key]) ? body[key].map((x: any) => x ?? {}) : []);
      const built = list('workflows').map((w, i) => {
        const stored = w.id ? store.get('workflows', String(w.id).toLowerCase()) : undefined;
        if (!w.id) check.at(['workflows', i, 'id'], 'required', "can't be blank");
        if (stored && stored.project_id !== id) check.at(['workflows', i, 'id'], 'taken', 'has already been taken');
        if (w.delete === true) return stored && { ...stored, deleted_at: seconds(nowIso()) };
        return { ...buildWorkflow(store, stored, { ...w, project_id: id }, check, ['workflows', i], false), id: w.id };
      });
      const links = list('project_credentials').flatMap((c, i) => {
        // a link that is there already, or to somebody else's credential, is passed over
        if (store.list('credentials').some((x) => x.project_credentials.some((l: Rec) => l.id === c.id)) || c.owner !== store.get('users', ID.user).email) return [];
        const credential = store.list('credentials', (x) => x.name === c.name && x.user_id === ID.user).at(0);
        if (!credential) check.at(['project_credentials', i, 'name'], 'not_found', 'names nothing you can see');
        return credential ? [{ credential, link: { id: c.id, project_id: id, credential_id: credential.id, inserted_at: seconds(nowIso()), updated_at: seconds(nowIso()) } }] : [];
      });
      const collections = list('collections').map((c, i) => {
        const stored = c.id ? store.get('collections', c.id) : undefined;
        if (!c.id) check.at(['collections', i, 'id'], 'required', "can't be blank");
        if (c.delete !== true) check.text(c.name ?? stored?.name, ['collections', i, 'name'], { format: COLLECTION_NAME, bad: 'Collection name must be URL safe' });
        return { sent: c, stored };
      });
      check.refuse();

      const p = existing
        ? store.replace('projects', id, { ...existing, ...named, updated_at: seconds(nowIso()) })
        : store.create('projects', id, newProject({ id, ...named, members: [{ email: store.get('users', ID.user).email, role: 'owner' }] }));
      for (const w of built) if (w) store.upsert('workflows', w.id, w);
      for (const { credential, link } of links) store.replace('credentials', credential.id, { ...credential, project_credentials: [...credential.project_credentials, link] });
      for (const { sent, stored } of collections) {
        if (sent.delete === true) store.destroy('collections', sent.id);
        else store.upsert('collections', sent.id, { inserted_at: nowIso(), ...stored, id: sent.id, project_id: id, name: sent.name ?? stored?.name });
      }
      reply.code(201);
      reply.header('location', `/api/provision/${id}`);
      return { data: provisioned(store, p) };
    });

    // --------------------------------------------------------- collections (their items are the collections adaptor's business)

    const COLLECTION_NAME = /^[a-z0-9]+([-_.][a-z0-9]+)*$/;
    const collectionDoc = (c: Rec): Rec => ({ data: { id: c.id, project_id: c.project_id, name: c.name } });
    route('GET', '/projects/:project_id/collections/:id', (_req, _reply, params) => {
      const p = project(params.project_id);
      const c = store.get('collections', uuid(params.id, { path: 'id' }));
      if (!c || c.project_id !== p.id) throw new Problem('not_found');
      return collectionDoc(c);
    });
    route('PUT', '/projects/:project_id/collections/:id', (req, reply, params) => {
      const p = project(params.project_id);
      const id = uuid(params.id, { path: 'id' });
      const existing = store.get('collections', id);
      if (existing && existing.project_id !== p.id) throw new Problem('id_taken');
      const body = object(req);
      const check = new Check();
      check.keys(body, ['id', 'name']);
      matches(check, body, 'id', id);
      if (check.text(body.name, ['name'], { format: COLLECTION_NAME, bad: 'Collection name must be URL safe' }) &&
        store.list('collections', (c) => c.id !== id && c.project_id === p.id && c.name === body.name).length) check.at(['name'], 'taken', 'A collection with this name already exists');
      check.refuse();
      reply.code(existing ? 200 : 201);
      return collectionDoc(store.upsert('collections', id, { inserted_at: nowIso(), ...existing, id, project_id: p.id, name: body.name }).record);
    });

    // --------------------------------------------------------- credentials (their secrets never come back)

    const credentialData = (c: Rec): Rec => ({
      id: c.id, name: c.name, schema: c.schema, external_id: c.external_id, user_id: c.user_id, project_credentials: c.project_credentials,
      projects: c.project_credentials.map((l: Rec) => store.get('projects', l.project_id)).map((p: Rec) => ({ id: p.id, name: p.name, description: p.description })),
      inserted_at: c.inserted_at, updated_at: c.updated_at,
    });
    const credentialDoc = (c: Rec): Rec => ({ credential: credentialData(c), errors: {} });
    listing('/credentials', (req, within, q) => {
      const rows = store.list('credentials', (c) => (within ? c.project_credentials.some((l: Rec) => l.project_id === within.id) : c.user_id === ID.user));
      const p = page(req, rows.sort((a, b) => (a.name.toLowerCase() < b.name.toLowerCase() ? -1 : 1)), q, within ? { project_id: within.id } : {});
      return { credentials: p.rows.map(credentialData), errors: {}, links: p.links };
    });
    const credential = (id: unknown): Rec => {
      const c = store.list('credentials', (x) => same(x.id, id)).at(0);
      if (!c) throw new Problem('forbidden');
      return c;
    };
    route('GET', '/credentials/:id', (_req, _reply, params) => credentialDoc(credential(params.id)));

    /** A credential's schema is an adaptor's full package name; a short one is looked up. */
    const schemaName = (s: string): string => (s.startsWith('@') || ['raw', 'oauth'].includes(s) ? s : `@openfn/language-${s}`);
    const saveCredential = (reply: FastifyReply, body: Rec, check: Check, id: string, existing: Rec | undefined, owner: string): Rec => {
      if (check.text(body.name, ['name']) && store.list('credentials', (c) => c.id !== id && c.user_id === owner && c.name === body.name).length) {
        check.at(['name'], 'taken', 'you have another credential with the same name');
      }
      const schema = body.schema ?? existing?.schema;
      check.text(schema, ['schema'], { max: 100 });
      const sent = body.project_credentials ?? [];
      const now = seconds(nowIso());
      const links: Rec[] = [...(existing?.project_credentials ?? [])];
      if (!Array.isArray(sent)) check.at(['project_credentials'], 'type', 'is invalid');
      else {
        sent.forEach((l: any, i: number) => {
          const at = ['project_credentials', i, 'project_id'];
          if (!check.text(l?.project_id, at)) return;
          const p = store.list('projects', (x) => same(x.id, l.project_id)).at(0);
          if (!p) check.at(at, 'not_found', 'names nothing you can see');
          else if (!links.some((x) => x.project_id === p.id)) links.push({ id: randomUUID(), project_id: p.id, credential_id: id, inserted_at: now, updated_at: now });
        });
      }
      check.refuse();
      reply.code(existing ? 200 : 201);
      return credentialDoc(store.upsert('credentials', id, {
        external_id: body.external_id ?? null, inserted_at: now, ...existing, id, name: body.name, schema: schemaName(schema), user_id: owner, project_credentials: links, updated_at: now,
      }).record);
    };
    route('POST', '/credentials', (req, reply) => saveCredential(reply, object(req), new Check(), randomUUID(), undefined, ID.user));
    route('PUT', '/credentials/:id', (req, reply, params) => {
      const id = uuid(params.id, { path: 'id' });
      const existing = store.get('credentials', id);
      const body = object(req);
      const check = new Check();
      check.keys(body, ['id', 'name', 'owner', 'schema', 'credential_bodies', 'project_credentials']);
      matches(check, body, 'id', id);
      const [main, ...more] = Array.isArray(body.credential_bodies) ? body.credential_bodies : [];
      if (more.length || main?.name !== 'main' || !main.body || typeof main.body !== 'object') check.at(['credential_bodies'], 'one_body', 'must be one body named main, holding an object');
      // Only a service account may name an owner; left out, it is the caller.
      const owner = body.owner === undefined ? store.get('users', existing?.user_id ?? ID.user) : userByEmail(body.owner);
      if (!owner) check.at(['owner'], 'not_found', 'names nothing you can see');
      else if (existing && existing.user_id !== owner.id) check.at(['owner'], 'not_allowed', "can't change when replacing a credential");
      return saveCredential(reply, body, check, id, existing, owner?.id ?? ID.user);
    });
    route('DELETE', '/credentials/:id', (_req, reply, params) => {
      const c = credential(params.id);
      const links = c.project_credentials.map((l: Rec) => l.id);
      const ran = new Set(store.list('runs').map((r) => r.workflow_id));
      if (workflows().some((w) => ran.has(w.id) && w.jobs.some((j: Rec) => links.includes(j.project_credential_id)))) throw new Problem('in_use');
      store.destroy('credentials', c.id);
      reply.code(204);
      return reply.send();
    });

    // --------------------------------------------------------- users

    const user = (id: unknown): Rec => {
      const u = store.get('users', uuid(id, { path: 'id' }));
      if (!u) throw new Problem('not_found');
      return u;
    };
    const userDoc = (req: FastifyRequest, u: Rec): Rec => ({ data: resource(req, 'users', u) });
    const checkUser = (check: Check, u: Rec, password: unknown): void => {
      check.text(u.first_name, ['first_name'], { max: 255 });
      check.text(u.last_name, ['last_name'], { max: 255 });
      if (!['user', 'superuser'].includes(u.role)) check.at(['role'], 'not_allowed', 'is invalid');
      if (typeof password === 'string' && password.length < 12) check.at(['password'], 'too_short', 'should be at least 12 character(s)');
    };
    route('GET', '/users', (req, _reply, _params, q) => {
      const rows = store.list('users', (u) => q.email === undefined || same(u.email, q.email));
      return listDoc(req, 'users', rows.sort((a, b) => (a.inserted_at < b.inserted_at ? -1 : 1)), q, q.email === undefined ? {} : { email: q.email });
    });
    route('GET', '/users/:id', (req, _reply, params) => userDoc(req, user(params.id)));
    route('POST', '/users', (req, reply) => {
      const body = object(req);
      const check = new Check();
      check.keys(body, ['email', 'password', 'first_name', 'last_name', 'role', 'confirmed']);
      const u = { id: randomUUID(), email: body.email, first_name: body.first_name, last_name: body.last_name, role: body.role ?? 'user', inserted_at: nowIso() };
      checkUser(check, u, body.password);
      if (check.text(body.email, ['email'], { max: 160, format: /^[^\s]+@[^\s]+$/, bad: 'must have the @ sign and no spaces' }) && userByEmail(body.email)) check.at(['email'], 'taken', 'has already been taken');
      check.text(body.password, ['password'], { max: 72 });
      check.refuse();
      reply.code(201);
      return userDoc(req, store.create('users', u.id, { ...u, email: body.email.toLowerCase() }));
    });
    route('PATCH', '/users/:id', (req, _reply, params) => {
      const existing = user(params.id);
      const body = object(req);
      const check = new Check();
      check.keys(body, ['first_name', 'last_name', 'role', 'password', 'confirmed']); // an email can't be changed here
      const { first_name = existing.first_name, last_name = existing.last_name, role = existing.role } = body;
      const next = { ...existing, first_name, last_name, role };
      checkUser(check, next, body.password);
      check.refuse();
      return userDoc(req, store.replace('users', existing.id, next));
    });

    // --------------------------------------------------------- service account tokens

    // The mock can't check a signature, so any assertion shaped like a JWT is good for five minutes.
    route('POST', '/oauth/token', (req, reply) => {
      const refuse = (status: number, error: string, error_description: string): Rec => { reply.code(status); return { error, error_description }; };
      if (!String(req.headers['content-type'] ?? '').includes('application/x-www-form-urlencoded')) {
        return refuse(400, 'invalid_request', 'The body must be form-encoded, as application/x-www-form-urlencoded.');
      }
      const body = (req.body ?? {}) as Rec;
      if (body.grant_type === undefined) return refuse(400, 'invalid_request', 'The body has no single grant_type value. Send grant_type=client_credentials in the form-encoded body, not the query string.');
      if (body.grant_type !== 'client_credentials') return refuse(400, 'unsupported_grant_type', 'grant_type must be client_credentials.');
      if (body.client_assertion_type !== 'urn:ietf:params:oauth:client-assertion-type:jwt-bearer' || !body.client_assertion) {
        return refuse(400, 'invalid_request', 'Send client_assertion_type urn:ietf:params:oauth:client-assertion-type:jwt-bearer and the signed JWT in client_assertion.');
      }
      const scopes = String(body.scope ?? '').split(/\s+/).filter(Boolean);
      if (!scopes.length) return refuse(400, 'invalid_scope', 'scope is missing or empty. Name the token grants you need, separated by spaces.');
      if (scopes.some((s) => !['users:read', 'users:write', 'projects:write', 'credentials:write', 'collections:write'].includes(s))) {
        return refuse(400, 'invalid_scope', 'scope names something that is not a token grant. scopes_supported in /.well-known/oauth-authorization-server lists them.');
      }
      if (!/^[\w-]+\.[\w-]+\.[\w-]+$/.test(String(body.client_assertion))) return refuse(401, 'invalid_client', 'client_assertion is not a JWT with an iss claim.');
      reply.header('cache-control', 'no-store');
      return { access_token: `mock.${randomUUID().replace(/-/g, '')}.token`, token_type: 'Bearer', expires_in: 300, scope: [...new Set(scopes)].join(' ') };
    });
  },

  seed,
};

export default plugin;
