import type { DataStore } from '../../store.js';
import type { SystemConfig } from '../types.js';

/**
 * Asana seed. Seeds a couple of tasks so getTasks / getTask / searchTask work on
 * first boot; createTask adds to the same 'tasks' collection. Records are stored
 * unwrapped (Asana wraps every response in `{ data: ... }`, added by the plugin).
 */

export function nowIso(): string {
  return new Date().toISOString();
}

/**
 * The `projects` a task belongs to come back as *compact project objects*
 * (`ProjectCompact` in Asana's OpenAPI), not as bare gids — even though the
 * create/update request accepts an array of gids. `projectRef` turns either
 * form into the response shape.
 */
export function projectRef(project: unknown): Record<string, any> {
  if (project && typeof project === 'object') return project as Record<string, any>;
  const gid = String(project);
  return { gid, resource_type: 'project', name: projectNames[gid] ?? 'Untitled project' };
}

const projectNames: Record<string, string> = {
  proj_seed01: 'Mock project',
  proj_seed02: 'Measles vaccination campaign',
};

/** The sandbox workspace: the credential's static `workspaceGid`. */
export const WORKSPACE = { gid: '12345', resource_type: 'workspace', name: 'Mock workspace' };

export function userRef(gid: string): Record<string, any> {
  const u = users.find((x) => x.gid === gid) ?? users[0];
  return { gid: u.gid, resource_type: 'user', name: u.name };
}

const users = [
  { gid: 'user_seed01', resource_type: 'user', name: 'Amina Okafor', email: 'amina@example.org' },
  { gid: 'user_seed02', resource_type: 'user', name: 'Kofi Mensah', email: 'kofi@example.org' },
];

/** A full ProjectResponse-shaped record for a new or seeded project. */
export function makeProject(gid: string, input: Record<string, any>): Record<string, any> {
  const team = input.team ? { gid: String(input.team), resource_type: 'team', name: teamName(String(input.team)) } : null;
  return {
    gid,
    resource_type: 'project',
    name: input.name ?? 'Untitled project',
    resource_subtype: 'default_project',
    archived: input.archived ?? false,
    color: input.color ?? 'none',
    completed: false,
    completed_at: null,
    created_at: nowIso(),
    modified_at: nowIso(),
    default_view: input.default_view ?? 'list',
    due_on: input.due_on ?? null,
    start_on: input.start_on ?? null,
    notes: input.notes ?? '',
    public: false,
    privacy_setting: input.privacy_setting ?? 'public_to_workspace',
    members: [],
    followers: [],
    custom_fields: [],
    custom_field_settings: [],
    owner: userRef('user_seed01'),
    team,
    workspace: { ...WORKSPACE },
    permalink_url: `https://app.asana.com/0/${gid}/${gid}`,
  };
}

const teams = [
  { gid: 'team_seed01', resource_type: 'team', name: 'Immunisation programme' },
  { gid: 'team_seed02', resource_type: 'team', name: 'Data & M&E' },
];
function teamName(gid: string): string {
  return teams.find((t) => t.gid === gid)?.name ?? 'Team';
}

export function seed(store: DataStore, _config: SystemConfig): void {
  const tasks = [
    {
      gid: 'task_seed01',
      resource_type: 'task',
      name: 'Write spec',
      notes: '',
      completed: false,
      projects: [projectRef('proj_seed01')],
      created_at: nowIso(),
      modified_at: nowIso(),
    },
    {
      gid: 'task_seed02',
      resource_type: 'task',
      name: 'Review pull request',
      notes: 'Check the mocker changes',
      completed: false,
      projects: [projectRef('proj_seed01')],
      created_at: nowIso(),
      modified_at: nowIso(),
    },
  ];
  for (const t of tasks) store.create('tasks', t.gid, t);

  store.create('workspaces', WORKSPACE.gid, { ...WORKSPACE, email_domains: ['example.org'], is_organization: true });
  for (const u of users) store.create('users', u.gid, { ...u, photo: null, workspaces: [{ ...WORKSPACE }], custom_fields: [] });
  for (const t of teams) store.create('teams', t.gid, t);
  store.create('projects', 'proj_seed01', makeProject('proj_seed01', { name: projectNames.proj_seed01, team: 'team_seed02' }));
  store.create('projects', 'proj_seed02', makeProject('proj_seed02', { name: projectNames.proj_seed02, team: 'team_seed01', default_view: 'board' }));
  const sections = [
    { gid: 'sect_seed01', name: 'To do', project: 'proj_seed01' },
    { gid: 'sect_seed02', name: 'In progress', project: 'proj_seed01' },
    { gid: 'sect_seed03', name: 'Awaiting lab results', project: 'proj_seed02' },
  ];
  for (const s of sections) {
    const project = projectRef(s.project);
    store.create('sections', s.gid, { gid: s.gid, resource_type: 'section', name: s.name, created_at: nowIso(), project, projects: [project] });
  }
  store.create('tags', 'tag_seed01', { gid: 'tag_seed01', resource_type: 'tag', name: 'urgent' });
  store.create('tags', 'tag_seed02', { gid: 'tag_seed02', resource_type: 'tag', name: 'follow-up' });
  store.create('task_templates', 'tmpl_seed01', {
    gid: 'tmpl_seed01',
    resource_type: 'task_template',
    name: 'Household visit',
    project: projectRef('proj_seed02'),
    template: { name: 'Household visit', task_resource_subtype: 'default_task', description: 'Visit the household and record vaccination status.' },
  });
  store.create('jobs', 'job_seed01', {
    gid: 'job_seed01',
    resource_type: 'job',
    resource_subtype: 'duplicate_task',
    status: 'succeeded',
    new_task: { gid: 'task_seed02', resource_type: 'task', name: 'Review pull request' },
  });
  store.create('stories', 'story_seed01', {
    gid: 'story_seed01',
    resource_type: 'story',
    resource_subtype: 'comment_added',
    type: 'comment',
    text: 'Draft is ready for review.',
    created_by: userRef('user_seed02'),
    created_at: nowIso(),
    target: { gid: 'task_seed01', resource_type: 'task', name: 'Write spec' },
  });
  store.create('stories', 'story_seed02', {
    gid: 'story_seed02',
    resource_type: 'story',
    resource_subtype: 'assigned',
    type: 'system',
    text: 'assigned to Amina Okafor',
    created_by: userRef('user_seed02'),
    created_at: nowIso(),
    target: { gid: 'task_seed01', resource_type: 'task', name: 'Write spec' },
  });
}
