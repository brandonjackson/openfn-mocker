import type { SystemGuide } from '../types.js';

/**
 * Sandbox guide for the primero system: its blurb and the runnable example
 * requests shown on the sandbox "API" tab. Co-located with this system's seed
 * data and imported onto the plugin (`MockSystemPlugin.guide`); rendered by the
 * sandbox and referenced by usage examples' `apiRef` cross-links.
 */
export const guide: SystemGuide = {
  title: 'Primero',
  docs: 'https://docs.openfn.org/adaptors/packages/primero-docs',
  blurb:
    'Child-protection case management. Business fields nest under `data`; lists use { data, metadata }; errors use { errors: [{ status, resource, message }] }. POST /api/v2/tokens exchanges a bearer token. Served: cases and incidents, a case\'s incidents (list, link, pre-fill), referrals and transitions, flags, attachments (upload, file download, PDF preview, metadata update, delete), forms/lookups/locations, agencies, users, and the unauthenticated /health probes.',
  auth: 'Token via POST /api/v2/tokens',
  examples: [
    {
      method: 'POST',
      path: '/api/v2/tokens',
      label: 'Token exchange: returns a bearer token',
      body: JSON.stringify({ user: { user_name: 'primero', password: 'mock' } }, null, 2),
    },
    { method: 'GET', path: '/api/v2/cases', label: 'Case list ({ data, metadata })' },
    { method: 'GET', path: '/api/v2/cases?query=Jane', label: 'Free-text search over case data' },
    { method: 'GET', path: '/api/v2/forms', label: 'Form definitions (getForms)' },
    { method: 'GET', path: '/api/v2/lookups', label: 'Lookup values (getLookups)' },
    { method: 'GET', path: '/api/v2/locations', label: 'Location hierarchy (getLocations)' },
    {
      method: 'POST',
      path: '/api/v2/cases',
      label: 'Create a case: server assigns a CP-YYYY-NNN display id',
      body: JSON.stringify(
        {
          data: {
            name_first: 'Sandbox',
            name_last: 'Child',
            age: 10,
            sex: 'female',
            protection_concerns: ['neglect'],
            risk_level: 'medium',
          },
        },
        null,
        2
      ),
    },
    { id: 'case-get', method: 'GET', path: '/api/v2/cases/a4d1f9c2-3b7e-4e18-9c2a-8f6b1d0e5a73', label: 'Fetch one case by record id' },
    {
      id: 'case-patch',
      method: 'PATCH',
      path: '/api/v2/cases/a4d1f9c2-3b7e-4e18-9c2a-8f6b1d0e5a73',
      label: 'Update a case: nested data merges',
      body: JSON.stringify({ data: { age: 13, risk_level: 'medium' } }, null, 2),
    },
    { id: 'incident-list', method: 'GET', path: '/api/v2/incidents', label: 'Incident list ({ data, metadata })' },
    { id: 'incident-get', method: 'GET', path: '/api/v2/incidents/b7e2c4a1-5d3f-4a8e-9b1c-2e6f8a0d4c11', label: 'Fetch one incident' },
    {
      id: 'incident-create',
      method: 'POST',
      path: '/api/v2/incidents',
      label: 'Create an incident: server assigns an IN-YYYY-NNN display id',
      body: JSON.stringify(
        { data: { incident_date: '2024-05-02', description: 'Reported at the community centre.', cp_incident_violence_type: 'neglect' } },
        null,
        2
      ),
    },
    { id: 'case-incidents', method: 'GET', path: '/api/v2/cases/a4d1f9c2-3b7e-4e18-9c2a-8f6b1d0e5a73/incidents', label: 'Incidents linked to a case' },
    {
      id: 'case-incident-new',
      method: 'GET',
      path: '/api/v2/cases/a4d1f9c2-3b7e-4e18-9c2a-8f6b1d0e5a73/incidents/new',
      label: 'Pre-fill a new incident from a case (nothing is saved)',
    },
    {
      id: 'case-incidents-link',
      method: 'POST',
      path: '/api/v2/cases/a4d1f9c2-3b7e-4e18-9c2a-8f6b1d0e5a73/incidents',
      label: 'Link existing incidents to a case: 204, no body',
      body: JSON.stringify({ data: { incident_ids: ['c3f9a2d8-7e41-4b6c-a05d-91e8b2c7f6a4'] } }, null, 2),
    },
    { id: 'case-referrals', method: 'GET', path: '/api/v2/cases/a4d1f9c2-3b7e-4e18-9c2a-8f6b1d0e5a73/referrals', label: 'Referrals on a case (getReferrals)' },
    {
      id: 'case-referral-patch',
      method: 'PATCH',
      path: '/api/v2/cases/a4d1f9c2-3b7e-4e18-9c2a-8f6b1d0e5a73/referrals/d5a8e1f0-2b6c-4f3d-8e7a-1c9b0f4e2d65',
      label: 'Update one referral on a case (updateReferral)',
      body: JSON.stringify({ data: { notes: 'Home visit booked for Friday.' } }, null, 2),
    },
    { id: 'case-transitions', method: 'GET', path: '/api/v2/cases/a4d1f9c2-3b7e-4e18-9c2a-8f6b1d0e5a73/transitions', label: 'Every referral, transfer and assignment on a case' },
    { id: 'case-flags', method: 'GET', path: '/api/v2/cases/a4d1f9c2-3b7e-4e18-9c2a-8f6b1d0e5a73/flags', label: 'Flags raised on a case' },
    {
      id: 'case-flag-create',
      method: 'POST',
      path: '/api/v2/cases/a4d1f9c2-3b7e-4e18-9c2a-8f6b1d0e5a73/flags',
      label: 'Flag a case for follow-up',
      body: JSON.stringify({ data: { date: '2024-06-01', message: 'Check school attendance' } }, null, 2),
    },
    {
      id: 'attachment-create',
      method: 'POST',
      path: '/api/v2/cases/a4d1f9c2-3b7e-4e18-9c2a-8f6b1d0e5a73/attachments',
      label: 'Attach a base64-encoded file to a case',
      body: JSON.stringify(
        { data: { field_name: 'other_documents', attachment_type: 'document', file_name: 'consent.txt', description: 'Signed consent', attachment: 'Q29uc2VudCBnaXZlbi4=' } },
        null,
        2
      ),
    },
    { id: 'attachment-get', method: 'GET', path: '/api/v2/cases/a4d1f9c2-3b7e-4e18-9c2a-8f6b1d0e5a73/attachments/1', label: 'Download an attachment: the file itself, sent inline' },
    {
      id: 'attachment-preview',
      method: 'GET',
      path: '/api/v2/cases/a4d1f9c2-3b7e-4e18-9c2a-8f6b1d0e5a73/attachments/2/pdf',
      label: 'Download the PDF preview of a Word attachment',
    },
    {
      id: 'attachment-patch',
      method: 'PATCH',
      path: '/api/v2/cases/a4d1f9c2-3b7e-4e18-9c2a-8f6b1d0e5a73/attachments/1',
      label: 'Update attachment metadata (file fields are refused with 422)',
      body: JSON.stringify({ data: { description: 'Registration photo (2024)', is_current: false } }, null, 2),
    },
    { id: 'attachment-delete', method: 'DELETE', path: '/api/v2/cases/a4d1f9c2-3b7e-4e18-9c2a-8f6b1d0e5a73/attachments/1', label: 'Detach a file from a case: 204' },
    { id: 'primero', method: 'GET', path: '/api/v2/primero', label: 'Instance bootstrap: UI flags and agencies' },
    { id: 'agencies', method: 'GET', path: '/api/v2/agencies', label: 'Agencies' },
    { id: 'users', method: 'GET', path: '/api/v2/users?per=2', label: 'Users, paged' },
    { id: 'health', method: 'GET', path: '/health', label: 'Health probe (no auth): 204 when the database and Solr answer' },
    { id: 'health-solr', method: 'GET', path: '/health/solr', label: 'Probe one backend: 204, or 503 with Retry-After' },
  ],
};
