import { createHash, randomUUID } from 'node:crypto';
import { stringify } from 'yaml';
import type { DataStore } from '../../store.js';
import { seconds, nowIso } from './seed.js';

/**
 * Lightning's rules, from its own source (OpenFn/lightning): the problem
 * documents every /api route answers with (LightningWeb.API.{Problem, Codes,
 * Errors}), what makes a workflow valid (Workflow, Job, Trigger, Edge and
 * GraphRules), and the provisioning document.
 */

export type Rec = Record<string, any>;

// ---------------------------------------------------------------- problems

const CODES: Record<string, [number, string]> = {
  malformed: [400, 'The body is not a JSON object.'],
  invalid_parameter: [400, 'A path or query parameter is not valid. See errors.'],
  forbidden: [403, 'You may not do this (or it might not exist).'],
  not_found: [404, 'Not found.'],
  in_use: [409, 'This has been used by runs and cannot be deleted.'],
  id_taken: [409, 'The id is already in use.'],
  invalid: [422, 'The request is not valid. See errors.'],
};
const TITLES: Record<number, string> = { 400: 'Bad Request', 403: 'Forbidden', 404: 'Not Found', 409: 'Conflict', 422: 'Unprocessable Entity' };

export interface Entry { code: string; detail: string; pointer?: string; parameter?: string; path?: string }

/** An error response (RFC 9457), thrown from anywhere in a handler. */
export class Problem extends Error {
  readonly status: number;
  readonly body: Rec;
  constructor(code: string, errors: Entry[] = []) {
    super(code);
    const [status, detail] = CODES[code];
    this.status = status;
    this.body = { type: 'about:blank', status, title: TITLES[status], code, detail, ...(errors.length ? { errors } : {}) };
  }
}

/** Collects what is wrong with a body, each at its JSON pointer, then refuses it all at once (422). */
export class Check {
  readonly entries: Entry[] = [];
  at(path: Array<string | number>, code: string, detail: string): void {
    this.entries.push({ pointer: `#${path.map((p) => `/${encodeURI(String(p).replace(/~/g, '~0').replace(/\//g, '~1'))}`).join('')}`, code, detail });
  }
  /** Keys this route doesn't take. */
  keys(body: Rec, accepted: string[], path: Array<string | number> = []): void {
    for (const k of Object.keys(body).filter((x) => !accepted.includes(x)).sort()) this.at([...path, k], 'unknown_key', 'is not accepted');
  }
  /** A text field: required unless `optional`, at most `max` characters, in `format`. */
  text(value: unknown, path: Array<string | number>, opts: { optional?: boolean; max?: number; format?: RegExp; blank?: string; tooLong?: string; bad?: string } = {}): boolean {
    if (value === undefined || value === null || (typeof value === 'string' && !value.trim())) {
      if (!opts.optional) this.at(path, 'required', opts.blank ?? "can't be blank");
      return !!opts.optional;
    }
    if (typeof value !== 'string') this.at(path, 'type', 'is invalid');
    else if (opts.format && !opts.format.test(value)) this.at(path, 'format', opts.bad ?? 'has invalid format');
    else if (opts.max && value.length > opts.max) this.at(path, 'too_long', opts.tooLong ?? `should be at most ${opts.max} character(s)`);
    else return true;
    return false;
  }
  refuse(): void {
    if (this.entries.length) throw new Problem('invalid', this.entries);
  }
}

export const isUuid = (v: unknown): v is string => typeof v === 'string' && /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(v);
export const same = (a: unknown, b: unknown): boolean => String(a).toLowerCase() === String(b).toLowerCase();

// ---------------------------------------------------------------- workflows

const pick = (r: Rec, ...keys: string[]): Rec => Object.fromEntries(keys.map((k) => [k, r[k] ?? null]));
const items = (v: unknown): Rec[] => (Array.isArray(v) ? v.map((x) => (x && typeof x === 'object' ? x : {})) : []);

/** A new workflow's own ids are only names the request uses to join things up: each job and trigger gets a real one. */
export function remapIds(body: Rec): Rec {
  const ids = new Map<string, string>();
  const fresh = (list: unknown): unknown => Array.isArray(list)
    ? list.map((x) => {
        if (!x || typeof x !== 'object' || x.id === undefined || x.id === null) return x;
        ids.set(String(x.id), randomUUID());
        return { ...x, id: ids.get(String(x.id)) };
      })
    : list;
  const out: Rec = { ...body };
  for (const k of ['jobs', 'triggers']) if (k in body) out[k] = fresh(body[k]);
  if (Array.isArray(body.edges)) {
    out.edges = body.edges.map((e: any) => (e && typeof e === 'object'
      ? Object.fromEntries(Object.entries(e).map(([k, v]) => [k, ['source_job_id', 'source_trigger_id', 'target_job_id'].includes(k) ? ids.get(String(v)) ?? v : v]))
      : e));
  }
  return out;
}

/**
 * A workflow with `body` applied to it. A list that is sent replaces the
 * stored one (an item naming a stored id is changed, not recreated); one that
 * isn't sent stays. `graph` adds the rules the workflows routes check and
 * provisioning doesn't.
 */
export function buildWorkflow(store: DataStore, stored: Rec | undefined, body: Rec, check: Check, path: Array<string | number> = [], graph = true): Rec {
  const now = seconds(nowIso());
  const w: Rec = stored
    ? { ...stored }
    : { id: randomUUID(), jobs: [], triggers: [], edges: [], positions: null, concurrency: null, enable_job_logs: true, lock_version: 0, deleted_at: null, inserted_at: now };
  for (const k of ['name', 'positions', 'concurrency', 'enable_job_logs', 'project_id']) if (body[k] !== undefined) w[k] = body[k];
  check.text(w.name, [...path, 'name'], { max: 255, tooLong: 'workflow name should be at most 255 character(s)' });
  if (w.concurrency !== null && !(Number.isInteger(w.concurrency) && w.concurrency >= 1)) check.at([...path, 'concurrency'], 'out_of_range', 'must be greater than or equal to 1');
  if (store.list('workflows', (x) => x.id !== w.id && !x.deleted_at && x.project_id === w.project_id && x.name === w.name).length) {
    check.at([...path, 'name'], 'taken', 'A workflow with this name already exists (possibly pending deletion) in this project.');
  }

  const merge = (key: string, defaults: Rec, fields: string[]): Rec[] => {
    if (body[key] === undefined) return w[key];
    if (!Array.isArray(body[key])) {
      check.at([...path, key], 'type', 'is invalid');
      return w[key];
    }
    return items(body[key]).flatMap((sent, i) => {
      const before = stored?.[key].find((x: Rec) => same(x.id, sent.id));
      if (sent.delete === true) return [];
      if (key !== 'edges' && (sent.id === undefined || sent.id === null)) check.at([...path, key, i, 'id'], 'required', "can't be blank");
      else if (sent.id !== undefined && sent.id !== null && !isUuid(sent.id)) check.at([...path, key, i, 'id'], 'type', 'is invalid');
      const next: Rec = { id: randomUUID(), ...defaults, ...before };
      for (const f of ['id', ...fields]) if (sent[f] !== undefined) next[f] = sent[f];
      return [next];
    });
  };
  const at = (key: string, i: number, field: string): Array<string | number> => [...path, key, i, field];

  w.jobs = merge('jobs', { name: null, body: null, adaptor: '@openfn/language-common@latest', project_credential_id: null, keychain_credential_id: null },
    ['name', 'body', 'adaptor', 'project_credential_id', 'keychain_credential_id']);
  if (body.jobs !== undefined) {
    const linked = store.list('credentials').flatMap((c) => c.project_credentials).filter((l: Rec) => l.project_id === w.project_id).map((l: Rec) => l.id);
    w.jobs.forEach((j: Rec, i: number) => {
      check.text(j.name, at('jobs', i, 'name'), { blank: "job name can't be blank", max: 100, tooLong: 'job name should be at most 100 character(s)' });
      check.text(j.body, at('jobs', i, 'body'), { blank: "job body can't be blank" });
      check.text(j.adaptor, at('jobs', i, 'adaptor'), { blank: "job adaptor can't be blank", format: /^(@[\w-]+\/)?[\w.-]+(@[\w.-]+)?$/, bad: 'adaptor has invalid format' });
      if (w.jobs.findIndex((x: Rec) => x.name === j.name) < i) check.at(at('jobs', i, 'name'), 'taken', 'job name has already been taken');
      if (graph && j.project_credential_id && !linked.includes(j.project_credential_id)) {
        check.at(at('jobs', i, 'project_credential_id'), 'credential_not_allowed', "credential doesn't exist or isn't available in this project");
      }
    });
  }

  w.triggers = merge('triggers', { comment: null, custom_path: null, cron_expression: null, cron_cursor_job_id: null, type: 'webhook', enabled: false, webhook_reply: null, webhook_response_config: null },
    ['comment', 'custom_path', 'cron_expression', 'cron_cursor_job_id', 'type', 'enabled', 'webhook_reply', 'webhook_response_config']);
  if (body.triggers !== undefined) {
    w.triggers.forEach((t: Rec, i: number) => {
      if (t.type === 'webhook') {
        t.webhook_reply ??= 'before_start';
        Object.assign(t, { cron_expression: null, cron_cursor_job_id: null });
        if (t.webhook_reply !== 'after_completion') t.webhook_response_config = null;
        if (t.custom_path) check.text(t.custom_path, at('triggers', i, 'custom_path'), { max: 255, format: /^[a-z0-9_-]+$/, bad: 'must only contain lowercase letters, numbers, hyphens and underscores' });
      } else if (t.type === 'cron') {
        t.cron_expression ??= '0 0 * * *';
        Object.assign(t, { custom_path: null, webhook_reply: null, webhook_response_config: null });
        if (!/^(\S+\s+){4}\S+$/.test(String(t.cron_expression).trim())) check.at(at('triggers', i, 'cron_expression'), 'format', "Can't parse cron expression.");
      } else check.at(at('triggers', i, 'type'), 'not_allowed', 'is invalid');
    });
    if (graph && stored?.triggers.some((t: Rec) => !w.triggers.some((x: Rec) => same(x.id, t.id)))) check.at([...path, 'triggers'], 'trigger_removed', 'a trigger cannot be removed, only edited or added');
    if (graph && w.triggers.filter((t: Rec) => t.enabled).length > 1) check.at([...path, 'triggers'], 'one_enabled', 'only one trigger may be enabled');
  }

  w.edges = merge('edges', { condition_type: null, condition_expression: null, condition_label: null, enabled: true, source_job_id: null, source_trigger_id: null, target_job_id: null },
    ['condition_type', 'condition_expression', 'condition_label', 'enabled', 'source_job_id', 'source_trigger_id', 'target_job_id']);
  const has = (list: Rec[], id: unknown): boolean => list.some((x) => same(x.id, id));
  if (body.edges === undefined) {
    // a job that goes takes its edges with it
    w.edges = w.edges.filter((e: Rec) => has(w.jobs, e.target_job_id) && (e.source_trigger_id ? has(w.triggers, e.source_trigger_id) : has(w.jobs, e.source_job_id)));
  } else {
    w.edges.forEach((e: Rec, i: number) => {
      if (e.source_trigger_id) e.enabled = true;
      if (!e.condition_type) check.at(at('edges', i, 'condition_type'), 'required', "can't be blank");
      else if (!['on_job_success', 'on_job_failure', 'always', 'js_expression'].includes(e.condition_type)) check.at(at('edges', i, 'condition_type'), 'not_allowed', 'is invalid');
      else if (e.source_trigger_id && !['always', 'js_expression'].includes(e.condition_type)) check.at(at('edges', i, 'condition_type'), 'not_allowed', 'must be :always or :js_expression when source is a trigger');
      else if (e.condition_type === 'js_expression') check.text(e.condition_expression, at('edges', i, 'condition_expression'), { max: 255 });
      if (!e.source_job_id && !e.source_trigger_id) check.at(at('edges', i, 'source_job_id'), 'required', 'source_job_id or source_trigger_id must be present');
      if (e.source_job_id && e.source_trigger_id) check.at(at('edges', i, 'source_job_id'), 'exclusive', 'source_job_id and source_trigger_id are mutually exclusive');
      if (e.source_job_id && same(e.source_job_id, e.target_job_id)) check.at(at('edges', i, 'target_job_id'), 'cycle', 'target_job_id must be different from source_job_id');
      if (e.source_job_id && !has(w.jobs, e.source_job_id)) check.at(at('edges', i, 'source_job_id'), 'not_found', "job doesn't exist, or is not in the same workflow");
      if (e.source_trigger_id && !has(w.triggers, e.source_trigger_id)) check.at(at('edges', i, 'source_trigger_id'), 'not_found', "trigger doesn't exist, or is not in the same workflow");
      if (e.target_job_id && !has(w.jobs, e.target_job_id)) check.at(at('edges', i, 'target_job_id'), 'not_found', "job doesn't exist, or is not in the same workflow");
    });
  }
  if (graph) {
    const starts = w.edges.filter((e: Rec) => e.source_trigger_id && e.enabled);
    if (!starts.length) check.at([...path, 'edges'], 'missing_trigger_edge', 'needs an enabled edge from a trigger');
    else if (starts.length > 1) check.at([...path, 'edges'], 'one_enabled_edge', 'only one edge from a trigger may be enabled');
    if (cyclic(w.edges)) {
      const i = w.edges.length - 1;
      check.at(body.edges === undefined ? [...path, 'edges'] : at('edges', i, 'target_job_id'), 'cycle', 'is part of a cycle');
    }
  }
  return { ...w, updated_at: now, lock_version: w.lock_version + 1 };
}
function cyclic(edges: Rec[]): boolean {
  const next = new Map<string, string[]>();
  for (const e of edges) if (e.source_job_id && !same(e.source_job_id, e.target_job_id)) next.set(e.source_job_id, [...(next.get(e.source_job_id) ?? []), e.target_job_id]);
  const seen = new Map<string, 'open' | 'done'>();
  const visit = (n: string): boolean => {
    if (seen.has(n)) return seen.get(n) === 'open';
    seen.set(n, 'open');
    const loop = (next.get(n) ?? []).some(visit);
    seen.set(n, 'done');
    return loop;
  };
  return [...next.keys()].some(visit);
}

export const publicWorkflow = (w: Rec): Rec => ({
  ...pick(w, 'id', 'name', 'project_id', 'edges', 'jobs', 'triggers', 'positions', 'inserted_at', 'updated_at', 'concurrency', 'enable_job_logs'),
});

// ---------------------------------------------------------------- provisioning

const withoutNulls = (r: Rec): Rec => Object.fromEntries(Object.entries(r).filter(([, v]) => v !== null && v !== undefined));
const live = (store: DataStore, project_id: string): Rec[] =>
  store.list('workflows', (w) => w.project_id === project_id && !w.deleted_at).sort((a, b) => (a.inserted_at < b.inserted_at ? -1 : 1));

/** The credentials linked to a project, as the links (whose ids jobs use) with the credential's name and owner. */
export const linkedCredentials = (store: DataStore, project_id: string): Rec[] =>
  store.list('credentials').flatMap((c) => c.project_credentials
    .filter((l: Rec) => l.project_id === project_id)
    .map((l: Rec) => ({ id: l.id, name: c.name, owner: store.get('users', c.user_id).email })));

/** GET /api/provision/:id, and the answer to POST /api/provision. */
export const provisioned = (store: DataStore, p: Rec): Rec => ({
  ...pick(p, 'id', 'name', 'description', 'allow_support_access', 'concurrency', 'scheduled_deletion', 'requires_mfa', 'retention_policy',
    'history_retention_period', 'dataclip_retention_period', 'color', 'env', 'parent_id', 'inserted_at', 'updated_at'),
  workflows: live(store, p.id).map((w) => ({
    ...pick(w, 'id', 'name', 'inserted_at', 'updated_at', 'deleted_at', 'lock_version', 'concurrency'),
    jobs: w.jobs.map((j: Rec) => pick(j, 'id', 'adaptor', 'body', 'name', 'project_credential_id')),
    triggers: w.triggers.map((t: Rec) => withoutNulls(pick(t, 'id', 'type', 'custom_path', 'cron_expression', 'enabled', 'webhook_reply', 'cron_cursor_job_id', 'webhook_response_config'))),
    edges: w.edges.map((e: Rec) => withoutNulls(pick(e, 'id', 'enabled', 'source_job_id', 'source_trigger_id', 'condition_type', 'condition_label', 'condition_expression', 'target_job_id'))),
    version_history: [`app:${createHash('sha256').update(JSON.stringify([w.name, w.jobs, w.triggers, w.edges])).digest('hex').slice(0, 12)}`],
  })),
  project_credentials: linkedCredentials(store, p.id),
  collections: store.list('collections', (c) => c.project_id === p.id).map((c) => pick(c, 'id', 'name')),
  channels: [],
});

/** GET /api/provision/yaml: the project as code, keyed by hyphenated names instead of ids. */
export function projectYaml(store: DataStore, p: Rec): string {
  const key = (s: string): string => s.replace(/ /g, '-');
  const creds = linkedCredentials(store, p.id);
  const credKey = (c: Rec): string => key(`${c.owner}-${c.name}`);
  const byKey = <T>(rows: Rec[], k: (r: Rec) => string, v: (r: Rec) => T): Record<string, T> | null => (rows.length ? Object.fromEntries(rows.map((r) => [k(r), v(r)])) : null);
  return stringify({
    name: p.name, description: p.description,
    collections: byKey(store.list('collections', (c) => c.project_id === p.id), (c) => key(c.name), (c) => ({ name: c.name })),
    channels: null,
    credentials: byKey(creds, credKey, (c) => ({ name: c.name, owner: c.owner })),
    workflows: byKey(live(store, p.id), (w) => key(w.name), (w) => {
      const job = (id: string): string => key(w.jobs.find((j: Rec) => j.id === id).name);
      return {
        name: w.name,
        jobs: byKey(w.jobs, (j) => key(j.name), (j) => {
          const c = creds.find((x) => x.id === j.project_credential_id);
          return { name: j.name, adaptor: j.adaptor, credential: c ? credKey(c) : null, body: j.body };
        }),
        triggers: byKey(w.triggers, (t) => t.type, (t) => withoutNulls({
          type: t.type, custom_path: t.custom_path, webhook_reply: t.webhook_reply, cron_expression: t.cron_expression,
          cron_cursor_job: t.cron_cursor_job_id ? job(t.cron_cursor_job_id) : null, enabled: t.enabled,
        })),
        edges: byKey(w.edges, (e) => `${e.source_job_id ? job(e.source_job_id) : w.triggers.find((t: Rec) => t.id === e.source_trigger_id).type}->${job(e.target_job_id)}`, (e) => ({
          ...(e.source_job_id ? { source_job: job(e.source_job_id) } : { source_trigger: w.triggers.find((t: Rec) => t.id === e.source_trigger_id).type }),
          target_job: job(e.target_job_id), condition_type: e.condition_type,
          ...(e.condition_type === 'js_expression' ? { condition_label: e.condition_label, condition_expression: e.condition_expression } : {}), enabled: e.enabled,
        })),
      };
    }),
  }, { nullStr: 'null', lineWidth: 0 });
}
