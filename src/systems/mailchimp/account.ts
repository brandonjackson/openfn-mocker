import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { DataStore } from '../../store.js';
import {
  type Rec,
  bodyOf,
  crud,
  hexId,
  invalid,
  isEmail,
  nextId,
  noContent,
  notFound,
  nowIso,
  page,
  params,
  problem,
  query,
  scoped,
} from './shared.js';
import { findMember } from './audiences.js';

/**
 * Everything at account level: account info and ping, batches and their
 * webhooks, templates, automations and customer journeys, the file manager,
 * landing pages and sending domains.
 */
export function registerAccount(app: FastifyInstance, store: DataStore): void {
  app.get('/3.0/ping', async () => ({ health_status: "Everything's Chimpy!" }));

  app.get('/3.0/', async () => ({
    ...store.get('account', 'account'),
    total_subscribers: store.list('members', (m) => m.status === 'subscribed').length,
  }));

  // --- Batches ---
  // Each operation is run against this mock straight away. The response still
  // says `pending`, as Mailchimp's does; reading the batch back shows it
  // finished. The results archive (`response_body_url`) isn't produced.
  crud(app, store, { base: '/3.0/batches', idParam: 'batchId', collection: 'batches', listKey: 'batches', ops: ['list', 'get'] });
  app.post('/3.0/batches', async (req, reply) => {
    const { operations } = bodyOf(req);
    if (!Array.isArray(operations)) return invalid(reply, [{ field: 'operations', message: 'This value should be of type array.' }]);
    const submitted = {
      id: hexId(),
      status: 'pending',
      total_operations: operations.length,
      finished_operations: 0,
      errored_operations: 0,
      submitted_at: nowIso(),
      response_body_url: '',
    };
    let errored = 0;
    for (const op of operations as Rec[]) {
      const search = new URLSearchParams(op.params ?? {}).toString();
      const res = await app.inject({
        method: String(op.method).toUpperCase() as 'GET',
        url: `${app.prefix}/3.0/${String(op.path).replace(/^\/+/, '')}${search ? `?${search}` : ''}`,
        headers: { 'content-type': 'application/json', ...(req.headers.authorization ? { authorization: req.headers.authorization } : {}) },
        ...(op.body ? { payload: typeof op.body === 'string' ? op.body : JSON.stringify(op.body) } : {}),
      });
      if (res.statusCode >= 400) errored += 1;
    }
    store.create('batches', submitted.id, {
      ...submitted,
      status: 'finished',
      finished_operations: operations.length,
      errored_operations: errored,
      completed_at: nowIso(),
    });
    return submitted;
  });

  crud(app, store, {
    base: '/3.0/batch-webhooks',
    idParam: 'webhookId',
    collection: 'batchWebhooks',
    listKey: 'webhooks',
    ops: ['list', 'create', 'delete'],
    check: (body) => (/^https?:\/\//.test(body.url ?? '') ? [] : [{ field: 'url', message: 'Please provide a valid URL.' }]),
    build: (body) => ({ id: hexId(), url: body.url, enabled: body.enabled ?? true, signing_enabled: true }),
    onCreate: () => ({ signing_secret: hexId(32) }),
  });

  // --- Templates ---
  crud(app, store, {
    base: '/3.0/templates',
    idParam: 'templateId',
    collection: 'templates',
    listKey: 'templates',
    ops: ['list', 'get', 'create', 'patch', 'delete'],
    required: ['name', 'html'],
    build: (body) => ({
      id: nextId(store, 'templates', 'id', 10001),
      type: 'user',
      name: body.name,
      drag_and_drop: false,
      responsive: true,
      category: '',
      date_created: nowIso(),
      date_edited: nowIso(),
      created_by: 'OpenFn Mocker',
      edited_by: 'OpenFn Mocker',
      active: true,
      folder_id: body.folder_id ?? '',
      thumbnail: '',
      share_url: '',
      content_type: 'html',
      html: body.html,
    }),
    change: (body) => ({ ...body, date_edited: nowIso() }),
    filter: (req, t) => (!query(req).type || t.type === query(req).type) && (!query(req).folder_id || t.folder_id === query(req).folder_id),
    // The API never returns a template's HTML.
    view: ({ html: _html, ...t }) => t,
  });
  crud(app, store, {
    base: '/3.0/template-folders',
    idParam: 'folderId',
    collection: 'templateFolders',
    listKey: 'folders',
    ops: ['list', 'create'],
    required: ['name'],
    build: (body) => ({ id: hexId(), name: body.name }),
    view: (f) => ({ ...f, count: store.list('templates', (t) => t.folder_id === f.id).length }),
  });

  // --- Automations ---
  crud(app, store, {
    base: '/3.0/automations',
    idParam: 'workflowId',
    collection: 'automations',
    listKey: 'automations',
    ops: ['list', 'get'],
    filter: (req, a) => !query(req).status || a.status === query(req).status,
  });
  for (const [action, status] of [
    ['pause-all-emails', 'paused'],
    ['start-all-emails', 'sending'],
  ]) {
    app.post(`/3.0/automations/:workflowId/actions/${action}`, async (req, reply) => {
      const id = params(req).workflowId;
      if (!store.update('automations', id, { status })) return notFound(reply);
      for (const e of store.list('automationEmails', (x) => x.workflow_id === id)) store.update('automationEmails', `${id}/${e.id}`, { status });
      return noContent(reply);
    });
  }
  crud(app, store, {
    base: '/3.0/automations/:workflowId/emails',
    idParam: 'emailId',
    collection: 'automationEmails',
    listKey: 'emails',
    ops: ['list'],
    scope: (p) => ({ workflow_id: p.workflowId }),
    parent: (req, reply) => (store.get('automations', params(req).workflowId) ? undefined : notFound(reply)),
  });

  const queueScope = (req: FastifyRequest) => ({ workflow_id: params(req).workflowId, email_id: params(req).emailId });
  const queueEmail = (req: FastifyRequest) => store.get('automationEmails', `${params(req).workflowId}/${params(req).emailId}`);
  app.get('/3.0/automations/:workflowId/emails/:emailId/queue', async (req, reply) => {
    if (!queueEmail(req)) return notFound(reply);
    const queue = scoped(store, 'automationQueue', queueScope(req));
    return { ...queueScope(req), queue: page(req, queue), total_items: queue.length };
  });
  app.post('/3.0/automations/:workflowId/emails/:emailId/queue', async (req, reply) => {
    if (!queueEmail(req)) return notFound(reply);
    const listId = store.get('automations', params(req).workflowId).recipients.list_id;
    const { email_address } = bodyOf(req);
    const member = isEmail(email_address) ? findMember(store, listId, email_address) : undefined;
    if (member?.status !== 'subscribed') return invalid(reply, [{ field: 'email_address', message: 'The email address must be subscribed to the audience of this automation.' }]);
    const entry = { id: member.id, ...queueScope(req), list_id: listId, list_is_active: true, email_address: member.email_address, next_send: nowIso() };
    const key = `${params(req).workflowId}/${params(req).emailId}/${member.id}`;
    if (store.get('automationQueue', key)) return problem(reply, 400, 'Bad Request', 'You have already sent this email to the subscriber.');
    return store.create('automationQueue', key, entry);
  });

  // Journeys can't be read through the API, so any journey and step id is accepted.
  app.post('/3.0/customer-journeys/journeys/:journeyId/steps/:stepId/actions/trigger', async (req, reply) => {
    const { email_address } = bodyOf(req);
    if (!isEmail(email_address)) return invalid(reply, [{ field: 'email_address', message: 'Please provide a valid email address.' }]);
    return noContent(reply);
  });

  // --- File manager ---
  const upload = (body: Rec) => {
    const id = nextId(store, 'files', 'id', 2001);
    const image = /\.(png|jpe?g|gif)$/i.test(body.name);
    const url = `https://files.example.com/mailchimp/${id}/${encodeURIComponent(body.name)}`;
    return {
      id,
      folder_id: body.folder_id ?? 0,
      type: image ? 'image' : 'file',
      name: body.name,
      full_size_url: url,
      ...(image ? { thumbnail_url: url } : {}),
      size: Buffer.from(String(body.file_data), 'base64').length,
      created_at: nowIso(),
      created_by: 'OpenFn Mocker',
    };
  };
  crud(app, store, {
    base: '/3.0/file-manager/files',
    idParam: 'fileId',
    collection: 'files',
    listKey: 'files',
    ops: ['list', 'get', 'create'],
    required: ['name', 'file_data'],
    build: upload,
    filter: (req, f) => !query(req).type || f.type === query(req).type,
    envelope: (_s, all) => ({ total_file_size: all.reduce((t, f) => t + f.size, 0) }),
  });
  crud(app, store, {
    base: '/3.0/file-manager/folders',
    idParam: 'folderId',
    collection: 'fileFolders',
    listKey: 'folders',
    ops: ['list', 'create'],
    required: ['name'],
    build: (body) => ({ id: nextId(store, 'fileFolders', 'id', 21), name: body.name, created_at: nowIso(), created_by: 'OpenFn Mocker' }),
    view: (f) => ({ ...f, file_count: store.list('files', (x) => x.folder_id === f.id).length }),
  });

  // --- Landing pages ---
  crud(app, store, { base: '/3.0/landing-pages', idParam: 'pageId', collection: 'landingPages', listKey: 'landing_pages', ops: ['list', 'get'] });
  app.post('/3.0/landing-pages/:pageId/actions/publish', async (req, reply) =>
    store.update('landingPages', params(req).pageId, { status: 'published', published_at: nowIso() }) ? noContent(reply) : notFound(reply)
  );
  app.post('/3.0/landing-pages/:pageId/actions/unpublish', async (req, reply) =>
    store.update('landingPages', params(req).pageId, { status: 'unpublished', unpublished_at: nowIso() }) ? noContent(reply) : notFound(reply)
  );

  // --- Sending domains ---
  crud(app, store, {
    base: '/3.0/verified-domains',
    idParam: 'domain',
    idField: 'domain',
    collection: 'verifiedDomains',
    listKey: 'domains',
    ops: ['list', 'get', 'create'],
    check: (body) => (isEmail(body.verification_email) ? [] : [{ field: 'verification_email', message: 'Please provide a valid email address.' }]),
    build: ({ verification_email }) => ({
      domain: verification_email.split('@')[1].toLowerCase(),
      verified: false,
      authenticated: false,
      verification_email,
      verification_sent: nowIso(),
      status: 'VERIFICATION_IN_PROGRESS',
      is_free_email_provider: false,
    }),
  });
  // No email goes out, so any non-empty code verifies the domain.
  app.post('/3.0/verified-domains/:domain/actions/verify', async (req, reply) => {
    if (!bodyOf(req).code) return invalid(reply, [{ field: 'code', message: 'This value should not be blank.' }]);
    return store.update('verifiedDomains', params(req).domain, { verified: true, status: 'VERIFIED' }) ?? notFound(reply);
  });
}
