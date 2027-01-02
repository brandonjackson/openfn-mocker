import type { SandboxExample, SystemGuide } from '../types.js';
import { BULK_JOB_ID, DATA_SOURCE_ID, FACILITY_TABLE_ID, UPLOAD_ID } from './seed.js';

const XML = 'text/xml';
const MULTIPART = 'multipart/form-data; boundary=sandbox';
const API = '/a/{{domain}}/api';
const V05 = `${API}/v0.5`;

const get = (path: string, label: string, id?: string): SandboxExample => ({ method: 'GET', path, label, ...(id ? { id } : {}) });
const send = (method: 'POST' | 'PUT' | 'PATCH' | 'DELETE', path: string, label: string, body?: unknown, id?: string): SandboxExample => ({
  method, path, label, ...(body === undefined ? {} : { body: JSON.stringify(body, null, 2) }), ...(id ? { id } : {}),
});
const upload = (path: string, label: string, file: string, csv: string, fields: Record<string, string>): SandboxExample => ({
  method: 'POST',
  path,
  label,
  contentType: MULTIPART,
  body:
    `--sandbox\r\nContent-Disposition: form-data; name="${file}"; filename="rows.csv"\r\nContent-Type: text/csv\r\n\r\n${csv}\r\n` +
    Object.entries(fields).map(([k, v]) => `--sandbox\r\nContent-Disposition: form-data; name="${k}"\r\n\r\n${v}\r\n`).join('') +
    '--sandbox--\r\n',
});
const NEW_ROW = { data_type_id: FACILITY_TABLE_ID, fields: { code: { field_list: [{ field_value: 'TIK', properties: {} }] }, name: { field_list: [{ field_value: 'Tikonko CHC', properties: {} }] } } };
const RENAMED_ROW = { data_type_id: FACILITY_TABLE_ID, fields: { code: { field_list: [{ field_value: 'NGL' }] }, name: { field_list: [{ field_value: 'Ngelehun Health Centre' }] } } };
const ROW = 'e8433b25e60c4e228b0c7a679af2847b';

/**
 * Sandbox guide for the commcare system: its blurb and the runnable example
 * requests shown on the sandbox "API" tab. Co-located with this system's seed
 * data and imported onto the plugin (`MockSystemPlugin.guide`); rendered by the
 * sandbox and referenced by usage examples' `apiRef` cross-links.
 */
export const guide: SystemGuide = {
  title: 'CommCare HQ',
  docs: 'https://docs.openfn.org/adaptors/packages/commcare-docs',
  blurb:
    'Mobile data collection. Every Data API resource answers at its current URL (`{resource}/v1/`, or `v2`), which `http.*` uses, and at the legacy `v0.5/{resource}/` that `get()` and `post()` use. Submitted forms create and change cases, as they do in CommCare. Cases and forms are read-only in v0.5: write with Case API v2 or a form.',
  auth: 'Basic / apiKey header',
  vars: { domain: 'test-project' },
  examples: [
    // --- v0.5, what get() and post() call
    get(`${V05}/case/`, 'Cases, at the legacy URL get() uses'),
    get(`${V05}/case/?type=patient&closed=false`, 'Filter cases by type and status'),
    get(`${V05}/case/case-0001/`, 'One case'),
    get(`${V05}/form/`, 'Submitted forms, newest first'),
    get(`${V05}/user/`, 'Mobile workers'),
    get(`${V05}/configurablereportdata/report-abc/`, 'Report data (fetchReportData)', 'report-data'),
    {
      method: 'POST',
      path: '/a/{{domain}}/receiver/app-001/',
      label: 'Submit a form that registers a patient (what submit() sends). Its case block creates the case',
      contentType: XML,
      id: 'submit-form',
      body:
        '<?xml version="1.0"?>\n' +
        '<data xmlns="http://openrosa.org/formdesigner/PATIENT-REG-FORM" name="Patient Registration">\n' +
        '  <patient_name>Sandbox Patient</patient_name>\n' +
        '  <patient_age>30</patient_age>\n' +
        '  <case case_id="sandbox-case-1" user_id="user-fieldworker-01" date_modified="2026-12-01T10:00:00Z" xmlns="http://commcarehq.org/case/transaction/v2">\n' +
        '    <create><case_type>patient</case_type><case_name>Sandbox Patient</case_name><owner_id>owner-clinic-001</owner_id></create>\n' +
        '    <update><age>30</age><village>Ngelehun</village></update>\n' +
        '  </case>\n' +
        '  <meta xmlns="http://openrosa.org/jr/xforms"><instanceID>sandbox-form-1</instanceID><userID>user-fieldworker-01</userID></meta>\n' +
        '</data>',
    },
    {
      method: 'POST',
      path: '/a/{{domain}}/receiver/',
      label: 'Submit a form with no application: this one closes the case above',
      contentType: XML,
      body:
        '<data xmlns="http://openrosa.org/formdesigner/PATIENT-EXIT-FORM">\n' +
        '  <reason>Moved away</reason>\n' +
        '  <case case_id="sandbox-case-1" user_id="user-fieldworker-01" xmlns="http://commcarehq.org/case/transaction/v2"><close/></case>\n' +
        '</data>',
    },
    get(`${V05}/form/sandbox-form-1/`, 'The form just submitted, as JSON'),
    get(`${V05}/application/`, 'Applications with their modules, forms and questions'),
    get(`${V05}/application/app-001/`, 'One application'),
    get(`${V05}/group/`, 'Groups of mobile workers'),
    get(`${V05}/web-user/`, 'Web users and their permissions'),
    get(`${V05}/fixture/?fixture_type=facilities`, 'Lookup table rows as plain values'),
    get(`${V05}/lookup_table/`, 'Lookup table definitions'),
    get(`${V05}/lookup_table_item/`, 'Lookup table rows with their value properties'),
    get(`${V05}/location_type/`, 'Location types (the hierarchy levels)'),
    get(`${V05}/location/`, 'Locations, v1 format: type and parent are links'),
    get(`${V05}/location/loc-001/`, 'One location, v1 format'),
    get(`${V05}/simplereportconfiguration/`, 'Reports in the project, with their filters'),
    send('POST', `${V05}/user/`, 'Create a mobile worker. Only the id comes back', {
      username: 'fieldworker03', password: 'example-only', first_name: 'Musa', last_name: 'Kargbo', phone_numbers: ['+23276000000'], role: 'CHW',
    }, 'user-create'),
    get(`${V05}/user/user-fieldworker-01/`, 'One mobile worker'),
    send('POST', `${V05}/group/`, 'Create a group. Only the id comes back', { name: 'Makeni field team', case_sharing: true, users: ['user-fieldworker-01'] }),
    send('POST', `${V05}/lookup_table_item/`, 'Add a lookup table row. The answer has no body', NEW_ROW),
    send('PUT', `${V05}/user/user-fieldworker-01/`, 'Change a mobile worker, as request() would', { phone_numbers: ['+23276000009'], language: 'kri' }),
    send('PATCH', `${V05}/group/`, 'Create several groups at once', { objects: [{ name: 'Kenema team' }] }),

    // --- cases
    get(`${API}/case/v2/?case_type=patient&limit=2`, 'Case API v2: patients, two to a page. Follow `next`', 'case-v2-list'),
    get(`${API}/case/v2/?properties.village=Ngelehun&closed=false&fields=case_id,case_name&fields.properties=age`, 'Case API v2: filter on a case property and pick the fields to return'),
    get(`${API}/case/v2/case-0001`, 'Case API v2: one case'),
    get(`${API}/case/v2/ext/PAT-0003/`, 'Case API v2: one case by external id'),
    send('POST', `${API}/case/v2/bulk-fetch/`, 'Case API v2: several cases by id. A missing one comes back as an error stub', { case_ids: ['case-0001', 'case-0002', 'case-9999'] }),
    send('POST', `${API}/case/v2/`, 'Case API v2: create a case', {
      case_type: 'patient', case_name: 'Mariama Bangura', owner_id: 'owner-clinic-001', external_id: 'PAT-0100', properties: { age: '31', village: 'Ngelehun' },
    }, 'case-v2-create'),
    send('POST', `${API}/case/v2/`, 'Case API v2: a mother and her child in one request, linked by a temporary id', [
      { create: true, temporary_id: 'mother', case_type: 'patient', case_name: 'Isata Koroma', owner_id: 'owner-clinic-001', properties: { age: '24' } },
      {
        create: true, case_type: 'child', case_name: 'Baby Koroma', owner_id: 'owner-clinic-001', properties: { dob: '2026-11-02' },
        indices: { parent: { temporary_id: 'mother', case_type: 'patient', relationship: 'child' } },
      },
    ]),
    send('PUT', `${API}/case/v2/case-0002`, 'Case API v2: update a case. Only what is sent changes', { properties: { village: 'Makeni' } }),
    send('PUT', `${API}/case/v2/ext/PAT-0200/`, 'Case API v2: upsert by external id (creates it here)', {
      case_type: 'patient', case_name: 'Sorie Koroma', owner_id: 'owner-clinic-002', properties: { age: '40' },
    }, 'case-v2-upsert-ext'),
    send('PUT', `${API}/case/v2/`, 'Case API v2: upsert several cases in one form. Each needs `create`: null upserts on external_id', [
      { create: null, external_id: 'PAT-0001', properties: { age: '29' } },
      { create: null, external_id: 'PAT-0300', case_type: 'patient', case_name: 'Hawa Jalloh', owner_id: 'owner-clinic-001' },
    ], 'case-v2-upsert-bulk'),
    get(`${API}/case/v1/?type=child&parent_cases__full=true`, 'Case API v1: children, with the parent case inside each'),
    get(`${API}/case/v1/case-0001/?xforms_by_name__full=true`, 'Case API v1: one case with the forms that touched it'),
    send('POST', `${API}/case/custom/village-totals/`, 'A custom inbound API: this project turns a posted report into cases', { data: [{ village: 'Ngelehun', cases: 2 }, { village: 'Makeni', cases: 1 }] }, 'inbound'),

    // --- forms
    get(`${API}/form/v1/?xmlns=http://openrosa.org/formdesigner/PATIENT-REG-FORM&order_by=received_on`, 'Submissions of one form, oldest first'),
    get(`${API}/form/v1/form-0001/?cases__full=true`, 'One submission with the cases it touched'),
    send('POST', `${API}/form/v1/bulk-action/`, 'Archive forms in bulk. Returns a job to poll', { action: 'archive', form_ids: ['form-0003', 'form-9999'] }, 'bulk-form-action'),
    get(`${API}/form/v1/bulk-action/${BULK_JOB_ID}/`, 'A bulk form job: progress and the ids it skipped'),
    get(`${API}/domain_forms/v1/?application_id=app-001`, 'Form names and xmlns of an application'),
    get(`${API}/application/v1/`, 'Applications'),
    get(`${API}/application/v1/app-001/`, 'One application: case properties, questions and builds'),
    get('/a/{{domain}}/apps/api/list_apps/', 'Applications with a link to download each one'),

    // --- people
    get(`${API}/user/v1/?group=group-0001`, 'Mobile workers in a group'),
    get(`${API}/user/v1/?archived=true`, 'Deactivated mobile workers'),
    get(`${API}/user/v1/user-clinic-02/?extras=true`, 'One mobile worker with form counts'),
    send('POST', `${API}/user/v1/`, 'Create a mobile worker with a location', {
      username: 'clinic04', password: 'example-only', first_name: 'Adama', last_name: 'Turay', language: 'en', primary_location: 'loc-003', locations: ['loc-003'],
    }),
    send('PUT', `${API}/user/v1/user-clinic-02/`, 'Move a mobile worker to another location', { primary_location: 'loc-003', locations: ['loc-003'], user_data: { cadre: 'hospital' } }),
    send('POST', `${API}/user/v1/user-clinic-02/email_password_reset/`, 'Email a mobile worker a password reset link'),
    send('POST', `${API}/user/v1/user-fieldworker-01/deactivate/`, 'Deactivate a mobile worker who left'),
    send('POST', `${API}/user/v1/user-fieldworker-01/activate/`, 'Reactivate them'),
    get(`${API}/bulk-user/v1/?q=last_name:worker&fields=id&fields=username`, 'Search mobile and web users, two fields each'),
    get(`${API}/web-user/v1/`, 'Web users'),
    get(`${API}/web-user/v1/web-manager-02/`, 'One web user'),
    send('PATCH', `${API}/web-user/v1/web-manager-02/`, 'Change a web user\'s role and location', { role: 'App Editor', primary_location_id: 'loc-002', assigned_location_ids: ['loc-002', 'loc-003'] }),
    send('POST', `${API}/web-user/v1/web-manager-02/deactivate/`, 'Suspend a web user\'s access to this project'),
    send('POST', `${API}/web-user/v1/web-manager-02/activate/`, 'Restore it'),
    send('POST', `${API}/invitation/v1/`, 'Invite a web user', { email: 'analyst@example.com', role: 'Read Only' }),
    get(`${API}/group/v1/`, 'Groups and their members'),
    get(`${API}/group/v1/group-0001/`, 'One group'),
    send('POST', `${API}/group/v1/`, 'Create a group', { name: 'Vaccination team', reporting: true, users: ['user-clinic-02'] }),
    send('PATCH', `${API}/group/v1/`, 'Create several groups. Returns their ids', { objects: [{ name: 'Team North' }, { name: 'Team South', case_sharing: true }] }),
    send('PUT', `${API}/group/v1/group-0001/`, 'Replace the members of a group', { users: ['user-fieldworker-01'] }),
    get(`${API}/domain_usernames/v1/`, 'Every username, with its id'),
    get(`${API}/analytics-roles/v1/`, 'Your CommCare Analytics roles'),
    get('/api/identity/v1/', 'Who these credentials belong to: a cheap connection test'),
    get('/api/user_domains/v1/', 'Project spaces these credentials can reach'),

    // --- places and lookup tables
    get(`${API}/location/v2/?location_type_code=facility`, 'Location API v2: facilities', 'location-v2-list'),
    get(`${API}/location/v2/loc-002/`, 'Location API v2: one location'),
    send('POST', `${API}/location/v2/`, 'Location API v2: create a location under a parent', {
      name: 'Tikonko CHC', location_type_code: 'facility', parent_location_id: 'loc-002', location_data: { facility_level: 'CHC' },
    }, 'location-v2-create'),
    send('PUT', `${API}/location/v2/loc-003/`, 'Location API v2: set coordinates', { latitude: '7.9560', longitude: '-11.7410' }),
    send('PATCH', `${API}/location/v2/`, 'Location API v2: create and update in bulk. All or nothing; returns the ids', {
      objects: [
        { name: 'Gerihun CHP', location_type_code: 'facility', parent_location_id: 'loc-002' },
        { location_id: 'loc-001', location_data: { facility_level: 'CHC', beds: '12' } },
      ],
    }),
    get(`${API}/location/v1/?site_code=ngelehun`, 'Location API v1: look up by site code'),
    get(`${API}/location/v1/loc-001/`, 'Location API v1: one location'),
    get(`${API}/location_type/v1/`, 'Location types'),
    get(`${API}/location_type/v1/2/`, 'One location type'),
    get(`${API}/fixture/v1/?fixture_type=facilities`, 'Rows of one lookup table, as plain values'),
    get(`${API}/fixture/v1/${ROW}/`, 'One row, as plain values'),
    get(`${API}/lookup_table/v1/`, 'Lookup tables'),
    get(`${API}/lookup_table/v1/${FACILITY_TABLE_ID}/`, 'One lookup table'),
    send('POST', `${API}/lookup_table/v1/`, 'Create a lookup table. The answer has no body, so list the tables to get its id', { tag: 'vaccines', is_global: true, fields: [{ field_name: 'name', properties: [] }] }),
    send('PUT', `${API}/lookup_table/v1/${FACILITY_TABLE_ID}/`, 'Add a column to a lookup table', { tag: 'facilities', fields: [{ field_name: 'code', properties: [] }, { field_name: 'name', properties: [] }, { field_name: 'level', properties: [] }] }),
    get(`${API}/lookup_table_item/v2/?data_type_id=${FACILITY_TABLE_ID}`, 'Rows of one lookup table'),
    get(`${API}/lookup_table_item/v2/${ROW}/`, 'One row'),
    send('POST', `${API}/lookup_table_item/v2/`, 'Add a row. v2 returns it', NEW_ROW, 'row-create'),
    send('PUT', `${API}/lookup_table_item/v2/${ROW}/`, 'Change a row', RENAMED_ROW),
    get(`${API}/lookup_table_item/v1/`, 'Rows of every table, v1'),
    get(`${API}/lookup_table_item/v1/${ROW}/`, 'One row, v1'),
    send('POST', `${API}/lookup_table_item/v1/`, 'Add a row, v1: no body comes back', NEW_ROW),
    send('PUT', `${API}/lookup_table_item/v1/${ROW}/`, 'Change a row, v1: no body comes back', RENAMED_ROW),

    // --- spreadsheets
    upload('/a/{{domain}}/importer/excel/bulk_upload_api/', "Case spreadsheet import (what submitXls() and bulk('case-data') send). Poll status_url", 'file', 'name,external_id\r\nJane Doe,PAT-0001', {
      case_type: 'patient', search_field: 'external_id', create_new_cases: 'on',
    }),
    get(`/a/{{domain}}/importer/history/uploads/${UPLOAD_ID}/status`, 'Outcome of a case import: rows matched, cases created, errors', 'upload-status'),
    upload('/a/{{domain}}/fixtures/fixapi/', "Lookup table spreadsheet (what bulk('lookup-table') sends)", 'file-to-upload', 'code,name\r\nNGL,Ngelehun CHC', { replace: 'false' }),
    get('/a/{{domain}}/fixtures/fixapi/status/dl-0001/', 'Outcome of a lookup table upload sent with async=true'),

    // --- reports and monitoring
    get(`${API}/simplereportconfiguration/v1/`, 'Reports in the project'),
    get(`${API}/simplereportconfiguration/v1/report-abc/`, 'One report: its columns and filters'),
    get(`${API}/configurablereportdata/v1/report-abc/?village=Ngelehun`, 'Report data for one village'),
    get(`${API}/ucr_data_source/v1/`, 'Data sources behind reports'),
    get(`${API}/ucr_data_source/v1/${DATA_SOURCE_ID}/`, 'One data source: its filter and columns'),
    send('PUT', `${API}/ucr_data_source/v1/${DATA_SOURCE_ID}/`, 'Rename a data source', { display_name: 'Patients (all clinics)' }),
    get(`${API}/ucr/v1/?data_source_id=${DATA_SOURCE_ID}&limit=3`, 'Rows of a data source, three to a page'),
    get(`${API}/det_export_instance/v1/`, 'Exports set up for the Data Export Tool'),
    get(`${API}/det_export_instance/v1/export-patients/`, 'One export'),
    get(`${API}/odata/cases/v1/export-patients/`, 'OData service document of a case feed'),
    get(`${API}/odata/cases/v1/export-patients/feed?limit=2`, 'OData feed of cases'),
    get(`${API}/odata/forms/v1/export-registrations/`, 'OData service document of a form feed'),
    get(`${API}/odata/forms/v1/export-registrations/feed`, 'OData feed of forms'),
    get(`${API}/messaging-event/v1/?status=error`, 'Messages that failed'),
    get(`${API}/messaging-event/v1/501/`, 'One messaging event with the texts sent'),
    get(`${API}/device-log/v1/?type=login`, 'Device logs: sign-ins on phones'),
    get(`${API}/device-log/v1/1/`, 'One device log entry'),
    get(`${API}/action_times/v1/?users=admin@example.com`, 'When a web user was active each day'),
    get(`${API}/domain_cases/v1/`, 'Case types in use'),
    get(`${API}/project_space_metadata/v1/`, 'The project space: plan, usage and settings'),
    get(`${API}/project_space_metadata/v1/{{domain}}/`, 'The same, as one record'),
    ...(
      [
        ['domain', 'project spaces and their usage'], ['mobileuser', 'mobile workers and their last sync'], ['webuser', 'web users and their last login'],
        ['formsubmission', 'form submissions'], ['commcareversioncompliance', 'mobile workers on an old CommCare version'],
        ['applicationversioncompliance', 'mobile workers on an old application version'], ['apikeys', 'API keys and when they expire'],
        ['twofactorauth', 'project spaces without two-factor sign-in'], ['dataforwarding', 'data forwarding services'], ['odatafeed', 'OData feeds'],
        ['dataexportreport', 'data exports'], ['casemanagement', 'use of case management'], ['sms', 'messages sent and received'],
      ] as const
    ).map(([name, what]) => get(`/a/{{domain}}/enterprise/api/v1/${name}/`, `Enterprise report: ${what}`)),

    // --- removals, last
    send('DELETE', `${API}/lookup_table_item/v2/${ROW}/`, 'Delete a lookup table row'),
    send('DELETE', `${API}/lookup_table_item/v1/a90f3c1d52b84e67b1c0d4e5f6a7b8c9/`, 'Delete a lookup table row, v1'),
    send('DELETE', `${API}/lookup_table/v1/${FACILITY_TABLE_ID}/`, 'Delete a lookup table and its rows'),
    send('DELETE', `${API}/group/v1/group-0002/`, 'Delete a group'),
    send('DELETE', `${V05}/group/group-0001/`, 'Delete a group at its legacy URL'),
    send('DELETE', `${API}/user/v1/user-retired-03/`, 'Delete a mobile worker'),
  ],
};
