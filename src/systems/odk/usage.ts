import type { UsageExample } from '../types.js';

/**
 * Usage examples for the odk sandbox "Usage" tab: the OpenFn job code for each
 * adaptor function, authored next to this system's seed data so a snippet and the
 * records it reads stay together. Rendered by the sandbox and run end to end by
 * `pnpm test:usage`.
 */
export const usage: UsageExample[] = [
  { fn: "getForms", signature: "getForms(projectId)", description: "Fetch all forms for a project.",
    code: "getForms(1);", apiRef: "forms" },
  { fn: "getSubmissions", signature: "getSubmissions(projectId, xmlFormId, query = {})", description: "Fetch submissions to a form, optionally filtered with an OData query.",
    code: "getSubmissions(1, 'household-survey', {\n  $filter: '__system/submissionDate gt 2023-02-01T12:00:00.000Z'\n});", apiRef: "newSubmissions" },
  { fn: "get", signature: "get(path, options = {})", description: "Make a GET request against the ODK Central server: here, the Entities of a dataset changed since a date.",
    code: "get('v1/projects/1/datasets/patients.svc/Entities', {\n  query: { $filter: '__system/updatedAt gt 2023-01-13T00:00:00.000Z' }\n});", apiRef: "entityFeed" },
  { fn: "post", signature: "post(path, body, options = {})", description: "Make a POST request against the ODK Central server — here, commenting on a submission.",
    code: "post('v1/projects/1/forms/household-survey/submissions/uuid:sub-0001/comments', {\n  body: 'Checked against the paper form.'\n});", apiRef: "comment" },
  { fn: "post", signature: "post(path, body, options = {})", description: "Create an Entity, so it appears as a case in follow-up forms.",
    code: "post('v1/projects/1/datasets/patients/entities', {\n  label: 'Hawa Bangura (28)',\n  data: { name: 'Hawa Bangura', age: '28', status: 'enrolled' }\n});", apiRef: "createEntity" },
  { fn: "request", signature: "request(method, path, body, options = {})", description: "Make a general HTTP request against ODK Central with any method: here, approving a submission.",
    code: "request('PATCH', 'v1/projects/1/forms/household-survey/submissions/uuid:sub-0001', {\n  reviewState: 'approved'\n});", apiRef: "approve" },
  { fn: "get", signature: "get(path, options = {})", description: "List a submission's media attachments.",
    code: "get('v1/projects/1/forms/household-survey/submissions/uuid:sub-0001/attachments');", apiRef: "attachmentList" },
  { fn: "get", signature: "get(path, options = {})", description: "Download a submission attachment's bytes as base64.",
    code: "get('v1/projects/1/forms/household-survey/submissions/uuid:sub-0001/attachments/example.png', {\n  parseAs: 'base64'\n});", apiRef: "attachmentDownload" },
];
