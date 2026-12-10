/* Shared blobs use their original charged owner until that file is removed.
 * All filesystem tests use real hard links in an isolated temporary directory. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import { createMediaStore, mediaLimits, MediaError } from '../media.js';
import * as M from './media-samples.mjs';

const MB = 1048576;
const quiet = { warn() {}, error() {}, log() {} };
const quotaError = e => e instanceof MediaError && e.code === 'media-quota';

function setup(t, limit = 2500, enabled = true, limits = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'media-shared-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const states = new Map(), removed = new Set();
  const open = (on = enabled) => createMediaStore({
    dir, limits: { quotaMB: limit / MB, sharedQuotaExempt: on, minFreeMB: 0, ...limits },
    readState: uid => states.get(uid) || null,
    isOwner: uid => !removed.has(uid), log: quiet
  });
  const store = open();
  const file = (uid, hash) => path.join(dir, uid, hash + '.jpg');
  const meta = uid => path.join(dir, uid, '.shared-media.json');
  const marks = uid => fs.existsSync(meta(uid)) ? JSON.parse(fs.readFileSync(meta(uid), 'utf8')) : {};
  const put = async (uid, bytes, s = store) => {
    const hash = M.sha(bytes);
    await s.receive(uid, hash, M.fakeReq(bytes));
    return hash;
  };
  const adopt = (uid, from, hash, s = store, src = file(from, hash)) =>
    s.adopt(uid, hash, src, 'jpg', { sourceUserId: from });
  const keep = (uid, ...hashes) => {
    const state = { customEx: hashes.map(hash => ({ media: { hash } })) };
    states.set(uid, state);
    store.noteState(uid, state);
  };
  return { dir, store, open, put, adopt, keep, file, marks, meta, removed };
}

test('shared exemption is opt-in and invalid settings do not enable it', () => {
  assert.equal(mediaLimits({}).sharedQuotaExempt, false);
  for (const value of ['0', 'false', 'off', 'typo']) assert.equal(mediaLimits({ MEDIA_SHARED_QUOTA_EXEMPT: value }).sharedQuotaExempt, false);
  for (const value of ['1', 'true', 'on']) assert.equal(mediaLimits({ MEDIA_SHARED_QUOTA_EXEMPT: value }).sharedQuotaExempt, true);
});

test('new hard links are exempt, existing own media stays charged, and provenance survives restart', async t => {
  const h = setup(t);
  const a = await h.put('owner', M.jpeg(1000));
  const own = await h.put('member', M.jpeg(2000));
  h.adopt('member', 'owner', a);
  assert.deepEqual(h.marks('member'), { [a]: { sourceUserId: 'owner', sourceExt: 'jpg' } });
  assert.deepEqual(h.store.usage('member'), { bytes: 2000, count: 2, quotaBytes: 2500 });
  assert.equal(h.store.usage('owner').bytes, 1000);
  assert.equal(fs.statSync(h.file('member', a)).ino, fs.statSync(h.file('owner', a)).ino);
  assert.equal(h.open().usage('member').bytes, 2000);
  assert.equal(h.open(false).usage('member').bytes, 3000);
  assert.equal(h.open().usage('member').bytes, 2000);
  // Uploading the existing hash through normal sync neither charges twice nor changes provenance.
  assert.equal(await h.put('member', fs.readFileSync(h.file('owner', a))), a);
  assert.equal(h.store.usage('member').bytes, 2000);
  assert.equal(h.store.usage('member').count, 2);
  const other = await h.put('other', fs.readFileSync(h.file('member', own)));
  assert.equal(h.adopt('other', 'member', other).existed, true);
  assert.deepEqual(h.marks('other'), {});
  assert.equal(h.store.usage('other').bytes, 2000);
});

test('disabled shares are not retrospectively exempted', async t => {
  const h = setup(t, 2500, false);
  const a = await h.put('owner', M.jpeg(1000));
  h.adopt('member', 'owner', a);
  assert.deepEqual(h.marks('member'), {});
  const enabled = h.open(true);
  assert.equal(enabled.usage('member').bytes, 1000);
  assert.equal(h.adopt('member', 'owner', a, enabled).existed, true);
  assert.equal(enabled.usage('member').bytes, 1000);
  assert.deepEqual(h.marks('member'), {});
});

test('re-sharing flattens provenance; owner GC makes all recipients chargeable without deleting files', async t => {
  const h = setup(t);
  const a = await h.put('owner', M.jpeg(1000));
  const filler = await h.put('member', M.jpeg(2000));
  h.adopt('member', 'owner', a);
  h.adopt('third', 'member', a);
  h.keep('member', filler, a);
  h.keep('third', a);
  h.keep('owner');
  assert.equal(h.marks('third')[a].sourceUserId, 'owner');
  assert.equal(h.store.usage('third').bytes, 0);
  assert.equal(h.store.sweep('owner', { graceMs: 0 }).removed, 1);
  assert.equal(h.store.usage('member').bytes, 3000);
  assert.equal(h.store.usage('third').bytes, 1000);
  assert.deepEqual(h.marks('member'), {});
  assert.deepEqual(h.marks('third'), {});
  assert.equal(h.store.sweep('member', { graceMs: 0 }).removed, 0);
  assert.ok(fs.existsSync(h.file('member', a)));
  await assert.rejects(h.put('member', M.jpeg(500)), quotaError);
  assert.ok(h.store.dropFile('member', filler));
  await h.put('member', M.jpeg(500));
  assert.equal(h.store.usage('member').bytes, 1500);
  assert.equal(h.open().usage('third').bytes, 1000);
});

test('account deletion or an orphaned source is charged on next quota check', async t => {
  const h = setup(t);
  const a = await h.put('owner', M.jpeg(1000));
  h.adopt('one', 'owner', a);
  h.adopt('two', 'owner', a);
  h.removed.add('owner');
  assert.equal(h.store.usage('one').bytes, 1000, 'even if source folder deletion fails');
  h.store.removeUser('owner');
  assert.equal(h.open().usage('two').bytes, 1000);
  assert.ok(fs.existsSync(h.file('two', a)));
});

test('fallback copy is charged and cannot bypass a full quota', async t => {
  const h = setup(t);
  const a = await h.put('owner', M.jpeg(1000));
  await h.put('full', M.jpeg(2000));
  t.mock.method(fs, 'linkSync', () => { throw Object.assign(new Error('cross-device'), { code: 'EXDEV' }); });
  assert.throws(() => h.adopt('full', 'owner', a), quotaError);
  assert.equal(fs.existsSync(h.file('full', a)), false);
  h.adopt('room', 'owner', a);
  assert.equal(h.store.usage('room').bytes, 1000);
  assert.deepEqual(h.marks('room'), {});
  assert.notEqual(fs.statSync(h.file('room', a)).ino, fs.statSync(h.file('owner', a)).ino);
});

test('community source must share the actual charged inode, not just the hash', async t => {
  const h = setup(t);
  const a = await h.put('owner', M.jpeg(1000));
  const library = path.join(h.dir, 'library.jpg');
  fs.copyFileSync(h.file('owner', a), library);
  h.adopt('charged', 'owner', a, h.store, library);
  assert.equal(h.store.usage('charged').bytes, 1000);
  fs.unlinkSync(library);
  fs.linkSync(h.file('owner', a), library);
  h.adopt('free', 'owner', a, h.store, library);
  assert.equal(h.store.usage('free').bytes, 0);
  h.store.dropFile('owner', a);
  assert.equal(h.store.usage('free').bytes, 1000);
  assert.ok(fs.existsSync(library));
});

test('corrupt metadata, replaced source inode and cycles fail closed', async t => {
  const h = setup(t);
  const a = await h.put('owner', M.jpeg(1000));
  h.adopt('one', 'owner', a);
  h.adopt('two', 'owner', a);
  h.adopt('three', 'owner', a);
  fs.writeFileSync(h.meta('one'), '{broken');
  assert.equal(h.store.usage('one').bytes, 1000);
  // A malformed cycle cannot leave both links free.
  fs.writeFileSync(h.meta('owner'), JSON.stringify({ [a]: { sourceUserId: 'two', sourceExt: 'jpg' } }));
  assert.equal(h.store.usage('two').bytes, 1000);
  assert.equal(h.store.usage('three').bytes, 1000);
  // Restore the owner to a chargeable file; a separate inode with identical bytes is not a link.
  h.adopt('four', 'one', a);
  const bytes = fs.readFileSync(h.file('one', a));
  h.store.dropFile('one', a);
  await h.put('one', bytes);
  assert.equal(h.store.usage('four').bytes, 1000);
  assert.ok(fs.existsSync(h.file('four', a)));
});

test('recipient cleanup removes provenance and replacement upload stays chargeable', async t => {
  const h = setup(t);
  const a = await h.put('owner', M.jpeg(1000));
  h.adopt('member', 'owner', a);
  h.keep('member');
  assert.equal(h.store.sweep('member', { graceMs: 0 }).removed, 1);
  assert.deepEqual(h.marks('member'), {});
  await h.put('member', M.jpeg(1000));
  assert.equal(h.store.usage('member').bytes, 1000);
  assert.deepEqual(h.marks('member'), {});
});

test('source disappearance during an upload is rechecked before commit', async t => {
  const h = setup(t);
  const a = await h.put('owner', M.jpeg(1000));
  await h.put('member', M.jpeg(1000));
  h.adopt('member', 'owner', a);
  const bytes = M.jpeg(1000), hash = M.sha(bytes);
  const req = new Readable({ read() {} });
  req.headers = { 'content-type': 'image/jpeg', 'content-length': String(bytes.length) };
  const pending = h.store.receive('member', hash, req);
  h.store.dropFile('owner', a);
  req.push(bytes);
  req.push(null);
  await assert.rejects(pending, quotaError);
  assert.equal(fs.existsSync(h.file('member', hash)), false);
  assert.ok(fs.existsSync(h.file('member', a)));
  assert.equal(h.store.usage('member').bytes, 2000);
  await h.put('member', M.jpeg(400));
  assert.equal(h.store.usage('member').bytes, 2400, 'the reservation was released');
});

test('a failed provenance write does not commit an uncharged file', async t => {
  const h = setup(t);
  const a = await h.put('owner', M.jpeg(1000));
  await h.put('member', M.jpeg(2500));
  const rename = fs.renameSync;
  t.mock.method(fs, 'renameSync', (from, to) => {
    if (to === h.meta('member')) throw Object.assign(new Error('disk full'), { code: 'ENOSPC' });
    return rename(from, to);
  });
  assert.throws(() => h.adopt('member', 'owner', a), e => e instanceof MediaError && e.code === 'storage-full');
  assert.equal(fs.existsSync(h.file('member', a)), false);
  assert.equal(fs.existsSync(h.meta('member') + '.tmp'), false);
  assert.equal(fs.readdirSync(path.join(h.dir, 'member', '.tmp')).length, 0);
  assert.equal(h.store.usage('member').bytes, 2500);
});

test('a former recipient can become the charged source after its old provenance expires', async t => {
  const h = setup(t);
  const a = await h.put('owner', M.jpeg(1000));
  h.adopt('member', 'owner', a);
  h.store.dropFile('owner', a);
  assert.equal(h.store.usage('member').bytes, 1000);
  h.adopt('new', 'member', a);
  assert.equal(h.store.usage('new').bytes, 0);
  assert.equal(h.marks('new')[a].sourceUserId, 'member');
  h.store.dropFile('member', a);
  assert.equal(h.store.usage('new').bytes, 1000);
});

test('async fallback stages privately, charges quota, and never uses a synchronous copy', async t => {
  const h = setup(t);
  const hash = await h.put('owner', M.jpeg(1000));
  t.mock.method(fs, 'linkSync', () => { throw Object.assign(new Error('cross-device'), { code: 'EXDEV' }); });
  t.mock.method(fs, 'copyFileSync', () => { assert.fail('synchronous copy'); });
  const staged = await h.store.stageAdoption('member', hash, h.file('owner', hash), 'jpg', { sourceUserId: 'owner' });
  try {
    assert.equal(fs.existsSync(h.file('member', hash)), false);
    assert.equal(h.store.usage('member').bytes, 0);
    assert.equal(h.store.commitAdoption(staged).existed, false);
    assert.equal(h.store.usage('member').bytes, 1000);
    assert.deepEqual(h.marks('member'), {});
    assert.notEqual(fs.statSync(h.file('member', hash)).ino, fs.statSync(h.file('owner', hash)).ino);
  } finally { h.store.discardAdoption(staged); }
});

test('async adoption rechecks quota when an existing exemption disappears', async t => {
  const h = setup(t);
  const shared = await h.put('owner', M.jpeg(1000));
  await h.put('member', M.jpeg(1000));
  h.adopt('member', 'owner', shared);
  const next = await h.put('owner', M.jpeg(1000));
  t.mock.method(fs, 'linkSync', () => { throw Object.assign(new Error('cross-device'), { code: 'EXDEV' }); });
  const staged = await h.store.stageAdoption('member', next, h.file('owner', next), 'jpg', { sourceUserId: 'owner' });
  h.store.dropFile('owner', shared);
  assert.throws(() => h.store.commitAdoption(staged), quotaError);
  assert.equal(fs.existsSync(h.file('member', next)), false);
  assert.equal(fs.readdirSync(path.join(h.dir, 'member', '.tmp')).length, 0);
  await h.put('member', M.jpeg(400));
  assert.equal(h.store.usage('member').bytes, 2400);
});

test('staged fallback copies have bounded concurrency and release reservations on failure', async t => {
  const h = setup(t);
  const hash = await h.put('owner', M.jpeg(1000));
  t.mock.method(fs, 'linkSync', () => { throw Object.assign(new Error('cross-device'), { code: 'EXDEV' }); });
  const copy = fs.promises.copyFile;
  let resume;
  const wait = new Promise(resolve => { resume = resolve; });
  t.mock.method(fs.promises, 'copyFile', async (...args) => { await wait; return copy(...args); });
  const stage = uid => h.store.stageAdoption(uid, hash, h.file('owner', hash), 'jpg', { sourceUserId: 'owner' });
  const first = stage('one');
  try {
    await assert.rejects(stage('two'), e => e instanceof MediaError && e.code === 'busy');
    assert.equal(fs.readdirSync(path.join(h.dir, 'two', '.tmp')).length, 0);
  } finally {
    resume();
    for (const result of await Promise.allSettled([first])) {
      if (result.status === 'fulfilled') h.store.discardAdoption(result.value);
    }
  }
  const third = await stage('three');
  assert.equal(h.store.commitAdoption(third).existed, false);
});

test('a concurrent upload of the staged hash wins without replacing the recipient file', async t => {
  const h = setup(t);
  const bytes = M.jpeg(1000);
  const hash = await h.put('owner', bytes);
  t.mock.method(fs, 'linkSync', () => { throw Object.assign(new Error('cross-device'), { code: 'EXDEV' }); });
  const staged = await h.store.stageAdoption('member', hash, h.file('owner', hash), 'jpg', { sourceUserId: 'owner' });
  await h.put('member', bytes);
  const inode = fs.statSync(h.file('member', hash)).ino;
  assert.equal(h.store.commitAdoption(staged).existed, true);
  assert.equal(fs.statSync(h.file('member', hash)).ino, inode);
  assert.equal(h.store.usage('member').bytes, 1000);
  assert.equal(fs.readdirSync(path.join(h.dir, 'member', '.tmp')).length, 0);
});

test('copy I/O failure leaves no published file or reservation', async t => {
  const h = setup(t);
  const hash = await h.put('owner', M.jpeg(1000));
  t.mock.method(fs, 'linkSync', () => { throw Object.assign(new Error('cross-device'), { code: 'EXDEV' }); });
  t.mock.method(fs.promises, 'copyFile', async (src, dst) => {
    fs.writeFileSync(dst, 'partial');
    throw Object.assign(new Error('copy failed'), { code: 'EIO' });
  });
  await assert.rejects(h.store.stageAdoption('member', hash, h.file('owner', hash), 'jpg', { sourceUserId: 'owner' }),
    e => e instanceof MediaError && e.code === 'media-io');
  assert.equal(fs.existsSync(h.file('member', hash)), false);
  assert.equal(fs.readdirSync(path.join(h.dir, 'member', '.tmp')).length, 0);
  await h.put('member', M.jpeg(2500));
  assert.equal(h.store.usage('member').bytes, 2500);
});

test('fallback copies reserve disk space before any bytes are written, including against ordinary uploads', async t => {
  const h = setup(t, 10000, true, { minFreeMB: 1 });
  const bytes = M.jpeg(1000), hash = await h.put('owner', bytes);
  t.mock.method(fs, 'statfsSync', () => ({ bavail: MB + 1500, bsize: 1 }));
  t.mock.method(fs, 'linkSync', () => { throw Object.assign(new Error('cross-device'), { code: 'EXDEV' }); });
  const copy = fs.promises.copyFile;
  let resume;
  const wait = new Promise(resolve => { resume = resolve; });
  t.mock.method(fs.promises, 'copyFile', async (...args) => { await wait; return copy(...args); });
  const stage = uid => h.store.stageAdoption(uid, hash, h.file('owner', hash), 'jpg', { sourceUserId: 'owner' });
  const first = stage('one');
  const full = e => e instanceof MediaError && e.code === 'storage-full';
  try {
    await assert.rejects(stage('two'), full);
    await assert.rejects(h.put('other', M.jpeg(1000)), full);
    // Synchronous community adoption shares the same reservation accounting.
    assert.throws(() => h.adopt('library', 'owner', hash), full);
  } finally {
    resume();
    const staged = await first;
    h.store.discardAdoption(staged);
  }
  assert.equal(await h.put('other', bytes), hash);
  const next = await stage('two');
  h.store.discardAdoption(next);
});

test('a streaming upload reserves disk space against a fallback copy', async t => {
  const h = setup(t, 10000, true, { minFreeMB: 1 });
  const hash = await h.put('owner', M.jpeg(1000));
  t.mock.method(fs, 'statfsSync', () => ({ bavail: MB + 1500, bsize: 1 }));
  t.mock.method(fs, 'linkSync', () => { throw Object.assign(new Error('cross-device'), { code: 'EXDEV' }); });
  const bytes = M.jpeg(1000);
  const req = new Readable({ read() {} });
  req.headers = { 'content-type': 'image/jpeg', 'content-length': String(bytes.length) };
  const pending = h.store.receive('upload', M.sha(bytes), req);
  const full = e => e instanceof MediaError && e.code === 'storage-full';
  try {
    await assert.rejects(h.store.stageAdoption('member', hash, h.file('owner', hash), 'jpg', { sourceUserId: 'owner' }), full);
    await assert.rejects(h.put('other', M.jpeg(1000)), full);
  } finally {
    req.push(bytes);
    req.push(null);
    await pending;
  }
  const staged = await h.store.stageAdoption('member', hash, h.file('owner', hash), 'jpg', { sourceUserId: 'owner' });
  h.store.discardAdoption(staged);
});
