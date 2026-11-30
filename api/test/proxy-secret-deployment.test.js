import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';

const repoRoot = fileURLToPath(new URL('../../', import.meta.url));
const readRepo = (path) => readFileSync(new URL(`../../${path}`, import.meta.url), 'utf8');

// The repository's files, from git when this is a checkout. A container build or a CI image
// without git (GitLab's node:*-alpine job) has no `git ls-files`, so walk the tree instead and
// keep the check running there rather than skipping it.
const WALK_SKIP = new Set(['.git', 'node_modules', 'dist', 'dist-demo', 'dist-cloud', 'build',
  'coverage', 'e2e-results', 'e2e-report', 'Pods', '.gradle']);
function repoFiles(git = 'git') {
  try {
    // Run at the repository root with --full-name: git ls-files scopes itself to the working
    // directory, so from api/test/ it would only ever see api/test/.
    return execFileSync(git, ['ls-files', '--full-name'],
      { cwd: repoRoot, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim().split('\n');
  } catch {
    const files = [];
    const walk = (dir) => {
      for (const entry of readdirSync(join(repoRoot, dir), { withFileTypes: true })) {
        if (WALK_SKIP.has(entry.name)) continue;
        const path = dir ? `${dir}/${entry.name}` : entry.name;
        if (entry.isDirectory()) walk(path);
        else if (entry.isFile()) files.push(path);
      }
    };
    walk('');
    return files;
  }
}

test('without git the file list still covers every text file git tracks', () => {
  const walked = new Set(repoFiles('git-is-not-installed-here'));
  for (const file of ['.env.example', 'api/openapi.yaml', 'website/api.html', 'api/client-address.js', 'docs/next/CLOUD-SERVER.md']) {
    assert.ok(walked.has(file), `the walk finds ${file}`);
  }
  // In a checkout, compare with git itself: the walk may list more (untracked files), never less.
  if (existsSync(join(repoRoot, '.git'))) {
    const isText = f => /\.(md|txt|js|mjs|cjs|ts|json|ya?ml|html|css|sh|example)$/.test(f);
    const missing = repoFiles().filter(f => isText(f) && existsSync(join(repoRoot, f)) && !walked.has(f));
    assert.deepEqual(missing, [], 'the walk misses no tracked text file');
  }
});

test('Vercel config does not carry the trusted proxy secret header', () => {
  assert.doesNotMatch(readRepo('frontend/vercel.json'), /x-proxy-secret/i);
});

test('hosted deployment instructions forbid committing the proxy secret or using a static transform', () => {
  const runbook = readRepo('docs/next/CLOUD-SERVER.md');
  assert.doesNotMatch(runbook, /plus a Vercel `routes` transform/i);
  assert.match(runbook, /must never be committed/i);
});

/* Review finding H1: no file may describe the static Vercel rewrite as the thing that sets
   X-Proxy-Secret. That wording is what sent operators to put the secret in a committed
   vercel.json in the first place, so every place that documents the variable has to name a
   reviewed server-side proxy that injects it from its runtime environment instead, and point at
   CLOUD-SERVER.md. The file list is discovered from the repository, not fixed here: a new doc
   page or code comment that mentions the variable is covered the day it is written. A reworded
   variant of the old sentence must not slip past a single phrase check, so the assertions pin
   what each file says, not only one phrase it has to avoid. */
test('every tracked file that mentions TRUST_PROXY_SECRET points at the runbook and never at the static rewrite', () => {
  const tracked = repoFiles();
  const SELF = 'api/test/proxy-secret-deployment.test.js';
  const RUNBOOK = 'docs/next/CLOUD-SERVER.md';
  // Text files only: the repository tracks media assets too, and none of them documents anything.
  const textFiles = tracked.filter(f => /\.(md|txt|js|mjs|cjs|ts|json|ya?ml|html|css|sh|example)$/.test(f));
  const mentioning = textFiles.filter(f => f !== SELF && readRepo(f).includes('TRUST_PROXY_SECRET'));
  // The floor: these four have to keep documenting the variable.
  for (const file of ['.env.example', 'api/openapi.yaml', 'website/api.html', 'api/client-address.js']) {
    assert.ok(mentioning.includes(file), `${file} still documents TRUST_PROXY_SECRET`);
  }
  for (const file of mentioning) {
    const text = readRepo(file);
    if (file !== RUNBOOK) {
      assert.match(text, /CLOUD-SERVER\.md/, `${file} points at ${RUNBOOK}`);
    }
    assert.doesNotMatch(text, /sets this secret in X-Proxy-Secret/i, `${file} no longer tells operators to put the secret in the rewrite`);
    assert.doesNotMatch(text, /\(the Vercel\s+rewrite\)/i, `${file} no longer names the static rewrite as the injector`);
    assert.doesNotMatch(text, /such as the Vercel rewrite/i, `${file} no longer names the static rewrite as the injector`);
    assert.doesNotMatch(text, /set by the rewrite/i, `${file} no longer describes the secret as set by a rewrite`);
  }
});
