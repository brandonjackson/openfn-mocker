import type { SystemGuide } from '../types.js';
import { stableUid, versionId } from './seed.js';

/**
 * Sandbox guide for the kobotoolbox system: its blurb and the runnable example
 * requests shown on the sandbox "API" tab. Co-located with this system's seed
 * data and imported onto the plugin (`MockSystemPlugin.guide`); rendered by the
 * sandbox and referenced by usage examples' `apiRef` cross-links.
 */
export const guide: SystemGuide = {
  title: 'KoboToolbox',
  docs: 'https://docs.openfn.org/adaptors/packages/kobotoolbox-docs',
  blurb:
    'Survey platform. Assets (forms) and their submissions use DRF { count, next, previous, results } envelopes; submission counts are live. getForms, getSubmissions (?query=/?sort=), getDeploymentInfo and generic http.* asset/data operations are all covered. Collected data reaches KoboToolbox through KoboCAT/OpenRosa, so /api/v2 has no JSON submit endpoint: the write paths here are bulk-edit, duplicate and delete. aMarketPrice04 is a draft (never deployed) for the deploy examples. The project around the form is here too: review statuses, REST Services with their delivery logs, exports, sharing, media files, versions and history.',
  auth: 'Token',
  vars: {
    householdVersion: versionId('aHousehold01Q1'),
    supervisorAccess: stableUid('p', 'aHousehold01Q1/supervisor/validate_submissions'),
  },
  examples: [
    { method: 'GET', path: '/api/v2/assets/?asset_type=survey', label: 'Survey assets (getForms)' },
    {
      method: 'GET',
      path: '/api/v2/assets/aHousehold01Q1/',
      label: 'Single asset with live submission count',
    },
    {
      method: 'GET',
      path: '/api/v2/assets/aHousehold01Q1/deployment/',
      label: 'Deployment info (getDeploymentInfo)',
    },
    {
      method: 'GET',
      path: '/api/v2/assets/aHousehold01Q1/data/',
      label: 'Submissions for an asset',
    },
    {
      method: 'GET',
      path: '/api/v2/assets/aHousehold01Q1/data/?query={"water_source":"borehole"}',
      label: 'Filter submissions (getSubmissions ?query=)',
    },
    {
      method: 'POST',
      path: '/api/v2/assets/aHousehold01Q1/data/12001/duplicate/',
      label: 'Duplicate a submission: a copy with a new _id, read-back-able',
    },
    {
      id: 'attachmentDownload',
      method: 'GET',
      path: '/api/v2/assets/aHousehold01Q1/data/12001/attachments/300001/',
      label: 'Download a submission attachment (bytes)',
    },
    {
      method: 'GET',
      path: '/api/v2/assets/aHousehold01Q1/data/12002/',
      label: 'Single submission by _id',
    },
    {
      id: 'bulkUpdate',
      method: 'PATCH',
      path: '/api/v2/assets/aHousehold01Q1/data/bulk/',
      label: 'Bulk-edit submissions: each comes back as a new instance (new _uuid)',
      body: JSON.stringify(
        { payload: { submission_ids: [12002, 12003], data: { water_source: 'piped' } } },
        null,
        2
      ),
    },
    {
      id: 'approvedOnly',
      method: 'GET',
      path: '/api/v2/assets/aHousehold01Q1/data/?query={"_validation_status.uid":"validation_status_approved"}',
      label: "Only the submissions a reviewer approved",
    },
    {
      method: 'GET',
      path: '/api/v2/assets/aHousehold01Q1/data/12001/validation_status/',
      label: "Review status of a submission",
    },
    {
      id: 'approve',
      method: 'PATCH',
      path: '/api/v2/assets/aHousehold01Q1/data/12002/validation_status/',
      label: "Approve a submission",
      body: JSON.stringify(
        {
          'validation_status.uid': 'validation_status_approved'
        },
        null,
        2
      ),
    },
    {
      id: 'approveMany',
      method: 'PATCH',
      path: '/api/v2/assets/aHousehold01Q1/data/validation_statuses/',
      label: "Set the review status of several submissions",
      body: JSON.stringify(
        {
          payload: {
            submission_ids: [
              12003,
              12004
            ],
            'validation_status.uid': 'validation_status_not_approved'
          }
        },
        null,
        2
      ),
    },
    {
      method: 'GET',
      path: '/api/v2/assets/aHousehold01Q1/data/12001/enketo/view/',
      label: "Link that opens a submission in the web form (read-only)",
    },
    {
      id: 'editLink',
      method: 'GET',
      path: '/api/v2/assets/aHousehold01Q1/data/12001/enketo/edit/',
      label: "Link that lets a person correct a submission in the web form",
    },
    {
      method: 'GET',
      path: '/api/v2/assets/aHousehold01Q1/counts/?days=30',
      label: "Submissions per day, and in total",
    },
    {
      id: 'content',
      method: 'GET',
      path: '/api/v2/assets/aHousehold01Q1/content/',
      label: "Form content: questions and choices",
    },
    {
      method: 'GET',
      path: '/api/v2/assets/aHousehold01Q1/versions/',
      label: "Form versions, newest first",
    },
    {
      method: 'GET',
      path: '/api/v2/assets/aHousehold01Q1/versions/{{householdVersion}}/',
      label: "One form version with its content",
    },
    {
      method: 'GET',
      path: '/api/v2/assets/aHousehold01Q1/hooks/',
      label: "REST Services: where KoboToolbox sends each submission",
    },
    {
      id: 'createHook',
      method: 'POST',
      path: '/api/v2/assets/aHousehold01Q1/hooks/',
      label: "Register a REST Service, so new submissions trigger a workflow",
      body: JSON.stringify(
        {
          name: 'Referrals workflow',
          endpoint: 'https://app.openfn.org/i/11111111-1111-4111-8111-111111111111',
          export_type: 'json',
          subset_fields: [
            'household_head_name',
            'district'
          ]
        },
        null,
        2
      ),
    },
    {
      method: 'GET',
      path: '/api/v2/assets/aHousehold01Q1/hooks/hOpenFnIntake/',
      label: "One REST Service with its delivery counts",
    },
    {
      method: 'PATCH',
      path: '/api/v2/assets/aHousehold01Q1/hooks/hOpenFnIntake/',
      label: "Turn on failure emails for a REST Service",
      body: JSON.stringify(
        {
          email_notification: true
        },
        null,
        2
      ),
    },
    {
      id: 'failedLogs',
      method: 'GET',
      path: '/api/v2/assets/aHousehold01Q1/hooks/hOpenFnIntake/logs/?status=0',
      label: "Failed deliveries (status 0)",
    },
    {
      method: 'GET',
      path: '/api/v2/assets/aHousehold01Q1/hooks/hOpenFnIntake/logs/hlDelivered01/',
      label: "One delivery",
    },
    {
      method: 'PATCH',
      path: '/api/v2/assets/aHousehold01Q1/hooks/hOpenFnIntake/logs/hlFailed02/retry/',
      label: 'Resend one failed delivery',
    },
    {
      id: 'retryHook',
      method: 'PATCH',
      path: '/api/v2/assets/aHousehold01Q1/hooks/hOpenFnIntake/retry/',
      label: "Resend every failed delivery",
    },
    {
      method: 'GET',
      path: '/api/v2/assets/aHousehold01Q1/export-settings/',
      label: "Saved export settings",
    },
    {
      method: 'POST',
      path: '/api/v2/assets/aHousehold01Q1/export-settings/',
      label: "Save export settings",
      body: JSON.stringify(
        {
          name: 'Labelled spreadsheet',
          export_settings: {
            type: 'xls',
            lang: '_xml',
            fields: [],
            group_sep: '/',
            multiple_select: 'both',
            hierarchy_in_labels: false,
            fields_from_all_versions: true
          }
        },
        null,
        2
      ),
    },
    {
      method: 'GET',
      path: '/api/v2/assets/aHousehold01Q1/export-settings/esWeeklyCsv/',
      label: "One saved export",
    },
    {
      method: 'PATCH',
      path: '/api/v2/assets/aHousehold01Q1/export-settings/esWeeklyCsv/',
      label: "Limit a saved export to some questions",
      body: JSON.stringify(
        {
          export_settings: {
            type: 'csv',
            lang: '_xml',
            fields: [
              'household_head_name',
              'district',
              '_submission_time'
            ],
            group_sep: '/',
            multiple_select: 'both',
            hierarchy_in_labels: false,
            fields_from_all_versions: true
          }
        },
        null,
        2
      ),
    },
    {
      id: 'csvNow',
      method: 'GET',
      path: '/api/v2/assets/aHousehold01Q1/export-settings/esWeeklyCsv/data/?format=csv',
      label: "Export straight to CSV: redirects (302) to the file",
    },
    {
      id: 'startExport',
      method: 'POST',
      path: '/api/v2/assets/aHousehold01Q1/exports/',
      label: "Start a background export (read it back until status is complete)",
      body: JSON.stringify(
        {
          type: 'csv',
          lang: '_xml',
          fields: [
            'household_head_name',
            'district'
          ],
          group_sep: '/',
          multiple_select: 'both',
          hierarchy_in_labels: false,
          fields_from_all_versions: true
        },
        null,
        2
      ),
    },
    {
      method: 'GET',
      path: '/api/v2/assets/aHousehold01Q1/exports/',
      label: "Exports and their download links",
    },
    {
      method: 'GET',
      path: '/api/v2/assets/aHousehold01Q1/exports/eJanuaryCsv/',
      label: 'One export: status, and the link once complete',
    },
    {
      method: 'GET',
      path: '/api/v2/assets/aHousehold01Q1/files/',
      label: "Media files attached to the form",
    },
    {
      id: 'addMedia',
      method: 'POST',
      path: '/api/v2/assets/aHousehold01Q1/files/',
      label: "Attach a CSV the form looks values up in",
      body: JSON.stringify(
        {
          file_type: 'form_media',
          description: 'default',
          metadata: {
            filename: 'districts.csv'
          },
          base64Encoded: 'data:text/csv;base64,bmFtZSxsYWJlbApibyxCbwprZW5lbWEsS2VuZW1hCg=='
        },
        null,
        2
      ),
    },
    {
      method: 'GET',
      path: '/api/v2/assets/aHousehold01Q1/files/afFacilities/',
      label: "One media file",
    },
    {
      method: 'GET',
      path: '/api/v2/assets/aHousehold01Q1/files/afFacilities/content/',
      label: "Download a media file",
    },
    {
      method: 'GET',
      path: '/api/v2/assets/aHousehold01Q1/permission-assignments/',
      label: "Who has access to a project",
    },
    {
      method: 'GET',
      path: '/api/v2/assets/aHousehold01Q1/permission-assignments/{{supervisorAccess}}/',
      label: 'One permission of one user',
    },
    {
      id: 'share',
      method: 'POST',
      path: '/api/v2/assets/aHousehold01Q1/permission-assignments/',
      label: "Give someone access: implied permissions come along",
      body: JSON.stringify(
        {
          user: '/api/v2/users/clinicteam/',
          permission: '/api/v2/permissions/view_submissions/'
        },
        null,
        2
      ),
    },
    {
      method: 'GET',
      path: '/api/v2/assets/aHousehold01Q1/history/',
      label: "Project history: who did what",
    },
    {
      method: 'GET',
      path: '/api/v2/assets/aHousehold01Q1/history/?q=action:register-service',
      label: "Project history for one action",
    },
    {
      method: 'GET',
      path: '/api/v2/assets/aHousehold01Q1/history/actions/',
      label: "The kinds of action in a project history",
    },
    {
      method: 'GET',
      path: '/api/v2/permissions/',
      label: "Permissions, and what each implies",
    },
    {
      method: 'GET',
      path: '/api/v2/permissions/validate_submissions/',
      label: "One permission",
    },
    {
      method: 'GET',
      path: '/api/v2/users/supervisor/',
      label: "Check that a user exists",
    },
    {
      method: 'GET',
      path: '/api/v2/tags/',
      label: "Tags used on your projects",
    },
    {
      method: 'GET',
      path: '/api/v2/assets/?q=tags__name:health',
      label: "Projects with a tag",
    },
    {
      method: 'GET',
      path: '/api/v2/assets/hash/',
      label: "A hash that changes when any form does",
    },
    {
      method: 'GET',
      path: '/api/v2/assets/metadata/',
      label: "Languages, countries and sectors across your projects",
    },
    {
      id: 'usage',
      method: 'GET',
      path: '/api/v2/asset_usage/',
      label: "Submissions and storage used by each project",
    },
    {
      method: 'POST',
      path: '/api/v2/assets/',
      label: 'Create a draft survey asset (201)',
      body: JSON.stringify(
        {
          name: 'Nutrition Screening',
          asset_type: 'survey',
          settings: { description: 'MUAC screening' },
        },
        null,
        2
      ),
    },
    {
      method: 'PATCH',
      path: '/api/v2/assets/aMarketPrice04/',
      label: 'Rename a draft and replace its form content',
      body: JSON.stringify(
        {
          name: 'Market Price Survey',
          content: JSON.stringify({
            survey: [{ type: 'text', name: 'commodity', label: ['Commodity'] }],
          }),
        },
        null,
        2
      ),
    },
    {
      id: 'putAsset',
      method: 'PUT',
      path: '/api/v2/assets/aMarketPrice04/',
      label: 'Full update of an asset (PUT needs asset_type)',
      body: JSON.stringify({ name: 'Market Price Survey 2024', asset_type: 'survey' }, null, 2),
    },
    {
      method: 'POST',
      path: '/api/v2/assets/aMarketPrice04/deployment/',
      label: 'Deploy the draft (a second POST is 405: use PATCH)',
      body: JSON.stringify({ active: true }, null, 2),
    },
    {
      method: 'PATCH',
      path: '/api/v2/assets/aWaterPoint03/deployment/',
      label: 'Archive a deployment (active: false)',
      body: JSON.stringify({ active: false }, null, 2),
    },
    {
      method: 'PATCH',
      path: '/api/v2/assets/aWaterPoint03/permission-assignments/clone/',
      label: "Copy the sharing of another project",
      body: JSON.stringify(
        {
          clone_from: 'aHousehold01Q1'
        },
        null,
        2
      ),
    },
    {
      method: 'POST',
      path: '/api/v2/assets/aWaterPoint03/permission-assignments/bulk/',
      label: "Set the whole access list (anyone left out loses access)",
      body: JSON.stringify(
        [
          {
            user: '/api/v2/users/supervisor/',
            permission: '/api/v2/permissions/view_asset/'
          }
        ],
        null,
        2
      ),
    },
    {
      method: 'DELETE',
      path: '/api/v2/assets/aWaterPoint03/permission-assignments/bulk/',
      label: "Remove all of one person’s access",
      body: JSON.stringify(
        {
          username: 'supervisor'
        },
        null,
        2
      ),
    },
    {
      method: 'POST',
      path: '/api/v2/assets/bulk/',
      label: "Archive several projects",
      body: JSON.stringify(
        {
          payload: {
            asset_uids: [
              'aWaterPoint03',
              'aClinicVisit02'
            ],
            action: 'archive'
          }
        },
        null,
        2
      ),
    },
    {
      method: 'DELETE',
      path: '/api/v2/assets/aHousehold01Q1/permission-assignments/{{supervisorAccess}}/',
      label: 'Take one permission away (204)',
    },
    {
      method: 'DELETE',
      path: '/api/v2/assets/aHousehold01Q1/exports/eJanuaryCsv/',
      label: 'Delete an export (204)',
    },
    {
      method: 'DELETE',
      path: '/api/v2/assets/aHousehold01Q1/data/12003/validation_status/',
      label: "Clear a review status (204)",
    },
    {
      method: 'DELETE',
      path: '/api/v2/assets/aHousehold01Q1/data/validation_statuses/',
      label: "Clear several review statuses (204)",
      body: JSON.stringify(
        {
          payload: {
            submission_ids: [
              12002,
              12004
            ]
          }
        },
        null,
        2
      ),
    },
    {
      method: 'DELETE',
      path: '/api/v2/assets/aHousehold01Q1/files/afFacilities/',
      label: "Remove a media file (204)",
    },
    {
      method: 'DELETE',
      path: '/api/v2/assets/aHousehold01Q1/export-settings/esWeeklyCsv/',
      label: "Delete saved export settings (204)",
    },
    {
      method: 'DELETE',
      path: '/api/v2/assets/aHousehold01Q1/hooks/hOpenFnIntake/',
      label: "Remove a REST Service (204)",
    },
    {
      method: 'DELETE',
      path: '/api/v2/assets/aHousehold01Q1/data/bulk/',
      label: "Delete several submissions",
      body: JSON.stringify(
        {
          payload: {
            submission_ids: [
              12003,
              12004
            ]
          }
        },
        null,
        2
      ),
    },
    {
      method: 'DELETE',
      path: '/api/v2/assets/aHousehold01Q1/data/12005/',
      label: 'Delete a submission (204)',
    },
    {
      method: 'DELETE',
      path: '/api/v2/assets/aMarketPrice04/',
      label: 'Delete an asset (204)',
    },
  ],
};
