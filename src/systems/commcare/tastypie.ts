import type { FastifyReply } from 'fastify';

/**
 * How CommCare's Data API pages and refuses, which it inherits from
 * django-tastypie. A missing record is a 404 with an empty body, and
 * `meta.next` is a bare query string, not a URL.
 */
export type Row = Record<string, any>;
export type Query = Record<string, any>;

/** A refusal: thrown by a handler, answered as `{ error }` (or with `body`). */
export class Refused extends Error {
  constructor(public status: number, message: string, public body?: unknown) {
    super(message);
  }
}
export const bad = (message: string) => new Refused(400, message);
/** Tastypie's own 404 has no body. */
export const missing = () => new Refused(404, '', '');

export function answer(reply: FastifyReply, run: () => unknown): unknown {
  try {
    return run();
  } catch (e) {
    if (!(e instanceof Refused)) throw e;
    reply.code(e.status);
    if (e.body === '') {
      reply.type('text/html; charset=utf-8');
      return '';
    }
    return e.body ?? { error: e.message };
  }
}

export const first = (v: any): any => (Array.isArray(v) ? v[0] : v);
export const isTrue = (v: any) => String(first(v)).toLowerCase() === 'true';

function whole(q: Query, key: string, fallback: number): number {
  const raw = first(q[key]);
  if (raw === undefined) return fallback;
  const n = Number(raw);
  if (!Number.isInteger(n)) throw bad(`Invalid ${key} '${raw}' provided. Please provide ${key === 'limit' ? 'a positive integer' : 'an integer'}.`);
  if (n < 0) throw bad(`Invalid ${key} '${raw}' provided. Please provide a positive integer >= 0.`);
  return n;
}

export interface Paging {
  /** Page size when the caller gives none. 0 means "as many as allowed". */
  limit?: number;
  max?: number;
  /** `none`: every record, count only. `compat`: every record, null paging keys. `uncounted`: always a next page. */
  style?: 'none' | 'compat' | 'uncounted';
}

export function page(all: Row[], q: Query, render: (r: Row) => Row, { limit: dflt = 20, max = 1000, style }: Paging = {}) {
  if (style === 'none') return { objects: all.map(render), meta: { total_count: all.length } };
  if (style === 'compat') {
    return { meta: { limit: null, next: null, offset: 0, previous: null, total_count: all.length }, objects: all.map(render) };
  }
  const offset = whole(q, 'offset', 0);
  const asked = whole(q, 'limit', dflt);
  const limit = !asked || asked > max ? max : asked;
  const link = (o: number) => {
    const p = new URLSearchParams();
    for (const [k, v] of Object.entries(q)) {
      if (k !== 'limit' && k !== 'offset') for (const one of [v].flat()) p.append(k, String(one));
    }
    p.set('limit', String(limit));
    p.set('offset', String(o));
    return `?${p}`;
  };
  return {
    meta: {
      limit,
      next: style === 'uncounted' || offset + limit < all.length ? link(offset + limit) : null,
      offset,
      previous: offset - limit < 0 ? null : link(offset - limit),
      total_count: style === 'uncounted' ? null : all.length,
    },
    objects: all.slice(offset, offset + limit).map(render),
  };
}

/** `field.gte=` / `field__gte=` / `field_start=` style ranges. A bare date covers the whole day on `lte`. */
export function inRange(value: string | null | undefined, op: string, bound: string): boolean {
  const t = Date.parse(value ?? '');
  const day = /^\d{4}-\d\d-\d\d$/.test(bound);
  const b = Date.parse(op === 'lte' && day ? `${bound}T23:59:59.999Z` : bound);
  if (Number.isNaN(b)) throw bad(`Cannot parse datetime '${bound}'`);
  if (Number.isNaN(t)) return false;
  return op === 'gte' ? t >= b : op === 'gt' ? t > b : op === 'lte' ? t <= b : t < b;
}

export function sorted(rows: Row[], order: string | undefined, allowed: Record<string, string>, dflt: string): Row[] {
  const by = first(order) ?? dflt;
  const desc = by.startsWith('-');
  const name = desc ? by.slice(1) : by;
  if (!(name in allowed)) throw bad(`The '${name}' field does not allow ordering.`);
  const key = allowed[name];
  return [...rows].sort((a, b) => (desc ? -1 : 1) * String(a[key] ?? '').localeCompare(String(b[key] ?? '')));
}
