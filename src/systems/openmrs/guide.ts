import type { SystemGuide } from '../types.js';

/**
 * Sandbox guide for the openmrs system: its blurb and the runnable example
 * requests shown on the sandbox "API" tab. Co-located with this system's seed
 * data and imported onto the plugin (`MockSystemPlugin.guide`); rendered by the
 * sandbox and referenced by usage examples' `apiRef` cross-links.
 */
export const guide: SystemGuide = {
  title: 'OpenMRS',
  docs: 'https://docs.openfn.org/adaptors/packages/openmrs-docs',
  blurb:
    'Medical record system exposed as a generic REST API ({ results, links }) and a FHIR R4 module. Any resource name works (with subresources like patient/{uuid}/identifier), updates POST to the uuid, and the same seeded patients appear in both representations. FHIR searches are paged 10 at a time, as on a real server; fhir.get follows the links.',
  auth: 'Basic',
  examples: [
    { method: 'GET', path: '/ws/rest/v1/session', label: 'Authenticated session' },
    {
      method: 'POST',
      path: '/ws/rest/v1/session',
      label: 'Set the session location (and locale)',
      body: JSON.stringify({ sessionLocation: 'a2f1c6d8-4b7e-4f19-8c3a-6e5d0b9f7a21', locale: 'en_GB' }, null, 2),
    },
    {
      method: 'GET',
      path: '/ws/rest/v1/conceptreferences?references=CIEL:5089,CIEL:5090',
      label: 'Resolve concepts by CIEL code (weight, height)',
    },
    {
      method: 'POST',
      path: '/ws/rest/v1/conceptreferences',
      label: 'Resolve a long list of concept references',
      body: JSON.stringify({ references: ['CIEL:5085', 'CIEL:5086', 'CIEL:5087', 'CIEL:5088'] }, null, 2),
    },
    { method: 'GET', path: '/ws/rest/v1/visitconfiguration', label: 'Visit configuration' },
    { method: 'GET', path: '/ws/rest/v1/addresstemplate', label: 'Address template (form layout)' },
    { method: 'GET', path: '/ws/rest/v1/localeandthemeconfiguration', label: 'Default locale and theme' },
    { method: 'GET', path: '/ws/rest/v1/implementationid', label: 'Implementation id' },
    { method: 'GET', path: '/ws/rest/v1/loggedinusers', label: 'Logged-in usernames' },
    { method: 'GET', path: '/ws/rest/v1/patient', label: 'Patient list ({ results, links })' },
    { method: 'GET', path: '/ws/rest/v1/patient?q=Doe', label: 'Search by name / identifier' },
    {
      method: 'GET',
      path: '/ws/rest/v1/patient?v=ref',
      label: 'Reference representation (?v=ref)',
    },
    { method: 'GET', path: '/ws/rest/v1/provider', label: 'Any resource name works (provider)' },
    {
      method: 'GET',
      path: '/ws/fhir2/R4/Patient',
      label: 'Same patients via the FHIR R4 module',
    },
    {
      method: 'GET',
      path: '/ws/fhir2/R4/Observation',
      label: 'FHIR Observations (fhir.get("Observation"))',
    },
    {
      method: 'POST',
      path: '/ws/rest/v1/patient',
      label: 'Register a patient: 201 with generated uuid',
      body: JSON.stringify(
        {
          identifiers: [
            {
              identifier: 'MRN-777',
              identifierType: '05a29f94-c0ed-11e2-94be-8c13b969e334',
              preferred: true,
            },
          ],
          person: {
            names: [{ givenName: 'Sandbox', familyName: 'Patient' }],
            gender: 'F',
            birthdate: '1990-01-01',
          },
        },
        null,
        2
      ),
    },
    {
      method: 'GET',
      path: '/ws/rest/v1/patient/1fdaa696-e759-4a7d-a066-f1ae557c151b',
      label: "Fetch one patient by uuid (get('patient/{uuid}'))",
    },
    {
      method: 'POST',
      path: '/ws/rest/v1/location/a2f1c6d8-4b7e-4f19-8c3a-6e5d0b9f7a21',
      label: 'Update a location: POST to its uuid (200)',
      body: JSON.stringify({ name: 'Outpatient Clinic', description: 'Main OPD block' }, null, 2),
    },
    {
      method: 'GET',
      path: '/ws/fhir2/R4/Patient/1fdaa696-e759-4a7d-a066-f1ae557c151b',
      label: 'FHIR read: the REST patient by the same uuid',
    },
    { method: 'GET', path: '/ws/fhir2/R4/Encounter', label: 'FHIR Encounters (fhir.get("Encounter"))' },
    {
      method: 'GET',
      path: '/ws/fhir2/R4/Encounter/e3a2c7d4-1b8f-4c5e-9a6d-2f7b0c1e8d93',
      label: 'FHIR read: one Encounter',
    },
    {
      method: 'GET',
      path: '/ws/fhir2/R4/Observation/0b6f4e2a-7c91-4d38-b5e2-9a1c3d8f6e47',
      label: 'FHIR read: one Observation',
    },
    { method: 'GET', path: '/ws/fhir2/R4/Condition', label: 'FHIR Conditions (fhir.get("Condition"))' },
    {
      method: 'GET',
      path: '/ws/fhir2/R4/Condition/c4d9e1f7-3a2b-4e6c-8d5f-1b7a9e0c2d64',
      label: 'FHIR read: one Condition',
    },
    {
      method: 'POST',
      path: '/ws/fhir2/R4/Patient',
      label: 'FHIR create a Patient (201 + Location)',
      body: JSON.stringify(
        {
          resourceType: 'Patient',
          identifier: [{ system: 'http://openmrs.org/identifier/OpenMRS-ID', value: 'MRN-778' }],
          name: [{ family: 'Patient', given: ['Fhir'] }],
          gender: 'female',
          birthDate: '1992-06-01',
        },
        null,
        2
      ),
    },
    {
      method: 'POST',
      path: '/ws/fhir2/R4/Encounter',
      label: 'FHIR create an Encounter',
      body: JSON.stringify(
        {
          resourceType: 'Encounter',
          status: 'finished',
          class: { system: 'http://terminology.hl7.org/CodeSystem/v3-ActCode', code: 'AMB' },
          subject: { reference: 'Patient/1fdaa696-e759-4a7d-a066-f1ae557c151b' },
          period: { start: '2026-01-15T09:00:00Z' },
        },
        null,
        2
      ),
    },
    {
      method: 'POST',
      path: '/ws/fhir2/R4/Observation',
      label: 'FHIR create an Observation (body weight)',
      body: JSON.stringify(
        {
          resourceType: 'Observation',
          status: 'final',
          code: { coding: [{ system: 'http://loinc.org', code: '29463-7', display: 'Body weight' }] },
          subject: { reference: 'Patient/1fdaa696-e759-4a7d-a066-f1ae557c151b' },
          effectiveDateTime: '2026-01-15T09:05:00Z',
          valueQuantity: { value: 61, unit: 'kg', system: 'http://unitsofmeasure.org', code: 'kg' },
        },
        null,
        2
      ),
    },
    {
      method: 'POST',
      path: '/ws/fhir2/R4/Condition',
      label: 'FHIR create a Condition',
      body: JSON.stringify(
        {
          resourceType: 'Condition',
          clinicalStatus: {
            coding: [{ system: 'http://terminology.hl7.org/CodeSystem/condition-clinical', code: 'active' }],
          },
          code: { coding: [{ system: 'http://snomed.info/sct', code: '61462000', display: 'Malaria' }] },
          subject: { reference: 'Patient/1fdaa696-e759-4a7d-a066-f1ae557c151b' },
        },
        null,
        2
      ),
    },
    {
      method: 'DELETE',
      path: '/ws/rest/v1/patient/5b0c9a8e-2f4d-4e6a-9c1b-7d3e8f2a4b65',
      label: 'Void a patient (destroy(); add ?purge=true to delete): 204',
    },
    {
      method: 'GET',
      path: '/ws/fhir2/R4/metadata',
      label: 'FHIR capabilities: resource types, search parameters, operations (no login needed)',
    },
    {
      method: 'GET',
      path: '/ws/fhir2/R4/Patient?identifier=MRN-001',
      label: 'FHIR search: find a patient by identifier',
    },
    {
      method: 'GET',
      path: '/ws/fhir2/R4/Observation?patient=1fdaa696-e759-4a7d-a066-f1ae557c151b&code=29463-7',
      label: "FHIR search: one patient's weight observations (fhir.get with a query)",
    },
    {
      method: 'GET',
      path: '/ws/fhir2/R4/Patient?_count=2',
      label: 'FHIR search, 2 per page: the Bundle carries a `next` link',
    },
    {
      method: 'GET',
      path: '/ws/fhir2/R4?_getpages=eyJ0eXBlIjoiUGF0aWVudCIsInF1ZXJ5Ijp7fX0&_getpagesoffset=2&_count=2&_bundletype=searchset',
      label: 'FHIR paging: follow that `next` link (fhir.get does this for you)',
    },
    {
      method: 'POST',
      path: '/ws/fhir2/R4/Patient/_search',
      label: 'FHIR search with the parameters in a form body',
      contentType: 'application/x-www-form-urlencoded',
      body: 'family=Kamara&gender=female',
    },
    {
      method: 'GET',
      path: '/ws/fhir2/R4/Patient/1fdaa696-e759-4a7d-a066-f1ae557c151b/$everything',
      label: 'FHIR $everything: a patient with their encounters, observations and conditions',
    },
    {
      method: 'GET',
      path: '/ws/fhir2/R4/Observation/$lastn?patient=1fdaa696-e759-4a7d-a066-f1ae557c151b&max=1',
      label: 'FHIR $lastn: the latest observation per code for a patient',
    },
    {
      method: 'PUT',
      path: '/ws/fhir2/R4/Patient/1fdaa696-e759-4a7d-a066-f1ae557c151b',
      label: 'FHIR update: replace a Patient (the body id must match the URL)',
      body: JSON.stringify(
        {
          resourceType: 'Patient',
          id: '1fdaa696-e759-4a7d-a066-f1ae557c151b',
          active: true,
          identifier: [{ system: 'http://openmrs.org/identifier/OpenMRS-ID', value: 'MRN-001' }],
          name: [{ family: 'Doe', given: ['Jane', 'Mary'] }],
          gender: 'female',
          birthDate: '1996-03-15',
          address: [{ city: 'Bo', country: 'Sierra Leone' }],
        },
        null,
        2
      ),
    },
    {
      method: 'PATCH',
      path: '/ws/fhir2/R4/Patient/1fdaa696-e759-4a7d-a066-f1ae557c151b',
      label: 'FHIR patch: add a phone number with JSON Patch',
      contentType: 'application/json-patch+json',
      body: JSON.stringify([{ op: 'add', path: '/telecom', value: [{ system: 'phone', value: '+23276000111' }] }], null, 2),
    },
    {
      method: 'DELETE',
      path: '/ws/fhir2/R4/Condition/c4d9e1f7-3a2b-4e6c-8d5f-1b7a9e0c2d64',
      label: 'FHIR delete: 200 with an OperationOutcome; reading it again is 410 Gone',
    },
  ],
};
