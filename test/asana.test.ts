import { describe, it, expect } from 'vitest';
import { createSystemServer } from '../src/server.js';
import asana from '../src/systems/asana/plugin.js';

const config = { port: 0 };

describe('asana', () => {
  it('creates a task (201) from a { data } body', async () => {
    const { app } = await createSystemServer(asana, config, { logLevel: 'silent' });
    const res = await app.inject({
      method: 'POST',
      url: '/api/1.0/tasks',
      payload: { data: { name: 'New task', notes: 'details' } },
    });
    expect(res.statusCode).toBe(201);
    const body = res.json();
    expect(typeof body.data.gid).toBe('string');
    expect(body.data.name).toBe('New task');
    await app.close();
  });

  it('lists seeded tasks inside a data envelope', async () => {
    const { app } = await createSystemServer(asana, config, { logLevel: 'silent' });
    const res = await app.inject({ method: 'GET', url: '/api/1.0/tasks' });
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(Array.isArray(body.data)).toBe(true);
    expect(body.data.length).toBeGreaterThan(0);
    await app.close();
  });

  it('fetches a task by gid', async () => {
    const { app } = await createSystemServer(asana, config, { logLevel: 'silent' });
    const res = await app.inject({ method: 'GET', url: '/api/1.0/tasks/task_seed01' });
    expect(res.statusCode).toBe(200);
    expect(res.json().data.name).toBe('Write spec');
    await app.close();
  });

  it('404s for an unknown task gid', async () => {
    const { app } = await createSystemServer(asana, config, { logLevel: 'silent' });
    const res = await app.inject({ method: 'GET', url: '/api/1.0/tasks/nope' });
    expect(res.statusCode).toBe(404);
    expect(Array.isArray(res.json().errors)).toBe(true);
    await app.close();
  });

  it('moves a task into a section and lists it there', async () => {
    const { app } = await createSystemServer(asana, config, { logLevel: 'silent' });
    const add = await app.inject({
      method: 'POST',
      url: '/api/1.0/sections/sect_seed03/addTask',
      payload: { data: { task: 'task_seed01' } },
    });
    expect(add.statusCode).toBe(200);
    expect(add.json()).toEqual({ data: {} });
    const tasks = await app.inject({ method: 'GET', url: '/api/1.0/sections/sect_seed03/tasks' });
    expect(tasks.json().data.map((t: any) => t.gid)).toEqual(['task_seed01']);
    const inProject = await app.inject({ method: 'GET', url: '/api/1.0/projects/proj_seed02/tasks' });
    expect(inProject.json().data.map((t: any) => t.gid)).toContain('task_seed01');
    await app.close();
  });

  it('duplicates a task through a succeeded job', async () => {
    const { app } = await createSystemServer(asana, config, { logLevel: 'silent' });
    const res = await app.inject({
      method: 'POST',
      url: '/api/1.0/tasks/task_seed01/duplicate',
      payload: { data: { name: 'Copy', include: 'notes' } },
    });
    expect(res.statusCode).toBe(201);
    const job = res.json().data;
    expect(job.status).toBe('succeeded');
    const copy = await app.inject({ method: 'GET', url: `/api/1.0/tasks/${job.new_task.gid}` });
    expect(copy.json().data.name).toBe('Copy');
    const polled = await app.inject({ method: 'GET', url: `/api/1.0/jobs/${job.gid}` });
    expect(polled.json().data.gid).toBe(job.gid);
    await app.close();
  });

  it('finds projects by typeahead and users by email or me', async () => {
    const { app } = await createSystemServer(asana, config, { logLevel: 'silent' });
    const hits = await app.inject({
      method: 'GET',
      url: '/api/1.0/workspaces/12345/typeahead?resource_type=project&query=measles',
    });
    expect(hits.json().data).toEqual([{ gid: 'proj_seed02', resource_type: 'project', name: 'Measles vaccination campaign' }]);
    const byEmail = await app.inject({ method: 'GET', url: '/api/1.0/workspaces/12345/users/kofi@example.org' });
    expect(byEmail.json().data.gid).toBe('user_seed02');
    const me = await app.inject({ method: 'GET', url: '/api/1.0/users/me' });
    expect(me.json().data.gid).toBe('user_seed01');
    await app.close();
  });

  it('creates a project (201) and 404s an unknown project', async () => {
    const { app } = await createSystemServer(asana, config, { logLevel: 'silent' });
    const res = await app.inject({
      method: 'POST',
      url: '/api/1.0/projects',
      payload: { data: { name: 'Cold chain audit', workspace: '12345', team: 'team_seed01' } },
    });
    expect(res.statusCode).toBe(201);
    expect(res.json().data.team.name).toBe('Immunisation programme');
    const missing = await app.inject({ method: 'GET', url: '/api/1.0/projects/nope/sections' });
    expect(missing.statusCode).toBe(404);
    await app.close();
  });
});
