import type { SystemGuide } from '../types.js';

/**
 * Sandbox guide for the ocl system: its blurb and the runnable example requests
 * shown on the sandbox "API" tab. Co-located with this system's seed data and
 * imported onto the plugin (`MockSystemPlugin.guide`); rendered by the sandbox
 * and referenced by usage examples' `apiRef` cross-links.
 */
export const guide: SystemGuide = {
  title: 'OpenConceptLab (OCL)',
  docs: 'https://docs.openfn.org/adaptors/packages/ocl-docs',
  blurb:
    'Open terminology management. The ocl adaptor reads the OCL REST API where concepts and mappings nest under an owner (org/user) and a repository (source/collection): get() fetches any path (e.g. orgs/<org>/sources/<src>/concepts) and getMappings() resolves orgs/<org>/collections/<coll>/HEAD/mappings. List endpoints return bare JSON arrays. OCL’s FHIR R4 terminology service (fhir.openconceptlab.org in production) is mocked here too: sources as CodeSystems, collections as ValueSets, with $lookup, $validate-code, $expand and $translate.',
  auth: 'Token',
  examples: [
    {
      method: 'GET',
      path: '/orgs/DemoOrg/collections/DemoCollection/HEAD/mappings',
      label: 'Mappings in a collection (getMappings)',
      id: 'mappings',
    },
    {
      method: 'GET',
      path: '/orgs/DemoOrg/sources/DemoSource/HEAD/mappings',
      label: "Mappings in a source (getMappings with repository: 'sources')",
    },
    {
      method: 'GET',
      path: '/orgs/DemoOrg/collections/DemoCollection/HEAD/concepts',
      label: 'Concepts in a collection version (get)',
    },
    {
      method: 'GET',
      path: '/orgs/DemoOrg/sources/DemoSource/concepts',
      label: 'Concepts in a source (get)',
      id: 'concepts',
    },
    {
      method: 'GET',
      path: '/orgs/DemoOrg/sources/DemoSource',
      label: 'Source metadata',
      id: 'source',
    },
    { method: 'GET', path: '/orgs/DemoOrg/sources', label: 'List an org’s sources' },
    {
      method: 'GET',
      path: '/orgs/DemoOrg/sources/DemoSource/concepts/116128',
      label: 'One concept, with its names',
      id: 'concept',
    },
    {
      method: 'GET',
      path: '/orgs/DemoOrg/sources/DemoSource/concepts/116128/mappings',
      label: 'Mappings from one concept (e.g. to ICD-10)',
    },
    {
      method: 'GET',
      path: '/orgs/DemoOrg/sources/DemoSource/versions',
      label: 'Released versions of a source',
      id: 'versions',
    },
    { method: 'GET', path: '/orgs/DemoOrg/collections', label: 'List an org’s collections' },
    { method: 'GET', path: '/orgs/DemoOrg', label: 'Organization metadata' },
    { method: 'GET', path: '/orgs/DemoOrg/banner', label: 'Organization landing-page banner' },
    { method: 'GET', path: '/orgs', label: 'List organizations' },
    {
      method: 'GET',
      path: '/concepts?q=malaria',
      label: 'Search concepts across every repository',
      id: 'concept-search',
    },
    { method: 'GET', path: '/mappings?q=B54', label: 'Search mappings across every repository' },
    { method: 'GET', path: '/sources?q=demo', label: 'Search public sources' },
    { method: 'GET', path: '/collections', label: 'List public collections' },
    { method: 'GET', path: '/repos?q=demo', label: 'Search repositories (sources and collections)' },
    { method: 'GET', path: '/users/demo-user', label: 'A user’s profile', id: 'user' },
    // FHIR R4 terminology service: fhir.openconceptlab.org in production.
    { method: 'GET', path: '/fhir/metadata', label: 'FHIR: server capabilities (CapabilityStatement)' },
    { method: 'GET', path: '/orgs/DemoOrg/CodeSystem', label: 'FHIR: an org’s sources as CodeSystems' },
    {
      method: 'GET',
      path: '/orgs/DemoOrg/CodeSystem/DemoSource',
      label: 'FHIR: one source as a CodeSystem, with its concepts',
      id: 'fhir-codesystem',
    },
    {
      method: 'GET',
      path: '/orgs/DemoOrg/CodeSystem/$lookup?system=/orgs/DemoOrg/sources/DemoSource/&code=116128',
      label: 'FHIR: look up a code ($lookup)',
      id: 'fhir-lookup',
    },
    {
      method: 'GET',
      path: '/orgs/DemoOrg/CodeSystem/$validate-code?url=/orgs/DemoOrg/sources/DemoSource/&code=5089',
      label: 'FHIR: is this code in the code system? ($validate-code)',
    },
    { method: 'GET', path: '/orgs/DemoOrg/ValueSet', label: 'FHIR: an org’s collections as ValueSets' },
    {
      method: 'GET',
      path: '/orgs/DemoOrg/ValueSet/DemoCollection/$expand?filter=mal',
      label: 'FHIR: expand a ValueSet, filtered ($expand)',
    },
    {
      method: 'GET',
      path: '/orgs/DemoOrg/ConceptMap/$translate?system=/orgs/DemoOrg/sources/DemoSource/&code=116128',
      label: 'FHIR: translate a code to ICD-10 ($translate)',
      id: 'fhir-translate',
    },
  ],
};
