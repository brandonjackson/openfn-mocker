import type { UsageExample } from '../types.js';

/**
 * Usage examples for the mailchimp sandbox "Usage" tab: one entry per adaptor
 * function. Every function (except `listAudiences`) takes a single options
 * object — `listId` and the rest of the arguments are properties on it, not
 * positional — so the snippets pass one object. Each `apiRef` links to a
 * matching example id on the guide.
 */
export const usage: UsageExample[] = [
  {
    fn: 'listAudiences',
    signature: 'listAudiences(query?, callback?)',
    description: 'List all audiences (lists) in the account.',
    code: 'listAudiences();',
    apiRef: 'listLists',
  },
  {
    fn: 'listAudienceInfo',
    signature: 'listAudienceInfo({ listId }, callback?)',
    description: 'Get information about a single audience.',
    code: "listAudienceInfo({ listId: 'list_seed01' });",
    apiRef: 'getList',
  },
  {
    fn: 'listMembers',
    signature: 'listMembers({ listId, ...query }, callback?)',
    description: 'List the members of an audience.',
    code: "listMembers({ listId: 'list_seed01' });",
    apiRef: 'listMembers',
  },
  {
    fn: 'addMember',
    signature: 'addMember({ listId, member }, callback?)',
    description: 'Add a new member to an audience.',
    code: "addMember({\n  listId: 'list_seed01',\n  member: [{ email_address: 'grace@example.com', status: 'subscribed' }]\n});",
    apiRef: 'addMember',
  },
  {
    fn: 'updateMember',
    signature: 'updateMember({ listId, subscriberHash, member }, callback?)',
    description: 'Update an existing audience member.',
    code: "updateMember({\n  listId: 'list_seed01',\n  subscriberHash: md5('ada@example.com'),\n  member: { status: 'unsubscribed' }\n});",
    apiRef: 'updateMember',
  },
  {
    fn: 'upsertMembers',
    signature: 'upsertMembers({ listId, users }, callback?)',
    description: 'Add or update audience members in bulk.',
    code: "upsertMembers({\n  listId: 'list_seed01',\n  users: [{ email: 'ada@example.com', status: 'subscribed' }]\n});",
    apiRef: 'batchMembers',
  },
  {
    fn: 'tagMembers',
    signature: 'tagMembers({ listId, tagId, members }, callback?)',
    description: 'Add members to a segment (tag) in bulk.',
    code: "tagMembers({\n  listId: 'list_seed01',\n  tagId: 49382,\n  members: ['ada@example.com']\n});",
    apiRef: 'segmentMembers',
  },
  {
    fn: 'startBatch',
    signature: 'startBatch({ operations }, callback?)',
    description: 'Start a batch of operations to run asynchronously.',
    code: "startBatch({\n  operations: [{ method: 'POST', path: '/lists/list_seed01/members', body: JSON.stringify({ email_address: 'batch.one@example.org', status: 'subscribed' }) }]\n});",
    apiRef: 'batch',
  },
  {
    fn: 'deleteMember',
    signature: 'deleteMember({ listId, subscriberHash }, callback?)',
    description: 'Permanently delete an audience member.',
    code: "deleteMember({\n  listId: 'list_seed01',\n  subscriberHash: md5('test.contact@example.org')\n});",
    apiRef: 'deleteMember',
  },
  {
    fn: 'archiveMember',
    signature: 'archiveMember({ listId, subscriberHash }, callback?)',
    description: 'Archive an audience member. They can be added back later.',
    code: "archiveMember({\n  listId: 'list_seed01',\n  subscriberHash: md5('old.contact@example.org')\n});",
    apiRef: 'archiveMember',
  },
  {
    fn: 'updateMemberTags',
    signature: 'updateMemberTags({ listId, subscriberHash, tags }, callback?)',
    description: "Add tags to a member, or remove them with status 'inactive'.",
    code: "updateMemberTags({\n  listId: 'list_seed01',\n  subscriberHash: md5('ada@example.com'),\n  tags: [{ name: 'VIP', status: 'active' }]\n});",
    apiRef: 'tag',
  },
  {
    fn: 'listBatches',
    signature: 'listBatches(params, callback?)',
    description: 'List the batches submitted to the account.',
    code: 'listBatches({ count: 5 });',
    apiRef: 'listBatches',
  },
  {
    fn: 'get',
    signature: 'get(path, query?, callback?)',
    description: 'Read any other part of the API: here, how a sent campaign did.',
    code: "get('/reports/camp_sent1');",
    apiRef: 'getReport',
  },
  {
    fn: 'post',
    signature: 'post(path, body, query?, callback?)',
    description: 'Create something with no function of its own: here, a note on a member.',
    code: "post(`/lists/list_seed01/members/${md5('ada@example.com')}/notes`, {\n  note: 'Attended the nutrition workshop.'\n});",
    apiRef: 'addNote',
  },
  {
    fn: 'request',
    signature: 'request(method, path, options?, callback?)',
    description: 'Any method on any path: here, change the subject line of a draft campaign.',
    code: "request('PATCH', '/campaigns/camp_draft', {\n  body: {\n    settings: {\n      subject_line: 'New opening hours in March',\n      from_name: 'Example Health Foundation',\n      reply_to: 'updates@example.org'\n    }\n  }\n});",
    apiRef: 'updateCampaign',
  },
];
