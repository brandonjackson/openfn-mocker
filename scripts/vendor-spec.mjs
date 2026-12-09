// Copy an adaptor's openapi.json from openfn-api-specs into
// src/systems/<system>/openapi.json and record where it came from in
// src/systems/<system>/openapi.source.json. The mock serves the copy at the
// permalink /specs/<system>/openapi.json (src/specs.ts).
//
//   node scripts/vendor-spec.mjs <system> [--adaptor=<name>] [--from=<path to openfn-api-specs checkout>]
//
// --from defaults to node_modules/openfn-api-specs (the dev dependency).
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { copyFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

const [system, ...rest] = process.argv.slice(2);
if (!system) {
  console.error('usage: node scripts/vendor-spec.mjs <system> [--adaptor=<name>] [--from=<dir>]');
  process.exit(1);
}
const opt = (k) => rest.find((a) => a.startsWith(`--${k}=`))?.slice(k.length + 3);
const adaptor = opt('adaptor') ?? system;
const from = resolve(opt('from') ?? 'node_modules/openfn-api-specs');
const rel = `specs/adaptors/${adaptor}/openapi.json`;
const src = join(from, rel);
if (!existsSync(src)) throw new Error(`no spec at ${src}`);
const dir = join('src/systems', system);
if (!existsSync(dir)) throw new Error(`no system at ${dir}`);

let commit = null;
try {
  // Only when `from` is itself a checkout. An installed package has no .git, and
  // `git -C` would walk up and report this repo's own HEAD instead.
  if (!existsSync(join(from, '.git'))) throw new Error('not a checkout');
  commit = execFileSync('git', ['-C', from, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
} catch {
  // Installed package: the commit pnpm resolved it to, from the lockfile.
  try {
    const lock = readFileSync('pnpm-lock.yaml', 'utf8');
    commit = /openfn-api-specs\/tar\.gz\/([0-9a-f]{40})/.exec(lock)?.[1] ?? null;
  } catch {}
}

copyFileSync(src, join(dir, 'openapi.json'));
const bytes = readFileSync(join(dir, 'openapi.json'));
const doc = JSON.parse(bytes.toString('utf8'));
const source = {
  repo: 'brandonjackson/openfn-api-specs',
  commit,
  path: rel,
  adaptor,
  copiedAt: new Date().toISOString().slice(0, 10),
  sha256: createHash('sha256').update(bytes).digest('hex'),
  openapi: doc.openapi ?? doc.swagger ?? null,
  title: doc.info?.title ?? null,
  version: doc.info?.version ?? null,
};
writeFileSync(join(dir, 'openapi.source.json'), JSON.stringify(source, null, 2) + '\n');
console.log(`vendored ${rel} → ${dir}/openapi.json (${bytes.length} bytes, ${commit ?? 'unknown commit'})`);
