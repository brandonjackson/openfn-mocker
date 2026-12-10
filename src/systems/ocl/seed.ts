import type { DataStore } from '../../store.js';
import type { SystemConfig } from '../types.js';

/**
 * OpenConceptLab (OCL) seed — an open terminology-management platform. OCL's
 * REST API nests concepts and mappings under an owner (an org or user) and a
 * repository (a source or collection). A demo org with one source (two
 * concepts, keyed by their CIEL ids: 116128 Malaria, 5089 Body weight) and one
 * collection (one mapping) is seeded so the ocl adaptor's
 * get() and getMappings() return data on first boot.
 */

const OWNER = 'DemoOrg';
const SOURCE = 'DemoSource';
const COLLECTION = 'DemoCollection';

/**
 * Fixed creation/update timestamps. Every OCL resource carries `created_on` and
 * `updated_on` (ISO-8601 with a timezone), and repositories also carry the
 * `version` of the row you are looking at — `HEAD` for the working copy. The
 * spec marks all three required on a source, so they are seeded, not optional.
 */
const CREATED_ON = '2026-01-05T09:12:33.482000Z';
const UPDATED_ON = '2026-02-17T14:48:02.117000Z';

export function seed(store: DataStore, config: SystemConfig): void {
  const origin = `http://localhost:${config.port}`;

  store.create('orgs', OWNER, {
    type: 'Organization',
    uuid: 'org-uuid-0001',
    id: OWNER,
    name: 'Demo Organization',
    url: `${origin}/orgs/${OWNER}/`,
    description: 'Demo terminology owner for OpenFn workflow testing.',
    public_access: 'View',
    created_on: CREATED_ON,
    updated_on: UPDATED_ON,
  });

  // The org's landing-page banner (GET /orgs/{org}/banner/, OCL 2.3.290+): the
  // OrganizationOverview shape, whose only required field is `overview`.
  store.create('banners', OWNER, {
    id: OWNER,
    name: 'Demo Organization',
    url: `${origin}/orgs/${OWNER}/`,
    description: 'Demo terminology owner for OpenFn workflow testing.',
    overview: { elements: [{ type: 'text', title: 'About', text: 'Malaria and vitals concepts mapped to ICD-10.' }] },
    text: 'Malaria and vitals concepts mapped to ICD-10.',
  });

  // An OCL user account (GET /users/{user}/), member of the demo org.
  store.create('users', 'demo-user', {
    type: 'User',
    uuid: 'user-uuid-0001',
    username: 'demo-user',
    name: 'Demo User',
    first_name: 'Demo',
    last_name: 'User',
    company: 'OpenFn',
    location: 'Nairobi',
    preferred_locale: 'en',
    url: `${origin}/users/demo-user/`,
    organizations_url: `${origin}/users/demo-user/orgs/`,
    sources_url: `${origin}/users/demo-user/sources/`,
    collections_url: `${origin}/users/demo-user/collections/`,
    is_superuser: false,
    is_staff: false,
    verified: true,
    status: 'verified',
    created_on: CREATED_ON,
    updated_on: UPDATED_ON,
  });

  store.create('sources', SOURCE, {
    type: 'Source',
    uuid: 'source-uuid-0001',
    id: SOURCE,
    short_code: SOURCE,
    name: 'Demo Source',
    source_type: 'Dictionary',
    owner: OWNER,
    owner_type: 'Organization',
    owner_url: `${origin}/orgs/${OWNER}/`,
    url: `${origin}/orgs/${OWNER}/sources/${SOURCE}/`,
    versions_url: `${origin}/orgs/${OWNER}/sources/${SOURCE}/versions/`,
    concepts_url: `${origin}/orgs/${OWNER}/sources/${SOURCE}/concepts/`,
    mappings_url: `${origin}/orgs/${OWNER}/sources/${SOURCE}/mappings/`,
    active_concepts: 2,
    default_locale: 'en',
    version: 'HEAD',
    created_on: CREATED_ON,
    updated_on: UPDATED_ON,
  });

  const concept = (id: string, cls: string, datatype: string, name: string, externalId: string) => ({
    type: 'Concept',
    uuid: `concept-uuid-${id}`,
    id,
    external_id: externalId,
    concept_class: cls,
    datatype,
    url: `${origin}/orgs/${OWNER}/sources/${SOURCE}/concepts/${id}/`,
    version_url: `${origin}/orgs/${OWNER}/sources/${SOURCE}/concepts/${id}/`,
    retired: false,
    created_on: CREATED_ON,
    updated_on: UPDATED_ON,
    source: SOURCE,
    owner: OWNER,
    owner_type: 'Organization',
    owner_url: `${origin}/orgs/${OWNER}/`,
    display_name: name,
    display_locale: 'en',
    names: [{ name, locale: 'en', locale_preferred: true, name_type: 'Fully Specified' }],
    version: 'HEAD',
  });

  // Released versions of the source (GET /orgs/{org}/sources/{source}/versions/),
  // newest first, HEAD included as OCL lists it.
  const sourceVersion = (version: string, released: boolean, previous: string | null) => ({
    type: 'Source Version',
    short_code: SOURCE,
    name: 'Demo Source',
    url: `${origin}/orgs/${OWNER}/sources/${SOURCE}/`,
    owner: OWNER,
    owner_type: 'Organization',
    owner_url: `${origin}/orgs/${OWNER}/`,
    version,
    id: version,
    source_type: 'Dictionary',
    released,
    retired: false,
    version_url: `${origin}/orgs/${OWNER}/sources/${SOURCE}/${version}/`,
    ...(previous ? { previous_version_url: `${origin}/orgs/${OWNER}/sources/${SOURCE}/${previous}/` } : {}),
    created_at: CREATED_ON,
    updated_at: UPDATED_ON,
  });
  store.create('sourceVersions', 'HEAD', sourceVersion('HEAD', false, 'v1.1'));
  store.create('sourceVersions', 'v1.1', sourceVersion('v1.1', true, 'v1.0'));
  store.create('sourceVersions', 'v1.0', sourceVersion('v1.0', true, null));

  store.create('concepts', '116128', concept('116128', 'Diagnosis', 'N/A', 'Malaria', '116128AAAAAAAAAAAAAAAAAAAAAAAAAAAAAA'));
  store.create('concepts', '5089', concept('5089', 'Finding', 'Numeric', 'Body weight', '5089AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA'));

  store.create('collections', COLLECTION, {
    type: 'Collection',
    uuid: 'collection-uuid-0001',
    id: COLLECTION,
    short_code: COLLECTION,
    name: 'Demo Collection',
    collection_type: 'Subset',
    owner: OWNER,
    owner_type: 'Organization',
    owner_url: `${origin}/orgs/${OWNER}/`,
    url: `${origin}/orgs/${OWNER}/collections/${COLLECTION}/`,
    version: 'HEAD',
    created_on: CREATED_ON,
    updated_on: UPDATED_ON,
  });

  store.create('mappings', 'MAP-1', {
    type: 'Mapping',
    uuid: 'mapping-uuid-0001',
    id: 'MAP-1',
    map_type: 'SAME-AS',
    from_concept_url: `${origin}/orgs/${OWNER}/sources/${SOURCE}/concepts/116128/`,
    from_concept_code: '116128',
    from_concept_name: 'Malaria',
    to_concept_code: 'B54',
    to_concept_name: 'Malaria, unspecified',
    to_source_url: `${origin}/orgs/WHO/sources/ICD-10-WHO/`,
    source: COLLECTION,
    owner: OWNER,
    owner_type: 'Organization',
    url: `${origin}/orgs/${OWNER}/collections/${COLLECTION}/mappings/MAP-1/`,
    retired: false,
    version: 'HEAD',
    created_on: CREATED_ON,
    updated_on: UPDATED_ON,
  });
}
