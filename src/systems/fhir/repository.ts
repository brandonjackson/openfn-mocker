import { randomUUID } from 'node:crypto';
import type { DataStore } from '../../store.js';
import { ELEMENTS } from './r4.js';
import { FhirError } from './outcome.js';
import { isResourceType, RESOURCE_TYPES, Searcher, type Params, type Resource } from './search.js';
import { applyPatch } from './patch.js';

/**
 * Versioned storage and the RESTful interactions of
 * https://hl7.org/fhir/R4/http.html, over the shared store: one collection per
 * resource type, holding current versions, plus `_versions` for the past.
 */

export interface Version {
  type: string;
  id: string;
  versionId: string;
  lastUpdated: string;
  method: 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  /** Absent for the version that records a delete. */
  resource?: Resource;
}

/** Headers that make an interaction conditional. */
export interface Conditions {
  ifMatch?: string;
  ifNoneExist?: string;
}

const VERSIONS = '_versions';
const nowIso = (): string => new Date().toISOString();

/** Top-level elements of a type, from HL7's definitions: is it required, a list, a choice, a date, and which codes it takes. */
interface ElementDef {
  name: string;
  required: boolean;
  list: boolean;
  choice: boolean;
  date?: string;
  codes?: string[];
}
const elementCache = new Map<string, ElementDef[]>();
export function elementsOf(type: string): ElementDef[] {
  let defs = elementCache.get(type);
  if (!defs) {
    defs = (ELEMENTS[type] ?? '').split(' ').map((e) => {
      const m = /^(\w+)(\*)?(\+)?(\[\])?(?::(\w+))?(?:\{(.*)\})?$/.exec(e)!;
      return { name: m[1], required: !!m[2], list: !!m[3], choice: !!m[4], date: m[5], codes: m[6]?.split('|') };
    });
    elementCache.set(type, defs);
  }
  return defs;
}

const DATE_FORMAT: Record<string, RegExp> = {
  date: /^\d{4}(-(0[1-9]|1[0-2])(-(0[1-9]|[12]\d|3[01]))?)?$/,
  dateTime: /^\d{4}(-(0[1-9]|1[0-2])(-(0[1-9]|[12]\d|3[01])(T([01]\d|2[0-3]):[0-5]\d:[0-5]\d(\.\d+)?(Z|[+-]\d\d:\d\d))?)?)?$/,
  instant: /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])T([01]\d|2[0-3]):[0-5]\d:[0-5]\d(\.\d+)?(Z|[+-]\d\d:\d\d)$/,
};

export interface Issue {
  severity: 'error' | 'warning' | 'information';
  code: string;
  diagnostics: string;
  expression?: string[];
}

/** Values HAPI refuses to parse at all: a code outside its value set, a date in the wrong format. */
export function badValues(res: Record<string, any>): Issue[] {
  const out: Issue[] = [];
  for (const def of elementsOf(res.resourceType)) {
    for (const v of ([] as any[]).concat(res[def.name] ?? [])) {
      if (def.codes && !def.codes.includes(v)) {
        out.push({ severity: 'error', code: 'code-invalid', diagnostics: `[element="${def.name}"] Invalid attribute value "${v}": Unknown code; expected one of ${def.codes.join(', ')}`, expression: [`${res.resourceType}.${def.name}`] });
      }
      if (def.date && !DATE_FORMAT[def.date].test(String(v))) {
        out.push({ severity: 'error', code: 'value', diagnostics: `[element="${def.name}"] Invalid attribute value "${v}": Invalid ${def.date} format`, expression: [`${res.resourceType}.${def.name}`] });
      }
    }
  }
  return out;
}

/** Names the type does not define (`_birthDate` extends `birthDate`; `valueString` is a form of `value[x]`). */
export function unknownElements(res: Record<string, any>): string[] {
  const defs = elementsOf(res.resourceType);
  return Object.keys(res).filter((k) => {
    const name = k.replace(/^_/, '');
    return name !== 'resourceType' && !defs.some((d) => d.name === name || (d.choice && name.startsWith(d.name) && /^[A-Z]/.test(name.slice(d.name.length))));
  });
}

export class Repository {
  readonly search: Searcher;

  constructor(private readonly store: DataStore) {
    this.search = new Searcher(store);
  }

  assertType(type: string): void {
    if (!isResourceType(type)) {
      throw new FhirError(404, 'not-supported', `Unknown resource type '${type}' - Server knows how to handle: [${RESOURCE_TYPES.join(', ')}]`);
    }
  }

  /* ---- versions ---- */

  versions(type: string, id: string): Version[] {
    const kept = this.store.get(VERSIONS, `${type}/${id}`) as Version[] | undefined;
    if (kept) return kept;
    const res = this.store.get(type, id) as Resource | undefined;
    if (!res) return [];
    return [{ type, id, versionId: res.meta?.versionId ?? '1', lastUpdated: res.meta?.lastUpdated ?? nowIso(), method: 'PUT', resource: res }];
  }

  /** Every version of every resource (of one type), newest first. */
  allVersions(type?: string): Version[] {
    const keys = new Set<string>();
    for (const list of this.store.list(VERSIONS) as Version[][]) keys.add(`${list[0].type}/${list[0].id}`);
    for (const t of type ? [type] : RESOURCE_TYPES) for (const r of this.search.all(t)) keys.add(`${t}/${r.id}`);
    return [...keys]
      .map((k) => k.split('/'))
      .filter(([t]) => !type || t === type)
      .flatMap(([t, id]) => this.versions(t, id))
      .map((v, i) => ({ v, i }))
      .sort((a, b) => b.v.lastUpdated.localeCompare(a.v.lastUpdated) || b.i - a.i)
      .map((x) => x.v);
  }

  private commit(type: string, id: string, method: Version['method'], body?: Record<string, any>): Resource | undefined {
    const past = this.versions(type, id);
    const versionId = String(past.length ? Number(past[past.length - 1].versionId) + 1 : 1);
    const lastUpdated = nowIso();
    const resource = body && ({ resourceType: type, id, ...body, meta: { ...body.meta, versionId, lastUpdated } } as unknown as Resource);
    if (resource) {
      resource.id = id;
      this.store.replace(type, id, resource);
    } else this.store.destroy(type, id);
    this.store.replace(VERSIONS, `${type}/${id}`, [...past, { type, id, versionId, lastUpdated, method, resource }]);
    return resource;
  }

  /* ---- parsing ---- */

  /** What HAPI's parser makes of a body: rejects bad codes and dates, drops elements the type does not have. */
  parse(type: string, body: unknown): Record<string, any> {
    if (!body || typeof body !== 'object' || Array.isArray(body)) throw new FhirError(400, 'invalid', 'Failed to parse request body as JSON resource');
    const res = body as Record<string, any>;
    if (!res.resourceType) throw new FhirError(400, 'invalid', 'Invalid JSON content detected, missing required element: \'resourceType\'');
    if (res.resourceType !== type) {
      throw new FhirError(400, 'invalid', `Incorrect resource type found, expected "${type}" but found "${res.resourceType}"`);
    }
    const [bad] = badValues(res);
    if (bad) throw new FhirError(400, bad.code, bad.diagnostics);
    const unknown = new Set(unknownElements(res));
    return Object.fromEntries(Object.entries(res).filter(([k]) => !unknown.has(k)));
  }

  /* ---- interactions ---- */

  read(type: string, id: string): Resource {
    this.assertType(type);
    const found = this.store.get(type, id) as Resource | undefined;
    if (found) return found;
    const past = this.versions(type, id);
    if (past.length) throw new FhirError(410, 'deleted', `Resource was deleted at ${past[past.length - 1].lastUpdated}`);
    throw new FhirError(404, 'not-found', `Resource ${type}/${id} is not known`);
  }

  readVersion(type: string, id: string, versionId: string): Resource {
    this.assertType(type);
    const past = this.versions(type, id);
    if (!past.length) throw new FhirError(404, 'not-found', `Resource ${type}/${id} is not known`);
    const v = past.find((x) => x.versionId === versionId);
    if (!v) throw new FhirError(404, 'not-found', `Version "${versionId}" is not valid for resource ${type}/${id}`);
    if (!v.resource) throw new FhirError(410, 'deleted', `Resource was deleted at ${v.lastUpdated}`);
    return v.resource;
  }

  history(type: string, id: string): Version[] {
    this.assertType(type);
    const past = this.versions(type, id);
    if (!past.length) throw new FhirError(404, 'not-found', `Resource ${type}/${id} is not known`);
    return [...past].reverse();
  }

  /** The one resource a conditional interaction selects; undefined when nothing matches. */
  match(type: string, query: string | Params, verb: string): Resource | undefined {
    this.assertType(type);
    const params = typeof query === 'string' ? parseQuery(query) : query;
    if (!Object.keys(params).length) throw new FhirError(400, 'invalid', `Can not perform a conditional ${verb} without search parameters`);
    const found = this.search.find(type, params);
    if (found.length > 1) {
      throw new FhirError(412, 'multiple-matches', `Failed to ${verb} resource with match URL "${typeof query === 'string' ? query : new URLSearchParams(params as Record<string, string>)}" because this search matched ${found.length} resources`);
    }
    return found[0];
  }

  create(type: string, body: unknown, when: Conditions = {}, id: string = randomUUID()): { created: boolean; resource: Resource } {
    this.assertType(type);
    const parsed = this.parse(type, body);
    if (when.ifNoneExist) {
      const existing = this.match(type, when.ifNoneExist.replace(/^.*\?/, ''), 'CREATE');
      if (existing) return { created: false, resource: existing };
    }
    return { created: true, resource: this.commit(type, id, 'POST', { ...parsed, id })! };
  }

  private checkVersion(type: string, id: string, ifMatch?: string): void {
    if (!ifMatch) return;
    const asked = ifMatch.replace(/^W\//, '').replace(/"/g, '');
    const past = this.versions(type, id);
    const current = past[past.length - 1]?.versionId;
    if (asked !== current) {
      throw new FhirError(412, 'conflict', `Trying to update ${type}/${id}/_history/${asked} but this is not the current version`);
    }
  }

  update(type: string, id: string, body: unknown, when: Conditions = {}): { created: boolean; resource: Resource } {
    this.assertType(type);
    const parsed = this.parse(type, body);
    if (parsed.id === undefined) {
      throw new FhirError(400, 'invalid', 'Can not update resource, resource body must contain an ID element for update (PUT) operation');
    }
    if (parsed.id !== id) {
      throw new FhirError(400, 'invalid', `Can not update resource, resource body must contain an ID element which matches the request URL for update (PUT) operation - Resource body ID of "${parsed.id}" does not match URL ID of "${id}"`);
    }
    this.checkVersion(type, id, when.ifMatch);
    const created = this.store.get(type, id) === undefined;
    return { created, resource: this.commit(type, id, 'PUT', parsed)! };
  }

  updateMatching(type: string, query: string | Params, body: unknown, id: string = randomUUID()): { created: boolean; resource: Resource } {
    const parsed = this.parse(type, body);
    const existing = this.match(type, query, 'UPDATE');
    if (existing && parsed.id !== undefined && parsed.id !== existing.id) {
      throw new FhirError(400, 'invalid', `The resource matching the search is ${type}/${existing.id}, but the body has the id "${parsed.id}"`);
    }
    const target = existing?.id ?? parsed.id ?? id;
    return { created: !existing, resource: this.commit(type, target, 'PUT', { ...parsed, id: target })! };
  }

  patch(type: string, id: string, document: unknown, when: Conditions = {}): Resource {
    const current = this.read(type, id);
    this.checkVersion(type, id, when.ifMatch);
    const patched = applyPatch(current, document, (name) => elementsOf(type).some((e) => e.name === name && e.list));
    if (patched.id !== id) throw new FhirError(400, 'invalid', 'A patch must not change the resource id');
    return this.commit(type, id, 'PATCH', this.parse(type, patched))!;
  }

  patchMatching(type: string, query: string | Params, document: unknown): Resource {
    const found = this.match(type, query, 'PATCH');
    if (!found) throw new FhirError(404, 'not-found', 'Invalid match URL - No resources match this search');
    return this.patch(type, found.id, document);
  }

  delete(type: string, id: string): boolean {
    this.assertType(type);
    if (this.store.get(type, id) === undefined) return false;
    this.commit(type, id, 'DELETE');
    return true;
  }

  /** Change `meta` in place: per the $meta operations this makes no new version. */
  setMeta(res: Resource, meta: Record<string, any>): Resource {
    const next = { ...res, meta } as Resource;
    this.store.replace(res.resourceType, res.id, next);
    const past = this.versions(res.resourceType, res.id);
    this.store.replace(VERSIONS, `${res.resourceType}/${res.id}`, [...past.slice(0, -1), { ...past[past.length - 1], resource: next }]);
    return next;
  }

  /** Run `work`; if it throws, put the store back as it was. */
  atomically<T>(work: () => T): T {
    const before = new Map(this.store.collections().map((name) => [name, new Map(this.store.collection(name))]));
    try {
      return work();
    } catch (err) {
      for (const name of this.store.collections()) {
        const c = this.store.collection(name);
        c.clear();
        for (const [k, v] of before.get(name) ?? []) c.set(k, v);
      }
      throw err;
    }
  }
}

/** A query string as Params: a repeated name becomes an array. */
export function parseQuery(query: string): Params {
  const out: Record<string, string | string[]> = {};
  for (const [k, v] of new URLSearchParams(query.replace(/^\?/, ''))) {
    const had = out[k];
    out[k] = had === undefined ? v : Array.isArray(had) ? [...had, v] : [had, v];
  }
  return out;
}
