/* token-activity.js on its own: what each token did to the profile, per profile, outside the
   synced document, capped by count and by age, folded when a token keeps being refused, and gone
   with the account. The routes are in server-token-settings.test.js. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createTokenActivity, toolName, ACTIVITY_MAX, ACTIVITY_DAYS, ACTIVITY_KEYS_MAX } from '../token-activity.js';

const DAY = 86400000;
const tmp = t => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'gym-activity-')); t.after(() => fs.rmSync(d, { recursive: true, force: true })); return d; };
const tok = { id: 't_aaaaaaaaaaaa', name: 'Claude (connector)', connector: { assistant: 'claude' } };

test('defaults: 500 entries, 90 days, 20 keys', () => {
  assert.equal(ACTIVITY_MAX, 500);
  assert.equal(ACTIVITY_DAYS, 90);
  assert.equal(ACTIVITY_KEYS_MAX, 20);
});

test('a write is recorded with its token, assistant, tool, categories, keys and counts; newest first', t => {
  let clock = 1000;
  const log = createTokenActivity({ dir: tmp(t), now: () => clock });
  log.record('u1', { ev: 'create', token: tok, scopes: { workouts: 'view', settings: 'apply', plans: 'off' } });
  clock = 2000;
  const e = log.record('u1', { ev: 'write', token: tok, tool: 'update_settings', categories: ['settings'], keys: ['restSec', 'theme'], counts: { workouts: { before: 1, after: 2 } } });
  assert.match(e.id, /^a_/);
  assert.deepEqual({ ...e, id: undefined }, { id: undefined, ts: 2000, ev: 'write', tokenId: tok.id, tokenName: tok.name, assistant: 'claude', tool: 'update_settings', categories: ['settings'], keys: ['restSec', 'theme'], counts: { workouts: { before: 1, after: 2 } } });
  const { entries, nextBefore } = log.list('u1');
  assert.equal(entries.length, 2);
  assert.equal(entries[0].ev, 'write', 'newest first');
  assert.deepEqual(entries[1].scopes, { workouts: 'view', settings: 'apply' }, 'only what it holds');
  assert.equal(nextBefore, null);
  assert.deepEqual(log.list('u2').entries, [], 'another profile has its own log');
});

test('the tool label is a plain tool name or nothing; keys are capped at 20', t => {
  assert.equal(toolName('log_workout'), 'log_workout');
  for (const bad of ['Log_Workout', 'drop table', 'a'.repeat(41), '', null, 7, 'x-y', 'ünicode']) assert.equal(toolName(bad), undefined, String(bad));
  const log = createTokenActivity({ dir: tmp(t) });
  const e = log.record('u1', { ev: 'write', token: tok, tool: 'not a tool', keys: Array.from({ length: 30 }, (_, i) => 'k' + i) });
  assert.equal('tool' in e, false);
  assert.equal(e.keys.length, 20);
  assert.equal(e.more, 10, 'how many keys were left out');
});

test('filtered by token, paged by `before`, limited', t => {
  let clock = 0;
  const log = createTokenActivity({ dir: tmp(t), now: () => ++clock });
  const other = { id: 't_bbbbbbbbbbbb', name: 'Script' };
  for (let i = 0; i < 5; i++) log.record('u1', { ev: 'write', token: i % 2 ? other : tok, keys: ['restSec'] });
  assert.deepEqual(log.list('u1', { id: other.id }).entries.map(e => e.ts), [4, 2]);
  const first = log.list('u1', { limit: 2 });
  assert.deepEqual(first.entries.map(e => e.ts), [5, 4]);
  assert.equal(first.nextBefore, 4);
  assert.deepEqual(log.list('u1', { limit: 2, before: first.nextBefore }).entries.map(e => e.ts), [3, 2]);
});

test('retention: never more than the cap, nothing older than the days kept', t => {
  let clock = 10 * DAY;
  const dir = tmp(t);
  const log = createTokenActivity({ dir, maxEntries: 5, keepDays: 3, now: () => clock });
  for (let i = 0; i < 8; i++) log.record('u1', { ev: 'write', token: tok, keys: ['k' + i] });
  assert.deepEqual(log.list('u1', { limit: 50 }).entries.map(e => e.keys[0]), ['k7', 'k6', 'k5', 'k4', 'k3']);
  clock += 4 * DAY;
  log.record('u1', { ev: 'revoke', token: tok });
  const left = log.list('u1', { limit: 50 }).entries;
  assert.deepEqual(left.map(e => e.ev), ['revoke'], 'the four-day-old entries went');
  // Read back from the file by a fresh instance: the cap and the age hold on disk too.
  const again = createTokenActivity({ dir, maxEntries: 5, keepDays: 3, now: () => clock });
  assert.equal(again.list('u1').entries.length, 1);
});

test('a token refused again and again folds into one line, so it cannot push the rest out', t => {
  let clock = 1000;
  const log = createTokenActivity({ dir: tmp(t), maxEntries: 5, now: () => clock });
  log.record('u1', { ev: 'write', token: tok, keys: ['restSec'] });
  for (let i = 0; i < 50; i++) { clock += 1000; log.record('u1', { ev: 'refused', token: tok, code: 'bad-setting', key: 'unit', tool: 'update_settings' }); }
  const { entries } = log.list('u1');
  assert.equal(entries.length, 2);
  assert.equal(entries[0].n, 50);
  assert.equal(entries[0].ts, clock, 'the time of the latest');
  assert.equal(entries[1].ev, 'write');
  // A different refusal, or the same one ten minutes later, is a line of its own.
  log.record('u1', { ev: 'refused', token: tok, code: 'scope', tool: 'update_settings' });
  clock += 11 * 60000;
  log.record('u1', { ev: 'refused', token: tok, code: 'scope', tool: 'update_settings' });
  assert.equal(log.list('u1').entries.length, 4);
});

test('remove: the account goes, its log with it; an odd uid never reaches outside the folder', t => {
  const dir = tmp(t);
  const log = createTokenActivity({ dir });
  log.record('u1', { ev: 'write', token: tok, keys: ['restSec'] });
  assert.ok(fs.existsSync(path.join(dir, 'u1.json')));
  log.remove('u1');
  assert.equal(fs.existsSync(path.join(dir, 'u1.json')), false);
  assert.deepEqual(log.list('u1').entries, []);
  log.record('../evil', { ev: 'write', token: tok });
  assert.ok(fs.existsSync(path.join(dir, 'evil.json')));
});
