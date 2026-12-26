/**
 * DHIS2's metadata query parameters: `filter`, `query`, `order`, `fields`,
 * `paging`, `page` and `pageSize`, and the `{ pager, "<resource>": [...] }`
 * envelope they produce. Behaviour checked against the project's own 2.43.3
 * demo instance (play.im.dhis2.org) in December 2026.
 */

export type Query = Record<string, any>;

interface FilterClause {
  field: string;
  op: string;
  value: string;
}

/** Every value of a repeatable query parameter. */
export const many = (v: unknown): string[] =>
  v === undefined || v === null ? [] : (Array.isArray(v) ? v : [v]).map(String);

/** Parse DHIS2 `?filter=field:op:value` params (repeatable). */
function parseFilters(query: Query): FilterClause[] {
  const out: FilterClause[] = [];
  for (const entry of many(query.filter)) {
    const parts = entry.split(':');
    if (parts.length < 2) continue;
    const [field, op, ...rest] = parts;
    out.push({ field, op, value: rest.join(':') });
  }
  return out;
}

/** The values a dotted property path reaches (`organisationUnitGroups.id` fans out over the list). */
function valuesAt(item: any, path: string): any[] {
  let cur: any[] = [item];
  for (const key of path.split('.')) {
    cur = cur
      .flatMap((v) => (Array.isArray(v) ? v : [v]))
      .map((v) => (key === 'displayName' ? v?.displayName ?? v?.name : v?.[key]))
      .filter((v) => v !== undefined && v !== null);
  }
  return cur;
}

const compare = (a: unknown, b: unknown): number => {
  const [x, y] = [Number(a), Number(b)];
  if (a !== '' && b !== '' && !Number.isNaN(x) && !Number.isNaN(y)) return x - y;
  return String(a).localeCompare(String(b));
};

function matches(item: any, { field, op: rawOp, value }: FilterClause): boolean {
  const values = valuesAt(item, field);
  const any = (test: (v: string) => boolean) => values.some((v) => test(String(v)));
  const lower = value.toLowerCase();
  const list = value.replace(/^\[|\]$/g, '').split(',');
  switch (rawOp) {
    case 'eq':
      return any((v) => v === value);
    case 'ieq':
      return any((v) => v.toLowerCase() === lower);
    case 'ne':
    case 'neq':
    case '!eq':
      return !any((v) => v === value);
    case 'like':
      return any((v) => v.includes(value));
    case 'ilike':
    case 'token':
      return any((v) => v.toLowerCase().includes(lower));
    case '!like':
      return !any((v) => v.includes(value));
    case '!ilike':
      return !any((v) => v.toLowerCase().includes(lower));
    case '$like':
      return any((v) => v.startsWith(value));
    case '$ilike':
      return any((v) => v.toLowerCase().startsWith(lower));
    case 'like$':
      return any((v) => v.endsWith(value));
    case 'ilike$':
      return any((v) => v.toLowerCase().endsWith(lower));
    case 'in':
      return any((v) => list.includes(v));
    case '!in':
      return !any((v) => list.includes(v));
    case 'gt':
      return any((v) => compare(v, value) > 0);
    case 'ge':
    case 'gte':
      return any((v) => compare(v, value) >= 0);
    case 'lt':
      return any((v) => compare(v, value) < 0);
    case 'le':
    case 'lte':
      return any((v) => compare(v, value) <= 0);
    case 'null':
      return values.length === 0;
    case '!null':
      return values.length > 0;
    default:
      return true;
  }
}

function applyFilters(items: any[], query: Query): any[] {
  const filters = parseFilters(query);
  let out = items;
  if (filters.length) {
    const any = String(query.rootJunction ?? 'AND').toUpperCase() === 'OR';
    out = out.filter((item) => (any ? filters.some((f) => matches(item, f)) : filters.every((f) => matches(item, f))));
  }
  // `query` is the free-text search over name, code and id.
  if (typeof query.query === 'string' && query.query) {
    const q = query.query.toLowerCase();
    out = out.filter((i) => [i.name, i.code, i.id].some((v) => String(v ?? '').toLowerCase().includes(q)));
  }
  const [by, direction] = String(many(query.order)[0] ?? '').split(':');
  if (by) {
    const sign = direction?.toLowerCase().includes('desc') ? -1 : 1;
    out = [...out].sort((a, b) => sign * compare(valuesAt(a, by)[0] ?? '', valuesAt(b, by)[0] ?? ''));
  }
  return out;
}

// ---------------------------------------------------------------------------
// Field filtering (`?fields=`), as DHIS2's FieldFilterService applies it to
// metadata reads: a list defaults to the ID_NAME preset (`id,displayName`), a
// single object to `*`, and a nested reference that is not itself expanded
// with `[...]` comes back id-only (FieldPathHelper.expandReference).
// ---------------------------------------------------------------------------

interface FieldNode {
  name: string;
  children?: FieldNode[];
  /** `!name`: leave the field out of a preset or `*`. */
  exclude?: boolean;
  /** `::size`, `~rename(x)`: applied in order to the field's value. */
  transforms?: { name: string; arg?: string }[];
}

const FIELD_PRESETS: Record<string, string[]> = {
  all: ['*'],
  owner: ['*'],
  persisted: ['*'],
  simple: ['*'],
  id: ['id'],
  code: ['code'],
  idName: ['id', 'displayName'],
  identifiable: ['id', 'name', 'code', 'created', 'lastUpdated', 'lastUpdatedBy'],
  nameable: ['id', 'name', 'shortName', 'description', 'code', 'created', 'lastUpdated'],
};

/** Parse a DHIS2 field expression (`id,name,parent[id,name],groups::size,:nameable`) into a tree. */
function parseFields(spec: string): FieldNode[] {
  const parts: string[] = [];
  let depth = 0;
  let cur = '';
  for (const ch of spec) {
    if (ch === '[' || ch === '(') depth++;
    if (ch === ']' || ch === ')') depth--;
    if (ch === ',' && depth === 0) {
      parts.push(cur);
      cur = '';
    } else cur += ch;
  }
  parts.push(cur);
  const out: FieldNode[] = [];
  for (const raw of parts.map((p) => p.trim()).filter(Boolean)) {
    if (raw.startsWith('!')) {
      out.push({ name: raw.slice(1), exclude: true });
      continue;
    }
    if (raw.startsWith(':')) {
      for (const f of FIELD_PRESETS[raw.slice(1)] ?? ['*']) out.push({ name: f });
      continue;
    }
    // name, then any transformers, then an optional [sub-selection].
    const open = raw.indexOf('[');
    const children = open > 0 ? parseFields(raw.slice(open + 1, raw.lastIndexOf(']'))) : undefined;
    const rest = open > 0 ? raw.slice(0, open) + raw.slice(raw.lastIndexOf(']') + 1) : raw;
    const [name, ...transforms] = rest.split(/::|~|\|/);
    out.push({
      name,
      ...(children ? { children } : {}),
      ...(transforms.length
        ? {
            transforms: transforms.map((t) => {
              const m = /^(\w+)(?:\((.*)\))?$/.exec(t);
              return { name: m?.[1] ?? t, arg: m?.[2] };
            }),
          }
        : {}),
    });
  }
  return out;
}

const isPlainObject = (v: unknown): v is Record<string, any> =>
  v !== null && typeof v === 'object' && !Array.isArray(v);

/** A nested value with no sub-selection: references collapse to `{ id }`. */
function defaultValue(v: any): any {
  if (Array.isArray(v)) return v.map(defaultValue);
  if (isPlainObject(v) && typeof v.id === 'string') return { id: v.id };
  return v;
}

/** Project one object through a field tree. */
function project(obj: any, fields: FieldNode[]): any {
  if (Array.isArray(obj)) return obj.map((o) => project(o, fields));
  if (!isPlainObject(obj)) return obj;
  const src: Record<string, any> =
    typeof obj.name === 'string' && obj.displayName === undefined ? { ...obj, displayName: obj.name } : obj;
  const out: Record<string, any> = {};
  if (fields.some((f) => f.name === '*')) {
    for (const [k, v] of Object.entries(src)) out[k] = defaultValue(v);
  }
  for (const f of fields) {
    if (f.exclude || f.name === '*' || !(f.name in src)) continue;
    let key = f.name;
    let value = f.children ? project(src[f.name], f.children) : defaultValue(src[f.name]);
    for (const t of f.transforms ?? []) {
      const size = Array.isArray(value) || typeof value === 'string' ? value.length : value;
      if (t.name === 'size') value = size;
      else if (t.name === 'isEmpty') value = size === 0;
      else if (t.name === 'isNotEmpty') value = size !== 0;
      else if (t.name === 'rename' && t.arg) key = t.arg;
      else if (t.name === 'pluck' && Array.isArray(value)) value = value.map((v) => v?.[t.arg || 'id']);
    }
    out[key] = value;
  }
  for (const f of fields) if (f.exclude) delete out[f.name];
  return out;
}

/** The `fields` expression of a request, if it sent one. */
export const fieldsOf = (query: Query): string | undefined => {
  const spec = [...many(query.fields), ...many(query['fields[]'])].join(',');
  return spec.trim() ? spec : undefined;
};

/** Apply `?fields=` (or the default for a list / a single object) to a metadata read. */
export function selectFields(value: any, query: Query, list: boolean): any {
  const spec = fieldsOf(query);
  const fields = spec ? parseFields(spec) : list ? FIELD_PRESETS.idName.map((name) => ({ name })) : [{ name: '*' }];
  return project(value, fields);
}

/** `paging=false` (metadata, tracker) or its older spelling `skipPaging=true` turns paging off. */
export const unpaged = (query: Query): boolean => String(query.paging) === 'false' || String(query.skipPaging) === 'true';

/** `page` and `pageSize`, with DHIS2's defaults, and the slice they select. */
export function pageOf<T>(items: T[], query: Query): { page: number; pageSize: number; pageCount: number; slice: T[] } {
  const page = Math.max(1, parseInt(String(query.page ?? '1'), 10) || 1);
  const pageSize = Math.max(1, parseInt(String(query.pageSize ?? '50'), 10) || 50);
  const start = (page - 1) * pageSize;
  return { page, pageSize, pageCount: Math.ceil(items.length / pageSize), slice: items.slice(start, start + pageSize) };
}

/** The same request, one page on (DHIS2's `pager.nextPage` / `prevPage` links). */
function pageLink(url: string, query: Query, page: number): string {
  const params = new URLSearchParams();
  for (const [k, v] of Object.entries({ ...query, page })) for (const one of many(v)) params.append(k, one);
  return `${url}?${params}`;
}

/**
 * Build a DHIS2 list envelope `{ pager, "<resourceType>": [...] }`. `url` is the
 * collection's absolute URL, for the pager's links. `allFields` renders whole
 * objects when no `fields` is sent, as the legacy tracker lists do (2.40's
 * controllers use getFieldsFromRequestOrAll); metadata lists default to
 * id,displayName.
 */
export function listEnvelope(resourceType: string, all: any[], query: Query, url: string, allFields = false): any {
  const filtered = applyFilters(all, query);
  const render = (item: any) => (allFields && fieldsOf(query) === undefined ? item : selectFields(item, query, true));
  if (unpaged(query)) return { [resourceType]: filtered.map(render) };
  const { page, pageSize, pageCount, slice } = pageOf(filtered, query);
  return {
    pager: {
      page,
      pageSize,
      pageCount,
      total: filtered.length,
      ...(page < pageCount ? { nextPage: pageLink(url, query, page + 1) } : {}),
      ...(page > 1 ? { prevPage: pageLink(url, query, page - 1) } : {}),
    },
    [resourceType]: slice.map(render),
  };
}
