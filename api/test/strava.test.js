/* Strava (integrations/providers/strava.js, #478): off without its app's credentials, the OAuth
 * round trip with its state bound to the profile and used once, the activity a workout becomes,
 * the token refresh, and what a refusal does. All against a pretend Strava: nothing leaves the
 * machine, and no real Strava app was needed to write these (a real one needs Strava's review to
 * take more than one athlete). */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const { createIntegrations, OAUTH_STATE_MS } = await import('../integrations/index.js');
const { activityFor, sportOf, localTime, fitFor, fitMessagesFor, AUTHORIZE_URL, TOKEN_URL, ACTIVITY_URL, UPLOAD_URL } = await import('../integrations/providers/strava.js');
const { MSG, CATEGORY, encodeFit } = await import('../integrations/fit.js');
const { fitExercise } = await import('../integrations/fit-exercises.js');
const { workoutPayload } = await import('../integrations/events.js');
const { LIB_BY_ID } = await import('../coach/core/library.js');

const SECRET = 'b'.repeat(64);
const ENV = { INTEGRATIONS: 'strava', STRAVA_CLIENT_ID: '4242', STRAVA_CLIENT_SECRET: 'shh' };
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'gym-strava-'));

// A pretend Strava: the token endpoint, the activity endpoint and the uploads (a .fit file taken,
// then processed by the first poll), with switches for refusals.
function strava() {
  const s = { calls: [], activities: [], uploads: [], codes: new Map([['good', 'r1']]), refresh: new Map([['r1', true]]), access: new Set(), n: 0, activityStatus: 201, uploadStatus: 201, uploadBody: {}, uploadError: null, processing: false, pollStatus: 200, noId: false, onPoll: null, now: () => Date.now() };
  s.fetchFn = async (url, { method, headers, body }) => {
    const multipart = body instanceof FormData;
    const form = multipart ? Object.fromEntries([...body].filter(([, v]) => typeof v === 'string')) : Object.fromEntries(new URLSearchParams(body || ''));
    s.calls.push({ url, method, form, auth: headers.Authorization || null });
    const reply = (status, data) => ({ status, json: async () => data });
    if (url === TOKEN_URL) {
      if (form.client_id !== '4242' || form.client_secret !== 'shh') return reply(401, { message: 'Bad client' });
      if (form.grant_type === 'authorization_code') {
        if (!s.codes.has(form.code)) return reply(400, { message: 'Bad code' });
        const a = 'a' + (++s.n); s.access.add(a);
        return reply(200, { access_token: a, refresh_token: s.codes.get(form.code), expires_at: Math.floor(s.now() / 1000) + 21600, athlete: { id: 7, firstname: 'Ana', lastname: 'Lift' } });
      }
      if (form.grant_type === 'refresh_token') {
        if (!s.refresh.get(form.refresh_token)) return reply(400, { message: 'Bad refresh' });
        s.onToken?.();
        const a = 'a' + (++s.n); s.access.add(a);
        return reply(200, { access_token: a, refresh_token: form.refresh_token, expires_at: Math.floor(s.now() / 1000) + 21600 });
      }
    }
    if (url === ACTIVITY_URL) {
      const tok = (headers.Authorization || '').replace('Bearer ', '');
      if (!s.access.has(tok)) return reply(401, { message: 'Authorization Error' });
      if (s.activityStatus !== 201) return reply(s.activityStatus, {});
      s.activities.push(form);
      return reply(201, { id: s.activities.length });
    }
    if (url.startsWith(UPLOAD_URL)) {
      const tok = (headers.Authorization || '').replace('Bearer ', '');
      if (!s.access.has(tok)) return reply(401, { message: 'Authorization Error' });
      if (method === 'GET') {
        const u = s.uploads[Number(url.slice(UPLOAD_URL.length + 1)) - 1];
        if (!u) return reply(404, {});
        u.polls += 1;
        s.onPoll?.(u);
        if (s.pollStatus !== 200) return reply(s.pollStatus, {});
        if (s.processing) return reply(200, { id: u.n, id_str: String(u.n), error: null, status: 'Your activity is still being processed.', activity_id: null });
        return reply(200, s.uploadError
          ? { id: u.n, id_str: String(u.n), error: s.uploadError, status: 'There was an error processing your activity.', activity_id: null }
          : { id: u.n, id_str: String(u.n), error: null, status: 'Your activity is ready.', activity_id: 9000 + u.n });
      }
      if (s.uploadStatus !== 201) return reply(s.uploadStatus, s.uploadBody);
      const file = body.get('file');
      const u = { n: s.uploads.length + 1, form, bytes: new Uint8Array(await file.arrayBuffer()), polls: 0 };
      s.uploads.push(u);
      if (s.noId) return reply(201, { status: 'Your activity is still being processed.' });
      return reply(201, { id: u.n, id_str: String(u.n), external_id: form.external_id, error: null, status: 'Your activity is still being processed.', activity_id: null });
    }
    return reply(404, {});
  };
  return s;
}

function hub(env = ENV, s = strava(), now = Date.now) {
  const h = createIntegrations({ dataDir: tmp(), secret: SECRET, env, fetchFn: s.fetchFn, now, sleep: async () => {} });
  return { h, s };
}
const stateOf = url => new URL(url).searchParams.get('state');
async function connect(h, uid = 'u1') {
  const url = h.oauthStart(uid, 'strava', 'https://gym.example.com/api/integrations/oauth/callback');
  return h.oauthFinish({ state: stateOf(url), code: 'good', scope: 'read,activity:write' }, uid);
}
// Finished "after connecting": a little in the future, which the hub takes up to a day ahead.
const NOW = Date.now();
const cardio = { id: 'w1', d: new Date(NOW).toISOString().slice(0, 10), name: 'Morning run', start: NOW + 25 * 60000, end: NOW + 60 * 60000,
  entries: [{ id: 'treadmill-run', sets: [{ min: 30, speed: 10, incline: 1, done: true }, { min: 5, speed: 6, done: true }] }] };
const lifting = { id: 'w2', d: cardio.d, name: 'Push', start: NOW + 10 * 60000, end: NOW + 70 * 60000,
  entries: [{ id: '0025', sets: [{ w: 20, r: 10, phase: 'warmup', done: true }, { w: 60, r: 8, done: true }, { w: 60, r: 7, done: true }] }], prs: ['0025'] };
const doc = { unit: 'kg', customEx: [{ id: 'treadmill-run', name: 'Treadmill run' }], workouts: [] };

test('off without the app’s credentials, or without strava in INTEGRATIONS', () => {
  assert.equal(createIntegrations({ dataDir: tmp(), secret: SECRET, env: { INTEGRATIONS: 'strava' } }).active, false);
  assert.equal(createIntegrations({ dataDir: tmp(), secret: SECRET, env: { STRAVA_CLIENT_ID: '1', STRAVA_CLIENT_SECRET: '2' } }).active, false);
  const { h } = hub();
  assert.deepEqual(h.publicConfig(), { providers: ['strava'] });
  assert.equal(h.describe('u1').providers[0].kind, 'oauth');
  assert.throws(() => h.connect('u1', 'strava', {}), e => e.code === 'oauth');
});

test('the sign-in: Strava’s page with our state, then the tokens sealed and the athlete named', async () => {
  const { h, s } = hub();
  const url = new URL(h.oauthStart('u1', 'strava', 'https://gym.example.com/api/integrations/oauth/callback'));
  assert.equal(url.origin + url.pathname, AUTHORIZE_URL);
  assert.equal(url.searchParams.get('client_id'), '4242');
  assert.equal(url.searchParams.get('scope'), 'activity:write');
  assert.equal(url.searchParams.get('redirect_uri'), 'https://gym.example.com/api/integrations/oauth/callback');
  const out = await h.oauthFinish({ state: url.searchParams.get('state'), code: 'good', scope: 'read,activity:write' }, 'u1');
  assert.equal(out.uid, 'u1');
  assert.equal(out.connection.label, 'Ana Lift');
  assert.equal(out.connection.info.strength, 'off');
  const rec = h._store().get('u1', out.connection.id);
  assert.ok(!JSON.stringify(rec.secrets).includes('a1') || rec.secrets.access.startsWith('v1.'), 'sealed');
  assert.equal(s.calls.filter(c => c.url === TOKEN_URL).length, 1);
});

test('the state: bound to its profile, its ten minutes and one use; the scope has to be granted', async () => {
  let clock = Date.now();
  const { h } = hub(ENV, strava(), () => clock);
  const cb = 'https://gym.example.com/api/integrations/oauth/callback';
  const st = stateOf(h.oauthStart('u1', 'strava', cb));
  await assert.rejects(h.oauthFinish({ state: st, code: 'good', scope: 'activity:write' }, 'u2'), e => e.status === 403);
  await assert.rejects(h.oauthFinish({ state: st.slice(0, -2) + 'xx', code: 'good', scope: 'activity:write' }, 'u1'), e => e.code === 'state');
  const ok = await h.oauthFinish({ state: st, code: 'good', scope: 'activity:write' }, null);   // no cookie: the state names the profile
  assert.equal(ok.uid, 'u1');
  await assert.rejects(h.oauthFinish({ state: st, code: 'good', scope: 'activity:write' }, 'u1'), e => /used/.test(e.message), 'once');
  const late = stateOf(h.oauthStart('u1', 'strava', cb));
  clock += OAUTH_STATE_MS + 1;
  await assert.rejects(h.oauthFinish({ state: late, code: 'good', scope: 'activity:write' }, 'u1'), e => e.code === 'state');
  const noScope = stateOf(h.oauthStart('u1', 'strava', cb));
  await assert.rejects(h.oauthFinish({ state: noScope, code: 'good', scope: 'read' }, 'u1'), e => e.code === 'scope');
  const denied = stateOf(h.oauthStart('u1', 'strava', cb));
  await assert.rejects(h.oauthFinish({ state: denied, error: 'access_denied' }, 'u1'), e => e.code === 'denied');
  // a second sign-in replaces the first
  await connect(h)
  assert.equal(h.describe('u1').connections.length, 1);
});

test('a workout as an activity: cardio as what it was, strength only when asked', () => {
  const run = activityFor(workoutPayload(cardio, doc));
  assert.equal(run.sport_type, 'Run');
  assert.equal(run.trainer, 1);
  assert.equal(run.elapsed_time, 35 * 60);
  assert.equal(run.distance, 5500);
  assert.equal(run.name, 'Morning run');
  assert.match(run.description, /^Treadmill run: 30 min · 5 km · 1%, 5 min · 0\.5 km/);
  assert.equal(activityFor(workoutPayload(lifting, doc)), null, 'strength is off by default');
  const lift = activityFor(workoutPayload(lifting, doc), { strength: true });
  assert.equal(lift.sport_type, 'WeightTraining');
  assert.equal(lift.elapsed_time, 60 * 60);
  assert.match(lift.description, /60 kg × 8, 60 kg × 7/);
  assert.ok(!/20 kg × 10/.test(lift.description), 'warm-ups left out');
  assert.match(lift.description, /PRs: /);
  assert.equal(lift.distance, undefined);
  assert.deepEqual(sportOf('Rowing machine'), { sport: 'Rowing', trainer: true });
  assert.deepEqual(sportOf('Outdoor running'), { sport: 'Run', trainer: false });
  assert.deepEqual(sportOf('Stationary bike'), { sport: 'Ride', trainer: true });
  assert.equal(sportOf('Mystery').sport, 'Workout');
});

test('a finished workout goes up once; strength follows the switch; an expired token is renewed', async () => {
  const { h, s } = hub();
  const { connection } = await connect(h);
  const prev = { workouts: [] };
  assert.equal(h.onStateWrite('u1', prev, { ...doc, workouts: [cardio, lifting] }), 2);
  await h._outbox().run();
  assert.equal(s.activities.length, 1, 'the run; the strength session is skipped');
  assert.equal(s.activities[0].sport_type, 'Run');
  // the same document again: nothing new
  assert.equal(h.onStateWrite('u1', { workouts: [cardio, lifting] }, { ...doc, workouts: [cardio, lifting] }), 0);
  h.update('u1', connection.id, { strength: true });
  const third = { ...lifting, id: 'w3' };
  h.onStateWrite('u1', { workouts: [cardio, lifting] }, { ...doc, workouts: [cardio, lifting, third] });
  // the access token is refused once: the refresh is used and the upload goes again
  s.access.clear();
  await h._outbox().run();
  assert.equal(s.activities.length, 1, 'strength goes up as a .fit file, not as an activity');
  assert.equal(s.uploads.length, 1);
  assert.equal(s.uploads[0].form.sport_type, 'WeightTraining');
  assert.ok(s.calls.some(c => c.url === TOKEN_URL && c.form.grant_type === 'refresh_token'));
});

test('strength goes up as the .fit file: its sets for Strava’s Workout Log, polled until processed (#1517)', async () => {
  const { h, s } = hub();
  const { connection } = await connect(h);
  h.update('u1', connection.id, { strength: true });
  h.onStateWrite('u1', { workouts: [] }, { ...doc, workouts: [lifting] });
  await h._outbox().run();
  assert.equal(s.activities.length, 0);
  assert.equal(s.uploads.length, 1);
  const u = s.uploads[0];
  assert.equal(u.form.data_type, 'fit');
  assert.equal(u.form.sport_type, 'WeightTraining');
  assert.equal(u.form.trainer, '1');
  assert.equal(u.form.name, 'Push');
  assert.equal(u.form.external_id, 'opengym-w2.fit');
  assert.match(u.form.description, /^Barbell Bench Press: 60 kg × 8, 60 kg × 7$/m, 'the sets in the description too, as Hevy’s are');
  assert.match(u.form.description, /PRs: Barbell Bench Press/);
  assert.equal(String.fromCharCode(...u.bytes.slice(8, 12)), '.FIT');
  assert.equal(u.polls, 1, 'asked once more, then it named its activity');
  assert.equal(h.describe('u1').connections[0].lastError, null);
});

test('a .fit file Strava cannot read goes up as an activity; one it already has is left alone', async () => {
  const { h, s } = hub();
  const { connection } = await connect(h);
  h.update('u1', connection.id, { strength: true });
  s.uploadError = 'Improperly formatted data.';
  h.onStateWrite('u1', { workouts: [] }, { ...doc, workouts: [lifting] });
  await h._outbox().run();
  assert.equal(s.uploads.length, 1);
  assert.equal(s.activities.length, 1, 'the fallback');
  assert.equal(s.activities[0].sport_type, 'WeightTraining');
  assert.match(s.activities[0].description, /60 kg × 8, 60 kg × 7/);

  s.uploadError = 'activity.fit duplicate of <a href="/activities/9001">activity 9001</a>';
  const again = { ...lifting, id: 'w4' };
  h.onStateWrite('u1', { workouts: [lifting] }, { ...doc, workouts: [lifting, again] });
  await h._outbox().run();
  assert.equal(s.uploads.length, 2);
  assert.equal(s.activities.length, 1, 'a duplicate is not posted again');
  assert.equal(h.describe('u1').connections[0].lastError, null);

  s.uploadError = null;
  s.uploadStatus = 400;
  h.onStateWrite('u1', { workouts: [lifting, again] }, { ...doc, workouts: [lifting, again, { ...lifting, id: 'w5' }] });
  await h._outbox().run();
  assert.equal(s.activities.length, 2, 'a refused upload goes up as an activity too');
});

test('the .fit file for a payload: a set per side and per set, kilograms, the exercise’s category', () => {
  const w = workoutPayload({ ...lifting, entries: [
    ...lifting.entries,
    { id: 'my-row', sets: [{ sides: { L: { w: 10, r: 12, done: true }, R: { w: 10, r: 11, done: true } } }] },
  ] }, { ...doc, unit: 'lb', customEx: [{ id: 'my-row', name: 'One-arm cable row' }] });
  const msgs = fitMessagesFor(w);
  const active = msgs.filter(m => m.global === MSG.set && m.fields.find(f => f[0] === 5)[2] === 1);
  assert.equal(active.length, 5, 'warm-up, two work sets, two sides');
  const field = (m, n) => m.fields.find(f => f[0] === n)[2];
  assert.deepEqual(active.map(m => field(m, 3)), [10, 8, 7, 12, 11]);
  assert.equal(field(active[1], 7), CATEGORY.benchPress);
  assert.equal(field(active[3], 7), CATEGORY.row, 'one of their own, by its name');
  assert.ok(Math.abs(field(active[1], 4) - 60 * 0.45359237 * 16) < 1e-9, 'pounds to kilograms, scale 16');
  const session = msgs.find(m => m.global === MSG.session);
  assert.equal(field(session, 7), 60 * 60000, 'the whole session');
  assert.equal(fitMessagesFor(workoutPayload({ ...lifting, entries: [] }, doc)), null);
  assert.ok(fitFor(w) instanceof Uint8Array);
});

test('each set names its exercise in Garmin’s words, so Strava does not list it as Unknown', () => {
  // The names Strava showed for Hevy's upload of the same session.
  assert.deepEqual(fitExercise('cable standing face pull', CATEGORY.row), { category: CATEGORY.row, subtype: 5, name: 'facePull' });
  assert.deepEqual(fitExercise('straight arm lat pulldown (cable)', CATEGORY.pullUp), { category: CATEGORY.pullUp, subtype: 20, name: 'straightArmPulldown' });
  assert.equal(fitExercise('barbell bench press', CATEGORY.benchPress).name, 'barbellBenchPress');
  assert.equal(fitExercise('One-arm cable row', CATEGORY.row).name, 'singleArmCableRow', 'one arm is single arm, each word counts once');
  assert.equal(fitExercise('cable pushdown', CATEGORY.tricepsExtension).name, 'tricepsPressdown');
  assert.equal(fitExercise('barbell romanian deadlift', CATEGORY.deadlift).name, 'romanianDeadlift', 'the movement before the equipment');
  assert.equal(fitExercise('band pull apart', 65534), null, 'nothing close: no name rather than a wrong one');
  assert.equal(fitExercise('', 0), null);
  // The muscle it works keeps it out of categories that work another one.
  assert.equal(fitExercise('glute bridge two legs on floor', CATEGORY.hipRaise, 'glutes').name, 'hipRaise', 'a glute bridge is a hip raise, two legs not one');
  assert.equal(fitExercise('single leg glute bridge', CATEGORY.hipRaise, 'glutes').name, 'singleLegHipRaise');
  assert.equal(fitExercise('resistance band bent leg kickback (kneeling)', CATEGORY.tricepsExtension, 'glutes').name, 'quadrupedHipExtension', 'a glute kickback, not the triceps one');
  assert.equal(fitExercise('dumbbell kneeling kickback', CATEGORY.tricepsExtension, 'triceps').name, 'dumbbellKickback');
  assert.equal(fitExercise('bird dog', 65534, 'spine').name, 'armAndLegExtensionOnKnees');
  assert.equal(fitExercise('lever single leg extension (plate loaded)', CATEGORY.squat, 'quads'), null, 'not a back extension: Garmin has no machine leg extension');

  const w = workoutPayload({ ...lifting, entries: [
    ...lifting.entries,
    { id: 'c_x', sets: [{ r: 10, done: true }] },
  ] }, { ...doc, customEx: [{ id: 'c_x', n: 'Towel scrunch', bp: 'lower legs', tg: 'feet', custom: true }] });
  const active = fitMessagesFor(w).filter(m => m.global === MSG.set && m.fields.find(f => f[0] === 5)[2] === 1);
  const field = (m, n) => m.fields.find(f => f[0] === n)?.[2];
  assert.equal(field(active[1], 7), CATEGORY.benchPress);
  assert.equal(field(active[1], 8), 1, 'category_subtype: barbell bench press');
  assert.equal(field(active[3], 8), undefined, 'their own exercise Garmin has no name for');
});

test('the heart rate goes into the .fit file: records per set, the session’s average and peak', () => {
  const t0 = NOW + 10 * 60000;
  const hrDoc = { ...doc, workouts: [] };
  const w = workoutPayload({ ...lifting, hr: { avg: 112, max: 151, src: 'watch', n: 300 }, entries: [{ id: '0025', sets: [
    { w: 60, r: 8, done: true, at: t0 + 5 * 60000, hr: { avg: 120, max: 145 }, restHr: { avg: 100, max: 118 } },
    { w: 60, r: 7, done: true, at: t0 + 9 * 60000, hr: { avg: 125, max: 151 } },
  ] }] }, hrDoc);
  assert.deepEqual(w.heartRate, { avg: 112, max: 151 });
  assert.deepEqual(w.exercises[0].sets[0].heartRate, { avg: 120, max: 145 });
  assert.deepEqual(w.exercises[0].sets[0].restHeartRate, { avg: 100, max: 118 });
  assert.equal(w.exercises[0].sets[0].doneAt, new Date(t0 + 5 * 60000).toISOString());
  const msgs = fitMessagesFor(w);
  const field = (m, n) => m.fields.find(f => f[0] === n)?.[2];
  const beats = msgs.filter(m => m.global === MSG.record).map(m => [field(m, 253), field(m, 3)]);
  assert.deepEqual(beats.map(b => b[1]), [120, 145, 100, 125, 151], 'set average at its start, peak at its end, the rest between');
  assert.ok(beats.every((b, i) => i === 0 || b[0] >= beats[i - 1][0]), 'in time order');
  const set = msgs.filter(m => m.global === MSG.set && field(m, 5) === 1)[0];
  assert.equal(field(set, 254), Math.round((t0 + 5 * 60000) / 1000) - 631065600, 'the set ends at its tick');
  const session = msgs.find(m => m.global === MSG.session);
  assert.equal(field(session, 16), 112);
  assert.equal(field(session, 17), 151);
  assert.ok(encodeFit(msgs) instanceof Uint8Array);

  // Only the session's reading: that average, at the start and the end.
  const flat = fitMessagesFor(workoutPayload({ ...lifting, hr: { avg: 98, max: 130 } }, hrDoc));
  assert.deepEqual(flat.filter(m => m.global === MSG.record).map(m => field(m, 3)), [98, 98]);
  // None: no records, no heart rate fields.
  const none = fitMessagesFor(workoutPayload(lifting, hrDoc));
  assert.equal(none.filter(m => m.global === MSG.record).length, 0);
  assert.equal(field(none.find(m => m.global === MSG.session), 16), undefined);
  // Not a reading: left out.
  assert.equal(workoutPayload({ ...lifting, hr: { avg: 300, max: 20 } }, hrDoc).heartRate, undefined);
});

test('a refresh Strava no longer takes asks for a reconnect and pauses, without retrying forever', async () => {
  const { h, s } = hub();
  const { connection } = await connect(h);
  s.access.clear();
  s.refresh.set('r1', false);
  h.onStateWrite('u1', { workouts: [] }, { ...doc, workouts: [cardio] });
  await h._outbox().run();
  const c = h.describe('u1').connections.find(x => x.id === connection.id);
  assert.equal(c.status, 'attention');
  assert.equal(c.paused, true);
  assert.match(c.lastError.msg, /Reconnect Strava/);
  assert.equal(s.activities.length, 0);
  // Disconnect forgets it here and never calls Strava's deauthorize
  const before = s.calls.length;
  h.disconnect('u1', connection.id);
  assert.equal(s.calls.length, before);
  assert.equal(h.describe('u1').connections.length, 0);
});

test('Send test checks the sign-in without posting an activity', async () => {
  const { h, s } = hub();
  const { connection } = await connect(h);
  const r = await h.test('u1', connection.id);
  assert.equal(r.ok, true);
  assert.equal(s.activities.length, 0);
});

test('the start is the wall clock of the device that finished it, without an offset (#1594)', () => {
  assert.equal(localTime(Date.parse('2026-11-27T07:07:46Z'), 'Europe/Vilnius'), '2026-11-27T09:07:46');
  assert.equal(localTime(Date.parse('2026-12-03T18:15:59Z'), 'America/Sao_Paulo'), '2026-12-03T15:15:59');
  const at = new Date('2026-11-27T07:07:46Z').getTime();
  const w = { ...cardio, start: at, end: at + 35 * 60000 };
  assert.equal(workoutPayload({ ...w, tz: 'Europe/Vilnius' }, doc).timeZone, 'Europe/Vilnius');
  assert.equal(workoutPayload({ ...w, tz: 'Not/AZone' }, doc).timeZone, undefined, 'an unknown zone is dropped');
  assert.equal(activityFor(workoutPayload({ ...w, tz: 'Europe/Vilnius' }, doc)).start_date_local, '2026-11-27T09:07:46');
  const old = activityFor(workoutPayload(w, doc)).start_date_local;
  assert.match(old, /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d$/, 'without a zone: the server zone, still without an offset');
});

test('a duplicate refused at upload (400) is done; one still processing or a failed poll is tried again', async () => {
  const { h, s } = hub();
  const { connection } = await connect(h);
  h.update('u1', connection.id, { strength: true });
  s.uploadStatus = 400;
  s.uploadBody = { id: null, error: 'activity.fit duplicate of <a href="/activities/9001">activity 9001</a>', status: 'There was an error processing your activity.' };
  h.onStateWrite('u1', { workouts: [] }, { ...doc, workouts: [lifting] });
  await h._outbox().run();
  assert.equal(s.activities.length, 0, 'not posted a second time');
  assert.equal(h.describe('u1').connections[0].lastError, null);

  s.uploadStatus = 201;
  s.processing = true;
  const second = { ...lifting, id: 'w6' };
  h.onStateWrite('u1', { workouts: [lifting] }, { ...doc, workouts: [lifting, second] });
  await h._outbox().run();
  const u = s.uploads.at(-1);
  assert.equal(u.polls, 8, 'polled up to the limit');
  assert.equal(s.activities.length, 0);
  assert.match(h.describe('u1').connections[0].lastError?.msg || '', /still processing/, 'left to try again, not marked done');

  s.processing = false;
  s.pollStatus = 403;
  const third = { ...lifting, id: 'w7' };
  h.onStateWrite('u1', { workouts: [lifting, second] }, { ...doc, workouts: [lifting, second, third] });
  await h._outbox().run();
  assert.match(h.describe('u1').connections[0].lastError?.msg || '', /Reconnect Strava/, 'a refused poll asks to reconnect');
});

test('the .fit file: sets read off what was logged, and a day with no clock starts at noon where it was logged', () => {
  // mountain climber is cardio in the catalogue; logged in reps it still has its sets
  const lib = [...LIB_BY_ID.values()].find(e => e.bp === 'cardio' && e.n === 'mountain climber');
  assert.ok(lib, 'catalogue has mountain climber');
  const w = workoutPayload({ id: 'w9', d: '2026-12-14', tz: 'America/New_York', entries: [{ id: lib.id, sets: [{ r: 20, done: true }, { r: 20, done: true }] }] }, doc);
  const msgs = fitMessagesFor(w);
  const field = (m, n) => m.fields.find(f => f[0] === n)?.[2];
  const active = msgs.filter(m => m.global === MSG.set && field(m, 5) === 1);
  assert.deepEqual(active.map(m => field(m, 3)), [20, 20]);
  const session = msgs.find(m => m.global === MSG.session);
  const startUtc = (field(session, 2) + 631065600) * 1000;
  assert.equal(new Date(startUtc).toISOString(), '2026-12-14T17:00:00.000Z', 'noon in New York');
  assert.equal(activityFor(w, { strength: true }).start_date_local, '2026-12-14T12:00:00');
});

test('an exercise switched to another mode mid-workout keeps every row in the .fit file', () => {
  const w = workoutPayload({ id: 'w10', d: '2026-12-14', start: Date.parse('2026-12-14T09:00:00Z'), end: Date.parse('2026-12-14T09:30:00Z'),
    entries: [{ id: '0025', sets: [{ w: 60, r: 8, done: true }, { min: 2, done: true }, { sec: 30, done: true }] }] }, doc);
  const field = (m, n) => m.fields.find(f => f[0] === n)?.[2];
  const active = fitMessagesFor(w).filter(m => m.global === MSG.set && field(m, 5) === 1);
  assert.equal(active.length, 3, 'the rep set, the minutes and the hold');
  assert.deepEqual(active.slice(1).map(m => field(m, 0)), [120000, 30000], 'the minutes and the hold keep their own length');
  assert.equal(field(active[0], 3), 8);
});

test('an upload Strava takes without an id is not counted as done; nothing more is written once the connection changed', async () => {
  const { h, s } = hub();
  const { connection } = await connect(h);
  h.update('u1', connection.id, { strength: true });
  s.noId = true;
  h.onStateWrite('u1', { workouts: [] }, { ...doc, workouts: [lifting] });
  await h._outbox().run();
  assert.match(h.describe('u1').connections[0].lastError?.msg || '', /without an upload id/);
  assert.equal(s.activities.length, 0);

  // Strength is turned off while the file is processed, and Strava then turns the file down:
  // no fallback activity on settings that are no longer there.
  s.noId = false;
  s.uploadError = 'Improperly formatted data.';
  s.onPoll = () => h.update('u1', connection.id, { strength: false });
  const next = { ...lifting, id: 'w11' };
  h.onStateWrite('u1', { workouts: [lifting] }, { ...doc, workouts: [lifting, next] });
  await h._outbox().run();
  assert.equal(s.activities.length, 0, 'no activity after strength was turned off');
});

test('a poll Strava answers 404 is tried again later, not failed', async () => {
  const { h, s } = hub();
  const { connection } = await connect(h);
  h.update('u1', connection.id, { strength: true });
  s.pollStatus = 404;
  h.onStateWrite('u1', { workouts: [] }, { ...doc, workouts: [lifting] });
  await h._outbox().run();
  const c = h.describe('u1').connections[0];
  assert.match(c.lastError?.msg || '', /answered 404 while processing/);
  assert.deepEqual(h._outbox().counts('u1', connection.id), { queued: 1, failed: 0 }, 'still queued, not failed');
});

test('the fallback asks again after a token refresh: settings changed meanwhile, nothing is posted', async () => {
  const { h, s } = hub();
  const { connection } = await connect(h);
  h.update('u1', connection.id, { strength: true });
  s.uploadError = 'Improperly formatted data.';
  // The access token is refused at the fallback; strength is turned off while it is renewed.
  s.onPoll = () => { s.access.clear(); s.onToken = () => h.update('u1', connection.id, { strength: false }); };
  h.onStateWrite('u1', { workouts: [] }, { ...doc, workouts: [lifting] });
  await h._outbox().run();
  assert.ok(s.calls.some(c => c.url === TOKEN_URL && c.form.grant_type === 'refresh_token'), 'the token was renewed');
  assert.equal(s.activities.length, 0, 'no activity once strength was off');
});

test('a delivery that renews its token uses the new one for the rest: one refresh, not one per request', async () => {
  let clock = Date.now();
  const s = strava();
  s.now = () => clock;
  const { h } = hub(ENV, s, () => clock);
  const { connection } = await connect(h);
  h.update('u1', connection.id, { strength: true });
  clock += 21600_000 - 60_000;   // a minute before the token runs out
  h.onStateWrite('u1', { workouts: [] }, { ...doc, workouts: [lifting] });
  await h._outbox().run();
  assert.equal(s.uploads.at(-1).polls, 1);
  assert.equal(s.calls.filter(c => c.url === TOKEN_URL && c.form.grant_type === 'refresh_token').length, 1);
});
