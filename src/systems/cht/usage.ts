import type { UsageExample } from '../types.js';

/**
 * Usage examples for the cht sandbox "Usage" tab: the OpenFn job code for each
 * adaptor function, authored next to this system's seed data so a snippet and the
 * records it reads stay together. Rendered by the sandbox and run end to end by
 * `pnpm test:usage`.
 */
export const usage: UsageExample[] = [
  { fn: "get", signature: "get(path, options, callback?)", description: "Make a GET request against the CHT base URL: here, a person with their household and facility.",
    code: "get('/api/v1/person/person-patient-0001', { query: { with_lineage: true } });", apiRef: "getPerson" },
  { fn: "get", signature: "get(path, options, callback?)", description: "Export filtered data. Filters go in the query as flat, bracketed keys; a nested object is not sent.",
    code: "get('/api/v2/export/reports', {\n  query: { 'filters[forms][selected][0][code]': 'pregnancy' },\n  parseAs: 'text',\n});", apiRef: "exportReports" },
  { fn: "post", signature: "post(path, body, options, callback?)", description: "Make a POST request against the CHT base URL: here, registering a person.",
    code: "post('/api/v1/person', {\n  name: 'Hannah Bangura',\n  type: 'person',\n  parent: 'clinic-0001',\n  phone: '+23276123459',\n});", apiRef: "createPerson" },
  { fn: "put", signature: "put(path, options, callback?)", description: "Make a PUT request against the CHT base URL. The body goes in the options.",
    code: "put('/api/v1/settings', { body: { locale: 'fr' } });", apiRef: "putSettings" },
  { fn: "request", signature: "request(method, path, body, options, callback?)", description: "Make a general HTTP request with any method against the CHT base URL.",
    code: "request('GET', '/medic/_changes', null, { query: { since: 0, include_docs: true } });", apiRef: "changes" },
];
