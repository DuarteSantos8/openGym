// The restore test's own tools: scripts/copy-data.sh, restore-check.mjs and local-only.mjs.
// Synthetic data only, on this computer only.
import assert from 'node:assert/strict';
import { execFile, spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { dataManifest } from '../scripts/data-manifest.mjs';
import { restoreCheck } from '../scripts/restore-check.mjs';

const api = fileURLToPath(new URL('../', import.meta.url));
const temp = t => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'restore-test-')); t.after(() => fs.rmSync(d, { recursive: true, force: true })); return d; };
const workout = (id, d) => ({ id, d, name: 'Push', start: Date.parse(d), end: Date.parse(d) + 3600000, entries: [{ exId: '0025', sets: [{ w: 60, r: 8, done: true }] }] });

function dataDir(t) {
  const dir = path.join(temp(t), 'data');
  fs.mkdirSync(path.join(dir, 'uploads', 'uA'), { recursive: true });
  const put = (f, v) => fs.writeFileSync(path.join(dir, f), typeof v === 'string' ? v : JSON.stringify(v));
  put('secret', crypto.randomBytes(32).toString('hex'));
  put('db.json', { users: [{ id: 'uA', name: 'A', sv: 2 }, { id: 'uB', name: 'B' }, { id: 'uC', name: 'C' }], creds: [], subs: [], invites: [] });
  // With the notes the server keeps on a saved document and leaves out of its answers.
  put('state-uA.json', { _rev: 4, _wid: 'aaaa', _prior: { unit: ['x'] }, _unstamped: { fp: 'x' }, unit: 'kg', routines: [{ id: 'r1', name: 'Push' }], workouts: [workout('w1', '2026-11-01'), workout('w2', '2026-11-03')] });
  put('state-uB.json', { _rev: 1, unit: 'lb', routines: [], workouts: [workout('w3', '2026-11-02')] });
  put('uploads/uA/photo.jpg', 'not really a photo');
  return dir;
}

test('a good copy opens on both versions, survives a rollback and is left as it was', async t => {
  const data = dataDir(t), before = dataManifest(data);
  const r = await restoreCheck({ data, live: api, next: api });
  assert.deepEqual(r.problems, []);
  assert.equal(r.pass, true);
  assert.deepEqual(r.stages.map(s => [s.users, s.opened, s.neverSynced, s.workouts]), [[3, 2, 1, 3], [3, 2, 1, 3], [3, 2, 1, 3]]);
  assert.deepEqual(dataManifest(data), before);
  assert.doesNotMatch(JSON.stringify({ ...r, counts: null }), /uA|uB|Push/);
});

test('a damaged training file, and one nobody owns, fail the check', async t => {
  const data = dataDir(t);
  fs.writeFileSync(path.join(data, 'state-gone.json'), '{}');
  const r = await restoreCheck({ data, live: api, next: api });
  assert.equal(r.pass, false);
  assert.match(r.problems.join('\n'), /1 training file\(s\) belong to no user/);
  fs.writeFileSync(path.join(data, 'state-uB.json'), '{"workouts": [');
  await assert.rejects(restoreCheck({ data, live: api, next: api }));
  fs.rmSync(path.join(data, 'db.json'));
  await assert.rejects(restoreCheck({ data, live: api, next: api }), /db\.json/);
});

test('local-only refuses every way out and listens on this computer only', async t => {
  const dir = temp(t), file = path.join(dir, 'out.mjs');
  fs.writeFileSync(file, `
    import http from 'node:http'; import https from 'node:https'; import net from 'node:net'; import dns from 'node:dns';
    const code = f => new Promise(ok => { try { f(v => ok(v?.code || String(v))); } catch (e) { ok(e.code); } });
    const out = {
      https: await code(done => https.get('https://192.0.2.1/', () => done('sent')).on('error', done)),
      name: await code(done => http.get('http://example.invalid/', () => done('sent')).on('error', done)),
      socket: await code(done => net.connect(443, '192.0.2.1', () => done('sent')).on('error', done)),
      dns: await code(done => dns.lookup('example.invalid', e => done(e))),
      fetch: await fetch('https://192.0.2.1/').then(() => 'sent', e => e.cause?.code),
    };
    const s = http.createServer((q, r) => r.end('ok')).listen(0, async () => {
      out.listens = s.address().address;
      out.local = await (await fetch('http://127.0.0.1:' + s.address().port)).text();
      console.log(JSON.stringify(out)); s.close(); process.exit(0);
    });`);
  const { stdout } = await promisify(execFile)(process.execPath, ['--import', new URL('../scripts/local-only.mjs', import.meta.url).href, file]);
  assert.deepEqual(JSON.parse(stdout), { https: 'ELOCALONLY', name: 'ELOCALONLY', socket: 'ELOCALONLY', dns: 'ELOCALONLY', fetch: 'ELOCALONLY', listens: '127.0.0.1', local: 'ok' });
});

const has = c => spawnSync(c, ['--version']).status === 0;
test('copy-data.sh makes an encrypted copy equal to the source', { skip: process.platform === 'win32' || !has('gpg') || !has('bash') ? 'needs bash and gpg' : false }, t => {
  const data = dataDir(t), dir = temp(t), out = path.join(dir, 'copy');
  fs.writeFileSync(path.join(dir, 'pass'), 'a long test passphrase');
  const run = (to, env = {}) => spawnSync('bash', [path.join(api, 'scripts/copy-data.sh'), 'nobody@invalid', to], {
    encoding: 'utf8', env: { ...process.env, COPY_DATA_LOCAL: '1', DATA_PATH: data, PASSPHRASE_FILE: path.join(dir, 'pass'), GNUPGHOME: dir, ...env } });
  const r = run(out);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /^PASS/);
  assert.match(r.stdout, /"users":3/);
  assert.deepEqual(dataManifest(path.join(out, 'restored')), dataManifest(data));
  assert.equal(fs.statSync(out).mode & 0o077, 0);
  assert.equal(fs.readFileSync(path.join(out, 'data.tgz.gpg')).includes('state-uA'), false);
  assert.match(run(out).stderr, /already exists/);
  assert.match(run(path.join(api, 'never-here')).stderr, /inside a git repository/);
  assert.match(run(path.join(dir, 'none'), { DATA_PATH: path.join(dir, 'empty') }).stderr, /Nothing was copied/);
});
