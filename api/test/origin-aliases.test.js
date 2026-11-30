/* ORIGIN_ALIASES: the other addresses this same app is served at while it moves to a new one
   (a cutover from a preview host to the production domain). A browser session already held on
   such an address keeps writing; nothing else changes. The parsing is strict, because a loose
   entry here would be a hole in the origin check: exact origins only, https (http only for
   localhost), no paths, no wildcards, never ORIGIN itself. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseOriginAliases } from '../origin-aliases.js';

const ORIGIN = 'https://gym.example.com';

test('unset or empty is no aliases and no problems', () => {
  assert.deepEqual(parseOriginAliases(undefined, ORIGIN), { origins: [], problems: [] });
  assert.deepEqual(parseOriginAliases('  ', ORIGIN), { origins: [], problems: [] });
});

test('exact https origins are kept, a trailing slash and the case of the host normalised', () => {
  const r = parseOriginAliases('https://old.example.app/, https://Preview.Example.app', ORIGIN);
  assert.deepEqual(r.origins, ['https://old.example.app', 'https://preview.example.app']);
  assert.deepEqual(r.problems, []);
});

test('an explicit port is part of the origin', () => {
  assert.deepEqual(parseOriginAliases('https://old.example.app:8443', ORIGIN).origins, ['https://old.example.app:8443']);
});

test('http is refused except for localhost', () => {
  const r = parseOriginAliases('http://old.example.app, http://localhost:5173, http://127.0.0.1:8080', ORIGIN);
  assert.deepEqual(r.origins, ['http://localhost:5173', 'http://127.0.0.1:8080']);
  assert.equal(r.problems.length, 1);
  assert.match(r.problems[0], /http:\/\/old\.example\.app/);
});

test('wildcards, paths, queries, credentials, other schemes and junk are refused, each named', () => {
  const bad = ['*', 'https://*.example.app', 'https://old.example.app/app', 'https://old.example.app?x=1',
    'https://old.example.app/#x', 'https://u:p@old.example.app', 'null', 'capacitor://localhost', 'file:///x', 'old.example.app'];
  const r = parseOriginAliases(bad.join(','), ORIGIN);
  assert.deepEqual(r.origins, []);
  assert.equal(r.problems.length, bad.length);
});

test('ORIGIN itself and repeats are dropped quietly', () => {
  const r = parseOriginAliases('https://gym.example.com/, https://old.example.app, https://old.example.app', ORIGIN);
  assert.deepEqual(r.origins, ['https://old.example.app']);
  assert.deepEqual(r.problems, []);
});

test('the answer is frozen', () => {
  const r = parseOriginAliases('https://old.example.app', ORIGIN);
  assert.throws(() => r.origins.push('https://evil.test'));
});
