import { describe, it, expect, afterAll } from 'vitest';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import type { FastifyInstance } from 'fastify';
import { buildServer } from '../src/app.js';
import { renderSandboxPage } from '../src/sandbox.js';
import { readSpecSource, specUrl } from '../src/specs.js';
import type { MockerConfig } from '../src/config.js';

const config: MockerConfig = {
  port: 0,
  log_level: 'silent',
  systems: { dhis2: { enabled: true }, opencrvs: { enabled: true } },
} as unknown as MockerConfig;

describe('vendored OpenAPI specs', () => {
  let app: FastifyInstance;
  afterAll(async () => app?.close());

  for (const system of ['dhis2', 'opencrvs']) {
    it(`${system}: copy matches its recorded sha256`, () => {
      const source = readSpecSource(system)!;
      expect(source).toBeDefined();
      expect(source.adaptor).toBe(system);
      const bytes = readFileSync(new URL(`../src/systems/${system}/openapi.json`, import.meta.url));
      expect(createHash('sha256').update(bytes).digest('hex')).toBe(source.sha256);
    });

    it(`${system}: served at the permalink with an ETag`, async () => {
      app ??= (await buildServer(config)).app;
      const res = await app.inject({ method: 'GET', url: specUrl(system) });
      expect(res.statusCode).toBe(200);
      expect(res.headers['content-type']).toMatch(/application\/json/);
      expect(JSON.parse(res.body).openapi).toMatch(/^3\./);
      const again = await app.inject({
        method: 'GET',
        url: specUrl(system),
        headers: { 'if-none-match': String(res.headers.etag) },
      });
      expect(again.statusCode).toBe(304);
    });
  }

  it('404s for systems without a vendored spec, and lists the ones that have one', async () => {
    app ??= (await buildServer(config)).app;
    expect((await app.inject({ method: 'GET', url: '/specs/twilio/openapi.json' })).statusCode).toBe(404);
    expect((await app.inject({ method: 'GET', url: '/specs/..%2Fdhis2/openapi.json' })).statusCode).toBe(404);
    const index = JSON.parse((await app.inject({ method: 'GET', url: '/specs' })).body);
    expect(index.map((s: { system: string }) => s.system).sort()).toEqual(['dhis2', 'opencrvs']);
  });

  it('the sandbox links each vendored spec', () => {
    const html = renderSandboxPage([
      { name: 'dhis2', mountPath: '/dhis2', config: {} },
      { name: 'opencrvs', mountPath: '/opencrvs', config: {} },
    ]);
    expect(html).toContain('"openapi":"/specs/dhis2/openapi.json"');
    expect(html).toContain('"openapi":"/specs/opencrvs/openapi.json"');
  });
});
