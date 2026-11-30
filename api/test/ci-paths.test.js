// The `changes` job in .github/workflows/test.yml decides which jobs run. The API job runs every
// api/test file, and some of them check files outside api/: the Supabase handlers and migration
// versions (cloud-functions.test.js imports supabase/tests), the frontend contract and cutover
// runbook (endpoint-inventory), the proxy runbook (proxy-secret-deployment), the Kubernetes and
// Render manifests, and more. A pull request that touches only such a file must still run the API
// job. It used not to: renaming a migration or editing a runbook ran no check at all.
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { test } from 'node:test';

const root = new URL('../../', import.meta.url);
const read = (path) => readFileSync(new URL(path, root), 'utf8');

// The patterns listed under one filter name of the paths-filter step.
function filter(workflow, name) {
  const lines = workflow.split('\n');
  const at = lines.findIndex((l) => l.trim() === `${name}:` && /^ {12}\S/.test(l));
  assert.ok(at >= 0, `filter ${name} exists`);
  const out = [];
  for (const l of lines.slice(at + 1)) {
    if (/^ {12}\S/.test(l) || !l.trim()) break;
    const m = /^ {14}- '([^']+)'/.exec(l);
    if (m) out.push(m[1]);
  }
  return out;
}

// paths-filter globs as used in test.yml: `**` crosses directories, `*` stays inside one.
const glob = (p) => new RegExp(`^${p.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*\*/g, '\0').replace(/\*/g, '[^/]*').replace(/\0/g, '.*')}$`);
const coveredBy = (patterns) => (path) => patterns.some((p) => glob(p).test(path));

// Repo files outside api/ that an api/test file names in a string literal and that exist. A
// literal is taken from the repository root (`../../x` and `path.join(ROOT, 'a', 'b')` included);
// one `../` from api/test is api/ itself. Directories are skipped: a bare word such as 'web/' or
// 'routines/' is usually a route or a prefix, not a read.
function namedFiles() {
  const top = new Set(readdirSync(root).filter((f) => !['api', '.git', 'node_modules'].includes(f)));
  const found = new Map();
  for (const name of readdirSync(new URL('api/test/', root)).filter((f) => f.endsWith('.test.js'))) {
    const src = read(`api/test/${name}`);
    const literals = [...src.matchAll(/'([^'\n]+)'|"([^"\n]+)"|`([^`$\n]+)`/g)].map((m) => m[1] ?? m[2] ?? m[3]);
    const joins = [...src.matchAll(/join\(([^)]*)\)/g)].map((m) => [...m[1].matchAll(/'([^']+)'/g)].map((x) => x[1]).join('/'));
    for (const raw of [...literals, ...joins]) {
      if (/^\.\.\/(?!\.\.\/)/.test(raw)) continue;
      const path = raw.replace(/^(\.\.\/)+/, '').replace(/^\.\//, '');
      if (!path || /\s/.test(path) || !top.has(path.split('/')[0]) || IGNORE.has(path)) continue;
      const at = new URL(path, root);
      if (!existsSync(at) || statSync(at).isDirectory()) continue;
      found.set(path, [...(found.get(path) || []), name]);
    }
  }
  return found;
}

// Literals that name a repo-root file but are not reads of it: dockerfile-copies.test.js parses
// a made-up Dockerfile that copies `package.json`.
const IGNORE = new Set(['package.json']);
// Reads built from a template, which no literal names in full.
const TEMPLATED = { 'food-lookup.test.js': 'docs/superpowers/evidence/EP-05/fixtures/off-3017620422003.json' };

test('the API job runs for a change to any file outside api/ that an API test reads', () => {
  const api = filter(read('.github/workflows/test.yml'), 'api');
  assert.ok(api.includes('api/**'), 'the filter parser found the api patterns');
  const files = namedFiles();
  // The scan must keep finding what it is known to find, or a change to how tests name files
  // would let it pass with nothing to check.
  for (const known of ['docs/deployment/CUTOVER.md', 'docs/next/CLOUD-SERVER.md', 'helm/values.yaml', 'render.yaml', 'supabase/tests/migrations.test.mjs']) {
    assert.ok(files.has(known), `the scan finds ${known}`);
  }
  for (const [name, path] of Object.entries(TEMPLATED)) {
    assert.ok(existsSync(new URL(path, root)), `${path} exists`);
    assert.match(read(`api/test/${name}`), new RegExp(path.split('/').slice(0, -1).join('/').replace(/[.]/g, '\\.')), `${name} reads under ${path}`);
    files.set(path, [name]);
  }
  const covered = coveredBy(api);
  const uncovered = [...files].filter(([path]) => !covered(path)).map(([path, by]) => `${path} (${by.join(', ')})`);
  assert.deepEqual(uncovered, []);
});

test('a change under supabase/ runs the API job', () => {
  const covered = coveredBy(filter(read('.github/workflows/test.yml'), 'api'));
  for (const path of ['supabase/migrations/20261123013131_profiles.sql', 'supabase/functions/_shared/handlers.js']) {
    assert.ok(covered(path), `${path} runs the API job`);
  }
});
