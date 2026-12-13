/* A resolve names the plan it was decided against (C2): an optional `planHash` that must
 * match the plan on record, or the resolve is refused with 409 and changes nothing. Absent,
 * resolving behaves exactly as before. */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { tempData, writeState, sampleState } from './helpers.mjs';

tempData();
const DIR = process.env.DATA_DIR;
const cfg = await import('../coach/config.js');
const jobs = await import('../coach/jobs.js');
const payloadLib = await import('../coach/core/payload.js');
const { coachRoutes } = await import('../coach/routes.js');
const { forcePrivilegeVerdict } = await import('../coach/adapters/spawn.js');

forcePrivilegeVerdict({ ok: true, dropped: false, why: 'pinned by the test suite' });

const fresh = (patch = {}) => {
  cfg.reset();
  cfg.save({
    enabled: true, provider: 'fixture', auth: {}, models: {}, providerOptions: {}, boundUid: {},
    caps: { perProfileDaily: 10, instanceDaily: 0 }, daily: null, log: [], ...patch
  });
};

function harness(sessionId) {
  const routes = coachRoutes({
    json: (res, status, body) => { res.status = status; res.body = body; },
    readBody: async req => req.body || {},
    readSession: () => (sessionId ? { id: sessionId } : null),
    requireAdmin: () => true
  });
  return async (key, body) => { const res = {}; await routes[key]({ body }, res); return res; };
}

async function settle(uid, ms = 15000) {
  const until = Date.now() + ms;
  while (Date.now() < until) {
    const s = jobs.status(uid);
    if (!s.job) return s;
    await new Promise(r => setTimeout(r, 25));
  }
  throw new Error('job never finished');
}

const currentHash = uid => jobs.hashPlan(payloadLib.canonicalPlan(jobs.readState(uid)));

async function reviewed(uid) {
  fresh();
  writeState(DIR, uid, sampleState());
  jobs.enqueue(uid, { kind: 'review' });
  const s = await settle(uid);
  assert.equal(s.pending?.kind, 'review', 'a change-set proposal is waiting');
  return s;
}

test('without a planHash, resolving behaves exactly as before', async () => {
  const uid = 'u-resolve-legacy';
  const s = await reviewed(uid);
  const r = await harness(uid)('POST /api/coach/pending/resolve', { accepted: ['c1'], rejected: ['c2'] });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.deepEqual(r.body, { ok: true });
  assert.equal(jobs.status(uid).pending, null, 'the proposal is cleared');
  const decided = jobs.readUser(uid).history.at(-1);
  assert.equal(decided.outcome, 'applied');
  assert.equal(decided.accepted, 1);
  assert.equal(decided.id, s.pending.id);
});

test('with a matching planHash, the resolve is recorded', async () => {
  const uid = 'u-resolve-match';
  await reviewed(uid);
  const r = await harness(uid)('POST /api/coach/pending/resolve', { accepted: ['c1'], planHash: currentHash(uid) });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(jobs.status(uid).pending, null);
  assert.equal(jobs.readUser(uid).history.at(-1).outcome, 'applied');
});

test('with a planHash from before the plan moved, the resolve is refused and changes nothing', async () => {
  const uid = 'u-resolve-stale';
  const s = await reviewed(uid);
  const decidedHash = currentHash(uid);
  const historyBefore = JSON.stringify(jobs.readUser(uid).history);
  // The plan moves after the proposal was computed: one more set, as if by hand.
  const moved = sampleState();
  moved.routines[0].ex[0].sets = 5;
  writeState(DIR, uid, moved);
  assert.notEqual(currentHash(uid), decidedHash, 'the fixture really moved the plan hash');

  const r = await harness(uid)('POST /api/coach/pending/resolve', { accepted: ['c1'], planHash: decidedHash });
  assert.equal(r.status, 409, JSON.stringify(r.body));
  assert.equal(r.body.code, 'stale');
  // The words are not new: the stale-change line the app already shows, reused verbatim.
  const chat = fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'frontend', 'src', 'views', 'CoachChat.jsx'), 'utf8');
  assert.ok(typeof r.body.error === 'string' && r.body.error.length, 'a typed error with words');
  assert.ok(chat.includes(r.body.error), 'the 409 words already exist in the app');
  assert.equal(jobs.status(uid).pending?.id, s.pending.id, 'the proposal still waits');
  assert.equal(JSON.stringify(jobs.readUser(uid).history), historyBefore, 'no decision recorded');

  // Deciding against the plan as it stands now goes through.
  const retry = await harness(uid)('POST /api/coach/pending/resolve', { accepted: ['c1'], planHash: currentHash(uid) });
  assert.equal(retry.status, 200, JSON.stringify(retry.body));
  assert.equal(jobs.status(uid).pending, null);
});

test('resolving with nothing waiting is still a no-op, with or without a planHash', async () => {
  fresh();
  const uid = 'u-resolve-empty';
  writeState(DIR, uid, sampleState());
  const call = harness(uid);
  assert.deepEqual((await call('POST /api/coach/pending/resolve', { accepted: ['c1'], planHash: 'deadbeefdeadbeef' })).body, { ok: true });
  assert.deepEqual((await call('POST /api/coach/pending/resolve', { accepted: ['c1'] })).body, { ok: true });
  assert.deepEqual(jobs.readUser(uid).history, [], 'no decision recorded for nothing');
});

test('an empty planHash carries no claim and resolves as before', async () => {
  const uid = 'u-resolve-empty-hash';
  await reviewed(uid);
  const r = await harness(uid)('POST /api/coach/pending/resolve', { accepted: ['c1'], planHash: '' });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(jobs.status(uid).pending, null);
});
