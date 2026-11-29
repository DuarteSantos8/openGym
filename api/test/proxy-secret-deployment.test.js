import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

const readRepo = (path) => readFileSync(new URL(`../../${path}`, import.meta.url), 'utf8');

test('Vercel config does not carry the trusted proxy secret header', () => {
  assert.doesNotMatch(readRepo('frontend/vercel.json'), /x-proxy-secret/i);
});

test('hosted deployment instructions forbid committing the proxy secret or using a static transform', () => {
  const runbook = readRepo('docs/next/CLOUD-SERVER.md');
  assert.doesNotMatch(runbook, /plus a Vercel `routes` transform/i);
  assert.match(runbook, /must never be committed/i);
});
