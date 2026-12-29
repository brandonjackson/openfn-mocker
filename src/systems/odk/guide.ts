import type { SandboxExample, SystemGuide } from '../types.js';

/**
 * Sandbox guide for the odk system: its blurb and the runnable example
 * requests shown on the sandbox "API" tab. Co-located with this system's seed
 * data and imported onto the plugin (`MockSystemPlugin.guide`); rendered by the
 * sandbox and referenced by usage examples' `apiRef` cross-links.
 */
const get = (path: string, label: string, id?: string): SandboxExample => ({ method: 'GET', path, label, ...(id ? { id } : {}) });
const send = (method: 'POST' | 'PATCH', path: string, label: string, body?: unknown, id?: string): SandboxExample => ({
  method, path, label, ...(body === undefined ? {} : { body: JSON.stringify(body, null, 2) }), ...(id ? { id } : {}),
});
const remove = (path: string, label: string): SandboxExample => ({ method: 'DELETE', path, label });

const SURVEY = '/v1/projects/1/forms/household-survey';
const SUB = `${SURVEY}/submissions/uuid:sub-0001`;
const PATIENTS = '/v1/projects/1/datasets/patients';
const MUSU = `${PATIENTS}/entities/a1f3c1de-0b52-4c7e-9d3a-5f0e6b7c8d01`;
const ABU = `${PATIENTS}/entities/a1f3c1de-0b52-4c7e-9d3a-5f0e6b7c8d02`;

export const guide: SystemGuide = {
  title: 'ODK Central',
  docs: 'https://docs.openfn.org/adaptors/packages/odk-docs',
  blurb:
    'Open Data Kit data collection. Session-token auth; projects and forms are REST arrays and submissions come through the OData endpoint (…/forms/{id}.svc/Submissions) as { value: [...] } with ODK __id / __system metadata, filtered with $filter on __system fields. Write back a review state, a comment, or an Entity: the case list that follow-up forms read.',
  auth: 'Session token (POST /v1/sessions)',
  examples: [
    send('POST', '/v1/sessions', 'Create a session token', { email: 'fieldworker@example.org', password: 'mock' }),
    get('/v1/users/current', 'Who am I?'),

    // Projects and forms
    get('/v1/projects', 'List projects', 'projects'),
    get('/v1/projects/1', 'Get one project', 'project'),
    send('POST', '/v1/projects', 'Create a project', { name: 'Vaccination Campaign 2025', description: 'House-to-house vaccination in Bo.' }),
    send('PATCH', '/v1/projects/1', 'Update a project’s description', { description: 'Household and clinic data collection, 2025 round.' }),
    get('/v1/projects/1/forms', 'Forms for a project (getForms)', 'forms'),
    get(SURVEY, 'Get one form’s metadata', 'form'),
    get(`${SURVEY}/fields`, 'The fields of a form, with their types', 'fields'),
    get(`${SURVEY}/versions`, 'Published versions of a form'),
    get(`${SURVEY}.xml`, 'Download a form’s XML'),
    send('PATCH', '/v1/projects/1/forms/clinic-visit', 'Stop handing a form out to new collectors', { state: 'closing' }),

    // Submissions
    get(`${SURVEY}.svc/Submissions`, 'Submissions (OData, getSubmissions)', 'submissions'),
    get(
      `${SURVEY}.svc/Submissions?$filter=${encodeURIComponent('__system/submissionDate gt 2023-02-01T12:00:00.000Z and __system/reviewState eq null')}&$top=100&$count=true`,
      'New, unreviewed submissions since a date', 'newSubmissions'
    ),
    get(`${SURVEY}.svc`, 'The tables of a form’s OData feed'),
    get(`${SURVEY}/submissions`, 'List submissions, as metadata only'),
    get(SUB, 'Get one submission’s metadata'),
    get(`${SUB}.xml`, 'Download a submission as the XML the phone sent'),
    get(`${SURVEY}/submissions.csv`, 'Export submissions (CSV)'),
    get(`${SURVEY}/submissions/submitters`, 'Who has submitted to a form'),
    {
      id: 'submitXml', method: 'POST', path: `${SURVEY}/submissions`, label: 'Create a submission (XML)', contentType: 'text/xml',
      body: `<data id="household-survey" version="1">
  <meta><instanceID>uuid:85cb9aff-005e-4edd-9739-dc9c1a829c44</instanceID></meta>
  <head_name>Fatu Conteh</head_name>
  <household_size>5</household_size>
  <district>Bo</district>
  <water_source>well</water_source>
</data>`,
    },
    send('PATCH', SUB, 'Approve a submission', { reviewState: 'approved' }, 'approve'),
    send('POST', `${SUB}/comments`, 'Comment on a submission', { body: 'Checked against the paper form.' }, 'comment'),
    get(`${SUB}/comments`, 'Comments on a submission', 'commentList'),
    get(`${SUB}/versions`, 'Edits of a submission'),
    get(`${SUB}/audits`, 'What was done to a submission'),
    get(`${SUB}/attachments`, 'List a submission’s attachments', 'attachmentList'),
    get(`${SUB}/attachments/example.png`, 'Download a submission attachment (bytes)', 'attachmentDownload'),
    remove(`${SUB}/attachments/example.png`, 'Remove an attachment’s file'),
    remove(`${SURVEY}/submissions/uuid:sub-0002`, 'Delete a submission'),
    send('POST', `${SURVEY}/submissions/uuid:sub-0002/restore`, 'Restore a deleted submission'),

    // Entities
    get('/v1/projects/1/datasets', 'List the Entity lists (datasets) of a project', 'datasets'),
    send('POST', '/v1/projects/1/datasets', 'Create an Entity list', { name: 'clinics' }),
    send('POST', '/v1/projects/1/datasets/clinics/properties', 'Add a property to an Entity list', { name: 'district' }),
    get(PATIENTS, 'An Entity list’s properties, and the forms that use it'),
    get(`${PATIENTS}.svc/Entities?$filter=${encodeURIComponent('__system/updatedAt gt 2023-01-13T00:00:00.000Z')}`, 'Entities updated since a date, with their data (OData)', 'entityFeed'),
    get(`${PATIENTS}.svc`, 'The tables of an Entity list’s OData feed'),
    get(`${PATIENTS}/entities.csv`, 'Export Entities (CSV)'),
    get(`${PATIENTS}/entities`, 'List Entities, without their data'),
    get(`${PATIENTS}/entities/creators`, 'Who has created Entities'),
    get(MUSU, 'Get one Entity with its data', 'getEntity'),
    send('POST', `${PATIENTS}/entities`, 'Create an Entity', {
      uuid: '10a5a3d8-5e0f-4a34-9c55-8f3c9c1f2b11', label: 'Hawa Bangura (28)', data: { name: 'Hawa Bangura', age: '28', facility: 'Ngelehun CHC', status: 'enrolled' },
    }, 'createEntity'),
    send('POST', `${PATIENTS}/entities`, 'Create and update many Entities at once', {
      entities: [{ label: 'Ibrahim Turay (51)', data: { name: 'Ibrahim Turay', age: '51', status: 'enrolled' } }],
      updates: [{ uuid: 'a1f3c1de-0b52-4c7e-9d3a-5f0e6b7c8d02', data: { status: 'referred' } }],
      source: { name: 'emr-export.json', size: 2 },
    }, 'bulkEntities'),
    send('PATCH', `${MUSU}?force=true`, 'Update an Entity, whatever its current version', { data: { status: 'referred', referral_facility: 'Bo Government Hospital' } }, 'updateEntity'),
    get(`${MUSU}/versions`, 'Every version of an Entity'),
    get(`${MUSU}/diffs`, 'What changed between versions'),
    remove(ABU, 'Delete an Entity'),
    send('POST', `${ABU}/restore`, 'Restore a deleted Entity'),
    send('POST', `${PATIENTS}/entities/bulk-delete`, 'Delete many Entities', { ids: ['10a5a3d8-5e0f-4a34-9c55-8f3c9c1f2b11'] }),
    send('POST', `${PATIENTS}/entities/bulk-restore`, 'Restore many Entities', { ids: ['10a5a3d8-5e0f-4a34-9c55-8f3c9c1f2b11'] }),

    // People
    get('/v1/projects/1/app-users', 'List App Users (data collectors)', 'appUsers'),
    send('POST', '/v1/projects/1/app-users', 'Create an App User', { displayName: 'CHW - Kailahun 04' }, 'createAppUser'),
    get('/v1/projects/1/app-users/11', 'Get one App User'),
    remove('/v1/projects/1/app-users/12', 'Delete an App User'),
    get('/v1/users', 'List web users'),
    send('POST', '/v1/users', 'Create a web user', { email: 'data.manager@example.org', displayName: 'Data Manager' }),
    get('/v1/roles', 'List roles'),
    get('/v1/projects/1/assignments', 'Who has a role on a project'),
    send('POST', '/v1/projects/1/assignments/viewer/1', 'Give someone a role on a project'),
    remove('/v1/projects/1/assignments/viewer/1', 'Take a role away'),
    get('/v1/audits?action=submission.update', 'Server audit log, for one kind of action'),
    remove('/v1/sessions/current', 'Log out'),
  ],
};
