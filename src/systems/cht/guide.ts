import { DataStore } from '../../store.js';
import type { SandboxExample, SystemGuide } from '../types.js';
import { Couch, type Doc } from './couch.js';
import { seed } from './seed.js';

/**
 * Sandbox guide for the cht system: its blurb and the runnable example
 * requests shown on the sandbox "API" tab. Co-located with this system's seed
 * data and imported onto the plugin (`MockSystemPlugin.guide`); rendered by the
 * sandbox and referenced by usage examples' `apiRef` cross-links.
 */

// An update sends the whole record back with its current _rev, so those
// examples are built from the seeded documents.
const seeded = new DataStore();
seed(seeded, { port: 0 });
const doc = (id: string): Doc => new Couch(seeded).get(id);

const get = (path: string, label: string, id?: string): SandboxExample => ({ method: 'GET', path, label, ...(id ? { id } : {}) });
const send = (method: 'POST' | 'PUT', path: string, label: string, body: unknown, id?: string): SandboxExample => ({
  method, path, label, body: JSON.stringify(body, null, 2), ...(id ? { id } : {}),
});

const person = doc('person-patient-0001');
const household = doc('clinic-0001');
const pregnancy = doc('report-anc-0001');

export const guide: SystemGuide = {
  title: 'CHT (Community Health Toolkit)',
  docs: 'https://docs.openfn.org/adaptors/packages/cht-docs',
  blurb:
    'Medic Community Health Toolkit on CouchDB. Register people, households and reports through the REST API, read targets, exchange SMS, manage users and export CSVs or a DHIS2 dataValueSet. The same documents are at /medic as raw CouchDB: _changes, _all_docs, _find, views and _bulk_docs. An update replaces the whole record and needs its current _rev.',
  auth: 'Basic',
  examples: [
    // People and places
    send('POST', '/api/v1/person', 'Register a patient in a household', {
      name: 'Mariama Sesay', type: 'person', parent: 'clinic-0001', sex: 'female', date_of_birth: '1996-08-02', phone: '+23276123456',
    }, 'createPerson'),
    get('/api/v1/person?type=person&limit=10', 'List people, a page at a time', 'listPeople'),
    get('/api/v1/person/person-patient-0001', 'Get a person', 'getPerson'),
    get('/api/v1/person/person-patient-0001?with_lineage=true', 'Get a person with their household and facility in full'),
    send('PUT', '/api/v1/person/person-patient-0001', 'Update a person’s phone number (whole record)', { ...person, phone: '+23276000099' }, 'updatePerson'),
    send('POST', '/api/v1/place', 'Create a household under a health center', { name: 'Sesay Household', type: 'clinic', parent: 'hc-ngelehun', contact: 'person-chw-0001' }, 'createPlace'),
    get('/api/v1/place?type=clinic', 'List households'),
    get('/api/v1/place/hc-ngelehun', 'Get a health center'),
    send('PUT', '/api/v1/place/clinic-0001', 'Rename a household (whole record)', { ...household, name: 'Ngelehun Household A' }),
    get('/api/v1/contact?type=person', 'List contacts of a type'),
    get('/api/v1/contact/hc-ngelehun', 'Get a contact, person or place'),
    get('/api/v1/contact/uuid?freetext=jane', 'Search contacts by name, returning ids'),
    send('POST', '/api/v1/contact/summary', 'Contact summaries by id', { ids: ['person-chw-0001', 'person-patient-0001'] }),
    get('/api/v1/contacts-by-phone?phone=%2B23276000001', 'Find who a phone number belongs to', 'byPhone'),
    send('POST', '/api/v1/contacts-by-phone', 'Find contacts by phone (POST)', { phone: '+23276000001' }),
    send('POST', '/api/v1/people', 'Create a person (deprecated; returns { id, rev })', { name: 'Sandbox CHW', role: 'chw', phone: '+23276123457' }),
    send('POST', '/api/v1/places', 'Create a household with its contact in one call (deprecated)', {
      name: 'Koroma Household', type: 'clinic', parent: 'hc-ngelehun', contact: { name: 'Ibrahim Koroma', phone: '+23276123458' },
    }),

    // Reports and targets
    send('POST', '/api/v1/report', 'Submit a pregnancy report', {
      form: 'pregnancy', contact: 'person-chw-0001', fields: { patient_id: 'person-patient-0001', patient_name: 'Jane Doe', lmp_date: '2025-02-01', edd: '2025-11-08' },
    }, 'createReport'),
    get('/api/v1/report/uuid?form=pregnancy,delivery', 'Ids of the reports of some forms', 'reportIds'),
    get('/api/v1/report?ids=report-anc-0001,report-delivery-0001', 'Get reports by id'),
    get('/api/v1/report/report-anc-0001?with_lineage=true', 'Get a report with its patient and CHW in full', 'getReport'),
    send('PUT', '/api/v1/report/report-anc-0001', 'Mark a report as verified (whole record)', { ...pregnancy, verified: true }),
    send('POST', '/api/v1/report/summary', 'Report summaries by id', { ids: ['report-anc-0001'] }),
    get('/api/v1/target?contact_id=person-chw-0001&reporting_period=2024-04', 'A CHW’s targets for a month', 'targets'),
    get('/api/v1/target/target~2024-04~person-chw-0001~org.couchdb.user:aminata', 'Get one target document'),

    // SMS
    send('POST', '/api/v2/records', 'Submit an SMS form as JSON', { _meta: { form: 'P', from: '+23276000001', reported_date: 1735689600000 }, patient_id: '55121', lmp: 12 }, 'createRecord'),
    get('/api/sms', 'Check the SMS gateway endpoint'),
    send('POST', '/api/sms', 'Deliver an incoming SMS and collect the outgoing ones', { messages: [{ id: 'gw-0001', from: '+23276000002', content: 'I have a fever' }], updates: [] }, 'sms'),

    // Exports
    get('/api/v2/export/contacts', 'Export contacts (CSV)', 'exportContacts'),
    get('/api/v2/export/contacts?filters%5Bsearch%5D=jane', 'Export contacts matching a search (CSV)'),
    get('/api/v2/export/reports?filters%5Bforms%5D%5Bselected%5D%5B0%5D%5Bcode%5D=pregnancy', 'Export the reports of one form (CSV)', 'exportReports'),
    get('/api/v2/export/messages', 'Export outgoing messages (CSV)'),
    get('/api/v2/export/dhis?filters%5BdataSet%5D=VMuFODsyWaO&filters%5Bdate%5D%5Bfrom%5D=1711929600000', 'Export a month of targets as a DHIS2 dataValueSet', 'exportDhis'),

    // Users
    send('POST', '/api/v3/users', 'Create a CHW’s login, sent to their phone', {
      username: 'chw_mariama', fullname: 'Mariama Sesay', roles: ['chw'], place: 'hc-ngelehun', contact: 'person-chw-0001', phone: '+23276123456', token_login: true,
    }, 'createUser'),
    send('POST', '/api/v2/users', 'Create several users at once', [
      { username: 'officer_bo', password: 'Sandbox-pass-42', roles: ['program_officer'] },
      { username: 'chw_incomplete', roles: ['chw'] },
    ]),
    get('/api/v2/users?facility_id=hc-ngelehun', 'List the users of a facility', 'listUsers'),
    get('/api/v2/users/aminata', 'Get one user'),
    send('POST', '/api/v3/users/aminata', 'Update a user', { fullname: 'Aminata B. Kamara', phone: '+23276000001' }),
    get('/api/v1/users-info?role=chw&facility_id=hc-ngelehun', 'How many documents a CHW would download'),

    // Configuration and monitoring
    get('/api/v1/settings', 'App settings'),
    send('PUT', '/api/v1/settings', 'Change one setting', { locale: 'fr' }, 'putSettings'),
    get('/api/v1/forms', 'List installed forms'),
    get('/api/v1/forms/pregnancy.xml', 'Download a form’s XML'),
    get('/api/info', 'CHT version'),
    get('/api/deploy-info', 'Deployment details'),
    get('/setup/poll', 'Is the server ready?'),
    get('/api/v2/monitoring', 'Monitoring metrics', 'monitoring'),
    get('/api/v1/impact', 'Users, contacts and reports in numbers'),

    // Several documents at once
    get('/api/v1/hydrate?doc_ids=%5B%22report-anc-0001%22%5D', 'Documents with their contacts filled in'),
    send('POST', '/api/v1/hydrate', 'Documents with their contacts filled in (POST)', { doc_ids: ['report-anc-0001', 'no-such-doc'] }, 'hydrate'),

    // The CouchDB database
    get('/medic', 'Database information'),
    get('/medic/_changes?since=0&include_docs=true&limit=5', 'What changed, with the documents', 'changes'),
    send('POST', '/medic/_changes?filter=_doc_ids&include_docs=true', 'Changes to some documents only', { doc_ids: ['report-anc-0001'] }),
    get('/medic/_all_docs?startkey=%22report-%22&endkey=%22report-%EF%BF%B0%22&include_docs=true', 'Documents by id range'),
    send('POST', '/medic/_all_docs', 'Current revisions of some documents', { keys: ['clinic-0001', 'no-such-doc'] }),
    send('POST', '/medic/_find', 'Query documents with a selector', {
      selector: { type: 'data_record', form: 'pregnancy', reported_date: { $gte: 1704067200000 } }, fields: ['_id', 'reported_date', 'fields.patient_id'], limit: 100,
    }, 'find'),
    get('/medic/_design/medic-client/_view/reports_by_form?group=true', 'Count reports by form'),
    send('POST', '/medic/_design/medic-client/_view/contacts_by_parent?include_docs=true', 'Everyone in a household', { key: ['clinic-0001', 'person'] }),
    get('/medic/person-patient-0001', 'Read a doc by _id', 'readDoc'),
    send('POST', '/medic', 'Add a document', { type: 'data_record', form: 'pregnancy', reported_date: 1735689600000, contact: { _id: 'person-chw-0001' }, fields: { patient_id: 'person-patient-0001' } }),
    send('PUT', '/medic/sandbox-sync-state', 'Write a document under your own id', { type: 'openfn-sync', last_run: '2025-01-01T00:00:00.000Z' }),
    send('POST', '/medic/_bulk_docs', 'Bulk write docs', {
      docs: [{ _id: 'person-import-0001', type: 'person', name: 'Fatu Conteh', parent: { _id: 'clinic-0001', parent: { _id: 'hc-ngelehun', parent: { _id: 'district-bo' } } } }],
    }, 'bulkDocs'),
    send('POST', '/medic/_bulk_get', 'Read several documents', { docs: [{ id: 'person-chw-0001' }, { id: 'clinic-0001' }] }),
    get('/medic/form:pregnancy/xml', 'Download an attachment'),
    { method: 'PUT', path: '/medic/sandbox-note/note.txt', label: 'Upload an attachment, creating its document', body: 'Visited on Monday.', contentType: 'text/plain' },
    send('PUT', '/medic/_local/openfn-cursor', 'Keep a sync cursor that never replicates', { last_seq: '12' }),
    get('/medic/_local/openfn-cursor', 'Read the cursor back'),
    get('/_session', 'Who am I?'),
    send('POST', '/_session', 'Log in for a cookie', { name: 'aminata', password: 'sandbox' }),

    // Deletions
    send('POST', '/api/v1/bulk-delete', 'Delete several documents', { docs: [{ _id: 'report-delivery-0001' }] }),
    { method: 'DELETE', path: `/medic/target~2024-03~person-chw-0001~org.couchdb.user:aminata?rev=${doc('target~2024-03~person-chw-0001~org.couchdb.user:aminata')._rev}`, label: 'Delete one document (needs its _rev)' },
    { method: 'DELETE', path: '/api/v1/users/aminata', label: 'Delete a user’s login' },
  ],
};
