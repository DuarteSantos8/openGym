/* End-to-end tests for /api/friends/* against the real server.js child process. */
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
const mint = uid => {
  const payload = `${uid}:${Date.now() + 86400000}:0`;
  return payload + '.' + crypto.createHmac('sha256', SECRET).update(payload).digest('base64url');
};
const USERS = [
  { id: 'u_admin', name: 'Adam', admin: true, owner: true },
  { id: 'u_alice', name: 'Alice' },
  { id: 'u_bob', name: 'Bob' },
  { id: 'u_carol', name: 'Carol' },
];

const TODAY = new Date().toISOString().slice(0, 10);

async function start(t, env = {}) {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gym-friends-srv-'));
  fs.writeFileSync(path.join(dataDir, 'secret'), SECRET, { mode: 0o600 });
  fs.writeFileSync(path.join(dataDir, 'db.json'), JSON.stringify({
    users: USERS.map(u => ({ ...u, created: new Date().toISOString() })),
    creds: [], subs: [], invites: [],
  }));
  fs.writeFileSync(path.join(dataDir, 'state-u_alice.json'), JSON.stringify({
    unit: 'kg', _rev: 2,
    routines: [{ id: 'r1', name: 'Push Day', ex: [{ id: '0025', sets: 3, reps: 8, weight: 80 }] }],
    week: { 1: ['r1'] },
    workouts: [{
      id: 'w1', name: 'Push Day', d: TODAY, start: 1000, end: 3601000, prs: ['0025'],
      entries: [{ id: '0025', sets: [{ w: 80, r: 8, done: true }] }],
    }],
    bodyweight: [{ d: TODAY, w: 79.5 }],
    dayNotes: { [TODAY]: { text: 'Private note' } },
  }));
  fs.writeFileSync(path.join(dataDir, 'state-u_bob.json'), JSON.stringify({
    unit: 'kg', _rev: 1,
    routines: [{ id: 'r2', name: 'Legs', ex: [{ id: '0043', sets: 3, reps: 5, weight: 100 }] }],
    workouts: [],
    bodyweight: [{ d: TODAY, w: 85.0 }],
  }));
  const child = spawn(process.execPath, ['server.js'], {
    cwd: API, stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env, PORT: '0', DATA_DIR: dataDir, ORIGIN: 'http://localhost:8080', RP_ID: 'localhost', FRIENDS: 'on', ...env },
  });
  const h = { log: '', dataDir };
  child.stdout.on('data', d => h.log += d);
  child.stderr.on('data', d => h.log += d);
  t.after(() => { child.kill('SIGKILL'); fs.rmSync(dataDir, { recursive: true, force: true }); });
  const port = await boundPort(child, () => h.log);
  h.call = async (who, method, p, body) => {
    const r = await fetch(`http://127.0.0.1:${port}${p}`, {
      method,
      headers: { 'Content-Type': 'application/json', ...(who ? { Cookie: `gymsid=${mint(who)}` } : {}) },
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    });
    return { status: r.status, body: await r.json().catch(() => null), headers: r.headers };
  };
  return h;
}

test('FRIENDS off hides config flag and returns 404 friends-off', async t => {
  const h = await start(t, { FRIENDS: 'off' });
  const cfg = await h.call('u_alice', 'GET', '/api/config');
  assert.equal(cfg.status, 200);
  assert.equal(cfg.body.friends, undefined);
  const res = await h.call('u_alice', 'GET', '/api/friends');
  assert.equal(res.status, 404);
  assert.equal(res.body.code, 'friends-off');
});

test('full friends flow: opt-in, QR code, lookup, request, accept, scoped profile, preview, remove, block, delete', async t => {
  const h = await start(t);
  const { call } = h;

  // Config exposes friends.on only to signed-in users
  assert.equal((await call(null, 'GET', '/api/config')).body.friends, undefined);
  assert.equal((await call('u_alice', 'GET', '/api/config')).body.friends.on, true);

  // Enable friends for Alice (not discoverable) and Bob (discoverable)
  const sA = await call('u_alice', 'POST', '/api/friends/settings', { enabled: true, discoverable: false });
  assert.equal(sA.status, 200);
  assert.equal(sA.body.enabled, true);
  assert.equal(sA.body.discoverable, false);
  const consent = sA.body.consent;

  const sB = await call('u_bob', 'POST', '/api/friends/settings', { enabled: true, discoverable: true });
  assert.equal(sB.status, 200);

  // Carol is disabled -> cannot see or be discovered
  const discA = await call('u_alice', 'GET', '/api/friends/discover');
  assert.equal(discA.status, 200);
  assert.deepEqual(discA.body.users.map(u => u.id), ['u_bob']);

  // Bob probing non-discoverable Alice directly by userId gets 404
  const probe = await call('u_bob', 'POST', '/api/friends/request', {
    userId: 'u_alice',
    scopes: { metrics: 'view', plans: 'view', workouts: 'view', bodyweight: 'off' },
    consent,
  });
  assert.equal(probe.status, 404);

  // Alice creates a QR invite code
  const mk = await call('u_alice', 'POST', '/api/friends/codes', { maxUses: 1, days: 7 });
  assert.equal(mk.status, 200);
  assert.match(mk.body.code, /^FR-[A-Z2-9]{5}-[A-Z2-9]{5}$/);
  assert.equal(mk.body.link, `http://localhost:8080/#/friends?code=${encodeURIComponent(mk.body.code)}`);

  // Bob looks up the code (accepting full URL too)
  const lu = await call('u_bob', 'POST', '/api/friends/code/lookup', { code: mk.body.link });
  assert.equal(lu.status, 200);
  assert.equal(lu.body.user.id, 'u_alice');

  // Bob sends request with outdated consent -> 409
  const bad = await call('u_bob', 'POST', '/api/friends/request', {
    code: mk.body.code,
    scopes: { metrics: 'view', plans: 'view', workouts: 'view', bodyweight: 'off' },
    consent: { v: 0, hash: 'bad' },
  });
  assert.equal(bad.status, 409);
  assert.equal(bad.body.code, 'consent-outdated');

  // Bob sends valid request
  const rq = await call('u_bob', 'POST', '/api/friends/request', {
    code: mk.body.code,
    scopes: { metrics: 'view', plans: 'view', workouts: 'view', bodyweight: 'off' },
    consent,
  });
  assert.equal(rq.status, 200);
  assert.equal(rq.body.status, 'pending');

  // Not friends yet -> 404 on profile
  assert.equal((await call('u_bob', 'GET', `/api/friends/profile?id=u_alice&today=${TODAY}`)).status, 404);

  // Alice accepts (default scopes: metrics/plans/workouts on, bodyweight off)
  const ans = await call('u_alice', 'POST', '/api/friends/request/answer', {
    id: rq.body.id,
    accept: true,
    scopes: { metrics: 'view', plans: 'view', workouts: 'view', bodyweight: 'off' },
    consent,
  });
  assert.equal(ans.status, 200);
  assert.equal(ans.body.status, 'active');

  // Bob reads Alice's profile: gets metrics, plans, workouts; NO bodyweight, NO notes, NO photos
  const prof = await call('u_bob', 'GET', `/api/friends/profile?id=u_alice&today=${TODAY}`);
  assert.equal(prof.status, 200);
  assert.ok(prof.body.metrics);
  assert.ok(prof.body.plans);
  assert.equal(prof.body.plans.routines[0].name, 'Push Day');
  assert.ok(prof.body.workouts);
  assert.equal(prof.body.workouts.list.length, 1);
  assert.equal(prof.body.bodyweight, undefined);
  assert.equal(prof.body.notes, undefined);
  assert.equal(prof.body.photos, undefined);
  assert.equal(prof.body.workouts.list[0].note, undefined);

  // Alice previews what Bob sees
  const prev = await call('u_alice', 'GET', `/api/friends/preview?id=${rq.body.id}&today=${TODAY}`);
  assert.equal(prev.status, 200);
  assert.ok(prev.body.plans);
  assert.equal(prev.body.bodyweight, undefined);

  // Alice revokes plans -> immediately absent on Bob's next fetch
  const up = await call('u_alice', 'POST', '/api/friends/scopes', {
    id: rq.body.id,
    scopes: { metrics: 'view', plans: 'off', workouts: 'view', bodyweight: 'view' },
    consent,
  });
  assert.equal(up.status, 200);
  const prof2 = await call('u_bob', 'GET', `/api/friends/profile?id=u_alice&today=${TODAY}`);
  assert.equal(prof2.body.plans, undefined);
  assert.ok(prof2.body.bodyweight);

  // Block ends friendship in both directions; unblock does not restore
  assert.equal((await call('u_alice', 'POST', '/api/friends/block', { userId: 'u_bob' })).status, 200);
  assert.equal((await call('u_bob', 'GET', `/api/friends/profile?id=u_alice&today=${TODAY}`)).status, 404);
  assert.equal((await call('u_alice', 'GET', `/api/friends/profile?id=u_bob&today=${TODAY}`)).status, 404);
  assert.equal((await call('u_alice', 'POST', '/api/friends/unblock', { userId: 'u_bob' })).status, 200);
  assert.equal((await call('u_bob', 'GET', `/api/friends/profile?id=u_alice&today=${TODAY}`)).status, 404);

  // Admin deletes Bob -> clean removal from persisted friends.json and peer share logs
  const mk2 = await call('u_alice', 'POST', '/api/friends/codes', { maxUses: 1, days: 7 });
  assert.equal(mk2.status, 200);
  const rq2 = await call('u_bob', 'POST', '/api/friends/request', { code: mk2.body.code, scopes: { metrics: 'view', plans: 'view', workouts: 'view', bodyweight: 'off' }, consent });
  assert.equal(rq2.status, 200);
  const ans2 = await call('u_alice', 'POST', '/api/friends/request/answer', { id: rq2.body.id, accept: true, scopes: { metrics: 'view', plans: 'view', workouts: 'view', bodyweight: 'off' }, consent });
  assert.equal(ans2.status, 200);
  const del = await call('u_admin', 'POST', '/api/admin/user/delete', { id: 'u_bob' });
  assert.equal(del.status, 200);
  const listA = await call('u_alice', 'GET', `/api/friends?today=${TODAY}`);
  assert.equal(listA.body.friends.length, 0);
  const persisted = JSON.parse(fs.readFileSync(path.join(h.dataDir, 'friends.json'), 'utf8'));
  assert.equal(persisted.prefs.u_bob, undefined);
  assert.equal(persisted.codes.some(c => c.ownerId === 'u_bob'), false);
  assert.equal(persisted.friendships.some(f => f.a === 'u_bob' || f.b === 'u_bob'), false);
  assert.equal(persisted.blocks.some(b => b.by === 'u_bob' || b.target === 'u_bob'), false);
  assert.equal(persisted.consents.some(c => c.memberId === 'u_bob'), false);
  assert.equal(persisted.kudos.some(k => k.fromId === 'u_bob' || k.toId === 'u_bob'), false);
  assert.equal(persisted.challenges.some(ch => ch.fromId === 'u_bob' || ch.toId === 'u_bob'), false);
  const aliceLog = await call('u_alice', 'GET', '/api/sharing/log');
  assert.equal(aliceLog.body.log.some(e => e.actor?.id === 'u_bob' || e.peer?.id === 'u_bob'), false);
});

test('code lookup backoff triggers 429 after repeated wrong codes', async t => {
  const h = await start(t);
  await h.call('u_alice', 'POST', '/api/friends/settings', { enabled: true });
  for (let i = 0; i < 11; i++) {
    const r = await h.call('u_alice', 'POST', '/api/friends/code/lookup', { code: 'FR-AAAAA-AAAAA' });
    assert.equal(r.status, 404);
  }
  const blocked = await h.call('u_alice', 'POST', '/api/friends/code/lookup', { code: 'FR-AAAAA-AAAAA' });
  assert.equal(blocked.status, 429);
  assert.equal(blocked.body.code, 'code-paused');
});

test('phase 2: kudos toggle, compare head-to-head, challenges lifecycle and cleanup', async t => {
  const h = await start(t);
  const { call } = h;
  const sA = await call('u_alice', 'POST', '/api/friends/settings', { enabled: true, notifications: false });
  assert.equal(sA.body.notifications, false);
  await call('u_bob', 'POST', '/api/friends/settings', { enabled: true });
  const consent = sA.body.consent;

  const mk = await call('u_alice', 'POST', '/api/friends/codes', { maxUses: 1, days: 7 });
  const rq = await call('u_bob', 'POST', '/api/friends/request', {
    code: mk.body.code,
    scopes: { metrics: 'view', plans: 'view', workouts: 'view', bodyweight: 'off' },
    consent,
  });
  await call('u_alice', 'POST', '/api/friends/request/answer', {
    id: rq.body.id,
    accept: true,
    scopes: { metrics: 'view', plans: 'view', workouts: 'view', bodyweight: 'off' },
    consent,
  });

  // Kudos add, verify on profile, switch kind, toggle off
  const k1 = await call('u_bob', 'POST', '/api/friends/kudos', { friendId: 'u_alice', workoutId: 'w1', kind: 'fire' });
  assert.equal(k1.status, 200);
  assert.equal(k1.body.active, true);
  assert.equal(k1.body.reactions.length, 1);
  assert.equal(k1.body.reactions[0].kind, 'fire');
  assert.equal(k1.body.reactions[0].mine, true);

  const prof = await call('u_bob', 'GET', `/api/friends/profile?id=u_alice&today=${TODAY}`);
  assert.equal(prof.body.kudos.w1[0].kind, 'fire');

  const k2 = await call('u_bob', 'POST', '/api/friends/kudos', { friendId: 'u_alice', workoutId: 'w1', kind: 'fire' });
  assert.equal(k2.body.active, false);
  assert.equal(k2.body.reactions.length, 0);

  // Carol cannot send kudos to Alice (404)
  const kCarol = await call('u_carol', 'POST', '/api/friends/kudos', { friendId: 'u_alice', workoutId: 'w1', kind: 'clap' });
  assert.equal(kCarol.status, 404);

  // Self-kudos rejected (404) and nonexistent workout rejected (404)
  assert.equal((await call('u_alice', 'POST', '/api/friends/kudos', { friendId: 'u_alice', workoutId: 'w1', kind: 'fire' })).status, 404);
  assert.equal((await call('u_bob', 'POST', '/api/friends/kudos', { friendId: 'u_alice', workoutId: 'missing_w', kind: 'fire' })).status, 404);
  assert.equal((await call('u_bob', 'POST', '/api/friends/kudos', { friendId: 'u_alice', workoutId: 'w1', kind: 'bad' })).status, 400);

  // Compare endpoint
  const cmp = await call('u_bob', 'GET', `/api/friends/compare?id=u_alice&today=${TODAY}`);
  assert.equal(cmp.status, 200);
  assert.equal(cmp.body.summary.friend.sessions30d, 1);
  assert.equal(cmp.body.summary.me.sessions30d, 0);
  assert.equal((await call('u_carol', 'GET', `/api/friends/compare?id=u_alice&today=${TODAY}`)).status, 404);

  // Preview includes kudos
  const ovA = await call('u_alice', 'GET', '/api/friends');
  const prevA = await call('u_alice', 'GET', `/api/friends/preview?id=${ovA.body.friends[0].id}&today=${TODAY}`);
  assert.equal(prevA.status, 200);
  assert.equal(typeof prevA.body.kudos, 'object');

  // Invalid metric returns 400 bad-metric before scope check
  const badMet = await call('u_alice', 'POST', '/api/friends/challenges', {
    friendId: 'u_bob', metric: 'bogus', title: 'Bad', startDate: TODAY, endDate: TODAY,
  });
  assert.equal(badMet.status, 400);
  assert.equal(badMet.body.code, 'bad-metric');

  // Invalid calendar date returns 400 bad-dates
  const badDate = await call('u_alice', 'POST', '/api/friends/challenges', {
    friendId: 'u_bob', metric: 'sessions', title: 'Bad', startDate: '2026-02-31', endDate: '2026-03-05',
  });
  assert.equal(badDate.status, 400);
  assert.equal(badDate.body.code, 'bad-dates');

  // Challenges create -> list -> accept -> cancel (strips control/bidi chars)
  const chCreate = await call('u_alice', 'POST', '/api/friends/challenges', {
    friendId: 'u_bob',
    metric: 'sessions',
    title: 'Month\u0000\u202E Duel',
    startDate: TODAY,
    endDate: TODAY,
  });
  assert.equal(chCreate.status, 200);
  assert.equal(chCreate.body.challenge.status, 'pending');
  assert.equal(chCreate.body.challenge.title, 'Month Duel');

  const chListB = await call('u_bob', 'GET', `/api/friends/challenges?today=${TODAY}`);
  assert.equal(chListB.status, 200);
  assert.equal(chListB.body.challenges.length, 1);
  assert.equal(chListB.body.challenges[0].myScore, 0);
  assert.equal(chListB.body.challenges[0].peerScore, 1);
  assert.equal(chListB.body.challenges[0].leader, 'peer');

  const chAns = await call('u_bob', 'POST', '/api/friends/challenges/answer', { id: chCreate.body.challenge.id, accept: true });
  assert.equal(chAns.status, 200);
  assert.equal(chAns.body.challenge.status, 'active');

  const chCancel = await call('u_alice', 'POST', '/api/friends/challenges/cancel', { id: chCreate.body.challenge.id });
  assert.equal(chCancel.status, 200);
  assert.equal(chCancel.body.challenge.status, 'ended');

  // Pending challenge cancel hides from both users (no 0:0 ended scoreboard)
  const addDays = (iso, d) => new Date(Date.parse(iso + 'T12:00:00Z') + d * 86400000).toISOString().slice(0, 10);
  const chPend = await call('u_alice', 'POST', `/api/friends/challenges?today=${TODAY}`, {
    friendId: 'u_bob', metric: 'sessions', title: 'Cancel Me', startDate: TODAY, endDate: addDays(TODAY, 7),
  });
  assert.equal(chPend.status, 200);
  assert.equal((await call('u_alice', 'POST', `/api/friends/challenges/cancel?today=${TODAY}`, { id: chPend.body.challenge.id })).status, 200);
  assert.equal((await call('u_alice', 'GET', `/api/friends/challenges?today=${TODAY}`)).body.challenges.some(c => c.id === chPend.body.challenge.id), false);
  assert.equal((await call('u_bob', 'GET', `/api/friends/challenges?today=${TODAY}`)).body.challenges.some(c => c.id === chPend.body.challenge.id), false);

  // Finished challenge dismissed by Alice preserves winner status ('active' + finished: true) for Bob
  const chFin = await call('u_alice', 'POST', `/api/friends/challenges?today=${TODAY}`, {
    friendId: 'u_bob', metric: 'sessions', title: 'Finish Duel', startDate: addDays(TODAY, -7), endDate: TODAY,
  });
  assert.equal(chFin.status, 200);
  assert.equal((await call('u_bob', 'POST', `/api/friends/challenges/answer?today=${TODAY}`, { id: chFin.body.challenge.id, accept: true })).status, 200);
  const tomorrow = addDays(TODAY, 1);
  assert.equal((await call('u_alice', 'POST', `/api/friends/challenges/cancel?today=${tomorrow}`, { id: chFin.body.challenge.id })).status, 200);
  assert.equal((await call('u_alice', 'GET', `/api/friends/challenges?today=${tomorrow}`)).body.challenges.some(c => c.id === chFin.body.challenge.id), false);
  const bobFin = (await call('u_bob', 'GET', `/api/friends/challenges?today=${tomorrow}`)).body.challenges.find(c => c.id === chFin.body.challenge.id);
  assert.ok(bobFin);
  assert.equal(bobFin.status, 'active');
  assert.equal(bobFin.finished, true);
});

test('security regressions: block oracle, routine notes leak, subs customEx, non-string code, disabled-peer challenge, sharing log/export with TRAINERS=off', async t => {
  const h = await start(t, { TRAINERS: 'off' });
  const { call, dataDir } = h;

  // Seed Alice with routine/exercise/subCfg notes and custom sub exercise
  const aliceStatePath = path.join(dataDir, 'state-u_alice.json');
  const aliceState = JSON.parse(fs.readFileSync(aliceStatePath, 'utf8'));
  aliceState.customEx = [{ id: 'c_sub1', name: 'Incline DB Sub', bp: 'chest', eq: 'dumbbell' }];
  aliceState.routines[0].note = 'Secret routine note';
  aliceState.routines[0].ex[0].note = 'Secret ex note';
  aliceState.routines[0].ex[0].subs = ['c_sub1'];
  aliceState.routines[0].ex[0].subCfg = { c_sub1: { sets: 3, reps: 10, weight: 20, note: 'Secret sub note' } };
  fs.writeFileSync(aliceStatePath, JSON.stringify(aliceState));

  const sA = await call('u_alice', 'POST', '/api/friends/settings', { enabled: true, discoverable: false });
  const sB = await call('u_bob', 'POST', '/api/friends/settings', { enabled: true, discoverable: false });
  const consent = sA.body.consent;

  // Block oracle: Bob cannot block non-discoverable Alice, disabled Carol, or unknown ID
  assert.equal((await call('u_bob', 'POST', '/api/friends/block', { userId: 'u_alice' })).status, 404);
  assert.equal((await call('u_bob', 'POST', '/api/friends/block', { userId: 'u_carol' })).status, 404);
  assert.equal((await call('u_bob', 'POST', '/api/friends/block', { userId: 'u_missing' })).status, 404);

  // Non-string code payload returns 404 code-invalid (never HTTP 500)
  const nonStr = await call('u_bob', 'POST', '/api/friends/code/lookup', { code: { toString: 1 } });
  assert.equal(nonStr.status, 404);
  assert.equal(nonStr.body.code, 'code-invalid');

  // Connect Alice & Bob via QR code
  const mk = await call('u_alice', 'POST', '/api/friends/codes', { maxUses: 1, days: 7 });
  const rq = await call('u_bob', 'POST', '/api/friends/request', {
    code: mk.body.code,
    scopes: { metrics: 'view', plans: 'view', workouts: 'view', bodyweight: 'off' },
    consent,
  });
  await call('u_alice', 'POST', '/api/friends/request/answer', {
    id: rq.body.id,
    accept: true,
    scopes: { metrics: 'view', plans: 'view', workouts: 'view', bodyweight: 'off' },
    consent,
  });

  // Profile strips routine, exercise, and subCfg notes AND includes sub custom exercise metadata
  const prof = await call('u_bob', 'GET', `/api/friends/profile?id=u_alice&today=${TODAY}`);
  assert.equal(prof.status, 200);
  const r0 = prof.body.plans.routines[0];
  assert.equal(r0.note, undefined);
  assert.equal(r0.ex[0].note, undefined);
  assert.equal(r0.ex[0].subCfg.c_sub1.note, undefined);
  assert.equal(r0.ex[0].subCfg.c_sub1.sets, 3);
  assert.ok(prof.body.customEx.some(c => c.id === 'c_sub1' && c.name === 'Incline DB Sub'));

  // Sharing log & GDPR export work even with TRAINERS=off
  const logRes = await call('u_alice', 'GET', '/api/sharing/log');
  assert.equal(logRes.status, 200);
  assert.ok(logRes.body.log.some(e => e.ev === 'friend.accept'));

  const expRes = await call('u_alice', 'GET', '/api/sharing/export');
  assert.equal(expRes.status, 200);
  assert.ok(expRes.body.friends);
  assert.equal(expRes.body.friends.friendships.length, 1);
  assert.ok(!JSON.stringify(expRes.body.friends.codes).includes('hash'));

  // Blocking an active friend logs friend.block; opting out hides blocked names in GET /api/friends
  assert.equal((await call('u_alice', 'POST', '/api/friends/block', { userId: 'u_bob' })).status, 200);
  const logAfterBlk = await call('u_alice', 'GET', '/api/sharing/log');
  assert.ok(logAfterBlk.body.log.some(e => e.ev === 'friend.block'));
  await call('u_alice', 'POST', '/api/friends/settings', { enabled: false });
  const offList = await call('u_alice', 'GET', '/api/friends');
  assert.deepEqual(offList.body.blocks, []);

  // Re-enable Alice, unblock, reconnect, create challenge, disable Alice -> Bob answering returns 404 (not 403)
  await call('u_alice', 'POST', '/api/friends/settings', { enabled: true });
  await call('u_alice', 'POST', '/api/friends/unblock', { userId: 'u_bob' });
  const mk2 = await call('u_alice', 'POST', '/api/friends/codes', { maxUses: 1, days: 7 });
  const rq2 = await call('u_bob', 'POST', '/api/friends/request', {
    code: mk2.body.code,
    scopes: { metrics: 'view', plans: 'view', workouts: 'view', bodyweight: 'off' },
    consent,
  });
  await call('u_alice', 'POST', '/api/friends/request/answer', {
    id: rq2.body.id,
    accept: true,
    scopes: { metrics: 'view', plans: 'view', workouts: 'view', bodyweight: 'off' },
    consent,
  });
  const ch = await call('u_alice', 'POST', '/api/friends/challenges', {
    friendId: 'u_bob', metric: 'sessions', title: 'Race', startDate: TODAY, endDate: TODAY,
  });
  assert.equal(ch.status, 200);
  // Disable Alice directly on disk db.json (simulates admin disable)
  await call('u_admin', 'POST', '/api/admin/user/disable', { id: 'u_alice', disabled: true });
  const ansDisabled = await call('u_bob', 'POST', '/api/friends/challenges/answer', { id: ch.body.challenge.id, accept: true });
  assert.equal(ansDisabled.status, 404);
  assert.equal(ansDisabled.body.code, 'not-found');
  const stored = JSON.parse(fs.readFileSync(path.join(dataDir, 'friends.json'), 'utf8'));
  assert.equal(stored.challenges.find(c => c.id === ch.body.challenge.id).status, 'ended');
});

test('friendPushPayload translates challengeAccepted across locales', async () => {
  const { friendPushPayload } = await import('../friends/notify.js');
  const de = friendPushPayload('de', 'challengeAccepted', ['Max']);
  assert.equal(de.title, 'Herausforderung angenommen');
  assert.equal(de.body, 'Max hat deine Challenge angenommen.');
  assert.equal(de.url, '#/friends');
  const fr = friendPushPayload('fr', 'challengeAccepted', ['Max']);
  assert.equal(fr.body, 'Max a accepté votre défi.');
  const ptBR = friendPushPayload('pt-BR', 'challengeAccepted', ['Max']);
  assert.equal(ptBR.body, 'Max aceitou seu desafio.');
  const ja = friendPushPayload('ja', 'challengeAccepted', ['Max']);
  assert.equal(ja.body, 'Maxがあなたのチャレンジを受け入れました。');
});

test('same-day workout pagination preserves all workouts across page boundaries', async t => {
  const h = await start(t);
  const { call, dataDir } = h;
  fs.writeFileSync(path.join(dataDir, 'state-u_alice.json'), JSON.stringify({
    unit: 'kg', _rev: 3,
    routines: [],
    workouts: [
      { id: 'w_pm', name: 'Evening', d: TODAY, start: 3000, end: 5000, entries: [{ id: '0025', sets: [{ w: 80, r: 5, done: true }] }] },
      { id: 'w_noon', name: 'Noon', d: TODAY, start: 2000, end: 3000, entries: [{ id: '0025', sets: [{ w: 70, r: 5, done: true }] }] },
      { id: 'w_am', name: 'Morning', d: TODAY, start: 1000, end: 2000, entries: [{ id: '0025', sets: [{ w: 60, r: 5, done: true }] }] },
    ],
  }));
  const sA = await call('u_alice', 'POST', '/api/friends/settings', { enabled: true });
  await call('u_bob', 'POST', '/api/friends/settings', { enabled: true });
  const mk = await call('u_alice', 'POST', '/api/friends/codes', { maxUses: 1, days: 7 });
  const rq = await call('u_bob', 'POST', '/api/friends/request', { code: mk.body.code, scopes: { metrics: 'view', plans: 'view', workouts: 'view', bodyweight: 'off' }, consent: sA.body.consent });
  await call('u_alice', 'POST', '/api/friends/request/answer', { id: rq.body.id, accept: true, scopes: { metrics: 'view', plans: 'view', workouts: 'view', bodyweight: 'off' }, consent: sA.body.consent });

  const p1 = await call('u_bob', 'GET', `/api/friends/profile?id=u_alice&today=${TODAY}&limit=2`);
  assert.equal(p1.status, 200);
  assert.deepEqual(p1.body.workouts.list.map(w => w.id), ['w_pm', 'w_noon']);
  assert.ok(p1.body.workouts.next);

  const p2 = await call('u_bob', 'GET', `/api/friends/profile?id=u_alice&today=${TODAY}&limit=2&before=${encodeURIComponent(p1.body.workouts.next)}`);
  assert.equal(p2.status, 200);
  assert.deepEqual(p2.body.workouts.list.map(w => w.id), ['w_am']);
  assert.equal(p2.body.workouts.next, null);
});
