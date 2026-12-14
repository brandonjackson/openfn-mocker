import type { UsageExample } from '../types.js';

/**
 * Usage examples for the inform sandbox "Usage" tab: listing/reading forms and
 * submissions, plus attachment metadata and download, and the generic
 * http.get / http.request for the rest of the API (paths are relative to
 * <baseUrl>/api/<apiVersion>/, like the named functions').
 */
export const usage: UsageExample[] = [
  {
    fn: 'getForms',
    signature: 'getForms(options?, callback?)',
    description: 'List deployed forms.',
    code: 'getForms();',
    apiRef: 'getForms',
  },
  {
    fn: 'getForm',
    signature: 'getForm(formId, callback?)',
    description: 'Fetch a single form by id.',
    code: "getForm('6225');",
    apiRef: 'getForm',
  },
  {
    fn: 'getSubmissions',
    signature: 'getSubmissions(formId, options?, callback?)',
    description: 'List submissions for a form.',
    code: "getSubmissions('6225', { limit: 10 });",
    apiRef: 'getSubs',
  },
  {
    fn: 'getSubmission',
    signature: 'getSubmission(formId, submissionId, callback?)',
    description: 'Fetch a single submission by id.',
    code: "getSubmission('6225', '7783155');",
    apiRef: 'getSub',
  },
  {
    fn: 'getAttachmentMetadata',
    signature: 'getAttachmentMetadata(attachmentId, callback?)',
    description: 'Fetch metadata for a submission attachment.',
    code: "getAttachmentMetadata('621985');",
    apiRef: 'media',
  },
  {
    fn: 'downloadAttachment',
    signature: 'downloadAttachment(attachmentId, options?, callback?)',
    description: 'Download a submission attachment’s bytes (as base64).',
    code: "downloadAttachment('621985', { parseAs: 'base64' });",
    apiRef: 'files',
  },
  {
    fn: 'http.get',
    signature: 'http.get(path, options?)',
    description: 'GET any other InForm endpoint, here the attachments of one submission.',
    code: "http.get('media', { query: { instance: 7783155 } });",
    apiRef: 'mediaList',
  },
  {
    fn: 'http.get (submission stats)',
    signature: 'http.get(path, options?)',
    description: 'Count a form’s submissions grouped by a field.',
    code: "http.get('stats/submissions/6225', { query: { group: 'district' } });",
    apiRef: 'submissionStats',
  },
  {
    fn: 'http.request',
    signature: 'http.request(method, path, options?)',
    description: 'Any method against any InForm endpoint, here labelling a submission once it has been synced.',
    code: "http.request('POST', 'data/6225/7783155/labels', { body: { tags: 'synced' } });",
    apiRef: 'addLabels',
  },
];
