import { createHash, randomUUID } from 'node:crypto';
import type { DataStore } from '../../store.js';

/**
 * The part of CouchDB a CHT server exposes at /medic: documents with revisions,
 * the changes feed, `_all_docs`, selectors, and the `medic-client` views CHT
 * ships. Documents live in the store's `docs` collection as they go over the
 * wire; `changes` holds one row per document, as a real feed does.
 */

export type Doc = Record<string, any>;

/** An error CouchDB answers itself, as `{ error, reason }`. */
export class CouchError extends Error {
  constructor(readonly status: number, readonly error: string, readonly reason: string) {
    super(reason);
  }
}
const conflict = () => new CouchError(409, 'conflict', 'Document update conflict.');
const missing = (reason = 'missing') => new CouchError(404, 'not_found', reason);

/** A CouchDB revision: generation, then an md5 of the content. */
export function rev(n = 1, content = ''): string {
  return `${n}-${createHash('md5').update(content).digest('hex')}`;
}
/** An update sequence: a number, then the opaque shard state clients must not parse. */
const seqId = (n: number) => `${n}-g1AAAACbeJzLYWBgYMpgTmEQTM4vTc5ISXIwNDLXMwBCwxygFFMiQ1JoaGhIFgA`;
const seqNumber = (since: unknown, last: number) => (since === 'now' ? last : Number.parseInt(String(since ?? 0), 10) || 0);

/** CouchDB's collation: null, false, true, numbers, strings, arrays, objects. */
export function collate(a: any, b: any): number {
  const rank = (v: any) =>
    v === undefined || v === null ? 0 : v === false ? 1 : v === true ? 2 : typeof v === 'number' ? 3 : typeof v === 'string' ? 4 : Array.isArray(v) ? 5 : 6;
  const [ra, rb] = [rank(a), rank(b)];
  if (ra !== rb) return ra - rb;
  if (ra === 3) return a - b;
  if (ra === 4) return a < b ? -1 : a > b ? 1 : 0;
  if (ra < 5) return 0;
  const [xs, ys] = ra === 5 ? [a, b] : [Object.entries(a), Object.entries(b)];
  for (let i = 0; i < Math.min(xs.length, ys.length); i++) {
    const c = collate(xs[i], ys[i]);
    if (c) return c;
  }
  return xs.length - ys.length;
}

/** A query parameter CouchDB reads as JSON; a job may also send it in a POST body. */
function json(value: unknown): any {
  if (typeof value !== 'string') return value;
  try {
    return JSON.parse(value);
  } catch {
    throw new CouchError(400, 'bad_request', 'invalid UTF-8 JSON');
  }
}
const flag = (value: unknown) => value === true || value === 'true';
const count = (value: unknown): number | undefined => {
  if (value === undefined) return undefined;
  const n = Number(value);
  if (!Number.isInteger(n) || n < 0) throw new CouchError(400, 'query_parse_error', `Invalid value for integer: ${JSON.stringify(value)}`);
  return n;
};

// The design-document views CHT ships (ddocs/medic-db/medic-client/views), by name.
const CONTACT_TYPES = ['district_hospital', 'health_center', 'clinic', 'person'];
type Emit = (key: any, value?: any) => void;
const isReport = (d: Doc) => d.type === 'data_record' && d.form;
const contactType = (d: Doc) => (d.type === 'contact' ? d.contact_type : d.type);
const isContactDoc = (d: Doc) => d.type === 'contact' || CONTACT_TYPES.includes(d.type);
const typeOrder = (type: string) => (CONTACT_TYPES.includes(type) ? CONTACT_TYPES.indexOf(type) : type);

const VIEWS: Record<string, { map: (doc: Doc, emit: Emit) => void; reduce?: '_count' }> = {
  contacts_by_type: {
    reduce: '_count',
    map: (d, emit) => {
      if (isContactDoc(d)) emit([contactType(d)], `${!!d.date_of_death} ${!!d.muted} ${typeOrder(contactType(d))} ${d.name && d.name.toLowerCase()}`);
    },
  },
  contacts_by_phone: { map: (d, emit) => void (d.phone && isContactDoc(d) && emit(d.phone)) },
  contacts_by_parent: { map: (d, emit) => void (isContactDoc(d) && d.parent?._id && emit([d.parent._id, contactType(d)])) },
  contacts_by_place: {
    map: (d, emit) => {
      if (!isContactDoc(d)) return;
      for (let p = d.parent; p; p = p.parent) if (p._id) emit([p._id], `${typeOrder(contactType(d))} ${d.name && d.name.toLowerCase()}`);
    },
  },
  reports_by_form: { reduce: '_count', map: (d, emit) => void (isReport(d) && emit([d.form], d.reported_date)) },
  reports_by_date: { map: (d, emit) => void (isReport(d) && emit([d.reported_date], d.reported_date)) },
  reports_by_subject: {
    map: (d, emit) => {
      if (!isReport(d)) return;
      for (const f of ['patient_id', 'place_id', 'case_id']) if (d[f]) emit(String(d[f]), d.reported_date);
      for (const f of ['patient_id', 'place_id', 'case_id', 'patient_uuid', 'place_uuid']) if (d.fields?.[f]) emit(String(d.fields[f]), d.reported_date);
    },
  },
  doc_by_type: { map: (d, emit) => void (['form', 'user-settings'].includes(d.type) && emit([d.type])) },
  data_records_by_type: { reduce: '_count', map: (d, emit) => void (d.type === 'data_record' && emit(d.form ? 'report' : 'message')) },
};

/** Whether a document satisfies a Mango selector. */
function matches(doc: any, selector: Record<string, any>): boolean {
  const at = (path: string) => path.split('.').reduce((v, k) => (v === undefined || v === null ? undefined : v[k]), doc);
  const test = (value: any, cond: any): boolean => {
    if (cond === null || typeof cond !== 'object' || Array.isArray(cond)) return value !== undefined && collate(value, cond) === 0;
    const entries = Object.entries(cond);
    if (!entries.some(([k]) => k.startsWith('$'))) return matches(value ?? {}, cond);
    return entries.every(([op, arg]: [string, any]) => {
      switch (op) {
        case '$eq': return value !== undefined && collate(value, arg) === 0;
        case '$ne': return value !== undefined && collate(value, arg) !== 0;
        case '$gt': return value !== undefined && collate(value, arg) > 0;
        case '$gte': return value !== undefined && collate(value, arg) >= 0;
        case '$lt': return value !== undefined && collate(value, arg) < 0;
        case '$lte': return value !== undefined && collate(value, arg) <= 0;
        case '$in': return value !== undefined && (arg as any[]).some((x) => collate(value, x) === 0);
        case '$nin': return value !== undefined && !(arg as any[]).some((x) => collate(value, x) === 0);
        case '$exists': return (value !== undefined) === arg;
        case '$regex': return typeof value === 'string' && new RegExp(arg).test(value);
        case '$not': return !test(value, arg);
        case '$or': return (arg as any[]).some((x) => test(value, x));
        case '$and': return (arg as any[]).every((x) => test(value, x));
        case '$elemMatch': return Array.isArray(value) && value.some((x) => (x && typeof x === 'object' ? matches(x, arg) : test(x, arg)));
        default: throw new CouchError(400, 'invalid_operator', `Invalid operator: ${op}`);
      }
    });
  };
  return Object.entries(selector).every(([key, cond]) => {
    if (key === '$and') return (cond as any[]).every((s) => matches(doc, s));
    if (key === '$or') return (cond as any[]).some((s) => matches(doc, s));
    if (key === '$nor') return !(cond as any[]).some((s) => matches(doc, s));
    if (key === '$not') return !matches(doc, cond);
    if (key.startsWith('$')) throw new CouchError(400, 'invalid_operator', `Invalid operator: ${key}`);
    return test(at(key), cond);
  });
}

export class Couch {
  constructor(private readonly store: DataStore) {}

  /** The current document, or undefined when it never existed or was deleted. */
  find(id: string): Doc | undefined {
    return this.store.get('docs', id);
  }
  get(id: string): Doc {
    const doc = this.find(id);
    if (!doc) throw missing(this.store.get('changes', id)?.deleted ? 'deleted' : 'missing');
    return doc;
  }
  all(filter?: (d: Doc) => boolean): Doc[] {
    return this.store.list('docs', filter).sort((a, b) => collate(a._id, b._id));
  }

  /** Write a document, refusing one whose `_rev` is not the current one. */
  put(input: Doc): { ok: true; id: string; rev: string } {
    const id = typeof input._id === 'string' && input._id ? input._id : randomUUID();
    const existing = this.find(id);
    if (existing ? input._rev !== existing._rev : input._rev && !this.store.get('changes', id)?.deleted) throw conflict();
    const last = existing?._rev ?? this.store.get('changes', id)?.changes[0].rev;
    const { _rev, ...content } = input;
    const next = rev((Number.parseInt(last ?? '0', 10) || 0) + 1, JSON.stringify(content));
    if (input._deleted) this.store.destroy('docs', id);
    else this.store.replace('docs', id, { ...content, _id: id, _rev: next });
    // A document has one row in the feed, at its latest change.
    const seq = Math.max(0, ...this.store.list('changes').map((c) => c.seq)) + 1;
    this.store.destroy('changes', id);
    this.store.create('changes', id, { seq, id, changes: [{ rev: next }], ...(input._deleted ? { deleted: true } : {}) });
    return { ok: true, id, rev: next };
  }
  remove(id: string, revision?: string) {
    this.get(id);
    return this.put({ _id: id, _rev: revision, _deleted: true });
  }

  info(): Doc {
    const changes = this.store.list('changes');
    const last = Math.max(0, ...changes.map((c) => c.seq));
    const size = JSON.stringify(this.all()).length;
    return {
      instance_start_time: '1710000000',
      db_name: 'medic',
      purge_seq: '0-g1AAAABXeJzLYWBgYMpgTmEQTM4vTc5ISXIwNDLXMwBCwxyQVB4LkGRoAFL_gSArkQGP2kSGpHqIoiwAtOgYRA',
      update_seq: seqId(last),
      sizes: { file: size * 2, external: size, active: size },
      props: {},
      doc_del_count: changes.filter((c) => c.deleted).length,
      doc_count: this.store.count('docs'),
      disk_format_version: 8,
      compact_running: false,
      cluster: { q: 8, n: 1, w: 1, r: 1 },
    };
  }

  /** Options CouchDB takes from the query string (JSON values) or a POST body. */
  private select(rows: { id?: string; key: any; value: any }[], q: Doc) {
    const start = json(q.startkey ?? q.start_key);
    const end = json(q.endkey ?? q.end_key);
    const sign = flag(q.descending) ? -1 : 1;
    const inclusive = q.inclusive_end === undefined || flag(q.inclusive_end);
    let out = [...rows].sort((a, b) => sign * (collate(a.key, b.key) || collate(a.id, b.id)));
    if (q.key !== undefined) out = out.filter((r) => collate(r.key, json(q.key)) === 0);
    if (start !== undefined) out = out.filter((r) => sign * collate(r.key, start) >= 0);
    if (end !== undefined) out = out.filter((r) => (inclusive ? sign * collate(r.key, end) <= 0 : sign * collate(r.key, end) < 0));
    if (q.keys !== undefined) out = (json(q.keys) as any[]).flatMap((k) => out.filter((r) => collate(r.key, k) === 0));
    return out;
  }
  private window<T>(rows: T[], q: Doc): T[] {
    const skip = count(q.skip) ?? 0;
    const limit = count(q.limit);
    return rows.slice(skip, limit === undefined ? undefined : skip + limit);
  }

  allDocs(q: Doc): Doc {
    const include = flag(q.include_docs);
    const row = (d: Doc) => ({ id: d._id, key: d._id, value: { rev: d._rev }, ...(include ? { doc: this.wire(d) } : {}) });
    const total = this.store.count('docs');
    if (q.keys !== undefined) {
      const rows = (json(q.keys) as string[]).map((key) => {
        const doc = this.find(key);
        if (doc) return row(doc);
        const change = this.store.get('changes', key);
        return change?.deleted
          ? { id: key, key, value: { rev: change.changes[0].rev, deleted: true }, ...(include ? { doc: null } : {}) }
          : { key, error: 'not_found' };
      });
      return { total_rows: total, rows: this.window(rows, q) };
    }
    const found = this.select(this.all().map(row), q);
    return { total_rows: total, offset: count(q.skip) ?? 0, rows: this.window(found, q) };
  }

  /** Query one of CHT's views, or undefined if this design document has no such view. */
  view(ddoc: string, name: string, q: Doc): Doc {
    const view = ddoc === 'medic-client' ? VIEWS[name] : undefined;
    if (!view) throw missing(ddoc === 'medic-client' ? 'missing_named_view' : 'missing');
    const all: { id: string; key: any; value: any }[] = [];
    for (const d of this.all()) view.map(d, (key, value) => all.push({ id: d._id, key, value: value ?? null }));
    const rows = this.select(all, q);
    const reduce = q.reduce === undefined ? !!view.reduce : flag(q.reduce);
    if (reduce) {
      if (!view.reduce) throw new CouchError(400, 'query_parse_error', 'Reduce is invalid for map-only views.');
      if (flag(q.include_docs)) throw new CouchError(400, 'query_parse_error', '`include_docs` is invalid for reduce');
      if (!flag(q.group)) return { rows: rows.length ? [{ key: null, value: rows.length }] : [] };
      const groups: { key: any; value: number }[] = [];
      for (const r of rows) {
        const g = groups.find((x) => collate(x.key, r.key) === 0);
        if (g) g.value++;
        else groups.push({ key: r.key, value: 1 });
      }
      return { rows: this.window(groups, q) };
    }
    const page = this.window(rows, q);
    return {
      total_rows: all.length,
      offset: count(q.skip) ?? 0,
      rows: flag(q.include_docs) ? page.map((r) => ({ ...r, doc: this.wire(this.get(r.id!)) })) : page,
    };
  }

  changes(q: Doc, body: Doc = {}): Doc {
    const rows = this.store.list('changes');
    const last = Math.max(0, ...rows.map((r) => r.seq));
    const since = seqNumber(q['last-event-id'] ?? q.since, last);
    let found = rows.filter((r) => r.seq > since);
    if (q.filter === '_doc_ids') {
      const ids = body.doc_ids ?? json(q.doc_ids) ?? [];
      found = found.filter((r) => ids.includes(r.id));
    } else if (q.filter === '_selector') {
      found = found.filter((r) => matches(this.find(r.id) ?? { _id: r.id }, body.selector ?? {}));
    } else if (q.filter) {
      throw missing(`missing json key: ${q.filter}`);
    }
    if (flag(q.descending)) found = [...found].reverse();
    const limit = count(q.limit);
    const page = limit === undefined ? found : found.slice(0, Math.max(1, limit));
    const rest = found.length - page.length;
    return {
      results: page.map(({ seq, ...r }) => ({
        seq: seqId(seq),
        ...r,
        ...(flag(q.include_docs) ? { doc: r.deleted ? { _id: r.id, _rev: r.changes[0].rev, _deleted: true } : this.wire(this.get(r.id)) } : {}),
      })),
      last_seq: seqId(rest ? page[page.length - 1].seq : last),
      pending: rest,
    };
  }

  /** Mango: a selector over the database, 25 documents at a time. */
  mango(body: Doc): Doc {
    if (!body.selector || typeof body.selector !== 'object') throw new CouchError(400, 'missing_required_key', 'Missing required key: selector');
    const sort = (body.sort ?? []).map((s: any) => (typeof s === 'string' ? [s, 'asc'] : Object.entries(s)[0]));
    if (sort.some(([field]: [string]) => field !== '_id')) {
      throw new CouchError(400, 'no_usable_index', 'No index exists for this sort, try indexing by the sort fields.');
    }
    const found = this.all((d) => !d._id.startsWith('_design/') && matches(d, body.selector));
    if (sort[0]?.[1] === 'desc') found.reverse();
    const skip = (count(body.skip) ?? 0) + (Number.parseInt(String(body.bookmark ?? ''), 10) || 0);
    const page = found.slice(skip, skip + (count(body.limit) ?? 25));
    const pick = (d: Doc) => {
      if (!Array.isArray(body.fields)) return this.wire(d);
      const out: Doc = {};
      for (const f of body.fields as string[]) {
        const keys = f.split('.');
        const leaf = keys.pop()!;
        const value = keys.reduce((v: any, k) => v?.[k], d)?.[leaf];
        if (value === undefined) continue;
        let at = out;
        for (const k of keys) at = at[k] ??= {};
        at[leaf] = value;
      }
      return out;
    };
    return {
      docs: page.map(pick),
      bookmark: page.length ? `${skip + page.length}` : 'nil',
      warning: 'No matching index found, create an index to optimize query time.',
    };
  }

  /** The document as CouchDB sends it: attachments as stubs. */
  wire(doc: Doc): Doc {
    const files = this.store.list('attachments', (a) => a.docId === doc._id);
    if (!files.length) return doc;
    return { ...doc, _attachments: Object.fromEntries(files.map((a) => [a.name, stub(a)])) };
  }
  attachment(id: string, name: string): { content_type: string; data: Buffer } {
    this.get(id);
    const found = this.store.get('attachments', `${id}/${name}`);
    if (!found) throw missing('Document is missing attachment');
    return { content_type: found.content_type, data: Buffer.from(found.data, 'base64') };
  }
  attach(id: string, name: string, contentType: string, data: Buffer, revision?: string) {
    const doc = this.find(id);
    const ack = this.put({ ...(doc ?? {}), _id: id, _rev: revision });
    this.store.replace('attachments', `${id}/${name}`, {
      docId: id, name, content_type: contentType, data: data.toString('base64'), revpos: Number.parseInt(ack.rev, 10),
    });
    return ack;
  }
}

function stub(a: Doc): Doc {
  const bytes = Buffer.from(a.data, 'base64');
  return {
    content_type: a.content_type,
    revpos: a.revpos,
    digest: `md5-${createHash('md5').update(bytes).digest('base64')}`,
    length: bytes.length,
    stub: true,
  };
}
