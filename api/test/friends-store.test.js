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
