/* token-activity.js on its own: what each token did to the profile, per profile, outside the
   synced document, capped by count and by age, folded when a token keeps being refused, and gone
   with the account. The routes are in server-token-settings.test.js. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createTokenActivity, toolName, activityKey, ACTIVITY_MAX, ACTIVITY_DAYS, ACTIVITY_KEYS_MAX, ACTIVITY_REFUSED_MAX } from '../token-activity.js';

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
  // Security review M1: a different refusal folds into the same line too (its code and key are
  // the latest); only a refusal more than ten minutes after the last one starts a new line.
  log.record('u1', { ev: 'refused', token: tok, code: 'scope', tool: 'update_settings' });
  assert.equal(log.list('u1').entries.length, 2);
  assert.equal(log.list('u1').entries[0].n, 51);
  assert.equal(log.list('u1').entries[0].code, 'scope');
  clock += 11 * 60000;
  log.record('u1', { ev: 'refused', token: tok, code: 'scope', tool: 'update_settings' });
  assert.equal(log.list('u1').entries.length, 3);
});

// Security review M1 + L2: a token could change the key or the X-OpenGym-Tool label on every
// refused write and so push its own writes out of the 500 lines, at a synchronous disk write each.
test('600 refusals with changing keys, tools and codes keep the write and make one line, written to disk rarely', t => {
  let clock = 1000;
  const dir = tmp(t);
  const log = createTokenActivity({ dir, now: () => clock });
  const file = path.join(dir, 'u1.json');
  const onDisk = () => JSON.parse(fs.readFileSync(file, 'utf8')).log;
  log.record('u1', { ev: 'write', token: tok, tool: 'update_settings', keys: ['restSec'] });
  const tools = ['a', 'b', 'aa', 'update_settings', 'set_module', 'log_workout'];
  let writesToDisk = 0;
  let last = fs.statSync(file).mtimeMs + ':' + fs.readFileSync(file, 'utf8').length;
  for (let i = 0; i < 600; i++) {
    clock += 50;   // 30 seconds in all: inside one fold and one save interval
    log.record('u1', { ev: 'refused', token: tok, code: i % 3 ? 'bad-setting' : 'scope', key: 'x' + i, tool: tools[i % tools.length] });
    const now = fs.readFileSync(file, 'utf8');
    const stamp = fs.statSync(file).mtimeMs + ':' + now.length + ':' + now;
    if (stamp !== last) { writesToDisk++; last = stamp; }
  }
  const { entries } = log.list('u1', { limit: 200 });
  assert.ok(entries.some(e => e.ev === 'write' && e.keys[0] === 'restSec'), 'the write is still there');
  assert.ok(entries.length <= 3, `a handful of lines, not ${entries.length}`);
  const r = entries.find(e => e.ev === 'refused');
  assert.equal(r.n, 600);
  assert.equal(r.key, 'x599', 'the latest key');
  assert.equal(r.code, 'bad-setting', 'the latest code');
  assert.ok(writesToDisk <= 2, `the folded count is saved at most about once a minute, not ${writesToDisk} times`);
  // The count in memory is what the route lists; flush() (and the timer) saves it.
  log.flush();
  assert.equal(onDisk().find(e => e.ev === 'refused').n, 600);
  // A refusal a minute after the last save is saved at once.
  clock += 61000;
  log.record('u1', { ev: 'refused', token: tok, code: 'scope', key: 'y' });
  assert.equal(onDisk().find(e => e.ev === 'refused').n, 601);
  // A write, a create or a revoke is saved at once, with the count as it stands.
  clock += 1000;
  log.record('u1', { ev: 'refused', token: tok, code: 'scope', key: 'z' });
  log.record('u1', { ev: 'revoke', token: tok });
  assert.equal(onDisk().find(e => e.ev === 'refused').n, 602);
  assert.equal(onDisk().at(-1).ev, 'revoke');
});

test('refusals have their own small cap, and the log drops refusals before any write, create or revoke', t => {
  assert.ok(ACTIVITY_REFUSED_MAX >= 10 && ACTIVITY_REFUSED_MAX <= 100);
  let clock = 1000;
  const log = createTokenActivity({ dir: tmp(t), maxEntries: 6, refusedMax: 3, now: () => clock });
  for (let i = 0; i < 4; i++) { clock += 1000; log.record('u1', { ev: 'write', token: tok, keys: ['k' + i] }); }
  // Ten tokens refused once each: never more than three refusal lines, the newest.
  for (let i = 0; i < 10; i++) { clock += 1000; log.record('u1', { ev: 'refused', token: { id: 't_' + i, name: 'T' + i }, code: 'scope' }); }
  let entries = log.list('u1', { limit: 50 }).entries;
  assert.deepEqual(entries.filter(e => e.ev === 'refused').map(e => e.tokenId), ['t_9', 't_8']);
  assert.deepEqual(entries.filter(e => e.ev === 'write').map(e => e.keys[0]), ['k3', 'k2', 'k1', 'k0'], 'every write stays');
  // Past the whole cap, the refusals go first.
  clock += 1000; log.record('u1', { ev: 'create', token: { id: 't_new', name: 'New' }, scopes: { workouts: 'view' } });
  entries = log.list('u1', { limit: 50 }).entries;
  assert.equal(entries.length, 6);
  assert.deepEqual(entries.map(e => e.ev), ['create', 'refused', 'write', 'write', 'write', 'write']);
});

// Security review L3: a refused key is whatever the token sent. Only a plain key is kept.
test('a key is recorded only when it is a plain key; anything else is (other)', t => {
  assert.equal(activityKey('restSec'), 'restSec');
  assert.equal(activityKey('a_b_9'), 'a_b_9');
  for (const bad of ['rest\u202esec', 'drop table', 'k'.repeat(41), '', 'ü', 'a\nb', '__proto__x-', 7, null]) {
    assert.equal(activityKey(bad), '(other)', JSON.stringify(bad));
  }
  const log = createTokenActivity({ dir: tmp(t) });
  const r = log.record('u1', { ev: 'refused', token: tok, code: 'bad-setting', key: 'unit\u202e<b>' });
  assert.equal(r.key, '(other)');
  const w = log.record('u1', { ev: 'write', token: tok, keys: ['restSec', 'evil\u2066key'] });
  assert.deepEqual(w.keys, ['restSec', '(other)']);
  // The tool label was already a plain name or nothing.
  assert.equal(log.record('u1', { ev: 'write', token: tok, tool: 'Upd\u202eate', keys: ['restSec'] }).tool, undefined);
});

// Security review L4: paging by time skipped lines that share the last line's millisecond.
test('paging never skips lines of the same millisecond: by the `next` cursor, and by the old time', t => {
  let clock = 5;
  const log = createTokenActivity({ dir: tmp(t), now: () => clock });
  for (let i = 0; i < 7; i++) { if (i === 3) clock = 6; log.record('u1', { ev: 'write', token: tok, keys: ['k' + i] }); }
  const want = ['k6', 'k5', 'k4', 'k3', 'k2', 'k1', 'k0'];
  // By the cursor: every line once, newest first. Only a first page may run past the limit, to the
  // end of the millisecond it would stop in (so that a client paging by time loses nothing).
  const seen = [];
  let page = log.list('u1', { limit: 2 });
  assert.deepEqual(page.entries.map(e => e.keys[0]), ['k6', 'k5', 'k4', 'k3'], 'the whole millisecond 6');
  for (let guard = 0; guard < 10; guard++) {
    seen.push(...page.entries.map(e => e.keys[0]));
    if (!page.next) break;
    assert.equal(typeof page.next, 'string');
    page = log.list('u1', { limit: 2, before: page.next });
    assert.ok(page.entries.length <= 2, 'a page after a cursor keeps the limit');
  }
  assert.deepEqual(seen, want);
  // By the old `before` (a time): nothing left behind either.
  const byTime = [];
  let p = log.list('u1', { limit: 2 });
  for (let guard = 0; guard < 10; guard++) {
    byTime.push(...p.entries.map(e => e.keys[0]));
    if (p.nextBefore == null) break;
    assert.equal(typeof p.nextBefore, 'number');
    p = log.list('u1', { limit: 2, before: p.nextBefore });
  }
  assert.deepEqual(byTime, want);
  // A cursor whose line moved or went still never skips: everything up to its time comes back.
  assert.deepEqual(log.list('u1', { limit: 50, before: '5.a_missing00' }).entries.map(e => e.keys[0]), ['k2', 'k1', 'k0']);
  assert.deepEqual(log.list('u1', { limit: 50, before: '6.a_missing00' }).entries.length, 7);
});

// Info I1: the in-memory copy of each profile's log was kept for the life of the process.
test('only the most recently used logs stay in memory; one dropped is read back from disk, its count saved first', t => {
  let clock = 1000;
  const dir = tmp(t);
  const log = createTokenActivity({ dir, cacheMax: 2, now: () => clock });
  log.record('u1', { ev: 'write', token: tok, keys: ['restSec'] });
  clock += 1000; log.record('u1', { ev: 'refused', token: tok, code: 'scope' });
  clock += 1000; log.record('u1', { ev: 'refused', token: tok, code: 'scope' });   // folded, not yet saved
  log.record('u2', { ev: 'write', token: tok, keys: ['theme'] });
  log.record('u3', { ev: 'write', token: tok, keys: ['lang'] });
  assert.ok(log.cached() <= 2);
  const disk = JSON.parse(fs.readFileSync(path.join(dir, 'u1.json'), 'utf8')).log;
  assert.equal(disk.find(e => e.ev === 'refused').n, 2, 'saved when it left memory');
  assert.equal(log.list('u1').entries.find(e => e.ev === 'refused').n, 2, 'and read back');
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

test('remove: a log that will not go is thrown, not swallowed', t => {
  const dir = tmp(t);
  const log = createTokenActivity({ dir });
  log.record('u1', { ev: 'write', token: tok, keys: ['restSec'] });
  const file = path.join(dir, 'u1.json');
  // A directory cannot be unlinked, on any platform.
  fs.rmSync(file);
  fs.mkdirSync(file);
  assert.throws(() => log.remove('u1'), e => e.code !== 'ENOENT');
  assert.equal(fs.existsSync(file), true, 'it is still there, and the delete was told');
  // One that was never written is not a failure.
  assert.doesNotThrow(() => log.remove('u2'));
});

// Codex review on #287: the deferred fold timer called save() with no catch; mkdirSync / atomicWrite
// throwing there would kill the API process. Catch and keep serving from memory.
test('a deferred activity-log save that cannot write does not throw out of the timer', async t => {
  let clock = 1000;
  const dir = tmp(t);
  const log = createTokenActivity({ dir, saveMs: 30, now: () => clock });
  log.record('u1', { ev: 'write', token: tok, keys: ['restSec'] });
  clock += 1000;
  log.record('u1', { ev: 'refused', token: tok, code: 'scope', key: 'unit' });
  // Fold again inside the defer window so the timer (not an immediate save) owns the next write.
  clock += 5;
  log.record('u1', { ev: 'refused', token: tok, code: 'bad-setting', key: 'theme' });
  assert.equal(log.list('u1').entries.find(e => e.ev === 'refused').n, 2);
  // Make the folder unwritable after the first save so the timer's mkdir/atomicWrite fail.
  fs.chmodSync(dir, 0o500);
  try {
    await new Promise(r => setTimeout(r, 80));
    // Still listable from memory; the process did not die on the timer.
    assert.equal(log.list('u1').entries.find(e => e.ev === 'refused').n, 2);
    assert.equal(log.list('u1').entries.find(e => e.ev === 'write').keys[0], 'restSec');
  } finally {
    fs.chmodSync(dir, 0o700);
  }
});
