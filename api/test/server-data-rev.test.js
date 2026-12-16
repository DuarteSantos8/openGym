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
import { once } from 'node:events';
import { fileURLToPath } from 'node:url';
import { boundPort } from './helpers.mjs';

const API = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const SECRET = crypto.randomBytes(32).toString('hex');

function mintSession(uid, sv = 0) {
  const payload = `${uid}:${Date.now() + 86400000}:${sv}`;
  return payload + '.' + crypto.createHmac('sha256', SECRET).update(payload).digest('base64url');
}
const headers = uid => ({ Cookie: `gymsid=${mintSession(uid)}`, 'Content-Type': 'application/json' });

async function startServer(t, options = {}) {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gym-rev-'));
  let stop;
  t.after(async () => {
    try { await stop?.(); }
    finally { fs.rmSync(dataDir, { recursive: true, force: true }); }
  });
  fs.writeFileSync(path.join(dataDir, 'secret'), SECRET, { mode: 0o600 });
  const users = ['u_rev_1', 'u_rev_2'].map(id => ({ id, name: id, created: new Date().toISOString() }));
  fs.writeFileSync(path.join(dataDir, 'db.json'), JSON.stringify({ users, creds: [], subs: [], invites: [] }));

  async function listen() {
    const child = spawn(process.execPath, ['server.js'], {
      cwd: API, stdio: ['ignore', 'pipe', 'pipe'],
      env: { ...process.env, ...options, PORT: '0', DATA_DIR: dataDir, ORIGIN: 'http://localhost:8080', RP_ID: 'localhost' }
    });
    const exited = once(child, 'exit');
    stop = () => { child.kill('SIGKILL'); return exited; };
    let log = '';
    child.stdout.on('data', d => log += d);
    child.stderr.on('data', d => log += d);
    // The boot line reports the bound port and is also the readiness signal.
    const port = await boundPort(child, () => log);
    return { api: `http://127.0.0.1:${port}`, dataDir, logs: () => log, restart: async () => { await stop(); return listen(); } };
  }
  return listen();
}

async function request(h, route, auth, body) {
  const r = await fetch(h.api + route, { headers: auth, ...(body ? { method: 'PUT', body: JSON.stringify(body) } : {}) });
  return { status: r.status, body: await r.json() };
}

test('opt-in operation logs report save and session outcomes without request fields', async t => {
  const h = await startServer(t, { API_OPERATION_LOG: '1' });
  await request(h, '/api/me', {});
  await request(h, '/api/data?note=sensitive', headers('u_rev_1'), { state: {}, baseRev: 0 });
  await request(h, '/api/data', headers('u_rev_1'), { state: { workouts: [], routines: [] }, baseRev: 0 });
  const events = () => h.logs().split('\n').filter(l => l.startsWith('api-operation ')).map(l => JSON.parse(l.slice(14)));
  for (let n = 0; n < 50 && events().length < 3; n++) await new Promise(resolve => setTimeout(resolve, 10));
  assert.deepEqual(events().map(e => [e.operation, e.status]), [['session', 401], ['save', 400], ['save', 200]]);
  for (const e of events()) {
    assert.deepEqual(Object.keys(e).sort(), ['ms', 'operation', 'status']);
    assert.ok(e.ms >= 0);
  }
});

test('an API restart keeps the session and workout; a PUT with the old base revision returns 409 without changing the document', async t => {
  const h = await startServer(t);
  const auth = headers('u_rev_1');
  const workout = { id: 'saved', d: '2026-09-01', entries: [{ id: '0001', sets: [{ w: 20, r: 8, done: true }] }] };
  const first = { baseRev: 0, stamped: true, state: { workouts: [workout], routines: [] } };
  const saved = await request(h, '/api/data', auth, first);
  assert.equal(saved.status, 200);
  assert.equal(saved.body.rev, 1);
  assert.ok(saved.body.wid);

  const restarted = await h.restart();
  const reloaded = await request(restarted, '/api/data', auth);
  assert.equal(reloaded.status, 200);
  assert.equal(reloaded.body.rev, 1);
  assert.equal(reloaded.body.state._wid, saved.body.wid);
  assert.deepEqual(reloaded.body.state.workouts, [workout]);

  const stale = await request(restarted, '/api/data', auth, first);
  assert.equal(stale.status, 409);
  assert.deepEqual(stale.body, { error: 'conflict', ...reloaded.body });
  assert.deepEqual(await request(restarted, '/api/data', auth), reloaded);

  const second = await request(restarted, '/api/data', auth, {
    baseRev: 1, baseWid: saved.body.wid, stamped: true,
    state: { workouts: [workout], routines: [{ id: 'r2', name: 'New routine', ex: [] }] }
  });
  assert.equal(second.status, 200);
  assert.equal(second.body.rev, 2);
  const latest = await request(restarted, '/api/data', auth);
  assert.deepEqual(latest.body.state.routines.map(r => r.id), ['r2']);
  assert.deepEqual(latest.body.state.workouts, [workout]);
});

test('document reads, revision reads and conflicts stay with the signed-in profile', async t => {
  const h = await startServer(t);
  const a = headers('u_rev_1');
  const b = headers('u_rev_2');
  const state = id => ({ stamped: true, state: { workouts: [{ id, d: '2026-09-01' }], routines: [] } });
  const saveB = await request(h, '/api/data', b, state('only-b'));
  assert.equal(saveB.status, 200);
  const storedB = await request(h, '/api/data', b);
  assert.deepEqual(storedB.body.state.workouts.map(w => w.id), ['only-b']);
  assert.deepEqual(await request(h, '/api/data', a), { status: 200, body: { state: null, rev: 0 } });
  assert.deepEqual(await request(h, '/api/data/rev', a), { status: 200, body: { rev: 0 } });

  const stale = await request(h, '/api/data', a, { ...state('only-a'), baseRev: saveB.body.rev, baseWid: saveB.body.wid });
  assert.deepEqual(stale, { status: 409, body: { error: 'conflict', state: null, rev: 0 } });
  const saveA = await request(h, '/api/data', a, { ...state('only-a'), baseRev: 0 });
  assert.equal(saveA.status, 200);
  const storedA = await request(h, '/api/data', a);
  assert.deepEqual(storedA.body.state.workouts.map(w => w.id), ['only-a']);
  assert.deepEqual(await request(h, '/api/data', b), storedB);

  const anonymous = { 'Content-Type': 'application/json' };
  for (const [route, body] of [['/api/data'], ['/api/data/rev'], ['/api/data', state('anonymous')]]) {
    assert.equal((await request(h, route, anonymous, body)).status, 401);
  }
  assert.deepEqual(await request(h, '/api/data', a), storedA);
  assert.deepEqual(await request(h, '/api/data', b), storedB);
});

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

test('bookkeeping-only writes and new duplicate ids cannot replace the last good snapshot', async t => {
  const h = await startServer(t);
  const auth = headers('u_rev_1');
  const write = body => request(h, '/api/data', auth, { stamped: true, ...body });
  const state = { workouts: [{ id: 'day', entries: [] }], routines: [{ id: 'plan', ex: [] }],
    favourites: ['0010'], programmes: [{ id: 'cycle' }], unit: 'kg', active: { id: 'local' } };
  assert.equal((await write({ state, baseRev: 0 })).status, 200);
  const saved = await request(h, '/api/data', auth);
  assert.equal(saved.body.state.active, undefined);
  assert.deepEqual(saved.body.state.programmes, state.programmes);
  for (const patch of [{ _wid: 'a', _wids: [], _ts: 1 }, { active: {} }, { _rev: 1, _wid: 'a' },
    { ...state, workouts: [...state.workouts, { id: 'day', entries: [{ id: '0010' }] }] },
    { ...state, routines: [...state.routines, ...state.routines] }]) {
    assert.equal((await write({ state: patch, baseRev: 1 })).status, 400);
    assert.deepEqual(await request(h, '/api/data', auth), saved);
  }
  const update = { ...state, workouts: [{ id: 'day', name: 'Edited' }] };
  assert.equal((await write({ state: update, baseRev: 1 })).status, 200);
  assert.equal((await write({ state: update, baseRev: 1 })).status, 409);
  assert.equal((await write({ state: { ...update, workouts: [] }, baseRev: 2 })).status, 200);
  const final = await request(h, '/api/data', auth);
  assert.deepEqual(final.body.state.workouts, []);
  assert.deepEqual(final.body.state.favourites, state.favourites);
  assert.deepEqual(final.body.state.routines, state.routines);
});
