import type { SystemGuide } from '../types.js';

/**
 * Sandbox guide for the surveycto system. Submissions come from the v1 form
 * exports (a bare wide-JSON array, or CSV); datasets, their records and the
 * form/group/team lists use the /api/v2 endpoints. Auth is HTTP Basic.
 * Referenced by the usage examples' `apiRef` cross-links.
 */
export const guide: SystemGuide = {
  title: 'SurveyCTO',
  docs: 'https://docs.openfn.org/adaptors/packages/surveycto-docs',
  blurb:
    'Offline-first form collection. The adaptor authenticates with HTTP Basic and fetches submissions from the v1 form exports (its default apiVersion): a wide-JSON array from /api/v1/forms/data/wide/json/:formId, or CSV from /api/v1/forms/data/csv/:formId. Server datasets and their records are read and written under /api/v2/datasets, with cursor pagination ({ total, limit, data, nextCursor }) on the lists.',
  auth: 'Basic (username/password)',
  examples: [
    {
      id: 'fetch',
      method: 'GET',
      path: '/api/v1/forms/data/wide/json/my_form',
      label: 'Fetch form submissions (wide JSON)',
    },
    {
      id: 'fetchCsv',
      method: 'GET',
      path: '/api/v1/forms/data/csv/my_form',
      label: 'Fetch form submissions as long-format CSV',
    },
    {
      id: 'fetchWideCsv',
      method: 'GET',
      path: '/api/v1/forms/data/wide/csv/my_form',
      label: 'Fetch form submissions as wide-format CSV',
    },
    { id: 'formIds', method: 'GET', path: '/api/v2/forms/ids', label: 'List the ids of deployed forms' },
    { id: 'listDatasets', method: 'GET', path: '/api/v2/datasets', label: 'List server datasets' },
    { id: 'getDataset', method: 'GET', path: '/api/v2/datasets/demographics', label: 'Get one dataset' },
    {
      id: 'upsertDataset',
      method: 'POST',
      path: '/api/v2/datasets',
      label: 'Create a dataset',
      body: JSON.stringify({ id: 'my_dataset', title: 'My Dataset', discriminator: 'DATA' }, null, 2),
    },
    {
      id: 'updateDataset',
      method: 'PUT',
      path: '/api/v2/datasets/demographics',
      label: 'Update a dataset (what upsertDataset sends when it exists)',
      body: JSON.stringify(
        { id: 'demographics', title: 'Demographics 2025', discriminator: 'DATA', uniqueRecordField: 'id' },
        null,
        2,
      ),
    },
    {
      id: 'listRecords',
      method: 'GET',
      path: '/api/v2/datasets/demographics/records?limit=2',
      label: 'List a dataset\'s records, two per page',
    },
    {
      id: 'getRecord',
      method: 'GET',
      path: '/api/v2/datasets/demographics/record?recordId=P001',
      label: 'Get one dataset record by id',
    },
    {
      id: 'upsertRecord',
      method: 'PATCH',
      path: '/api/v2/datasets/my_dataset/record?recordId=r1',
      label: 'Upsert a dataset row',
      body: JSON.stringify({ id: 'r1', name: 'Ada' }, null, 2),
    },
    {
      id: 'uploadRecords',
      method: 'POST',
      path: '/api/v2/datasets/demographics/records/upload',
      label: 'Upload records from a CSV file, merging on id (what uploadCsvRecords sends)',
      contentType: 'multipart/form-data; boundary=sandbox',
      body:
        '--sandbox\r\nContent-Disposition: form-data; name="file"; filename="data.csv"\r\nContent-Type: text/csv\r\n\r\n' +
        'id,name,age,village\r\nP003,Wanjiru,30,Eldoret\r\nP004,Achieng,52,Kisumu\r\n' +
        '--sandbox\r\nContent-Disposition: form-data; name="metadata"; filename="metadata.json"\r\nContent-Type: application/json\r\n\r\n' +
        '{"uploadMode":"merge","joiningField":"id"}\r\n--sandbox--\r\n',
    },
    { id: 'groups', method: 'GET', path: '/api/v2/groups', label: 'List the groups forms and datasets are filed under' },
    { id: 'teamIds', method: 'GET', path: '/api/v2/teams/ids', label: 'List team ids' },
  ],
};
