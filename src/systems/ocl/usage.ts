import type { UsageExample } from '../types.js';

/**
 * Usage examples for the ocl sandbox "Usage" tab: the OpenFn job code for each
 * adaptor function, authored next to this system's seed data so a snippet and
 * the records it reads stay together. Paths are adaptor-relative (combined with
 * the credential hostUrl) so no absolute URL appears. Rendered by the sandbox
 * and run end to end by `pnpm test:usage`.
 */
export const usage: UsageExample[] = [
  {
    fn: 'getMappings',
    signature: 'getMappings(ownerId, repositoryId, options, callback = false)',
    description: 'Fetch the mappings of an OCL repository (defaults to an org collection at HEAD).',
    code: "getMappings('DemoOrg', 'DemoCollection', {\n  ownerType: 'orgs',\n  repository: 'collections',\n  version: 'HEAD',\n});",
    apiRef: 'mappings',
  },
  {
    fn: 'get',
    signature: 'get(path, query, callback = false)',
    description: 'GET any OCL resource by path, e.g. the concepts of a source.',
    code: "get('orgs/DemoOrg/sources/DemoSource/concepts');",
    apiRef: 'concepts',
  },
  {
    fn: 'get',
    signature: 'get(path, query, callback = false)',
    description: 'Search concepts across every OCL repository with free text.',
    code: "get('concepts', { q: 'malaria' });",
    apiRef: 'concept-search',
  },
  {
    fn: 'get',
    signature: 'get(path, query, callback = false)',
    description: 'List the released versions of a source, e.g. to pin a dictionary version.',
    code: "get('orgs/DemoOrg/sources/DemoSource/versions');",
    apiRef: 'versions',
  },
  {
    fn: 'get',
    signature: 'get(path, query, callback = false)',
    description:
      "Look up a code through OCL's FHIR terminology service ($lookup). In production that is a separate host: use a credential whose baseUrl is https://fhir.openconceptlab.org.",
    code: "get('orgs/DemoOrg/CodeSystem/$lookup', {\n  system: '/orgs/DemoOrg/sources/DemoSource/',\n  code: '116128',\n});",
    apiRef: 'fhir-lookup',
  },
];
