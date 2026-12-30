import type { DataStore } from '../../store.js';
import { COMPARTMENTS, ELEMENTS, SEARCH_PARAMS } from './r4.js';
import { FhirError } from './outcome.js';

/**
 * FHIR R4 search (https://hl7.org/fhir/R4/search.html) over the store, driven by
 * HL7's own SearchParameter definitions (r4.ts). Supported: every token,
 * reference, string, date, uri, quantity and number parameter with its
 * modifiers and prefixes, chaining (`patient.name`), `_has`, `_include` /
 * `_revinclude`, `_sort`, `_count`, `_summary` and `_elements`. Composite and
 * special parameters are refused by name rather than ignored.
 */

export type Resource = Record<string, any> & { resourceType: string; id: string };
/** Query parameters as received: a repeated one is an array. */
export type Params = Record<string, unknown>;

export const isResourceType = (t: string): boolean => Object.hasOwn(ELEMENTS, t);
export const RESOURCE_TYPES: string[] = Object.keys(ELEMENTS);

interface ParamDef {
  type: string;
  paths: string[];
}

const parsed = new Map<string, Map<string, ParamDef>>();
export function searchParamsOf(type: string): Map<string, ParamDef> {
  let defs = parsed.get(type);
  if (!defs) {
    defs = new Map(
      (SEARCH_PARAMS[type] ?? '')
        .split(' ')
        .filter(Boolean)
        .map((entry) => {
          const eq = entry.indexOf('=');
          return [entry.slice(0, eq), { type: entry[eq + 1], paths: entry.slice(eq + 3).split('|').filter(Boolean) }];
        })
    );
    parsed.set(type, defs);
  }
  return defs;
}

/** Parameters every resource type has (Resource and DomainResource). */
const COMMON: Record<string, ParamDef> = {
  _id: { type: 't', paths: ['id'] },
  _lastUpdated: { type: 'd', paths: ['meta.lastUpdated'] },
  _tag: { type: 't', paths: ['meta.tag'] },
  _security: { type: 't', paths: ['meta.security'] },
  _profile: { type: 'u', paths: ['meta.profile'] },
  _source: { type: 'u', paths: ['meta.source'] },
};

/** Parameters that shape the result instead of selecting resources. */
const RESULT_PARAMS = new Set([
  '_sort', '_count', '_offset', '_include', '_revinclude', '_summary', '_elements', '_total',
  '_format', '_pretty', '_type', '_contained', '_containedType',
]);

/* ---- reading values out of a resource ---------------------------------- */

const CHOICE = /^(?:Base64Binary|Boolean|Canonical|Code|Date|DateTime|Decimal|Id|Instant|Integer|String|Time|Uri|Address|Age|Attachment|CodeableConcept|Coding|Duration|Identifier|Period|Quantity|Range|Ratio|Reference|SampledData|Timing)$/;
const asArray = (v: any): any[] => (v === undefined || v === null ? [] : Array.isArray(v) ? v : [v]);

/** The values at a path in r4.ts's small path language. */
export function valuesAt(resource: any, path: string): any[] {
  if (path.endsWith('!')) return [step(resource, path.slice(0, -1)).some((v) => v !== false)];
  return path.split('.').reduce<any[]>((nodes, seg) => nodes.flatMap((n) => step(n, seg)), [resource]);
}

function step(node: any, seg: string): any[] {
  if (!node || typeof node !== 'object') return [];
  const m = /^(\w+)(?:#(\w+)|\?(\w+)=([\w-]+)|>(\w+))?$/.exec(seg);
  if (!m) return [];
  const [, name, cast, key, want, target] = m;
  if (cast) return asArray(node[name + cast[0].toUpperCase() + cast.slice(1)]);
  let vals = asArray(node[name]);
  if (!vals.length) {
    // A choice element (`effective`) is stored under its typed name (`effectiveDateTime`).
    vals = Object.keys(node)
      .filter((k) => k.startsWith(name) && CHOICE.test(k.slice(name.length)))
      .flatMap((k) => asArray(node[k]));
  }
  if (key) vals = vals.filter((v) => v?.[key] === want);
  if (target) vals = vals.filter((v) => referenceParts(v)?.type === target);
  return vals;
}

/** `Patient/1`, `http://host/fhir/Patient/1/_history/2` or `{ reference }` → its type and id. */
export function referenceParts(ref: any): { type?: string; id: string } | undefined {
  const text = typeof ref === 'string' ? ref : ref?.reference;
  if (typeof text !== 'string' || !text) return undefined;
  const segs = text.replace(/\/_history\/.*$/, '').split('/');
  const id = segs[segs.length - 1];
  const type = segs[segs.length - 2];
  return type && isResourceType(type) ? { type, id } : { id: text };
}

/* ---- dates --------------------------------------------------------------- */

/** The instants a partial date covers: `2024-02` is the whole of February. */
function dateRange(text: string): [number, number] | undefined {
  const m = /^(\d{4})(?:-(\d\d)(?:-(\d\d)(?:T(\d\d):(\d\d)(?::(\d\d)(\.\d+)?)?(Z|[+-]\d\d:\d\d)?)?)?)?$/.exec(text.replace(' ', '+'));
  if (!m) return undefined;
  const [, y, mo, d, h, mi, s, frac, zone] = m;
  const from = Date.parse(`${y}-${mo ?? '01'}-${d ?? '01'}T${h ?? '00'}:${mi ?? '00'}:${s ?? '00'}${frac ?? ''}${zone ?? 'Z'}`);
  if (Number.isNaN(from)) return undefined;
  if (frac) return [from, from];
  if (s) return [from, from + 999];
  if (h) return [from, from + 59_999];
  if (d) return [from, from + 86_399_999];
  if (mo) return [from, Date.UTC(+y, +mo, 1) - 1];
  return [from, Date.UTC(+y + 1, 0, 1) - 1];
}

function valueRange(v: any): [number, number] | undefined {
  if (typeof v === 'string') return dateRange(v);
  if (!v || typeof v !== 'object') return undefined;
  if (v.start !== undefined || v.end !== undefined) {
    return [v.start ? dateRange(v.start)?.[0] ?? -Infinity : -Infinity, v.end ? dateRange(v.end)?.[1] ?? Infinity : Infinity];
  }
  if (Array.isArray(v.event)) {
    const ranges = v.event.map((e: string) => dateRange(e)).filter(Boolean) as Array<[number, number]>;
    return ranges.length ? [Math.min(...ranges.map((r) => r[0])), Math.max(...ranges.map((r) => r[1]))] : undefined;
  }
  return undefined;
}

function splitPrefix(text: string): [string, string] {
  const m = /^(eq|ne|gt|lt|ge|le|sa|eb|ap)(?=[\d+-.])/.exec(text);
  return m ? [m[1], text.slice(2)] : ['eq', text];
}

/** Compare a stored range [a, b] with a searched range [x, y], per search.html#prefix. */
function compareRanges(prefix: string, [a, b]: [number, number], [x, y]: [number, number]): boolean {
  switch (prefix) {
    case 'ne': return !(a >= x && b <= y);
    case 'gt': return b > y;
    case 'lt': return a < x;
    case 'ge': return b > y || (a >= x && b <= y);
    case 'le': return a < x || (a >= x && b <= y);
    case 'sa': return a > y;
    case 'eb': return b < x;
    case 'ap': return a <= y && b >= x;
    default: return a >= x && b <= y;
  }
}

/* ---- matching one value ---------------------------------------------------- */

const lower = (v: unknown): string => String(v).toLowerCase();

function tokenMatches(v: any, want: string): boolean {
  const bar = want.indexOf('|');
  const system = bar < 0 ? undefined : want.slice(0, bar);
  const code = bar < 0 ? want : want.slice(bar + 1);
  const hit = (s: unknown, c: unknown): boolean =>
    (system === undefined || (system === '' ? s === undefined : s === system)) && (code === '' ? system !== undefined : lower(c ?? '') === lower(code));
  if (v === null || typeof v !== 'object') return hit(undefined, v) || (system !== undefined && system !== '' && lower(v) === lower(code));
  if (Array.isArray(v.coding)) return v.coding.some((c: any) => hit(c.system, c.code));
  if ('value' in v) return hit(v.system, v.value); // Identifier, ContactPoint
  return hit(v.system, v.code); // Coding
}

const texts = (v: any): string[] =>
  v === null || v === undefined ? [] : typeof v === 'object' ? Object.entries(v).filter(([k]) => !['use', 'period', 'extension', 'id'].includes(k)).flatMap(([, x]) => asArray(x).flatMap(texts)) : [String(v)];

/** Accents and case do not count (search.html#string). */
const fold = (s: string): string => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();

function matchValue(def: ParamDef, name: string, modifier: string | undefined, v: any, want: string): boolean {
  switch (def.type) {
    case 't':
      if (modifier === 'text') return texts([v?.text, v?.display, ...asArray(v?.coding).map((c: any) => c.display)].filter(Boolean)).some((t) => fold(t).includes(fold(want)));
      return tokenMatches(v, want);
    case 's':
      if (modifier === 'exact') return texts(v).some((t) => t === want);
      if (modifier === 'contains') return texts(v).some((t) => fold(t).includes(fold(want)));
      return texts(v).some((t) => fold(t).startsWith(fold(want)));
    case 'u':
      if (modifier === 'below') return String(v).startsWith(want);
      if (modifier === 'above') return want.startsWith(String(v));
      return String(v) === want;
    case 'r': {
      if (modifier === 'identifier') return v?.identifier !== undefined && tokenMatches(v.identifier, want);
      const has = referenceParts(v);
      const asked = referenceParts(want);
      if (!has || !asked) return false;
      if (modifier && has.type !== modifier) return false;
      return has.id === asked.id && (asked.type === undefined || has.type === asked.type);
    }
    case 'd': {
      const [prefix, date] = splitPrefix(want);
      const x = dateRange(date);
      if (!x) throw new FhirError(400, 'invalid', `Invalid date/time format for parameter ${name}: "${want}"`);
      const a = valueRange(v);
      return a !== undefined && compareRanges(prefix, a, x);
    }
    case 'q':
    case 'n': {
      const [prefix, rest] = splitPrefix(want);
      const [num, system, unit] = rest.split('|');
      const n = Number(num);
      if (num === '' || Number.isNaN(n)) throw new FhirError(400, 'invalid', `Invalid number for parameter ${name}: "${want}"`);
      if (unit && v?.code !== unit && v?.unit !== unit) return false;
      if (system && v?.system !== system) return false;
      const got = Number(typeof v === 'object' ? v?.value : v);
      if (Number.isNaN(got)) return false;
      // The searched number stands for its own precision: 100 is 99.5 to 100.5.
      const decimals = /\.(\d+)/.exec(num)?.[1].length ?? 0;
      const half = prefix === 'ap' ? Math.abs(n) * 0.1 : 0.5 * 10 ** -decimals;
      if (['eq', 'ne', 'ap'].includes(prefix)) return compareRanges(prefix, [got, got], [n - half, n + half]);
      return compareRanges(prefix, [got, got], [n, n]);
    }
    default:
      return false;
  }
}

/** Split on commas that are not escaped (`\,`). */
const alternatives = (v: string): string[] => v.split(/(?<!\\),/).map((x) => x.replace(/\\([,|$\\])/g, '$1'));

/* ---- matching a resource ----------------------------------------------------- */

export class Searcher {
  constructor(private readonly store: DataStore) {}

  all(type: string): Resource[] {
    return this.store.list(type) as Resource[];
  }

  private def(type: string, name: string): ParamDef {
    const def = COMMON[name] ?? searchParamsOf(type).get(name);
    if (!def) {
      const valid = [...Object.keys(COMMON), ...searchParamsOf(type).keys()].sort();
      throw new FhirError(400, 'processing', `Unknown search parameter "${name}" for resource type "${type}". Valid search parameters for this search are: [${valid.join(', ')}]`);
    }
    if (!def.paths.length) throw new FhirError(400, 'not-supported', `This mock does not support the ${def.type === 'c' ? 'composite' : 'special'} search parameter "${name}" of ${type}`);
    return def;
  }

  /** Does the resource satisfy one `name=value` pair? Commas are alternatives. */
  private satisfies(res: Resource, rawName: string, value: string): boolean {
    if (rawName.startsWith('_has:')) {
      const [, from, link, ...rest] = rawName.split(':');
      const inner = rest.join(':');
      if (!isResourceType(from) || !link || !inner) throw new FhirError(400, 'invalid', `Cannot read "${rawName}": use _has:[type]:[reference parameter]:[parameter]`);
      return this.all(from).some((other) => this.satisfies(other, link, `${res.resourceType}/${res.id}`) && this.satisfies(other, inner, value));
    }
    if (rawName === '_text' || rawName === '_content') return fold(JSON.stringify(rawName === '_text' ? res.text ?? '' : res)).includes(fold(value));
    if (rawName === '_list') {
      const list = this.store.get('List', value.replace(/^List\//, ''));
      return asArray(list?.entry).some((e: any) => referenceParts(e.item)?.type === res.resourceType && referenceParts(e.item)?.id === res.id);
    }

    // Chaining: `patient.name=x`, `subject:Patient.name=x`.
    const chain = /^([\w-]+)(?::(\w+))?\.(.+)$/.exec(rawName);
    if (chain) {
      const [, link, only, rest] = chain;
      const def = this.def(res.resourceType, link);
      if (def.type !== 'r') throw new FhirError(400, 'invalid', `"${link}" is not a reference parameter, so "${rawName}" cannot be chained`);
      return def.paths.flatMap((p) => valuesAt(res, p)).some((v) => {
        const target = this.resolve(v);
        return target !== undefined && (!only || target.resourceType === only) && this.satisfies(target, rest, value);
      });
    }

    const [name, modifier] = rawName.split(':');
    const def = this.def(res.resourceType, name);
    const values = def.paths.flatMap((p) => valuesAt(res, p));
    if (modifier === 'missing') return (values.length === 0) === (value === 'true');
    const hit = alternatives(value).some((want) => values.some((v) => matchValue(def, name, modifier, v, want)));
    return modifier === 'not' ? !hit : hit;
  }

  /** The resource a reference points at, when this server has it. */
  resolve(ref: any): Resource | undefined {
    const parts = referenceParts(ref);
    return parts?.type ? (this.store.get(parts.type, parts.id) as Resource | undefined) : undefined;
  }

  /** The filters among `params`, as name/value pairs; empty values are dropped, as HAPI does. */
  private filters(params: Params): Array<[string, string]> {
    return Object.entries(params)
      .filter(([k]) => !RESULT_PARAMS.has(k.split(':')[0]))
      .flatMap(([k, v]) => asArray(v).map((x): [string, string] => [k, String(x)]))
      .filter(([, v]) => v !== '');
  }

  /** Resources of one type that satisfy every parameter, in `_sort` order. */
  find(type: string, params: Params): Resource[] {
    const filters = this.filters(params);
    // Reject unknown names even when there is nothing to search.
    for (const [k] of filters) {
      const name = k.split(/[:.]/)[0];
      if (!['_has', '_text', '_content', '_list'].includes(name)) this.def(type, name);
    }
    const found = this.all(type).filter((res) => filters.every(([k, v]) => this.satisfies(res, k, v)));
    return this.sort(type, found, params._sort);
  }

  private sort(type: string, found: Resource[], sort: unknown): Resource[] {
    const keys = asArray(sort).flatMap((s) => String(s).split(',')).filter(Boolean);
    if (!keys.length) return found;
    const defs = keys.map((k) => ({ desc: k.startsWith('-'), def: this.def(type, k.replace(/^-/, '')) }));
    const keyOf = (res: Resource, def: ParamDef, desc: boolean): number | string | undefined => {
      const vals = def.paths.flatMap((p) => valuesAt(res, p)).map((v) => {
        if (def.type === 'd') return valueRange(v)?.[desc ? 1 : 0];
        if (def.type === 'q' || def.type === 'n') return Number(typeof v === 'object' ? v?.value : v);
        return fold(texts(v)[0] ?? '');
      }).filter((v) => v !== undefined) as Array<number | string>;
      return vals.sort((a, b) => (a < b ? -1 : a > b ? 1 : 0))[desc ? vals.length - 1 : 0];
    };
    return found
      .map((res, i) => ({ res, i, keys: defs.map(({ def, desc }) => keyOf(res, def, desc)) }))
      .sort((a, b) => {
        for (let k = 0; k < defs.length; k++) {
          const [x, y] = [a.keys[k], b.keys[k]];
          if (x === y) continue;
          if (x === undefined) return 1; // no value sorts last either way
          if (y === undefined) return -1;
          return (x < y ? -1 : 1) * (defs[k].desc ? -1 : 1);
        }
        return a.i - b.i;
      })
      .map((x) => x.res);
  }

  /** Resources that `_include` and `_revinclude` add to a page of matches. */
  included(matches: Resource[], params: Params): Resource[] {
    const key = (r: Resource): string => `${r.resourceType}/${r.id}`;
    const seen = new Set(matches.map(key));
    const out: Resource[] = [];
    const add = (r: Resource | undefined): void => {
      if (r && !seen.has(key(r))) {
        seen.add(key(r));
        out.push(r);
      }
    };
    const directives = (name: string): Array<{ spec: string[]; iterate: boolean }> =>
      Object.entries(params)
        .filter(([k]) => k === name || k === `${name}:iterate` || k === `${name}:recurse`)
        .flatMap(([k, v]) => asArray(v).map((x) => ({ spec: String(x).split(':'), iterate: k !== name })));
    const linkPaths = (type: string, param: string): string[] =>
      param === '*' ? [...searchParamsOf(type).values()].filter((d) => d.type === 'r').flatMap((d) => d.paths) : this.def(type, param).paths;

    for (let size = -1; size !== out.length; ) {
      const first = size === -1;
      size = out.length;
      for (const { spec: [type, param = '*', target], iterate } of directives('_include')) {
        if (!first && !iterate) continue;
        for (const res of iterate ? [...matches, ...out] : matches) {
          if (type !== '*' && res.resourceType !== type) continue;
          for (const p of linkPaths(res.resourceType, param)) {
            for (const v of valuesAt(res, p)) if (!target || referenceParts(v)?.type === target) add(this.resolve(v));
          }
        }
      }
      for (const { spec: [type, param = '*'], iterate } of directives('_revinclude')) {
        if (!first && !iterate) continue;
        const targets = new Set((iterate ? [...matches, ...out] : matches).map(key));
        for (const from of type === '*' ? RESOURCE_TYPES : [type]) {
          if (!isResourceType(from)) throw new FhirError(400, 'invalid', `Invalid _revinclude: unknown resource type "${from}"`);
          for (const res of this.all(from)) {
            const refs = linkPaths(from, param).flatMap((p) => valuesAt(res, p)).map(referenceParts);
            if (refs.some((r) => r?.type && targets.has(`${r.type}/${r.id}`))) add(res);
          }
        }
      }
    }
    return out;
  }

  /** Is `res` in the compartment of `owner` (`Patient/1`)? */
  inCompartment(res: Resource, compartment: string, id: string): boolean {
    const links = COMPARTMENTS[compartment]?.[res.resourceType] ?? [];
    return links.some((name) =>
      name === '{def}'
        ? res.resourceType === compartment && res.id === id
        : this.def(res.resourceType, name).paths.flatMap((p) => valuesAt(res, p)).some((v) => {
            const r = referenceParts(v);
            return r?.type === compartment && r.id === id;
          })
    );
  }

  /** Everything `resources` point at, one step out (for $everything and $document). */
  references(resources: Resource[]): Resource[] {
    return this.included(resources, { _include: '*' });
  }
}

/* ---- _summary and _elements ---------------------------------------------------- */

const SUBSETTED = { system: 'http://terminology.hl7.org/CodeSystem/v3-ObservationValue', code: 'SUBSETTED', display: 'Resource encoded in summary mode' };

/** Apply `_elements` / `_summary` to one resource, marking what was cut. */
export function subset(res: Resource, params: Params): Resource {
  const summary = String(params._summary ?? '');
  const elements = asArray(params._elements).flatMap((e) => String(e).split(',')).filter(Boolean).map((e) => e.replace(/^\w+\./, ''));
  const required = (ELEMENTS[res.resourceType] ?? '').split(' ').filter((e) => /^\w+\*/.test(e)).map((e) => /^\w+/.exec(e)![0]);
  let keep: (k: string) => boolean;
  if (elements.length) keep = (k) => elements.some((e) => k === e || k === `_${e}` || (k.startsWith(e) && CHOICE.test(k.slice(e.length)))) || required.includes(k);
  else if (summary === 'data') keep = (k) => k !== 'text';
  else if (summary === 'text') keep = (k) => k === 'text' || required.includes(k);
  else if (summary === 'true') keep = (k) => !['text', 'contained', 'note', 'extension', 'modifierExtension'].includes(k);
  else return res;
  const out: Record<string, any> = {};
  for (const [k, v] of Object.entries(res)) if (['resourceType', 'id', 'meta'].includes(k) || keep(k)) out[k] = v;
  out.meta = { ...res.meta, tag: [...(res.meta?.tag ?? []), SUBSETTED] };
  return out as Resource;
}
