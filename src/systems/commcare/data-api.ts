import { randomUUID } from 'node:crypto';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { DataStore } from '../../store.js';
import { answer, bad, first, inRange, isTrue, missing, page, Refused, sorted, type Query, type Row } from './tastypie.js';

/**
 * CommCare's Data API, resource by resource, as `corehq/apps/api/resources`
 * serves it (dimagi/commcare-hq 242d100). Each resource answers at its current
 * URL, `/a/{domain}/api/{resource}/v1/`, which the adaptor's `http.*` functions
 * use, and at the legacy `/a/{domain}/api/v0.5/{resource}/`, which `get()` and
 * `post()` use. A method a resource does not allow is a 405.
 */

export interface Ctx {
  store: DataStore;
  domain: string;
  q: Query;
  body: any;
  id: string;
  /** Path of a record of `resource` in the URL family this request used. */
  uri(resource: string, id: string): string;
  origin: string;
  reply: FastifyReply;
}
type Handler = (c: Ctx) => unknown;
interface Resource {
  list?: Handler;
  create?: Handler;
  patchList?: Handler;
  get?: Handler;
  update?: Handler;
  patch?: Handler;
  remove?: Handler;
  /** POST /{id}/{action}/ */
  actions?: Record<string, Handler>;
  /** False when the resource only exists at its v1 URL. */
  legacy?: boolean;
}

const hex = () => randomUUID().replace(/-/g, '');
const now = () => new Date().toISOString();
const find = (c: Ctx, collection: string): Row => {
  if (collection.startsWith('lookup_')) c.id = uuid(c.id);
  const r = c.store.get(collection, c.id);
  if (!r) throw missing();
  return r;
};
const code = (c: Ctx, status: number, body: unknown) => (c.reply.code(status), body);
const empty = (c: Ctx, status: number) => {
  c.reply.code(status);
  if (status !== 204) c.reply.type('text/html; charset=utf-8');
  return status === 204 ? undefined : '';
};
const object = (c: Ctx): Row => {
  if (!c.body || typeof c.body !== 'object' || Array.isArray(c.body)) throw bad('Request body must be a JSON object');
  return c.body;
};
/** How CommCare matches an analyzed text field: against each word, ignoring case. */
const word = (value: unknown, term: unknown) =>
  String(value ?? '').toLowerCase().split(/\s+/).includes(String(first(term)).toLowerCase());

// ---------------------------------------------------------------------- cases

export function caseV1(r: Row, c: Ctx, nested = false): Row {
  const out: Row = {
    id: r.case_id,
    case_id: r.case_id,
    domain: c.domain,
    closed: r.closed,
    date_closed: r.date_closed ?? null,
    date_modified: r.date_modified,
    server_date_modified: r.server_date_modified,
    server_date_opened: r.server_date_opened ?? r.date_opened,
    indexed_on: r.server_date_modified,
    opened_by: r.opened_by ?? r.user_id,
    closed_by: r.closed_by ?? null,
    user_id: r.user_id,
    indices: r.indices ?? {},
    properties: r.properties,
    xform_ids: r.xform_ids ?? [],
    resource_uri: '',
  };
  if (nested) return out;
  const forms = () => out.xform_ids.map((id: string) => c.store.get('forms', id)).filter(Boolean);
  const group = (key: string) => {
    const by: Row = {};
    for (const f of forms()) (by[f.form[key] ?? ''] ??= []).push(f);
    return by;
  };
  if (isTrue(c.q.xforms_by_name__full)) out.xforms_by_name = group('@name');
  if (isTrue(c.q.xforms_by_xmlns__full)) out.xforms_by_xmlns = group('@xmlns');
  if (isTrue(c.q.child_cases__full)) {
    const kids = c.store.list('cases').filter((k) => Object.values(k.indices ?? {}).some((i: any) => i.case_id === r.case_id));
    out.child_cases = Object.fromEntries(kids.map((k) => [k.case_id, caseV1(k, c, true)]));
  }
  if (isTrue(c.q.parent_cases__full)) {
    out.parent_cases = Object.fromEntries(
      Object.entries(out.indices).flatMap(([name, i]: [string, any]) => {
        const p = c.store.get('cases', i.case_id);
        return p ? [[name, caseV1(p, c, true)]] : [];
      })
    );
  }
  return out;
}

const RESERVED = new Set(['limit', 'offset', 'order_by', 'q', 'api_key', 'username', 'format', 'include_archived']);

/** `<param>_start` / `<param>_end`, then exact terms on whatever is left. */
function search(rows: Row[], q: Query, ranges: Record<string, string>, term: (r: Row, key: string, value: any) => boolean): Row[] {
  let out = rows;
  for (const [key, raw] of Object.entries(q)) {
    if (RESERVED.has(key) || key.endsWith('__full')) continue;
    const value = first(raw);
    const range = key.match(/^(.*)_(start|end)$/);
    if (range && range[1] in ranges) {
      if (Number.isNaN(Date.parse(value))) throw bad(`Bad query parameter: Unknown date format: ${value}`);
      out = out.filter((r) => inRange(r[ranges[range[1]]], range[2] === 'start' ? 'gte' : 'lte', value));
    } else out = out.filter((r) => term(r, key, value));
  }
  return out;
}

const cases: Resource = {
  list: (c) => {
    const rows = search(
      c.store.list('cases'),
      c.q,
      { date_modified: 'date_modified', server_date_modified: 'server_date_modified', server_modified_on: 'server_date_modified', indexed_on: 'server_date_modified' },
      (r, key, v) => {
        switch (key) {
          case 'type': case 'case_type': return word(r.case_type, v);
          case 'case_name': case 'name': return word(r.properties.case_name, v);
          case 'external_id': return word(r.properties.external_id, v);
          case 'type.exact': return r.case_type === v;
          case 'name.exact': return r.properties.case_name === v;
          case 'external_id.exact': return r.properties.external_id === v;
          case 'closed': return String(r.closed) === v.toLowerCase();
          case 'owner_id': case 'user_id': case 'opened_by': case 'closed_by': return r[key] === v.toLowerCase();
          default: return false; // not a field CommCare indexes: nothing matches
        }
      }
    );
    const order = { server_date_modified: 'server_date_modified', date_modified: 'date_modified', indexed_on: 'server_date_modified' };
    return page(sorted(rows, c.q.order_by, order, 'server_date_modified'), c.q, (r) => caseV1(r, c), { max: 5000 });
  },
  get: (c) => caseV1(find(c, 'cases'), c),
};

const formView = (f: Row, c: Ctx): Row => {
  const out = { ...f };
  if (isTrue(c.q.cases__full)) out.cases = c.store.list('cases').filter((k) => k.xform_ids?.includes(f.id)).map((k) => caseV1(k, c, true));
  return out;
};
const forms: Resource = {
  list: (c) => {
    const rows = search(
      c.store.list('forms', (f) => !f.archived || c.q.include_archived !== undefined),
      c.q,
      { received_on: 'received_on', server_modified_on: 'server_modified_on', server_date_modified: 'server_modified_on', indexed_on: 'indexed_on' },
      (f, key, v) => {
        switch (key) {
          case 'xmlns': case 'xmlns.exact': return f.form['@xmlns'] === v;
          case 'app_id': case 'build_id': return f[key] === v.toLowerCase();
          case 'case_id': return c.store.get('cases', v)?.xform_ids?.includes(f.id) ?? false;
          case 'appVersion': return word(f.metadata?.appVersion, v);
          default: return false;
        }
      }
    );
    const order = { received_on: 'received_on', server_modified_on: 'server_modified_on', indexed_on: 'indexed_on' };
    return page(sorted(rows, c.q.order_by, order, '-received_on'), c.q, (f) => formView(f, c));
  },
  get: (c) => formView(find(c, 'forms'), c),
};

// ---------------------------------------------------------------------- users

const groupsOf = (c: Ctx, id: string) => c.store.list('group').filter((g) => g.users.includes(id)).map((g) => g.id);

function mobileWorker(u: Row, c: Ctx): Row {
  const loc = u.primary_location;
  const out: Row = {
    id: u.id,
    username: u.username,
    first_name: u.first_name ?? '',
    last_name: u.last_name ?? '',
    email: u.email ?? '',
    default_phone_number: u.phone_numbers[0] ?? null,
    phone_numbers: u.phone_numbers,
    eulas: '[]',
    groups: groupsOf(c, u.id),
    user_data: {
      ...u.user_data,
      ...(loc ? { commcare_location_id: loc, commcare_location_ids: u.locations.join(' '), commcare_primary_case_sharing_id: loc } : {}),
      commcare_project: c.domain,
    },
    primary_location: loc ?? null,
    locations: u.locations,
    language: u.language ?? null,
    role: u.role ?? '',
    resource_uri: c.uri('user', u.id),
  };
  if (isTrue(c.q.extras)) {
    const n = c.store.list('forms').filter((f) => f.metadata?.userID === u.id).length;
    out.extras = { submitted_last_30: n, completed_last_30: n, submitted_last_month: 0, completed_last_month: 0 };
  }
  return out;
}

/** Location pairs travel together; returns what to store, or the reason it was refused. */
function locationPair(c: Ctx, primary: any, all: any): { primary: string | null; all: string[] } | string | undefined {
  if (primary == null && all == null) return undefined;
  if (!primary && !all?.length) return { primary: null, all: [] };
  if (!primary || !all?.length) return 'Both primary_location and locations must be provided together.';
  if (!all.includes(primary)) return 'Primary location must be included in the list of locations.';
  const gone = all.filter((id: string) => !c.store.get('location', id));
  return gone.length ? `Could not find location ids: ${gone.join(', ')}.` : { primary, all };
}

const plus = (phone: string) => phone.replace(/^\+/, '');

/** `CommcareUserUpdates`: applies what it can and reports the rest. */
function applyUser(c: Ctx, u: Row, data: Row): string[] {
  const errors: string[] = [];
  const { primary_location, locations, ...rest } = data;
  for (const [key, value] of Object.entries(rest)) {
    switch (key) {
      case 'first_name': case 'last_name': case 'language': u[key] = value; break;
      case 'email': u.email = String(value).toLowerCase(); break;
      case 'password': break; // never stored, never echoed
      case 'phone_numbers': u.phone_numbers = (value as string[]).map(plus); break;
      case 'default_phone_number':
        if (typeof value !== 'string') errors.push("'default_phone_number' must be a string");
        else u.phone_numbers = [plus(value), ...u.phone_numbers.filter((p: string) => p !== plus(value))];
        break;
      case 'user_data': u.user_data = { ...u.user_data, ...(value as Row) }; break;
      case 'role':
        if (c.store.get('mobile_roles', String(value))) u.role = value;
        else errors.push(`The role '${value}' does not exist`);
        break;
      case 'groups':
        for (const g of c.store.list('group')) {
          const users = g.users.filter((id: string) => id !== u.id);
          c.store.update('group', g.id, { users: (value as string[]).includes(g.id) ? [...users, u.id] : users });
        }
        break;
      default: errors.push(`Attempted to update unknown or non-editable field '${key}'`);
    }
  }
  const pair = locationPair(c, primary_location, locations);
  if (typeof pair === 'string') errors.push(pair);
  else if (pair) Object.assign(u, { primary_location: pair.primary, locations: pair.all });
  return errors;
}

const switchUser = (collection: string, field: string, on: boolean): Handler => (c) => {
  find(c, collection);
  c.store.update(collection, c.id, { [field]: on });
  return code(c, 202, {});
};

const users: Resource = {
  list: (c) => {
    const group = first(c.q.group);
    let rows: Row[];
    if (group) {
      const g = c.store.get('group', group);
      if (!g) throw bad(`Project ${c.domain} has no group with id=${group}`);
      rows = g.users.map((id: string) => c.store.get('user', id)).filter(Boolean);
    } else rows = c.store.list('user', (u) => u.is_active !== isTrue(c.q.archived));
    return page(rows, c.q, (u) => mobileWorker(u, c));
  },
  get: (c) => mobileWorker(find(c, 'user'), c),
  create: (c) => {
    const { username, require_account_confirmation: confirm, send_confirmation_email_now: send, connect_username, ...data } = object(c);
    if (!username) throw new Refused(500, '', { error_message: 'Sorry, this request could not be processed. Please try again later.' });
    const suffix = `@${c.domain}.commcarehq.org`;
    const full = String(username).includes('@') ? String(username) : `${username}${suffix}`;
    const bare = full.replace(suffix, '');
    if (!/^[\w.+-]+$/.test(bare)) throw bad(`Username '${username}' may not contain special characters.`);
    if (c.store.list('user').some((u) => u.username === full.toLowerCase())) throw bad(`Username '${bare}' is already taken.`);
    if (connect_username) throw bad("You don't have permission to use connect_username field");
    if (isTrue(confirm) || isTrue(send)) {
      if (isTrue(confirm) && !data.email) throw bad("You must provide the user's email to send a confirmation email.");
      if (isTrue(confirm) && data.password) throw bad('Users will provide their own password on confirmation.');
      if (!isTrue(confirm)) throw bad('You must require account confirmation to send a confirmation email.');
    } else if (!data.password) throw bad('Password or connect username required');
    const u: Row = { id: hex(), username: full.toLowerCase(), email: '', phone_numbers: [], user_data: {}, locations: [], primary_location: null, role: '', is_active: true };
    c.store.create('user', u.id, u);
    // CommCare drops these errors on create: the user is made without the bad field.
    applyUser(c, u, data);
    return code(c, 201, { id: u.id });
  },
  update: (c) => {
    const u = structuredClone(find(c, 'user'));
    const { send_confirmation_email_now: _s, ...data } = object(c);
    const errors = applyUser(c, u, data);
    if (errors.length) throw bad(`The request resulted in the following errors: ${errors.join(', ')}`);
    c.store.replace('user', u.id, u);
    return mobileWorker(u, c);
  },
  remove: (c) => {
    find(c, 'user');
    c.store.destroy('user', c.id);
    return empty(c, 204);
  },
  actions: {
    activate: switchUser('user', 'is_active', true),
    deactivate: switchUser('user', 'is_active', false),
    email_password_reset: (c) => {
      const u = find(c, 'user');
      if (!u.email) throw bad('This user does not have an email address set.');
      if (!u.is_active) throw bad('This user is inactive and cannot reset their password.');
      return code(c, 202, {});
    },
  },
};

const PERMISSIONS = ['access_all_locations', 'access_api', 'edit_apps', 'edit_commcare_users', 'edit_data', 'edit_groups', 'edit_locations', 'edit_web_users', 'view_reports'];
function webUser(u: Row, c: Ctx, detail: boolean): Row {
  const admin = u.role === 'Admin';
  const { tableau_groups, ...rest } = u;
  return {
    ...rest,
    ...(detail ? { tableau_groups } : {}),
    default_phone_number: u.phone_numbers[0] ?? null,
    eulas: '[]',
    is_admin: admin,
    permissions: {
      doc_type: 'HqPermissions',
      ...Object.fromEntries(PERMISSIONS.map((p) => [p, admin || (u.role === 'Field Implementer' && p !== 'edit_web_users') || p === 'view_reports'])),
      view_report_list: [],
    },
    resource_uri: c.uri('web-user', u.id),
  };
}

const WEB_FIELDS = ['role', 'primary_location_id', 'assigned_location_ids', 'profile', 'user_data', 'tableau_role', 'tableau_groups'];
/** `WebUserResourceSpec`: shared by invitations and web user changes. */
function checkWebUser(c: Ctx, data: Row, invite: boolean): { primary: string | null; all: string[] } | undefined {
  const refuse = (...errors: string[]) => new Refused(400, '', { errors });
  const extra = Object.keys(data).filter((k) => !WEB_FIELDS.includes(k) && !(invite && k === 'email'));
  if (invite && !data.email) throw refuse("'email' is required for each user");
  if (data.role === '' || (invite && !data.role)) throw refuse("'role' is required for each user");
  if (data.role != null && !c.store.get('web_roles', data.role)) throw refuse(`Role '${data.role}' does not exist or you do not have permission to access it`);
  const pair = locationPair(c, data.primary_location_id, data.assigned_location_ids);
  if (typeof pair === 'string') throw refuse(pair);
  if (extra.length) throw refuse(`Invalid parameter(s): ${extra.join(', ')}`);
  if ('tableau_role' in data || 'tableau_groups' in data) throw refuse('You do not have permission to edit Tableau Configuration.');
  return pair;
}

const webUsers: Resource = {
  list: (c) => page(c.store.list('web_user', (u) => u.is_active_in_domain && (!c.q.web_username || u.username === first(c.q.web_username))), c.q, (u) => webUser(u, c, false)),
  get: (c) => webUser(find(c, 'web_user'), c, true),
  patch: (c) => {
    const u = find(c, 'web_user');
    const data = object(c);
    const pair = checkWebUser(c, data, false);
    const next = {
      ...u,
      role: data.role ?? u.role,
      profile: data.profile ?? u.profile,
      user_data: { ...u.user_data, ...(data.user_data ?? {}) },
      ...(pair ? { primary_location_id: pair.primary ?? '', assigned_location_ids: pair.all } : {}),
    };
    c.store.replace('web_user', u.id, next);
    return code(c, 202, webUser(next, c, true));
  },
  actions: { activate: switchUser('web_user', 'is_active_in_domain', true), deactivate: switchUser('web_user', 'is_active_in_domain', false) },
};

const invitations: Resource = {
  legacy: false,
  create: (c) => {
    const data = object(c);
    const pair = checkWebUser(c, data, true);
    const email = String(data.email).toLowerCase();
    if (c.store.list('web_user').some((u) => u.username === email)) throw new Refused(400, '', { errors: ['A user with this email address is already in this project or has a pending invitation.'] });
    const r = {
      id: randomUUID(), email, role: data.role, primary_location_id: pair?.primary ?? null, assigned_location_ids: pair?.all ?? [],
      profile: data.profile ?? null, user_data: data.user_data ?? {}, tableau_role: null, tableau_groups: [], resource_uri: '',
    };
    c.store.create('invitations', r.id, r);
    return code(c, 201, r);
  },
};

const BULK_FIELDS = ['id', 'email', 'username', 'first_name', 'last_name', 'phone_numbers'];
const bulkUsers: Resource = {
  list: (c) => {
    const asked = [c.q.fields ?? []].flat() as string[];
    const wrong = asked.find((f) => !BULK_FIELDS.includes(f) && f !== 'resource_uri');
    if (wrong) throw bad(`${wrong} is not a valid field`);
    const all: Row[] = [...c.store.list('user', (u) => u.is_active), ...c.store.list('web_user')];
    const q = first(c.q.q);
    const hit = (u: Row) => {
      if (!q) return true;
      const [, field, term] = String(q).match(/^(?:(\w+):)?(.*)$/)!;
      const words = (field ? [u[field]] : Object.values(u)).join(' ').toLowerCase();
      return term.endsWith('*') ? words.split(/[\s@]+/).some((w) => w.startsWith(term.slice(0, -1).toLowerCase())) : words.split(/\s+/).includes(term.toLowerCase());
    };
    const fields = asked.length ? asked : [...BULK_FIELDS, 'resource_uri'];
    const body = page(all.filter(hit), c.q, (u) => Object.fromEntries(fields.map((f) => [f, f === 'resource_uri' ? '' : u[f] ?? null])));
    // CommCare counts the list after cutting it to one page, so it never reports a next one.
    return { ...body, meta: { ...body.meta, total_count: body.objects.length, next: null } };
  },
};

// --------------------------------------------------------------------- groups

const group = (g: Row, c: Ctx): Row => ({ ...g, resource_uri: c.uri('group', g.id) });
function newGroup(c: Ctx, data: Row): Row | string {
  if (c.store.list('group').some((g) => g.name === data?.name)) return `A group with name ${data.name} already exists`;
  if (!data?.name) return 'Name is required';
  const g = { id: hex(), domain: c.domain, name: data.name, case_sharing: data.case_sharing ?? false, reporting: data.reporting ?? true, metadata: data.metadata ?? {}, users: data.users ?? [] };
  c.store.create('group', g.id, g);
  return g;
}
const groups: Resource = {
  list: (c) => page(c.store.list('group'), c.q, (g) => group(g, c)),
  get: (c) => group(find(c, 'group'), c),
  create: (c) => {
    const g = newGroup(c, object(c));
    if (typeof g === 'string') throw new Refused(400, g, { error_message: g });
    return code(c, 201, { id: g.id });
  },
  // Not atomic: the good ones are kept, and the whole answer is a 400 if any failed.
  patchList: (c) => {
    const objects = object(c).objects;
    if (!Array.isArray(objects)) throw bad("Invalid data sent: missing 'objects'");
    const made = objects.map((data) => newGroup(c, data));
    return code(c, made.some((m) => typeof m === 'string') ? 400 : 202, made.map((m) => (typeof m === 'string' ? m : m.id)));
  },
  update: (c) => {
    const g = find(c, 'group');
    const data = object(c);
    if (data.name !== undefined && data.name !== g.name) {
      if (!data.name) throw bad('Name must not be blank');
      if (c.store.list('group').some((o) => o.name === data.name)) throw bad(`A group with name ${data.name} already exists`);
    }
    const { id: _i, domain: _d, resource_uri: _r, ...changes } = data;
    return group(c.store.update('group', g.id, changes), c);
  },
  remove: (c) => {
    find(c, 'group');
    c.store.destroy('group', c.id);
    return empty(c, 204);
  },
};

// -------------------------------------------------------------- lookup tables

const noUri = (r: Row): Row => ({ ...r, resource_uri: '' });
const plainRow = (r: Row, c: Ctx): Row => ({
  id: r.id,
  fixture_type: c.store.get('lookup_table', r.data_type_id)?.tag ?? null,
  fields: Object.fromEntries(Object.entries(r.fields).map(([k, v]: [string, any]) => [k, v.field_list[0]?.field_value ?? ''])),
  resource_uri: '',
});
const fixtures: Resource = {
  list: (c) => {
    let rows = c.store.list('lookup_table_item');
    const tag = first(c.q.fixture_type);
    const id = first(c.q.fixture_type_id) ?? (tag && c.store.list('lookup_table').find((t) => t.tag === tag)?.id);
    if (tag || id) rows = rows.filter((r) => r.data_type_id === id);
    return page(rows, c.q, (r) => plainRow(r, c), { limit: 0 });
  },
  get: (c) => plainRow(find(c, 'lookup_table_item'), c),
};

const uuid = (v: unknown) => String(v ?? '').replace(/-/g, '');
function columns(data: Row): Row[] {
  return (data.fields ?? []).map((f: Row) => {
    const name = f?.field_name ?? f?.name;
    if (typeof name !== 'string' || Object.keys(f).some((k) => !['field_name', 'name', 'properties'].includes(k))) {
      throw new Refused(400, '', { error: [`${JSON.stringify(f)} is not valid under the given schema`] });
    }
    return { field_name: name, properties: f.properties ?? [] };
  });
}
const lookupTables: Resource = {
  list: (c) => page(c.store.list('lookup_table'), c.q, noUri),
  get: (c) => noUri(find(c, 'lookup_table')),
  create: (c) => {
    const data = object(c);
    if (c.store.list('lookup_table').some((t) => t.tag === data.tag)) throw bad(`A lookup table with name ${data.tag} already exists`);
    const t = { id: hex(), tag: data.tag, is_global: data.is_global ?? false, fields: columns(data), item_attributes: data.item_attributes ?? [] };
    c.store.create('lookup_table', t.id, t);
    return empty(c, 201);
  },
  update: (c) => {
    const data = object(c);
    if (!('tag' in data)) throw bad('tag must be specified');
    const t = c.store.get('lookup_table', uuid(c.id));
    if (!t) throw new Refused(404, 'Lookup table not found');
    if (t.tag !== data.tag) throw bad('Lookup table tag cannot be changed');
    c.store.replace('lookup_table', t.id, { ...t, is_global: data.is_global ?? t.is_global, fields: data.fields ? columns(data) : t.fields, item_attributes: data.item_attributes ?? t.item_attributes });
    return empty(c, 204);
  },
  remove: (c) => {
    find(c, 'lookup_table');
    c.store.destroy('lookup_table', c.id);
    for (const r of c.store.list('lookup_table_item', (i) => i.data_type_id === c.id)) c.store.destroy('lookup_table_item', r.id);
    return empty(c, 204);
  },
};

function rowFields(fields: Row): Row {
  const wrong = (v: unknown) => new Refused(400, '', { error: [`${JSON.stringify(v)} is not valid under the given schema`] });
  return Object.fromEntries(
    Object.entries(fields).map(([name, v]) => {
      if (!Array.isArray(v?.field_list)) throw wrong(v);
      return [name, { field_list: v.field_list.map((f: Row) => {
        const value = f.field_value ?? f.value;
        if (typeof value !== 'string') throw wrong(value);
        return { field_value: value, properties: f.properties ?? {} };
      }) }];
    })
  );
}
/** v1 answers a write with no body; v2 returns the row. */
const lookupRows = (returns: boolean): Resource => ({
  list: (c) => {
    let rows = c.store.list('lookup_table_item');
    const table = first(c.q.data_type_id);
    if (table) {
      if (!/^[0-9a-f]{32}$/i.test(uuid(table))) throw bad('data_type_id must be a valid UUID');
      if (!c.store.get('lookup_table', uuid(table))) throw new Refused(404, 'Lookup table not found');
      rows = rows.filter((r) => r.data_type_id === uuid(table));
    }
    return page([...rows].sort((a, b) => a.data_type_id.localeCompare(b.data_type_id) || a.sort_key - b.sort_key), c.q, noUri);
  },
  get: (c) => noUri(find(c, 'lookup_table_item')),
  create: (c) => {
    const data = object(c);
    if (!data.data_type_id) throw bad('data_type_id must be specified');
    const table = uuid(data.data_type_id);
    if (!c.store.get('lookup_table', table)) throw new Refused(404, '', { error_message: 'Sorry, this request could not be processed. Please try again later.' });
    const keys = c.store.list('lookup_table_item', (r) => r.data_type_id === table).map((r) => r.sort_key);
    const r = { id: hex(), data_type_id: table, fields: rowFields(data.fields ?? {}), item_attributes: data.item_attributes ?? {}, sort_key: keys.length ? Math.max(...keys) + 1 : 0 };
    c.store.create('lookup_table_item', r.id, r);
    return returns ? code(c, 201, noUri(r)) : empty(c, 201);
  },
  update: (c) => {
    const data = object(c);
    if (!('data_type_id' in data)) throw bad('data_type_id must be specified');
    const r = c.store.get('lookup_table_item', uuid(c.id));
    if (!r) throw new Refused(404, 'Lookup table item not found');
    const next = { ...r, data_type_id: uuid(data.data_type_id), fields: data.fields ? rowFields(data.fields) : r.fields, item_attributes: data.item_attributes ?? r.item_attributes, sort_key: data.sort_key ?? r.sort_key };
    c.store.replace('lookup_table_item', r.id, next);
    return returns ? noUri(next) : empty(c, 204);
  },
  remove: (c) => {
    find(c, 'lookup_table_item');
    c.store.destroy('lookup_table_item', c.id);
    return empty(c, 204);
  },
});

// ------------------------------------------------------------ locations (v1)

const locationV1 = (l: Row, c: Ctx): Row => {
  const { location_type_id, parent_location_id, ...rest } = l;
  return {
    ...rest,
    location_type: c.origin + c.uri('location_type', String(location_type_id)),
    parent: parent_location_id ? c.origin + c.uri('location', parent_location_id) : null,
    resource_uri: c.origin + c.uri('location', l.location_id),
  };
};
const locationType = (t: Row, c: Ctx): Row => {
  const { parent_type, ...rest } = t;
  return { ...rest, parent: parent_type ? c.origin + c.uri('location_type', String(parent_type)) : null, resource_uri: c.origin + c.uri('location_type', String(t.id)) };
};
const locations: Resource = {
  list: (c) => {
    let rows = c.store.list('location');
    for (const f of ['site_code', 'external_id']) if (c.q[f] !== undefined) rows = rows.filter((l) => l[f] === first(c.q[f]));
    for (const [key, v] of Object.entries(c.q)) {
      const m = key.match(/^(created_at|last_modified)__(gte?|lte?)$/);
      if (m) rows = rows.filter((l) => inRange(l[m[1]], m[2], first(v)));
    }
    return page(rows, c.q, (l) => locationV1(l, c));
  },
  get: (c) => locationV1(find(c, 'location'), c),
};
const locationTypes: Resource = {
  list: (c) => page(c.store.list('location_type'), c.q, (t) => locationType(t, c)),
  get: (c) => locationType(find(c, 'location_type'), c),
};

// --------------------------------------------------------------- applications

const applications: Resource = {
  list: (c) => page(c.store.list('application'), c.q, (a) => a, { style: 'compat' }),
  get: (c) => find(c, 'application'),
};
const domainForms: Resource = {
  list: (c) => {
    const app = c.store.get('application', first(c.q.application_id) ?? '');
    if (!app) throw new Refused(404, '', { error_message: 'Sorry, this request could not be processed. Please try again later.' });
    const rows = app.modules.flatMap((m: Row) => m.forms.map((f: Row) => ({ form_xmlns: f.xmlns, form_name: `${app.name} > ${m.name.en} > ${f.name.en}` })));
    return page(rows, c.q, (r) => r, { limit: 200 });
  },
};
const domainCases: Resource = {
  list: (c) => page([...new Set(c.store.list('cases').map((k) => k.case_type))].map((case_type) => ({ case_type, placeholder: '' })), c.q, (r) => r, { limit: 100 }),
};
const domainUsernames: Resource = {
  list: (c) => page([...c.store.list('user'), ...c.store.list('web_user')].map((u) => ({ user_id: u.id, user_name: u.username.replace(/@.*\.commcarehq\.org$/, '') })), c.q, (r) => r),
};

// -------------------------------------------------------------------- reports

const patients = (c: Ctx) => c.store.list('cases', (k) => k.case_type === 'patient');
const report = (r: Row, c: Ctx): Row => ({ ...r, resource_uri: c.uri('simplereportconfiguration', r.id) });
const reports: Resource = {
  list: (c) => page(c.store.list('reports'), c.q, (r) => report(r, c), { style: 'none' }),
  get: (c) => report(find(c, 'reports'), c),
};
const reportData: Resource = {
  get: (c) => {
    find(c, 'reports');
    const num = (key: string, dflt: number, name = key) => {
      const n = Number(first(c.q[key]) ?? dflt);
      if (!Number.isInteger(n) || n < 0) throw bad(`${name} must be a positive integer.`);
      return n;
    };
    const offset = num('offset', 0, 'start');
    const limit = num('limit', 50);
    if (limit > 50) throw bad('Limit may not exceed 50.');
    const totals = new Map<string, number>();
    for (const k of patients(c)) totals.set(k.properties.village ?? '', (totals.get(k.properties.village ?? '') ?? 0) + 1);
    const wanted = first(c.q.village);
    const rows = [...totals].filter(([v]) => !wanted || v === wanted).map(([village, n]) => ({ village, cases: n }));
    const url = (o: number) => `${c.uri('configurablereportdata', c.id)}?${new URLSearchParams({ ...(wanted ? { village: wanted } : {}), offset: String(o), limit: String(limit) })}`;
    return {
      columns: [{ header: 'Village', slug: 'village' }, { header: 'Patients', slug: 'cases' }],
      data: rows.slice(offset, offset + limit),
      next_page: rows.length > offset + limit ? url(offset + limit) : '',
      total_records: rows.length,
      resource_uri: url(offset),
    };
  },
};
const source = (r: Row, c: Ctx, detail: boolean): Row => {
  const { configured_filter, configured_indicators, ...rest } = r;
  return { ...rest, ...(detail ? { configured_filter, configured_indicators } : {}), resource_uri: c.uri('ucr_data_source', r.id) };
};
const dataSources: Resource = {
  list: (c) => page(c.store.list('data_sources'), c.q, (r) => source(r, c, false), { style: 'none' }),
  get: (c) => source(find(c, 'data_sources'), c, true),
  update: (c) => {
    const r = find(c, 'data_sources');
    const changes = Object.fromEntries(Object.entries(object(c)).filter(([k]) => ['display_name', 'configured_filter', 'configured_indicators'].includes(k)));
    if (changes.configured_indicators && !(changes.configured_indicators as Row[]).every?.((i) => i?.type && i?.column_id)) {
      throw new Refused(500, 'Invalid data source! Details: every indicator needs a type and a column_id');
    }
    return source(c.store.update('data_sources', r.id, changes), c, true);
  },
};
const detExports: Resource = {
  legacy: false,
  list: (c) => page([...c.store.list('exports', (e) => e.type === 'form'), ...c.store.list('exports', (e) => e.type === 'case')], c.q, (e) => detExport(e, c)),
  get: (c) => detExport(find(c, 'exports'), c),
};
const detExport = (e: Row, c: Ctx): Row => ({ ...e, det_config_url: `${c.origin}/a/${c.domain}/data/export/custom/new/${e.type}/download_det/${e.id}/`, resource_uri: '' });

// --------------------------------------------------------- logs, project space

const deviceLogs: Resource = {
  list: (c) => {
    let rows = c.store.list('device_logs');
    for (const f of ['user_id', 'username', 'type', 'xform_id', 'device_id']) if (c.q[f] !== undefined) rows = rows.filter((l) => l[f] === first(c.q[f]));
    for (const [key, v] of Object.entries(c.q)) {
      const m = key.match(/^date__(gte?|lte?)$/);
      if (m) rows = rows.filter((l) => inRange(l.date, m[1], first(v)));
    }
    return page(rows, c.q, (l) => l, { style: 'uncounted' });
  },
  get: (c) => find(c, 'device_logs'),
};
const projectSpace = (c: Ctx): Row => ({
  billing_properties: { date_start: '2026-01-01', date_end: null, plan_version: 'Pro' },
  calculated_properties: {
    cp_n_active_cc_users: c.store.list('user', (u) => u.is_active).length, cp_n_cases: c.store.count('cases'), cp_n_forms: c.store.count('forms'),
    cp_n_web_users: c.store.count('web_user'), cp_has_app: c.store.count('application') > 0,
  },
  domain_properties: { doc_type: 'Domain', name: c.domain, hr_name: 'Test Project', is_active: true, date_created: '2024-02-01T09:00:00Z', default_timezone: 'Africa/Freetown' },
  resource_uri: '',
});
const projectSpaces: Resource = { list: (c) => page([{}], c.q, () => projectSpace(c)), get: projectSpace };

const AUDIT_KEYS = ['users', 'limit', 'local_timezone', 'cursor', 'format', 'local_date', 'UTC_start_time_start', 'UTC_start_time_end'];
const actionTimes: Resource = {
  list: (c) => {
    const params: Query = c.q.cursor ? Object.fromEntries(new URLSearchParams(Buffer.from(first(c.q.cursor), 'base64').toString())) : { ...c.q };
    const { cursor_local_date: afterDay, cursor_user: afterUser, ...q } = params;
    if (Object.keys(q).some((k) => !AUDIT_KEYS.includes(k.split('.')[0]))) throw new Refused(500, '', { error_message: 'Sorry, this request could not be processed. Please try again later.' });
    const limit = Number(first(q.limit) ?? 10000) || 10000;
    if (limit < 0) throw bad('limit must be a positive integer.');
    if (limit > 10000) throw bad('Limit may not exceed 10000.');
    const names = q.users === undefined ? undefined : [q.users].flat();
    let rows = c.store.list('action_times').sort((a, b) => a.local_date.localeCompare(b.local_date) || a.user.localeCompare(b.user));
    if (names) rows = rows.filter((r) => names.includes(r.user));
    for (const [key, v] of Object.entries(q)) if (key.startsWith('local_date.')) rows = rows.filter((r) => inRange(r.local_date, key.slice(11), first(v)));
    if (q.UTC_start_time_start) rows = rows.filter((r) => inRange(`${r.UTC_start_time}Z`, 'gte', first(q.UTC_start_time_start)));
    if (q.UTC_start_time_end) rows = rows.filter((r) => inRange(`${r.UTC_start_time}Z`, 'lte', first(q.UTC_start_time_end)));
    if (afterDay) rows = rows.filter((r) => r.local_date > afterDay || (r.local_date === afterDay && r.user > afterUser));
    const objects = rows.slice(0, limit);
    const last = objects.at(-1);
    const cursor = () => Buffer.from(String(new URLSearchParams({ ...q, cursor_local_date: last!.local_date, cursor_user: last!.user }))).toString('base64');
    return {
      meta: { limit, offset: 0, previous: null, next: rows.length > limit ? `?${new URLSearchParams({ cursor: cursor() })}` : null, total_count: rows.length, local_date_timezone: first(q.local_timezone) ?? 'Africa/Freetown' },
      objects,
    };
  },
};

export const RESOURCES: Record<string, Resource> = {
  case: cases,
  form: forms,
  user: users,
  'web-user': webUsers,
  'bulk-user': bulkUsers,
  group: groups,
  invitation: invitations,
  fixture: fixtures,
  lookup_table: lookupTables,
  lookup_table_item: lookupRows(false),
  location: locations,
  location_type: locationTypes,
  application: applications,
  domain_forms: domainForms,
  domain_cases: domainCases,
  domain_usernames: domainUsernames,
  simplereportconfiguration: reports,
  configurablereportdata: reportData,
  ucr_data_source: dataSources,
  det_export_instance: detExports,
  'device-log': deviceLogs,
  project_space_metadata: projectSpaces,
  action_times: actionTimes,
};

/** Rows of the report data source, cursor-paged on insertion order. */
const ucr: Handler = (c) => {
  const q: Query = c.q.cursor ? Object.fromEntries(new URLSearchParams(Buffer.from(first(c.q.cursor), 'base64').toString())) : {};
  const id = first(c.q.data_source_id);
  if (!id) {
    c.reply.code(400).type('text/html; charset=utf-8');
    return 'Missing data_source_id parameter';
  }
  if (!c.store.get('data_sources', id)) throw missing();
  const limit = Math.min(Number(first(c.q.limit) ?? 1000), 10000);
  const rows = patients(c)
    .map((k) => ({ id: k.case_id, doc_id: k.case_id, inserted_at: k.date_opened, village: k.properties.village ?? null, age: Number(k.properties.age) || null, sex: k.properties.sex ?? null }))
    .sort((a, b) => a.inserted_at.localeCompare(b.inserted_at) || a.doc_id.localeCompare(b.doc_id))
    .filter((r) => !q.last_doc_id || r.inserted_at > q.last_inserted_at || (r.inserted_at === q.last_inserted_at && r.doc_id > q.last_doc_id));
  const objects = rows.slice(0, limit);
  const last = objects.at(-1);
  const cursor = last && Buffer.from(String(new URLSearchParams({ last_doc_id: last.doc_id, last_inserted_at: last.inserted_at }))).toString('base64');
  return {
    objects,
    meta: { next: cursor ? `${c.origin}/a/${c.domain}/api/ucr/v1/?${new URLSearchParams({ data_source_id: id, limit: String(limit), cursor })}` : null, limit },
  };
};

export function context(store: DataStore, req: FastifyRequest, reply: FastifyReply, id = '', legacy = false): Ctx {
  const { domain } = req.params as Row;
  return {
    store,
    domain,
    q: (req.query ?? {}) as Query,
    body: req.body,
    id,
    uri: (resource, key) => (legacy ? `/a/${domain}/api/v0.5/${resource}/${key}/` : `/a/${domain}/api/${resource}/v1/${key}/`),
    origin: `${req.protocol}://${req.headers.host ?? 'localhost'}`,
    reply,
  };
}

const METHODS = { GET: ['list', 'get'], POST: ['create', undefined], PUT: [undefined, 'update'], PATCH: ['patchList', 'patch'], DELETE: [undefined, 'remove'] } as const;
type Verb = keyof typeof METHODS;

function notAllowed(reply: FastifyReply, r: Resource, detail: boolean): string {
  const allow = (Object.keys(METHODS) as Verb[]).filter((m) => { const k = METHODS[m][detail ? 1 : 0]; return k && r[k]; });
  reply.code(405).header('allow', allow.join(', ')).type('text/html; charset=utf-8');
  return '';
}

export function registerDataApi(app: FastifyInstance, store: DataStore): void {
  for (const [name, r] of Object.entries(RESOURCES)) {
    const base = `/a/:domain/api/${name}/v1/`;
    for (const verb of Object.keys(METHODS) as Verb[]) {
      const [onList, onOne] = METHODS[verb];
      const list = onList && r[onList];
      const one = onOne && r[onOne];
      if (list) app.route({ method: verb, url: base, handler: async (req, reply) => answer(reply, () => list(context(store, req, reply))) });
      if (one) app.route({ method: verb, url: `${base}:id/`, handler: async (req, reply) => answer(reply, () => one(context(store, req, reply, (req.params as Row).id))) });
    }
    for (const [action, run] of Object.entries(r.actions ?? {})) {
      app.post(`${base}:id/${action}/`, async (req, reply) => answer(reply, () => run(context(store, req, reply, (req.params as Row).id))));
    }
  }
  // Row API v2: as v1, but a write returns the row.
  const v2 = lookupRows(true);
  const rows = '/a/:domain/api/lookup_table_item/v2/';
  app.get(rows, async (req, reply) => answer(reply, () => v2.list!(context(store, req, reply))));
  app.post(rows, async (req, reply) => answer(reply, () => v2.create!(context(store, req, reply))));
  app.get(`${rows}:id/`, async (req, reply) => answer(reply, () => v2.get!(context(store, req, reply, (req.params as Row).id))));
  app.put(`${rows}:id/`, async (req, reply) => answer(reply, () => v2.update!(context(store, req, reply, (req.params as Row).id))));
  app.delete(`${rows}:id/`, async (req, reply) => answer(reply, () => v2.remove!(context(store, req, reply, (req.params as Row).id))));

  app.get('/a/:domain/api/ucr/v1/', async (req, reply) => answer(reply, () => ucr(context(store, req, reply))));
  // Describes the caller, whoever they are. Roles are fixed here.
  app.get('/a/:domain/api/analytics-roles/v1/', async () => ({ roles: ['gamma', 'sql_lab'], permissions: { can_edit: true, can_view: true }, resource_uri: '' }));
  app.get('/api/identity/v1/', async () => {
    const { id, username, first_name, last_name, email } = store.list('web_user')[0];
    return { id, username, first_name, last_name, email };
  });

  app.get('/api/user_domains/v1/', async () => {
    const domains = [...new Set(store.list('location').map((l) => l.domain as string))];
    return { meta: { total_count: domains.length }, objects: domains.map((domain_name) => ({ domain_name, project_name: 'Test Project' })) };
  });

  // Every v0.5 URL, answered by the same handlers.
  const legacy = (verb: Verb) => async (req: FastifyRequest, reply: FastifyReply) => {
    const [name, id, action, ...more] = String((req.params as Row)['*']).split('?')[0].split('/').filter(Boolean);
    const r = RESOURCES[name ?? ''];
    const c = context(store, req, reply, id, true);
    return answer(reply, () => {
      if (name === 'ucr' && verb === 'GET') return ucr(c);
      if (!r || r.legacy === false || more.length) throw missing();
      if (action) {
        const run = r.actions?.[action];
        if (!run) throw missing();
        return verb === 'POST' ? run(c) : notAllowed(reply, {}, true);
      }
      const key = METHODS[verb][id ? 1 : 0];
      const run = key && r[key];
      return run ? run(c) : notAllowed(reply, r, Boolean(id));
    });
  };
  app.get('/a/:domain/api/v0.5/*', legacy('GET'));
  app.post('/a/:domain/api/v0.5/*', legacy('POST'));
  app.put('/a/:domain/api/v0.5/*', legacy('PUT'));
  app.patch('/a/:domain/api/v0.5/*', legacy('PATCH'));
  app.delete('/a/:domain/api/v0.5/*', legacy('DELETE'));
}
