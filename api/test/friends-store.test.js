import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createFriendsStore, makeFriendCode, normalizeFriendCode, FriendError } from '../friends/store.js';
import { cleanFriendScopes, friendSharesNothing, FRIEND_DEFAULTS, FRIEND_CATEGORIES } from '../friends/scopes.js';

function tmpFile() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'og-friends-'));
  return path.join(dir, 'friends.json');
}

test('cleanFriendScopes caps levels at view and strips disallowed categories', () => {
  const out = cleanFriendScopes({
    metrics: 'apply',
    plans: 'view',
    workouts: 'suggest',
    bodyweight: 'off',
    photos: 'view',
    notes: 'view',
    measurements: 'view',
    nutrition: 'view',
  });
  assert.deepEqual(out, {
    metrics: 'off',
    plans: 'view',
    workouts: 'off',
    bodyweight: 'off',
  });
  assert.deepEqual(Object.keys(out), FRIEND_CATEGORIES);
  assert.equal(friendSharesNothing(out), false);
  assert.equal(friendSharesNothing({ metrics: 'off', plans: 'off', workouts: 'off', bodyweight: 'off' }), true);
  assert.deepEqual(cleanFriendScopes(null, FRIEND_DEFAULTS), FRIEND_DEFAULTS);
});

test('normalizeFriendCode accepts formatted codes, raw strings and URLs', () => {
  const code = makeFriendCode();
  assert.match(code, /^FR-[A-Z2-9]{5}-[A-Z2-9]{5}$/);
  const norm = normalizeFriendCode(code);
  assert.equal(norm.length, 10);
  assert.equal(normalizeFriendCode(norm.toLowerCase()), norm);
  assert.equal(normalizeFriendCode(`  ${code.replace(/-/g, ' ')}  `), norm);
  assert.equal(normalizeFriendCode(`https://gym.example.com/#/friends?code=${encodeURIComponent(code)}`), norm);
  assert.equal(normalizeFriendCode(`https://gym.example.com/?code=${code}&foo=1`), norm);
  assert.equal(normalizeFriendCode('too-short'), null);
});

test('store enforces opt-in, hashed codes, expiry, mutual accept, scope updates and opt-out', () => {
  let clock = 1_700_000_000_000;
  const file = tmpFile();
  const s = createFriendsStore({ file, now: () => clock });

  // Off by default
  assert.equal(s.getPrefs('a').enabled, false);
  assert.throws(() => s.createCode({ ownerId: 'a' }), e => e instanceof FriendError && e.code === 'friends-disabled');

  s.setPrefs('a', { enabled: true, discoverable: false });
  s.setPrefs('b', { enabled: true, discoverable: true });

  const { code, row } = s.createCode({ ownerId: 'a', maxUses: 1, days: 7 });
  // Only hash is persisted, never the raw code
  const rawJson = fs.readFileSync(file, 'utf8');
  assert.ok(!rawJson.includes(code), 'raw code must not be stored');
  assert.ok(s.findCode(code));
  assert.equal(s.findCode(code).id, row.id);

  // Request via code
  const req = s.request({
    fromId: 'b',
    toId: 'a',
    scopes: { metrics: 'view', plans: 'view', workouts: 'off', bodyweight: 'off' },
    viaCode: s.findCode(code),
  });
  assert.equal(req.status, 'pending');
  // Single-use code is spent
  assert.equal(s.findCode(code), null);
  // Cannot accept own request
  assert.throws(() => s.answer({ uid: 'b', friendshipId: req.id, accept: true }), e => e.code === 'cannot-accept-own');
  // Not active yet
  assert.equal(s.activeBetween('a', 'b'), null);

  // A accepts with asymmetric scopes
  const active = s.answer({
    uid: 'a',
    friendshipId: req.id,
    accept: true,
    scopes: { metrics: 'view', plans: 'view', workouts: 'view', bodyweight: 'view' },
  });
  assert.equal(active.status, 'active');
  assert.deepEqual(s.grantScopes('b', 'a').scopes, { metrics: 'view', plans: 'view', workouts: 'view', bodyweight: 'view' });
  assert.deepEqual(s.grantScopes('a', 'b').scopes, { metrics: 'view', plans: 'view', workouts: 'off', bodyweight: 'off' });

  // Update scopes
  s.updateScopes('a', req.id, { metrics: 'view', plans: 'off', workouts: 'view', bodyweight: 'off' });
  assert.deepEqual(s.grantScopes('b', 'a').scopes, { metrics: 'view', plans: 'off', workouts: 'view', bodyweight: 'off' });

  // Code expiry
  const c2 = s.createCode({ ownerId: 'a', maxUses: 1, days: 1 });
  clock += 2 * 86400000;
  assert.equal(s.findCode(c2.code), null);

  // Opting out ends active friendships and revokes live codes
  const c3 = s.createCode({ ownerId: 'a', maxUses: 5, days: 7 });
  assert.ok(s.findCode(c3.code));
  s.setPrefs('a', { enabled: false });
  assert.equal(s.activeBetween('a', 'b'), null);
  assert.equal(s.findCode(c3.code), null);
  assert.equal(s.getPrefs('a').discoverable, false);

  fs.rmSync(path.dirname(file), { recursive: true, force: true });
});

test('block ends friendship immediately, unblock never restores, removeUser cleans everything', () => {
  const file = tmpFile();
  const s = createFriendsStore({ file });
  s.setPrefs('a', { enabled: true, discoverable: true });
  s.setPrefs('b', { enabled: true, discoverable: true });
  const r = s.request({ fromId: 'a', toId: 'b', scopes: FRIEND_DEFAULTS });
  s.answer({ uid: 'b', friendshipId: r.id, accept: true, scopes: FRIEND_DEFAULTS });
  assert.ok(s.activeBetween('a', 'b'));

  s.block('a', 'b');
  assert.equal(s.activeBetween('a', 'b'), null);
  assert.equal(s.isBlocked('a', 'b'), true);
  assert.equal(s.isBlocked('b', 'a'), true);
  assert.throws(() => s.request({ fromId: 'b', toId: 'a', scopes: FRIEND_DEFAULTS }), e => e.code === 'not-found');

  s.unblock('a', 'b');
  assert.equal(s.isBlocked('a', 'b'), false);
  assert.equal(s.activeBetween('a', 'b'), null, 'unblock must never restore friendship');

  // Re-add and delete user
  const r2 = s.request({ fromId: 'a', toId: 'b', scopes: FRIEND_DEFAULTS });
  s.answer({ uid: 'b', friendshipId: r2.id, accept: true, scopes: FRIEND_DEFAULTS });
  s.createCode({ ownerId: 'a' });
  const peers = s.removeUser('a');
  assert.deepEqual(peers, ['b']);
  assert.equal(s.get().friendships.length, 0);
  assert.equal(s.get().codes.length, 0);
  assert.equal(s.get().prefs.a, undefined);

  fs.rmSync(path.dirname(file), { recursive: true, force: true });
});

test('kudos: created flag on switch, hides blocked/disabled actors and third-party fromId', () => {
  const file = tmpFile();
  const s = createFriendsStore({ file });
  s.setPrefs('a', { enabled: true });
  s.setPrefs('b', { enabled: true });
  s.setPrefs('c', { enabled: true });

  const first = s.toggleKudos({ fromId: 'b', toId: 'a', workoutId: 'w1', kind: 'fire' });
  assert.equal(first.active, true);
  assert.equal(first.created, true);

  const switched = s.toggleKudos({ fromId: 'b', toId: 'a', workoutId: 'w1', kind: 'clap' });
  assert.equal(switched.active, true);
  assert.equal(switched.created, false);

  // Viewer c must not see b's fromId
  const seenByC = s.kudosForOwner('a', 'c', ['w1']);
  assert.equal(seenByC.w1.length, 1);
  assert.equal(seenByC.w1[0].mine, false);
  assert.equal(seenByC.w1[0].fromId, undefined);

  // Viewer c blocking b hides b's reaction
  s.block('c', 'b');
  assert.equal(s.kudosForOwner('a', 'c', ['w1']).w1, undefined);

  // allowFrom filters disabled users
  assert.equal(s.kudosForOwner('a', 'a', ['w1'], { allowFrom: id => id !== 'b' }).w1, undefined);

  const off = s.toggleKudos({ fromId: 'b', toId: 'a', workoutId: 'w1', kind: 'clap' });
  assert.equal(off.active, false);
  assert.equal(off.created, false);

  fs.rmSync(path.dirname(file), { recursive: true, force: true });
});

test('answer/answerChallenge persist cleanup on unavailable peer, reject invalid dates/titles/duplicates, and enforce 0600', () => {
  const file = tmpFile();
  const s = createFriendsStore({ file });
  s.setPrefs('a', { enabled: true });
  s.setPrefs('b', { enabled: true });
  const r = s.request({ fromId: 'a', toId: 'b', scopes: FRIEND_DEFAULTS });
  assert.equal((fs.statSync(file).mode & 0o777), 0o600);

  // Block peer while request is pending -> answer throws AND persists ended status
  s.block('b', 'a');
  assert.throws(() => s.answer({ uid: 'b', friendshipId: r.id, accept: true, scopes: FRIEND_DEFAULTS }), e => e.status === 404);
  const fAfter = s.get().friendships.find(x => x.id === r.id);
  assert.equal(fAfter.status, 'ended');

  // Re-establish friendship for challenge tests
  s.unblock('b', 'a');
  const r2 = s.request({ fromId: 'a', toId: 'b', scopes: FRIEND_DEFAULTS });
  assert.throws(() => s.updateScopes('a', r2.id, FRIEND_DEFAULTS), e => e.code === 'no-friendship');
  s.answer({ uid: 'b', friendshipId: r2.id, accept: true, scopes: FRIEND_DEFAULTS });

  assert.throws(() => s.createChallenge({
    fromId: 'a', toId: 'b', metric: 'sessions', title: 'Bad', startDate: '2026-02-31', endDate: '2026-03-05',
  }), e => e.code === 'bad-dates');

  const ch = s.createChallenge({
    fromId: 'a', toId: 'b', metric: 'sessions', title: 'Clean\u0000\u202ETitle', startDate: '2026-12-20', endDate: '2026-12-30', today: '2026-12-29',
  });
  assert.equal(ch.title, 'CleanTitle');

  assert.throws(() => s.createChallenge({
    fromId: 'a', toId: 'b', metric: 'sessions', title: 'Dup', startDate: '2026-12-20', endDate: '2026-12-30', today: '2026-12-29',
  }), e => e.code === 'duplicate-challenge');

  assert.throws(() => s.createChallenge({
    fromId: 'a', toId: 'b', metric: 'sessions', title: 'Past', startDate: '2026-11-01', endDate: '2026-11-10', today: '2026-12-29',
  }), e => e.code === 'bad-dates');

  fs.rmSync(path.dirname(file), { recursive: true, force: true });
});

test('corrupt friends.json creates 0600 backup copy and recovers from .bak', () => {
  const file = tmpFile();
  const s = createFriendsStore({ file });
  s.setPrefs('a', { enabled: true });
  s.setPrefs('b', { enabled: true });
  fs.writeFileSync(file, '{not valid json', { mode: 0o600 });
  const recovered = createFriendsStore({ file });
  assert.equal(recovered.getPrefs('a').enabled, true);
  const corrupt = fs.readdirSync(path.dirname(file)).find(f => f.startsWith('friends.json.unreadable-'));
  assert.ok(corrupt);
  assert.equal((fs.statSync(path.join(path.dirname(file), corrupt)).mode & 0o777), 0o600);
  fs.rmSync(path.dirname(file), { recursive: true, force: true });
});

test('normalizeFriendCode rejects non-strings cleanly without throwing TypeError', () => {
  assert.equal(normalizeFriendCode({ toString: 1 }), null);
  assert.equal(normalizeFriendCode(null), null);
  assert.equal(normalizeFriendCode(1234567890), null);
  assert.equal(normalizeFriendCode(['FR-ABCDE-23456']), null);
});

test('friendSharesNothing is enforced on request, accept and updateScopes', () => {
  const file = tmpFile();
  const s = createFriendsStore({ file });
  const none = { metrics: 'off', plans: 'off', workouts: 'off', bodyweight: 'off' };
  s.setPrefs('a', { enabled: true, discoverable: true });
  s.setPrefs('b', { enabled: true, discoverable: true });
  assert.throws(() => s.request({ fromId: 'a', toId: 'b', scopes: none }), e => e.status === 400 && e.code === 'nothing-shared');
  const r = s.request({ fromId: 'a', toId: 'b', scopes: FRIEND_DEFAULTS });
  assert.throws(() => s.answer({ uid: 'b', friendshipId: r.id, accept: true, scopes: none }), e => e.status === 400 && e.code === 'nothing-shared');
  s.answer({ uid: 'b', friendshipId: r.id, accept: true, scopes: FRIEND_DEFAULTS });
  assert.throws(() => s.updateScopes('a', r.id, none), e => e.status === 400 && e.code === 'nothing-shared');
  fs.rmSync(path.dirname(file), { recursive: true, force: true });
});

test('decline cooldown blocks non-code re-request for 24h while invite code still works', () => {
  let clock = 1_700_000_000_000;
  const file = tmpFile();
  const s = createFriendsStore({ file, now: () => clock });
  s.setPrefs('a', { enabled: true, discoverable: true });
  s.setPrefs('b', { enabled: true, discoverable: true });
  const r = s.request({ fromId: 'a', toId: 'b', scopes: FRIEND_DEFAULTS });
  s.answer({ uid: 'b', friendshipId: r.id, accept: false });
  assert.throws(() => s.request({ fromId: 'a', toId: 'b', scopes: FRIEND_DEFAULTS }), e => e.status === 429 && e.code === 'declined-cooldown');
  // Invite code overrides decline cooldown
  const { code } = s.createCode({ ownerId: 'b' });
  const via = s.request({ fromId: 'a', toId: 'b', scopes: FRIEND_DEFAULTS, viaCode: s.findCode(code) });
  s.answer({ uid: 'b', friendshipId: via.id, accept: false });
  // After 24h, discoverable re-request is allowed again
  clock += 24 * 60 * 60 * 1000 + 1;
  const again = s.request({ fromId: 'a', toId: 'b', scopes: FRIEND_DEFAULTS });
  assert.equal(again.status, 'pending');
  fs.rmSync(path.dirname(file), { recursive: true, force: true });
});

test('expired challenges do not consume 10-cap, cannot be accepted, and can be dismissed', () => {
  const file = tmpFile();
  const s = createFriendsStore({ file });
  s.setPrefs('a', { enabled: true });
  s.setPrefs('b', { enabled: true });
  const r = s.request({ fromId: 'a', toId: 'b', scopes: FRIEND_DEFAULTS });
  s.answer({ uid: 'b', friendshipId: r.id, accept: true, scopes: FRIEND_DEFAULTS });

  // Create 10 challenges ending 2026-12-10
  for (let i = 0; i < 10; i++) {
    s.createChallenge({
      fromId: 'a', toId: 'b', metric: 'sessions', title: `Old ${i}`,
      startDate: `2026-12-${String(i + 1).padStart(2, '0')}`, endDate: '2026-12-10', today: '2026-12-01',
    });
  }
  const firstPending = s.get().challenges[0];
  // Accepting an expired challenge returns 400 challenge-expired
  assert.throws(
    () => s.answerChallenge({ uid: 'b', id: firstPending.id, accept: true, today: '2026-12-20' }),
    e => e.status === 400 && e.code === 'challenge-expired',
  );
  // Creating a new challenge on 2026-12-20 succeeds because expired ones are ignored in cap
  const fresh = s.createChallenge({
    fromId: 'a', toId: 'b', metric: 'sessions', title: 'Fresh',
    startDate: '2026-12-20', endDate: '2026-12-27', today: '2026-12-20',
  });
  s.answerChallenge({ uid: 'b', id: fresh.id, accept: true, today: '2026-12-20' });
  // Dismissing a finished challenge hides it only for the dismissing user and preserves 'active' status (winner badge) for the peer
  s.cancelChallenge({ uid: 'a', id: fresh.id, today: '2026-12-30' });
  s.cancelChallenge({ uid: 'a', id: fresh.id, today: '2026-12-30' });
  assert.equal(s.challengesFor('a').some(c => c.id === fresh.id), false);
  const forB = s.challengesFor('b').find(c => c.id === fresh.id);
  assert.ok(forB);
  assert.equal(forB.status, 'active');
  // Once both dismiss, it flips to ended and hides for both
  s.cancelChallenge({ uid: 'b', id: fresh.id, today: '2026-12-30' });
  assert.equal(s.challengesFor('b').some(c => c.id === fresh.id), false);
  assert.equal(s.get().challenges.find(c => c.id === fresh.id).status, 'ended');

  // Cancelling a pending challenge hides it immediately from both users (no 0:0 Ended scoreboard)
  const pend = s.createChallenge({
    fromId: 'a', toId: 'b', metric: 'sessions', title: 'Pending Cancel',
    startDate: '2026-12-28', endDate: '2026-12-31', today: '2026-12-28',
  });
  s.cancelChallenge({ uid: 'a', id: pend.id, today: '2026-12-28' });
  assert.equal(s.challengesFor('a').some(c => c.id === pend.id), false);
  assert.equal(s.challengesFor('b').some(c => c.id === pend.id), false);
  fs.rmSync(path.dirname(file), { recursive: true, force: true });
});

test('prune removes stale ended records and deduplicates request/cancel loops; memberRecord excludes hashes', () => {
  let clock = 1_700_000_000_000;
  const file = tmpFile();
  const s = createFriendsStore({ file, now: () => clock });
  s.setPrefs('a', { enabled: true, discoverable: true });
  s.setPrefs('b', { enabled: true, discoverable: true });
  for (let i = 0; i < 15; i++) {
    const r = s.request({ fromId: 'a', toId: 'b', scopes: FRIEND_DEFAULTS });
    s.answer({ uid: 'a', friendshipId: r.id, accept: false });
  }
  const endedBetween = s.get().friendships.filter(f => f.status === 'ended');
  assert.equal(endedBetween.length, 1, 'request/cancel loop must not accumulate ended friendships');
  s.createCode({ ownerId: 'a' });
  const rec = s.memberRecord('a');
  assert.equal(rec.codes.length, 1);
  assert.equal(rec.codes[0].hash, undefined);
  assert.ok(Array.isArray(rec.friendships));
  assert.ok(Array.isArray(rec.consents));
  assert.ok(Array.isArray(rec.kudos));
  assert.ok(Array.isArray(rec.challenges));

  clock += 31 * 86400000;
  s.setPrefs('a', { discoverable: false });
  assert.equal(s.get().friendships.filter(f => f.status === 'ended').length, 0);
  fs.rmSync(path.dirname(file), { recursive: true, force: true });
});

test('kudosForOwner handles prototype-property workout IDs and revoking scopes ends hidden challenges', () => {
  const file = tmpFile();
  const s = createFriendsStore({ file });
  s.setPrefs('a', { enabled: true });
  s.setPrefs('b', { enabled: true });
  const r = s.request({ fromId: 'a', toId: 'b', scopes: FRIEND_DEFAULTS });
  s.answer({ uid: 'b', friendshipId: r.id, accept: true, scopes: FRIEND_DEFAULTS });

  // Workout ID 'constructor' must not collide with Object.prototype
  s.toggleKudos({ fromId: 'b', toId: 'a', workoutId: 'constructor', kind: 'fire' });
  const kudos = s.kudosForOwner('a', 'b', ['constructor']);
  assert.equal(Object.getPrototypeOf(kudos), null);
  assert.equal(kudos.constructor.length, 1);
  assert.equal(kudos.constructor[0].kind, 'fire');

  // Create 10 session challenges, then revoke 'metrics' -> all 10 hidden challenges end and do not block new workout challenges
  for (let i = 0; i < 10; i++) {
    s.createChallenge({
      fromId: 'a', toId: 'b', metric: 'sessions', title: `S${i}`,
      startDate: `2026-12-${String(i + 1).padStart(2, '0')}`, endDate: '2026-12-31', today: '2026-12-01',
    });
  }
  s.updateScopes('a', r.id, { metrics: 'off', plans: 'view', workouts: 'view', bodyweight: 'off' });
  assert.equal(s.get().challenges.every(c => c.status === 'ended'), true);
  const volCh = s.createChallenge({
    fromId: 'a', toId: 'b', metric: 'volume', title: 'Vol after revoke',
    startDate: '2026-12-01', endDate: '2026-12-31', today: '2026-12-01',
  });
  assert.equal(volCh.status, 'pending');
  fs.rmSync(path.dirname(file), { recursive: true, force: true });
});
