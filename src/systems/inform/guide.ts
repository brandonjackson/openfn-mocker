import type { SystemGuide } from '../types.js';

/**
 * Sandbox guide for the inform system. InForm runs Ona's onadata: forms and
 * submissions come back as plain JSON arrays, and the adaptor calls bare
 * resource paths under Token auth. Referenced by the usage examples' `apiRef`
 * cross-links.
 */
export const guide: SystemGuide = {
  title: 'UNICEF InForm',
  docs: 'https://docs.openfn.org/adaptors/packages/inform-docs',
  blurb:
    'An Ona (onadata) form deployment. The adaptor authenticates with a Token header and reads forms and submissions from bare resource paths (forms, data/:id), which return plain JSON arrays. Its generic http.get / http.request reach the rest of the API: attachment lists, submission labels, a form\'s bounding box and submission counts are served here.',
  auth: 'Token',
  examples: [
    { id: 'getForms', method: 'GET', path: '/api/v1/forms', label: 'List deployed forms' },
    { id: 'getForm', method: 'GET', path: '/api/v1/forms/6225', label: 'Fetch a form by id' },
    { id: 'getFormStructure', method: 'GET', path: '/api/v1/forms/6225/form.json', label: 'Fetch a form\'s field structure' },
    { id: 'getSubs', method: 'GET', path: '/api/v1/data/6225', label: 'List submissions for a form' },
    { id: 'getSub', method: 'GET', path: '/api/v1/data/6225/7783155', label: 'Fetch a submission by id' },
    { id: 'media', method: 'GET', path: '/api/v1/media/621985', label: 'Fetch attachment metadata' },
    {
      id: 'files',
      method: 'GET',
      path: '/api/v1/files/621985',
      label: 'Download an attachment (redirects to its storage URL)',
    },
    {
      id: 'storage',
      method: 'GET',
      path: '/storage/621985',
      label: 'The attachment bytes at the storage URL (no token needed)',
    },
    { id: 'mediaList', method: 'GET', path: '/api/v1/media?instance=7783155', label: 'List the attachments of a submission' },
    { id: 'labels', method: 'GET', path: '/api/v1/data/6225/7783155/labels', label: 'List the labels (tags) of a submission' },
    {
      id: 'addLabels',
      method: 'POST',
      path: '/api/v1/data/6225/7783155/labels',
      label: 'Label a submission (comma-separated tags)',
      body: JSON.stringify({ tags: 'follow-up, synced' }, null, 2),
    },
    {
      id: 'removeLabel',
      method: 'DELETE',
      path: '/api/v1/data/6225/7783155/labels/follow-up',
      label: 'Remove a label from a submission',
    },
    { id: 'bbox', method: 'GET', path: '/api/v1/forms/6225/bbox', label: 'Bounding box of a form\'s geolocated submissions' },
    {
      id: 'submissionStats',
      method: 'GET',
      path: '/api/v1/stats/submissions/6225?group=district',
      label: 'Submission counts grouped by a field',
    },
  ],
};
