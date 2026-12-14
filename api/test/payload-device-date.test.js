/* The Coach's "today" is the person's own day (R7 follow-up). The app counts a programme's weeks,
 * this month's challenges and the food diary's days by the device's local date; the Coach payload
 * read the server's UTC date, so near midnight it could be a day off from the app. The app now
 * sends its local date (`date`, YYYY-MM-DD) with each Coach request; the payload uses it when it is
 * a real date within two days of the server's, and the server's date otherwise (an older app that
 * sends nothing, a scheduled review with no app behind it, or a date that cannot be the device's). */
import test from 'node:test';
import assert from 'node:assert/strict';
import { tempData, writeState, sampleState } from './helpers.mjs';

tempData();
const DIR = process.env.DATA_DIR;
const payload = await import('../coach/core/payload.js');

const routines = [{ id: 'push', name: 'Push', ex: [{ id: '0025', sets: 3, reps: 5, weight: 80 }] }];
// Started on a Monday; weeks start on Monday. Sunday 25 October is week 1, Monday 26 is week 2.
const S = {
  unit: 'kg', weekStart: 1, routines, week: { 1: ['push'] }, workouts: [],
  programmes: { p1: { id: 'p1', name: 'Block', at: 1, days: { 1: ['push'] }, weeks: [{}, {}, {}] } },
  programme: { id: 'p1', cycle: 1, bump: 0, startedOn: '2026-10-19' },
  coach: { consent: { agreedAt: 1 } }
};
// 23:30 UTC on Sunday: already Monday for someone in Zurich.
const NOW = Date.parse('2026-10-25T23:30:00Z');
const build = (opts, state = S) => payload.build(state, { handle: 'h'.repeat(16), kind: 'review', now: NOW, ...opts });

test('the device\'s date dates the payload and the programme week, as the app shows them', () => {
  const p = build({ date: '2026-10-26' });
  assert.equal(p.meta.today, '2026-10-26');
  assert.equal(p.plan.programmes[0].running.week, 2);
});

test('no date (an older app, a scheduled review): the server\'s date, as before', () => {
  const p = build({});
  assert.equal(p.meta.today, '2026-10-25');
  assert.equal(p.plan.programmes[0].running.week, 1);
});

test('a date behind the server\'s works too (west of UTC, just after midnight UTC)', () => {
  const p = build({ now: Date.parse('2026-10-26T02:00:00Z'), date: '2026-10-25' });
  assert.equal(p.meta.today, '2026-10-25');
  assert.equal(p.plan.programmes[0].running.week, 1);
});

test('a date that cannot be the device\'s is ignored: the server\'s date stands', () => {
  for (const date of ['2026-10-32', '2026-02-30', '2026/10/26', ' 2026-10-26', '2026-10-26T00:00', '2026-10-28', '2026-10-22', 20261026, null, {}, ['2026-10-26']]) {
    const p = build({ date });
    assert.equal(p.meta.today, '2026-10-25', JSON.stringify(date));
    assert.equal(p.plan.programmes[0].running.week, 1, JSON.stringify(date));
  }
  // Two days either way is still the device's (a clock a little off near midnight).
  assert.equal(build({ date: '2026-10-27' }).meta.today, '2026-10-27');
  assert.equal(build({ date: '2026-10-23' }).meta.today, '2026-10-23');
});

test('this month\'s challenges and the food diary\'s days follow the device\'s date too', () => {
  const state = {
    ...S,
    coach: { consent: { agreedAt: 1 }, share: { nutrition: true } },
    challenges: { '2026-11': { picked: [{ id: 'sessions', n: 12 }] }, '2026-10': { picked: [{ id: 'volume', n: 5000, u: 'kg' }] } },
    // A valid saved legacy row, as the diary writer/read path requires before counting it.
    foodLog: { f1: { d: '2026-11-01', name: 'QA oats', meal: 'snack', basis: 'g', amount: 100,
      per100: { kcal: 200, proteinG: 10, carbohydrateG: 20, fatG: 5 } } }
  };
  const now = Date.parse('2026-10-31T23:30:00Z');
  const local = build({ now, date: '2026-11-01' }, state);
  assert.equal(local.challenges.month, '2026-11');
  assert.deepEqual(local.nutrition.map(r => r.d), ['2026-11-01']);
  const server = build({ now }, state);
  assert.equal(server.challenges.month, '2026-10');
  assert.equal(server.nutrition, undefined);
});

test('each Coach route hands the request\'s date to the job', async () => {
  const cfg = await import('../coach/config.js');
  const jobs = await import('../coach/jobs.js');
  const { coachRoutes } = await import('../coach/routes.js');
  const { forcePrivilegeVerdict } = await import('../coach/adapters/spawn.js');
  forcePrivilegeVerdict({ ok: true, dropped: false, why: 'pinned by the test suite' });
  cfg.reset();
  cfg.save({ enabled: true, provider: 'fixture', auth: {}, models: {}, providerOptions: {}, boundUid: {}, caps: { perProfileDaily: 50, instanceDaily: 0 }, daily: null, log: [] });
  const seen = [];
  jobs.setProposalHook((uid, pending, job) => seen.push(job.date));
  const uid = 'u-date';
  writeState(DIR, uid, sampleState());
  const routes = coachRoutes({
    json: (res, status, body) => { res.status = status; res.body = body; },
    readBody: async req => req.body || {},
    readSession: () => ({ id: uid }),
    requireAdmin: () => true
  });
  const settle = async () => {
    const until = Date.now() + 15000;
    while (Date.now() < until) { if (!jobs.status(uid).job) return; await new Promise(r => setTimeout(r, 25)); }
    throw new Error('job never finished');
  };
  const call = async (key, body) => { const res = {}; await routes[key]({ body }, res); assert.equal(res.status, 202, JSON.stringify(res.body)); await settle(); };
  await call('POST /api/coach/review', { date: '2026-10-26' });
  await call('POST /api/coach/plan', { intake: { goal: 'muscle', experience: 'novice', daysPerWeek: 3, equipment: ['dumbbell', 'barbell'] }, date: '2026-10-27' });
  await call('POST /api/coach/review', {});
  jobs.setProposalHook(null);
  assert.deepEqual(seen, ['2026-10-26', '2026-10-27', null]);
});
