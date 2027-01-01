import { randomUUID } from 'node:crypto';
import type { DataStore } from '../../store.js';

/**
 * Primero's rules, read from its source (primeroIMS/primero fa34a17): what a form
 * lets through, how a list filters, and what each object looks like on the wire.
 *
 * A record's fields sit flat on the object, beside `id` and `enabled`. A write is
 * cut down to the fields of the record type's forms first (anything else is
 * dropped without an error) and only then checked, field by field.
 */

export type Rec = Record<string, any>;

/** An error Primero answers as `{ errors: [{ status, resource, message, detail }] }`. */
export class Problem extends Error {
  constructor(readonly status: number, readonly text: string | string[], readonly detail?: string | string[]) {
    super(String(text));
  }
}
export const notFound = (model: string, id: unknown) => new Problem(404, 'Not Found', `Couldn't find ${model} with 'id'=${id}`);
/** ActiveRecord::RecordInvalid: the messages for one attribute. */
export const invalid = (field: string, ...messages: string[]) => new Problem(422, messages, field);

export const now = (): string => new Date().toISOString();
export const today = (): string => now().slice(0, 10);
export const addDays = (n: number): string => new Date(Date.now() + n * 864e5).toISOString().slice(0, 10);

/** Record types by URL segment: the API's own name, the Rails model, the ids a create mints. */
export const TYPES: Record<string, { name: string; model: string; long: string; display: string; text: string[]; ids: string[] }> = {
  cases: {
    name: 'case', model: 'Child', long: 'case_id', display: 'case_id_display', text: ['name', 'name_first', 'name_middle', 'name_last', 'name_nickname'],
    ids: ['unique_identifier', 'short_id', 'case_id_display', 'case_id', 'national_id_no', 'unhcr_individual_no', 'other_id_no', 'registry_no', 'family_number'],
  },
  incidents: { name: 'incident', model: 'Incident', long: 'incident_id', display: 'incident_code', text: ['description'], ids: ['unique_identifier', 'short_id', 'incident_id', 'incident_code'] },
  tracing_requests: { name: 'tracing_request', model: 'TracingRequest', long: 'tracing_request_id', display: 'short_id', text: ['relation_name'], ids: ['unique_identifier', 'short_id', 'tracing_request_id'] },
  registry_records: { name: 'registry_record', model: 'RegistryRecord', long: 'registry_id', display: 'registry_id_display', text: ['name'], ids: ['unique_identifier', 'short_id', 'registry_id', 'registry_id_display', 'registry_no'] },
  families: { name: 'family', model: 'Family', long: 'family_id', display: 'family_id_display', text: ['family_name'], ids: ['unique_identifier', 'short_id', 'family_id', 'family_id_display', 'family_number'] },
};

/** Fields the server keeps itself: readable and searchable, never written by a client. */
const SYSTEM_FIELDS = [
  'short_id', 'created_at', 'created_by', 'created_organization', 'last_updated_at', 'last_updated_by', 'owned_by', 'owned_by_agency_id', 'owned_by_groups',
  'associated_user_names', 'assigned_user_names', 'status', 'record_state', 'module_id', 'workflow', 'case_status_reopened', 'hidden_name', 'flag_count', 'flagged',
  'alert_count', 'transfer_status', 'registry_record_id', 'family_id', 'family_member_id', 'incident_case_id', 'case_id_display', 'incident_code', 'approval_subforms',
  'sync_status', 'synced_at', 'photos', 'photo', 'identified_by', 'transferred_to_users',
  ...['assessment', 'case_plan', 'closure', 'action_plan', 'gbv_closure'].flatMap((a) => [`approval_status_${a}`, `${a}_approved`, `${a}_approved_date`, `${a}_approved_comments`]),
];
/** PermittedFieldService::PERMITTED_CORE_FIELDS_SCHEMA: writable on every record type. */
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const CORE: Record<string, (v: unknown) => boolean> = {
  id: (v) => typeof v === 'string' && UUID.test(v),
  status: (v) => ['open', 'closed', 'transferred', 'identified'].includes(v as string),
  record_state: (v) => typeof v === 'boolean',
  case_status_reopened: (v) => v === null || typeof v === 'boolean',
  incident_case_id: (v) => typeof v === 'string' && UUID.test(v),
  registry_record_id: (v) => v === null || (typeof v === 'string' && UUID.test(v)),
  family_id: (v) => v === null || (typeof v === 'string' && UUID.test(v)),
  created_at: (v) => typeof v === 'string' && !Number.isNaN(Date.parse(v)),
  owned_by: (v) => typeof v === 'string',
  module_id: (v) => typeof v === 'string' && /^primeromodule-(cp|gbv|mrm)$/.test(v),
};

const isArrayField = (f: Rec): boolean => f.type === 'subform' || (f.type === 'select_box' && f.multi_select);

export function formFields(store: DataStore, type: string): Rec[] {
  return store.list('forms', (f) => f.parent_form === TYPES[type].name && !f.is_nested).flatMap((f) => f.fields);
}

/** The option ids of a select field, or undefined when its source is not a lookup. */
function options(store: DataStore, field: Rec): string[] | undefined {
  const name = String(field.option_strings_source ?? '').match(/^lookup (\S+)/)?.[1];
  const found = name && store.list('lookups', (l) => l.unique_id === name)[0];
  return found ? found.values.map((v: Rec) => v.id) : undefined;
}

function fieldOk(store: DataStore, f: Rec, v: unknown): boolean {
  if (f.type === 'tick_box') return typeof v === 'boolean';
  if (v === null) return true;
  const allowed = f.type === 'select_box' || f.type === 'radio_button' ? options(store, f) : undefined;
  switch (f.type) {
    case 'numeric_field':
      return Number.isInteger(v);
    case 'date_field':
      return typeof v === 'string' && (f.date_include_time ? !Number.isNaN(Date.parse(v)) : /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(v)));
    case 'select_box':
      return f.multi_select ? (v as unknown[]).every((x) => typeof x === 'string' && (!allowed || allowed.includes(x))) : typeof v === 'string' && (!allowed || allowed.includes(v));
    case 'radio_button':
      return typeof v === 'string' && (!allowed || allowed.includes(v));
    default:
      return typeof v === 'string';
  }
}

/**
 * Cut `data` down to what the forms (and the core fields) allow, then check it.
 * Strong parameters drop unknown names and values of the wrong kind (a plain value
 * for a multi-select, a list for a text field); JSON Schema then refuses what is left
 * with the wrong type or outside the options.
 */
export function permit(store: DataStore, type: string, data: unknown): Rec {
  if (data === undefined || data === null || typeof data !== 'object' || Array.isArray(data)) return {};
  const fields = new Map(formFields(store, type).map((f) => [f.name, f]));
  const bad: string[] = [];
  const out: Rec = {};
  for (const [name, value] of Object.entries(data as Rec)) {
    const f = fields.get(name);
    if (!f && CORE[name]) {
      if (typeof value === 'object' && value !== null) continue;
      if (!CORE[name](value)) bad.push(`/${name}`);
      out[name] = value;
      continue;
    }
    if (!f || ['separator', 'photo_upload_box', 'audio_upload_box', 'document_upload_box'].includes(f.type)) continue;
    if (value !== null && Array.isArray(value) !== isArrayField(f)) continue;
    if (value !== null && !isArrayField(f) && typeof value === 'object') continue;
    if (f.type === 'subform' && value) {
      const sub = store.list('forms', (x) => x.id === f.subform_section_id)[0];
      const inner = new Map<string, Rec>((sub?.fields ?? []).map((x: Rec) => [x.name, x]));
      out[name] = (value as Rec[]).filter((row) => row && typeof row === 'object').map((row, i) => {
        const kept = Object.entries(row).filter(([k]) => inner.has(k) || k === 'unique_id' || k === '_destroy');
        for (const [k, v] of kept) if (inner.has(k) && !fieldOk(store, inner.get(k)!, v)) bad.push(`/${name}/${i}/${k}`);
        return Object.fromEntries(kept);
      });
      continue;
    }
    if (!fieldOk(store, f, value)) bad.push(`/${name}`);
    out[name] = value;
  }
  if (bad.length) throw new Problem(422, 'Invalid Record JSON', bad);
  return out;
}

/** RecordMergeDataHashService: a subform row is matched by `unique_id`, added without one, removed by `_destroy`. */
export function mergeData(before: Rec, patch: Rec, subforms: Set<string>): Rec {
  const out: Rec = { ...before };
  for (const [k, v] of Object.entries(patch)) {
    if (!subforms.has(k) || !Array.isArray(v)) { out[k] = v; continue; }
    const rows = new Map<string, Rec>((before[k] ?? []).map((r: Rec) => [r.unique_id, r]));
    for (const row of v as Rec[]) {
      const id = row.unique_id ?? randomUUID();
      if (row._destroy) rows.delete(id);
      else rows.set(id, { ...rows.get(id), ...row, unique_id: id });
    }
    out[k] = [...rows.values()];
  }
  return out;
}
export const subformNames = (store: DataStore, type: string): Set<string> => new Set(formFields(store, type).filter((f) => f.type === 'subform').map((f) => f.name));

// ------------------------------------------------------------------ query strings

/** Rails' nested parameters: `a[b][0]=c` becomes `{ a: { b: { 0: 'c' } } }`, `a[]=b` a list. */
export function nested(query: unknown): Rec {
  const out: Rec = {};
  for (const [key, raw] of Object.entries((query ?? {}) as Rec)) {
    const path = key.replace(/\]/g, '').split('[');
    let at = out;
    path.forEach((p, i) => {
      if (i === path.length - 1) { if (p === '') return; at[p] = raw; return; }
      if (path[i + 1] === '') { at[p] = [raw].flat(); return; }
      at[p] = typeof at[p] === 'object' && at[p] ? at[p] : {};
      at = at[p];
    });
  }
  return out;
}
/** The values of an indexed hash (`x[0]=a&x[1]=b`), or undefined when it was not sent. */
export function indexed(v: unknown): string[] | undefined {
  if (v === undefined || v === '') return undefined;
  return (typeof v === 'object' ? Object.values(v as Rec) : [v]).map(String);
}

const comparable = (v: unknown): number | string => (typeof v === 'number' ? v : typeof v === 'string' && /^-?\d+$/.test(v) ? Number(v) : String(v));
function matches(value: unknown, wanted: unknown): boolean {
  if (wanted && typeof wanted === 'object' && !Array.isArray(wanted)) {
    const w = wanted as Rec;
    if (!('from' in w) && !('to' in w)) return Object.values(w).some((x) => matches(value, x));
    return matches(value, `${w.from ?? ''}..${w.to ?? ''}`);
  }
  if (Array.isArray(wanted)) return wanted.some((x) => matches(value, x));
  const text = String(wanted);
  if (text.includes(',')) return text.split(',').some((x) => matches(value, x));
  if (text === 'not_null') return value !== undefined && value !== null;
  if (text === 'is_null') return value === undefined || value === null;
  const range = text.match(/^(.*)\.\.(.*)$/);
  if (range) {
    if (value === undefined || value === null) return false;
    const v = typeof value === 'number' ? value : String(value).slice(0, Math.max(range[1].length, range[2].length));
    const [from, to] = [range[1], range[2]].map((x) => (x === '' ? undefined : comparable(x)));
    return (from === undefined || v >= from) && (to === undefined || v <= to);
  }
  return Array.isArray(value) ? value.map(String).includes(text) : String(value) === text;
}

/** The parameters a record list reads for itself; the rest are field filters when they name a field. */
const CONTROL = new Set(['fields', 'order', 'order_by', 'page', 'per', 'total', 'id_search', 'query', 'query_scope', 'phonetic', 'phone_number', 'format']);

export function searchRecords(store: DataStore, type: string, params: Rec): Rec[] {
  const t = TYPES[type];
  const known = new Set([...SYSTEM_FIELDS, ...t.ids, 'id', ...formFields(store, type).map((f) => f.name)]);
  const keep = (r: Rec, key: string, wanted: unknown): boolean => {
    if (key === 'or') return Object.entries(wanted as Rec).some(([k, v]) => keep(r, k, v));
    if (key === 'and') return Object.entries(wanted as Rec).every(([k, v]) => keep(r, k, v));
    if (key === 'not') return !Object.entries(wanted as Rec).some(([k, v]) => keep(r, k, v));
    const name = key.replace(/^loc:(.*?)\d?$/, '$1');
    return !known.has(name) || matches(name === 'id' || t.ids.includes(name) ? r[name] : view(store, type, r)[name], wanted);
  };
  const q = String(params.query ?? '').trim().toLowerCase();
  const rows = store.list(type, (r) =>
    (!q || [...t.text, ...t.ids].some((f) => String(r[f] ?? '').toLowerCase().includes(q)) || q.split(/\s+/).every((w) => t.text.some((f) => String(r[f] ?? '').toLowerCase().includes(w)))) &&
    Object.entries(params).every(([k, v]) => CONTROL.has(k) || v === '' || keep(r, k, v)));
  return sortBy(rows, params.order_by ?? 'created_at', params.order ?? 'desc');
}

export function sortBy(rows: Rec[], key: string, order: string, locale = 'en'): Rec[] {
  const at = (r: Rec) => { const v = r[key]; return v && typeof v === 'object' && !Array.isArray(v) ? v[locale] ?? '' : v ?? ''; };
  const sign = order === 'desc' ? -1 : 1;
  return [...rows].sort((a, b) => (at(a) < at(b) ? -sign : at(a) > at(b) ? sign : 0));
}

// ------------------------------------------------------------------ rendering

/** `json.merge! ....compact`: properties without a value are left out. */
export const compact = (r: Rec): Rec => Object.fromEntries(Object.entries(r).filter(([, v]) => v !== null && v !== undefined));
export const pick = (r: Rec, keys: string[]): Rec => Object.fromEntries(keys.map((k) => [k, r[k] ?? null]));

const WORD = /msword|wordprocessingml|^image\/(jpeg|png)$/;
export function attachment(a: Rec): Rec {
  const url = `/api/v2/${a.record_type}/${a.record_id}/attachments/${a.id}`;
  return {
    ...pick(a, ['id', 'field_name', 'file_name', 'date', 'description', 'is_current', 'comments']),
    attachment_url: url, ...(WORD.test(a.content_type) ? { preview_url: `${url}/pdf` } : {}), content_type: a.content_type,
  };
}

/** Every field of a record the caller may see, flat. */
export function view(store: DataStore, type: string, r: Rec): Rec {
  const { id, record_state, sync_status, synced_at, ...fields } = r;
  const out: Rec = { id, enabled: record_state, ...fields, record_state };
  delete out.unique_identifier;
  out.flag_count = store.list('flags', (f) => f.record_id === id && !f.removed).length;
  out.alert_count = store.list('alerts', (a) => a.record_id === id).length;
  if (type === 'cases' || type === 'tracing_requests') {
    const photos = store.list('attachments', (a) => a.record_id === id && a.field_name === 'photos').sort((a, b) => String(b.date).localeCompare(String(a.date)));
    out.photos = photos.map(attachment);
    out.photo = photos[0] ? attachment(photos[0]).attachment_url : null;
  }
  for (const f of ['other_documents', 'recorded_audio']) {
    const files = store.list('attachments', (a) => a.record_id === id && a.field_name === f);
    if (files.length) out[f] = files.map(attachment);
  }
  if (type === 'cases' && r.family_id) out.family_number = store.get('families', r.family_id)?.family_number ?? r.family_number ?? null;
  if (type === 'incidents' && r.incident_case_id) out.case_id_display = store.get('cases', r.incident_case_id)?.case_id_display ?? null;
  if (type === 'tracing_requests') out.tracing_request_subform_section = store.list('traces', (x) => x.tracing_request_id === id).map((x) => compact(pick(x, ['name', 'age', 'sex', 'relation', 'matched_case_id'])));
  if (r.hidden_name) out.name = '*******';
  return { ...out, ...compact({ sync_status, synced_at }) };
}

const SHORT: Record<string, string[]> = {
  cases: ['case_id_display', 'name', 'age', 'sex', 'registration_date', 'hidden_name', 'workflow', 'case_status_reopened', 'module_id', 'registry_record_id', 'location_current', 'transfer_status'],
  incidents: ['date_of_first_report', 'cp_incident_violence_type', 'incident_date'],
  tracing_requests: ['relation_name', 'inquiry_date'],
  registry_records: ['registry_type', 'registry_id_display', 'name', 'registration_date', 'module_id', 'location_current', 'registry_no'],
  families: ['family_registration_date', 'family_id_display', 'family_name', 'family_number', 'module_id', 'family_location_current'],
};
/** The record cut down to some fields; `id`, `enabled` and `last_updated_at` are always there. */
export function select(store: DataStore, type: string, r: Rec, names: string[]): Rec {
  const all = view(store, type, r);
  const keep = new Set(['id', 'enabled', 'last_updated_at', ...names]);
  return Object.fromEntries(Object.entries(all).filter(([k]) => keep.has(k)));
}
export function selected(store: DataStore, type: string, r: Rec, params: Rec): Rec {
  const short = params.fields === 'short' || (params.query && [params.id_search, params.phonetic, params.phone_number].includes('true'));
  if (short) return select(store, type, r, ['created_at', 'owned_by', 'owned_by_agency_id', 'photos', 'photo', 'flag_count', 'status', 'short_id', 'alert_count', ...SHORT[type]]);
  return params.fields ? select(store, type, r, String(params.fields).split(',')) : view(store, type, r);
}

export function flagView(store: DataStore, f: Rec): Rec {
  const r = store.get(f.record_type, f.record_id) as Rec;
  return { ...f, record_uuid: f.record_id, name: r.hidden_name ? '*******' : r.name ?? null, ...pick(r, ['short_id', 'owned_by', 'owned_by_agency_id']), record_access_denied: false };
}

export function transitionView(t: Rec, user: Rec): Rec {
  const mine = t.status === 'in_progress' && !t.remote && (t.type === 'Referral' || t.transitioned_to === user.user_name);
  const { record_collection: _c, ...rest } = t;
  return { ...compact(rest), record_access_denied: false, user_can_accept_or_reject: mine };
}

export function userView(store: DataStore, u: Rec, extended = false): Rec {
  const role = store.list('roles', (r) => r.unique_id === u.role_unique_id)[0];
  const groups = store.list('user_groups', (g) => (u.user_group_unique_ids ?? []).includes(g.unique_id));
  const agency = store.get('agencies', String(u.agency_id));
  return compact({
    ...u, module_unique_ids: role?.module_unique_ids ?? [], role_group_permission: role?.group_permission ?? 'self',
    user_groups: groups.map(({ agency_unique_ids: _a, ...g }) => g), managed_report_scope: role?.group_permission,
    ...(extended ? {
      permissions: { list: Object.entries(role?.permissions ?? {}).map(([k, actions]) => ({ resource: k === 'case' ? 'cases' : k.replace(/y$/, 'ie').replace(/s$/, '') + 's', actions })) },
      permitted_form: role?.form_section_read_write, permitted_form_unique_ids: Object.keys(role?.form_section_read_write ?? {}), permitted_role_unique_ids: [],
      is_manager: role?.is_manager ?? false, agency_unique_id: agency?.unique_id, agency_name: agency?.name.en,
    } : {}),
  });
}

export function locationView(store: DataStore, l: Rec, hierarchy: boolean): Rec {
  const chain: Rec[] = l.hierarchy.map((code: string) => store.list('locations', (x) => x.code === code)[0] ?? l);
  const name = Object.fromEntries(Object.keys(l.placename).map((k) => [k, chain.map((x) => x.placename[k] || x.placename.en).join('::')]));
  return { ...pick(l, ['id', 'code', 'type']), disabled: l.disabled ?? false, name, ...(hierarchy ? { admin_level: l.hierarchy.length - 1, placename: l.placename, hierarchy: l.hierarchy } : {}) };
}

/** Tasks are worked out from the dates on a user's open cases; they are not stored. */
export function tasksOf(store: DataStore, user: Rec): Rec[] {
  return store.list('cases', (c) => c.owned_by === user.user_name && c.status === 'open' && c.record_state).flatMap((c) => {
    const task = (type: string, display: string, due: string, completion: string, detail: string | null = null): Rec => ({
      record_type: 'case', id: c.id, record_id_display: c.case_id_display, type, detail, priority: c.risk_level ?? null, due,
      due_date: new Date(due).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric', timeZone: 'UTC' }).replace(/ /g, '-').replace('Sept', 'Sep'),
      type_display: display, name: c.name ?? null, completion_field: completion, module_unique_id: c.module_id ?? null,
      overdue: due < today(), upcoming_soon: due >= today() && due <= addDays(7),
    });
    return [
      ...(c.assessment_due_date && !c.assessment_requested_on ? [task('assessment', 'Assessment', c.assessment_due_date, 'assessment_requested_on')] : []),
      ...(c.case_plan_due_date && !c.date_case_plan ? [task('case_plan', 'Case Plan', c.case_plan_due_date, 'date_case_plan')] : []),
      ...(c.services_section ?? []).filter((s: Rec) => s.service_appointment_date && !s.service_implemented_day_time)
        .map((s: Rec) => task('service', 'Service', s.service_appointment_date, 'service_implemented_day_time', s.service_type ?? null)),
    ];
  });
}

/** A simplified MatchingService: the share of name, sex and age that agree. */
export function potentialMatches(store: DataStore, pairs: { case: Rec; trace: Rec }[]): Rec[] {
  const same = (a: unknown, b: unknown) => (!a && !b ? 'blank' : String(a).toLowerCase() === String(b).toLowerCase() ? 'match' : 'mismatch');
  return pairs.map(({ case: c, trace: t }) => {
    const fields = ['name', 'sex', 'age'].map((field_name) => ({ field_name, match: same(c[field_name], t[field_name]), case_value: c[field_name] ?? null, trace_value: t[field_name] ?? null }));
    const score = (fields[0].match === 'match' ? 0.6 : 0) + (fields[1].match === 'match' ? 0.2 : 0) + (fields[2].match === 'match' ? 0.2 : 0);
    return {
      likelihood: score > 0.7 ? 'likely' : 'possible', score: Number(score.toFixed(2)),
      case: { ...pick(c, ['id', 'case_id_display', 'name', 'age', 'sex', 'owned_by', 'owned_by_agency_id']), photos: view(store, 'cases', c).photos },
      trace: { ...traceView(store, t), photos: [] }, comparison: { case_to_trace: fields, family_to_inquirer: [] },
    };
  }).filter((m) => m.score > 0.1).sort((a, b) => b.score - a.score);
}
export function traceView(store: DataStore, t: Rec): Rec {
  const parent = store.get('tracing_requests', t.tracing_request_id) ?? {};
  return { id: t.id, matched_case_id: t.matched_case_id ?? null, tracing_request_id: t.tracing_request_id, inquirer_id: parent.tracing_request_id ?? null, relation: t.relation ?? null, ...pick(parent, ['relation_name', 'inquiry_date']), ...pick(t, ['name', 'age', 'sex']), ...(t.matched_case_id ? { matched_case_comparison: [] } : {}) };
}
