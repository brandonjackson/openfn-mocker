import type { UsageExample } from '../types.js';

/** Usage examples for the fhir-eswatini sandbox "Usage" tab, run end to end by `pnpm test:usage`. */
export const usage: UsageExample[] = [
  { fn: "read", signature: "read(reference)", description: "Read one resource by type and id.",
    code: "read('Patient/pat-1');", apiRef: "read-patient" },
  { fn: "search", signature: "search(resourceType, options)", description: "Search a resource type; `query` holds FHIR search parameters.",
    code: "search('Observation', {\n  query: { patient: 'pat-1', code: '85354-9' },\n  sort: '-date',\n});", apiRef: "search-readings" },
  { fn: "create", signature: "create(resource)", description: "Create a resource; the server assigns the id.",
    code: "create({\n  resourceType: 'Patient',\n  identifier: [{ system: 'urn:example:mrn', value: 'MRN-200' }],\n  name: [{ family: 'Dlamini', given: ['Nomsa'] }],\n  gender: 'female',\n  birthDate: '1992-06-01',\n});", apiRef: "create-patient" },
  { fn: "update", signature: "update(reference, resource)", description: "Replace a resource, or create it with this id.",
    code: "update('Patient/pat-2', {\n  resourceType: 'Patient',\n  id: 'pat-2',\n  name: [{ family: 'Smith', given: ['John'] }],\n  gender: 'male',\n  birthDate: '1988-07-22',\n});", apiRef: "update-patient" },
  { fn: "delete", signature: "delete(reference)", description: "Delete a resource. `delete` is a JavaScript keyword: called by that name in a job it silently does nothing, so import it under another.",
    code: "import { delete as remove } from '@openfn/language-fhir-eswatini';\nremove('Appointment/appt-1');", apiRef: "delete-appointment" },
  { fn: "uploadBundle", signature: "uploadBundle(bundle, log)", description: "Send the Bundle built with addToBundle() as one transaction.",
    code: "addToBundle([\n  { resourceType: 'Patient', id: 'new-patient', name: [{ family: 'Dlamini' }] },\n  {\n    resourceType: 'Encounter',\n    id: 'new-visit',\n    status: 'finished',\n    class: { code: 'AMB' },\n    subject: { reference: 'Patient/new-patient' },\n  },\n]);\nuploadBundle();", apiRef: "transaction" },
];
