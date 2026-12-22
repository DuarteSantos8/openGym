/* Intervals.icu (integrations/providers/intervals.js): a workout's sets in Intervals.icu's
 * strength format, finding the watch's recording of the session, and the deliveries against a
 * fake Intervals.icu, so nothing here ever leaves the machine. Plus what events.js now carries
 * for it: the person's own exercise names, what each exercise works, and edits. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const { exerciseFor, strengthFor, findRecording, intervalsProvider, categoryOf, muscleOf, localTime, WAIT_MS, LOOK_AGAIN_MS, LOOK_SOON_MS, SOON_MS, lookAgainAfter, API, planEvents, isoPlus, PLAN_DAYS } = await import('../integrations/providers/intervals.js');
const { detectEvents, eventData, workoutPayload, UPDATE_EVENT } = await import('../integrations/events.js');
const { createIntegrations } = await import('../integrations/index.js');

const NOW = Date.parse('2026-02-10T13:06:00Z');
const START = Date.parse('2026-02-10T12:15:00Z');
const END = START + 50 * 60_000;
const KEY = 'k'.repeat(24);

const workout = (extra = {}) => ({
  id: 'w_1', name: 'Push day', date: '2026-02-10',
  startedAt: new Date(START).toISOString(), endedAt: new Date(END).toISOString(), durationMin: 50,
  timeZone: 'America/New_York', unit: 'lb',
  exercises: [
    { id: '0025', name: 'barbell bench press', bodyPart: 'chest', target: 'pectorals', equipment: 'barbell', sets: [{ weight: 45, reps: 10, warmup: true }, { weight: 100, reps: 8, rpe: 8 }, { weight: 100, reps: 7, rir: 1 }] },
    { id: 'c_knee', name: 'Band Knee Drive', bodyPart: 'upper legs', target: 'hip flexors', superset: 'A', sets: [{ reps: 10 }, { reps: 10 }] },
  ],
  ...extra,
});

/* ---------- the strength data ---------- */

test('a lift goes over in kg with its measure, muscles and set types', () => {
  const ex = exerciseFor(workout().exercises[0], 'lb');
  assert.equal(ex.name, 'Barbell Bench Press', 'catalogue names read like the app shows them');
  assert.equal(ex.measure, 'weight_reps');
  assert.equal(ex.category, 'chest');
  assert.deepEqual(ex.muscles, ['chest']);
  assert.deepEqual(ex.sets, [
    { type: 'warmup', reps: 10, kg: 20.412 },
    { type: 'normal', reps: 8, kg: 45.359, rpe: 8 },
    { type: 'normal', reps: 7, kg: 45.359, rpe: 9 },
  ]);
});

test('the person\'s own exercise keeps its name; bodyweight, holds, assisted, per side and cardio', () => {
  const own = exerciseFor(workout().exercises[1], 'lb');
  assert.equal(own.name, 'Band Knee Drive');
  assert.equal(own.measure, 'reps');
  assert.equal(own.superset, 'A');
  assert.deepEqual(own.muscles, ['hip-flexors']);
  assert.equal(own.category, 'legs');

  assert.equal(exerciseFor({ name: 'plank', sets: [{ seconds: 45 }] }).measure, 'time');
  assert.equal(exerciseFor({ name: 'weighted plank', sets: [{ seconds: 45, weight: 10 }] }).measure, 'weight_time');
  assert.equal(exerciseFor({ name: 'pull up (assisted)', assisted: true, sets: [{ weight: 30, reps: 6 }] }).measure, 'assisted_reps');
  assert.equal(exerciseFor({ name: 'dip', equipment: 'body weight', sets: [{ weight: 10, reps: 6 }] }).measure, 'weighted_reps');

  const side = exerciseFor({ name: 'lunge', sets: [{ sides: { left: { reps: 8, weight: 20 }, right: { reps: 7, weight: 22 } } }] }, 'kg');
  assert.equal(side.per_side, true);
  assert.deepEqual(side.sets, [{ type: 'normal', reps: 8, kg: 22 }]);

  const bike = exerciseFor({ name: 'stationary bike', bodyPart: 'cardio', sets: [{ minutes: 4 }] });
  assert.equal(bike.measure, 'time');
  assert.deepEqual(bike.sets, [{ type: 'normal', seconds: 240 }]);
  assert.equal(exerciseFor({ name: 'run', sets: [{ minutes: 20, distanceKm: 3.1 }] }).measure, 'distance_time');
  assert.equal(exerciseFor({ name: 'empty', sets: [] }), null);
});

test('every catalogue body part and muscle has a place in Intervals.icu\'s words', async () => {
  const { LIBRARY } = await import('../coach/core/library.js');
  const allowedCat = ['abs', 'arms', 'back', 'calves', 'cardio', 'chest', 'endurance', 'full-body', 'legs', 'shoulders'];
  const allowedMuscle = ['abductors', 'abs', 'adductors', 'biceps', 'brachialis', 'calves', 'chest', 'forearms', 'glutes', 'hamstrings', 'hip-flexors', 'lats', 'lower-back', 'neck', 'obliques', 'quads', 'serratus', 'shoulders', 'soleus', 'tibialis', 'traps', 'triceps'];
  for (const bp of new Set(LIBRARY.map(e => e.bp))) {
    if (bp === 'neck') continue; // Intervals.icu has no neck category; the muscle still says it
    assert.ok(allowedCat.includes(categoryOf(bp)), 'body part ' + bp);
  }
  for (const tg of new Set(LIBRARY.map(e => e.tg))) {
    if (tg === 'cardiovascular system') { assert.equal(muscleOf(tg), null); continue; }
    assert.ok(allowedMuscle.includes(muscleOf(tg)), 'muscle ' + tg);
  }
  // A person's own exercise is named with the app's muscle picker (create_exercise, the form).
  const { createExerciseTool } = await import('../../mcp/src/routine-tools.js').catch(() => ({}));
  const picker = createExerciseTool?.schema.primary_muscles.unwrap().element.options
    || ['trapezius', 'front-delts', 'side-delts', 'rear-delts', 'chest', 'lats', 'upper-back', 'serratus', 'biceps', 'triceps', 'forearm', 'abs', 'obliques', 'lower-back', 'gluteal', 'quadriceps', 'hamstring', 'adductors', 'hip-flexors', 'calves', 'tibialis'];
  for (const m of picker) assert.ok(allowedMuscle.includes(muscleOf(m)), 'picker muscle ' + m);
});

test('strengthFor tags the sets with the workout and leaves out a workout with none', () => {
  const s = strengthFor(workout());
  assert.equal(s.external_id, 'opengym:w_1');
  assert.equal(s.exercises.length, 2);
  assert.equal(strengthFor(workout({ exercises: [{ id: '0025', name: 'x', sets: [] }] })), null);
});

/* ---------- finding the recording ---------- */

const act = (id, startMs, minutes, extra = {}) => ({ id, type: 'WeightTraining', name: 'Strength Training', start_date: new Date(startMs).toISOString().slice(0, 19) + 'Z', elapsed_time: minutes * 60, ...extra });

test('the recording is the strength activity that started with the workout, or covers most of it', () => {
  const at = { start: START, end: END, zone: 'America/New_York', ext: 'opengym:w_1' };
  assert.equal(findRecording([act('a', START + 40_000, 50)], at)?.id, 'a', 'started 40 s later');
  assert.equal(findRecording([act('a', START - 9 * 60_000, 60)], at)?.id, 'a', 'started 9 min before');
  assert.equal(findRecording([act('a', START + 15 * 60_000, 40)], at)?.id, 'a', 'late start but inside the workout');
  assert.equal(findRecording([act('a', START + 3 * 3600_000, 50)], at), null, 'a later session the same day');
  assert.equal(findRecording([act('a', START, 50, { type: 'Run' })], at), null, 'not a strength activity');
  assert.equal(findRecording([act('a', START, 50, { external_id: 'opengym:w_1' })], at), null, 'openGym\'s own copy never counts');
  assert.equal(findRecording([act('far', START + 8 * 60_000, 20), act('near', START + 60_000, 49)], at)?.id, 'near', 'the one that covers most');
  // Only a local start: read in the workout's zone (New York is UTC-5 in February).
  assert.equal(findRecording([{ id: 'l', type: 'WeightTraining', start_date_local: '2026-02-10T07:15:28', elapsed_time: 3000 }], at)?.id, 'l');
  assert.equal(findRecording([act('a', START, 50)], { ...at, start: NaN }), null);
});

test('another logging app\'s copy of the session is not the recording', () => {
  const at = { start: START, end: END, zone: 'America/New_York', ext: 'opengym:w_1' };
  // Hevy's copy came first, 3 minutes after the start; the watch's upload was still on its way.
  const hevy = act('h', START + 3 * 60_000, 1, { source: 'HEVY', name: 'Push day' });
  assert.equal(findRecording([hevy], at), null, 'keep waiting for the watch');
  assert.equal(findRecording([hevy, act('watch', START, 50, { source: 'OAUTH_CLIENT' })], at)?.id, 'watch');
  assert.equal(findRecording([act('strava', START, 50, { source: 'STRAVA' })], at)?.id, 'strava', 'a recording that came through Strava counts');
});

test('localTime is the wall clock of the zone', () => {
  assert.equal(localTime(START, 'America/New_York'), '2026-02-10T07:15:00');
  assert.equal(localTime(START, 'UTC'), '2026-02-10T12:15:00');
});

/* ---------- deliveries against a fake Intervals.icu ---------- */

function fakeIcu(routes = {}) {
  const calls = [];
  const fetchFn = async (url, opts) => {
    const u = new URL(url);
    const p = u.pathname.replace('/api/v1', '');
    const body = opts.body ? JSON.parse(opts.body) : undefined;
    calls.push({ method: opts.method, path: p, query: Object.fromEntries(u.searchParams), body, auth: opts.headers.Authorization });
    const h = routes[opts.method + ' ' + p] || routes[opts.method + ' ' + p.replace(/\/[^/]+$/, '/:id')];
    const [status, data] = h ? h(body, p) : [404, { error: 'not here' }];
    return { status, json: async () => (data === undefined ? Promise.reject(new Error('no body')) : data) };
  };
  return { calls, fetchFn };
}
const reveal = name => (name === 'key' ? KEY : null);
const jobFor = (w, extra = {}) => ({ id: 'evt_1', ev: 'workout.finished', createdAt: NOW, payload: { data: { workout: w } }, ...extra });
const INFO = { athleteId: '0', fallback: 'on', rename: 'on' };

test('the sets go onto the watch recording, which takes the workout\'s name', async () => {
  const icu = fakeIcu({
    'GET /athlete/0/activities': () => [200, [act('i9', START + 30_000, 50), act('i8', START - 5 * 3600_000, 30, { type: 'Run' })]],
    'GET /activity/:id': () => [200, { id: 'i9', name: 'Strength Training', strength: null }],
    'PUT /activity/:id': () => [200, { id: 'i9' }],
  });
  const p = intervalsProvider({ fetchFn: icu.fetchFn, now: () => NOW, version: 't' });
  const res = await p.deliver(jobFor(workout()), reveal, { info: INFO });
  assert.equal(res.ok, true, JSON.stringify(res));
  assert.equal(icu.calls[0].auth, 'Basic ' + Buffer.from('API_KEY:' + KEY).toString('base64'));
  assert.deepEqual(icu.calls[0].query, { oldest: '2026-02-09', newest: '2026-02-11' });
  const put = icu.calls.find(c => c.method === 'PUT');
  assert.equal(put.path, '/activity/i9');
  assert.equal(put.body.name, 'Push day');
  assert.equal(put.body.strength.external_id, 'opengym:w_1');
  assert.equal(put.body.strength.exercises[1].name, 'Band Knee Drive');
  assert.ok(!icu.calls.some(c => c.method === 'POST' || c.method === 'DELETE'));
});

test('a name the person gave the recording stays, and so do another app\'s sets', async () => {
  const named = fakeIcu({
    'GET /athlete/0/activities': () => [200, [act('i9', START, 50, { name: 'Morning lift' })]],
    'GET /activity/:id': () => [200, { id: 'i9', name: 'Morning lift' }],
    'PUT /activity/:id': () => [200, {}],
  });
  await intervalsProvider({ fetchFn: named.fetchFn, now: () => NOW }).deliver(jobFor(workout()), reveal, { info: INFO });
  assert.equal(named.calls.find(c => c.method === 'PUT').body.name, undefined);

  const hevy = fakeIcu({
    'GET /athlete/0/activities': () => [200, [act('i9', START, 50)]],
    'GET /activity/:id': () => [200, { id: 'i9', strength: { source: 'HEVY', external_id: 'hevy-1', exercises: [{ name: 'Squat', sets: [{ reps: 5 }] }] } }],
  });
  const res = await intervalsProvider({ fetchFn: hevy.fetchFn, now: () => NOW }).deliver(jobFor(workout()), reveal, { info: INFO });
  assert.equal(res.ok, true);
  assert.match(res.msg, /another app/);
  assert.ok(!hevy.calls.some(c => c.method === 'PUT'));
});

test('only Hevy\'s copy there: openGym waits, and the watch\'s recording gets the sets when it lands', async () => {
  let acts = [act('h', START + 3 * 60_000, 1, { source: 'HEVY' })];
  const icu = fakeIcu({
    'GET /athlete/0/activities': () => [200, acts],
    'GET /activity/:id': (_, p) => [200, p.endsWith('/watch') ? { id: 'watch', name: 'Strength Training', strength: null } : { id: 'h', strength: { source: 'HEVY', exercises: [{ name: 'Face Pull', sets: [{ reps: 12 }] }] } }],
    'PUT /activity/:id': () => [200, {}],
  });
  const p = intervalsProvider({ fetchFn: icu.fetchFn, now: () => NOW });
  assert.deepEqual(await p.deliver(jobFor(workout()), reveal, { info: INFO }), { defer: LOOK_SOON_MS });
  assert.ok(!icu.calls.some(c => c.method === 'PUT' || c.path === '/activity/h'), 'Hevy\'s copy left alone');
  acts = [...acts, act('watch', START, 50, { source: 'OAUTH_CLIENT' })];
  const res = await p.deliver(jobFor(workout()), reveal, { info: INFO });
  assert.equal(res.ok, true);
  const put = icu.calls.find(c => c.method === 'PUT');
  assert.equal(put.path, '/activity/watch');
  assert.equal(put.body.name, 'Push day');
});

test('no recording yet: look again later, then an activity of its own after the wait', async () => {
  const icu = fakeIcu({
    'GET /athlete/0/activities': () => [200, []],
    'POST /athlete/0/activities/manual': () => [201, { id: 'i77' }],
  });
  const p = intervalsProvider({ fetchFn: icu.fetchFn, now: () => NOW });
  assert.deepEqual(await p.deliver(jobFor(workout()), reveal, { info: INFO }), { defer: LOOK_SOON_MS });
  // After the first half hour it looks less often.
  assert.deepEqual(await p.deliver(jobFor(workout(), { createdAt: NOW - SOON_MS - 1 }), reveal, { info: INFO }), { defer: LOOK_AGAIN_MS });
  const late = await p.deliver(jobFor(workout(), { createdAt: NOW - WAIT_MS - 1 }), reveal, { info: INFO });
  assert.equal(late.ok, true);
  const post = icu.calls.find(c => c.method === 'POST');
  assert.equal(post.body.type, 'WeightTraining');
  assert.equal(post.body.external_id, 'opengym:w_1');
  assert.equal(post.body.start_date_local, '2026-02-10T07:15:00');
  assert.equal(post.body.elapsed_time, 50 * 60);
  assert.equal(post.body.strength.exercises.length, 2);

  // Switched off: nothing of its own.
  const off = fakeIcu({ 'GET /athlete/0/activities': () => [200, []] });
  const r2 = await intervalsProvider({ fetchFn: off.fetchFn, now: () => NOW }).deliver(jobFor(workout(), { createdAt: NOW - WAIT_MS - 1 }), reveal, { info: { ...INFO, fallback: 'off' } });
  assert.equal(r2.ok, true);
  assert.ok(!off.calls.some(c => c.method === 'POST'));
});

test('a recording that arrives after openGym\'s own copy takes the sets, and the copy goes', async () => {
  const icu = fakeIcu({
    'GET /athlete/0/activities': () => [200, [act('mine', START, 50, { external_id: 'opengym:w_1', source: 'MANUAL' }), act('watch', START + 20_000, 51)]],
    'GET /activity/:id': () => [200, { id: 'watch', name: 'Strength Training' }],
    'PUT /activity/:id': () => [200, {}],
    'DELETE /activity/:id': () => [200, undefined],
  });
  const res = await intervalsProvider({ fetchFn: icu.fetchFn, now: () => NOW }).deliver(jobFor(workout(), { ev: UPDATE_EVENT }), reveal, { info: INFO });
  assert.equal(res.ok, true);
  assert.equal(icu.calls.find(c => c.method === 'PUT').path, '/activity/watch');
  assert.equal(icu.calls.find(c => c.method === 'DELETE').path, '/activity/mine');

  // Only openGym's copy there: an edit updates it.
  const only = fakeIcu({
    'GET /athlete/0/activities': () => [200, [act('mine', START, 50, { external_id: 'opengym:w_1' })]],
    'PUT /activity/:id': () => [200, {}],
  });
  await intervalsProvider({ fetchFn: only.fetchFn, now: () => NOW }).deliver(jobFor(workout(), { ev: UPDATE_EVENT }), reveal, { info: INFO });
  assert.equal(only.calls.find(c => c.method === 'PUT').path, '/activity/mine');
  assert.ok(!only.calls.some(c => c.method === 'DELETE'));
});

test('refusals, limits and the test button', async () => {
  const bad = fakeIcu({ 'GET /athlete/0/activities': () => [401, {}] });
  const r1 = await intervalsProvider({ fetchFn: bad.fetchFn, now: () => NOW }).deliver(jobFor(workout()), reveal, { info: INFO });
  assert.equal(r1.gone, true);
  assert.equal(r1.code, 'reconnect');

  const busy = fakeIcu({ 'GET /athlete/0/activities': () => [429, {}] });
  const r2 = await intervalsProvider({ fetchFn: busy.fetchFn, now: () => NOW }).deliver(jobFor(workout()), reveal, { info: INFO });
  assert.equal(r2.retry, true);
  assert.equal(r2.retryAfterMs, 60_000);

  const down = intervalsProvider({ fetchFn: async () => { throw new Error('ECONNRESET'); }, now: () => NOW });
  assert.equal((await down.deliver(jobFor(workout()), reveal, { info: INFO })).code, 'network');

  const test = fakeIcu({ 'GET /athlete/i42': () => [200, { id: 'i42' }] });
  const r3 = await intervalsProvider({ fetchFn: test.fetchFn, now: () => NOW }).deliver({ ev: 'test', payload: {} }, reveal, { info: { athleteId: 'i42' } });
  assert.equal(r3.ok, true);
  assert.deepEqual(test.calls.map(c => c.method + ' ' + c.path), ['GET /athlete/i42']);

  assert.equal((await intervalsProvider({ fetchFn: test.fetchFn }).deliver(jobFor(workout()), () => null, { info: INFO })).gone, true);
  const none = await intervalsProvider({ fetchFn: test.fetchFn }).deliver(jobFor(workout({ exercises: [] })), reveal, { info: INFO });
  assert.equal(none.ok, true);
});

test('the connect form checks the key and the athlete id', () => {
  const p = intervalsProvider({});
  assert.throws(() => p.connect({ apiKey: 'short' }), e => e.code === 'key');
  assert.throws(() => p.connect({ apiKey: KEY, athleteId: 'bob' }), e => e.code === 'athlete');
  const made = p.connect({ apiKey: '  ' + KEY + ' ', athleteId: 'i42', fallback: false });
  assert.deepEqual(made.secrets, { key: KEY });
  assert.deepEqual(made.info, { athleteId: 'i42', fallback: 'off', rename: 'on' });
  assert.deepEqual(made.events, ['workout.finished', UPDATE_EVENT]);
  assert.equal(p.connect({ apiKey: KEY }).info.athleteId, '0');
  assert.deepEqual(p.update({ fallback: true, paused: true }, { info: made.info }), { info: { athleteId: 'i42', fallback: 'on', rename: 'on' }, paused: true });
});

/* ---------- what events.js carries for it ---------- */

const doc = (workouts, extra = {}) => ({
  unit: 'lb',
  customEx: [{ id: 'c_knee', n: 'Band Knee Drive', bp: 'upper legs', tg: 'hip flexors', custom: true }],
  workouts, ...extra,
});
const logged = (extra = {}) => ({
  id: 'w_1', d: '2026-02-10', name: 'Push day', start: START, end: END, prs: [],
  entries: [
    { id: '0025', sets: [{ w: 100, r: 8, done: true }, { w: 100, r: 8, done: false }] },
    { id: 'c_knee', sg: 'A', target: { assisted: false }, sets: [{ r: 10, done: true, failure: true }] },
  ],
  ...extra,
});

test('the workout payload names the person\'s own exercises and says what each works', () => {
  const w = workoutPayload(logged(), doc([]));
  assert.deepEqual(w.exercises[0], { id: '0025', name: 'barbell bench press', bodyPart: 'chest', target: 'pectorals', equipment: 'barbell', sets: [{ weight: 100, reps: 8 }] });
  assert.deepEqual(w.exercises[1], { id: 'c_knee', name: 'Band Knee Drive', bodyPart: 'upper legs', target: 'hip flexors', superset: 'A', sets: [{ reps: 10, failure: true }] });
  // An older custom exercise with `name` still reads.
  assert.equal(workoutPayload(logged(), doc([], { customEx: [{ id: 'c_knee', name: 'Old style' }] })).exercises[1].name, 'Old style');
});

test('an edit is an event only when asked for, once per version', () => {
  const before = doc([logged()]);
  const edited = doc([logged({ entries: [{ id: '0025', sets: [{ w: 105, r: 8, done: true }] }] })]);
  const now = END + 60_000;
  assert.deepEqual(detectEvents(before, edited, { now }), [], 'webhooks never hear of edits');
  const evs = detectEvents(before, edited, { now, updates: true });
  assert.equal(evs.length, 1);
  assert.equal(evs[0].type, UPDATE_EVENT);
  assert.match(evs[0].entity, /^w_1:[A-Za-z0-9_-]{12}$/);
  assert.equal(eventData(evs[0], edited).workout.exercises[0].sets[0].weight, 105);
  // The same document pushed again (a re-sync) is no edit.
  assert.deepEqual(detectEvents(edited, structuredClone(edited), { now, updates: true }), []);
  // An old workout edited is not news.
  assert.deepEqual(detectEvents(before, edited, { now: now + 30 * 86400_000, updates: true }), []);
});

test('the hub queues finished and edited workouts for an Intervals.icu connection', async () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gym-icu-'));
  const icu = fakeIcu({
    'GET /athlete/0/activities': () => [200, [act('watch', START + 20_000, 51)]],
    'GET /activity/:id': () => [200, { id: 'watch', name: 'Strength Training' }],
    'PUT /activity/:id': () => [200, {}],
  });
  let t = START - 3600_000;
  const hub = createIntegrations({ dataDir, secret: 'b'.repeat(64), env: { INTEGRATIONS: 'intervals' }, fetchFn: icu.fetchFn, now: () => t });
  assert.deepEqual(hub.ids, ['intervals']);
  const made = hub.connect('u1', 'intervals', { apiKey: KEY });
  assert.ok(!fs.readFileSync(path.join(dataDir, 'integrations', 'u-u1.json'), 'utf8').includes(KEY), 'the key is sealed on disk');
  assert.ok(!JSON.stringify(hub.describe('u1')).includes(KEY));
  t = END + 60_000;
  assert.equal(hub.onStateWrite('u1', doc([]), doc([logged()])), 1);
  await hub._outbox().run();
  assert.equal(icu.calls.filter(c => c.method === 'PUT').length, 1);
  assert.equal(hub.onStateWrite('u1', doc([logged()]), doc([logged({ note: 'felt good' })])), 1, 'an edit is queued too');
  await hub._outbox().run();
  assert.equal(icu.calls.filter(c => c.method === 'PUT').length, 2);
  assert.equal(hub.describe('u1').connections[0].id, made.connection.id);
});

test('intervals: looks again every 2 minutes for half an hour, then every 10', () => {
  assert.equal(lookAgainAfter(0), LOOK_SOON_MS);
  assert.equal(lookAgainAfter(SOON_MS - 1), LOOK_SOON_MS);
  assert.equal(lookAgainAfter(SOON_MS), LOOK_AGAIN_MS);
  assert.ok(LOOK_SOON_MS < LOOK_AGAIN_MS);
});

/* ---------- the calendar's planned strength sessions (read only) ---------- */

const planned = [
  { id: 11, category: 'WORKOUT', type: 'WeightTraining', start_date_local: '2026-02-12T00:00:00', name: '  Upper A   (Strength #1) ' },
  { id: 12, category: 'WORKOUT', type: 'Workout', start_date_local: '2026-02-12T00:00:00', name: 'Mobility routine' },
  { id: 13, category: 'WORKOUT', type: 'Ride', start_date_local: '2026-02-11T00:00:00', name: 'Endurance ride' },
  { id: 14, category: 'NOTE', type: 'WeightTraining', start_date_local: '2026-02-11T00:00:00', name: 'Gym closed?' },
  { id: 15, category: 'WORKOUT', type: 'WeightTraining', start_date_local: '2026-02-10T00:00:00', name: 'Lower B (Strength #2)' },
  { id: 16, category: 'WORKOUT', type: 'WeightTraining', start_date_local: '2026-03-30T00:00:00', name: 'Too far ahead' },
  { id: 17, category: 'WORKOUT', type: 'WeightTraining', start_date_local: '2026-02-13T00:00:00', name: '' },
];

test('the plan is the Weight Training workouts on the calendar, by day', () => {
  assert.equal(isoPlus('2026-02-10', PLAN_DAYS - 1), '2026-02-23');
  assert.equal(isoPlus('2026-12-25', 10), '2027-01-04');
  assert.deepEqual(planEvents(planned, '2026-02-10', '2026-02-23'), [
    { id: '15', date: '2026-02-10', name: 'Lower B (Strength #2)' },
    { id: '11', date: '2026-02-12', name: 'Upper A (Strength #1)' },
  ], 'a plain "Workout" (physio, mobility), a ride, a note, a day outside the range and a nameless one are not gym sessions');
  assert.deepEqual(planEvents(null, '2026-02-10', '2026-02-23'), []);
});

test('reading the plan asks the calendar once and changes nothing there', async () => {
  const icu = fakeIcu({ 'GET /athlete/0/events': () => [200, planned] });
  const p = intervalsProvider({ fetchFn: icu.fetchFn, now: () => NOW });
  const out = await p.plan(reveal, { info: INFO, from: '2026-02-10', days: 14 });
  assert.deepEqual(out.events.map(e => e.name), ['Lower B (Strength #2)', 'Upper A (Strength #1)']);
  assert.equal(out.to, '2026-02-23');
  assert.deepEqual(icu.calls.map(c => [c.method, c.path, c.query]), [['GET', '/athlete/0/events', { oldest: '2026-02-10', newest: '2026-02-23', category: 'WORKOUT' }]]);
  assert.equal(icu.calls[0].auth, 'Basic ' + Buffer.from('API_KEY:' + KEY).toString('base64'));

  const refused = intervalsProvider({ fetchFn: fakeIcu({ 'GET /athlete/0/events': () => [401, {}] }).fetchFn });
  assert.equal((await refused.plan(reveal, { info: INFO, from: '2026-02-10' })).code, 'reconnect');
  const down = intervalsProvider({ fetchFn: async () => { throw new Error('offline'); } });
  assert.equal((await down.plan(reveal, { info: INFO, from: '2026-02-10' })).code, 'network');
  assert.equal((await p.plan(() => null, { info: INFO, from: '2026-02-10' })).code, 'sealed');
});

test('the hub reads the plan only once it is switched on, from a five-minute copy', async () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gym-icu-plan-'));
  const icu = fakeIcu({ 'GET /athlete/0/events': () => [200, planned] });
  let t = NOW;
  const hub = createIntegrations({ dataDir, secret: 'b'.repeat(64), env: { INTEGRATIONS: 'intervals' }, fetchFn: icu.fetchFn, now: () => t });
  assert.deepEqual(await hub.plan('u1', { from: '2026-02-10' }), { on: false }, 'nothing connected');
  const { connection } = hub.connect('u1', 'intervals', { apiKey: KEY });
  assert.deepEqual(await hub.plan('u1', { from: '2026-02-10' }), { on: false }, 'off until asked for');
  assert.equal(icu.calls.length, 0);

  assert.equal(hub.update('u1', connection.id, { plan: true }).connection.info.plan, 'on');
  const a = await hub.plan('u1', { from: '2026-02-10', days: 14 });
  assert.equal(a.on, true);
  assert.equal(a.events.length, 2);
  t += 4 * 60_000;
  await hub.plan('u1', { from: '2026-02-10', days: 14 });
  assert.equal(icu.calls.length, 1, 'opening the app again soon after reads the copy');
  t += 2 * 60_000;
  await hub.plan('u1', { from: '2026-02-10', days: 14 });
  assert.equal(icu.calls.length, 2, 'an older copy is read again');
  await hub.plan('u1', { from: '2026-02-11', days: 14 });
  assert.equal(icu.calls.length, 3, 'a new day is read again');
  assert.ok(icu.calls.every(c => c.method === 'GET'), 'the calendar is only read');
  assert.equal(icu.calls[2].query.newest, '2026-02-24');
  await assert.rejects(hub.plan('u1', { from: 'tomorrow' }), e => e.status === 400);
  assert.equal((await hub.plan('u1', { from: '2026-02-11', days: 99 })).to, isoPlus('2026-02-11', 20), 'three weeks at most');

  hub.update('u1', connection.id, { plan: false });
  assert.deepEqual(await hub.plan('u1', { from: '2026-02-11' }), { on: false }, 'switched off again');
  assert.equal(hub.describe('u1').connections[0].info.plan, 'off');
});
