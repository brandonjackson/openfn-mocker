import type { Couch, Doc } from './couch.js';

/**
 * CHT's rules for contacts and reports, from cht-core's shared libraries
 * (shared-libs/cht-datasource, contact-types-utils, lineage, summaries). The
 * messages are the server's own.
 */

/** An error the CHT API answers: plain text, unless the client asks only for JSON. */
export class ApiError extends Error {
  constructor(readonly status: number, message: string, readonly details?: unknown, readonly translation?: Doc) {
    super(message);
  }
}
const invalid = (message: string) => new ApiError(400, message);
const notFound = (message: string) => new ApiError(404, message);

const blank = (v: unknown) => typeof v !== 'string' || !v.trim();
const required = (data: Doc, name: string) => {
  if (blank(data[name])) throw invalid(`The [${name}] field must have a [string] value.`);
};
const optional = (data: Doc, name: string) => {
  if (name in data && typeof data[name] !== 'string') throw invalid(`The [${name}] field must have the type [string].`);
};
const unset = (data: Doc, name: string) => {
  if (data[name] !== undefined && data[name] !== null) throw invalid(`The [${name}] field must not be set.`);
};
const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{3})?(Z|[+-]\d{2}:?\d{2})?$/;
const reportedDate = (value: unknown): number => {
  if (!value) return Date.now();
  if (typeof value === 'number' ? !Number.isInteger(value) : typeof value !== 'string' || !ISO.test(value)) {
    throw invalid("Invalid reported_date. Expected format to be 'YYYY-MM-DDTHH:mm:ssZ', 'YYYY-MM-DDTHH:mm:ss.SSSZ', or a Unix epoch.");
  }
  return new Date(value as string | number).getTime();
};

export class Model {
  constructor(private readonly couch: Couch) {}

  settings(): Doc {
    return this.couch.find('settings')?.settings ?? {};
  }

  // --- contact types ---
  private types(): Doc[] {
    return this.settings().contact_types ?? [];
  }
  private type(id: unknown): Doc | undefined {
    return this.types().find((t) => t.id === id);
  }
  typeId(doc?: Doc | null): string | undefined {
    return doc ? (doc.type === 'contact' ? doc.contact_type : doc.type) : undefined;
  }
  isPerson(doc?: Doc | null): boolean {
    const id = this.typeId(doc);
    return id === 'person' || !!this.type(id)?.person;
  }
  isPlace(doc?: Doc | null): boolean {
    const type = this.type(this.typeId(doc));
    return !!type && !type.person && type.id !== 'person';
  }
  isContact(doc?: Doc | null): boolean {
    return this.isPlace(doc) || this.isPerson(doc);
  }
  isReport(doc?: Doc | null): boolean {
    return doc?.type === 'data_record' && !blank(doc.form);
  }

  // --- lineage ---
  /** A reference to a contact: its id and its ancestors' ids, nothing else. */
  minify(contact?: Doc): Doc | undefined {
    if (!contact?._id) return undefined;
    const parent = this.minify(contact.parent);
    return { _id: contact._id, ...(parent ? { parent } : {}) };
  }
  hasParent(doc: Doc | undefined, id: string): boolean {
    for (let p = doc; p; p = p.parent) if (p._id === id) return true;
    return false;
  }
  /** The contact with every ancestor, and each place's primary contact, in full. */
  private withParents(id: string, seen: string[] = []): Doc {
    const doc = this.couch.find(id);
    if (!doc) return { _id: id };
    const out = structuredClone(doc);
    if (out.contact?._id) out.contact = structuredClone(this.couch.find(out.contact._id) ?? out.contact);
    if (out.parent?._id && !seen.includes(out.parent._id)) out.parent = this.withParents(out.parent._id, [...seen, id]);
    return out;
  }
  hydrate(doc: Doc): Doc {
    if (this.isContact(doc)) return this.withParents(doc._id);
    if (!this.isReport(doc)) return doc;
    const out = structuredClone(doc);
    if (out.contact?._id) out.contact = this.withParents(out.contact._id);
    for (const [key, ref] of [
      ['patient', doc.fields?.patient_id || doc.fields?.patient_uuid || doc.patient_id],
      ['place', doc.fields?.place_id || doc.place_id],
    ] as const) {
      const subject = ref && (this.couch.find(ref) ?? this.couch.all((d) => d.patient_id === ref || d.place_id === ref).find((d) => this.isContact(d)));
      if (subject) out[key] = this.withParents(subject._id);
    }
    return out;
  }
  private lineage(contact?: Doc): string[] {
    const out: string[] = [];
    for (let p = contact; p; p = p.parent) if (p._id) out.push(p._id);
    return out;
  }

  // --- reading ---
  /** One page: `cursor` is the offset of the next, null once a page comes back short. */
  page<T>(rows: T[], query: Doc, fallback: number): { data: T[]; cursor: string | null } {
    const limit = query.limit === undefined ? fallback : Number(query.limit);
    if (!Number.isInteger(limit) || limit <= 0) throw invalid(`The limit must be a positive integer: [${JSON.stringify(query.limit)}].`);
    const skip = Number(query.cursor ?? 0);
    if (query.cursor === '' || !Number.isInteger(skip) || skip < 0) {
      throw invalid(`The cursor must be a string or null for first page: [${JSON.stringify(query.cursor)}].`);
    }
    const data = rows.slice(skip, skip + limit);
    return { data, cursor: data.length < limit ? null : String(skip + limit) };
  }
  get(kind: 'Person' | 'Place' | 'Contact' | 'Report', id: string, withLineage: boolean): Doc {
    const doc = this.couch.find(id);
    const ok = kind === 'Person' ? this.isPerson(doc) : kind === 'Place' ? this.isPlace(doc) : kind === 'Contact' ? this.isContact(doc) : this.isReport(doc);
    if (!doc || !ok) throw notFound(`${kind} not found`);
    return withLineage ? this.hydrate(doc) : doc;
  }
  byType(type: unknown, kind: 'person' | 'place' | 'contact'): Doc[] {
    if (blank(type)) throw invalid(`Invalid contact type [${JSON.stringify(type)}].`);
    const found = this.type(type);
    if (!found || (kind !== 'contact' && !!found.person !== (kind === 'person'))) throw invalid(`Invalid contact type [${type}].`);
    return this.couch.all((d) => this.isContact(d) && this.typeId(d) === type);
  }
  byIds(ids: unknown, check: (d?: Doc) => boolean): Doc[] {
    const list = (Array.isArray(ids) ? ids : String(ids).split(',')).filter(Boolean);
    if (!list.length) throw invalid(`Invalid ids [${JSON.stringify(ids)}].`);
    return list.map((id) => this.couch.find(String(id))).filter((d): d is Doc => !!d && check(d));
  }
  byPhones(phone: unknown): Doc[] {
    const list = (Array.isArray(phone) ? phone : String(phone).split(',')).filter(Boolean);
    return [...new Set(list)].flatMap((p) => this.couch.all((d) => d.phone === p && this.isContact(d)));
  }
  /** Freetext search: a word prefix in any field, or an exact `field:value`. */
  freetext(docs: Doc[], term: unknown): Doc[] {
    if (typeof term !== 'string' || term.length < 3 || (!term.includes(':') && /\s/.test(term))) {
      throw invalid(`Invalid freetext [${JSON.stringify({ freetext: term })}].`);
    }
    const wanted = term.trim().toLowerCase();
    const leaves = (v: any, key = ''): [string, string][] =>
      v && typeof v === 'object' ? Object.entries(v).flatMap(([k, x]) => leaves(x, k)) : typeof v === 'string' || typeof v === 'number' ? [[key, String(v).toLowerCase()]] : [];
    return docs.filter((d) => {
      const { _id, _rev, type, parent, contact, ...content } = d;
      return leaves(content).some(([k, v]) => `${k.toLowerCase()}:${v}` === wanted || v.split(/\s+/).some((w) => w.startsWith(wanted)));
    });
  }
  summary(doc: Doc): Doc {
    const drop = (o: Doc) => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined));
    if (!this.isReport(doc)) {
      return drop({
        _id: doc._id, _rev: doc._rev, name: doc.name || doc.phone, phone: doc.phone, type: doc.type, contact_type: doc.contact_type,
        contact: doc.contact?._id, lineage: this.lineage(doc.parent), date_of_death: doc.date_of_death, muted: doc.muted,
      });
    }
    const f = doc.fields ?? {};
    const reference = doc.patient_id || f.patient_id || f.patient_uuid || doc.place_id || f.place_id;
    const subject = drop({ name: f.patient_name, value: reference || f.patient_name, type: reference ? 'reference' : f.patient_name ? 'name' : undefined });
    return drop({
      _id: doc._id, _rev: doc._rev, from: doc.from || doc.sent_by, phone: doc.contact?.phone, form: doc.form, read: doc.read,
      valid: !doc.errors?.length, verified: doc.verified, reported_date: doc.reported_date, contact: doc.contact?._id,
      lineage: this.lineage(doc.contact?.parent), subject, case_id: doc.case_id || f.case_id,
    });
  }

  // --- writing ---
  private save(doc: Doc): Doc {
    const { id, rev } = this.couch.put(doc);
    const { _id, _rev, ...content } = doc;
    return { ...content, _id: id, _rev: rev };
  }
  private contactInput(input: Doc): Doc {
    required(input, 'type');
    required(input, 'name');
    const reported_date = reportedDate(input.reported_date);
    unset(input, '_id');
    unset(input, '_rev');
    return { reported_date };
  }
  private typed(type: string): Doc {
    return this.type(type) ? { contact_type: type, type: 'contact' } : { type };
  }
  private assertParent(type: string, allowed: string[], parent: Doc) {
    const id = this.typeId(parent);
    if (!id || !allowed.includes(id)) throw invalid(`Parent contact of type [${id}] is not allowed for type [${type}].`);
  }
  createPerson(input: Doc): Doc {
    const dates = this.contactInput(input);
    required(input, 'parent');
    for (const f of ['phone', 'patient_id', 'sex']) optional(input, f);
    if (input.date_of_birth && Number.isNaN(Date.parse(input.date_of_birth))) throw invalid('The [date_of_birth] field must have a [date] value.');
    if (input.type !== 'person' && !this.type(input.type)?.person) throw invalid(`[${input.type}] is not a valid person type.`);
    const parent = this.couch.find(input.parent);
    if (!parent) throw invalid(`Parent contact [${input.parent}] not found.`);
    this.assertParent(input.type, this.type(input.type)?.parents ?? ['district_hospital', 'health_center', 'clinic'], parent);
    return this.save({ ...input, ...this.typed(input.type), parent: this.minify(parent), ...dates });
  }
  createPlace(input: Doc): Doc {
    const dates = this.contactInput(input);
    for (const f of ['parent', 'contact', 'place_id']) optional(input, f);
    const type = this.type(input.type);
    if (!type || type.person) throw invalid(`[${input.type}] is not a valid place type.`);
    const contact = input.contact ? this.couch.find(input.contact) : undefined;
    if (input.contact && !this.isContact(contact)) throw invalid(`Primary contact [${input.contact}] not found.`);
    if (input.parent && !type.parents) throw invalid(`Place type [${type.id}] does not support having a parent contact.`);
    if (!input.parent && type.parents) throw invalid(`Place type [${type.id}] requires a parent contact.`);
    const parent = input.parent ? this.couch.find(input.parent) : undefined;
    if (input.parent) {
      if (!parent || !this.isPlace(parent)) throw invalid(`Parent contact [${input.parent}] not found.`);
      this.assertParent(type.id, type.parents, parent);
    }
    const { parent: _p, contact: _c, ...rest } = input;
    return this.save({
      ...rest, ...this.typed(input.type), ...(parent ? { parent: this.minify(parent) } : {}), ...(contact ? { contact: this.minify(contact) } : {}), ...dates,
    });
  }
  createReport(input: Doc): Doc {
    required(input, 'form');
    const reported_date = reportedDate(input.reported_date);
    required(input, 'contact');
    unset(input, '_id');
    unset(input, '_rev');
    if (input.type && input.type !== 'data_record') throw invalid('Report type must be "data_record".');
    this.assertForm(input.form);
    const contact = this.couch.find(input.contact);
    if (!this.isContact(contact)) throw invalid(`Contact [${input.contact}] not found.`);
    return this.save({ ...input, contact: this.minify(contact), reported_date, type: 'data_record' });
  }
  private assertForm(form: string) {
    if (!this.couch.find(`form:${form}`)) throw invalid(`Invalid form value [${form}].`);
  }

  /** PUT person, place or report: the whole record, with its read-only fields as they were. */
  update(kind: 'Person' | 'Place' | 'Report', id: string, body: Doc): Doc {
    const updated: Doc = { ...body, _id: id };
    const valid = !blank(updated._rev) && (kind === 'Person' ? this.isPerson(updated) : kind === 'Place' ? this.isPlace(updated) : this.isReport(updated));
    if (!valid) throw invalid(`Valid _id, _rev, ${kind === 'Report' ? 'form, ' : ''}and type fields must be provided.`);
    const original = this.couch.find(id);
    if (!original || !(kind === 'Person' ? this.isPerson(original) : kind === 'Place' ? this.isPlace(original) : this.isReport(original))) {
      throw notFound(`${kind} record [${id}] not found.`);
    }
    const frozen = kind === 'Report' ? ['_rev', 'reported_date'] : ['_rev', 'reported_date', 'type', 'contact_type'];
    if (kind !== 'Person') {
      const contact = this.updatedContact(original, updated);
      if (contact) updated.contact = contact;
      else delete updated.contact;
      if (kind === 'Report' && original.contact && !contact) throw invalid('A contact must be provided.');
    }
    const changed = frozen.filter((k) => original[k] !== updated[k]);
    if (changed.length) throw invalid(`The [${changed}] fields must not be changed.`);
    if (kind === 'Report') {
      if (original.form !== updated.form) this.assertForm(updated.form);
    } else {
      if (original.name) required(updated, 'name');
      if (JSON.stringify(this.lineage(original.parent)) !== JSON.stringify(this.lineage(updated.parent))) throw invalid('Parent lineage does not match.');
    }
    const { patient, place, ...content } = updated;
    const { rev } = this.couch.put({
      ...(kind === 'Report' ? content : updated),
      ...(updated.parent ? { parent: this.minify(updated.parent) } : {}),
      ...(updated.contact ? { contact: this.minify(updated.contact) } : {}),
    });
    return { ...updated, _rev: rev };
  }
  private updatedContact(original: Doc, updated: Doc): Doc | undefined {
    if (!updated.contact) return undefined;
    if (JSON.stringify(original.contact) === JSON.stringify(updated.contact)) return original.contact;
    const id = typeof updated.contact === 'string' ? updated.contact : updated.contact._id;
    const contact = this.couch.find(id);
    if (!contact || !this.isContact(contact)) throw invalid(`No valid contact found for [${id}].`);
    if (typeof updated.contact === 'string') return this.minify(contact);
    if (JSON.stringify(this.lineage(contact)) !== JSON.stringify(this.lineage(updated.contact))) {
      throw invalid('The given contact lineage does not match the current lineage for that contact.');
    }
    return updated.contact;
  }
}
