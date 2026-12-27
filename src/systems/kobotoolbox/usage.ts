import type { UsageExample } from '../types.js';

/**
 * Usage examples for the kobotoolbox sandbox "Usage" tab: the OpenFn job code for each
 * adaptor function, authored next to this system's seed data so a snippet and the
 * records it reads stay together. Rendered by the sandbox and run end to end by
 * `pnpm test:usage`.
 */
export const usage: UsageExample[] = [
  { fn: "getForms", signature: "getForms()", description: "Fetch all survey forms (assets) accessible to the authorized user.",
    code: "getForms();", apiRef: "ex0" },
  { fn: "getSubmissions", signature: "getSubmissions(formId, options = {})", description: "Fetch submissions for a form, auto-paginated up to a limit.",
    code: "getSubmissions('aHousehold01Q1');", apiRef: "ex3" },
  { fn: "getSubmissions (filtered)", signature: "getSubmissions(formId, options = {})", description: "Fetch submissions for a form, filtered with a MongoDB-style query.",
    code: "getSubmissions('aHousehold01Q1', {\n  query: { water_source: 'borehole' }\n});", apiRef: "ex4" },
  { fn: "getDeploymentInfo", signature: "getDeploymentInfo(formId)", description: "Fetch deployment status and submission count for a form.",
    code: "getDeploymentInfo('aHousehold01Q1');", apiRef: "ex2" },
  { fn: "http.get", signature: "http.get(path, options = {})", description: "Make a GET request to any KoboToolbox endpoint, e.g. a single asset.",
    code: "http.get('assets/aHousehold01Q1');", apiRef: "ex1" },
  { fn: "http.get (attachment)", signature: "http.get(path, options = {})", description: "Download a submission's media attachment as base64.",
    code: "http.get('assets/aHousehold01Q1/data/12001/attachments/300001', {\n  parseAs: 'base64'\n});", apiRef: "attachmentDownload" },
  { fn: "http.post", signature: "http.post(path, data, options = {})", description: "Make a POST request to a KoboToolbox endpoint, e.g. duplicating a submission.",
    code: "http.post('assets/aHousehold01Q1/data/12001/duplicate/', {});", apiRef: "ex5" },
  { fn: "http.put", signature: "http.put(path, data, options = {})", description: "Make a PUT request to a KoboToolbox endpoint, e.g. a full update of an asset (asset_type is required).",
    code: "http.put('assets/aMarketPrice04', {\n  name: 'Market Price Survey 2024',\n  asset_type: 'survey'\n});", apiRef: "putAsset" },
  { fn: "http.request", signature: "http.request(method, path, options = {})", description: "Make an HTTP request with any method to a KoboToolbox endpoint, e.g. bulk-editing submissions.",
    code: "http.request('PATCH', 'assets/aHousehold01Q1/data/bulk/', {\n  data: {\n    payload: { submission_ids: [12001], data: { water_source: 'piped' } }\n  }\n});", apiRef: "bulkUpdate" },
  { fn: "getSubmissions (approved)", signature: "getSubmissions(formId, options = {})", description: "Fetch only the submissions a reviewer has approved.",
    code: "getSubmissions('aHousehold01Q1', {\n  query: { '_validation_status.uid': 'validation_status_approved' }\n});", apiRef: "approvedOnly" },
  { fn: "http.request (approve)", signature: "http.request(method, path, options = {})", description: "Set the review status of several submissions at once.",
    code: "http.request('PATCH', 'assets/aHousehold01Q1/data/validation_statuses', {\n  data: {\n    payload: {\n      submission_ids: [12003, 12004],\n      'validation_status.uid': 'validation_status_approved'\n    }\n  }\n});", apiRef: "approveMany" },
  { fn: "http.request (REST Service)", signature: "http.request(method, path, options = {})", description: "Resend every submission a REST Service failed to deliver to a workflow's webhook.",
    code: "http.request('PATCH', 'assets/aHousehold01Q1/hooks/hOpenFnIntake/retry');", apiRef: "retryHook" },
  { fn: "http.post (media)", signature: "http.post(path, data, options = {})", description: "Attach a CSV that the form looks values up in.",
    code: "http.post('assets/aHousehold01Q1/files', {\n  file_type: 'form_media',\n  description: 'default',\n  metadata: { filename: 'districts.csv' },\n  base64Encoded: 'data:text/csv;base64,bmFtZSxsYWJlbApibyxCbwo='\n});", apiRef: "addMedia" },
];
