/**
 * Vendored OpenAPI specs, served at a permalink: GET /specs/<system>/openapi.json.
 *
 * A system opts in by carrying a copy of its adaptor's openapi.json from
 * openfn-api-specs at `src/systems/<name>/openapi.json`, plus
 * `openapi.source.json` recording the commit and sha256 it was copied from
 * (written by `node scripts/vendor-spec.mjs <system>`). The build copies both
 * into dist/ next to the compiled plugin, so the Docker image serves them with
 * no network access.
 *
 * The URL is permalink-safe: lowercase system name, fixed filename, no version,
 * hash or query string, and it does not live under the system's mount path, so
 * no mock route (e.g. a `/<system>/api/*` catch-all) can ever shadow it.
 * Refreshing the copy changes the bytes behind the URL, never the URL; the
 * ETag (the file's sha256) tells clients when it changed.
 */
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { FastifyInstance } from 'fastify';
import { DEFAULT_SYSTEMS_DIR } from './conformance-ledger.js';

export interface SpecSource {
  repo: string;
  commit: string | null;
  path: string;
  adaptor: string;
  copiedAt: string;
  sha256: string;
  openapi: string | null;
  title: string | null;
  version: string | null;
}

/** The permalink a system's vendored spec is served at. */
export const specUrl = (system: string): string => `/specs/${encodeURIComponent(system)}/openapi.json`;

const SAFE_NAME = /^[a-z0-9][a-z0-9-]*$/;

/** Provenance for a system's vendored spec, or undefined when it has none. */
export function readSpecSource(system: string, systemsDir = DEFAULT_SYSTEMS_DIR): SpecSource | undefined {
  if (!SAFE_NAME.test(system)) return undefined;
  const spec = join(systemsDir, system, 'openapi.json');
  const source = join(systemsDir, system, 'openapi.source.json');
  if (!existsSync(spec) || !existsSync(source)) return undefined;
  return JSON.parse(readFileSync(source, 'utf8')) as SpecSource;
}

/** Register GET /specs/:system/openapi.json (+ GET /specs for the index). */
export function registerSpecRoutes(app: FastifyInstance, systems: string[], systemsDir = DEFAULT_SYSTEMS_DIR): void {
  // Read lazily and keep in memory: dhis2's spec is ~7 MB, so only pay for it once asked.
  const cache = new Map<string, Buffer>();
  const available = () =>
    systems
      .map((name) => ({ name, source: readSpecSource(name, systemsDir) }))
      .filter((s): s is { name: string; source: SpecSource } => Boolean(s.source));

  app.get('/specs', async () =>
    available().map(({ name, source }) => ({ system: name, url: specUrl(name), ...source }))
  );

  app.get<{ Params: { system: string } }>('/specs/:system/openapi.json', async (request, reply) => {
    const { system } = request.params;
    const source = systems.includes(system) ? readSpecSource(system, systemsDir) : undefined;
    if (!source) {
      reply.code(404);
      return { error: 'not_found', message: `no vendored OpenAPI spec for "${system}"` };
    }
    const etag = `"${source.sha256}"`;
    reply
      .header('etag', etag)
      .header('cache-control', 'public, max-age=3600')
      .header('access-control-allow-origin', '*')
      .type('application/json; charset=utf-8');
    if (request.headers['if-none-match'] === etag) {
      reply.code(304);
      return reply.send();
    }
    let body = cache.get(system);
    if (!body) {
      body = readFileSync(join(systemsDir, system, 'openapi.json'));
      cache.set(system, body);
    }
    return reply.send(body);
  });
}
