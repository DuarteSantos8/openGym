/* Bumps and comments (social/activity.js) as a store: on and off, the 200 cap, who may delete,
   a deleted profile, the text cleaning, and a file that does not read. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createActivityStore, cleanComment, MAX_COMMENTS, isWorkoutKey } from '../social/activity.js';
import { SocialError } from '../social/store.js';
import { workoutKey, recentWorkouts } from '../social/view.js';

const tmp = () => path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'social-act-')), 'social-activity.json');
const refused = (fn, code) => assert.throws(fn, e => e instanceof SocialError && e.code === code);

test('a bump on and off, once per person, kept on disk with a .bak', () => {
  const file = tmp();
  const s = createActivityStore({ file, now: () => 5 });
  assert.equal(s.bump('ben', 'w1', 'ana', true), true);
  assert.equal(s.bump('ben', 'w1', 'ana', true), false);
  s.bump('ben', 'w1', 'cat', true);
  assert.deepEqual(s.post('ben', 'w1').bumps, [{ uid: 'ana', at: 5 }, { uid: 'cat', at: 5 }]);
  assert.equal(s.bump('ben', 'w1', 'ana', false), true);
  assert.equal(s.bump('ben', 'w2', 'ana', false), false, 'off on nothing makes nothing');
  assert.equal(s.post('ben', 'w2'), null);
  const again = createActivityStore({ file });
  assert.deepEqual(again.post('ben', 'w1').bumps.map(b => b.uid), ['cat']);
  assert.ok(fs.existsSync(file + '.bak'));
});

test('comments: newest last, at most 200 a workout', () => {
  const s = createActivityStore({});
  const a = s.comment('ben', 'w1', 'ana', 'first');
  s.comment('ben', 'w1', 'cat', 'second');
  assert.match(a.id, /^cm_[A-Za-z0-9_-]{12}$/);
  assert.deepEqual(s.post('ben', 'w1').comments.map(c => c.text), ['first', 'second']);
  refused(() => s.comment('ben', 'w1', 'ana', '   '), 'empty');
  refused(() => s.comment('ben', 'w1', 'ana', 'x'.repeat(281)), 'too-long');
  for (let i = 2; i < MAX_COMMENTS; i++) s.comment('ben', 'w1', 'ana', 'n' + i);
  refused(() => s.comment('ben', 'w1', 'ana', 'one more'), 'too-many');
  assert.equal(s.post('ben', 'w1').comments.length, MAX_COMMENTS);
});

test('delete: the author or the owner, nobody else', () => {
  const s = createActivityStore({});
  const a = s.comment('ben', 'w1', 'ana', 'by Ana');
  const c = s.comment('ben', 'w1', 'cat', 'by Cat');
  refused(() => s.removeComment('ben', 'w1', a.id, 'cat'), 'not-yours');
  refused(() => s.removeComment('ben', 'w1', 'cm_nothinghere', 'ana'), 'not-found');
  s.removeComment('ben', 'w1', a.id, 'ana');
  s.removeComment('ben', 'w1', c.id, 'ben');
  assert.equal(s.post('ben', 'w1'), null, 'nothing left, no post');
});

test('forget: the profile\'s workouts and everything it left elsewhere', () => {
  const s = createActivityStore({});
  s.bump('ana', 'a1', 'ben', true);
  s.comment('ana', 'a1', 'ben', 'on Ana');
  s.bump('ben', 'b1', 'ana', true);
  s.comment('ben', 'b1', 'ana', 'by Ana');
  s.comment('ben', 'b1', 'cat', 'by Cat');
  s.bump('ben', 'b2', 'ana', true);
  s.forget('ana');
  assert.equal(s.post('ana', 'a1'), null);
  assert.deepEqual(s.post('ben', 'b1').bumps, []);
  assert.deepEqual(s.post('ben', 'b1').comments.map(c => c.uid), ['cat']);
  assert.equal(s.post('ben', 'b2'), null);
});

test('text: kept as typed, control characters out, line breaks tidied, length in characters', () => {
  assert.deepEqual(cleanComment('  <i>hi</i>  '), { text: '<i>hi</i>' });
  assert.deepEqual(cleanComment('a\r\nb\n\n\n\nc'), { text: 'a\nb\n\nc' });
  assert.deepEqual(cleanComment('a\u0000b‮c'), { text: 'a b c' });
  assert.deepEqual(cleanComment('🔥'.repeat(280)).text.length, 560);
  assert.deepEqual(cleanComment('🔥'.repeat(281)), { error: 'too-long' });
  assert.deepEqual(cleanComment(''), { error: 'empty' });
  assert.deepEqual(cleanComment(null), { error: 'empty' });
});

test('a file that does not read: set aside, the .bak used', () => {
  const file = tmp();
  const s = createActivityStore({ file });
  s.comment('ben', 'w1', 'ana', 'kept');
  fs.writeFileSync(file, '{ broken');
  const errors = [];
  const log = console.error;
  console.error = m => errors.push(m);
  try { assert.equal(createActivityStore({ file }).post('ben', 'w1').comments[0].text, 'kept'); } finally { console.error = log; }
  assert.equal(errors.length, 1);
  assert.ok(fs.readdirSync(path.dirname(file)).some(f => f.includes('.unreadable-')));
});

test('workout keys: the workout\'s own id, or a hash made on the server, the same every time', () => {
  assert.equal(workoutKey({ id: 'lq3x9abc', d: '2026-12-01' }), 'lq3x9abc');
  const odd = { id: 'has a space', d: '2026-12-01', start: 7, name: 'Push' };
  const k = workoutKey(odd);
  assert.match(k, /^h_[A-Za-z0-9_-]{16}$/);
  assert.equal(workoutKey({ ...odd }), k);
  assert.notEqual(workoutKey({ ...odd, start: 8 }), k);
  assert.equal(workoutKey({ d: '2026-12-01' }), workoutKey({ d: '2026-12-01' }));
  assert.ok(isWorkoutKey(k));
  assert.equal(recentWorkouts({ workouts: [{ id: 'w9', d: '2026-12-01', entries: [] }] })[0].workout, 'w9');
});
