import { randomUUID } from 'node:crypto';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { MockSystemPlugin, SystemConfig } from '../types.js';
import type { DataStore } from '../../store.js';
import { selfUrlBase } from '../shared/self-url.js';
import { ID, WORKSPACE, mediaUrl, seed } from './seed.js';
import { usage } from './usage.js';
import { guide } from './guide.js';
import {
  Fields, Invalid, LANGUAGES, Problem, boolean, bound, byUuid, byUuidOrName, choice, contact, contactByUrn, deleteContact, detail, fieldByKey,
  fieldValue, inGroup, integer, interrupt, isUuid, jsonObject, language, list, live, makeKey, media, name, newContact, nextId, normalizeUrn,
  notFound, queueMessage, quickReply, recipients, ref, refs, render, same, saveContact, stamp, text, translated, unique, urn, type Rec,
} from './model.js';

/**
 * RapidPro / TextIt (a messaging Digital Public Good) — Token auth
 * ("Authorization: Token xxx", accept-all here). The whole public API: every
 * route under /api/v2, with its `.json` suffix and the DRF envelope
 * `{ next, previous, results }`.
 *
 * The rapidpro adaptor calls four of them: addContact and upsertContact (POST
 * contacts.json), startFlow (POST flow_starts.json) and sendBroadcast (POST
 * broadcasts.json). upsertContact always tries to create first; only when the
 * answer is a 400 saying the first URN is taken (`{ urns: { "0": [...] } }`)
 * does it repeat the request with `?urn=`. None of the four raises an error
 * when RapidPro answers 4xx: the error body simply becomes `state.data`.
 *
 * Writes follow one rule throughout: POST creates (201), POST with a lookup
 * parameter (?uuid=, ?key=, ?urn=) updates (200). See `model.ts` for the
 * validation and rendering, all of it read from RapidPro's source.
 *
 * What the mock settles at once and RapidPro does in the background: a flow
 * start enters the contacts into the flow, and a broadcast queues a message to
 * each recipient. Not modelled: workspace limits (409), rate limits (429),
 * roles, and anonymous workspaces.
 */

const API = '/api/v2';
const PAGE = 250;

const plugin: MockSystemPlugin = {
  name: 'rapidpro',
  credential: {
    type: 'apikey',
    fields: [
      { name: 'host', role: 'url' },
      { name: 'token', role: 'secret', secret: { charset: 'hex', length: 40 } },
      { name: 'apiVersion', role: 'static', value: 'v2' },
    ],
  },

  usage,
  guide,

  async overrides(app: FastifyInstance, store: DataStore, config: SystemConfig) {
    type Handler = (req: FastifyRequest, reply: FastifyReply, q: Rec) => unknown;
    const route = (method: 'GET' | 'POST' | 'DELETE', resource: string, handler: Handler): void => {
      app.route({
        method,
        url: `${API}/${resource}.json`,
        handler: async (req, reply) => {
          try {
            const type = String(req.headers['content-type'] ?? 'application/json');
            if (method === 'POST' && resource !== 'media' && !type.includes('json')) {
              throw detail(415, `Unsupported media type "${type}" in request.`);
            }
            return await handler(req, reply, (req.query ?? {}) as Rec);
          } catch (e) {
            if (!(e instanceof Problem)) throw e;
            reply.code(e.status);
            return e.body;
          }
        },
      });
    };

    // --------------------------------------------------------- reading

    /** Page through rows already in order: 250 at a time, `next` and `previous` as full URLs. */
    const page = (req: FastifyRequest, q: Rec, rows: Rec[], as: string, opts: Rec = {}): Rec => {
      let from = 0;
      if (q.cursor) {
        const m = Buffer.from(String(q.cursor), 'base64').toString('utf8').match(/^o=(\d+)$/);
        if (!m) throw detail(404, 'Invalid cursor');
        from = Number(m[1]);
      }
      const link = (offset: number): string => {
        const params = new URLSearchParams();
        for (const [k, v] of Object.entries(q)) if (k !== 'cursor') for (const x of [v].flat()) params.append(k, String(x));
        params.set('cursor', Buffer.from(`o=${offset}`).toString('base64'));
        return `${selfUrlBase(req, config.port)}?${params}`;
      };
      return {
        next: from + PAGE < rows.length ? link(from + PAGE) : null,
        previous: from > 0 ? link(Math.max(0, from - PAGE)) : null,
        results: rows.slice(from, from + PAGE).map((r) => render[as](store, r, opts)),
      };
    };

    const uuids = (q: Rec, param: string): string[] => {
      const values = q[param] === undefined ? [] : [q[param]].flat().map(String);
      if (values.length > 100) throw detail(400, `Param '${param}' can have a maximum of 100 values.`);
      const bad = values.find((v) => !isUuid(v));
      if (bad !== undefined) throw detail(400, `Param '${param}': ${bad} is not a valid UUID.`);
      return values;
    };
    const int = (q: Rec, param: string): number | undefined => {
      if (q[param] === undefined) return undefined;
      if (!/^\s*[-+]?\d+\s*$/.test(String(q[param]))) throw detail(400, `Value for ${param} must be an integer`);
      return Number(q[param]);
    };
    const yes = (v: unknown): boolean => ['true', '1', 'y', 'yes', 't', 'on'].includes(String(v ?? '').toLowerCase());

    /**
     * A list endpoint. `time` orders it, newest first (`reverse=true` flips one
     * ordered by modified_on); `filter` narrows it; `window` is the time that
     * before/after apply to, where the endpoint has them.
     */
    const listing = (
      resource: string,
      time: string,
      filter: (rows: Rec[], q: Rec) => Rec[] = (rows) => rows,
      opts: { window?: string; exclusive?: string[]; options?: (q: Rec) => Rec; all?: boolean } = {}
    ): void =>
      route('GET', resource, (req, _reply, q) => {
        const given = (opts.exclusive ?? []).filter((p) => q[p]);
        if (given.length > 1) throw detail(400, `You may only specify one of the ${opts.exclusive!.join(', ')} parameters`);
        // tickets takes any string, and topics has no uuid filter at all
        const [uuid] = ['tickets', 'topics', 'users'].includes(resource) ? [] : uuids(q, 'uuid');
        let rows = opts.all ? store.list(resource) : live(store, resource);
        if (uuid) rows = rows.filter((r) => same(r.uuid, uuid));
        rows = filter(rows, q);
        if (opts.window) {
          for (const [param, keep] of [['before', (t: string, b: string) => t <= b], ['after', (t: string, b: string) => t >= b]] as const) {
            if (!q[param]) continue;
            const at = bound(String(q[param]));
            rows = at ? rows.filter((r) => keep(r[opts.window!], at)) : [];
          }
        }
        // the last one stored comes first among equals
        rows = [...rows].reverse().sort((a, b) => (a[time] < b[time] ? 1 : a[time] > b[time] ? -1 : 0));
        if (time === 'modified_on' && yes(q.reverse)) rows.reverse();
        return page(req, q, rows, resource, opts.options?.(q));
      });

    const ofContact = (rows: Rec[], q: Rec): Rec[] => (q.contact ? rows.filter((r) => same(r.contact, q.contact) && live(store, 'contacts').some((c) => c.uuid === r.contact)) : rows);
    const ofId = (rows: Rec[], q: Rec): Rec[] => (int(q, 'id') ? rows.filter((r) => r.id === int(q, 'id')) : rows);

    listing('articles', 'modified_on', (rows, q) => {
      const [section] = uuids(q, 'section');
      return section ? rows.filter((r) => same(r.section, section)) : rows;
    }, { window: 'modified_on' });
    listing('broadcasts', 'created_on', ofId, { window: 'created_on' });
    listing('campaigns', 'created_on', (rows) => rows.filter((r) => !r.archived));
    listing('campaign_events', 'created_on', (rows, q) => {
      if (!q.campaign) return rows;
      const campaign = live(store, 'campaigns').find((c) => same(c.uuid, q.campaign) || c.name === q.campaign);
      return rows.filter((r) => r.campaign === campaign?.uuid);
    });
    listing('channels', 'created_on', (rows, q) => (q.address ? rows.filter((r) => r.address === q.address) : rows));
    listing('channel_events', 'created_on', (rows, q) => ofContact(ofId(rows, q), q), { window: 'created_on' });
    listing('contacts', 'modified_on', (all, q) => {
      let rows = all.filter((c) => !!c.deleted_on === yes(q.deleted));
      if (q.urn) {
        const u = normalizeUrn(q.urn);
        if (!u) throw detail(400, `Invalid URN: ${q.urn}`);
        rows = rows.filter((c) => c.urns.includes(u));
      }
      if (q.group) {
        const group = live(store, 'groups').find((g) => same(g.uuid, q.group) || g.name === q.group);
        rows = group ? rows.filter((c) => inGroup(store, c, group)) : [];
      }
      return rows;
    }, { window: 'modified_on', all: true, options: (q) => ({ expand_urns: yes(q.expand_urns) }) });
    listing('fields', 'created_on', (rows, q) => (q.key ? rows.filter((r) => r.key === q.key) : rows));
    listing('flows', 'created_on', (rows, q) =>
      rows.filter((r) => (!q.type || r.type === q.type) && (!q.archived || r.archived === yes(q.archived))), { window: 'modified_on' });
    listing('flow_starts', 'modified_on', undefined, { window: 'modified_on' });
    listing('globals', 'modified_on', (rows, q) => (q.key ? rows.filter((r) => r.key === q.key) : rows), { window: 'modified_on' });
    listing('groups', 'created_on', (rows, q) =>
      rows.filter((r) => (!q.name || same(r.name, q.name)) && (!yes(q.manual_only) || !r.query)), { exclusive: ['uuid', 'name'] });
    listing('labels', 'created_on', (rows, q) => (q.name ? rows.filter((r) => same(r.name, q.name)) : rows), { exclusive: ['uuid', 'name'] });
    listing('resthooks', 'modified_on');
    listing('resthook_events', 'created_on', (rows, q) => (q.resthook ? rows.filter((r) => r.resthook === q.resthook) : rows));
    listing('resthook_subscribers', 'created_on', (rows, q) => ofId(rows, q).filter((r) => !q.resthook || r.resthook === q.resthook));
    listing('runs', 'modified_on', (all, q) => {
      const [flow] = uuids(q, 'flow');
      const rows = ofContact(ofId(all, q), q).filter((r) => !flow || same(r.flow, flow));
      return yes(q.responded) ? rows.filter((r) => r.responded) : rows;
    }, { window: 'modified_on', exclusive: ['contact', 'flow'], options: (q) => ({ no_path: q.paths !== undefined && !yes(q.paths) }) });
    listing('tickets', 'modified_on', (rows, q) => ofContact(rows, q).filter((r) => !q.uuid || same(r.uuid, q.uuid)));
    listing('topics', 'created_on');
    listing('users', 'created_on', (all, q) => {
      const roles = q.role === undefined ? [] : [q.role].flat();
      const known = ['administrator', 'editor', 'operator'];
      const unknown = roles.filter((r) => !known.includes(r));
      if (unknown.length) throw detail(400, `role must be one of ${known.join(', ')}, not ${unknown.join(', ')}`);
      const ids = uuids(q, 'uuid');
      const emails = q.email === undefined ? [] : [q.email].flat();
      return all.filter((u) => (!roles.length || roles.includes(u.role)) && (!ids.length || ids.some((i) => same(i, u.uuid))) && (!emails.length || emails.some((e) => same(e, u.email))));
    });
    listing('messages', 'created_on', (all, q) => {
      const FOLDERS: Record<string, (m: Rec) => boolean> = {
        inbox: (m) => m.direction === 'in' && !m.flow && !m.archived,
        flows: (m) => m.direction === 'in' && !!m.flow && !m.archived,
        archived: (m) => m.archived,
        outbox: (m) => m.direction === 'out' && ['queued', 'errored'].includes(m.status),
        sent: (m) => m.direction === 'out' && ['wired', 'sent', 'delivered', 'read'].includes(m.status),
        failed: (m) => m.direction === 'out' && m.status === 'failed',
      };
      let rows = ofContact(ofId(all, q), q);
      // an unknown folder or label is an empty list, not an error
      if (q.folder) rows = rows.filter(FOLDERS[String(q.folder).toLowerCase()] ?? (() => false));
      if (q.label) {
        const label = live(store, 'labels').find((l) => same(l.uuid, q.label) || l.name === q.label);
        rows = label ? rows.filter((m) => m.labels.includes(label.uuid)) : [];
      }
      return int(q, 'broadcast') === undefined ? rows : rows.filter((m) => m.broadcast === int(q, 'broadcast'));
    }, { window: 'created_on', exclusive: ['contact', 'folder', 'label', 'broadcast'] });

    // Boundaries run in osm_id order, and archives page by limit and offset.
    route('GET', 'boundaries', (req, _reply, q) =>
      page(req, q, store.list('boundaries').sort((a, b) => (a.osm_id < b.osm_id ? -1 : 1)), 'boundaries'));
    route('GET', 'archives', (req, _reply, q) => {
      let rows = store.list('archives').sort((a, b) => (a.start_date < b.start_date ? 1 : -1));
      const type = q.type || q.archive_type;
      if (type) rows = rows.filter((r) => r.type === type);
      if (['daily', 'monthly'].includes(q.period)) rows = rows.filter((r) => r.period === q.period);
      for (const [param, keep] of [['before', (d: string, b: string) => d <= b], ['after', (d: string, b: string) => d >= b]] as const) {
        if (!q[param]) continue;
        const at = bound(String(q[param]));
        rows = at ? rows.filter((r) => keep(r.start_date, at.slice(0, 10))) : [];
      }
      const limit = Number(q.limit) > 0 ? Number(q.limit) : PAGE;
      const offset = Number(q.offset) > 0 ? Number(q.offset) : 0;
      const link = (at: number): string => {
        const params = new URLSearchParams({ ...q, limit: String(limit), offset: String(at) });
        if (!at) params.delete('offset');
        return `${selfUrlBase(req, config.port)}?${params}`;
      };
      return {
        count: rows.length,
        next: offset + limit < rows.length ? link(offset + limit) : null,
        previous: offset > 0 ? link(Math.max(0, offset - limit)) : null,
        results: rows.slice(offset, offset + limit).map((r) => render.archives(store, r)),
      };
    });

    route('GET', 'workspace', () => WORKSPACE);
    route('GET', 'org', () => WORKSPACE); // the older name

    // GET /api/v2/.json — the endpoint map.
    route('GET', '', (req) => {
      const names = ['archives', 'broadcasts', 'campaigns', 'campaign_events', 'channels', 'contacts', 'contact_actions', 'fields', 'flow_starts', 'flows', 'globals',
        'groups', 'labels', 'media', 'messages', 'message_actions', 'resthooks', 'resthook_events', 'resthook_subscribers', 'runs', 'tickets', 'ticket_actions', 'topics', 'users', 'workspace'];
      const base = selfUrlBase(req, config.port).replace(/\.json$/, '');
      return Object.fromEntries(names.map((n) => [n, `${base}${n}`]));
    });

    // Definitions export flows and campaigns in the format the web app imports.
    route('GET', 'definitions', (_req, _reply, q) => {
      const flows = new Set(uuids(q, 'flow').map((u) => byUuid(store, 'flows')(u)).filter(Boolean) as Rec[]);
      const campaigns = new Set(uuids(q, 'campaign').map((u) => byUuid(store, 'campaigns')(u)).filter(Boolean) as Rec[]);
      const depends = q.dependencies ?? 'none';
      if (!['none', 'flows', 'all'].includes(depends)) throw detail(400, 'dependencies must be one of none, flows, all');
      const events = (c: Rec): Rec[] => live(store, 'campaign_events').filter((e) => e.campaign === c.uuid);
      if (depends === 'all') {
        for (const c of live(store, 'campaigns')) if (events(c).some((e) => [...flows].some((f) => f.uuid === e.flow))) campaigns.add(c);
      }
      if (depends !== 'none') for (const c of campaigns) for (const e of events(c)) if (e.flow) flows.add(store.get('flows', e.flow));
      const pair = (collection: string, uuid: string): Rec => ({ uuid, name: store.get(collection, uuid).name });
      const fields = depends === 'all' ? [...new Set([...[...flows].flatMap((f) => f.fields), ...[...campaigns].flatMap((c) => events(c).map((e) => e.relative_to))])] : [];
      const groups = depends === 'all' ? [...new Set([...campaigns].map((c) => c.group))] : [];
      return {
        version: '13', site: 'https://textit.com',
        flows: [...flows].map((f) => ({
          uuid: f.uuid, name: f.name, spec_version: '14.4.0', language: LANGUAGES[0], type: f.type === 'message' ? 'messaging' : f.type,
          revision: 1, expire_after_minutes: f.expires, localization: {},
          nodes: [{ uuid: ID.nodeAsk, actions: f.text ? [{ uuid: ID.nodeThanks, type: 'send_msg', text: f.text }] : [], exits: [{ uuid: '207d919d-ac4d-451a-9892-3ceca16430ff' }] }],
        })),
        campaigns: [...campaigns].map((c) => ({
          uuid: c.uuid, name: c.name, group: pair('groups', c.group),
          events: events(c).map((e) => {
            const f = fieldByKey(store, e.relative_to)!;
            return {
              uuid: e.uuid, offset: e.offset, unit: e.unit[0].toUpperCase(), event_type: e.flow ? 'F' : 'M', delivery_hour: e.delivery_hour,
              relative_to: { label: f.name, key: f.key }, start_mode: 'I', ...(e.flow ? { flow: pair('flows', e.flow) } : { message: e.message, base_language: LANGUAGES[0] }),
            };
          }),
        })),
        triggers: [],
        fields: fields.sort().map((k) => fieldByKey(store, k)).filter((f) => f?.type).map((f) => ({ key: f!.key, name: f!.name, type: f!.type })),
        groups: groups.map((u) => store.get('groups', u)).map((g) => ({ uuid: g.uuid, name: g.name, query: g.query })),
      };
    });

    // --------------------------------------------------------- writing

    /** The object a lookup parameter names. `undefined` when none is given; 404 when nothing matches. */
    const lookup = (collection: string, q: Rec, key = 'uuid'): Rec | undefined => {
      if (q[key] === undefined) return undefined;
      const value = key === 'uuid' ? uuids(q, key)[0] : key === 'id' ? String(int(q, 'id')) : String(q[key]);
      const hit = live(store, collection).find((r) => same(r[key], value));
      if (!hit) throw notFound();
      return hit;
    };
    /** POST: create, or update the object the lookup parameter names. The handler returns the record to store. */
    const writing = (resource: string, key: 'uuid' | 'key', write: (f: Fields, existing: Rec | undefined) => Rec): void =>
      route('POST', resource, (req, reply, q) => {
        const existing = lookup(resource, q, key);
        if (existing?.system) throw detail(403, 'Cannot modify system object.');
        const saved = write(body(req), existing);
        if (existing) store.replace(resource, existing[key], { ...existing, ...saved });
        else store.create(resource, saved[key], saved);
        reply.code(existing ? 200 : 201);
        return render[resource](store, store.get(resource, existing?.[key] ?? saved[key]));
      });
    const deleting = (resource: string, key: 'uuid' | 'id', before?: (r: Rec) => void): void =>
      route('DELETE', resource, (_req, reply, q) => {
        if (q[key] === undefined) throw detail(400, `URL must contain one of the following parameters: ${key}`);
        const r = lookup(resource, q, key)!;
        if (r.system) throw detail(403, 'Cannot delete system object.');
        before?.(r);
        store.replace(resource, String(r[key]), { ...r, deleted_on: stamp() });
        reply.code(204);
        return reply.send();
      });
    const body = (req: FastifyRequest): Fields => {
      if (!req.body || typeof req.body !== 'object' || Array.isArray(req.body)) {
        if (typeof req.body === 'string') throw detail(400, 'JSON parse error');
        throw new Problem(400, { non_field_errors: ['Request body should be a single JSON object'] });
      }
      return new Fields(req.body as Rec);
    };

    const group = (manual: boolean) => (v: any): Rec => {
      const g = ref(byUuidOrName(store, 'groups'))(v);
      if (manual && g.query) throw new Invalid(`Contact group must not be query based: ${v}`);
      return g;
    };

    // --- Groups, labels and topics: a name and nothing else ---
    for (const resource of ['groups', 'labels', 'topics']) {
      writing(resource, 'uuid', (f, existing) => {
        const named = f.read('name', (v) => {
          const s = name(live(store, resource), existing)(v);
          if (resource === 'groups' && ['active', 'blocked', 'stopped', 'archived'].includes(s.toLowerCase())) throw new Invalid('Is a reserved name.');
          return s;
        }, { required: true });
        f.check();
        if (existing) return { name: named };
        return { uuid: randomUUID(), name: named, created_on: stamp(), ...(resource === 'groups' ? { query: null, status: 'ready' } : {}), ...(resource === 'labels' ? {} : { system: false }) };
      });
    }
    deleting('groups', 'uuid', (g) => {
      if (live(store, 'campaigns').some((c) => c.group === g.uuid)) throw detail(400, 'Group is being used by campaigns which must be deleted first.');
    });
    deleting('labels', 'uuid');

    // --- Contact fields: name and type both, on update too ---
    writing('fields', 'key', (f, existing) => {
      const named = (v: any): string => {
        const s = text(36)(v);
        unique(s, live(store, 'fields'), existing);
        if (!/^[A-Za-z0-9\- ]+$/.test(s)) throw new Invalid('Can only contain letters, numbers and hypens.');
        const key = makeKey(s);
        if (!/^[a-z][a-z0-9_]*$/.test(key) || ['has', 'is', 'fields', 'urns', 'created_on', 'last_seen_on'].includes(key)) {
          throw new Invalid(`Generated key "${key}" is invalid or a reserved name.`);
        }
        return s;
      };
      const typed = (v: string): string => {
        if (existing && v !== 'datetime' && live(store, 'campaign_events').some((e) => e.relative_to === existing.key)) {
          throw new Invalid("Can't change type of date field being used by campaign events.");
        }
        return v === 'numeric' ? 'number' : v;
      };
      // `label` / `value_type` are the older spellings of `name` / `type`.
      const label = f.read('name', named) ?? f.read('label', named);
      const type = f.read('type', (v) => typed(choice('text', 'number', 'datetime', 'state', 'district', 'ward')(v)))
        ?? f.read('value_type', (v) => typed(choice('text', 'numeric', 'datetime', 'state', 'district', 'ward')(v)));
      f.check(() => (!label ? "Field 'name' is required." : !type ? "Field 'type' is required." : undefined));
      if (existing) return { name: label, type };
      return { key: makeKey(label!), name: label, type, featured: false, priority: 0, operator_access: 'view', created_on: stamp() };
    });

    // --- Globals: the key comes from the name; an update changes the value only ---
    writing('globals', 'key', (f, existing) => {
      const value = f.read('value', text(10_000), { required: true });
      const named = f.read('name', (v) => {
        const s = text(36)(v);
        unique(s, live(store, 'globals'), existing);
        if (!/^[A-Za-z0-9_\- ]+$/.test(s)) throw new Invalid('Name contains illegal characters.');
        if (!/^[a-z][a-z0-9_]*$/.test(makeKey(s))) throw new Invalid('Name creates Key that is invalid');
        return s;
      });
      f.check(() => (!existing && !named ? 'Name is required when creating new global.' : undefined));
      return existing ? { value, modified_on: stamp() } : { key: makeKey(named!), name: named, value, modified_on: stamp() };
    });

    // --- Campaigns and their events ---
    writing('campaigns', 'uuid', (f, existing) => {
      const named = f.read('name', name(live(store, 'campaigns'), existing), { required: true });
      const g = f.read('group', group(false), { required: true });
      f.check();
      return { ...(existing ? {} : { uuid: randomUUID(), archived: false, created_on: stamp() }), name: named, group: g!.uuid };
    });
    writing('campaign_events', 'uuid', (f, existing) => {
      const campaign = f.read('campaign', (v) => {
        const c = ref(byUuid(store, 'campaigns'))(v);
        if (existing && existing.campaign !== c.uuid) throw new Invalid('Cannot change campaign for existing events');
        return c;
      }, { required: true });
      const offset = f.read('offset', integer(), { required: true });
      const unit = f.read('unit', choice('minutes', 'hours', 'days', 'weeks'), { required: true });
      const hour = f.read('delivery_hour', integer(-1, 23), { required: true });
      const relative = f.read('relative_to', ref((v) => fieldByKey(store, v)), { required: true });
      const message = f.read('message', (v) => {
        const t = translated(text(4096))(v);
        if (!t[LANGUAGES[0]]) throw new Invalid('Message text in default flow language is required.');
        return t;
      });
      const flow = f.read('flow', ref(byUuid(store, 'flows')));
      f.check(() => (!!message === !!flow ? 'Flow or a message text required.' : undefined));
      return {
        ...(existing ? {} : { uuid: randomUUID(), created_on: stamp() }), campaign: campaign!.uuid, relative_to: relative!.key, offset, unit,
        delivery_hour: hour, flow: flow?.uuid ?? null, message: message ?? null,
      };
    });
    deleting('campaign_events', 'uuid');

    // --- Helpdesk: a section, or an article filed under one ---
    writing('articles', 'uuid', (f, existing) => {
      const title = f.read('title', text(255));
      const section = f.read('section', (v) => {
        if (!isUuid(v)) throw new Invalid('Must be a valid UUID.');
        const s = byUuid(store, 'articles')(v);
        if (!s || s.section) throw new Invalid('No such section.');
        return s;
      });
      const description = f.read('description', text(500, { blank: true }));
      const content = f.read('body', text(100_000, { blank: true }));
      const lang = f.read('language', language);
      const status = f.read('status', choice('draft', 'published'));
      f.check();
      const isSection = existing ? !existing.section : !section;
      if (existing && section && isSection) f.fail('section', "A section can't be moved into another section.");
      if (!existing && title === undefined) f.fail('title', 'This field is required.');
      if (isSection && content) f.fail('body', 'A section has a description rather than a body.');
      if (!isSection && description) f.fail('description', 'An article has a body rather than a description.');
      f.check();
      const now = stamp();
      const next: Rec = existing ? { ...existing } : { uuid: randomUUID(), section: null, description: '', body: '', language: LANGUAGES[0], status: 'draft', published_on: null, created_on: now };
      for (const [k, v] of Object.entries({ title, section: section?.uuid, description, body: content, language: lang })) if (v !== undefined) next[k] = v;
      if (status && status !== next.status) Object.assign(next, { status, published_on: status === 'published' ? now : null });
      const base = next.title.toLowerCase().replace(/[^a-z0-9\s-]/g, '').trim().replace(/[\s-]+/g, '-') || 'article';
      next.slug = base;
      for (let n = 2; live(store, 'articles').some((a) => a.uuid !== next.uuid && a.slug === next.slug); n++) next.slug = `${base}-${n}`;
      return { ...next, modified_on: now };
    });
    deleting('articles', 'uuid', (a) => {
      if (live(store, 'articles').some((x) => x.section === a.uuid)) throw detail(400, "A section with articles in it can't be deleted.");
    });

    // --- Contacts (addContact, upsertContact) ---
    route('POST', 'contacts', (req, reply, q) => {
      if (q.uuid !== undefined && q.urn !== undefined) throw detail(400, 'URL can only contain one of the following parameters: urn, uuid');
      const wanted = q.urn === undefined ? undefined : normalizeUrn(q.urn);
      if (q.urn !== undefined && !wanted) throw detail(400, `Invalid URN: ${q.urn}`);
      // a URN nobody has is not a 404: it creates the contact
      const existing = q.uuid !== undefined ? lookup('contacts', q) : wanted ? contactByUrn(store, wanted) : undefined;
      const f = body(req);
      const values: Rec = {};
      const set = (key: string, v: unknown): void => { if (v !== undefined) values[key] = v; };
      set('name', f.read('name', text(64), { nullable: true }));
      set('language', f.read('language', (v) => {
        if (text(3)(v).length < 3) throw new Invalid('Ensure this field has at least 3 characters.');
        if (!/^[a-z]{3}$/i.test(v)) throw new Invalid('Not a valid ISO639-3 language code.');
        return v;
      }, { nullable: true }));
      const note = f.read('note', text(10_000, { blank: true }));
      set('urns', f.read('urns', (v) => {
        const urns = list(urn)(v);
        if (q.urn !== undefined) throw new Invalid('Field not allowed when using URN in URL');
        return [...new Set(urns)];
      }));
      set('groups', f.read('groups', (v) => {
        const gs = refs(group(true))(v);
        if (existing && existing.status !== 'active' && gs.length) throw new Invalid("Non-active contacts can't be added to groups");
        return gs.map((g) => g.uuid);
      }));
      set('fields', f.read('fields', (v) => {
        if (!v || typeof v !== 'object' || Array.isArray(v)) throw new Invalid('Expected a dictionary of items but got type "str".');
        if (Object.keys(v).length > 100) throw new Invalid('Ensure this field has no more than 100 elements.');
        const bad = Object.fromEntries(Object.entries(v).filter(([, x]) => x !== null && ['object', 'boolean'].includes(typeof x)).map(([k]) => [k, ['Not a valid string.']]));
        if (Object.keys(bad).length) throw new Invalid(bad);
        const fields: Rec = { ...existing?.fields };
        for (const [k, x] of Object.entries(v)) {
          const field = live(store, 'fields').find((y) => y.key === k);
          if (!field) throw new Invalid(`Invalid contact field key: ${k}`);
          fields[k] = fieldValue(store, field.type, x);
        }
        return fields;
      }));
      f.check(() => {
        // the URN looked up by becomes a new contact's own, so it has to be a real one
        if (existing || !wanted) return undefined;
        try {
          urn(wanted);
          return undefined;
        } catch (e) {
          return (e as Invalid).message;
        }
      });
      const taken = ((values.urns ?? []) as string[]).findIndex((u) => { const c = contactByUrn(store, u); return c && c.uuid !== existing?.uuid; });
      if (taken >= 0) throw new Problem(400, { urns: { [taken]: ['URN is in use by another contact.'] } });

      let saved: Rec;
      if (existing) {
        // a note is only applied to a contact that is already there
        const notes = note === undefined ? existing.notes : [...existing.notes, { text: note, created_on: stamp(), created_by: 'fatmata.conteh@dho.example.org' }].slice(-5);
        saved = Object.keys(values).length || note !== undefined ? saveContact(store, existing, { ...values, notes }) : existing;
      } else {
        saved = newContact(store, { ...values, urns: wanted ? [wanted] : values.urns ?? [] });
      }
      reply.code(existing ? 200 : 201);
      return render.contacts(store, saved);
    });
    route('DELETE', 'contacts', (_req, reply, q) => {
      if (q.uuid === undefined && q.urn === undefined) throw detail(400, 'URL must contain one of the following parameters: urn, uuid');
      const c = q.uuid !== undefined ? lookup('contacts', q) : contactByUrn(store, q.urn);
      if (!c) throw notFound();
      deleteContact(store, c);
      reply.code(204);
      return reply.send();
    });

    route('POST', 'contact_actions', (req, reply) => {
      const f = body(req);
      const contacts = f.read('contacts', (v) => {
        const cs = refs(contact(store))(v);
        if (!cs.length) throw new Invalid("Contacts can't be empty.");
        return cs;
      }, { required: true });
      const action = f.read('action', choice('add', 'remove', 'block', 'unblock', 'interrupt', 'delete'), { required: true });
      const g = f.read('group', group(true));
      f.check(() => {
        const needs = action === 'add' || action === 'remove';
        if (needs && !g) return `For action "${action}" you should also specify a group`;
        if (!needs && g) return `For action "${action}" you should not specify a group`;
        const inactive = action === 'add' ? contacts!.filter((c) => c.status !== 'active') : [];
        return inactive.length ? `Non-active contacts cannot be added to groups: ${inactive.map((c) => c.uuid).join(', ')}` : undefined;
      });
      for (const { uuid } of contacts!) {
        const c = store.get('contacts', uuid);
        if (action === 'add') saveContact(store, c, { groups: [...new Set([...c.groups, g!.uuid])] });
        else if (action === 'remove') saveContact(store, c, { groups: c.groups.filter((x: string) => x !== g!.uuid) });
        // a blocked contact leaves its groups, and unblocking doesn't put it back
        else if (action === 'block') saveContact(store, c, { status: 'blocked', groups: [] });
        else if (action === 'unblock') saveContact(store, c, { status: 'active' });
        else if (action === 'interrupt') interrupt(store, c);
        else if (!c.deleted_on) deleteContact(store, c);
      }
      reply.code(204);
      return reply.send();
    });

    // --- Sending: flow starts, broadcasts, single messages ---
    const audience = (f: Fields): { contacts: Rec[]; groups: Rec[]; urns: string[] } => ({
      urns: f.read('urns', list(urn)) ?? [], contacts: f.read('contacts', refs(contact(store))) ?? [], groups: f.read('groups', refs(group(false))) ?? [],
    });
    const nobody = (to: ReturnType<typeof audience>): boolean => !(to.contacts.length + to.groups.length + to.urns.length);

    route('POST', 'flow_starts', (req, reply) => {
      const f = body(req);
      const flow = f.read('flow', ref(byUuid(store, 'flows')), { required: true });
      const to = audience(f);
      const restart = f.read('restart_participants', boolean) ?? true;
      const excludeActive = f.read('exclude_active', boolean) ?? false;
      const extra = f.read('extra', jsonObject);
      const params = f.read('params', (v) => {
        if (JSON.stringify(jsonObject(v)).length > 10_000) throw new Invalid('Cannot exceed 10,000 characters encoded.');
        return v;
      });
      f.check(() => (nobody(to) ? 'Must specify at least one group, contact or URN' : undefined));
      const uuid = randomUUID();
      const now = stamp();
      const start = store.create('flow_starts', uuid, {
        uuid, id: nextId(store, 'flow_starts', 6001), flow: flow!.uuid, status: 'pending', progress: { total: -1, started: 0 }, groups: to.groups.map((g) => g.uuid),
        contacts: to.contacts.map((c) => c.uuid), params: params ?? extra ?? null, restart_participants: restart, exclude_active: excludeActive, created_on: now, modified_on: now,
      });
      const answer = render.flow_starts(store, start);

      const enter = recipients(store, to).filter((c) =>
        (restart || !store.list('runs', (r) => r.contact === c.uuid && r.flow === flow!.uuid).length) && !(excludeActive && c.flow));
      for (const c of enter) {
        interrupt(store, c); // a contact is in one flow at a time
        const run = randomUUID();
        const at = stamp();
        store.create('runs', run, {
          uuid: run, id: nextId(store, 'runs', 9001), flow: flow!.uuid, contact: c.uuid, start: uuid, responded: false, path: [{ node: ID.nodeAsk, time: at }],
          values: {}, created_on: at, modified_on: at, exited_on: null, exit_type: null,
        });
        saveContact(store, store.get('contacts', c.uuid), { flow: flow!.uuid });
        if (flow!.text) queueMessage(store, c, { text: flow!.text, flow: flow!.uuid });
      }
      store.replace('flow_starts', uuid, { ...start, status: 'completed', progress: { total: enter.length || -1, started: enter.length }, modified_on: stamp() });
      reply.code(201);
      return answer;
    });

    route('POST', 'broadcasts', (req, reply) => {
      const f = body(req);
      const to = audience(f);
      const words = f.read('text', translated(text(4096)));
      const files = f.read('attachments', translated(refs(media(store), 10)));
      const replies = f.read('quick_replies', translated(list(quickReply, 10)));
      const base = f.read('base_language', language);
      f.check(() => {
        if (!words && !files) return 'Must provide either text or attachments.';
        if (nobody(to)) return 'Must provide either urns, contacts or groups.';
        if (base && !words?.[base]) return 'No text translation provided in base language.';
        if (base && files && !files[base]) return 'No attachment translations provided in base language.';
        if (base && replies && !replies[base]) return 'No quick_replies translations provided in base language.';
        return undefined;
      });
      const langs = [...new Set([words, files, replies].flatMap((x) => Object.keys(x ?? {})))];
      const each = <T>(pick: (lang: string) => T): Record<string, T> => Object.fromEntries(langs.map((l) => [l, pick(l)]));
      const attachments = each((l) => (files?.[l] ?? []).map((m) => `${m.content_type}:${m.url}`));
      const uuid = randomUUID();
      const id = nextId(store, 'broadcasts', 30001);
      const broadcast = store.create('broadcasts', uuid, {
        uuid, id, status: 'pending', progress: { total: -1, started: 0 }, urns: to.urns, contacts: to.contacts.map((c) => c.uuid), groups: to.groups.map((g) => g.uuid),
        text: each((l) => words?.[l] ?? null), attachments, quick_replies: each((l) => replies?.[l] ?? []), base_language: base ?? langs[0], created_on: stamp(),
      });
      const answer = render.broadcasts(store, broadcast);

      const all = recipients(store, to);
      for (const c of all) {
        // each contact gets their own language where there is one
        const l = c.language && words?.[c.language] ? c.language : broadcast.base_language;
        queueMessage(store, c, { text: words?.[l] ?? '', attachments: attachments[l] ?? [], quick_replies: replies?.[l] ?? [], broadcast: id });
      }
      store.replace('broadcasts', uuid, { ...broadcast, status: 'completed', progress: { total: all.length || -1, started: all.length } });
      reply.code(201);
      return answer;
    });

    route('POST', 'messages', (req, reply) => {
      const f = body(req);
      const c = f.read('contact', contact(store), { required: true });
      const words = f.read('text', text(4096));
      const files = f.read('attachments', refs(media(store), 10));
      const replies = f.read('quick_replies', list(quickReply, 10));
      f.check(() => (!words && !files?.length ? 'Must provide either text or attachments.' : undefined));
      const m = queueMessage(store, c!, { text: words ?? '', attachments: (files ?? []).map((x) => `${x.content_type}:${x.url}`), quick_replies: replies ?? [] });
      reply.code(201);
      return render.messages(store, m);
    });

    // --- Bulk actions: 204, or 200 with the ones that were left alone ---
    const outcome = (reply: FastifyReply, failures: unknown[]): unknown => {
      if (failures.length) return { failures };
      reply.code(204);
      return reply.send();
    };
    route('POST', 'message_actions', (req, reply) => {
      const f = body(req);
      const found = f.read('messages', refs((v: any) => {
        if (typeof v !== 'string' && typeof v !== 'number') throw new Invalid('Must be a string or integer');
        const m = live(store, 'messages').find((x) => same(x.uuid, v) || String(x.id) === String(v));
        return { v, m }; // one that is gone is reported back, not refused
      }), { required: true });
      const outgoing = found?.find(({ m }) => m && m.direction !== 'in');
      if (outgoing) f.fail('messages', `Not an incoming message: ${outgoing.v}`);
      const action = f.read('action', choice('label', 'unlabel', 'archive', 'restore', 'delete'), { required: true });
      const label = f.read('label', ref(byUuidOrName(store, 'labels')));
      f.check(() => {
        const needs = action === 'label' || action === 'unlabel';
        if (needs && !label) return `For action "${action}" you should also specify a label`;
        return !needs && label ? `For action "${action}" you should not specify a label` : undefined;
      });
      for (const { m } of found!) {
        if (!m) continue;
        const labels: string[] = m.labels.filter((l: string) => l !== label?.uuid);
        const change = { label: { labels: [...labels, label?.uuid] }, unlabel: { labels }, archive: { archived: true }, restore: { archived: false }, delete: { deleted_on: stamp(), labels: [] } }[action!];
        store.replace('messages', m.uuid, { ...m, ...change, modified_on: stamp() });
      }
      return outcome(reply, found!.filter(({ m }) => !m).map(({ v }) => v));
    });
    route('POST', 'ticket_actions', (req, reply) => {
      const f = body(req);
      const tickets = f.read('tickets', refs(ref(byUuid(store, 'tickets'))), { required: true });
      const action = f.read('action', choice('assign', 'add_note', 'change_topic', 'close', 'reopen'), { required: true });
      const assignee = f.read('assignee', ref((v) => store.list('users', (u) => same(u.email, v)).at(0)), { nullable: true });
      const topic = f.read('topic', ref(byUuid(store, 'topics')));
      const note = f.read('note', text(10_000));
      f.check(() => {
        if (action === 'assign' && assignee === undefined) return 'For action "assign" you must specify the assignee';
        if (action === 'add_note' && !note) return 'For action "add_note" you must specify the note';
        return action === 'change_topic' && !topic ? 'For action "change_topic" you must specify the topic' : undefined;
      });
      const unchanged: string[] = [];
      for (const { uuid } of tickets!) {
        const t = store.get('tickets', uuid);
        const now = stamp();
        const busy = action === 'reopen' && store.list('tickets', (x) => x.contact === t.contact && x.status === 'open').length > 0;
        const change: Rec | undefined = {
          assign: t.assignee !== (assignee?.email ?? null) ? { assignee: assignee?.email ?? null } : undefined,
          add_note: { notes: [...t.notes, { text: note, created_on: now }] },
          change_topic: t.topic !== topic?.uuid ? { topic: topic?.uuid } : undefined,
          close: t.status !== 'closed' ? { status: 'closed', closed_on: now } : undefined,
          // a contact has one open ticket at a time
          reopen: t.status === 'closed' && !busy ? { status: 'open', closed_on: null } : undefined,
        }[action!];
        if (change) store.replace('tickets', uuid, { ...t, ...change, modified_on: now });
        else unchanged.push(uuid);
      }
      return outcome(reply, unchanged);
    });

    // --- Media: one multipart file, to attach to messages by uuid ---
    app.addContentTypeParser('multipart/form-data', { parseAs: 'buffer' }, (_req: unknown, raw: Buffer, done: (err: Error | null, body?: any) => void) => done(null, raw));
    route('POST', 'media', (req, reply) => {
      const boundary = String(req.headers['content-type'] ?? '').match(/^multipart\/form-data;.*boundary="?([^";]+)"?/i)?.[1];
      if (!boundary || !Buffer.isBuffer(req.body)) throw detail(415, `Unsupported media type "${req.headers['content-type'] ?? ''}" in request.`);
      const part = req.body.toString('latin1').split(`--${boundary}`).find((p) => /\bname="?file"?/i.test(p.split('\r\n\r\n')[0] ?? ''));
      const split = part?.indexOf('\r\n\r\n') ?? -1;
      const head = part?.slice(0, split) ?? '';
      const encoded = head.match(/filename="([^"]*)"/i)?.[1];
      if (!part || encoded === undefined) throw new Problem(400, { file: ['No file was submitted.'] });
      const filename = Buffer.from(encoded, 'latin1').toString('utf8');
      const type = head.match(/content-type:\s*([^\r\n;]+)/i)?.[1].trim() ?? 'application/octet-stream';
      const size = part.length - split - 4 - 2;
      if (size <= 0) throw new Problem(400, { file: ['The submitted file is empty.'] });
      if (!/^(image\/(apng|avif|gif|jpeg|png|webp)|audio\/.*|video\/.*|application\/pdf)$/.test(type)) throw new Problem(400, { file: ['Unsupported file type.'] });
      const uuid = randomUUID();
      reply.code(201);
      return render.media(store, store.create('media', uuid, { uuid, content_type: type, url: mediaUrl(uuid, filename), filename, size }));
    });

    // --- Resthook subscribers: where RapidPro posts a run when a flow calls the hook ---
    route('POST', 'resthook_subscribers', (req, reply) => {
      const f = body(req);
      const hook = f.read('resthook', (v) => {
        const h = store.get('resthooks', text()(v));
        if (!h) throw new Invalid(`No resthook with slug: ${v}`);
        return h;
      }, { required: true });
      const url = f.read('target_url', (v) => {
        const s = text()(v);
        if (!/^(https?|ftps?):\/\/[^\s/.]+(\.[^\s/]+|:\d+|(?=\/|$))/.test(s)) throw new Invalid('Enter a valid URL.');
        return s;
      }, { required: true });
      f.check(() => (live(store, 'resthook_subscribers').some((s) => s.resthook === hook!.resthook && s.target_url === url) ? 'URL is already subscribed to this event.' : undefined));
      const id = nextId(store, 'resthook_subscribers', 10404017);
      reply.code(201);
      return render.resthook_subscribers(store, store.create('resthook_subscribers', String(id), { id, resthook: hook!.resthook, target_url: url, created_on: stamp() }));
    });
    deleting('resthook_subscribers', 'id');
  },

  seed,
};

export default plugin;
