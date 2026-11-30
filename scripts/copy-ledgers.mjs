// Copy each system's conformance ledger (src/systems/<name>/conformance.json)
// next to its compiled plugin in dist/, so the /status page can read them at
// runtime, plus any vendored openapi.json (+ openapi.source.json). tsc only emits JSON it sees imported, and these are read from disk.
import { copyFileSync, existsSync, mkdirSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

const src = 'src/systems';
let n = 0;
let specs = 0;
for (const name of readdirSync(src)) {
  const from = join(src, name, 'conformance.json');
  if (existsSync(from)) {
    mkdirSync(join('dist/systems', name), { recursive: true });
    copyFileSync(from, join('dist/systems', name, 'conformance.json'));
    n++;
  }
  // Vendored OpenAPI spec + its provenance, served at /specs/<name>/openapi.json (src/specs.ts).
  if (existsSync(join(src, name, 'openapi.json'))) {
    mkdirSync(join('dist/systems', name), { recursive: true });
    for (const f of ['openapi.json', 'openapi.source.json']) copyFileSync(join(src, name, f), join('dist/systems', name, f));
    specs++;
  }
}
console.log(`copied ${n} conformance ledger(s) and ${specs} OpenAPI spec(s) to dist/systems`);
