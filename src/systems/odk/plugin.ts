import type { FastifyInstance } from 'fastify';
import type { MockSystemPlugin, SystemConfig } from '../types.js';
import type { DataStore } from '../../store.js';
import { selfUrlBase } from '../shared/self-url.js';
import { csv, entityRoutes, type Ctx } from './entities.js';
import { answer, filtered, isTrue, type Feed, type Row } from './odata.js';
import { Problem, problem } from './problem.js';
import { ACTOR_ID, actor, frame, md5Hex, nowIso, odkSystem, seed } from './seed.js';
import { usage } from './usage.js';
import { guide } from './guide.js';

/**
 * ODK Central (Open Data Kit — a data-collection Digital Public Good).
 *
 * Faithful quirks the odk adaptor relies on:
 *  - Session auth: POST /v1/sessions returns `{ token, expiresAt, createdAt }`
 *    and later calls send `Authorization: Bearer <token>` (accept-all here).
 *  - REST resources under /v1 are bare arrays, and send null fields as null.
 *  - Submissions are read through the OData feed
 *    GET /v1/projects/:id/forms/:xmlFormId.svc/Submissions, which returns
 *    `{ value: [...], "@odata.context" }`; each row carries ODK's `__id` and
 *    `__system` metadata (getSubmissions). $filter reaches `__system` only.
 *  - Those OData tables are read-only: a submission is created by posting its
 *    XML. What a job writes as JSON is a review state, a comment, or an Entity
 *    (see entities.ts).
 */

/** The submission columns $filter and $orderby accept (lib/data/submission.js). */
const COLUMNS = ['__id', '__system/submissionDate', '__system/updatedAt', '__system/submitterId', '__system/reviewState', '__system/deletedAt'];
const REVIEW_STATES = ['hasIssues', 'edited', 'rejected', 'approved'];
/** Central's built-in roles, under the ids its migrations give them. */
const ROLES: [id: number, name: string, system: string][] = [
  [1, 'Administrator', 'admin'], [2, 'App User', 'app-user'], [3, 'Password Reset Token', 'pwreset'], [5, 'Project Manager', 'manager'],
  [6, 'Project Viewer', 'viewer'], [7, 'Form Viewer (system internal)', 'formview'], [8, 'Data Collector', 'formfill'], [9, 'Public Link', 'pub-link'],
];

const escapeXml = (v: unknown) => String(v).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);
const unescapeXml = (v: string) => v.replace(/&(amp|lt|gt|quot|apos);/g, (_, e) => ({ amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" })[e as 'amp']);

const plugin: MockSystemPlugin = {
  name: 'odk',
  credential: {
    type: 'userpass',
    fields: [
      { name: 'baseUrl', role: 'url' },
      { name: 'email', role: 'email', value: 'fieldworker@example.org' },
      { name: 'password', role: 'secret', secret: { charset: 'alnum', length: 16 } },
    ],
  },

  usage,
  guide,

  async overrides(app: FastifyInstance, store: DataStore, config: SystemConfig) {
    const route = (method: 'GET' | 'POST' | 'PATCH' | 'DELETE', url: string, handler: (c: Ctx) => unknown) =>
      app.route({
        method,
        url,
        handler: async (req, reply) => {
          try {
            const result = await handler({
              params: req.params as Record<string, string>,
              query: (req.query ?? {}) as Record<string, any>,
              body: req.body && typeof req.body === 'object' ? (req.body as Row) : {},
              req,
              url: selfUrlBase(req, config.port),
              extended: isTrue(req.headers['x-extended-metadata']),
              type: (mime) => reply.type(mime),
            });
            return reply.send(result);
          } catch (err) {
            if (!(err instanceof Problem)) throw err;
            return reply.code(err.status).send({ message: err.message, code: err.code, ...(err.details ? { details: err.details } : {}) });
          }
        },
      });
    const log = (action: string, acteeId: string, details: Row) => {
      store.create('audits', undefined, { actorId: ACTOR_ID, action, acteeId, details, loggedAt: nowIso(), notes: null });
    };
    const ok = { success: true };

    // --- Session token exchange (any credentials). ---
    route('POST', '/v1/sessions', ({ body }) => {
      if (!body.email || !body.password) {
        throw new Problem(400.3, `Required parameters missing. Expected (email, password), got (email: ${body.email}, password: ${body.password ? '***' : undefined}).`);
      }
      return {
        // Real ODK session tokens are long, URL-safe bearer strings.
        token: 'mockodkGZ4rF8pQ7wbN2vKcX1sYtLd6mHjE0auRoTp3ViSlB9nWfCkMbAgUeZ',
        expiresAt: new Date(Date.now() + 86_400_000).toISOString(),
        createdAt: nowIso(),
      };
    });
    route('DELETE', '/v1/sessions/current', () => ok);

    // --- Projects ---
    const project = (id: string): Row => {
      const found = store.get('projects', id);
      if (!found) throw problem.notFound();
      return found;
    };
    const submissionsOf = (projectId: number, formId?: string): Row[] =>
      store.list('submissions', (s) => (s._projectId ?? 1) === projectId && (!formId || s._formId === formId) && !s.__system.deletedAt).reverse();
    const latest = (rows: Row[]) => rows.map((s) => s.__system.submissionDate).sort().at(-1);
    const appUsers = (projectId: number) => store.list('actors', (a) => a.type === 'field_key' && a.projectId === projectId && a.token !== null);
    const formsOf = (projectId: number) => store.list('forms', (f) => f.projectId === projectId);
    /** A project with the counts Central adds under X-Extended-Metadata. */
    const projectView = (p: Row) =>
      frame(
        {
          ...p, appUsers: appUsers(p.id).length, forms: formsOf(p.id).length, lastSubmission: latest(submissionsOf(p.id)),
          datasets: store.list('datasets', (d) => d.projectId === p.id).length,
          lastEntity: store.list('entities', (e) => e.projectId === p.id && !e.deletedAt).map((e) => e.createdAt).sort().at(-1),
        },
        'deletedAt', 'lastSubmission', 'lastEntity'
      );
    route('GET', '/v1/projects', () => store.list('projects').map(projectView));
    route('POST', '/v1/projects', ({ body }) => {
      if (!body.name) throw problem.missingParameter('name');
      const id = Math.max(...store.list('projects').map((p) => p.id)) + 1;
      store.create('projects', String(id), { id, name: body.name, description: body.description ?? null, archived: null, keyId: null, createdAt: nowIso(), updatedAt: null });
      log('project.create', String(id), { data: { name: body.name } });
      return frame(project(String(id)), 'deletedAt');
    });
    route('GET', '/v1/projects/:projectId', ({ params }) => projectView(project(params.projectId)));
    route('PATCH', '/v1/projects/:projectId', ({ params, body }) => {
      const p = project(params.projectId);
      const changes = Object.fromEntries(Object.entries(body).filter(([k]) => ['name', 'description', 'archived'].includes(k)));
      return frame(store.replace('projects', params.projectId, { ...p, ...changes, updatedAt: nowIso() }), 'deletedAt');
    });

    // --- Forms ---
    const form = ({ params }: Ctx): Row => {
      const found = store.get('forms', `${params.projectId}/${params.xmlFormId}`);
      if (!found) throw problem.notFound();
      return found;
    };
    const fieldsOf = (f: Row): Row[] => store.get('fields', `${f.projectId}/${f.xmlFormId}`)?.list ?? [];
    const answers = (f: Row) => fieldsOf(f).filter((x) => x.path.split('/').length === 2 && x.type !== 'structure');
    const bareForm = (f: Row) => frame({ webformsEnabled: false, autosaveEnabled: false, ...f }, 'enketoOnceId', 'sha', 'sha256', 'draftToken');
    const formView = (f: Row) => {
      const rows = submissionsOf(f.projectId, f.xmlFormId);
      const n = (state: string | null) => rows.filter((s) => s.__system.reviewState === state).length;
      return frame({
        ...bareForm(f), submissions: rows.length, reviewStates: { received: n(null), hasIssues: n('hasIssues'), edited: n('edited') }, lastSubmission: latest(rows),
        publicLinks: 0, entityRelated: store.list('datasets').some((d) => d.projectId === f.projectId && d.sourceForms.some((s: Row) => s.xmlFormId === f.xmlFormId)),
      }, 'lastSubmission', 'excelContentType');
    };
    const forms = '/v1/projects/:projectId/forms';
    route('GET', forms, ({ params }) => formsOf(project(params.projectId).id).map(formView));
    route('GET', `${forms}/:xmlFormId`, (c) => formView(form(c)));
    route('PATCH', `${forms}/:xmlFormId`, (c) => {
      const f = form(c);
      const { state } = c.body;
      if (state !== undefined && !['open', 'closing', 'closed'].includes(state)) throw problem.unexpectedValue('state', state, 'not a recognized state name');
      return bareForm(store.replace('forms', `${f.projectId}/${f.xmlFormId}`, { ...f, ...(state ? { state } : {}), updatedAt: nowIso() }));
    });
    route('GET', `${forms}/:xmlFormId/fields`, (c) => fieldsOf(form(c)));
    route('GET', `${forms}/:xmlFormId/versions`, (c) => [bareForm(form(c))]);
    route('GET', `${forms}/:xmlFormId.xml`, (c) => {
      const f = form(c);
      c.type('application/xml');
      const names = answers(f).map((x) => x.name);
      return `<?xml version="1.0"?>
<h:html xmlns="http://www.w3.org/2002/xforms" xmlns:h="http://www.w3.org/1999/xhtml" xmlns:orx="http://openrosa.org/xforms">
  <h:head>
    <h:title>${escapeXml(f.name)}</h:title>
    <model>
      <instance>
        <data id="${f.xmlFormId}" version="${f.version}">
          <orx:meta><orx:instanceID/></orx:meta>
${names.map((n) => `          <${n}/>`).join('\n')}
        </data>
      </instance>
    </model>
  </h:head>
  <h:body/>
</h:html>
`;
    });

    // --- Submissions, as REST resources ---
    const submissions = `${forms}/:xmlFormId/submissions`;
    const submission = (c: Ctx, deleted = false): Row => {
      const f = form(c);
      const found = store.get('submissions', c.params.instanceId);
      if (!found || found._formId !== f.xmlFormId || !!found.__system.deletedAt !== deleted) throw problem.notFound();
      return found;
    };
    const submissionView = (s: Row, extended: boolean) => {
      const { submissionDate: createdAt, updatedAt, deletedAt = null, reviewState, deviceId } = s.__system;
      const instanceId = s.__id;
      const submitterId = Number(s.__system.submitterId);
      const userAgent = s._userAgent ?? null;
      const who = extended ? { submitter: actor(store, submitterId) } : {};
      return {
        instanceId, submitterId, deviceId, userAgent, reviewState, createdAt, updatedAt, deletedAt, ...who,
        currentVersion: { instanceId, instanceName: null, submitterId, deviceId, userAgent, createdAt, current: true, ...who, ...(extended ? { formVersion: s.__system.formVersion } : {}) },
      };
    };
    const saveSystem = (s: Row, change: Row) => store.replace('submissions', s.__id, { ...s, __system: { ...s.__system, ...change } });
    const toXml = (f: Row, s: Row) =>
      `<data xmlns:orx="http://openrosa.org/xforms" id="${f.xmlFormId}" version="${s.__system.formVersion}"><orx:meta><orx:instanceID>${s.__id}</orx:instanceID></orx:meta>` +
      answers(f).map(({ name }) => (s[name] === null ? `<${name}/>` : `<${name}>${escapeXml(s[name])}</${name}>`)).join('') + '</data>';

    route('GET', submissions, (c) => submissionsOf(form(c).projectId, c.params.xmlFormId).map((s) => submissionView(s, c.extended)));
    route('POST', submissions, (c) => {
      const f = form(c);
      const xml = typeof c.req.body === 'string' ? c.req.body : '';
      const root = /<(?![?!])[\w:.-]+([^>]*)>/.exec(xml)?.[1] ?? '';
      const attribute = (name: string) => new RegExp(`\\s${name}="([^"]*)"`).exec(root)?.[1];
      const element = (name: string) => new RegExp(`<(?:\\w+:)?${name}>([^<]*)</`).exec(xml)?.[1];
      const id = attribute('id');
      if (!id) throw problem.missingParameter('form ID xml attribute');
      if (id !== f.xmlFormId) throw problem.unexpectedValue('form id', id, 'did not match the form ID in the URL');
      if (attribute('version') !== undefined && attribute('version') !== f.version) {
        throw new Problem(404.6, `The form version specified in this submission '${attribute('version')}' does not exist.`, { formVersion: attribute('version') });
      }
      if (f.state === 'closed') throw problem.notAccepting();
      const instanceId = element('instanceID') || `uuid:${crypto.randomUUID()}`;
      const twin = store.get('submissions', instanceId);
      if (twin?.__system.deletedAt) throw problem.submissionDeleted();
      if (twin) throw problem.notUnique(['instanceId', 'formId'], [instanceId, f.xmlFormId]);
      const values = answers(f).map(({ name, type }) => {
        const text = element(name);
        return [name, !text ? null : ['int', 'decimal'].includes(type) ? Number(text) : unescapeXml(text)];
      });
      const files = answers(f).filter((x) => x.type === 'binary' && element(x.name)).length;
      const row = {
        __id: instanceId, meta: { instanceID: instanceId }, _formId: f.xmlFormId, _projectId: f.projectId, _userAgent: c.req.headers['user-agent'], ...Object.fromEntries(values),
        __system: odkSystem({
          submissionDate: nowIso(), submitterId: String(ACTOR_ID), deviceId: c.query.deviceID ?? null, formVersion: f.version, attachmentsExpected: files,
        }),
      };
      row.__system.deviceId = c.query.deviceID ?? null;
      log('submission.create', f.xmlFormId, { instanceId });
      return submissionView(store.create('submissions', instanceId, row), false);
    });
    route('GET', `${submissions}/submitters`, (c) => {
      const ids = submissionsOf(form(c).projectId, c.params.xmlFormId).map((s) => Number(s.__system.submitterId));
      return [...new Set(ids)].map((id) => actor(store, id));
    });
    route('GET', `${submissions}/:instanceId.xml`, (c) => {
      const s = submission(c);
      c.type('application/xml');
      return toXml(form(c), s);
    });
    route('GET', `${submissions}/:instanceId`, (c) => submissionView(submission(c), c.extended));
    route('PATCH', `${submissions}/:instanceId`, (c) => {
      const s = submission(c);
      const { reviewState } = c.body;
      if (reviewState && !REVIEW_STATES.includes(reviewState)) throw problem.unexpectedValue('reviewState', reviewState, 'not a recognized review state');
      const saved = saveSystem(s, { ...(reviewState === undefined ? {} : { reviewState }), updatedAt: nowIso() });
      log('submission.update', s._formId, { instanceId: s.__id, reviewState });
      return submissionView(saved, false);
    });
    route('DELETE', `${submissions}/:instanceId`, (c) => {
      const s = saveSystem(submission(c), { deletedAt: nowIso() });
      log('submission.delete', s._formId, { instanceId: s.__id });
      return ok;
    });
    route('POST', `${submissions}/:instanceId/restore`, (c) => {
      saveSystem(submission(c, true), { deletedAt: null });
      return ok;
    });
    route('GET', `${submissions}/:instanceId/versions`, (c) => [submissionView(submission(c), c.extended).currentVersion]);
    route('GET', `${submissions}/:instanceId/audits`, (c) => {
      const { __id } = submission(c);
      return store.list('audits', (a) => a.details.instanceId === __id).reverse();
    });

    // --- Submission attachments: the names a submission expects, and their bytes. ---
    // The adaptor reaches these through its generic get()/request().
    const attachments = `${submissions}/:instanceId/attachments`;
    const expected = (c: Ctx): string[] => {
      const s = submission(c);
      return answers(form(c)).filter((f) => f.type === 'binary' && s[f.name]).map((f) => s[f.name]);
    };
    const countAttachments = (instanceId: string) => {
      const s = store.get('submissions', instanceId);
      saveSystem(s, { attachmentsPresent: store.list('attachments', (a) => a.instanceId === instanceId).length });
    };
    const file = (c: Ctx): string => {
      if (!expected(c).includes(c.params.filename)) throw problem.notFound();
      return `${c.params.instanceId}/${c.params.filename}`;
    };
    route('GET', attachments, (c) => expected(c).map((name) => ({ name, exists: store.get('attachments', `${c.params.instanceId}/${name}`) !== undefined })));
    route('GET', `${attachments}/:filename`, (c) => {
      const found = store.get('attachments', file(c));
      if (!found) throw problem.notFound();
      c.type(found.mimeType);
      return Buffer.from(found.base64, 'base64');
    });
    route('DELETE', `${attachments}/:filename`, (c) => {
      const key = file(c);
      if (!store.destroy('attachments', key)) throw problem.notFound();
      countAttachments(c.params.instanceId);
      return ok;
    });

    // --- Submission comments ---
    const comments = `${submissions}/:instanceId/comments`;
    route('GET', comments, (c) => {
      const { __id } = submission(c);
      return store.list('comments', (x) => x._instanceId === __id).reverse().map(({ _instanceId, ...x }) => ({ ...x, ...(c.extended ? { actor: actor(store, x.actorId) } : {}) }));
    });
    route('POST', comments, (c) => {
      const { __id } = submission(c);
      if (typeof c.body.body !== 'string' || c.body.body === '') throw problem.missingParameter('body');
      const comment = { body: c.body.body, actorId: ACTOR_ID, createdAt: nowIso() };
      store.create('comments', undefined, { ...comment, _instanceId: __id });
      return comment;
    });

    // --- Submissions, as an OData feed and as CSV ---
    const feed = (f: Row): Feed => ({
      rows: store.list('submissions', (s) => s._formId === f.xmlFormId).reverse().map(({ _formId, _projectId, _userAgent, ...row }) => row),
      columns: COLUMNS, root: '$root/Submissions/', table: 'Submissions',
    });
    route('GET', `${forms}/:xmlFormId.svc`, (c) => {
      form(c);
      return { '@odata.context': `${c.url}/$metadata`, value: [{ name: 'Submissions', kind: 'EntitySet', url: 'Submissions' }] };
    });
    route('GET', `${forms}/:xmlFormId.svc/Submissions`, (c) => answer(feed(form(c)), c.query, c.url));
    route('GET', `${submissions}.csv`, (c) => {
      const f = form(c);
      c.type('text/csv');
      const names = answers(f).map((x) => x.name);
      return csv(
        ['SubmissionDate', 'meta-instanceID', ...names, 'KEY', 'SubmitterID', 'SubmitterName', 'AttachmentsPresent', 'AttachmentsExpected', 'Status', 'ReviewState', 'DeviceID', 'Edits', 'FormVersion'],
        filtered(feed(f), c.query.$filter).map(({ __id, __system: s, ...row }) => [
          s.submissionDate, __id, ...names.map((n) => row[n]), __id, s.submitterId, s.submitterName, s.attachmentsPresent, s.attachmentsExpected, s.status, s.reviewState, s.deviceId, s.edits, s.formVersion,
        ])
      );
    });

    entityRoutes(route, store, log);

    // --- People: app users of a project, web users, and what they may do ---
    const newActor = (record: Row): Row => {
      const id = Math.max(...store.list('actors').map((a) => a.id)) + 1;
      return store.create('actors', String(id), { id, createdAt: nowIso(), updatedAt: null, ...record });
    };
    const users = '/v1/projects/:projectId/app-users';
    const appUserView = (a: Row, extended: boolean) => ({
      projectId: a.projectId, ...actor(store, a.id), token: a.token,
      ...(extended ? { createdBy: actor(store, ACTOR_ID), lastUsed: null, properties: null } : {}),
    });
    const appUser = ({ params }: Ctx): Row => {
      const found = appUsers(project(params.projectId).id).find((a) => String(a.id) === params.id);
      if (!found) throw problem.notFound();
      return found;
    };
    route('GET', users, (c) => appUsers(project(c.params.projectId).id).reverse().map((a) => appUserView(a, c.extended)));
    route('POST', users, ({ params, body }) => {
      const { id: projectId } = project(params.projectId);
      if (!body.displayName) throw problem.missingParameter('displayName');
      const token = `mock${md5Hex(`${body.displayName}${Date.now()}`)}${md5Hex(`token-${Date.now()}`)}`.slice(0, 64);
      const made = newActor({ type: 'field_key', displayName: body.displayName, projectId, token });
      log('field_key.create', String(made.id), { displayName: made.displayName });
      return appUserView(made, false);
    });
    route('GET', `${users}/:id`, (c) => appUserView(appUser(c), c.extended));
    route('DELETE', `${users}/:id`, (c) => {
      store.destroy('actors', String(appUser(c).id));
      return ok;
    });

    const webUsers = () => store.list('actors', (a) => a.type === 'user');
    const userView = (a: Row) => ({ ...actor(store, a.id), email: a.email, lastLoginAt: null });
    route('GET', '/v1/users', ({ query }) => webUsers().filter((u) => !query.q || `${u.displayName} ${u.email}`.toLowerCase().includes(String(query.q).toLowerCase())).map(userView));
    route('GET', '/v1/users/current', () => userView(store.get('actors', String(ACTOR_ID))));
    route('POST', '/v1/users', ({ body }) => {
      if (!body.email) throw problem.missingParameter('email');
      if (body.password && body.password.length < 10) throw problem.passwordTooShort();
      if (webUsers().some((u) => u.email === body.email)) throw problem.notUnique(['email', 'deleted'], [body.email, false]);
      return userView(newActor({ type: 'user', displayName: body.displayName ?? body.email, email: body.email }));
    });

    const roles = ROLES.map(([id, name, system]) => ({ id, name, system, createdAt: '2023-01-01T00:00:00.000Z', updatedAt: null }));
    route('GET', '/v1/roles', () => roles);
    const assignments = '/v1/projects/:projectId/assignments';
    route('GET', assignments, (c) =>
      store.list('assignments', (a) => a.projectId === project(c.params.projectId).id)
        .map(({ actorId, roleId }) => (c.extended ? { roleId, actor: actor(store, actorId) } : { actorId, roleId }))
    );
    const assignment = ({ params }: Ctx) => {
      const { id: projectId } = project(params.projectId);
      const role = roles.find((r) => String(r.id) === params.roleId || r.system === params.roleId);
      if (!role || !store.get('actors', params.actorId)) throw problem.notFound();
      return { key: `${projectId}/${role.id}/${params.actorId}`, value: { projectId, actorId: Number(params.actorId), roleId: role.id } };
    };
    route('POST', `${assignments}/:roleId/:actorId`, (c) => {
      const { key, value } = assignment(c);
      if (store.get('assignments', key)) throw problem.notUnique(['actorId', 'roleId', 'acteeId'], [value.actorId, value.roleId, value.projectId]);
      store.create('assignments', key, value);
      return ok;
    });
    route('DELETE', `${assignments}/:roleId/:actorId`, (c) => {
      if (!store.destroy('assignments', assignment(c).key)) throw problem.notFound();
      return ok;
    });

    // --- What happened on the server, newest first ---
    route('GET', '/v1/audits', ({ query, extended }) => {
      const found = store
        .list('audits', (a) => (!query.action || a.action === query.action || a.action.startsWith(`${query.action}.`)) && (!query.start || a.loggedAt >= query.start) && (!query.end || a.loggedAt <= query.end))
        .reverse()
        .map((a) => ({ ...a, ...(extended ? { actor: actor(store, a.actorId) } : {}) }));
      const offset = Number.parseInt(query.offset, 10) || 0;
      return found.slice(offset, query.limit ? offset + Number.parseInt(query.limit, 10) : undefined);
    });
  },

  seed,
};

export default plugin;
