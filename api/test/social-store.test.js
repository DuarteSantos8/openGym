/* Friends (social/store.js): codes, requests both ways, accept, decline, remove, what each side
   shares, a deleted profile, and a file that does not read. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createSocialStore, normalizeFriendCode, makeFriendCode, SocialError, SHARE_DEFAULTS } from '../social/store.js';

const tmp = () => path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'social-')), 'friends.json');
const refused = (fn, code) => assert.throws(fn, e => e instanceof SocialError && e.code === code);

test('codes: FR-XXXXX-XXXXX, read back however they are typed', () => {
  assert.match(makeFriendCode(), /^FR-[A-HJ-NP-Z2-9]{5}-[A-HJ-NP-Z2-9]{5}$/);
  assert.equal(normalizeFriendCode(' fr abcde fghjk '), 'FR-ABCDE-FGHJK');
  assert.equal(normalizeFriendCode('ABCDEFGHJK'), 'FR-ABCDE-FGHJK');
  assert.equal(normalizeFriendCode('FR-ABC'), null);
  const s = createSocialStore({});
  const c = s.codeOf('a');
  assert.equal(s.codeOf('a'), c, 'one code per profile');
  assert.equal(s.ownerOf(c.toLowerCase()), 'a');
  const d = s.rotate('a');
  assert.notEqual(d, c);
  assert.equal(s.ownerOf(c), null, 'the old code stops working');
});

test('ask, accept, share, remove; and asking back accepts', () => {
  const file = tmp();
  const s = createSocialStore({ file, now: () => 1000 });
  const bCode = s.codeOf('b');
  refused(() => s.request('a', 'FR-AAAAA-AAAAA'), 'unknown-code');
  refused(() => s.request('b', bCode), 'own-code');
  refused(() => s.request('a', bCode, () => false), 'unknown-code');
  const l = s.request('a', bCode);
  assert.equal(l.status, 'pending');
  refused(() => s.request('a', bCode), 'already-asked');
  refused(() => s.accept('a', l.id), 'not-pending');
  refused(() => s.accept('c', l.id), 'not-found');
  assert.equal(s.between('a', 'b'), null);
  s.accept('b', l.id);
  assert.equal(s.between('b', 'a').id, l.id);
  refused(() => s.request('a', bCode), 'already-friends');
  assert.deepEqual(s.shareOf(s.between('a', 'b'), 'a'), SHARE_DEFAULTS);
  assert.deepEqual(s.setShare('b', l.id, { bodyweight: true, junk: 1 }), { ranks: true, workouts: true, bodyweight: true });
  // On disk, and read back.
  const again = createSocialStore({ file });
  assert.equal(again.shareOf(again.between('a', 'b'), 'b').bodyweight, true);
  refused(() => s.decline('a', l.id), 'not-pending');
  s.remove('a', l.id);
  assert.equal(s.between('a', 'b'), null);

  // c asks a, then a asks c: friends at once.
  const cl = s.request('c', s.codeOf('a'));
  const back = s.request('a', s.codeOf('c'));
  assert.equal(back.id, cl.id);
  assert.equal(back.status, 'active');
});

test('decline a request, or take back your own', () => {
  const s = createSocialStore({});
  const l = s.request('a', s.codeOf('b'));
  s.decline('a', l.id);
  assert.equal(s.linksOf('b').length, 0);
  const m = s.request('a', s.codeOf('b'));
  s.decline('b', m.id);
  assert.equal(s.linksOf('a').length, 0);
});

test('a deleted profile takes its code and friendships with it', () => {
  const s = createSocialStore({});
  const l = s.request('a', s.codeOf('b'));
  s.accept('b', l.id);
  s.forget('b');
  assert.equal(s.linksOf('a').length, 0);
  assert.equal(s.get().codes.some(c => c.uid === 'b'), false);
});

test('a file that does not read falls back to the copy beside it', () => {
  const file = tmp();
  const s = createSocialStore({ file });
  s.codeOf('a');
  fs.writeFileSync(file, '{oops');
  const r = createSocialStore({ file, now: () => 7 });
  assert.equal(r.get().codes[0].uid, 'a');
  assert.ok(fs.existsSync(file + '.unreadable-7'));
});
