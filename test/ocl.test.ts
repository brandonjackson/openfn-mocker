import { describe, it, expect } from 'vitest';
import { createSystemServer } from '../src/server.js';
import ocl from '../src/systems/ocl/plugin.js';

const config = { port: 0 };

describe('ocl (OpenConceptLab REST)', () => {
  it('getMappings resolves a collection mappings path (array, seed present)', async () => {
    const { app } = await createSystemServer(ocl, config, { logLevel: 'silent' });
    const res = await app.inject({
      method: 'GET',
      url: '/orgs/DemoOrg/collections/DemoCollection/HEAD/mappings',
    });
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(Array.isArray(body)).toBe(true);
    expect(body[0].map_type).toBe('SAME-AS');
    await app.close();
  });

  it('lists concepts of a source (get generic path)', async () => {
    const { app } = await createSystemServer(ocl, config, { logLevel: 'silent' });
    const res = await app.inject({ method: 'GET', url: '/orgs/DemoOrg/sources/DemoSource/concepts' });
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(Array.isArray(body)).toBe(true);
    expect(body.length).toBe(2);
    expect(body.map((c: any) => c.id)).toContain('116128');
    await app.close();
  });

  it('paginates a list in headers, the way OCL does', async () => {
    const { app } = await createSystemServer(ocl, config, { logLevel: 'silent' });
    const res = await app.inject({ method: 'GET', url: '/orgs/DemoOrg/sources' });
    expect(res.statusCode).toBe(200);
    expect(Array.isArray(res.json())).toBe(true);
    expect(res.headers['num_found']).toBe('1');
    expect(res.headers['num_returned']).toBe('1');
    expect(res.headers['pages']).toBe('1');
    expect(res.headers['page_number']).toBe('1');
    await app.close();
  });

  it('reads source metadata by id, with the fields the API always returns', async () => {
    const { app } = await createSystemServer(ocl, config, { logLevel: 'silent' });
    const res = await app.inject({ method: 'GET', url: '/orgs/DemoOrg/sources/DemoSource' });
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.short_code).toBe('DemoSource');
    expect(body.version).toBe('HEAD');
    expect(typeof body.created_on).toBe('string');
    expect(typeof body.updated_on).toBe('string');
    await app.close();
  });

  it('reads organization metadata', async () => {
    const { app } = await createSystemServer(ocl, config, { logLevel: 'silent' });
    const res = await app.inject({ method: 'GET', url: '/orgs/DemoOrg' });
    expect(res.statusCode).toBe(200);
    expect(res.json().id).toBe('DemoOrg');
    await app.close();
  });

  it('404s an unknown source', async () => {
    const { app } = await createSystemServer(ocl, config, { logLevel: 'silent' });
    const res = await app.inject({ method: 'GET', url: '/orgs/DemoOrg/sources/Nope' });
    expect(res.statusCode).toBe(404);
    await app.close();
  });

  it('searches concepts across repositories by free text', async () => {
    const { app } = await createSystemServer(ocl, config, { logLevel: 'silent' });
    const res = await app.inject({ method: 'GET', url: '/concepts/?q=malaria' });
    expect(res.statusCode).toBe(200);
    expect(res.json().map((c: any) => c.id)).toEqual(['116128']);
    const all = await app.inject({ method: 'GET', url: '/concepts' });
    expect(all.json().length).toBe(2);
    await app.close();
  });

  it('reads one concept, source versions, banner and a user profile', async () => {
    const { app } = await createSystemServer(ocl, config, { logLevel: 'silent' });
    const concept = await app.inject({ method: 'GET', url: '/orgs/DemoOrg/sources/DemoSource/concepts/116128/' });
    expect(concept.json().names[0].name).toBe('Malaria');
    const missing = await app.inject({ method: 'GET', url: '/orgs/DemoOrg/sources/DemoSource/concepts/NOPE' });
    expect(missing.statusCode).toBe(404);
    const maps = await app.inject({ method: 'GET', url: '/orgs/DemoOrg/sources/DemoSource/concepts/116128/mappings/' });
    expect(maps.json().map((m: any) => m.to_concept_code)).toEqual(['B54']);
    const versions = await app.inject({ method: 'GET', url: '/orgs/DemoOrg/sources/DemoSource/versions' });
    expect(versions.json().map((v: any) => v.id)).toEqual(['HEAD', 'v1.1', 'v1.0']);
    const banner = await app.inject({ method: 'GET', url: '/orgs/DemoOrg/banner/' });
    expect(typeof banner.json().overview).toBe('object');
    const user = await app.inject({ method: 'GET', url: '/users/demo-user/' });
    expect(user.json().username).toBe('demo-user');
    const repos = await app.inject({ method: 'GET', url: '/repos' });
    expect(repos.json().map((r: any) => r.type)).toEqual(['Source', 'Collection']);
    await app.close();
  });
});
