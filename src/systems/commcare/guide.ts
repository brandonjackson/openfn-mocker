import type { SystemGuide } from '../types.js';

const XML = 'text/xml';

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
    'Mobile data collection. The legacy v0.5 Data API returns Tastypie { meta, objects } envelopes for any resource (case, form, user, application, location); the current Case API v2 (cursor-paged), Location API v2 and bulk form actions, the configurable reports and the OpenRosa form receiver are also served.',
  auth: 'Basic / apiKey header',
  vars: { domain: 'test-project' },
  examples: [
    {
      method: 'GET',
      path: '/a/{{domain}}/api/v0.5/case/',
      label: 'Case list (Tastypie { meta, objects })',
    },
    {
      method: 'GET',
      path: '/a/{{domain}}/api/v0.5/case/?type=patient',
      label: 'Filter cases by type',
    },
    {
      method: 'GET',
      path: '/a/{{domain}}/api/v0.5/case/case-0001/',
      label: 'Single case by case_id',
    },
    { method: 'GET', path: '/a/{{domain}}/api/v0.5/form/', label: 'Submitted forms' },
    { method: 'GET', path: '/a/{{domain}}/api/v0.5/user/', label: 'Mobile workers (any v0.5 resource)' },
    {
      method: 'GET',
      path: '/a/{{domain}}/api/v0.5/configurablereportdata/report-abc/',
      label: 'Configurable report data (fetchReportData)',
    },
    {
      method: 'POST',
      path: '/a/{{domain}}/receiver/',
      label: 'OpenRosa form submission: returns an OpenRosaResponse XML ack',
      contentType: XML,
      body:
        '<?xml version="1.0"?>\n' +
        '<data xmlns="http://openrosa.org/formdesigner/PATIENT-REG-FORM">\n' +
        '  <patient_name>Sandbox Patient</patient_name>\n' +
        '  <patient_age>30</patient_age>\n' +
        '  <village>Ngelehun</village>\n' +
        '</data>',
    },
    { method: 'GET', path: '/a/{{domain}}/api/v0.5/form/form-0001/', label: 'Single form submission by id' },
    {
      method: 'POST',
      path: '/a/{{domain}}/receiver/app-001/',
      label: 'OpenRosa submission to a specific app (what submit() sends)',
      contentType: XML,
      body:
        '<?xml version="1.0"?>\n' +
        '<data xmlns="http://openrosa.org/formdesigner/PATIENT-REG-FORM">\n' +
        '  <patient_name>Sandbox Patient</patient_name>\n' +
        '</data>',
    },
    { method: 'GET', path: '/a/{{domain}}/api/v0.5/application/', label: 'Applications and their module/form structure' },
    { method: 'GET', path: '/a/{{domain}}/api/v0.5/group/', label: 'Groups of mobile workers' },
    { method: 'GET', path: '/a/{{domain}}/api/v0.5/lookup_table/', label: 'Lookup table definitions' },
    { method: 'GET', path: '/a/{{domain}}/api/v0.5/lookup_table_item/', label: 'Lookup table rows' },
    { method: 'GET', path: '/a/{{domain}}/api/v0.5/location_type/', label: 'Location types (the hierarchy levels)' },
    { method: 'GET', path: '/a/{{domain}}/api/v0.5/location/', label: 'Locations, Location API v1 (read-only, resource URIs for type and parent)' },
    { method: 'GET', path: '/a/{{domain}}/api/v0.5/location/loc-001/', label: 'One location, Location API v1' },
    {
      id: 'case-v2-list',
      method: 'GET',
      path: '/a/{{domain}}/api/case/v2/?case_type=patient&limit=2',
      label: 'Case API v2: list patients, cursor-paged (follow `next`)',
    },
    { method: 'GET', path: '/a/{{domain}}/api/case/v2/case-0001', label: 'Case API v2: one case by id' },
    { method: 'GET', path: '/a/{{domain}}/api/case/v2/ext/PAT-0003/', label: 'Case API v2: one case by external id' },
    {
      method: 'POST',
      path: '/a/{{domain}}/api/case/v2/bulk-fetch/',
      label: 'Case API v2: fetch several cases by id; missing ones come back as error stubs',
      body: JSON.stringify({ case_ids: ['case-0001', 'case-0002', 'case-9999'] }, null, 2),
    },
    {
      id: 'case-v2-create',
      method: 'POST',
      path: '/a/{{domain}}/api/case/v2/',
      label: 'Case API v2: create a case',
      body: JSON.stringify(
        {
          case_type: 'patient',
          case_name: 'Mariama Bangura',
          owner_id: 'owner-clinic-001',
          external_id: 'PAT-0100',
          properties: { age: '31', village: 'Ngelehun' },
        },
        null,
        2
      ),
    },
    {
      method: 'PUT',
      path: '/a/{{domain}}/api/case/v2/case-0002',
      label: 'Case API v2: update a case (only the properties sent change)',
      body: JSON.stringify({ properties: { village: 'Makeni' } }, null, 2),
    },
    {
      id: 'case-v2-upsert-ext',
      method: 'PUT',
      path: '/a/{{domain}}/api/case/v2/ext/PAT-0200/',
      label: 'Case API v2: upsert by external id (creates it here)',
      body: JSON.stringify(
        { case_type: 'patient', case_name: 'Sorie Koroma', owner_id: 'owner-clinic-002', properties: { age: '40' } },
        null,
        2
      ),
    },
    {
      method: 'PUT',
      path: '/a/{{domain}}/api/case/v2/',
      label: 'Case API v2: bulk upsert by external id (one form for all changes)',
      body: JSON.stringify(
        [
          { external_id: 'PAT-0001', properties: { age: '29' } },
          { external_id: 'PAT-0300', case_type: 'patient', case_name: 'Hawa Jalloh', owner_id: 'owner-clinic-001' },
        ],
        null,
        2
      ),
    },
    {
      id: 'location-v2-list',
      method: 'GET',
      path: '/a/{{domain}}/api/location/v2/?location_type_code=facility',
      label: 'Location API v2: list facilities',
    },
    { method: 'GET', path: '/a/{{domain}}/api/location/v2/loc-002/', label: 'Location API v2: one location' },
    {
      id: 'location-v2-create',
      method: 'POST',
      path: '/a/{{domain}}/api/location/v2/',
      label: 'Location API v2: create a location under a parent',
      body: JSON.stringify(
        { name: 'Tikonko CHC', location_type_code: 'facility', parent_location_id: 'loc-002', location_data: { facility_level: 'CHC' } },
        null,
        2
      ),
    },
    {
      method: 'PUT',
      path: '/a/{{domain}}/api/location/v2/loc-003/',
      label: 'Location API v2: update a location',
      body: JSON.stringify({ latitude: '7.9560', longitude: '-11.7410' }, null, 2),
    },
    {
      method: 'PATCH',
      path: '/a/{{domain}}/api/location/v2/',
      label: 'Location API v2: create and update in bulk (atomic; returns the ids)',
      body: JSON.stringify(
        {
          objects: [
            { name: 'Gerihun CHP', location_type_code: 'facility', parent_location_id: 'loc-002' },
            { location_id: 'loc-001', location_data: { facility_level: 'CHC', beds: '12' } },
          ],
        },
        null,
        2
      ),
    },
    {
      id: 'bulk-form-action',
      method: 'POST',
      path: '/a/{{domain}}/api/form/v1/bulk-action/',
      label: 'Bulk form action: archive forms (returns a job to poll)',
      body: JSON.stringify({ action: 'archive', form_ids: ['form-0003', 'form-9999'] }, null, 2),
    },
    {
      method: 'GET',
      path: '/a/{{domain}}/api/form/v1/bulk-action/5f0c3a9e2b7d4e1fa6c8d9b0e1f2a3b4/',
      label: 'Bulk form action: job status and skipped ids',
    },
    {
      method: 'POST',
      path: '/a/{{domain}}/api/v0.5/user/',
      label: 'Create a mobile worker (any v0.5 resource accepts POST; the password is never echoed)',
      body: JSON.stringify(
        { username: 'fieldworker03', password: 'example-only', first_name: 'Musa', last_name: 'Kargbo', phone_numbers: ['+23276000000'] },
        null,
        2
      ),
    },
    {
      method: 'POST',
      path: '/a/{{domain}}/importer/excel/bulk_upload_api/?case_type=patient&search_field=external_id&create_new_cases=on',
      label: 'Case spreadsheet import (what submitXls() and bulk(\'case-data\') send): queued, poll status_url',
      contentType: 'multipart/form-data; boundary=sandbox',
      body:
        '--sandbox\r\nContent-Disposition: form-data; name="file"; filename="cases.csv"\r\nContent-Type: text/csv\r\n\r\n' +
        'name,external_id\r\nJane Doe,PAT-0001\r\n--sandbox--\r\n',
    },
    {
      method: 'POST',
      path: '/a/{{domain}}/fixtures/fixapi/?replace=false',
      label: 'Lookup table spreadsheet upload (what bulk(\'lookup-table\') sends)',
      contentType: 'multipart/form-data; boundary=sandbox',
      body:
        '--sandbox\r\nContent-Disposition: form-data; name="file-to-upload"; filename="tables.csv"\r\nContent-Type: text/csv\r\n\r\n' +
        'code,name\r\nNGL,Ngelehun CHC\r\n--sandbox--\r\n',
    },
  ],
};
