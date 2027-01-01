import type { UsageExample } from '../types.js';

/**
 * Usage examples for the primero sandbox "Usage" tab: the OpenFn job code for each
 * adaptor function. Rendered by the sandbox and run end to end by `pnpm test:usage`.
 *
 * createCase and updateCase take the fields directly. The adaptor's own docs wrap them
 * in `data`, which is then wrapped again on the way out, and Primero drops it all.
 */
const check = (test: string, message: string): string => `\nfn(state => {\n  if (!(${test})) throw new Error('${message}');\n  return state;\n});`;

export const usage: UsageExample[] = [
  { fn: 'getCases', signature: 'getCases(query, options, callback?)', description: 'Fetch cases, filtered on any field: lists, ranges, paging.',
    code: "getCases({ sex: 'female', age: '10..17', per: 100 });" + check('state.data.length && state.data.every(c => c.sex === "female")', 'no cases'), apiRef: 'case-filter' },
  { fn: 'createCase', signature: 'createCase(params, callback?)', description: 'Register a case. Pass the fields directly, not inside `data`.',
    code: "createCase({\n  name_first: 'Edwin',\n  name_last: 'Edgemont',\n  age: 16,\n  sex: 'male',\n  module_id: 'primeromodule-cp',\n});" + check('state.data.age === 16', 'the case was created empty'), apiRef: 'case-create' },
  { fn: 'updateCase', signature: 'updateCase(id, params, callback?)', description: 'Update a case by record id. Pass the fields directly, not inside `data`.',
    code: "updateCase('a4d1f9c2-3b7e-4e18-9c2a-8f6b1d0e5a73', { age: 17 });" + check('state.data.age === 17', 'nothing was updated'), apiRef: 'case-patch' },
  { fn: 'upsertCase', signature: 'upsertCase(params, callback?)', description: 'Do not use with adaptor 4.2.2: it wraps the fields twice, so Primero creates an empty case or updates nothing. Look the case up with getCases, then call createCase or updateCase.',
    code: "upsertCase({\n  externalIds: ['national_id_no'],\n  data: { national_id_no: 'SL-2011-0417', age: 13 },\n});" },
  { fn: 'getReferrals', signature: 'getReferrals(params, callback?)', description: "Fetch a case's referrals, by record id or (without externalId) by case_id.",
    code: "getReferrals({ externalId: 'record_id', id: 'a4d1f9c2-3b7e-4e18-9c2a-8f6b1d0e5a73' });" + check('state.data.length', 'no referrals'), apiRef: 'case-referrals' },
  { fn: 'createReferrals', signature: 'createReferrals(params, callback?)', description: 'Refer several cases to one user. Adaptor 4.2.2 makes the referrals and then fails reading the answer; use http.post as below.',
    code: "createReferrals({\n  ids: ['a4d1f9c2-3b7e-4e18-9c2a-8f6b1d0e5a73'],\n  transitioned_to: 'primero_cp',\n});", apiRef: 'case-refer-bulk' },
  { fn: 'updateReferral', signature: 'updateReferral(params, callback?)', description: 'Accept, reject or complete one referral.',
    code: "updateReferral({\n  caseExternalId: 'record_id',\n  caseId: 'a4d1f9c2-3b7e-4e18-9c2a-8f6b1d0e5a73',\n  id: 'd5a8e1f0-2b6c-4f3d-8e7a-1c9b0f4e2d65',\n  data: { status: 'accepted' },\n});" + check("state.data.body.data.status === 'accepted'", 'the referral did not change'), apiRef: 'case-referral-patch' },
  { fn: 'getForms', signature: 'getForms(query, callback?)', description: 'Fetch forms and their fields, for one record type or module.',
    code: "getForms({ record_type: 'case', module_id: 'primeromodule-cp' });" + check('state.data.length', 'no forms'), apiRef: 'form-list' },
  { fn: 'getLookups', signature: 'getLookups(query, callback?)', description: 'Fetch a page of option lists.',
    code: 'getLookups({ per: 50, page: 1 });' + check('state.data.length', 'no lookups'), apiRef: 'lookup-list' },
  { fn: 'getLocations', signature: 'getLocations(query, callback?)', description: 'Fetch a page of locations, with their hierarchy.',
    code: 'getLocations({ page: 1, per: 20, hierarchy: true });' + check('state.data[0].hierarchy', 'no locations'), apiRef: 'location-list' },
  { fn: 'get', signature: 'get(path, query?)', description: 'Fetch every page of a list, here the registry.',
    code: "get('registry_records', { per: 50 });" + check('state.data.length', 'no registry records'), apiRef: 'registry-list' },
  { fn: 'http.get', signature: 'http.get(path, options?)', description: 'Low-level GET; query parameters go in `query`.',
    code: "http.get('cases', { query: { risk_level: 'high', fields: 'short' } });" + check('state.data.data.length', 'no cases'), apiRef: 'case-filter' },
  { fn: 'http.post', signature: 'http.post(path, data, options?)', description: 'Low-level POST; the body is wrapped in { data } once. Here, a bulk referral.',
    code: "http.post('cases/referrals', {\n  ids: ['a4d1f9c2-3b7e-4e18-9c2a-8f6b1d0e5a73'],\n  transitioned_to: 'primero_cp',\n  notes: 'Safe house needed',\n});" + check('state.data.data.length === 1', 'nothing was referred'), apiRef: 'case-refer-bulk' },
  { fn: 'http.patch', signature: 'http.patch(path, data, options?)', description: 'Low-level PATCH of one record; answers with what changed.',
    code: "http.patch('cases/a4d1f9c2-3b7e-4e18-9c2a-8f6b1d0e5a73', { risk_level: 'low' });" + check("state.data.data.risk_level === 'low'", 'nothing was updated'), apiRef: 'case-patch' },
];
