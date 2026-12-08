import type { SystemGuide } from '../types.js';

/**
 * Sandbox guide for the asana system. Paths match the Asana API 1.0 resources
 * the adaptor calls; every response uses Asana's `{ data: ... }` envelope. The
 * example ids are the cross-link targets for the usage examples' `apiRef`.
 */
export const guide: SystemGuide = {
  title: 'Asana',
  docs: 'https://docs.openfn.org/adaptors/packages/asana-docs',
  blurb:
    'Work management. The adaptor authenticates with a Bearer personal access token against https://app.asana.com/api/1.0 and works with tasks, stories and searches; its request() helper reaches the rest of the API (projects, sections, users, teams, templates). Asana wraps every request body and response in a { data: ... } envelope. Seeded: workspace 12345, projects proj_seed01/proj_seed02, sections sect_seed01-03, users user_seed01/02, task template tmpl_seed01.',
  auth: 'Bearer (personal access token)',
  examples: [
    { id: 'listTasks', method: 'GET', path: '/api/1.0/tasks', label: 'List tasks (?project= narrows to one project)' },
    { id: 'getTask', method: 'GET', path: '/api/1.0/tasks/task_seed01', label: 'Fetch a task by gid' },
    {
      id: 'createTask',
      method: 'POST',
      path: '/api/1.0/tasks',
      label: 'Create a task',
      body: JSON.stringify({ data: { name: 'New task', notes: 'details' } }, null, 2),
    },
    {
      id: 'updateTask',
      method: 'PUT',
      path: '/api/1.0/tasks/task_seed01',
      label: 'Update a task',
      body: JSON.stringify({ data: { completed: true } }, null, 2),
    },
    {
      id: 'search',
      method: 'GET',
      path: '/api/1.0/workspaces/12345/tasks/search?text=Write',
      label: 'Search tasks in a workspace',
    },
    {
      id: 'story',
      method: 'POST',
      path: '/api/1.0/tasks/task_seed01/stories',
      label: 'Add a comment (story) to a task',
      body: JSON.stringify({ data: { text: 'Nice work!' } }, null, 2),
    },
    {
      id: 'projectTasks',
      method: 'GET',
      path: '/api/1.0/projects/proj_seed01/tasks?opt_fields=name,completed',
      label: 'List the tasks in a project (getTasks)',
    },
    { id: 'deleteTask', method: 'DELETE', path: '/api/1.0/tasks/task_seed02', label: 'Delete a task' },
    { id: 'taskStories', method: 'GET', path: '/api/1.0/tasks/task_seed01/stories', label: "List a task's comments and activity" },
    {
      id: 'createSubtask',
      method: 'POST',
      path: '/api/1.0/tasks/task_seed01/subtasks',
      label: 'Create a subtask',
      body: JSON.stringify({ data: { name: 'Collect reviewer sign-off' } }, null, 2),
    },
    { id: 'listSubtasks', method: 'GET', path: '/api/1.0/tasks/task_seed01/subtasks', label: "List a task's subtasks" },
    {
      id: 'addProject',
      method: 'POST',
      path: '/api/1.0/tasks/task_seed01/addProject',
      label: 'Add a task to another project',
      body: JSON.stringify({ data: { project: 'proj_seed02' } }, null, 2),
    },
    {
      id: 'duplicateTask',
      method: 'POST',
      path: '/api/1.0/tasks/task_seed01/duplicate',
      label: 'Duplicate a task (returns a job)',
      body: JSON.stringify({ data: { name: 'Copy of Write spec', include: 'notes,projects' } }, null, 2),
    },
    { id: 'getJob', method: 'GET', path: '/api/1.0/jobs/job_seed01', label: 'Poll a duplicate/instantiate job' },
    { id: 'listWorkspaces', method: 'GET', path: '/api/1.0/workspaces', label: 'List workspaces' },
    { id: 'getWorkspace', method: 'GET', path: '/api/1.0/workspaces/12345', label: 'Fetch a workspace' },
    { id: 'me', method: 'GET', path: '/api/1.0/users/me', label: 'Fetch the authenticated user' },
    { id: 'listUsers', method: 'GET', path: '/api/1.0/users?workspace=12345', label: 'List users' },
    { id: 'workspaceUsers', method: 'GET', path: '/api/1.0/workspaces/12345/users', label: 'List the users in a workspace' },
    {
      id: 'findUser',
      method: 'GET',
      path: '/api/1.0/workspaces/12345/users/kofi@example.org',
      label: 'Find a workspace user by email',
    },
    { id: 'listTeams', method: 'GET', path: '/api/1.0/workspaces/12345/teams', label: "List a workspace's teams" },
    { id: 'listTags', method: 'GET', path: '/api/1.0/workspaces/12345/tags', label: "List a workspace's tags" },
    {
      id: 'typeahead',
      method: 'GET',
      path: '/api/1.0/workspaces/12345/typeahead?resource_type=project&query=measles&count=5',
      label: 'Find a project by name (typeahead)',
    },
    { id: 'listProjects', method: 'GET', path: '/api/1.0/projects?workspace=12345', label: 'List projects' },
    { id: 'getProject', method: 'GET', path: '/api/1.0/projects/proj_seed02', label: 'Fetch a project' },
    {
      id: 'createProject',
      method: 'POST',
      path: '/api/1.0/projects',
      label: 'Create a project',
      body: JSON.stringify({ data: { name: 'Cold chain audit', workspace: '12345', team: 'team_seed01' } }, null, 2),
    },
    { id: 'listSections', method: 'GET', path: '/api/1.0/projects/proj_seed02/sections', label: "List a project's sections" },
    {
      id: 'createSection',
      method: 'POST',
      path: '/api/1.0/projects/proj_seed01/sections',
      label: 'Create a section in a project',
      body: JSON.stringify({ data: { name: 'Done' } }, null, 2),
    },
    {
      id: 'addTaskToSection',
      method: 'POST',
      path: '/api/1.0/sections/sect_seed02/addTask',
      label: 'Move a task into a section',
      body: JSON.stringify({ data: { task: 'task_seed01' } }, null, 2),
    },
    { id: 'sectionTasks', method: 'GET', path: '/api/1.0/sections/sect_seed02/tasks', label: 'List the tasks in a section' },
    { id: 'listTemplates', method: 'GET', path: '/api/1.0/task_templates?project=proj_seed02', label: "List a project's task templates" },
    {
      id: 'instantiateTemplate',
      method: 'POST',
      path: '/api/1.0/task_templates/tmpl_seed01/instantiateTask',
      label: 'Create a task from a template (returns a job)',
      body: JSON.stringify({ data: { name: 'Home visit: HH-0042' } }, null, 2),
    },
  ],
};
