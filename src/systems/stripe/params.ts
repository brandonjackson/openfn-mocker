/**
 * Stripe request parameters. Real requests are form-encoded with bracketed keys
 * (`items[0][price]=price_1`, `metadata[order]=6735`, `created[gte]=1700000000`),
 * so every value arrives as a string; the mock also takes the same parameters as
 * JSON. Both end up here as one nested, typed object.
 */

const INTEGER_KEYS = new Set([
  'amount', 'unit_amount', 'quantity', 'trial_period_days', 'trial_end', 'days_until_due', 'due_date', 'exp_month',
  'exp_year', 'interval_count', 'balance', 'amount_off', 'duration_in_months', 'max_redemptions', 'redeem_by',
  'cancel_at', 'limit', 'gt', 'gte', 'lt', 'lte', 'amount_to_capture', 'expires_at', 'created', 'arrival_date', 'percent_off',
]);

const UNSAFE = new Set(['__proto__', 'constructor', 'prototype']);

function typed(key: string, value: any): any {
  if (typeof value !== 'string') return value;
  if (value === 'true') return true;
  if (value === 'false') return false;
  if (INTEGER_KEYS.has(key) && /^-?\d+(\.\d+)?$/.test(value)) return Number(value);
  return value;
}

/** Type every leaf, turn `{0: a, 1: b}` into `[a, b]`, and leave metadata as strings. */
function normalise(value: any, key: string): any {
  if (Array.isArray(value)) return value.map((v) => normalise(v, key));
  if (value === null || typeof value !== 'object') return typed(key, value);
  const keys = Object.keys(value);
  if (key === 'metadata') return Object.fromEntries(keys.map((k) => [k, String(value[k])]));
  if (keys.length > 0 && keys.every((k) => /^\d+$/.test(k))) {
    return keys.sort((a, b) => Number(a) - Number(b)).map((k) => normalise(value[k], key));
  }
  return Object.fromEntries(keys.map((k) => [k, normalise(value[k], k)]));
}

export function parseParams(raw: unknown): Record<string, any> {
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const out: Record<string, any> = {};
  for (const [flat, value] of Object.entries(raw as Record<string, any>)) {
    const path = [flat.replace(/\[.*$/, ''), ...[...flat.matchAll(/\[([^\]]*)\]/g)].map((m) => m[1] ?? '')];
    if (path.some((p) => UNSAFE.has(p))) continue;
    let node = out;
    path.forEach((segment, i) => {
      // `expand[]=customer`: an empty segment appends.
      const key = segment === '' ? String(Object.keys(node).length) : segment;
      if (i === path.length - 1) {
        node[key] = value;
        return;
      }
      if (node[key] === null || typeof node[key] !== 'object') node[key] = {};
      node = node[key];
    });
  }
  const result = normalise(out, '') as Record<string, any>;
  // `expand[]=a&expand[]=b` arrives as one repeated key, so flatten it.
  if (result.expand !== undefined) result.expand = [result.expand].flat(3).map(String);
  return result;
}

/** An error answered with Stripe's `{ error: {...} }` envelope. */
export class StripeError extends Error {
  constructor(
    readonly status: number,
    readonly body: { type: string; code?: string; message: string; param?: string; [k: string]: any }
  ) {
    super(body.message);
  }
}

export function invalid(message: string, param?: string, code?: string): StripeError {
  return new StripeError(400, { type: 'invalid_request_error', message, ...(param ? { param } : {}), ...(code ? { code } : {}) });
}

export function requireParams(params: Record<string, any>, ...names: string[]): void {
  for (const name of names) {
    if (params[name] === undefined || params[name] === '') throw invalid(`Missing required param: ${name}.`, name, 'parameter_missing');
  }
}

/** Keep the listed parameters; an empty string unsets a field, as in Stripe. */
export function pick(params: Record<string, any>, fields: readonly string[]): Record<string, any> {
  const out: Record<string, any> = {};
  for (const f of fields) if (params[f] !== undefined) out[f] = params[f] === '' ? null : params[f];
  return out;
}

/** Metadata updates merge key by key; an empty value deletes the key, and `metadata=''` clears all. */
export function mergeMetadata(current: Record<string, string>, change: any): Record<string, string> {
  if (change === undefined) return current ?? {};
  if (change === null || change === '') return {};
  const merged = { ...(current ?? {}), ...change };
  return Object.fromEntries(Object.entries(merged).filter(([, v]) => v !== '')) as Record<string, string>;
}

/** Match a record against a list endpoint's `created` filter (a timestamp or `{gt,gte,lt,lte}`). */
export function createdMatches(created: number, filter: any): boolean {
  if (filter === undefined) return true;
  if (typeof filter !== 'object') return created === Number(filter);
  return (
    (filter.gt === undefined || created > filter.gt) &&
    (filter.gte === undefined || created >= filter.gte) &&
    (filter.lt === undefined || created < filter.lt) &&
    (filter.lte === undefined || created <= filter.lte)
  );
}

/**
 * Stripe's search query language: `field:'value'`, `field~'substring'` and
 * numeric comparisons, negated with a leading `-` and joined by AND or OR (not
 * both), including `metadata['key']:'value'`.
 */
export function searchPredicate(query: unknown): (record: Record<string, any>) => boolean {
  const text = String(query ?? '').trim();
  if (!text) throw invalid('Missing required param: query.', 'query', 'parameter_missing');
  const clause = /^(-)?([\w.]+)(?:\[["']([^"']+)["']\])?\s*(:|~|>=|<=|>|<)\s*(?:"([^"]*)"|'([^']*)'|(-?[\w.]+))$/;
  const joiners = new Set([...text.matchAll(/\s(AND|OR)\s(?=(?:[^"']*["'][^"']*["'])*[^"']*$)/g)].map((m) => m[1]));
  if (joiners.size > 1) throw invalid('We were unable to parse your search query: AND and OR cannot be combined.', 'query');
  const tests = text.split(/\s(?:AND|OR)\s(?=(?:[^"']*["'][^"']*["'])*[^"']*$)/).map((part) => {
    const m = clause.exec(part.trim());
    if (!m) throw invalid(`We were unable to parse your search query near '${part.trim()}'.`, 'query');
    const [, negated, field = '', key, op] = m;
    const wanted = m[5] ?? m[6] ?? m[7] ?? '';
    return (r: Record<string, any>): boolean => {
      const value = key === undefined ? field.split('.').reduce<any>((v, k) => v?.[k], r) : r[field]?.[key];
      let hit = false;
      if (wanted === 'null') hit = value === null || value === undefined;
      else if (value !== null && value !== undefined) {
        const a = String(value).toLowerCase();
        const b = wanted.toLowerCase();
        if (op === ':') hit = a === b;
        else if (op === '~') hit = a.includes(b);
        else if (op === '>') hit = Number(value) > Number(wanted);
        else if (op === '>=') hit = Number(value) >= Number(wanted);
        else if (op === '<') hit = Number(value) < Number(wanted);
        else hit = Number(value) <= Number(wanted);
      }
      return negated ? !hit : hit;
    };
  });
  return (r) => (joiners.has('OR') ? tests.some((t) => t(r)) : tests.every((t) => t(r)));
}
