/* Intervals.icu (integrations/providers/intervals.js): a workout's sets in Intervals.icu's
 * strength format, finding the watch's recording of the session, and the deliveries against a
 * fake Intervals.icu, so nothing here ever leaves the machine. Plus what events.js now carries
 * for it: the person's own exercise names, what each exercise works, and edits. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const { exerciseFor, strengthFor, findRecording, intervalsProvider, categoryOf, muscleOf, localTime, WAIT_MS, LOOK_AGAIN_MS, LOOK_SOON_MS, SOON_MS, LATE_MS, LOOK_LATE_MS, lookAgainAfter, sessionRpe, profileTag, externalId, API } = await import('../integrations/providers/intervals.js');
const { detectEvents, eventData, workoutPayload, UPDATE_EVENT, MAX_PER_WRITE, MAX_UPDATES_PER_WRITE } = await import('../integrations/events.js');
const { createOutbox } = await import('../integrations/outbox.js');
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
  assert.match(evs[0].entity, /^w_1:\d+:[A-Za-z0-9_-]{12}$/);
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

/* ---------- from the review: drops, per side, effort, tags, late recordings, order ---------- */

test('a drop set goes over as its main set and one drop set for each drop, and counts in the volume', () => {
  const ex = exerciseFor({ name: 'cable pushdown', sets: [{ weight: 100, reps: 8, drop: true, drops: [{ weight: 80, reps: 6 }, { weight: 60, reps: 5 }] }, { weight: 50, reps: 10, drop: true }] }, 'kg');
  assert.deepEqual(ex.sets, [
    { type: 'normal', reps: 8, kg: 100 },
    { type: 'drop', reps: 6, kg: 80 },
    { type: 'drop', reps: 5, kg: 60 },
    { type: 'drop', reps: 10, kg: 50 },
  ]);
  const w = workoutPayload(logged({ entries: [{ id: '0025', sets: [{ w: 100, r: 8, done: true, type: 'dropset', drops: [{ w: 80, r: 6 }, { w: 0, r: 0 }] }] }] }), doc([]));
  assert.deepEqual(w.exercises[0].sets, [{ weight: 100, reps: 8, drop: true, drops: [{ weight: 80, reps: 6 }] }]);
  assert.equal(w.totals.volume, 100 * 8 + 80 * 6);
});

test('a per-side set keeps the harder side\'s effort and the row\'s warm-up', () => {
  const side = exerciseFor({ name: 'lunge', sets: [{ sides: { left: { reps: 8, weight: 20, rir: 2 }, right: { reps: 8, weight: 20, rpe: 9 } } }] }, 'kg');
  assert.deepEqual(side.sets, [{ type: 'normal', reps: 8, kg: 20, rpe: 9 }]);
  const w = workoutPayload(logged({ entries: [{ id: '0025', sets: [{ phase: 'warmup', sides: { L: { w: 10, r: 5, done: true }, R: { w: 10, r: 5, done: true } } }, { sides: { L: { w: 20, r: 5, done: true }, R: { w: 20, r: 5, done: true } } }] }] }), doc([]));
  assert.equal(w.exercises[0].sets[0].warmup, true);
  assert.equal(w.totals.sets, 1, 'a per-side warm-up is not a work set');
  assert.equal(exerciseFor(w.exercises[0], 'kg').sets[0].type, 'warmup');
});

test('the session effort is the average of the rated working sets', () => {
  // 100x8 at RPE 8 and 100x7 at RIR 1 (RPE 9): 8.5, rounded to 9. The warm-up and the unrated sets do not count.
  assert.equal(sessionRpe(workout()), 9);
  assert.equal(sessionRpe(workout({ exercises: [{ name: 'x', sets: [{ reps: 5, rir: 0.5 }, { reps: 5, rir: 3 }, { reps: 5, warmup: true, rpe: 2 }] }] })), 8);
  assert.equal(sessionRpe(workout({ exercises: [{ name: 'x', sets: [{ reps: 5 }] }] })), null);
  assert.equal(sessionRpe(workout({ exercises: [{ name: 'x', sets: [{ sides: { left: { reps: 5, rir: 4 }, right: { reps: 5, rir: 2 } } }] }] })), 8, 'a per-side set counts once, at its harder side');
});

test('the session effort fills a recording that has none and leaves one that has', async () => {
  const route = full => fakeIcu({
    'GET /athlete/0/activities': () => [200, [act('i9', START, 50)]],
    'GET /activity/:id': () => [200, { id: 'i9', name: 'Strength Training', ...full }],
    'PUT /activity/:id': () => [200, {}],
  });
  const empty = route({});
  await intervalsProvider({ fetchFn: empty.fetchFn, now: () => NOW }).deliver(jobFor(workout()), reveal, { info: INFO });
  assert.equal(empty.calls.find(c => c.method === 'PUT').body.icu_rpe, 9);
  const rated = route({ icu_rpe: 6 });
  await intervalsProvider({ fetchFn: rated.fetchFn, now: () => NOW }).deliver(jobFor(workout()), reveal, { info: INFO });
  assert.equal(rated.calls.find(c => c.method === 'PUT').body.icu_rpe, undefined);
  const none = route({});
  await intervalsProvider({ fetchFn: none.fetchFn, now: () => NOW }).deliver(jobFor(workout({ exercises: [{ name: 'x', sets: [{ reps: 5 }] }] })), reveal, { info: INFO });
  assert.equal(none.calls.find(c => c.method === 'PUT').body.icu_rpe, undefined);

  // openGym's own activity: sent with it, and set again when the answer does not have it.
  const manual = fakeIcu({
    'GET /athlete/0/activities': () => [200, []],
    'POST /athlete/0/activities/manual': () => [201, { id: 'i77' }],
    'PUT /activity/:id': () => [200, {}],
  });
  await intervalsProvider({ fetchFn: manual.fetchFn, now: () => NOW }).deliver(jobFor(workout(), { createdAt: NOW - WAIT_MS - 1 }), reveal, { info: INFO });
  assert.equal(manual.calls.find(c => c.method === 'POST').body.icu_rpe, 9);
  assert.deepEqual(manual.calls.find(c => c.method === 'PUT'), { method: 'PUT', path: '/activity/i77', query: {}, body: { icu_rpe: 9 }, auth: manual.calls[0].auth });
});

test('the tag says whose workout it is: another profile\'s activity is never taken for openGym\'s own', async () => {
  assert.equal(externalId({ id: 'w_1' }, 'u1'), 'opengym:' + profileTag('u1') + ':w_1');
  assert.notEqual(profileTag('u1'), profileTag('u2'));
  assert.ok(!externalId({ id: 'w_1' }, 'u1').includes('u1'), 'the profile id itself is not on Intervals.icu');
  const icu = fakeIcu({
    'GET /athlete/0/activities': () => [200, [act('theirs', START, 50, { external_id: externalId({ id: 'w_1' }, 'u2'), source: 'MANUAL' }), act('watch', START + 20_000, 51)]],
    'GET /activity/:id': () => [200, { id: 'watch', name: 'Strength Training' }],
    'PUT /activity/:id': () => [200, {}],
    'DELETE /activity/:id': () => [200, undefined],
  });
  const res = await intervalsProvider({ fetchFn: icu.fetchFn, now: () => NOW }).deliver(jobFor(workout(), { uid: 'u1' }), reveal, { info: INFO });
  assert.equal(res.ok, true);
  assert.equal(icu.calls.find(c => c.method === 'PUT').body.strength.external_id, externalId({ id: 'w_1' }, 'u1'));
  assert.ok(!icu.calls.some(c => c.method === 'DELETE'), 'the other profile\'s activity stays');
});

test('after its own activity, openGym looks for the recording for 36 hours more and moves the sets', async () => {
  let acts = [];
  const icu = fakeIcu({
    'GET /athlete/0/activities': () => [200, acts],
    'POST /athlete/0/activities/manual': () => { acts = [act('mine', START, 50, { external_id: 'opengym:w_1', source: 'MANUAL', icu_rpe: 9 })]; return [201, { id: 'mine', icu_rpe: 9 }]; },
    'GET /activity/:id': () => [200, { id: 'watch', name: 'Strength Training' }],
    'PUT /activity/:id': () => [200, {}],
    'DELETE /activity/:id': () => [200, undefined],
  });
  const p = intervalsProvider({ fetchFn: icu.fetchFn, now: () => NOW });
  const made = await p.deliver(jobFor(workout(), { createdAt: NOW - WAIT_MS - 1 }), reveal, { info: INFO });
  assert.equal(made.ok, true);
  assert.equal(made.again, LOOK_LATE_MS);
  // A look again with nothing new: quiet, and again.
  const look = jobFor(workout(), { createdAt: NOW - WAIT_MS - 1, followUps: 1 });
  assert.deepEqual(await p.deliver(look, reveal, { info: INFO }), { ok: true, quiet: true, again: LOOK_LATE_MS });
  assert.equal(icu.calls.filter(c => c.method === 'PUT').length, 0, 'its own activity is not written again');
  // The recording lands: the sets move onto it, and openGym's own activity goes.
  acts = [...acts, act('watch', START + 20_000, 51)];
  const moved = await p.deliver(look, reveal, { info: INFO });
  assert.equal(moved.ok, true);
  assert.match(moved.msg, /turned up/);
  assert.equal(icu.calls.find(c => c.method === 'PUT').path, '/activity/watch');
  assert.equal(icu.calls.find(c => c.method === 'DELETE').path, '/activity/mine');
  // Past the 36 hours: it stops looking.
  acts = [act('mine', START, 50, { external_id: 'opengym:w_1' })];
  assert.deepEqual(await p.deliver(jobFor(workout(), { createdAt: NOW - WAIT_MS - LATE_MS - 1, followUps: 9 }), reveal, { info: INFO }), { ok: true, quiet: true });
  // Its own activity removed on Intervals.icu meanwhile: not made again.
  acts = [];
  assert.deepEqual(await p.deliver(look, reveal, { info: INFO }), { ok: true, quiet: true });
});

test('a copy that could not be removed is tried again; one already gone is fine', async () => {
  const run = status => {
    const icu = fakeIcu({
      'GET /athlete/0/activities': () => [200, [act('mine', START, 50, { external_id: 'opengym:w_1', source: 'MANUAL' }), act('watch', START + 20_000, 51)]],
      'GET /activity/:id': () => [200, { id: 'watch', name: 'Strength Training' }],
      'PUT /activity/:id': () => [200, {}],
      'DELETE /activity/:id': () => [status, {}],
    });
    return intervalsProvider({ fetchFn: icu.fetchFn, now: () => NOW }).deliver(jobFor(workout(), { ev: UPDATE_EVENT }), reveal, { info: INFO });
  };
  const busy = await run(503);
  assert.equal(busy.ok, false);
  assert.equal(busy.retry, true);
  assert.equal((await run(404)).ok, true);
});

test('the outbox sends the versions of one workout in order', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gym-ob-'));
  let t = 1_000_000;
  const sent = [];
  let hold = null;
  const ob = createOutbox({
    file: path.join(dir, 'outbox.json'), now: () => t,
    deliver: async j => { sent.push(j.key); if (hold) await hold; return j.key === 'k:a' ? { defer: 60_000 } : { ok: true, status: 200 }; },
  });
  // Waiting for its recording, then edited: the edit takes its place and keeps its clock.
  ob.enqueue({ id: 'e1', key: 'k:a', uid: 'u', conn: 'c', provider: 'intervals', ev: 'workout.finished', group: 'g1', payload: { v: 1 } });
  await ob.run();
  t += 30_000;
  ob.enqueue({ id: 'e2', key: 'k:b', uid: 'u', conn: 'c', provider: 'intervals', ev: UPDATE_EVENT, group: 'g1', payload: { v: 2 } });
  const saved = JSON.parse(fs.readFileSync(path.join(dir, 'outbox.json'), 'utf8'));
  assert.deepEqual(saved.jobs.map(j => j.key), ['k:b']);
  assert.equal(saved.jobs[0].createdAt, 1_000_000);
  assert.ok(saved.done['k:a'], 'the older one is not queued again');
  assert.equal(ob.enqueue({ id: 'e3', key: 'k:a', uid: 'u', conn: 'c', provider: 'intervals', ev: 'workout.finished', group: 'g1', payload: {} }), 'duplicate');

  // One being sent when a newer one comes: it is dropped when it ends, the newer goes after it.
  let release;
  hold = new Promise(r => { release = r; });
  ob.enqueue({ id: 'e4', key: 'k:c', uid: 'u2', conn: 'c', provider: 'intervals', ev: UPDATE_EVENT, group: 'g2', payload: { v: 1 } });
  const pass = ob.run();
  await new Promise(r => setTimeout(r, 5));
  ob.enqueue({ id: 'e5', key: 'k:d', uid: 'u2', conn: 'c', provider: 'intervals', ev: UPDATE_EVENT, group: 'g2', payload: { v: 2 } });
  release(); hold = null;
  await pass;
  await ob.run();
  assert.deepEqual(sent.filter(k => k === 'k:c' || k === 'k:d'), ['k:c', 'k:d']);
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(dir, 'outbox.json'), 'utf8')).jobs.map(j => j.key), []);
});

test('a delivery that asks to be looked at again stays queued, settled once', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gym-ob-'));
  let t = 1_000_000;
  const settled = [];
  let n = 0;
  const ob = createOutbox({
    file: path.join(dir, 'outbox.json'), now: () => t,
    deliver: async () => (++n === 1 ? { ok: true, status: 201, again: 3600_000 } : n === 2 ? { ok: true, quiet: true, again: 3600_000 } : { ok: true, status: 200 }),
    onSettled: (j, res) => settled.push(res.status),
  });
  ob.enqueue({ id: 'e1', key: 'k:a', uid: 'u', conn: 'c', provider: 'intervals', ev: 'workout.finished', payload: {} });
  await ob.run();
  let st = JSON.parse(fs.readFileSync(path.join(dir, 'outbox.json'), 'utf8'));
  assert.equal(st.jobs[0].followUps, 1);
  assert.equal(st.jobs[0].nextAt, t + 3600_000);
  t += 3600_000; await ob.run();
  t += 3600_000; await ob.run();
  st = JSON.parse(fs.readFileSync(path.join(dir, 'outbox.json'), 'utf8'));
  assert.deepEqual(st.jobs, []);
  assert.deepEqual(settled, [201, 200], 'the quiet look is not in the log');
});

test('edits never push a new workout out of a write\'s events', () => {
  const many = Array.from({ length: 15 }, (_, i) => logged({ id: 'w' + i, start: START + i * 1000, end: END + i * 1000 }));
  const edited = many.map(w => ({ ...w, note: 'fixed', _ts: NOW }));
  const fresh = logged({ id: 'new', start: START - 3600_000, end: END - 3600_000 });
  const evs = detectEvents(doc(many), doc([...edited, fresh]), { now: END + 60_000, updates: true });
  assert.equal(evs.filter(e => e.type === UPDATE_EVENT).length, MAX_UPDATES_PER_WRITE);
  assert.ok(evs.some(e => e.type === 'workout.finished' && e.entity === 'new'));
  assert.ok(evs.length <= MAX_PER_WRITE + MAX_UPDATES_PER_WRITE);
});

test('a workout put back to how it was is sent again', () => {
  const a = doc([logged({ _ts: 1 })]);
  const b = doc([logged({ note: 'oops', _ts: 2 })]);
  const a2 = doc([logged({ _ts: 3 })]);
  const now = END + 60_000;
  const [first] = detectEvents(a, b, { now, updates: true });
  const [back] = detectEvents(b, a2, { now, updates: true });
  const [again] = detectEvents(a2, doc([logged({ note: 'oops', _ts: 4 })]), { now, updates: true });
  assert.notEqual(back.entity, first.entity);
  assert.notEqual(again.entity, first.entity, 'the same content as an earlier version, edited later, is a new key');
});

test('an edit waiting for the recording is replaced by a newer one: the recording gets the newer sets', async () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gym-icu-'));
  let acts = [];
  const icu = fakeIcu({
    'GET /athlete/0/activities': () => [200, acts],
    'GET /activity/:id': () => [200, { id: 'watch', name: 'Strength Training' }],
    'PUT /activity/:id': () => [200, {}],
  });
  let t = START - 3600_000;
  const hub = createIntegrations({ dataDir, secret: 'b'.repeat(64), env: { INTEGRATIONS: 'intervals' }, fetchFn: icu.fetchFn, now: () => t });
  hub.connect('u1', 'intervals', { apiKey: KEY });
  t = END + 60_000;
  const at = w => logged({ entries: [{ id: '0025', sets: [{ w, r: 8, done: true }] }], _ts: w });
  assert.equal(hub.onStateWrite('u1', doc([]), doc([at(100)])), 1);
  await hub._outbox().run();                                   // no recording yet: it waits
  t += 60_000;
  assert.equal(hub.onStateWrite('u1', doc([at(100)]), doc([at(105)])), 1);
  const jobs = JSON.parse(fs.readFileSync(path.join(dataDir, 'integrations', 'outbox.json'), 'utf8')).jobs;
  assert.equal(jobs.length, 1, 'one job for the workout, the newer one');
  acts = [act('watch', START + 20_000, 51)];
  t += 10 * 60_000;
  await hub._outbox().run();
  const puts = icu.calls.filter(c => c.method === 'PUT');
  assert.equal(puts.length, 1);
  assert.equal(puts[0].body.strength.exercises[0].sets[0].kg, 47.627, '105 lb, not 100');
});

test('nothing sent is in the log with its reason, and is not the last upload', async () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gym-icu-'));
  const icu = fakeIcu({ 'GET /athlete/0/activities': () => [200, []] });
  let t = START - 3600_000;
  const hub = createIntegrations({ dataDir, secret: 'b'.repeat(64), env: { INTEGRATIONS: 'intervals' }, fetchFn: icu.fetchFn, now: () => t });
  const made = hub.connect('u1', 'intervals', { apiKey: KEY, fallback: false });
  t = END + 60_000;
  hub.onStateWrite('u1', doc([]), doc([logged()]));
  t += WAIT_MS + 60_000;
  await hub._outbox().run();
  const c = hub.describe('u1').connections.find(x => x.id === made.connection.id);
  assert.equal(c.lastOk ?? null, null);
  const { log } = hub.log('u1', made.connection.id);        // newest first
  assert.match(log[0].msg, /nothing was sent/);
});
