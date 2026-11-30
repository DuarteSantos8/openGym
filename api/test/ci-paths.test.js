// The `changes` job in .github/workflows/test.yml decides which jobs run. The API job is the only one
// that runs the Supabase checks (api/test/cloud-functions.test.js imports supabase/tests: the Edge
// Function handlers and the migration versions the hosted project recorded), so a pull request that
// touches only supabase/ must still run it. It used not to: renaming a migration ran no check at all.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

const read = (path) => readFileSync(new URL(`../../${path}`, import.meta.url), 'utf8');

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

test('the API job runs for a change under supabase/, whose tests it imports', () => {
  const imports = [...read('api/test/cloud-functions.test.js').matchAll(/import '\.\.\/\.\.\/(supabase\/[^']+)'/g)].map((m) => m[1]);
  assert.ok(imports.length >= 3, 'cloud-functions.test.js imports the supabase tests');
  const api = filter(read('.github/workflows/test.yml'), 'api');
  assert.ok(api.includes('api/**'), 'the filter parser found the api patterns');
  for (const path of ['supabase/migrations/20261123013131_profiles.sql', 'supabase/functions/_shared/handlers.js', ...imports]) {
    const covered = api.some((p) => p.endsWith('/**') ? path.startsWith(p.slice(0, -2)) : p === path);
    assert.ok(covered, `${path} runs the API job`);
  }
});

// The same holds for the documents an API test reads through its repo-root `read` helper
// (endpoint-inventory.test.js checks the frontend contract and the cutover runbook): editing only
// such a document must run the test that checks it.
test('the API job runs for a change to any document an API test checks', () => {
  const api = filter(read('.github/workflows/test.yml'), 'api');
  const helper = /const read = \(path\) => readFileSync\(new URL\(`\.\.\/\.\.\/\$\{path\}`, import\.meta\.url\), 'utf8'\);/;
  const uncovered = [];
  for (const name of ['endpoint-inventory.test.js', 'ci-paths.test.js']) {
    const src = read(`api/test/${name}`);
    assert.match(src, helper, `${name} reads from the repository root`);
    for (const [, path] of src.matchAll(/\bread\('([^']+)'\)/g)) {
      if (!api.some((p) => p.endsWith('/**') ? path.startsWith(p.slice(0, -2)) : p === path)) uncovered.push(`${name}: ${path}`);
    }
  }
  assert.deepEqual(uncovered, []);
});
