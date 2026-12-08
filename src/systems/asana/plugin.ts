import { randomUUID } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import type { MockSystemPlugin, SystemConfig } from '../types.js';
import type { DataStore } from '../../store.js';
import { seed, nowIso, projectRef, makeProject, WORKSPACE } from './seed.js';
import { usage } from './usage.js';
import { guide } from './guide.js';

/**
 * Asana API 1.0. The adaptor authenticates with a Bearer personal access token
 * against https://app.asana.com/api/1.0 and works with tasks, stories and
 * searches. Asana wraps every request body and every response in a `{ data: ... }`
 * envelope, so POST/PUT handlers read `(req.body as any).data ?? req.body` and all
 * responses are returned as `{ data: ... }`.
 */

/** Numeric-ish Asana gid (they are long numeric strings; a hex slice is fine here). */
function makeGid(): string {
  return randomUUID().replace(/-/g, '').slice(0, 16);
}

/** Asana "not a recognized id" error envelope. */
function notFound(kind: string, gid: string): Record<string, any> {
  return {
    errors: [
      {
        message: `${kind}: Not a recognized ID: ${gid}`,
        help: 'For more information on API status codes and how to handle them, read the docs on errors: https://developers.asana.com/docs/errors',
      },
    ],
  };
}

const plugin: MockSystemPlugin = {
  name: 'asana',
  auth: { required: true, schemes: ['bearer'] },
  credential: {
    type: 'apikey',
    authHeader: { scheme: 'bearer', value: 'mock-pat' },
    fields: [
      { name: 'baseUrl', role: 'url' },
      { name: 'token', role: 'secret', secret: { charset: 'alnum', length: 32, prefix: '1/' } },
      { name: 'workspaceGid', role: 'static', value: '12345' },
    ],
  },
  // The adaptor hardcodes https://app.asana.com (no configurable base URL — the
  // `baseUrl` field above is inert, like mailgun's), so `pnpm test:usage` must
  // alias that host to the mock. See src/systems/types.ts `hostAliases`.
  hostAliases: ['app.asana.com'],

  usage,
  guide,

  async overrides(app: FastifyInstance, store: DataStore, _config: SystemConfig) {
    const bodyData = (req: { body?: unknown }): Record<string, any> => {
      const body = (req.body ?? {}) as Record<string, any>;
      return (body.data ?? body) as Record<string, any>;
    };
    const param = (req: { params?: unknown }, k: string): string => String((req.params as Record<string, any>)[k]);
    const compact = (r: Record<string, any>) => ({ gid: r.gid, resource_type: r.resource_type, name: r.name });
    const inProject = (pgid: string) => (t: Record<string, any>) =>
      (t.projects ?? []).some((p: Record<string, any>) => p.gid === pgid);
    /** A finished Job (duplicate / instantiate run synchronously in the mock). */
    const makeJob = (subtype: string, task: Record<string, any>) => {
      const job = {
        gid: makeGid(),
        resource_type: 'job',
        resource_subtype: subtype,
        status: 'succeeded',
        new_task: compact(task),
      };
      store.create('jobs', job.gid, job);
      return job;
    };
    const newTask = (input: Record<string, any>, extra: Record<string, any> = {}) => {
      const gid = makeGid();
      const task = {
        gid,
        resource_type: 'task',
        resource_subtype: 'default_task',
        name: input.name ?? null,
        notes: input.notes ?? '',
        completed: input.completed ?? false,
        projects: (input.projects ?? []).map(projectRef),
        created_at: nowIso(),
        modified_at: nowIso(),
        ...extra,
      };
      store.create('tasks', gid, task);
      return task;
    };

    // GET /api/1.0/tasks — list tasks (?project= narrows to one project).
    app.get('/api/1.0/tasks', async (req) => {
      const { project } = req.query as Record<string, string>;
      return { data: store.list('tasks', project ? inProject(project) : undefined) };
    });

    // POST /api/1.0/tasks — create a task; body is wrapped in { data: {...} }.
    app.post('/api/1.0/tasks', async (req, reply) => {
      const body = (req.body ?? {}) as Record<string, any>;
      const input = (body.data ?? body) as Record<string, any>;
      const gid = makeGid();
      const task = {
        gid,
        resource_type: 'task',
        name: input.name ?? null,
        notes: input.notes ?? '',
        completed: input.completed ?? false,
        projects: (input.projects ?? []).map(projectRef),
        created_at: nowIso(),
        modified_at: nowIso(),
      };
      store.create('tasks', gid, task);
      reply.code(201);
      return { data: task };
    });

    // GET /api/1.0/tasks/:gid — one task.
    app.get('/api/1.0/tasks/:gid', async (req, reply) => {
      const gid = String((req.params as Record<string, any>).gid);
      const task = store.get('tasks', gid);
      if (!task) {
        reply.code(404);
        return notFound('task', gid);
      }
      return { data: task };
    });

    // PUT /api/1.0/tasks/:gid — update a task; body is wrapped in { data: {...} }.
    app.put('/api/1.0/tasks/:gid', async (req, reply) => {
      const gid = String((req.params as Record<string, any>).gid);
      const body = (req.body ?? {}) as Record<string, any>;
      const patch = (body.data ?? body) as Record<string, any>;
      if (Array.isArray(patch.projects)) patch.projects = patch.projects.map(projectRef);
      const updated = store.update('tasks', gid, { ...patch, modified_at: nowIso() });
      if (!updated) {
        reply.code(404);
        return notFound('task', gid);
      }
      return { data: updated };
    });

    // POST /api/1.0/tasks/:gid/stories — add a comment/story to a task.
    app.post('/api/1.0/tasks/:gid/stories', async (req, reply) => {
      const gid = String((req.params as Record<string, any>).gid);
      const body = (req.body ?? {}) as Record<string, any>;
      const input = (body.data ?? body) as Record<string, any>;
      const storyGid = makeGid();
      const story = {
        gid: storyGid,
        resource_type: 'story',
        text: input.text ?? null,
        type: 'comment',
        target: { gid, resource_type: 'task' },
        created_at: nowIso(),
      };
      store.create('stories', storyGid, story);
      reply.code(201);
      return { data: story };
    });

    // GET /api/1.0/workspaces/:wsgid/tasks/search — search tasks (searchTask).
    app.get('/api/1.0/workspaces/:wsgid/tasks/search', async () => ({
      data: store.list('tasks'),
    }));

    // GET /api/1.0/projects/:pgid/tasks — tasks in a project (getTasks).
    app.get('/api/1.0/projects/:pgid/tasks', async (req, reply) => {
      const pgid = param(req, 'pgid');
      if (!store.get('projects', pgid)) {
        reply.code(404);
        return notFound('project', pgid);
      }
      return { data: store.list('tasks', inProject(pgid)) };
    });

    // DELETE /api/1.0/tasks/:gid — delete a task; Asana answers an empty data object.
    app.delete('/api/1.0/tasks/:gid', async (req, reply) => {
      const gid = param(req, 'gid');
      if (!store.destroy('tasks', gid)) {
        reply.code(404);
        return notFound('task', gid);
      }
      return { data: {} };
    });

    // GET /api/1.0/tasks/:gid/stories — comments and system stories on a task.
    app.get('/api/1.0/tasks/:gid/stories', async (req, reply) => {
      const gid = param(req, 'gid');
      if (!store.get('tasks', gid)) {
        reply.code(404);
        return notFound('task', gid);
      }
      return { data: store.list('stories', (s) => s.target?.gid === gid) };
    });

    // GET/POST /api/1.0/tasks/:gid/subtasks — a task's subtasks.
    app.get('/api/1.0/tasks/:gid/subtasks', async (req, reply) => {
      const gid = param(req, 'gid');
      if (!store.get('tasks', gid)) {
        reply.code(404);
        return notFound('task', gid);
      }
      return { data: store.list('tasks', (t) => t.parent?.gid === gid) };
    });
    app.post('/api/1.0/tasks/:gid/subtasks', async (req, reply) => {
      const gid = param(req, 'gid');
      const parent = store.get('tasks', gid);
      if (!parent) {
        reply.code(404);
        return notFound('task', gid);
      }
      reply.code(201);
      return { data: newTask(bodyData(req), { parent: compact(parent) }) };
    });

    // POST /api/1.0/tasks/:gid/addProject — add a task to a project (optionally a section).
    app.post('/api/1.0/tasks/:gid/addProject', async (req, reply) => {
      const gid = param(req, 'gid');
      const task = store.get('tasks', gid);
      const input = bodyData(req);
      const project = input.project ? store.get('projects', String(input.project)) : undefined;
      if (!task || !project) {
        reply.code(task ? 400 : 404);
        return task ? { errors: [{ message: 'project: Missing input' }] } : notFound('task', gid);
      }
      const projects = (task.projects ?? []).filter((p: Record<string, any>) => p.gid !== project.gid);
      store.update('tasks', gid, { projects: [...projects, compact(project)], modified_at: nowIso() });
      return { data: {} };
    });

    // POST /api/1.0/tasks/:gid/duplicate — returns a Job whose new_task is the copy.
    app.post('/api/1.0/tasks/:gid/duplicate', async (req, reply) => {
      const gid = param(req, 'gid');
      const source = store.get('tasks', gid);
      if (!source) {
        reply.code(404);
        return notFound('task', gid);
      }
      const input = bodyData(req);
      const include = String(input.include ?? '').split(',').map((x) => x.trim());
      const copy = newTask({
        name: input.name ?? source.name,
        notes: include.includes('notes') ? source.notes : '',
        projects: include.includes('projects') ? source.projects : [],
      });
      reply.code(201);
      return { data: makeJob('duplicate_task', copy) };
    });

    // GET /api/1.0/jobs/:gid — poll a duplicate/instantiate job.
    app.get('/api/1.0/jobs/:gid', async (req, reply) => {
      const gid = param(req, 'gid');
      const job = store.get('jobs', gid);
      if (!job) {
        reply.code(404);
        return notFound('job', gid);
      }
      return { data: job };
    });

    // Workspaces, users and teams.
    app.get('/api/1.0/workspaces', async () => ({ data: store.list('workspaces').map(compact) }));
    app.get('/api/1.0/workspaces/:wsgid', async (req, reply) => {
      const gid = param(req, 'wsgid');
      const ws = store.get('workspaces', gid);
      if (!ws) {
        reply.code(404);
        return notFound('workspace', gid);
      }
      return { data: ws };
    });
    /** A user by gid, by email, or 'me' (the token's user: the first seeded user). */
    const findUser = (key: string) =>
      key === 'me' ? store.list('users')[0] : store.get('users', key) ?? store.list('users', (u) => u.email === key)[0];
    app.get('/api/1.0/users', async () => ({ data: store.list('users').map(compact) }));
    app.get('/api/1.0/users/:ugid', async (req, reply) => {
      const key = param(req, 'ugid');
      const user = findUser(key);
      if (!user) {
        reply.code(404);
        return notFound('user', key);
      }
      return { data: user };
    });
    app.get('/api/1.0/workspaces/:wsgid/users', async () => ({ data: store.list('users').map(compact) }));
    app.get('/api/1.0/workspaces/:wsgid/users/:ugid', async (req, reply) => {
      const key = param(req, 'ugid');
      const user = findUser(key);
      if (!user) {
        reply.code(404);
        return notFound('user', key);
      }
      return { data: user };
    });
    app.get('/api/1.0/workspaces/:wsgid/teams', async () => ({ data: store.list('teams') }));
    app.get('/api/1.0/workspaces/:wsgid/tags', async () => ({ data: store.list('tags') }));

    // GET /api/1.0/workspaces/:wsgid/typeahead — name search over one resource type.
    app.get('/api/1.0/workspaces/:wsgid/typeahead', async (req) => {
      const q = req.query as Record<string, string>;
      const type = q.resource_type ?? q.type ?? 'user';
      const collection = { project: 'projects', task: 'tasks', user: 'users', tag: 'tags', team: 'teams' }[type] ?? 'users';
      const needle = String(q.query ?? '').toLowerCase();
      const count = Math.min(Number(q.count ?? 20) || 20, 100);
      const hits = store
        .list(collection, (r) => !needle || String(r.name ?? '').toLowerCase().includes(needle))
        .slice(0, count);
      return { data: hits.map(compact) };
    });

    // Projects.
    app.get('/api/1.0/projects', async (req) => {
      const { team, archived } = req.query as Record<string, string>;
      const rows = store.list(
        'projects',
        (p) => (!team || p.team?.gid === team) && (archived === undefined || String(p.archived) === archived)
      );
      return { data: rows.map(compact) };
    });
    app.post('/api/1.0/projects', async (req, reply) => {
      const input = bodyData(req);
      if (!input.workspace && !input.team) {
        reply.code(400);
        return { errors: [{ message: 'workspace: Missing input' }] };
      }
      const project = makeProject(makeGid(), input);
      store.create('projects', project.gid, project);
      reply.code(201);
      return { data: project };
    });
    app.get('/api/1.0/projects/:pgid', async (req, reply) => {
      const gid = param(req, 'pgid');
      const project = store.get('projects', gid);
      if (!project) {
        reply.code(404);
        return notFound('project', gid);
      }
      return { data: project };
    });

    // Sections.
    app.get('/api/1.0/projects/:pgid/sections', async (req, reply) => {
      const pgid = param(req, 'pgid');
      if (!store.get('projects', pgid)) {
        reply.code(404);
        return notFound('project', pgid);
      }
      return { data: store.list('sections', (s) => s.project?.gid === pgid).map(compact) };
    });
    app.post('/api/1.0/projects/:pgid/sections', async (req, reply) => {
      const pgid = param(req, 'pgid');
      const project = store.get('projects', pgid);
      if (!project) {
        reply.code(404);
        return notFound('project', pgid);
      }
      const input = bodyData(req);
      const gid = makeGid();
      const section = {
        gid,
        resource_type: 'section',
        name: input.name ?? 'Untitled section',
        created_at: nowIso(),
        project: compact(project),
        projects: [compact(project)],
      };
      store.create('sections', gid, section);
      reply.code(201);
      return { data: section };
    });
    app.get('/api/1.0/sections/:sgid/tasks', async (req, reply) => {
      const sgid = param(req, 'sgid');
      if (!store.get('sections', sgid)) {
        reply.code(404);
        return notFound('section', sgid);
      }
      const inSection = (t: Record<string, any>) =>
        (t.memberships ?? []).some((m: Record<string, any>) => m.section?.gid === sgid);
      return { data: store.list('tasks', inSection).map((t) => ({ ...compact(t), resource_subtype: t.resource_subtype ?? 'default_task' })) };
    });
    // POST /api/1.0/sections/:sgid/addTask — move a task into a section (and its project).
    app.post('/api/1.0/sections/:sgid/addTask', async (req, reply) => {
      const sgid = param(req, 'sgid');
      const section = store.get('sections', sgid);
      if (!section) {
        reply.code(404);
        return notFound('section', sgid);
      }
      const taskGid = String(bodyData(req).task ?? '');
      const task = store.get('tasks', taskGid);
      if (!task) {
        reply.code(400);
        return { errors: [{ message: `task: Not a recognized ID: ${taskGid}` }] };
      }
      const projects = (task.projects ?? []).filter((p: Record<string, any>) => p.gid !== section.project.gid);
      const memberships = (task.memberships ?? []).filter(
        (m: Record<string, any>) => m.project?.gid !== section.project.gid
      );
      store.update('tasks', taskGid, {
        projects: [...projects, section.project],
        memberships: [...memberships, { project: section.project, section: compact(section) }],
        modified_at: nowIso(),
      });
      return { data: {} };
    });

    // Task templates: list, and instantiate (a Job whose new_task is the task).
    app.get('/api/1.0/task_templates', async (req) => {
      const { project } = req.query as Record<string, string>;
      return { data: store.list('task_templates', (t) => !project || t.project?.gid === project).map(compact) };
    });
    app.post('/api/1.0/task_templates/:tgid/instantiateTask', async (req, reply) => {
      const tgid = param(req, 'tgid');
      const template = store.get('task_templates', tgid);
      if (!template) {
        reply.code(404);
        return notFound('task_template', tgid);
      }
      const input = bodyData(req);
      const task = newTask({
        name: input.name ?? template.template.name,
        notes: template.template.description ?? '',
        projects: template.project ? [template.project] : [],
      });
      reply.code(201);
      return { data: makeJob('instantiate_task', task) };
    });
  },

  seed,
};

export default plugin;
