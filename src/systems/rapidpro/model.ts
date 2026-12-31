import { randomUUID } from 'node:crypto';
import type { DataStore } from '../../store.js';

/**
 * RapidPro's rules, as its own API code applies them (nyaruka/rapidpro
 * temba/api: v2/serializers.py, v2/fields.py, views.py, support.py): how a
 * value is validated, what an error looks like, how a URN is normalized, and
 * how each stored record is rendered.
 *
 * Records are stored by reference (a contact holds group uuids, a message holds
 * its contact's uuid) and rendered on the way out, so renaming a group or
 * labelling a message shows up everywhere it should, counts included.
 */

export type Rec = Record<string, any>;

/** The workspace's flow languages; the first is the default for a plain-string text. */
export const LANGUAGES = ['eng', 'kri'];
export const COUNTRY = { iso: 'SL', dial: '232' };

// ---------------------------------------------------------------- errors

/** An error response, thrown from anywhere in a handler. */
export class Problem extends Error {
  constructor(readonly status: number, readonly body: unknown) {
    super(JSON.stringify(body));
  }
}
/** A problem with the request itself: `{ detail }`. */
export const detail = (status: number, message: string): Problem => new Problem(status, { detail: message });
export const notFound = (): Problem => detail(404, 'Not found.');

/** Collects messages by field, as a Django REST Framework serializer does, then throws them together. */
export class Fields {
  readonly errors: Rec = {};
  constructor(readonly body: Rec) {}
  fail(field: string, message: string): undefined {
    (this.errors[field] ??= []).push(message);
    return undefined;
  }
  /** Run a check on one field, keeping its message if it throws one. */
  read<T>(field: string, check: (value: any) => T, opts: { required?: boolean; nullable?: boolean } = {}): T | undefined {
    const value = this.body[field];
    if (value === undefined) return opts.required ? this.fail(field, 'This field is required.') : undefined;
    if (value === null) return opts.nullable ? (null as T) : this.fail(field, 'This field may not be null.');
    try {
      return check(value);
    } catch (e) {
      if (e instanceof Invalid) {
        if (typeof e.error === 'string') return this.fail(field, e.error);
        this.errors[field] = e.error;
        return undefined;
      }
      throw e;
    }
  }
  /** Field errors win; only when there are none does the whole-body check run. */
  check(whole?: () => string | undefined): void {
    if (Object.keys(this.errors).length) throw new Problem(400, this.errors);
    const message = whole?.();
    if (message) throw new Problem(400, { non_field_errors: [message] });
  }
}
/** A field value refused: one message, or an object keyed by item index for a list. */
export class Invalid extends Error {
  constructor(readonly error: string | Rec) {
    super(typeof error === 'string' ? error : JSON.stringify(error));
  }
}

// ---------------------------------------------------------------- times

let last = 0;
/** Now, in RapidPro's format (microseconds, Z), never the same twice, so newest-first order is exact. */
export function stamp(): string {
  last = Math.max(last + 1, Date.now() * 1000);
  return micros(last);
}
const micros = (us: number): string =>
  `${new Date(Math.floor(us / 1000)).toISOString().slice(0, 23)}${String(us % 1000).padStart(3, '0')}Z`;
/** A time `days` ago (seed data). */
export const daysAgo = (days: number): string => micros(Math.floor(Date.now() - days * 86_400_000) * 1000);

/** A before/after bound in the same format, or null when it can't be read as a date. */
export function bound(value: string): string | null {
  if (/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{6}Z$/.test(value)) return value;
  if (!/^\d{4}(-\d\d(-\d\d)?)?([T ]\d\d:?\d\d(:?\d\d([.,]\d+)?)?(Z|[+-]\d\d(:?\d\d)?)?)?$/.test(value)) return null;
  // iso8601 reads a time with no zone as UTC
  const iso = value.replace(' ', 'T');
  const ms = Date.parse(iso.includes('T') && !/(Z|[+-]\d\d:?\d\d)$/.test(iso) ? `${iso}Z` : iso);
  return Number.isNaN(ms) ? null : micros(ms * 1000);
}

// ---------------------------------------------------------------- values

export const isUuid = (v: unknown): v is string =>
  typeof v === 'string' && /^[0-9a-f]{8}-?[0-9a-f]{4}-?[0-9a-f]{4}-?[0-9a-f]{4}-?[0-9a-f]{12}$/i.test(v);
export const same = (a: unknown, b: unknown): boolean => String(a).toLowerCase() === String(b).toLowerCase();

export const text = (max?: number, opts: { blank?: boolean } = {}) => (v: any): string => {
  if (typeof v === 'boolean' || typeof v === 'object') throw new Invalid('Not a valid string.');
  const s = String(v).trim();
  if (!s && !opts.blank) throw new Invalid('This field may not be blank.');
  if (max && s.length > max) throw new Invalid(`Ensure this field has no more than ${max} characters.`);
  return s;
};
export const choice = <T extends string>(...options: T[]) => (v: any): T => {
  if (!options.includes(v)) throw new Invalid(`"${String(v)}" is not a valid choice.`);
  return v;
};
export const integer = (min?: number, max?: number) => (v: any): number => {
  const n = typeof v === 'string' && /^-?\d+$/.test(v.trim()) ? Number(v) : v;
  if (!Number.isInteger(n)) throw new Invalid('A valid integer is required.');
  if (min !== undefined && n < min) throw new Invalid(`Ensure this value is greater than or equal to ${min}.`);
  if (max !== undefined && n > max) throw new Invalid(`Ensure this value is less than or equal to ${max}.`);
  return n;
};
export const boolean = (v: any): boolean => {
  if (v === true || v === 'true' || v === 1) return true;
  if (v === false || v === 'false' || v === 0) return false;
  throw new Invalid('Must be a valid boolean.');
};
export const jsonObject = (v: any): Rec => {
  if (!v || typeof v !== 'object' || Array.isArray(v)) throw new Invalid('Must be a valid JSON object');
  return v;
};
export const language = (v: any): string => {
  const s = text(3)(v);
  if (!/^[a-z]{3}$/.test(s)) throw new Invalid('Not an allowed ISO 639-3 language code.');
  return s;
};
/** A name for a group, label, topic or campaign: NameValidator, then unique in the workspace. */
export const name = (taken: Rec[], instance?: Rec, max = 64) => (v: any): string => {
  if (typeof v === 'boolean' || typeof v === 'object') throw new Invalid('Not a valid string.');
  const s = text(max)(v);
  const bad = ['"', '\\'].find((ch) => s.includes(ch));
  if (bad) throw new Invalid(`Cannot contain the character: ${bad}`);
  unique(s, taken, instance);
  return s;
};
export function unique(value: string, taken: Rec[], instance?: Rec): void {
  if (taken.some((t) => t !== instance && same(t.name, value))) throw new Invalid('This field must be unique.');
}
/** The key RapidPro derives from the name of a field or global. */
export const makeKey = (value: string): string =>
  value.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim().replace(/[^a-z0-9]+/g, '_');

/** A list of up to `max` items, each checked; item errors are keyed by index, as DRF's ListField keys them. */
export const list = <T>(check: (v: any) => T, max = 100) => (v: any): T[] => {
  if (!Array.isArray(v)) throw new Invalid(`Expected a list of items but got type "${pyType(v)}".`);
  if (v.length > max) throw new Invalid(`Ensure this field has no more than ${max} elements.`);
  const errors: Rec = {};
  const out = v.map((item, i) => {
    try {
      return check(item);
    } catch (e) {
      if (!(e instanceof Invalid)) throw e;
      errors[i] = typeof e.error === 'string' ? [e.error] : e.error;
      return undefined as T;
    }
  });
  if (Object.keys(errors).length) throw new Invalid(errors);
  return out;
};
/** A list of object references: the first unknown one fails the field. */
export const refs = <T>(check: (v: any) => T, max = 100) => (v: any): T[] => {
  if (!Array.isArray(v)) throw new Invalid(`Expected a list of items but got type "${pyType(v)}".`);
  if (v.length > max) throw new Invalid(`Ensure this field has no more than ${max} elements.`);
  return v.map(check);
};
const pyType = (v: unknown): string =>
  typeof v === 'string' ? 'str' : typeof v === 'number' ? 'int' : typeof v === 'boolean' ? 'bool' : 'dict';

/** One object by reference. `null` from `find` is "No such object". */
export const ref = (find: (v: string | number) => Rec | undefined) => (v: any): Rec => {
  if (typeof v !== 'string' && typeof v !== 'number') throw new Invalid('Must be a string or integer');
  const hit = find(v);
  if (!hit) throw new Invalid(`No such object: ${v}`);
  return hit;
};
export const byUuid = (store: DataStore, collection: string) => (v: string | number): Rec | undefined =>
  isUuid(v) ? live(store, collection).find((r) => same(r.uuid, v)) : undefined;
export const byUuidOrName = (store: DataStore, collection: string) => (v: string | number): Rec | undefined =>
  live(store, collection).find((r) => same(r.uuid, v) || same(r.name, v));

/** Everything in a collection that isn't deleted. */
export const live = (store: DataStore, collection: string): Rec[] => store.list(collection, (r) => !r.deleted_on);

/** Text (or attachments, or quick replies) given plainly, or as a language-to-value object. */
export const translated = <T>(check: (v: any) => T) => (v: any): Record<string, T> => {
  const given = typeof v === 'string' || Array.isArray(v) ? { [LANGUAGES[0]]: v } : v;
  if (!given || typeof given !== 'object') throw new Invalid(`Expected a dictionary of items but got type "${pyType(v)}".`);
  if (!Object.keys(given).length) throw new Invalid('This dictionary may not be empty.');
  const errors: Rec = {};
  const out: Record<string, T> = {};
  for (const [lang, value] of Object.entries(given)) {
    try {
      out[lang] = check(value);
    } catch (e) {
      if (!(e instanceof Invalid)) throw e;
      errors[lang] = typeof e.error === 'string' ? [e.error] : e.error;
    }
  }
  if (!Object.keys(errors).length) {
    for (const lang of Object.keys(given)) if (!/^[a-z]{3}$/.test(lang)) errors[lang] = ['Not an allowed ISO 639-3 language code.'];
  }
  if (Object.keys(errors).length) throw new Invalid(errors);
  return out;
};

export const quickReply = (v: any): Rec => {
  const one = (message: string): Invalid => new Invalid({ non_field_errors: [message] });
  if (!v || typeof v !== 'object') throw one(`Invalid data. Expected a dictionary, but got ${pyType(v)}.`);
  const type = v.type ?? 'text';
  if (!['text', 'form', 'url', 'location'].includes(type)) throw new Invalid({ type: [`"${String(type)}" is not a valid choice.`] });
  if (type === 'text' && !v.text) throw one("Quick replies of type 'text' require a 'text' value.");
  if ((type === 'form' || type === 'url') && !(v.text && v.extra)) throw one(`Quick replies of type '${type}' require 'text' and 'extra' values.`);
  if (type === 'location' && v.extra) throw one("Quick replies of type 'location' cannot have an 'extra' value.");
  if (String(v.text ?? '').length > 64) throw new Invalid({ text: ['Ensure this field has no more than 64 characters.'] });
  return { type, ...('text' in v ? { text: v.text } : {}), ...('extra' in v ? { extra: v.extra } : {}) };
};
/** A media object, by uuid or as the `content-type:url` string of an attachment. */
export const media = (store: DataStore) =>
  ref((v) => {
    const uuid = isUuid(v) ? v : String(v).match(/^[^:]+:(.*)$/)?.[1].match(/[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}/i)?.[0];
    return uuid ? store.get('media', uuid.toLowerCase()) : undefined;
  });

// ---------------------------------------------------------------- URNs

const SCHEMES = ['tel', 'mailto', 'bsuid', 'ext', 'facebook', 'fcm', 'freshchat', 'instagram', 'jiochat', 'line', 'rocketchat',
  'slack', 'telegram', 'twitterid', 'twitter', 'viber', 'vk', 'wechat', 'webchat', 'whatsapp'];

/**
 * Normalize a URN the way RapidPro does before every lookup: a phone number
 * loses its punctuation, gains a + when it is long enough to be international,
 * and a national number gains the workspace's country code. That is also why
 * the adaptor's `?urn=tel:+232...` works, though the + arrives as a space.
 * Returns undefined for something that is not a URN at all.
 */
export function normalizeUrn(value: unknown): string | undefined {
  const m = String(value).match(/^([a-z]+):(.+)$/is);
  const scheme = m?.[1].toLowerCase();
  if (!m || !scheme || !SCHEMES.includes(scheme)) return undefined;
  let path = m[2].trim();
  if (!path) return undefined;
  if (scheme === 'tel') {
    const digits = path.toLowerCase().replace(/[^0-9a-z]/g, '');
    if (path.startsWith('+') || (digits.length >= 11 && !digits.startsWith('0'))) path = `+${digits}`;
    else if (/^0?\d{8}$/.test(digits)) path = `+${COUNTRY.dial}${digits.slice(-8)}`;
    else path = digits;
  } else if (scheme === 'mailto' || scheme === 'twitter') {
    path = path.toLowerCase().replace(/^@/, '');
  }
  return `${scheme}:${path}`;
}
const PATHS: Record<string, RegExp> = {
  tel: /^\+[1-9]\d{7,14}$/, mailto: /^[^@\s]+@[^@\s]+\.[^@\s]+$/, facebook: /^(\d+|ref:.*)$/, telegram: /^\d+$/, instagram: /^\d+$/,
  twitter: /^[a-z0-9_]{1,15}$/i, twitterid: /^\d+(#.*)?$/, whatsapp: /^(\d+|[A-Z]{2}\.[a-zA-Z0-9]{1,128})$/, bsuid: /^[A-Z]{2}\.[a-zA-Z0-9]{1,128}$/,
};
export const urn = (v: any): string => {
  const normalized = normalizeUrn(v);
  const [scheme, ...rest] = (normalized ?? '').split(':');
  if (!normalized || !(PATHS[scheme]?.test(rest.join(':')) ?? true)) {
    throw new Invalid(`Invalid URN: ${typeof v === 'object' ? JSON.stringify(v) : v}. Ensure phone numbers contain country codes.`);
  }
  return normalized;
};
/** A phone number as people in the workspace's country write it: 076 000001. */
const display = (u: string): string => {
  const path = u.slice(u.indexOf(':') + 1);
  if (!u.startsWith('tel:')) return path;
  return path.startsWith(`+${COUNTRY.dial}`) ? `0${path.slice(4, 6)} ${path.slice(6)}` : path;
};

// ---------------------------------------------------------------- contacts

export const contactByUrn = (store: DataStore, value: unknown): Rec | undefined => {
  const u = normalizeUrn(value);
  return u ? live(store, 'contacts').find((c) => c.urns.includes(u)) : undefined;
};
/** A contact by uuid or URN, as every body field that names one accepts. */
export const contact = (store: DataStore) => ref((v) => contactByUrn(store, v) ?? byUuid(store, 'contacts')(v));

export function newContact(store: DataStore, values: Rec): Rec {
  const now = stamp();
  const uuid = values.uuid ?? randomUUID();
  return store.create('contacts', uuid, {
    uuid, name: null, language: null, status: 'active', urns: [], email: null, email_verified_on: null,
    groups: [], notes: [], fields: {}, flow: null, last_seen_on: null, created_on: now, modified_on: now, deleted_on: null, ...values,
  });
}
export function saveContact(store: DataStore, c: Rec, changes: Rec): Rec {
  return store.replace('contacts', c.uuid, { ...c, ...changes, modified_on: stamp() });
}
/** Deleting keeps a tombstone, which `?deleted=true` lists. */
export function deleteContact(store: DataStore, c: Rec): void {
  interrupt(store, c);
  saveContact(store, store.get('contacts', c.uuid), { deleted_on: stamp(), urns: [], groups: [], flow: null });
}

/** Whether a contact is in a group: by hand for a manual one, by its query for a smart one. */
export function inGroup(store: DataStore, c: Rec, g: Rec): boolean {
  if (c.deleted_on || c.status !== 'active') return false;
  if (!g.query) return c.groups.includes(g.uuid);
  if (g.query === 'tickets > 0') return store.list('tickets', (t) => t.contact === c.uuid && t.status === 'open').length > 0;
  const m = g.query.match(/^(?:fields\.)?(\w+) = "(.*)"$/);
  return !!m && same(c.fields[m[1]] ?? '', m[2]);
}

/** What a custom field makes of the text it is given; a date or number it can't read is stored as nothing. */
export function fieldValue(store: DataStore, type: string, value: any): string | null {
  if (value === null || value === '') return null;
  const s = String(value).trim();
  if (type === 'number') return s !== '' && Number.isFinite(Number(s)) ? String(Number(s)) : null;
  if (type === 'datetime') {
    const day = s.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})(.*)$/); // the workspace writes dates day first
    const at = bound(day ? `${day[3]}-${day[2].padStart(2, '0')}-${day[1].padStart(2, '0')}${day[4]}` : s);
    return at ? at.replace('Z', '+00:00') : null;
  }
  if (type === 'text') return s;
  const level = { state: 1, district: 2, ward: 3 }[type];
  let b: Rec | undefined = store.list('boundaries', (x) => x.level === level && [x.name, ...x.aliases].some((n: string) => same(n, s))).at(0);
  const path: string[] = [];
  for (; b; b = b.parent ? store.get('boundaries', b.parent) : undefined) path.unshift(b.name);
  return path.length ? path.join(' > ') : null;
}

// ---------------------------------------------------------------- flows and sending

/** End whatever flow a contact is in. */
export function interrupt(store: DataStore, c: Rec): void {
  for (const r of store.list('runs', (x) => x.contact === c.uuid && x.exit_type === null)) {
    const now = stamp();
    store.replace('runs', r.uuid, { ...r, exit_type: 'interrupted', exited_on: now, modified_on: now });
  }
  if (c.flow) saveContact(store, store.get('contacts', c.uuid), { flow: null });
}

export const nextId = (store: DataStore, collection: string, first: number): number =>
  Math.max(first - 1, ...store.list(collection).map((r) => Number(r.id) || 0)) + 1;

/**
 * Who a start or broadcast reaches: the contacts, the members of the groups,
 * and the URNs, creating a contact for a URN nobody has. Each only once.
 */
export function recipients(store: DataStore, to: { contacts: Rec[]; groups: Rec[]; urns: string[] }): Rec[] {
  const all = [
    ...to.contacts,
    ...to.groups.flatMap((g) => live(store, 'contacts').filter((c) => inGroup(store, c, g))),
    ...to.urns.map((u) => contactByUrn(store, u) ?? newContact(store, { urns: [u] })),
  ];
  return [...new Map(all.filter((c) => c.status === 'active').map((c) => [c.uuid, c])).values()];
}

/** Queue one message to a contact. With no phone number to send to, it fails, as it would for real. */
export function queueMessage(store: DataStore, c: Rec, values: Rec): Rec {
  const channel = live(store, 'channels')[0];
  const to = c.urns.find((u: string) => u.startsWith('tel:')) ?? null;
  const uuid = randomUUID();
  const now = stamp();
  return store.create('messages', uuid, {
    uuid, id: nextId(store, 'messages', 4001), contact: c.uuid, urn: to, channel: to ? channel.uuid : null, direction: 'out', type: 'text',
    status: to ? 'queued' : 'failed', segments: [], text: '', labels: [], flow: null, attachments: [], quick_replies: [], broadcast: null,
    archived: false, created_on: now, modified_on: now, sent_on: null, ...values,
  });
}

// ---------------------------------------------------------------- rendering

const pair = (store: DataStore, collection: string, uuid: string | null): Rec | null => {
  const r = uuid ? store.get(collection, uuid) : undefined;
  return r ? { uuid: r.uuid, name: r.deleted_on ? null : r.name } : null;
};
const user = (store: DataStore, email: string | null): Rec | null => {
  const u = email ? store.list('users', (x) => x.email === email).at(0) : undefined;
  return u ? { email: u.email, name: `${u.first_name} ${u.last_name}` } : null;
};
const attachment = (a: string): Rec => ({ content_type: a.slice(0, a.indexOf(':')), url: a.slice(a.indexOf(':') + 1) });
const pick = (r: Rec, ...keys: string[]): Rec => Object.fromEntries(keys.map((k) => [k, r[k]]));

/** Each resource as its read serializer renders it, field for field. */
export const render: Record<string, (store: DataStore, r: Rec, q?: Rec) => Rec> = {
  archives: (_s, r) => ({ ...pick(r, 'type', 'start_date', 'period', 'record_count', 'size', 'hash', 'download_url'), archive_type: r.type }),
  articles: (s, r) => {
    const section = r.section ? s.get('articles', r.section) : undefined;
    return {
      ...pick(r, 'uuid', 'title', 'slug'), section: section ? { uuid: section.uuid, title: section.title } : null,
      ...pick(r, 'description', 'body', 'language', 'status', 'created_on', 'modified_on', 'published_on'),
    };
  },
  boundaries: (s, r) => {
    const parent = r.parent ? s.get('boundaries', r.parent) : undefined;
    return { ...pick(r, 'osm_id', 'name'), parent: parent ? pick(parent, 'osm_id', 'name') : null, ...pick(r, 'level', 'aliases', 'geometry') };
  },
  broadcasts: (s, r) => ({
    ...pick(r, 'uuid', 'status', 'progress', 'urns'),
    contacts: r.contacts.map((u: string) => pair(s, 'contacts', u)), groups: r.groups.map((u: string) => pair(s, 'groups', u)),
    ...pick(r, 'text', 'attachments', 'quick_replies', 'base_language', 'created_on', 'id'),
  }),
  campaigns: (s, r) => ({ ...pick(r, 'uuid', 'name', 'archived'), group: pair(s, 'groups', r.group), created_on: r.created_on }),
  campaign_events: (s, r) => {
    const f = fieldByKey(s, r.relative_to)!;
    return {
      uuid: r.uuid, campaign: pair(s, 'campaigns', r.campaign), relative_to: { key: f.key, name: f.name, label: f.name },
      ...pick(r, 'offset', 'unit', 'delivery_hour'), flow: pair(s, 'flows', r.flow), ...pick(r, 'message', 'created_on'),
    };
  },
  channels: (_s, r) => pick(r, 'uuid', 'name', 'address', 'type', 'country', 'device', 'last_seen', 'created_on'),
  channel_events: (s, r) => ({ ...pick(r, 'id', 'type'), contact: pair(s, 'contacts', r.contact), channel: pair(s, 'channels', r.channel), ...pick(r, 'extra', 'occurred_on', 'created_on') }),
  contacts: (s, r, q = {}) => {
    const gone = !!r.deleted_on;
    const channel = live(s, 'channels')[0];
    const urns = q.expand_urns
      ? r.urns.map((u: string) => ({
          channel: u.startsWith('tel:') ? { uuid: channel.uuid, name: channel.name } : null,
          scheme: u.slice(0, u.indexOf(':')), path: u.slice(u.indexOf(':') + 1), display: null,
        }))
      : r.urns;
    return {
      uuid: r.uuid, name: gone ? null : r.name, status: gone ? null : r.status, language: gone ? null : r.language, urns,
      email: gone ? null : r.email, email_verified_on: gone ? null : r.email_verified_on,
      groups: live(s, 'groups').filter((g) => inGroup(s, r, g)).map((g) => ({ uuid: g.uuid, name: g.name })),
      notes: gone ? [] : r.notes.map((n: Rec) => ({ text: n.text, created_on: n.created_on, created_by: user(s, n.created_by) })),
      fields: gone ? {} : Object.fromEntries(live(s, 'fields').map((f) => [f.key, r.fields[f.key] ?? null])),
      flow: pair(s, 'flows', r.flow), ...pick(r, 'created_on', 'modified_on', 'last_seen_on'),
      blocked: gone ? null : r.status === 'blocked', stopped: gone ? null : r.status === 'stopped',
    };
  },
  fields: (s, r) => ({
    ...pick(r, 'key', 'name', 'type', 'featured', 'priority'),
    usages: {
      flows: live(s, 'flows').filter((f) => f.fields.includes(r.key)).length,
      groups: live(s, 'groups').filter((g) => new RegExp(`\\b${r.key} =`).test(g.query ?? '')).length,
      campaign_events: live(s, 'campaign_events').filter((e) => e.relative_to === r.key).length,
    },
    operator_access: r.operator_access, label: r.name, value_type: r.type === 'number' ? 'numeric' : r.type,
  }),
  flows: (s, r) => {
    const runs = s.list('runs', (x) => x.flow === r.uuid);
    const ended = (how: string): number => runs.filter((x) => x.exit_type === how).length;
    return {
      ...pick(r, 'uuid', 'name', 'type', 'archived', 'labels', 'expires'),
      runs: { active: 0, waiting: runs.filter((x) => x.exit_type === null).length, completed: ended('completed'), expired: ended('expired'), interrupted: ended('interrupted'), failed: ended('failed') },
      ...pick(r, 'results', 'parent_refs', 'created_on', 'modified_on'),
    };
  },
  flow_starts: (s, r) => ({
    uuid: r.uuid, flow: pair(s, 'flows', r.flow), ...pick(r, 'status', 'progress'),
    groups: r.groups.map((u: string) => pair(s, 'groups', u)), contacts: r.contacts.map((u: string) => pair(s, 'contacts', u)),
    ...pick(r, 'params', 'created_on', 'modified_on', 'id'), extra: r.params, ...pick(r, 'restart_participants', 'exclude_active'),
  }),
  globals: (_s, r) => pick(r, 'key', 'name', 'value', 'modified_on'),
  groups: (s, r) => ({
    ...pick(r, 'uuid', 'name', 'query', 'status', 'system'), count: live(s, 'contacts').filter((c) => inGroup(s, c, r)).length,
  }),
  labels: (s, r) => ({ ...pick(r, 'uuid', 'name'), count: live(s, 'messages').filter((m) => m.labels.includes(r.uuid)).length }),
  media: (_s, r) => pick(r, 'uuid', 'content_type', 'url', 'filename', 'size'),
  messages: (s, r) => ({
    uuid: r.uuid, contact: pair(s, 'contacts', r.contact), urn: r.urn, channel: pair(s, 'channels', r.channel),
    ...pick(r, 'direction', 'type', 'status', 'segments', 'archived'), visibility: r.archived ? 'archived' : 'visible', text: r.text,
    labels: r.labels.map((u: string) => pair(s, 'labels', u)).filter(Boolean), flow: pair(s, 'flows', r.flow),
    attachments: r.attachments.map(attachment), ...pick(r, 'quick_replies', 'created_on', 'sent_on', 'modified_on'),
    media: r.attachments[0] ?? null, ...pick(r, 'id', 'broadcast'),
  }),
  resthooks: (_s, r) => pick(r, 'resthook', 'modified_on', 'created_on'),
  resthook_events: (_s, r) => pick(r, 'resthook', 'data', 'created_on'),
  resthook_subscribers: (_s, r) => pick(r, 'id', 'resthook', 'target_url', 'created_on'),
  runs: (s, r, q = {}) => {
    const u = s.get('contacts', r.contact)?.urns[0] ?? null;
    return {
      uuid: r.uuid, flow: pair(s, 'flows', r.flow), contact: { ...pair(s, 'contacts', r.contact), urn: u, urn_display: u ? display(u) : null },
      start: r.start ? { uuid: r.start } : null, responded: r.responded, path: q.no_path ? null : r.path,
      ...pick(r, 'values', 'created_on', 'modified_on', 'exited_on', 'exit_type', 'id'),
    };
  },
  tickets: (s, r) => ({
    uuid: r.uuid, contact: pair(s, 'contacts', r.contact), status: r.status, topic: pair(s, 'topics', r.topic), body: null,
    assignee: user(s, r.assignee), opened_on: r.opened_on, opened_by: user(s, r.opened_by), opened_in: pair(s, 'flows', r.opened_in),
    ...pick(r, 'modified_on', 'closed_on'),
  }),
  topics: (s, r) => {
    const count = (status: string): number => s.list('tickets', (t) => t.topic === r.uuid && t.status === status).length;
    return { ...pick(r, 'uuid', 'name'), counts: { open: count('open'), closed: count('closed') }, ...pick(r, 'system', 'created_on') };
  },
  users: (_s, r) => ({ uuid: r.uuid, name: `${r.first_name} ${r.last_name}`, ...pick(r, 'email', 'role', 'team', 'created_on', 'avatar', 'first_name', 'last_name') }),
};

/** A field by key, including the two every contact has that aren't custom fields. */
export const fieldByKey = (store: DataStore, key: unknown): Rec | undefined =>
  ({ created_on: { key: 'created_on', name: 'Created On' }, last_seen_on: { key: 'last_seen_on', name: 'Last Seen On' } } as Record<string, Rec>)[String(key)] ??
  live(store, 'fields').find((f) => f.key === key);
