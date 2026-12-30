import { randomUUID } from 'node:crypto';
import { STATUS_CODES } from 'node:http';
import { FhirError } from './outcome.js';
import { parseQuery, type Repository, type Version } from './repository.js';
import { subset, type Params, type Resource } from './search.js';

/** Bundles: search results, histories, and the transaction / batch a client posts to the base. */

const DEFAULT_PAGE = 20;
const statusLine = (code: number): string => `${code} ${STATUS_CODES[code] ?? ''}`.trim();
const list = (v: unknown): string[] => (v === undefined ? [] : ([] as unknown[]).concat(v).map(String));

export class Bundles {
  constructor(
    private readonly repo: Repository,
    private readonly baseUrl: string
  ) {}

  fullUrl(res: { resourceType: string; id: string }): string {
    return `${this.baseUrl}/${res.resourceType}/${res.id}`;
  }

  /** One page of a searchset. `path` is relative to the base; the next link repeats the search. */
  searchset(matches: Resource[], params: Params, path: string, scores?: Map<Resource, Record<string, any>>): Record<string, any> {
    const count = this.positive(params, '_count') ?? DEFAULT_PAGE;
    const offset = this.positive(params, '_offset') ?? 0;
    const link = (from: number): string => {
      const q = new URLSearchParams();
      for (const [k, v] of Object.entries(params)) if (k !== '_offset') for (const x of list(v)) q.append(k, x);
      if (from > 0) q.set('_offset', String(from));
      const text = q.toString();
      return `${this.baseUrl}/${path}${text ? `?${text}` : ''}`;
    };
    const links = [{ relation: 'self', url: link(offset) }];
    if (params._summary === 'count' || count === 0) {
      return { resourceType: 'Bundle', id: randomUUID(), type: 'searchset', total: matches.length, link: links };
    }
    const page = matches.slice(offset, offset + count);
    if (offset + count < matches.length) links.push({ relation: 'next', url: link(offset + count) });
    if (offset > 0) links.push({ relation: 'previous', url: link(Math.max(0, offset - count)) });
    const bundle: Record<string, any> = {
      resourceType: 'Bundle',
      id: randomUUID(),
      meta: { lastUpdated: new Date().toISOString() },
      type: 'searchset',
      total: matches.length,
      link: links,
    };
    // FHIR JSON never carries an empty array: a search with no matches has no `entry`.
    const entry = [
      ...page.map((r) => ({ fullUrl: this.fullUrl(r), resource: subset(r, params), search: { mode: 'match', ...scores?.get(r) } })),
      ...this.repo.search.included(page, params).map((r) => ({ fullUrl: this.fullUrl(r), resource: subset(r, params), search: { mode: 'include' } })),
    ];
    if (entry.length) bundle.entry = entry;
    return bundle;
  }

  private positive(params: Params, name: string): number | undefined {
    const raw = list(params[name])[0];
    if (raw === undefined || raw === '') return undefined;
    if (!/^\d+$/.test(raw)) throw new FhirError(400, 'invalid', `Invalid ${name} value: "${raw}"`);
    return Number(raw);
  }

  history(versions: Version[], params: Params, path: string): Record<string, any> {
    const since = list(params._since)[0];
    const kept = since ? versions.filter((v) => Date.parse(v.lastUpdated) >= Date.parse(since)) : versions;
    const page = kept.slice(0, this.positive(params, '_count') ?? DEFAULT_PAGE);
    const bundle: Record<string, any> = {
      resourceType: 'Bundle',
      id: randomUUID(),
      type: 'history',
      total: kept.length,
      link: [{ relation: 'self', url: `${this.baseUrl}/${path}` }],
    };
    if (page.length) {
      bundle.entry = page.map((v) => ({
        fullUrl: `${this.baseUrl}/${v.type}/${v.id}`,
        ...(v.resource ? { resource: v.resource } : {}),
        request: { method: v.method, url: v.method === 'POST' ? v.type : `${v.type}/${v.id}` },
        response: { status: v.versionId === '1' && v.method !== 'DELETE' ? '201 Created' : '200 OK', etag: `W/"${v.versionId}"`, lastModified: v.lastUpdated },
      }));
    }
    return bundle;
  }

  /** POST [base]: a transaction succeeds or fails as a whole; a batch answers entry by entry. */
  process(body: any): Record<string, any> {
    if (body?.resourceType !== 'Bundle') throw new FhirError(400, 'invalid', `Expected a Bundle at the base endpoint but found "${body?.resourceType ?? 'nothing'}"`);
    if (!['transaction', 'batch'].includes(body.type)) {
      throw new FhirError(400, 'invalid', `Unable to process transaction where incoming Bundle.type = ${body.type ?? '(missing)'}`);
    }
    const entries: any[] = Array.isArray(body.entry) ? body.entry : [];
    const run = body.type === 'batch' ? () => this.batch(entries) : () => this.repo.atomically(() => this.transaction(entries));
    const entry = run();
    return { resourceType: 'Bundle', id: randomUUID(), type: `${body.type}-response`, link: [{ relation: 'self', url: this.baseUrl }], ...(entry.length ? { entry } : {}) };
  }

  private batch(entries: any[]): any[] {
    return entries.map((entry) => {
      try {
        return this.perform(entry);
      } catch (err) {
        if (!(err instanceof FhirError)) throw err;
        return { response: { status: statusLine(err.status), outcome: err.outcome() } };
      }
    });
  }

  private transaction(entries: any[]): any[] {
    // Ids first, so that entries can refer to each other by fullUrl in any order.
    const ids = new Map<any, string>();
    const names = new Map<string, string>();
    entries.forEach((entry, i) => {
      const [type, id, query] = this.target(entry, i);
      const method = String(entry.request.method).toUpperCase();
      let resolved = id;
      if (method === 'POST' && !type.startsWith('$')) {
        const existing = entry.request.ifNoneExist && this.repo.match(type, String(entry.request.ifNoneExist).replace(/^.*\?/, ''), 'CREATE');
        resolved = existing ? existing.id : randomUUID();
      } else if (method === 'PUT' && !id && query) {
        resolved = this.repo.match(type, query, 'UPDATE')?.id ?? entry.resource?.id ?? randomUUID();
      }
      if (resolved) ids.set(entry, resolved);
      if (entry.fullUrl && resolved) {
        if (names.has(entry.fullUrl)) throw new FhirError(400, 'invalid', `Transaction bundle contains multiple resources with the same fullUrl: ${entry.fullUrl}`);
        names.set(entry.fullUrl, `${type}/${resolved}`);
      }
    });
    const link = (node: any, key?: string): any => {
      if (Array.isArray(node)) return node.map((n) => link(n, key));
      if (node && typeof node === 'object') return Object.fromEntries(Object.entries(node).map(([k, v]) => [k, link(v, k)]));
      if (typeof node !== 'string') return node;
      if (names.has(node)) return names.get(node);
      if (key === 'reference' && node.startsWith('urn:uuid:')) {
        throw new FhirError(400, 'invalid', `Unable to satisfy placeholder ID ${node} found in element named 'reference': no entry in this transaction has that fullUrl`);
      }
      const conditional = key === 'reference' ? /^([A-Z]\w+)\?(.+)$/.exec(node) : null;
      if (!conditional) return node;
      const found = this.repo.match(conditional[1], conditional[2], 'resolve');
      if (!found) throw new FhirError(404, 'not-found', `Invalid match URL "${node}" - No resources match this search`);
      return `${found.resourceType}/${found.id}`;
    };

    // http.html#trules: deletes, then creates, then updates and patches, then reads.
    const rank: Record<string, number> = { DELETE: 0, POST: 1, PUT: 2, PATCH: 2, GET: 3, HEAD: 3 };
    const results = new Map<any, any>();
    for (const entry of [...entries].sort((a, b) => rank[String(a.request.method).toUpperCase()] - rank[String(b.request.method).toUpperCase()])) {
      results.set(entry, this.perform(entry.resource ? { ...entry, resource: link(entry.resource) } : entry, ids.get(entry)));
    }
    return entries.map((e) => results.get(e));
  }

  /** `Patient/1?x=y` → type, id, query. */
  private target(entry: any, index?: number): [string, string | undefined, string | undefined] {
    const { method, url } = entry?.request ?? {};
    const at = index === undefined ? '' : ` for entry at index ${index}`;
    if (!method) throw new FhirError(400, 'invalid', `Bundle entry has missing or invalid HTTP verb specified in Bundle.entry(${index ?? ''}).request.method`);
    if (!['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE'].includes(String(method).toUpperCase())) throw new FhirError(400, 'invalid', `Unknown HTTP verb "${method}"${at}`);
    const [path, query] = String(url ?? '').replace(this.baseUrl, '').split('?');
    const [type, id] = path.split('/').filter(Boolean);
    const named = type ?? entry.resource?.resourceType;
    if (!named) throw new FhirError(400, 'invalid', `Bundle.entry.request.url is missing${at}`);
    return [named, id, query];
  }

  private perform(entry: any, chosen?: string): any {
    const [type, id, query] = this.target(entry);
    const { ifMatch, ifNoneExist } = entry.request;
    const wrote = (status: number, res: Resource): any => ({
      fullUrl: this.fullUrl(res),
      resource: res,
      response: {
        status: statusLine(status),
        location: `${res.resourceType}/${res.id}/_history/${res.meta.versionId}`,
        etag: `W/"${res.meta.versionId}"`,
        lastModified: res.meta.lastUpdated,
      },
    });
    switch (String(entry.request.method).toUpperCase()) {
      case 'POST': {
        const { created, resource } = this.repo.create(type, entry.resource, { ifNoneExist }, chosen);
        return wrote(created ? 201 : 200, resource);
      }
      case 'PUT': {
        const { created, resource } = id
          ? this.repo.update(type, id, entry.resource, { ifMatch })
          : this.repo.updateMatching(type, query ?? '', entry.resource, chosen);
        return wrote(created ? 201 : 200, resource);
      }
      case 'PATCH': {
        // A JSON Patch travels in a Bundle as a Binary.
        const doc = entry.resource?.resourceType === 'Binary' ? decodeJson(entry.resource.data) : entry.resource;
        return wrote(200, id ? this.repo.patch(type, id, doc, { ifMatch }) : this.repo.patchMatching(type, query ?? '', doc));
      }
      case 'DELETE': {
        const target = id ?? this.repo.match(type, query ?? '', 'DELETE')?.id;
        const gone = target !== undefined && this.repo.delete(type, target);
        return { response: { status: gone ? '200 OK' : '204 No Content' } };
      }
      default: {
        if (id) {
          const res = this.repo.read(type, id);
          return { fullUrl: this.fullUrl(res), resource: res, response: { status: '200 OK', etag: `W/"${res.meta?.versionId ?? '1'}"` } };
        }
        this.repo.assertType(type);
        const params = parseQuery(query ?? '');
        return { resource: this.searchset(this.repo.search.find(type, params), params, type), response: { status: '200 OK' } };
      }
    }
  }
}

function decodeJson(data: unknown): unknown {
  try {
    return JSON.parse(Buffer.from(String(data), 'base64').toString('utf8'));
  } catch {
    throw new FhirError(400, 'invalid', 'The Binary in a PATCH entry must hold a base64-encoded JSON Patch document');
  }
}
