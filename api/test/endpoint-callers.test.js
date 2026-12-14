// The inventory's caller fields name files in this repo; a renamed or deleted caller must not
// linger there. frontend/src/lib/nudge-check.js was removed with the native shells while both
// docs/api/endpoints.json and FRONTEND-INTEGRATION-CONTRACT.md still named it.
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { test } from 'node:test';

const read = (path) => readFileSync(new URL(`../../${path}`, import.meta.url), 'utf8');
// A repo path ending in .js/.jsx, with an optional :line and anything after (parens, prose).
const callerPath = (s) => {
  const m = /^(frontend\/[A-Za-z0-9/_.-]+\.jsx?)(?::\d+)?(?:\s|\(|$)/.exec(s.trim());
  return m ? m[1] : null;
};

test('every web_client_caller in endpoints.json is a file in the repo', () => {
  const missing = [];
  for (const e of JSON.parse(read('docs/api/endpoints.json')).endpoints) {
    for (const c of e.web_client_callers || []) {
      const p = callerPath(c);
      if (p && !existsSync(new URL(`../../${p}`, import.meta.url))) missing.push(`${e.method} ${e.path}: ${c}`);
    }
  }
  assert.deepEqual(missing, []);
});

test('every Web client in FRONTEND-INTEGRATION-CONTRACT.md is a file in the repo', () => {
  const missing = [];
  for (const line of read('docs/api/FRONTEND-INTEGRATION-CONTRACT.md').split('\n')) {
    if (!line.startsWith('- Web client:')) continue;
    for (const m of line.matchAll(/frontend\/[A-Za-z0-9/_.-]+\.jsx?(?![A-Za-z0-9_.-])/g)) {
      const p = m[0].replace(/:\d+$/, '');
      if (!existsSync(new URL(`../../${p}`, import.meta.url))) missing.push(`${line.trim()}`);
    }
  }
  assert.deepEqual(missing, []);
});
