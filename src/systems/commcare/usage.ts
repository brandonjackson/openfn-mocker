import type { UsageExample } from '../types.js';

/**
 * Usage examples for the commcare sandbox "Usage" tab: the OpenFn job code for each
 * adaptor function, authored next to this system's seed data so a snippet and the
 * records it reads stay together. Rendered by the sandbox and run end to end by
 * `pnpm test:usage`.
 */
export const usage: UsageExample[] = [
  { fn: 'get', signature: 'get(path, params = {}, callback = state => state)', description: 'Fetch resources from the legacy v0.5 Data API, auto-paginating into state.data.',
    code: "get('case/', { type: 'patient' });", apiRef: 'ex1' },
  { fn: 'post', signature: 'post(path, data, params = {}, callback = state => state)', description: 'Send a JSON body to the legacy v0.5 Data API. It takes users, groups and lookup tables, not cases or forms.',
    code: "post('user/', {\n  username: 'fieldworker09',\n  password: 'example-only',\n  first_name: 'Kadiatu',\n  last_name: 'Bah',\n});", apiRef: 'user-create' },
  { fn: 'list', signature: 'list(resourceType, options = {})', description: 'Fetch every page of a resource. Defaults to API version v2; name the version for the resources that only have v1.',
    code: "list('case', { case_type: 'patient', pageSize: 2 });", apiRef: 'case-v2-list' },
  { fn: 'getResource', signature: 'getResource(resourceType, id, options = {})', description: 'Fetch one record by id, or several cases by a list of ids.',
    code: "getResource('case', 'case-0001');" },
  { fn: 'submitXls', signature: 'submitXls(data, params)', description: 'Bulk-upload an array of objects to CommCare by converting them into an XLS import.',
    code: "submitXls([{ name: 'Jane Doe', phone: '0000000' }], {\n  case_type: 'patient', search_field: 'external_id', create_new_cases: 'on',\n});" },
  { fn: 'submit', signature: 'submit(data)', description: 'Convert JSON fields to XML and submit them to CommCare as an OpenRosa x-form. A case block creates or changes a case.',
    code: "submit({\n  '@': { xmlns: 'http://openrosa.org/formdesigner/PATIENT-REG-FORM' },\n  patient_name: 'Aminata Sesay',\n  case: {\n    '@': { case_id: 'case-from-submit', user_id: 'user-fieldworker-01', xmlns: 'http://commcarehq.org/case/transaction/v2' },\n    create: { case_type: 'patient', case_name: 'Aminata Sesay', owner_id: 'owner-clinic-001' },\n  },\n});\n\n// The case the form created\ngetResource('case', 'case-from-submit');", apiRef: 'submit-form' },
  { fn: 'fetchReportData', signature: 'fetchReportData(reportId, params, postUrl)', description: 'GET data from a CommCare configurable report and POST the response to another same-origin endpoint.',
    code: "// postUrl must share hostUrl's origin: use a relative path, not an external\n// absolute URL (which the adaptor rejects with BASE_URL_MISMATCH).\nfetchReportData('report-abc', { limit: 10 }, '/a/test-project/api/case/custom/village-totals/');", apiRef: 'report-data' },
  { fn: 'request', signature: 'request(method, path, body, params = {})', description: 'Make an arbitrary HTTP request against any CommCare REST API endpoint.',
    code: "// request() takes the full API path (unlike get(), which prefixes the\n// domain-scoped Data API base for you).\nrequest('GET', '/a/test-project/api/v0.5/case/', {}, { offset: 0, limit: 20 });", apiRef: 'ex0' },
  { fn: 'bulk', signature: 'bulk(type, data, params)', description: 'Bulk-upload case-data or lookup-table records to CommCare as an XLSX import.',
    code: "bulk('case-data', [{ name: 'Jane Doe', phone: '0000000' }], {\n  case_type: 'patient', search_field: 'external_id', create_new_cases: 'on',\n});" },
  { fn: 'http.get', signature: 'http.get(path, params = {}, callback)', description: 'GET any current CommCare API. A relative path is prefixed with /a/{domain}/api/; `paginate: true` follows the Case API v2 cursor (or the Tastypie `meta.next`) and collects every page into state.data.',
    code: "http.get('case/v2/', { case_type: 'patient', limit: 2, paginate: true });", apiRef: 'case-v2-list' },
  { fn: 'http.post', signature: 'http.post(path, data, params = {})', description: 'POST JSON to any current CommCare API, here creating a case through Case API v2.',
    code: "http.post('case/v2/', {\n  case_type: 'patient',\n  case_name: 'Mariama Bangura',\n  owner_id: 'owner-clinic-001',\n  external_id: 'PAT-0100',\n  properties: { age: '31', village: 'Ngelehun' },\n});", apiRef: 'case-v2-create' },
  { fn: 'http.request', signature: 'http.request(method, path, body, params = {})', description: 'Any method against any current CommCare API, here an upsert by external id through Case API v2.',
    code: "http.request('PUT', 'case/v2/ext/PAT-0200/', {\n  case_type: 'patient',\n  case_name: 'Sorie Koroma',\n  owner_id: 'owner-clinic-002',\n});", apiRef: 'case-v2-upsert-ext' },
];
