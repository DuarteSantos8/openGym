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

/* Review finding H1 asked for one more property than the two checks above: no file may still
   describe the static Vercel rewrite as the thing that sets X-Proxy-Secret. That wording is what
   sent operators to put the secret in a committed vercel.json in the first place, so every place
   that documents the variable has to name a reviewed server-side proxy that injects it from its
   runtime environment instead, and point at CLOUD-SERVER.md. A reworded variant of the old
   sentence must not slip past a single phrase check, so the assertions pin what each file says,
   not only one phrase it has to avoid. */
test('every file that documents TRUST_PROXY_SECRET points at the runbook and never at the static rewrite', () => {
  for (const file of ['.env.example', 'api/openapi.yaml', 'website/api.html', 'api/client-address.js']) {
    const text = readRepo(file);
    assert.match(text, /TRUST_PROXY_SECRET/, `${file} documents TRUST_PROXY_SECRET`);
    assert.match(text, /CLOUD-SERVER\.md/, `${file} points at docs/next/CLOUD-SERVER.md`);
    assert.doesNotMatch(text, /sets this secret in X-Proxy-Secret/i, `${file} no longer tells operators to put the secret in the rewrite`);
    assert.doesNotMatch(text, /\(the Vercel\s+rewrite\)/i, `${file} no longer names the static rewrite as the injector`);
    assert.doesNotMatch(text, /such as the Vercel rewrite/i, `${file} no longer names the static rewrite as the injector`);
    assert.doesNotMatch(text, /set by the rewrite/i, `${file} no longer describes the secret as set by a rewrite`);
  }
});
