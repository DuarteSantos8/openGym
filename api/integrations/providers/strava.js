/* Strava (#478, idea by @workhardbekind): finished workouts go up to Strava as activities, cardio
 * as what it was (a run, a ride, a row) and, when the person switches it on, strength sessions as
 * Weight Training. Upload only: nothing is read back from Strava.
 *
 * Strava gives one API application per Strava account and wants every self-hoster to register
 * their own (https://www.strava.com/settings/api), so this is off unless the admin sets
 * INTEGRATIONS=strava (beside any others) and STRAVA_CLIENT_ID / STRAVA_CLIENT_SECRET, with the
 * app's "Authorization Callback Domain" set to the host of ORIGIN. docs/INTEGRATIONS.md, Strava.
 *
 * Two choices follow from that one app being shared with whatever else its owner runs:
 *   - no webhook subscription (an app gets one; openGym taking it would take it from the other)
 *   - Disconnect forgets the tokens here and never calls /oauth/deauthorize, which would end the
 *     app's access for that athlete everywhere
 *
 * The OAuth exchange (code → tokens) and the refresh go to www.strava.com. Then:
 *   - strength (Weight Training): POST /api/v3/uploads with the workout as a .fit file, the same
 *     file the app's "Export as .fit file" writes (../fit.js), so Strava fills its Workout Log
 *     (exercises, sets, reps, weight, muscle map) as it does for that file imported by hand
 *     (#1517). An upload is processed after it is accepted: GET /uploads/:id until it names its
 *     activity. One Strava turns down (other than as a duplicate) goes up as below instead.
 *   - cardio, and that fallback: POST /api/v3/activities, a manual activity (name, sport type,
 *     start, length, distance, a description with every exercise and its sets).
 * Tokens are sealed by the hub (crypto.js). `fetchFn` is the network, injectable for the tests:
 * (url, { method, headers, body }) → { status, json() }; `sleep` the wait between two polls. */
import { activityFitMessages, encodeFit, fitItem, fitSerial } from '../fit.js';
import { LIB_BY_ID } from '../../coach/core/library.js';

export const AUTHORIZE_URL = 'https://www.strava.com/oauth/authorize';
export const TOKEN_URL = 'https://www.strava.com/oauth/token';
export const ACTIVITY_URL = 'https://www.strava.com/api/v3/activities';
export const UPLOAD_URL = 'https://www.strava.com/api/v3/uploads';
export const SCOPE = 'activity:write';
const TIMEOUT_MS = 15_000;
// Strava's own limits are 100 requests per 15 minutes and 1000 a day per application; the
// instance stays well under them, a profile further still.
const RATE = { capacity: 60, refillMs: 15_000 };
const CONN_RATE = { capacity: 10, refillMs: 60_000 };
const DESC_MAX = 3500;
// Strava asks for a second or more between two polls; an upload takes under two on average.
const POLL_MS = 1500;
const POLL_TRIES = 8;

// What a cardio exercise is on Strava, by its name. The first that matches wins.
const SPORTS = [
  [/treadmill/i, 'Run', true], [/\b(run|running|jog|jogging|sprint)/i, 'Run', false],
  [/\b(walk|walking)\b/i, 'Walk', false], [/\bhike|hiking\b/i, 'Hike', false],
  [/(stationary|spin|assault|air)\s*bike|bike|cycl|ergometer.*bike/i, 'Ride', true],
  [/row/i, 'Rowing', true], [/elliptical|cross.?trainer/i, 'Elliptical', true],
  [/stair|step.?mill|stepper|climb/i, 'StairStepper', true], [/swim/i, 'Swim', false],
  [/ski.?erg|nordic/i, 'NordicSki', true], [/jump.?rope|skipping/i, 'Workout', false],
];
export function sportOf(name) {
  for (const [re, sport, trainer] of SPORTS) if (re.test(String(name || ''))) return { sport, trainer };
  return { sport: 'Workout', trainer: false };
}

const isCardioSet = s => s && !s.sides && Number(s.minutes) > 0 && !(Number(s.reps) > 0);
const cardioOf = ex => (ex.sets || []).filter(isCardioSet);

/** Minutes east of UTC for `zone` at `ms`. */
function offsetMin(zone, ms) {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: zone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' })
    .formatToParts(new Date(ms)).map(x => [x.type, x.value]));
  return Math.round((Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second) - Math.floor(ms / 1000) * 1000) / 60000);
}
// Without the device's zone (a workout from an older app), the server's: UTC unless TZ is set.
const SERVER_ZONE = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';

/** `ms` as Strava's start_date_local (#1594): the wall clock in `zone`, without an offset. */
export function localTime(ms, zone = SERVER_ZONE) {
  return new Date(ms + offsetMin(zone, ms) * 60_000).toISOString().slice(0, 19);
}

const fmt = n => String(Math.round(n * 100) / 100);
// The catalogue names its exercises in lower case ("barbell bench press"); in the description
// they read like the app shows them. The person's own exercises keep the name they gave them.
function shownName(id, name) {
  const lib = LIB_BY_ID.get(String(id));
  const n = String(name || '');
  return lib && lib.n === n ? n.replace(/(^|[\s(/-])([a-z])/g, (m, a, b) => a + b.toUpperCase()) : n;
}
function setText(s, unit) {
  if (s.sides) return `L ${setText(s.sides.left, unit)} / R ${setText(s.sides.right, unit)}`;
  if (isCardioSet(s)) {
    const km = s.distanceKm != null ? s.distanceKm : (s.speedKmh ? s.speedKmh * s.minutes / 60 : null);
    return [fmt(s.minutes) + ' min', km ? fmt(km) + ' km' : null, s.incline ? fmt(s.incline) + '%' : null].filter(Boolean).join(' · ');
  }
  if (s.seconds != null && !(s.reps > 0)) return (s.weight ? fmt(s.weight) + unit + ' × ' : '') + fmt(s.seconds) + ' s';
  return (s.weight ? fmt(s.weight) + unit + ' × ' : '') + fmt(s.reps || 0);
}

/**
 * The activity for a workout (events.js workoutPayload), or null when there is nothing to send:
 * a strength-only workout with strength uploads off.
 */
export function activityFor(w, { strength = false, sets = true } = {}) {
  if (!w || typeof w !== 'object') return null;
  const exercises = Array.isArray(w.exercises) ? w.exercises : [];
  const cardio = exercises.filter(e => cardioOf(e).length);
  const lifting = exercises.filter(e => (e.sets || []).some(s => !isCardioSet(s)));
  if (!cardio.length && !(strength && lifting.length)) return null;
  const cardioMin = cardio.reduce((a, e) => a + cardioOf(e).reduce((b, s) => b + Number(s.minutes), 0), 0);
  const distanceKm = cardio.reduce((a, e) => a + cardioOf(e).reduce((b, s) => b + (s.distanceKm != null ? Number(s.distanceKm) : s.speedKmh ? s.speedKmh * s.minutes / 60 : 0), 0), 0);
  // Strength on: the whole session as Weight Training, its cardio in the description. Off: the
  // cardio as what it was, the longest exercise naming the sport.
  const asStrength = strength && lifting.length > 0;
  const main = cardio.slice().sort((a, b) => cardioOf(b).reduce((x, s) => x + s.minutes, 0) - cardioOf(a).reduce((x, s) => x + s.minutes, 0))[0];
  const { sport, trainer } = asStrength ? { sport: 'WeightTraining', trainer: true } : sportOf(main?.name);
  const elapsed = asStrength || !cardioMin
    ? (w.durationMin > 0 ? w.durationMin * 60 : Math.max(60, Math.round(cardioMin * 60)))
    : Math.round(cardioMin * 60);
  const unit = w.unit === 'lb' ? ' lb' : ' kg';
  const lines = [];
  // Without the sets (`sets: false`) when only the Workout Log should show them. The .fit upload
  // keeps them, as Hevy's does: the feed shows the description, not the log.
  if (sets) {
    for (const e of asStrength ? exercises : cardio) {
      const done = (e.sets || []).filter(s => !s.warmup && (asStrength || isCardioSet(s)));
      if (done.length) lines.push(`${shownName(e.id, e.name)}: ${done.map(s => setText(s, unit)).join(', ')}`);
    }
    if (asStrength && w.totals?.volume) lines.push('', `Volume ${fmt(w.totals.volume)}${unit}, ${w.totals.sets} sets`);
  }
  if (Array.isArray(w.records) && w.records.length) lines.push(`PRs: ${w.records.map(r => shownName(r.id, r.name)).join(', ')}`);
  if (w.note) lines.push('', w.note);
  lines.push('', 'Logged with openGym');
  while (lines[0] === '') lines.shift();
  const name = (w.name || (asStrength ? 'Strength training' : main?.name) || 'Workout').slice(0, 120);
  return {
    name,
    sport_type: sport,
    start_date_local: w.startedAt ? localTime(Date.parse(w.startedAt), w.timeZone || SERVER_ZONE) : (w.date ? w.date + 'T12:00:00' : localTime(Date.now())),
    elapsed_time: Math.max(1, Math.round(elapsed)),
    description: lines.join('\n').slice(0, DESC_MAX),
    ...(trainer ? { trainer: 1 } : {}),
    ...(!asStrength && distanceKm > 0 ? { distance: Math.round(distanceKm * 1000) } : {}),
  };
}

// The payload's set (events.js setOut) in the app's own fields, which fit.js reads.
const rowOf = s => ({ r: s.reps, w: s.weight, sec: s.seconds, min: s.minutes, km: s.distanceKm, speed: s.speedKmh, hr: s.heartRate, restHr: s.restHeartRate });
const partsOf = s => (s.sides ? [s.sides.left, s.sides.right].filter(Boolean) : [s]);
// What a set is measured in, read off the set itself: the payload does not carry the routine's
// target, and an exercise switched to another mode mid-workout keeps rows of both (minutes and no
// reps is cardio, reps are reps, seconds and no reps a hold). A row that says nothing of itself
// takes the exercise's mode, read off all its sets the same way.
function modeOfSets(sets) {
  const parts = sets.flatMap(partsOf);
  if (parts.length && parts.every(isCardioSet)) return 'cardio';
  if (parts.some(p => p.seconds != null) && !parts.some(p => Number(p.reps) > 0)) return 'time';
  return 'reps';
}
function modeOfSet(p, fallback) {
  if (isCardioSet(p)) return 'cardio';
  if (Number(p.reps) > 0) return 'reps';
  if (Number(p.seconds) > 0) return 'time';
  return fallback;
}

/**
 * The FIT messages for a strength workout (events.js workoutPayload), or null when it has no set
 * to put in a file. The payload has no per-set clock, so the sets share the session evenly
 * (fit.js placeItems), and no drops: the set itself goes up. Warm-ups go in, as in the export.
 */
export function fitMessagesFor(w, { version = '' } = {}) {
  if (!w || typeof w !== 'object') return null;
  const items = [];
  for (const e of Array.isArray(w.exercises) ? w.exercises : []) {
    const sets = Array.isArray(e.sets) ? e.sets : [];
    const lib = LIB_BY_ID.get(String(e.id));
    // The catalogue's English name says what the movement is; one of their own, its own name.
    const ex = { n: lib?.n || e.name, tg: lib?.tg, bp: lib?.bp, eq: lib?.eq };
    // Read off the sets, not the catalogue: a cardio-catalogue exercise (mountain climber, bear
    // crawl) can be logged in reps, and as "cardio" those sets would have no minutes and vanish.
    const mode = modeOfSets(sets);
    for (const s of sets) {
      for (const p of partsOf(s)) {
        // The tick, when the app sent it, puts the set where it happened (and its heart rate).
        const at = Date.parse(p.doneAt || s.doneAt);
        const item = fitItem(rowOf(p), { ex, mode: modeOfSet(p, mode), at: Number.isFinite(at) ? at : null });
        if (item) items.push(item);
      }
    }
  }
  if (!items.length) return null;
  const zone = w.timeZone || SERVER_ZONE;
  let startMs = w.startedAt ? Date.parse(w.startedAt) : NaN;
  if (!Number.isFinite(startMs) && w.date) {
    // A workout with a day and no clock starts at noon where it was logged, as activityFor's
    // start_date_local says, not at noon UTC.
    const noon = Date.parse(w.date + 'T12:00:00Z');
    startMs = noon - offsetMin(zone, noon) * 60_000;
  }
  if (!Number.isFinite(startMs)) return null;
  const endMs = w.endedAt ? Date.parse(w.endedAt) : null;
  return activityFitMessages(items, {
    startMs, endMs, unit: w.unit === 'lb' ? 'lb' : 'kg', version, serial: fitSerial(w.id ?? startMs),
    utcOffsetSec: offsetMin(zone, startMs) * 60, hr: w.heartRate || null,
  });
}

/** The same as the bytes of a .fit file, or null. */
export function fitFor(w, options) {
  const msgs = fitMessagesFor(w, options);
  return msgs ? encodeFit(msgs) : null;
}

const form = o => Object.entries(o).map(([k, v]) => encodeURIComponent(k) + '=' + encodeURIComponent(String(v))).join('&');

async function call(fetchFn, url, body) {
  const ctrl = new AbortController();
  const tm = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
  tm.unref?.();
  const t0 = Date.now();
  try {
    const r = await fetchFn(url, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' }, body: form(body), signal: ctrl.signal });
    let data = null;
    try { data = await r.json(); } catch { /* no body */ }
    return { status: r.status, data, ms: Date.now() - t0 };
  } finally { clearTimeout(tm); }
}
// A call with the athlete's token: a form (an object), a multipart body (FormData, whose
// Content-Type fetch writes with its boundary) or none (a GET).
async function authed(fetchFn, url, token, body, method = 'POST') {
  const ctrl = new AbortController();
  const tm = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
  tm.unref?.();
  const t0 = Date.now();
  const multipart = typeof FormData === 'function' && body instanceof FormData;
  const headers = { Authorization: 'Bearer ' + token, Accept: 'application/json', ...(body && !multipart ? { 'Content-Type': 'application/x-www-form-urlencoded' } : {}) };
  try {
    const r = await fetchFn(url, { method, headers, body: body == null ? undefined : multipart ? body : form(body), signal: ctrl.signal });
    let data = null;
    try { data = await r.json(); } catch { /* no body */ }
    return { status: r.status, data, ms: Date.now() - t0 };
  } finally { clearTimeout(tm); }
}

export function stravaProvider({ env = process.env, fetchFn = globalThis.fetch, now = Date.now, sleep = ms => new Promise(r => setTimeout(r, ms)) } = {}) {
  const clientId = String(env.STRAVA_CLIENT_ID || '').trim();
  const clientSecret = String(env.STRAVA_CLIENT_SECRET || '').trim();

  /** Tokens from Strava's answer, or a refusal the hub turns into a message. */
  const tokensFrom = (r, refreshToken = null) => {
    if (r.status === 200 && r.data?.access_token) {
      return { access: r.data.access_token, refresh: r.data.refresh_token || refreshToken, expiresAt: Number(r.data.expires_at) * 1000 || now() + 3600_000, athlete: r.data.athlete || null };
    }
    return null;
  };

  async function refresh(reveal, reseal) {
    const rt = reveal('refresh');
    if (!rt) return { error: { ok: false, retry: false, gone: true, code: 'reconnect', msg: 'Reconnect Strava: its sign-in is gone.' } };
    let r;
    try { r = await call(fetchFn, TOKEN_URL, { client_id: clientId, client_secret: clientSecret, grant_type: 'refresh_token', refresh_token: rt }); }
    catch { return { error: { ok: false, retry: true, code: 'network', msg: 'Could not reach Strava.' } }; }
    const tok = tokensFrom(r, rt);
    if (!tok) {
      // 400/401: Strava no longer honours it (revoked, or replaced by another service of the same app).
      if (r.status === 400 || r.status === 401) return { error: { ok: false, retry: false, gone: true, status: r.status, code: 'reconnect', msg: 'Reconnect Strava: it no longer accepts this sign-in.' } };
      return { error: { ok: false, retry: true, status: r.status, code: 'http', msg: `Strava answered ${r.status} to the sign-in refresh.` } };
    }
    reseal({ access: tok.access, refresh: tok.refresh, expires: String(tok.expiresAt) });
    return { access: tok.access };
  }

  return {
    id: 'strava',
    kind: 'oauth',
    category: 'training',
    events: ['workout.finished'],
    env: ['STRAVA_CLIENT_ID', 'STRAVA_CLIENT_SECRET'],
    configured: e => !!String(e.STRAVA_CLIENT_ID || '').trim() && !!String(e.STRAVA_CLIENT_SECRET || '').trim(),
    max: 1,
    rate: RATE,
    connRate: CONN_RATE,

    authorizeUrl({ state, redirectUri }) {
      const u = new URL(AUTHORIZE_URL);
      u.search = new URLSearchParams({ client_id: clientId, response_type: 'code', redirect_uri: redirectUri, approval_prompt: 'auto', scope: SCOPE, state }).toString();
      return u.toString();
    },

    /** The callback's code for tokens. → { label, info, secrets, events } or throws { status, code, message }. */
    async callback(query) {
      const fail = (status, code, message) => { throw Object.assign(new Error(message), { status, code }); };
      if (query.error) fail(400, 'denied', 'Strava was not given access.');
      const granted = String(query.scope || '').split(/[\s,]+/);
      if (!granted.includes(SCOPE)) fail(400, 'scope', 'Strava has to be allowed to upload activities. Connect again and leave that box ticked.');
      if (!query.code) fail(400, 'code', 'Strava sent no code back.');
      let r;
      try { r = await call(fetchFn, TOKEN_URL, { client_id: clientId, client_secret: clientSecret, code: String(query.code).slice(0, 200), grant_type: 'authorization_code' }); }
      catch { fail(502, 'network', 'Could not reach Strava.'); }
      const tok = tokensFrom(r);
      if (!tok) fail(502, 'exchange', `Strava did not hand over the sign-in (${r.status}).`);
      const a = tok.athlete || {};
      const who = [a.firstname, a.lastname].filter(Boolean).join(' ').trim() || (a.id ? 'Athlete ' + a.id : 'Strava');
      return {
        label: who.slice(0, 60),
        events: ['workout.finished'],
        info: { athlete: who.slice(0, 80), ...(a.id ? { athleteId: String(a.id).slice(0, 20) } : {}), strength: 'off' },
        secrets: { access: tok.access, refresh: tok.refresh, expires: String(tok.expiresAt) },
      };
    },

    connect() { throw Object.assign(new Error('connect Strava through its sign-in'), { status: 400, code: 'oauth' }); },

    /** The one setting: strength workouts too, as Weight Training. And pause. */
    update(input, rec) {
      const patch = {};
      if (typeof input.strength === 'boolean') patch.info = { ...(rec?.info || {}), strength: input.strength ? 'on' : 'off' };
      if (typeof input.paused === 'boolean') patch.paused = input.paused;
      return patch;
    },

    /** One upload. `reveal(name)` opens a sealed secret, `reseal(map)` stores refreshed ones. */
    async deliver(job, reveal, { reseal = () => {}, info = {}, live = () => true } = {}) {
      const w = job.payload?.data?.workout;
      if (job.ev === 'test') {
        // "Send test" checks the sign-in without posting an activity nobody did.
        const r = await refresh(reveal, reseal);
        return r.error || { ok: true, status: 200 };
      }
      const act = activityFor(w, { strength: info.strength === 'on' });
      if (!act) return { ok: true, status: 0, msg: 'Nothing to upload: strength workouts are off.' };

      // One request with the athlete's token, renewed first when it is about to run out and
      // once more when Strava refuses it. → { res } or { error } (a delivery result).
      let token = reveal('access');
      // `guard`, when given, is asked right before each request goes out (a token refresh can
      // take a while): false stops it with `{ defer }`, and nothing is written.
      const send = async (url, body, method, guard = null) => {
        const exp = Number(reveal('expires')) || 0;
        if (!token || exp - now() < 120_000) {
          const r = await refresh(reveal, reseal);
          if (r.error) return { error: r.error };
          token = r.access;
        }
        if (guard && !guard()) return { error: { defer: 60_000 } };
        let res;
        try { res = await authed(fetchFn, url, token, body, method); }
        catch { return { error: { ok: false, retry: true, code: 'network', msg: 'Could not reach Strava.' } }; }
        if (res.status === 401) {
          const r = await refresh(reveal, reseal);
          if (r.error) return { error: r.error };
          token = r.access;
          if (guard && !guard()) return { error: { defer: 60_000 } };
          try { res = await authed(fetchFn, url, token, body, method); }
          catch { return { error: { ok: false, retry: true, code: 'network', msg: 'Could not reach Strava.' } }; }
        }
        return { res };
      };
      // What a refusal means, whichever endpoint gave it.
      const refused = res => {
        if (res.status === 429) return { ok: false, retry: true, retryAfterMs: 15 * 60_000, status: 429, code: 'rate', msg: 'Strava says slow down, trying again in 15 minutes.' };
        if (res.status >= 500) return { ok: false, retry: true, status: res.status, code: 'http', msg: `Strava answered ${res.status}.` };
        if (res.status === 403 || res.status === 401) return { ok: false, retry: false, gone: true, status: res.status, code: 'reconnect', msg: 'Reconnect Strava: it no longer lets openGym upload.' };
        return null;
      };

      /* The .fit upload. → { done: a delivery result } or { note } to go up as an activity. */
      const uploadFit = async (bytes, a, wk) => {
        const body = new FormData();
        body.append('file', new Blob([bytes], { type: 'application/vnd.ant.fit' }), 'opengym-workout.fit');
        body.append('data_type', 'fit');
        body.append('sport_type', 'WeightTraining');
        body.append('trainer', '1');
        body.append('name', a.name);
        body.append('description', activityFor(wk, { strength: true })?.description || '');
        // The same workout sent twice (a retry after a lost answer) is the same upload to Strava.
        body.append('external_id', `opengym-${String(wk.id || a.start_date_local).slice(0, 80)}.fit`);
        const sent = await send(UPLOAD_URL, body);
        if (sent.error) return { done: sent.error };
        let r = sent.res;
        // Strava's verdict on the file, from the upload (a 400) or from a poll: the error text,
        // which may carry HTML. A duplicate is on Strava already (sent before, or imported by
        // hand), so there is nothing more to do; anything else goes up as an activity.
        const verdict = (res, t) => {
          const err = typeof res.data?.error === 'string' ? res.data.error.replace(/<[^>]*>/g, '').trim() : '';
          if (!err) return null;
          if (/duplicate/i.test(err)) return { done: { ok: true, status: 200, ms: t, msg: 'Already on Strava.' } };
          return { note: `Strava could not read the .fit file (${err.slice(0, 120)}), sent as an activity instead.` };
        };
        if (r.status !== 201 && r.status !== 200) {
          const no = refused(r);
          if (no) return { done: no };
          return verdict(r, r.ms || 0) || { note: `Strava did not take the .fit file (${r.status}), sent as an activity instead.` };
        }
        const t0 = r.ms || 0;
        // Not done yet. Trying again later uploads the file again: Strava then calls it a
        // duplicate if the first one went through, or turns it down the same way if it did not.
        const later = msg => ({ done: { ok: false, retry: true, retryAfterMs: 5 * 60_000, status: 202, code: 'processing', msg } });
        for (let i = 0; ; i++) {
          const v = verdict(r, t0);
          if (v) return v;
          if (r.data?.activity_id) return { done: { ok: true, status: 201, ms: t0 } };
          const id = r.data?.id_str || (r.data?.id != null ? String(r.data.id) : '');
          // Taken, but with nothing to follow it by (no upload id, or an answer that could not be
          // read): not known to be on Strava, so not done either.
          if (!id) return later('Strava took the file without an upload id, checking again later.');
          if (i >= POLL_TRIES) return later('Strava is still processing the upload, checking again later.');
          await sleep(POLL_MS);
          const p = await send(`${UPLOAD_URL}/${encodeURIComponent(id)}`, null, 'GET');
          // A poll that fails says what it means like any call (reconnect, slow down, try again).
          if (p.error) return { done: p.error };
          if (p.res.status !== 200) {
            const no = refused(p.res);
            return no ? { done: no } : later(`Strava answered ${p.res.status} while processing the upload.`);
          }
          r = p.res;
        }
      };

      let note = '';
      if (act.sport_type === 'WeightTraining') {
        const file = fitFor(w);
        if (file) {
          const up = await uploadFit(file, act, w);
          if (up.done) return up.done;
          note = up.note;
          // The upload took a while: if the connection was paused, disconnected or had strength
          // turned off meanwhile, write nothing more to Strava now. The outbox comes back to it
          // (or has dropped it) and reads the settings afresh.
          if (!live()) return { defer: 60_000 };
        }
      }
      // After a .fit file Strava turned down, the fallback asks again right before it posts.
      const { res, error } = await send(ACTIVITY_URL, act, 'POST', note ? live : null);
      if (error) return error;
      if (res.status === 201 || res.status === 200) return { ok: true, status: res.status, ms: res.ms, ...(note ? { msg: note } : {}) };
      return refused(res) || { ok: false, retry: false, status: res.status, code: 'http', msg: `Strava refused the activity (${res.status}).` };
    },
  };
}
