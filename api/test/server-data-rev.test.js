/* /api/data carries a server revision: GET hands it out, PUT with `baseRev` is refused (409, with
   the current document) when another write landed in between, PUT without `baseRev` overwrites
   as clients from before revisions always did. Real server.js in a child. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { boundPort } from './helpers.mjs';

const API = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const SECRET = crypto.randomBytes(32).toString('hex');

function mintSession(uid, sv = 0) {
  const payload = `${uid}:${Date.now() + 86400000}:${sv}`;
  return payload + '.' + crypto.createHmac('sha256', SECRET).update(payload).digest('base64url');
}
const headers = uid => ({ Cookie: `gymsid=${mintSession(uid)}`, 'Content-Type': 'application/json' });

async function startServer(t) {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gym-rev-'));
  fs.writeFileSync(path.join(dataDir, 'secret'), SECRET, { mode: 0o600 });
  fs.writeFileSync(path.join(dataDir, 'db.json'), JSON.stringify({
    users: [{ id: 'u_rev_1', name: 'One', created: new Date().toISOString() }], creds: [], subs: [], invites: []
  }));
  const child = spawn(process.execPath, ['server.js'], {
    cwd: API, stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env, PORT: '0', DATA_DIR: dataDir, ORIGIN: 'http://localhost:8080', RP_ID: 'localhost' }
  });
  const h = { api: '', log: '', dataDir };
  child.stdout.on('data', d => h.log += d);
  child.stderr.on('data', d => h.log += d);
  t.after(() => { child.kill('SIGKILL'); fs.rmSync(dataDir, { recursive: true, force: true }); });
  // The boot line carries the port the listener bound, so it is both the address and the
  // readiness signal — see boundPort in helpers.mjs for why the test does not pick one.
  h.port = await boundPort(child, () => h.log);
  h.api = `http://127.0.0.1:${h.port}`;
  return h;
}

test('GET/PUT /api/data: revisions, conditional writes and the legacy overwrite', async t => {
  const h = await startServer(t);
  const uid = 'u_rev_1';
  const get = async () => { const r = await fetch(`${h.api}/api/data`, { headers: headers(uid) }); return { status: r.status, body: await r.json() }; };
  const put = async body => { const r = await fetch(`${h.api}/api/data`, { method: 'PUT', headers: headers(uid), body: JSON.stringify(body) }); return { status: r.status, body: await r.json() }; };
  const onDisk = () => JSON.parse(fs.readFileSync(path.join(h.dataDir, `state-${uid}.json`), 'utf8'));

  // nothing synced yet
  let r = await get();
  assert.equal(r.status, 200);
  assert.deepEqual(r.body, { state: null, rev: 0 });

  // first write against rev 0
  r = await put({ state: { _ts: 100, workouts: [{ id: 'w1', d: '2026-09-01' }], routines: [], active: { id: 'running' } }, baseRev: 0 });
  assert.equal(r.status, 200);
  assert.equal(r.body.ok, true);
  assert.equal(r.body.rev, 1);
  assert.equal(r.body.ts, 100);
  assert.equal(onDisk()._rev, 1);
  assert.equal('active' in onDisk(), false, 'active is stripped');

  r = await get();
  assert.equal(r.body.rev, 1);
  assert.equal(r.body.state._rev, 1);
  assert.deepEqual(r.body.state.workouts.map(w => w.id), ['w1']);

  // the same baseRev again — someone else already wrote rev 1 — is a conflict, and the current
  // document comes back with it
  r = await put({ state: { _ts: 200, workouts: [], routines: [] }, baseRev: 0 });
  assert.equal(r.status, 409);
  assert.equal(r.body.error, 'conflict');
  assert.equal(r.body.rev, 1);
  assert.deepEqual(r.body.state.workouts.map(w => w.id), ['w1']);
  assert.deepEqual(onDisk().workouts.map(w => w.id), ['w1'], 'a refused write changes nothing');

  // a client from before revisions sends no baseRev and overwrites, as it always did
  r = await put({ state: { _ts: 300, workouts: [{ id: 'w2', d: '2026-09-02' }], routines: [] } });
  assert.equal(r.status, 200);
  assert.equal(r.body.rev, 2);
  assert.deepEqual(onDisk().workouts.map(w => w.id), ['w2']);

  // a matching baseRev goes through; a client-supplied _rev is ignored
  r = await put({ state: { _ts: 400, _rev: 99, workouts: [{ id: 'w3', d: '2026-09-03' }], routines: [] }, baseRev: 2 });
  assert.equal(r.status, 200);
  assert.equal(r.body.rev, 3);
  assert.equal(onDisk()._rev, 3);

  // an explicit null is "no baseRev", not "rev null"
  r = await put({ state: { _ts: 500, workouts: [], routines: [] }, baseRev: null });
  assert.equal(r.status, 200);
  assert.equal(r.body.rev, 4);

  // a baseRev that is a string never matches (no coercion)
  r = await put({ state: { _ts: 600, workouts: [], routines: [] }, baseRev: '4' });
  assert.equal(r.status, 409);

  // the shape check still comes first
  r = await put({ state: { workouts: 'nope' }, baseRev: 4 });
  assert.equal(r.status, 400);
  assert.equal(r.body.error, 'invalid state');
  assert.equal(onDisk()._rev, 4);
});

// `{}` keeps every rule this route has and still empties the profile: it is
// an object, it is not an array, `workouts` and `routines` are absent (which is legal — a client
// fills its own defaults), so the document on disk becomes `{"_rev":n+1}` with every routine,
// workout and weigh-in gone, and the revision keeps counting so the next poll sees nothing wrong.
// No shipped client sends it: the web and mobile clients push a state built on DEF, which always
// carries its keys.
test('PUT /api/data refuses an empty object, which would wipe the profile and keep counting', async t => {
  const h = await startServer(t);
  const uid = 'u_rev_1';
  const put = async body => { const r = await fetch(`${h.api}/api/data`, { method: 'PUT', headers: headers(uid), body: JSON.stringify(body) }); return { status: r.status, body: await r.json() }; };
  const rev = async () => (await fetch(`${h.api}/api/data/rev`, { headers: headers(uid) }).then(r => r.json())).rev;
  const onDisk = () => JSON.parse(fs.readFileSync(path.join(h.dataDir, `state-${uid}.json`), 'utf8'));

  assert.equal((await put({ state: { _ts: 100, workouts: [{ id: 'w1', d: '2026-09-01' }], routines: [] } })).status, 200);
  assert.equal(await rev(), 1);

  // `_rev` and `_ts` are this route's own bookkeeping — it stamps the one and echoes the other —
  // so a document carrying nothing but those is the same empty push wearing a hat, and did the
  // same damage: `{"_rev":5}` wrote `{"_rev":2}` over the profile.
  for (const state of [{}, { _rev: 5 }, { _ts: Date.now() }, { _rev: 5, _ts: Date.now() }]) {
    const r = await put({ state, baseRev: 1 });
    assert.equal(r.status, 400, `state: ${JSON.stringify(state)}`);
    assert.equal(r.body.error, 'state required');
  }
  assert.equal(await rev(), 1, 'nothing was written');
  assert.deepEqual(onDisk().workouts.map(w => w.id), ['w1'], 'the profile is still there');

  // …and a document that carries one real key alongside them is a profile, and goes through.
  assert.equal((await put({ state: { _rev: 99, _ts: 1, routines: [] }, baseRev: 1, stamped: true })).status, 200);
  assert.equal(await rev(), 2);
});

test('GET /api/data returns ETag and answers If-None-Match with 304 until changed', async t => {
  const h = await startServer(t);
  const uid = 'u_rev_1';
  const get = (extra = {}) => fetch(`${h.api}/api/data`, { headers: { ...headers(uid), ...extra } });
  const put = body => fetch(`${h.api}/api/data`, { method: 'PUT', headers: headers(uid), body: JSON.stringify(body) });

  const r0 = await get();
  assert.equal(r0.status, 200);
  const etag0 = r0.headers.get('etag');
  assert.ok(etag0, 'ETag header is set even when empty');
  assert.equal((await get({ 'If-None-Match': etag0 })).status, 304);

  const w1 = await put({ state: { _ts: 100, workouts: [{ id: 'w1', d: '2026-09-01' }], routines: [] }, baseRev: 0 });
  assert.equal(w1.status, 200);

  const r1 = await get({ 'If-None-Match': etag0 });
  assert.equal(r1.status, 200, 'stale ETag gets fresh 200');
  const etag1 = r1.headers.get('etag');
  assert.ok(etag1 && etag1 !== etag0, 'ETag changes after PUT');

  const r304 = await get({ 'If-None-Match': etag1 });
  assert.equal(r304.status, 304);
  assert.equal(r304.headers.get('etag'), etag1);
  assert.equal(await r304.text(), '');

  const w2 = await put({ state: { _ts: 200, workouts: [{ id: 'w2', d: '2026-09-02' }], routines: [] }, baseRev: 1 });
  assert.equal(w2.status, 200);

  const r2 = await get({ 'If-None-Match': etag1 });
  assert.equal(r2.status, 200);
  const etag2 = r2.headers.get('etag');
  assert.ok(etag2 && etag2 !== etag1, 'ETag changes on second PUT');

  // RFC 9110 If-None-Match forms: list, comma inside quotes, weak/strong compare, '*'.
  assert.equal((await get({ 'If-None-Match': `W/"old", ${etag2}` })).status, 304);
  assert.equal((await get({ 'If-None-Match': `W/"a,b", ${etag2}` })).status, 304);
  assert.equal((await get({ 'If-None-Match': etag2.replace(/^W\//, '') })).status, 304);
  assert.equal((await get({ 'If-None-Match': '*' })).status, 304);
  assert.equal((await get({ 'If-None-Match': `w/${etag2.slice(2)}` })).status, 200, 'weak prefix W/ is case-sensitive');
  assert.equal((await get({ 'If-None-Match': `W/"old"bad, ${etag2}` })).status, 200, 'malformed list fails closed to 200');
  assert.equal((await get({ 'If-None-Match': 'W/"other"' })).status, 200);
});

test('GET /api/data ETag is header-safe on bad _ts and distinguishes writes after restore via _wid', async t => {
  const h = await startServer(t);
  const uid = 'u_rev_1';
  const statePath = path.join(h.dataDir, `state-${uid}.json`);
  const get = (extra = {}) => fetch(`${h.api}/api/data`, { headers: { ...headers(uid), ...extra } });
  const put = body => fetch(`${h.api}/api/data`, { method: 'PUT', headers: headers(uid), body: JSON.stringify(body) });

  // Bad _ts must not crash GET /api/data with ERR_INVALID_CHAR.
  assert.equal((await put({ state: { _ts: '\n', workouts: [{ id: 'w1', d: '2026-09-01' }], routines: [] }, baseRev: 0 })).status, 200);
  const rBad = await get();
  assert.equal(rBad.status, 200);
  assert.match(rBad.headers.get('etag'), /^W\/"r1-t0-[A-Za-z0-9_-]+"$/);

  // Restore backup at rev 1, write doc A without _ts, restore rev 1, write doc B without _ts.
  const backup = fs.readFileSync(statePath, 'utf8');
  assert.equal((await put({ state: { workouts: [{ id: 'A', d: '2026-09-02' }], routines: [] }, baseRev: 1 })).status, 200);
  const rA = await get();
  const etagA = rA.headers.get('etag');
  assert.equal(rA.status, 200);

  fs.writeFileSync(statePath, backup);
  assert.equal((await put({ state: { workouts: [{ id: 'B', d: '2026-09-03' }], routines: [] }, baseRev: 1 })).status, 200);
  const rB = await get({ 'If-None-Match': etagA });
  assert.equal(rB.status, 200, 'restored write with same _rev and _ts=0 must not return stale 304');
  assert.notEqual(rB.headers.get('etag'), etagA);
  const bodyB = await rB.json();
  assert.deepEqual(bodyB.state.workouts.map(w => w.id), ['B']);

  // Legacy state without _wid falls back cleanly.
  fs.writeFileSync(statePath, JSON.stringify({ _rev: 5, _ts: 1234, workouts: [], routines: [] }));
  const rLegacy = await get();
  assert.equal(rLegacy.status, 200);
  assert.equal(rLegacy.headers.get('etag'), 'W/"r5-t1234"');
});
