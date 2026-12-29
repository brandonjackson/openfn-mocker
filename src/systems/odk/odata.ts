import { problem } from './problem.js';

/**
 * The OData query options Central's two feeds take (submissions and entities):
 * $filter, $orderby, $top, $skip, $skiptoken, $count and $select. As on the
 * real server, $filter and $orderby reach only the `__id` and `__system/...`
 * columns, never a form field or dataset property.
 */

export type Row = Record<string, any>;
type Query = Record<string, any>;
type Expr = (row: Row) => any;

export const isTrue = (value: unknown) => String(value).toLowerCase() === 'true';
/** The value at `__system/updatedAt`, say. */
const at = (row: Row, path: string) => path.split('/').reduce<any>((v, k) => v?.[k], row);

/** Dates compare as instants, whatever precision or offset they were written in. */
function compare(a: any, b: any): number | undefined {
  if (a === null || a === undefined || b === null || b === undefined) return undefined;
  const date = (v: any) => (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}/.test(v) ? Date.parse(v.replace(' ', '+')) : NaN);
  const [x, y] = [date(a), date(b)];
  if (!Number.isNaN(x) && !Number.isNaN(y)) return x - y;
  const [m, n] = [Number(a), Number(b)];
  if (!Number.isNaN(m) && !Number.isNaN(n)) return m - n;
  return String(a) < String(b) ? -1 : String(a) > String(b) ? 1 : 0;
}
const same = (a: any, b: any) => (a ?? null) === null || (b ?? null) === null ? (a ?? null) === (b ?? null) : compare(a, b) === 0;

const PARTS: Record<string, (d: Date) => number> = {
  year: (d) => d.getUTCFullYear(), month: (d) => d.getUTCMonth() + 1, day: (d) => d.getUTCDate(),
  hour: (d) => d.getUTCHours(), minute: (d) => d.getUTCMinutes(), second: (d) => d.getUTCSeconds(),
};

/** Compile a $filter, resolving field names through `column`. */
function filter(text: string, column: (name: string) => string): Expr {
  const tokens = text.match(/'(?:[^']|'')*'|[()]|[^\s()]+/g) ?? [];
  let i = 0;
  const next = () => {
    if (i >= tokens.length) throw problem.badFilter('Fail at end of expression');
    return tokens[i++];
  };
  const close = () => {
    if (next() !== ')') throw problem.badFilter(`Unexpected character at ${text.length}`);
  };
  const operand = (): Expr => {
    const t = next();
    if (t === '(') {
      const inner = or();
      close();
      return inner;
    }
    if (t.startsWith("'")) return () => t.slice(1, -1).replace(/''/g, "'");
    if (t === 'null') return () => null;
    if (/^\d/.test(t)) return () => t;
    if (tokens[i] === '(' && (t in PARTS || t === 'now')) {
      i++;
      if (t === 'now') {
        close();
        return () => new Date().toISOString();
      }
      const arg = operand();
      close();
      return (row) => {
        const v = arg(row);
        return v ? PARTS[t](new Date(v)) : null;
      };
    }
    const path = column(t);
    return (row) => at(row, path);
  };
  const comparison = (): Expr => {
    if (tokens[i] === 'not') {
      i++;
      const inner = comparison();
      return (row) => !inner(row);
    }
    const left = operand();
    const op = tokens[i];
    const test: Record<string, (a: any, b: any) => boolean> = {
      eq: same, ne: (a, b) => !same(a, b),
      gt: (a, b) => (compare(a, b) ?? NaN) > 0, ge: (a, b) => (compare(a, b) ?? NaN) >= 0,
      lt: (a, b) => (compare(a, b) ?? NaN) < 0, le: (a, b) => (compare(a, b) ?? NaN) <= 0,
    };
    if (!(op in test)) return left;
    i++;
    const right = operand();
    return (row) => test[op](left(row), right(row));
  };
  const and = (): Expr => {
    const all = [comparison()];
    while (tokens[i] === 'and') i++, all.push(comparison());
    return (row) => all.every((e) => e(row));
  };
  const or = (): Expr => {
    const any = [and()];
    while (tokens[i] === 'or') i++, any.push(and());
    return (row) => any.some((e) => e(row));
  };
  const expr = or();
  if (i < tokens.length) throw problem.badFilter(`Unexpected character at ${text.indexOf(tokens[i])}`);
  return expr;
}

export interface Feed {
  /** Every row, deleted ones included, newest first. */
  rows: Row[];
  /** Columns $filter and $orderby accept. */
  columns: string[];
  /** The table's name in `@odata.context`. */
  table: string;
  /** Prefix some clients write before a column, e.g. `$root/Submissions/`. */
  root?: string;
  /** Columns $select accepts, when the server checks them. */
  selectable?: string[];
}

export function select(rows: Row[], $select: unknown, selectable?: string[]): Row[] {
  if (typeof $select !== 'string' || $select === '*') return rows;
  const wanted = $select.split(',').map((p) => p.trim());
  const unknown = selectable && wanted.find((p) => !selectable.includes(p.split('/')[0]));
  if (unknown) throw problem.propertyNotFound(unknown);
  return rows.map((row) => {
    const out: Row = {};
    for (const path of wanted) {
      const keys = path.split('/');
      const leaf = keys.pop()!;
      const from = keys.reduce<any>((v, k) => v?.[k], row);
      if (from?.[leaf] === undefined) continue;
      let into = out;
      for (const k of keys) into = into[k] ??= {};
      into[leaf] = from[leaf];
    }
    return out;
  });
}

/** Filter, but keep what the caller asked for; also used by the CSV exports. */
export function filtered(feed: Feed, $filter: unknown): Row[] {
  const column = (name: string) => {
    const bare = feed.root && name.startsWith(feed.root) ? name.slice(feed.root.length) : name;
    if (!feed.columns.includes(bare)) throw problem.unsupportedField(name);
    return bare;
  };
  const text = typeof $filter === 'string' && $filter ? $filter : undefined;
  const test = text ? filter(text, column) : () => true;
  // Deleted rows are hidden unless the filter speaks of them.
  const showDeleted = text?.includes('__system/deletedAt');
  return feed.rows.filter((row) => (showDeleted || !row.__system.deletedAt) && test(row));
}

/** Answer one request to a feed. `url` is the table's own address, without its query. */
export function answer(feed: Feed, query: Query, url: string): Row {
  let rows = filtered(feed, query.$filter);
  const total = rows.length;
  if (typeof query.$orderby === 'string') {
    const keys = query.$orderby.split(',').map((clause) => {
      const [name, order = 'asc'] = clause.trim().split(/\s+/);
      const bare = feed.root && name.startsWith(feed.root) ? name.slice(feed.root.length) : name;
      if (!feed.columns.includes(bare)) throw problem.unsupportedField(name);
      if (!/^(asc|desc)$/i.test(order)) throw problem.unsupportedField(order);
      return { path: bare, sign: order.toLowerCase() === 'desc' ? -1 : 1 };
    });
    rows = [...rows].sort((a, b) => {
      for (const { path, sign } of keys) {
        const c = sign * (compare(at(a, path) ?? '', at(b, path) ?? '') ?? 0);
        if (c) return c;
      }
      return 0;
    });
  }
  let start = Math.max(0, Number.parseInt(query.$skip, 10) || 0);
  if (query.$skiptoken) {
    // "01", then the last row sent, as base64 JSON.
    let id: unknown;
    try {
      id = JSON.parse(Buffer.from(String(query.$skiptoken).slice(2), 'base64').toString()).id;
    } catch {
      throw problem.invalidSkiptoken();
    }
    start = rows.findIndex((r) => r.__id === id) + 1;
    if (!start) throw problem.invalidSkiptoken();
  }
  const top = Number.parseInt(query.$top, 10);
  const page = Number.isNaN(top) ? rows.slice(start) : rows.slice(start, start + Math.max(0, top));
  const more = page.length > 0 && start + page.length < rows.length;
  const link = () => {
    const params = new URLSearchParams(Object.entries(query).filter(([k]) => k !== '$skip' && k !== '$skiptoken').map(([k, v]): [string, string] => [k, String(v)]));
    params.set('$skiptoken', `01${Buffer.from(JSON.stringify({ id: page[page.length - 1].__id })).toString('base64')}`);
    return `${url}?${params}`;
  };
  return {
    value: select(page, query.$select, feed.selectable),
    '@odata.context': `${url.slice(0, url.lastIndexOf('/'))}/$metadata#${feed.table}`,
    ...(more ? { '@odata.nextLink': link() } : {}),
    ...(isTrue(query.$count) ? { '@odata.count': total } : {}),
  };
}
