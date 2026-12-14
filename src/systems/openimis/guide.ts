import type { SystemGuide } from '../types.js';

/**
 * Sandbox guide for the openimis system: its blurb and the runnable example
 * requests shown on the sandbox "API" tab. Co-located with this system's seed
 * data and imported onto the plugin (`MockSystemPlugin.guide`); rendered by the
 * sandbox and referenced by usage examples' `apiRef` cross-links.
 */
export const guide: SystemGuide = {
  title: 'openIMIS',
  docs: 'https://docs.openfn.org/adaptors/packages/openimis-docs',
  blurb:
    'Health-insurance management via a FHIR R4 API (api_fhir_r4). Login at POST /api/api_fhir_r4/login/ returns a bearer token; insurees are Patients, families are Groups, policies are Contracts, benefits are Coverages/Claims and products are InsurancePlans, with searches returned as searchset Bundles. Each resource type is its own route (there is no transaction endpoint, /metadata or _search); the base path lists the routes.',
  auth: 'Token (POST …/login/)',
  examples: [
    {
      method: 'POST',
      path: '/api/api_fhir_r4/login/',
      label: 'Login: returns { token }',
      body: JSON.stringify({ username: 'Admin', password: 'mock' }, null, 2),
    },
    { method: 'GET', path: '/api/api_fhir_r4/Patient', label: 'Insurees as FHIR Patients (Bundle)' },
    { method: 'GET', path: '/api/api_fhir_r4/Patient/insuree-0001', label: 'Read one insuree' },
    { method: 'GET', path: '/api/api_fhir_r4/Contract', label: 'Policies (Contracts)' },
    { method: 'GET', path: '/api/api_fhir_r4/Claim', label: 'Claims' },
    { method: 'GET', path: '/api/api_fhir_r4/Claim/claim-0001', label: 'Read one claim' },
    { id: 'find-insuree', method: 'GET', path: '/api/api_fhir_r4/Patient?identifier=070707070', label: 'Find an insuree by insurance number' },
    { id: 'groups', method: 'GET', path: '/api/api_fhir_r4/Group', label: 'Families (Groups)' },
    { method: 'GET', path: '/api/api_fhir_r4/Coverage', label: 'Coverages (an insuree\'s policy cover)' },
    { method: 'GET', path: '/api/api_fhir_r4/InsurancePlan', label: 'Insurance products (InsurancePlans)' },
    { method: 'GET', path: '/api/api_fhir_r4/Organization/hf-ngelehun', label: 'Read a health facility (Organization)' },
    { method: 'GET', path: '/api/api_fhir_r4/Practitioner', label: 'Claim administrators (Practitioners)' },
    { method: 'GET', path: '/api/api_fhir_r4/Location', label: 'Regions, districts and villages (Locations)' },
    { id: 'profession-codes', method: 'GET', path: '/api/api_fhir_r4/CodeSystem/patient-profession', label: 'The profession code list (CodeSystem)' },
    { method: 'GET', path: '/api/api_fhir_r4/', label: 'List the API\'s routes (router root)' },
    {
      method: 'POST',
      path: '/api/api_fhir_r4/Patient',
      label: 'Enrol an insuree (create a Patient, 201)',
      body: JSON.stringify(
        {
          resourceType: 'Patient',
          identifier: [{ type: { coding: [{ code: 'Code' }] }, value: '101010101' }],
          name: [{ use: 'official', family: 'Koroma', given: ['Fatu'] }],
          gender: 'female',
          birthDate: '1996-11-05',
          address: [{ district: 'Bo', state: 'Southern' }],
        },
        null,
        2
      ),
    },
    {
      method: 'PUT',
      path: '/api/api_fhir_r4/Patient/insuree-0003',
      label: 'Replace an insuree (PUT the whole Patient)',
      body: JSON.stringify(
        {
          resourceType: 'Patient',
          id: 'insuree-0003',
          identifier: [{ type: { coding: [{ code: 'Code' }] }, value: '090909090' }],
          name: [{ use: 'official', family: 'Sesay', given: ['Mohamed'] }],
          gender: 'male',
          birthDate: '1978-02-03',
          address: [{ district: 'Kenema', state: 'Eastern' }],
        },
        null,
        2
      ),
    },
    { method: 'DELETE', path: '/api/api_fhir_r4/Patient/insuree-0003', label: 'Delete an insuree (204)' },
  ],
};
