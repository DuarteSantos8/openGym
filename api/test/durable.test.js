/* Every state, db.json and media write is flushed before its rename and the directory after it
   (durable.js). Without the fsync the 200 went out while the rename sat in the page cache, and a
   host reset brought the previous file back: the device that had been told "saved" then took the
   older copy and deleted the workout locally too. (QA 2026-10-06: strace of a PUT showed no fsync.) */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { observeModes, privateFileCheck } from './file-modes.mjs';
import os from 'node:os';
import path from 'node:path';
import { atomicWrite } from '../durable.js';

test('atomicWrite: bytes flushed, then the rename, then the directory', t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'durable-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'state-u1.json');
  const calls = [];
  const fdPath = new Map();
  const open = fs.openSync, fsync = fs.fsyncSync, rename = fs.renameSync;
  t.mock.method(fs, 'openSync', (p, ...rest) => { const fd = open(p, ...rest); fdPath.set(fd, p); return fd; });
  t.mock.method(fs, 'fsyncSync', fd => { calls.push(['fsync', fdPath.get(fd)]); return fsync(fd); });
  t.mock.method(fs, 'renameSync', (a, b) => { calls.push(['rename', b]); return rename(a, b); });
  atomicWrite(file, '{"_rev":1}', 0o600);
  assert.deepEqual(calls, [['fsync', file + '.tmp'], ['rename', file], ['fsync', dir]]);
  assert.equal(fs.readFileSync(file, 'utf8'), '{"_rev":1}');
});

test('atomicWrite: private mode on the saved file', t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'durable-mode-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'state.json');
  const checkPrivate = privateFileCheck(t);
  atomicWrite(file, '{}', 0o600);
  checkPrivate(file);
});

test('the mode observer follows the actual temporary file, including a non-private mode', t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mode-check-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const modes = observeModes(t.mock);
  const file = path.join(dir, 'example');
  atomicWrite(file, 'a', 0o644);
  assert.deepEqual(modes.get(file), { created: 0o644, changed: 0o644 });
  assert.equal(modes.has(file + '.tmp'), false);
  atomicWrite(file, 'b', 0o600);
  assert.deepEqual(modes.get(file), { created: 0o600, changed: 0o600 });
  fs.chmodSync(file, 0o644);
  assert.deepEqual(modes.get(file), { created: 0o600, changed: 0o644 });
  assert.equal(fs.readFileSync(file, 'utf8'), 'b');
});

test('a temporary Windows rename conflict keeps the previous save until replacement succeeds', t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'save-busy-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'state.json');
  fs.writeFileSync(file, 'old');
  t.mock.property(process, 'platform', 'win32');
  const rename = fs.renameSync;
  let attempts = 0;
  t.mock.method(fs, 'renameSync', (from, to) => {
    assert.equal(fs.readFileSync(file, 'utf8'), 'old');
    assert.equal(fs.readFileSync(from, 'utf8'), 'new');
    if (++attempts < 3) throw Object.assign(new Error('busy'), { code: 'EPERM' });
    return rename(from, to);
  });
  atomicWrite(file, 'new', 0o600);
  assert.equal(attempts, 3);
  assert.equal(fs.readFileSync(file, 'utf8'), 'new');
});

for (const [platform, code, attempts] of [['win32', 'EPERM', 5], ['win32', 'EIO', 1], ['linux', 'EPERM', 1]]) {
  test(`a persistent ${platform} ${code} on rename preserves the last save and propagates the error`, t => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'save-denied-'));
    t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
    const file = path.join(dir, 'state.json');
    fs.writeFileSync(file, 'old');
    t.mock.property(process, 'platform', platform);
    const error = Object.assign(new Error('cannot replace file'), { code });
    const rename = t.mock.method(fs, 'renameSync', () => { throw error; });
    assert.throws(() => atomicWrite(file, 'new', 0o600), e => e === error);
    assert.equal(rename.mock.callCount(), attempts);
    assert.equal(fs.readFileSync(file, 'utf8'), 'old');
  });
}

test('atomicWrite: ENOSPC partway through a write leaves the previous revision readable and can be retried', t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'durable-full-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'state-u1.json');
  atomicWrite(file, '{"_rev":1}', 0o600);
  const write = fs.writeFileSync;
  const diskFull = t.mock.method(fs, 'writeFileSync', fd => {
    write(fd, '{"_rev":'); // The disk fills after accepting some bytes.
    throw Object.assign(new Error('test disk full'), { code: 'ENOSPC' });
  });
  assert.throws(() => atomicWrite(file, '{"_rev":2}', 0o600), { code: 'ENOSPC' });
  assert.deepEqual(JSON.parse(fs.readFileSync(file, 'utf8')), { _rev: 1 });
  diskFull.mock.restore();
  atomicWrite(file, '{"_rev":2}', 0o600);
  assert.deepEqual(JSON.parse(fs.readFileSync(file, 'utf8')), { _rev: 2 });
  assert.equal(fs.existsSync(file + '.tmp'), false);
});

test('server.js and media.js write through it', () => {
  const server = fs.readFileSync(new URL('../server.js', import.meta.url), 'utf8');
  assert.match(server, /function atomicWrite\(file, content, mode\) \{ durableWrite\(file, content, mode\); \}/);
  const media = fs.readFileSync(new URL('../media.js', import.meta.url), 'utf8');
  assert.match(media, /syncFile\(tmp\);[\s\S]*fs\.renameSync\(tmp, path\.join\(e\.dir/);
});
