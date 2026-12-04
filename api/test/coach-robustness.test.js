/* Robustness of the optional Coach: the whole app must keep working when the AI is broken
 * or switched off, and nothing user-changing happens without an explicit yes.
 *
 * This file closes two gaps in the acceptance index (docs/acceptance/API_COVERAGE.md marks
 * `POST /api/coach/ask` and `POST /api/coach/forget` "None indexed"): the ask route is driven
 * through the real queue and the fixture provider, and the forget route through the real
 * clearUser. Beside them it pins the failure properties the B6 brief asks for at the layer the
 * other suites do not: the bounded timeout of a hung provider, the documented 429 for a spent
 * day, a malformed answer corrupting nothing, a failed question preserving a waiting proposal,
 * and the allowlist that keeps identity, media and unshared health out of the prompt.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { tempData, writeState, sampleState, D } from './helpers.mjs';

tempData();
const DIR = process.env.DATA_DIR;
const cfg = await import('../coach/config.js');
const jobs = await import('../coach/jobs.js');
const { coachRoutes } = await import('../coach/routes.js');
const { forcePrivilegeVerdict, run } = await import('../coach/adapters/spawn.js');
const { userMessageFor, USER_MESSAGE, classifyFailure } = await import('../coach/core/failure.js');

// The fixture provider spawns a child; pin the privilege verdict so the jobs run on any host,
// exactly as jobs.test.js and routes.test.js do.
forcePrivilegeVerdict({ ok: true, dropped: false, why: 'pinned by the test suite' });

const fresh = (patch = {}) => {
  cfg.reset();
  cfg.save({
    enabled: true, provider: 'fixture', auth: {}, models: {}, providerOptions: {}, boundUid: {},
    caps: { perProfileDaily: 10, instanceDaily: 0 }, daily: null, log: [], ...patch
  });
};

/** Drive the coach routes the way server.js does, with one fake set of helpers. `sessionId` is
 *  the uid `readSession` hands back as the session's user; null means "not signed in". */
function harness(sessionId = 'u-robust') {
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
const lastOutcome = uid => jobs.readUser(uid).history.at(-1);

/* ---------- /api/coach/ask, the route the acceptance index had no test for ---------- */

test('a question with no text is refused 400 before anything is queued', async () => {
  fresh();
  const uid = 'u-ask-empty';
  writeState(DIR, uid, sampleState());
  const call = harness(uid);
  for (const body of [{}, { text: '' }, { text: '   ' }, { text: 42 }]) {
    const r = await call('POST /api/coach/ask', body);
    assert.equal(r.status, 400, JSON.stringify(body));
    assert.deepEqual(r.body, { error: 'a question is required', code: 'invalid' });
  }
  assert.equal(jobs.capState(uid).used, 0, 'a refused body spends nothing');
});

test('the ask route needs a session, and answers 503 with the off class while the Coach is off', async () => {
  fresh();
  const anon = harness(null);
  assert.deepEqual((await anon('POST /api/coach/ask', { text: 'hi' })).body, { error: 'not signed in' });
  assert.equal((await anon('POST /api/coach/ask', { text: 'hi' })).status, 401);

  fresh({ enabled: false });
  const call = harness('u-ask-off');
  const r = await call('POST /api/coach/ask', { text: 'hi' });
  assert.equal(r.status, 503, JSON.stringify(r.body));
  assert.deepEqual(r.body, { error: 'the Coach is not set up on this instance', code: 'off' });
});

test('the ask route enforces consent server-side, with the consent class', async () => {
  fresh();
  const uid = 'u-ask-noconsent';
  writeState(DIR, uid, sampleState({ coach: {} }));
  const r = await harness(uid)('POST /api/coach/ask', { text: 'hi' });
  assert.equal(r.status, 403, JSON.stringify(r.body));
  assert.deepEqual(r.body, { error: 'the Coach needs your go-ahead first', code: 'consent' });
});

test('a question is accepted and runs through the queue as an ask job', async () => {
  fresh();
  const uid = 'u-ask-ok';
  writeState(DIR, uid, sampleState());
  const r = await harness(uid)('POST /api/coach/ask', { text: 'How many sets of dips?', lang: 'en' });
  assert.equal(r.status, 202, JSON.stringify(r.body));
  assert.ok(r.body.job && typeof r.body.job.id === 'string');
  await settle(uid);
  assert.equal(lastOutcome(uid).kind, 'ask', 'the job was logged as an ask');
});

test('the ask route answers 409 while a job is already running for the profile', async () => {
  fresh();
  const uid = 'u-ask-busy';
  writeState(DIR, uid, sampleState());
  jobs.enqueue(uid, { kind: 'review' });               // occupy the single-flight slot
  const r = await harness(uid)('POST /api/coach/ask', { text: 'another?' });
  assert.equal(r.status, 409, JSON.stringify(r.body));
  assert.match(r.body.error, /already thinking/);
  await settle(uid);
});

test('a malformed answer to a question is rejected and corrupts nothing, held proposal and all', async () => {
  fresh();
  const uid = 'u-ask-malformed';
  writeState(DIR, uid, sampleState());
  jobs.enqueue(uid, { kind: 'review' });                // hold a proposal, like a real failed question
  const held = await settle(uid);
  assert.equal(held.pending?.kind, 'review', 'a change-set proposal is waiting');
  const planId = held.pending.id;
  const before = JSON.stringify(jobs.readState(uid));
  const r = await harness(uid)('POST /api/coach/ask', { text: 'more volume?' });
  assert.equal(r.status, 202, JSON.stringify(r.body));
  const s = await settle(uid);
  // The fixture has no ask branch, so it answers in the review shape and validateAsk rejects it:
  // repairable, one repair round, then a clean failure rather than a half-accepted answer.
  assert.equal(s.last.errorClass, 'unusable');
  assert.equal(s.pending?.id, planId, 'the waiting proposal is preserved by the failed question');
  assert.equal(JSON.stringify(jobs.readState(uid)), before, 'the synced state is untouched');
});

/* ---------- /api/coach/forget, the other route with no indexed test ---------- */

test('forget clears everything held server-side, and still works when the Coach is off', async () => {
  fresh();
  const uid = 'u-forget-route';
  writeState(DIR, uid, sampleState());
  jobs.enqueue(uid, { kind: 'review' });
  const ready = await settle(uid);
  assert.ok(ready.pending, 'a proposal is held');
  assert.ok(jobs.readUser(uid).history.length, 'and a history');

  cfg.save({ enabled: false });                        // forget is a cleanup, not a guarded user route
  const r = await harness(uid)('POST /api/coach/forget', {});
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.deepEqual(r.body, { ok: true });
  assert.equal(jobs.status(uid).pending, null);
  assert.deepEqual(jobs.readUser(uid).history, []);
});

test('forget is refused 401 to someone not signed in', async () => {
  fresh();
  const r = await harness(null)('POST /api/coach/forget', {});
  assert.equal(r.status, 401);
  assert.deepEqual(r.body, { error: 'not signed in' });
});

/* ---------- the failure properties the B6 brief asks for ---------- */

test('a provider that never answers is killed at the timeout, not left to hang', async () => {
  const t0 = Date.now();
  const r = await run(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdin: '', timeoutMs: 200, asCoach: false });
  assert.equal(r.timedOut, true);
  assert.ok(Date.now() - t0 < 5000, `the child was killed in ${Date.now() - t0} ms, not left running`);
  // The pipeline turns that into the recoverable class and the one short line the chat shows.
  assert.equal(classifyFailure({ text: '', timedOut: true }), 'timeout');
  assert.equal(userMessageFor('timeout', null), 'The Coach took too long and gave up.');
  assert.ok(USER_MESSAGE.timeout.length <= 130, 'the line is one short line, not a paragraph');
});

test('a spent day is answered with the documented 429 rest-day message', async () => {
  fresh({ caps: { perProfileDaily: 1, instanceDaily: 0 } });
  const uid = 'u-cap-route';
  writeState(DIR, uid, sampleState());
  jobs.enqueue(uid, { kind: 'review' });
  await settle(uid);
  const r = await harness(uid)('POST /api/coach/ask', { text: 'one more' });
  assert.equal(r.status, 429, JSON.stringify(r.body));
  assert.deepEqual(r.body, { error: 'the Coach is taking a rest day, try again tomorrow', code: 'cap' });
});

test('a failed question leaves the unanswered plan proposal in place', async () => {
  fresh();
  const uid = 'u-ask-preserve';
  writeState(DIR, uid, sampleState());
  jobs.enqueue(uid, { kind: 'review' });
  const ready = await settle(uid);
  assert.equal(ready.pending?.kind, 'review', 'a change-set proposal is waiting');
  const planId = ready.pending.id;

  jobs.enqueue(uid, { kind: 'ask', note: 'why?' });
  const s = await settle(uid);
  assert.equal(s.last.errorClass, 'unusable', 'the question failed');
  assert.equal(s.pending?.id, planId, 'the waiting proposal is untouched by the failed question');
});

test('state-changing proposals wait for approval: resolve records a decision, never writes the plan', async () => {
  fresh();
  const uid = 'u-approval';
  writeState(DIR, uid, sampleState());
  const stateFile = `${DIR}/state-${uid}.json`;
  const before = fs.readFileSync(stateFile, 'utf8');

  jobs.enqueue(uid, { kind: 'create' });
  const s = await settle(uid);
  assert.equal(s.pending?.kind, 'create');
  assert.ok(s.pending.bundle, 'a plan bundle is held, not applied');
  assert.equal(fs.readFileSync(stateFile, 'utf8'), before, 'the plan was not written to synced state');

  const r = await harness(uid)('POST /api/coach/pending/resolve', { accepted: ['r1'] });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(fs.readFileSync(stateFile, 'utf8'), before, 'resolving still does not modify the plan');
  const decided = jobs.readUser(uid).history.at(-1);
  assert.equal(decided.outcome, 'applied', 'the decision is recorded, not a write to the plan');
  assert.equal(decided.accepted, 1, 'one accepted change');
  assert.equal(jobs.status(uid).pending, null, 'the held proposal is cleared after the decision');
});

test('with the Coach off, publicConfig() is null, so a signed-in /api/config.coach is null', () => {
  fresh({ enabled: false });
  assert.equal(cfg.isEnabled(), false);
  // server.js spreads { coach: coachConfig.publicConfig() } only when there is a session (server.js:2634);
  // off means publicConfig() is null, so /api/config.coach is null and the Coach UI never mounts.
  assert.equal(cfg.publicConfig(), null, 'publicConfig() is null, so /api/config does not advertise a Coach');
});

test('the prompt payload is an allowlist: identity and set media never leave', async () => {
  const payloadLib = await import('../coach/core/payload.js');
  // Seed the state with exactly the fields that must never reach a provider, plus a set whose
  // media url is the thing cleanSet deliberately drops. `handle` is the opaque 16-char pseudonym
  // the prompt carries instead of any id or name (core/payload.js build: meta.profile).
  const poisoned = sampleState({
    displayName: 'Alex Secret',
    email: 'alex@example.test',
    pushSubs: [{ endpoint: 'https://push.example/secret' }],
    theme: 'dark',
    invite: { code: 'inv-secret' },
    coach: { ...sampleState().coach, share: { records: true, measurements: true, health: false, nutrition: false } },
    workouts: [{
      id: 'w-probe', d: D('2026-07-20'), name: 'MediaProbe', start: 1, end: 2,
      entries: [{ id: '0001', sets: [{ w: 137, r: 6, done: true, media: 'https://media.example/secret.mp4' }] }]
    }]
  });
  const p = payloadLib.build(poisoned, { handle: 'h'.repeat(16), kind: 'ask', note: 'more volume?' });
  const text = JSON.stringify(p);
  // Positive control first: the probe workout and its set are actually in the payload, so the
  // media absence below is the allowlist's doing, not a window that dropped the whole workout.
  assert.ok(text.includes('MediaProbe'), 'the probe workout is in the window');
  assert.ok(text.includes('"w":137'), 'and its set, through the same cleanSet that drops the media field');
  for (const secret of ['Alex Secret', 'alex@example.test', 'https://push.example/secret', 'dark', 'inv-secret', 'https://media.example/secret.mp4']) {
    assert.ok(!text.includes(secret), `${secret} must not reach the provider`);
  }
  assert.equal(p.meta.profile, 'h'.repeat(16), 'the opaque handle, never an id or name');
});

test('health check-ins and phone vitals ride along only when the person shares them', async () => {
  const payloadLib = await import('../coach/core/payload.js');
  // Health reads S.dayForm (recent daily-form check-ins) and opts.vitals (the phone's summary),
  // not any S.health field — so seed those, with dates pinned recent by D().
  const day = D('2026-07-20');
  const base = sampleState({ dayForm: { [day]: { sleep: 3, energy: 4, sore: 2, stress: 3 } } });
  const opts = { handle: 'h'.repeat(16), kind: 'ask', note: 'how am I?', vitals: { sleep: { v: 7 * 60 }, rhr: { v: 55, d: day } } };

  const off = payloadLib.build({ ...base, coach: { ...base.coach, share: { health: false } } }, opts);
  assert.equal(off.health, undefined, 'health stays home unless the person shares it');

  const on = payloadLib.build({ ...base, coach: { ...base.coach, share: { health: true } } }, opts);
  assert.ok(on.health, 'with health shared, the recent check-ins and phone vitals ride along');
  assert.equal(on.health.checkins[0].sleep, 3, 'the daily-form check-in made it');
  assert.equal(on.health.vitals.rhr.v, 55, 'and so did the phone vitals summary');
});