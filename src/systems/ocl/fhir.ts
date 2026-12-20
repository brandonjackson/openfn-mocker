import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { DataStore } from '../../store.js';

/**
 * OCL's FHIR R4 terminology service (oclfhir). In production it is a separate
 * host, fhir.openconceptlab.org, with its own Swagger document (merged into the
 * ocl spec as an upstream part, so these operations carry path-level servers).
 * It renders OCL repositories as FHIR: a source is a CodeSystem, a collection a
 * ValueSet, and a source's mappings a ConceptMap. At an owner base
 * (/orgs/{org}/...) a resource id is the repository mnemonic, and a code
 * system is named by its canonical URL or its OCL path.
 *
 * Like the REST routes beside it, the mock does not pin requests to the seeded
 * owner or repository: any org, and any `system` / `url`, reads the seeded
 * terminology (so a job written against CIEL runs here). Unknown codes and
 * unknown resource ids are still 404s.
 *
 * Every response is `application/fhir+json`; errors are OperationOutcome.
 */

const FHIR = 'application/fhir+json';

function fhir(reply: FastifyReply, body: unknown, status = 200): unknown {
  reply.code(status).type(FHIR);
  return body;
}

function outcome(reply: FastifyReply, status: number, code: string, diagnostics: string): unknown {
  return fhir(reply, { resourceType: 'OperationOutcome', issue: [{ severity: 'error', code, diagnostics }] }, status);
}

const bundle = (origin: string, path: string, resources: any[]) => ({
  resourceType: 'Bundle',
  type: 'searchset',
  total: resources.length,
  link: [{ relation: 'self', url: `${origin}${path}` }],
  entry: resources.map((resource) => ({ fullUrl: `${origin}${path}/${resource.id}`, resource })),
});

/** OCL accepts a code system by canonical URL or by its OCL path, with or without the trailing slash. */
const samePath = (a: string, b: string) => a.replace(/\/+$/, '') === b.replace(/\/+$/, '');

export function registerFhir(app: FastifyInstance, store: DataStore, origin: string): void {
  const sourcePath = (org: string, s: any) => `/orgs/${org}/sources/${s.id}/`;
  const collectionPath = (org: string, c: any) => `/orgs/${org}/collections/${c.id}/`;
  const released = () => store.list('sourceVersions').filter((v: any) => v.released)[0]?.id ?? 'HEAD';

  const codeSystem = (org: string, s: any, withConcepts: boolean) => ({
    resourceType: 'CodeSystem',
    id: s.id,
    url: s.canonical_url ?? sourcePath(org, s),
    identifier: [{ system: origin, value: sourcePath(org, s) }],
    version: released(),
    name: s.id,
    title: s.name,
    status: 'active',
    publisher: org,
    content: withConcepts ? 'complete' : 'not-present',
    count: s.active_concepts,
    ...(withConcepts
      ? {
          concept: store.list('concepts').map((c: any) => ({
            code: c.id,
            display: c.display_name,
            designation: c.names.map((n: any) => ({ language: n.locale, value: n.name })),
            property: [{ code: 'conceptclass', valueString: c.concept_class }, { code: 'datatype', valueString: c.datatype }],
          })),
        }
      : {}),
  });

  const valueSet = (org: string, c: any) => ({
    resourceType: 'ValueSet',
    id: c.id,
    url: c.canonical_url ?? collectionPath(org, c),
    version: c.version,
    name: c.id,
    title: c.name,
    status: 'active',
    publisher: org,
  });

  /** The source a `system` / `url` parameter names: the seeded one, whatever the mock is asked for. */
  const findSource = (_org: string, system: unknown) => (typeof system === 'string' && system ? store.list('sources')[0] : undefined);

  /** FHIR string search: `name` / `title` match a prefix, `:contains` anywhere, `:exact` exactly (case-insensitive but exact). */
  const textMatch = (q: Record<string, unknown>, field: 'name' | 'title', value: string) => {
    const v = value.toLowerCase();
    const has = (k: string) => typeof q[k] === 'string';
    if (has(field) && !v.startsWith(String(q[field]).toLowerCase())) return false;
    if (has(`${field}:contains`) && !v.includes(String(q[`${field}:contains`]).toLowerCase())) return false;
    if (has(`${field}:exact`) && value !== q[`${field}:exact`]) return false;
    return true;
  };

  // --- Capabilities ---
  app.get('/fhir/metadata', async (req, reply) => {
    const mode = (req.query as Record<string, unknown>)?.mode;
    if (mode === 'terminology') {
      return fhir(reply, {
        resourceType: 'TerminologyCapabilities',
        status: 'active',
        date: '2026-02-17',
        kind: 'instance',
        codeSystem: store.list('sources').map((s: any) => ({ uri: s.canonical_url ?? sourcePath('DemoOrg', s) })),
      });
    }
    return fhir(reply, {
      resourceType: 'CapabilityStatement',
      status: 'active',
      date: '2026-02-17',
      kind: 'instance',
      fhirVersion: '4.0.1',
      format: ['json', 'xml'],
      implementation: { description: 'OCL FHIR terminology service (mock)', url: `${origin}/fhir/` },
      rest: [
        {
          mode: 'server',
          resource: ['CodeSystem', 'ValueSet', 'ConceptMap'].map((type) => ({
            type,
            interaction: [{ code: 'read' }, { code: 'search-type' }],
          })),
        },
      ],
    });
  });

  // --- CodeSystem: an owner's sources ---
  app.get('/orgs/:org/CodeSystem', async (req: FastifyRequest, reply) => {
    const { org } = req.params as Record<string, string>;
    const q = req.query as Record<string, unknown>;
    const all = store.list('sources').map((s: any) => codeSystem(org, s, false));
    const hits = all.filter(
      (cs) =>
        (q.url === undefined || samePath(String(q.url), cs.url)) &&
        (q._id === undefined || q._id === cs.id) &&
        textMatch(q, 'name', cs.name) &&
        textMatch(q, 'title', cs.title),
    );
    return fhir(reply, bundle(origin, `/orgs/${org}/CodeSystem`, hits));
  });

  app.get('/orgs/:org/CodeSystem/$lookup', async (req, reply) => {
    const { org } = req.params as Record<string, string>;
    const { system, code } = req.query as Record<string, unknown>;
    if (typeof code !== 'string' || typeof system !== 'string') return outcome(reply, 400, 'required', 'system and code are required');
    const source = findSource(org, system);
    const concept = source && store.get('concepts', code);
    if (!source || !concept) return outcome(reply, 404, 'not-found', `Code ${code} not found in ${system}`);
    return fhir(reply, {
      resourceType: 'Parameters',
      parameter: [
        { name: 'name', valueString: source.id },
        { name: 'version', valueString: released() },
        { name: 'display', valueString: concept.display_name },
        { name: 'inactive', valueBoolean: concept.retired === true },
        ...concept.names.map((n: any) => ({
          name: 'designation',
          part: [{ name: 'language', valueCode: n.locale }, { name: 'value', valueString: n.name }],
        })),
      ],
    });
  });

  app.get('/orgs/:org/CodeSystem/$validate-code', async (req, reply) => {
    const { org } = req.params as Record<string, string>;
    const { url, code } = req.query as Record<string, unknown>;
    if (typeof code !== 'string' || typeof url !== 'string') return outcome(reply, 400, 'required', 'url and code are required');
    const source = findSource(org, url);
    if (!source) return outcome(reply, 404, 'not-found', `CodeSystem ${url} not found`);
    const concept = store.get('concepts', code);
    return fhir(reply, {
      resourceType: 'Parameters',
      parameter: concept
        ? [{ name: 'result', valueBoolean: true }, { name: 'display', valueString: concept.display_name }]
        : [{ name: 'result', valueBoolean: false }, { name: 'message', valueString: `Code ${code} is not in ${url}` }],
    });
  });

  app.get('/orgs/:org/CodeSystem/:id', async (req, reply) => {
    const { org, id } = req.params as Record<string, string>;
    const source = store.get('sources', id);
    if (!source) return outcome(reply, 404, 'not-found', `CodeSystem ${id} not found`);
    return fhir(reply, codeSystem(org, source, true));
  });

  // --- ValueSet: an owner's collections ---
  app.get('/orgs/:org/ValueSet', async (req, reply) => {
    const { org } = req.params as Record<string, string>;
    const q = req.query as Record<string, unknown>;
    const all = store.list('collections').map((c: any) => valueSet(org, c));
    const hits = all.filter(
      (vs) =>
        (q.url === undefined || samePath(String(q.url), vs.url)) &&
        (q._id === undefined || q._id === vs.id) &&
        textMatch(q, 'name', vs.name) &&
        textMatch(q, 'title', vs.title),
    );
    return fhir(reply, bundle(origin, `/orgs/${org}/ValueSet`, hits));
  });

  app.get('/orgs/:org/ValueSet/:id/$expand', async (req, reply) => {
    const { org, id } = req.params as Record<string, string>;
    const collection = store.get('collections', id);
    if (!collection) return outcome(reply, 404, 'not-found', `ValueSet ${id} not found`);
    const filter = (req.query as Record<string, unknown>)?.filter;
    // The demo collection holds the source's concepts (its mapping starts from them).
    const source = store.list('sources')[0];
    const contains = store
      .list('concepts')
      .filter((c: any) => typeof filter !== 'string' || c.display_name.toLowerCase().includes(filter.toLowerCase()))
      .map((c: any) => ({ system: source.canonical_url ?? sourcePath(org, source), code: c.id, display: c.display_name }));
    return fhir(reply, {
      ...valueSet(org, collection),
      expansion: { timestamp: '2026-02-17T14:48:02Z', total: contains.length, offset: 0, contains },
    });
  });

  // --- ConceptMap: translate a code through a source's mappings ---
  app.get('/orgs/:org/ConceptMap/$translate', async (req, reply) => {
    const { org } = req.params as Record<string, string>;
    const { system, code, targetsystem } = req.query as Record<string, unknown>;
    if (typeof code !== 'string' || typeof system !== 'string') return outcome(reply, 400, 'required', 'system and code are required');
    if (!findSource(org, system)) return outcome(reply, 404, 'not-found', `CodeSystem ${system} not found`);
    const matches = store.list(
      'mappings',
      (m: any) =>
        m.from_concept_code === code &&
        (typeof targetsystem !== 'string' || samePath(targetsystem, m.to_source_url.replace(origin, ''))),
    );
    return fhir(reply, {
      resourceType: 'Parameters',
      parameter: [
        { name: 'result', valueBoolean: matches.length > 0 },
        ...matches.map((m: any) => ({
          name: 'match',
          part: [
            { name: 'equivalence', valueCode: m.map_type === 'SAME-AS' ? 'equivalent' : 'relatedto' },
            {
              name: 'concept',
              valueCoding: { system: m.to_source_url.replace(origin, ''), code: m.to_concept_code, display: m.to_concept_name },
            },
          ],
        })),
      ],
    });
  });
}
