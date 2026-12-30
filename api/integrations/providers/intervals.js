/* Intervals.icu: a finished workout's exercises and sets go onto the matching activity on
 * Intervals.icu, the way Intervals.icu's own Hevy connection does it. The session is recorded
 * by a watch (the openGym watch app saves it to Apple Health or Health Connect, and whatever
 * already uploads those, Intervals.icu Companion, Garmin Connect and so on, brings it in with
 * its heart rate); openGym adds what the watch cannot know: every exercise, set, rep and weight,
 * with the muscles each one works. Intervals.icu shows them on the activity like a Hevy session,
 * with its muscle map and the total lifted, and the activity keeps its pairing with the planned
 * workout on the calendar.
 *
 *   1. Look for the recording: a strength activity (WeightTraining, Workout) that started
 *      within 10 minutes of the workout, or overlaps most of it. Another logging app's own copy
 *      of the session (Hevy's) is not a recording: the watch's may still be on its way.
 *   2. Found: write the sets to its `strength` field (PUT /api/v1/activity/{id}), and give it
 *      the workout's name when it still has the watch's generic one ("Strength Training").
 *      Sets another app put there (Hevy) are left alone.
 *   3. Not there yet (the phone has not synced, the uploader has not run): wait and look again,
 *      every 2 minutes for the first half hour, then every 10, for up to 12 hours, without
 *      spending a retry.
 *   4. Still nothing: a manual activity of its own with the sets (unless that is switched off),
 *      tagged with external_id "opengym:<profile>:<workout id>" (the profile part is a hash, so
 *      two openGym profiles on one Intervals.icu athlete never take each other's). openGym keeps
 *      looking every hour for up to 36 hours more: if the recording turns up, the sets move onto
 *      it and openGym removes its own manual activity, so the session is there once.
 *
 * The session's effort goes on too (icu_rpe, 1 to 10): the average of the working sets the person
 * rated, RPE or 10 minus RIR. It fills an activity that has none; one already there (typed on
 * Intervals.icu, or brought by the watch's uploader) stays.
 *
 * An edit of a logged workout (workout.updated) sends the sets again: Intervals.icu replaces
 * the whole list, so the activity always shows the workout as it is now. The outbox sends the
 * versions of one workout in order (outbox.js, versions).
 *
 * Each person brings their own API key (intervals.icu → Settings → Developer Settings), so there
 * is nothing for the admin to register: INTEGRATIONS=intervals is enough. The key is sealed by
 * the hub (crypto.js). The API is https://intervals.icu/api/v1, Basic auth with the user name
 * API_KEY. `fetchFn` is the network, injectable for the tests: (url, { method, headers, body })
 * → { status, json() }. docs/INTEGRATIONS.md, Intervals.icu. */
import crypto from 'node:crypto';
import { LIB_BY_ID } from '../../coach/core/library.js';
import { UPDATE_EVENT } from '../events.js';

export const API = 'https://intervals.icu/api/v1';
const TIMEOUT_MS = 20_000;
// Intervals.icu asks API users to stay reasonable; the instance and each connection stay well
// under anything a person logging workouts could reach.
const RATE = { capacity: 30, refillMs: 2000 };
const CONN_RATE = { capacity: 20, refillMs: 60_000 };

export const MATCH_START_MS = 10 * 60_000;     // a recording started this close is the same session
export const MATCH_OVERLAP = 0.6;              // or one that covers this much of the shorter of the two
export const WAIT_MS = 12 * 3600_000;          // how long to wait for the recording to arrive
export const LOOK_AGAIN_MS = 10 * 60_000;      // and how often to look meanwhile
// The watch's upload (Intervals.icu Companion and the like) usually lands within minutes, so the
// first half hour looks every 2 minutes: the sets show up soon after the recording does.
export const LOOK_SOON_MS = 2 * 60_000;
export const SOON_MS = 30 * 60_000;
export const lookAgainAfter = waited => (waited < SOON_MS ? LOOK_SOON_MS : LOOK_AGAIN_MS);
// After openGym made its own activity: how long it still looks for the recording, and how often.
export const LATE_MS = 36 * 3600_000;
export const LOOK_LATE_MS = 60 * 60_000;
const STRENGTH_TYPES = new Set(['WeightTraining', 'Workout']);
// Activities another logging app makes of its own sessions: never the watch's recording. Taking
// one for it (it arrived first, the watch's upload came hours later) left the recording bare.
const LOGGING_APPS = new Set(['HEVY']);
// The names a watch gives a strength session on its own; one of these is replaced by the workout's.
const GENERIC_NAME = /^(traditional |functional )?(strength( training)?|weight ?training|workout|other)$/i;
const LB = 0.45359237;
const KEY_RE = /^[A-Za-z0-9_-]{10,100}$/;
const ATHLETE_RE = /^(0|i?\d{1,12})$/;

/* ---------------------------------------------------------- the strength data -- */

// The catalogue's body parts and muscles in Intervals.icu's words (its Exercise schema).
const CATEGORY = {
  waist: 'abs', back: 'back', chest: 'chest', 'upper legs': 'legs', 'lower legs': 'calves',
  'upper arms': 'arms', 'lower arms': 'arms', shoulders: 'shoulders', cardio: 'cardio', 'full body': 'full-body',
};
const MUSCLE = {
  abs: 'abs', obliques: 'obliques', lats: 'lats', pectorals: 'chest', chest: 'chest', hamstrings: 'hamstrings',
  triceps: 'triceps', spine: 'lower-back', 'lower back': 'lower-back', 'upper back': 'traps', quads: 'quads',
  biceps: 'biceps', glutes: 'glutes', 'side delts': 'shoulders', 'front delts': 'shoulders', 'rear delts': 'shoulders',
  delts: 'shoulders', shoulders: 'shoulders', forearms: 'forearms', traps: 'traps', calves: 'calves',
  'serratus anterior': 'serratus', serratus: 'serratus', adductors: 'adductors', abductors: 'abductors',
  shins: 'tibialis', tibialis: 'tibialis', 'hip flexors': 'hip-flexors', 'levator scapulae': 'neck', neck: 'neck',
  soleus: 'soleus', brachialis: 'brachialis',
  // The app's muscle picker, which a person's own exercise is named with.
  quadriceps: 'quads', gluteal: 'glutes', hamstring: 'hamstrings', trapezius: 'traps', forearm: 'forearms',
  'front-delts': 'shoulders', 'side-delts': 'shoulders', 'rear-delts': 'shoulders', 'upper-back': 'traps',
  'lower-back': 'lower-back', 'hip-flexors': 'hip-flexors',
};
export const categoryOf = bodyPart => CATEGORY[String(bodyPart || '').toLowerCase()] || null;
export const muscleOf = target => MUSCLE[String(target || '').toLowerCase()] || null;

const num = v => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const round = (v, step) => Math.round(v / step) * step;
const list = v => (Array.isArray(v) ? v : []);
// How hard a set was on the RPE scale: its RPE, or 10 minus its RIR. Null when not rated.
const effortOf = s => {
  const v = num(s?.rpe) ?? (num(s?.rir) != null ? 10 - s.rir : null);
  return v == null ? null : Math.min(10, Math.max(0, v));
};

// The catalogue names its exercises in lower case ("barbell bench press"); on Intervals.icu they
// read like the app shows them. The person's own exercises keep the name they gave them.
function displayName(e) {
  const name = String(e.name || e.id || 'Exercise').slice(0, 80);
  const lib = LIB_BY_ID.get(String(e.id));
  if (lib && lib.n === e.name) return name.replace(/(^|[\s(/-])([a-z])/g, (m, a, b) => a + b.toUpperCase());
  return name;
}

// A per-side row as one set that counts for both sides: the left side's reps or time (a side
// done short shows on the left), the heavier side's weight, the harder side's effort, and the
// drops of a side that had them.
function flat(s) {
  if (!s?.sides) return s || {};
  const L = s.sides.left || {}, R = s.sides.right || {};
  const pick = k => num(L[k]) ?? num(R[k]);
  const efforts = [L, R].map(effortOf).filter(v => v != null);
  return {
    ...s, sides: undefined, reps: pick('reps'), seconds: pick('seconds'), weight: Math.max(num(L.weight) ?? 0, num(R.weight) ?? 0) || null,
    ...(efforts.length ? { rpe: Math.max(...efforts) } : {}),
    warmup: s.warmup || L.warmup || R.warmup, failure: s.failure || L.failure || R.failure, drop: L.drop || R.drop,
    drops: list(L.drops).length ? L.drops : R.drops,
  };
}
const isCardio = s => num(s.minutes) > 0 && !(num(s.reps) > 0);

/** One exercise of a workout (events.js workoutPayload) as Intervals.icu's Exercise, or null. */
export function exerciseFor(e, unit = 'kg') {
  const rows = (Array.isArray(e?.sets) ? e.sets : []).map(flat);
  if (!rows.length) return null;
  const toKg = w => (num(w) > 0 ? round(unit === 'lb' ? w * LB : w, 0.001) : null);
  const anyWeight = rows.some(s => num(s.weight) > 0);
  const anyReps = rows.some(s => num(s.reps) > 0);
  let measure;
  if (rows.every(isCardio)) measure = rows.some(s => num(s.distanceKm) > 0) ? 'distance_time' : 'time';
  else if (anyReps) {
    const body = /body ?weight|weighted/i.test(String(e.equipment || ''));
    measure = e.assisted ? 'assisted_reps' : anyWeight ? (body ? 'weighted_reps' : 'weight_reps') : 'reps';
  } else if (rows.some(s => num(s.seconds) > 0)) measure = anyWeight ? 'weight_time' : 'time';
  else measure = anyWeight ? 'weight_reps' : 'reps';

  // A drop set is its main set, then one "drop" set for each weight it dropped to, as
  // Intervals.icu shows a Hevy drop set. A drop set saved without its drops is one "drop" set.
  const sets = rows.flatMap(s => {
    const drops = list(s.drops).filter(d => num(d?.reps) > 0);
    const o = { type: s.warmup ? 'warmup' : s.failure ? 'failure' : s.drop && !drops.length ? 'drop' : 'normal' };
    if (num(s.reps) != null) o.reps = Math.max(0, Math.round(s.reps));
    const kg = toKg(s.weight);
    if (kg != null) o.kg = kg;
    const sec = isCardio(s) ? num(s.minutes) * 60 : num(s.seconds);
    if (sec != null) o.seconds = Math.max(0, Math.round(sec));
    if (num(s.distanceKm) > 0) o.meters = Math.round(s.distanceKm * 1000);
    const rpe = effortOf(s);
    if (rpe != null) o.rpe = rpe;
    return [o, ...drops.map(d => {
      const k = toKg(d.weight);
      return { type: 'drop', reps: Math.round(d.reps), ...(k != null ? { kg: k } : {}) };
    })];
  });
  const out = { name: displayName(e), measure, sets };
  const cat = categoryOf(e.bodyPart);
  if (cat) out.category = cat;
  const m = muscleOf(e.target);
  if (m) out.muscles = [m];
  if ((e.sets || []).some(s => s?.sides)) out.per_side = true;
  if (e.superset) out.superset = String(e.superset).slice(0, 40);
  return out;
}

/** A short hash of the profile, so the tag on Intervals.icu says whose workout it is without saying who. */
export const profileTag = uid => crypto.createHash('sha256').update('opengym-intervals ' + String(uid)).digest('base64url').slice(0, 10);
/** The tag openGym puts on what it writes: "opengym:<profile>:<workout id>". */
export const externalId = (w, uid = null) => 'opengym:' + (uid != null && uid !== '' ? profileTag(uid) + ':' : '') + String(w?.id || '').slice(0, 80);

/** The `strength` value for a workout, or null when it has no sets at all. */
export function strengthFor(w, uid = null) {
  const unit = w?.unit === 'lb' ? 'lb' : 'kg';
  const exercises = (Array.isArray(w?.exercises) ? w.exercises : []).map(e => exerciseFor(e, unit)).filter(Boolean);
  return exercises.length ? { external_id: externalId(w, uid), exercises } : null;
}

/** The session's effort, 1 to 10 (Intervals.icu's icu_rpe): the average of the working sets the
 *  person rated, rounded. A per-side set counts once, at its harder side. Null with none rated. */
export function sessionRpe(w) {
  const values = [];
  for (const e of list(w?.exercises)) for (const s of list(e?.sets)) {
    const row = flat(s);
    if (row.warmup) continue;
    const v = effortOf(row);
    if (v != null) values.push(v);
  }
  if (!values.length) return null;
  return Math.min(10, Math.max(1, Math.round(values.reduce((a, b) => a + b, 0) / values.length)));
}
const hasRpe = a => num(a?.icu_rpe) > 0;

/* ---------------------------------------------------------- finding the recording -- */

/** Minutes east of UTC for `zone` at `ms`. */
function offsetMin(zone, ms) {
  try {
    const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: zone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' })
      .formatToParts(new Date(ms)).map(x => [x.type, x.value]));
    return Math.round((Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second) - Math.floor(ms / 1000) * 1000) / 60000);
  } catch { return 0; }
}
const SERVER_ZONE = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
/** `ms` as the wall clock in `zone`, without an offset (Intervals.icu's start_date_local). */
export const localTime = (ms, zone = SERVER_ZONE) => new Date(ms + offsetMin(zone, ms) * 60_000).toISOString().slice(0, 19);

// When an activity started, in ms: its UTC start_date, or its local one read in the workout's zone.
function startOf(a, zone) {
  if (typeof a?.start_date === 'string' && a.start_date) {
    const t = Date.parse(/[zZ]|[+-]\d\d:?\d\d$/.test(a.start_date) ? a.start_date : a.start_date + 'Z');
    if (Number.isFinite(t)) return t;
  }
  if (typeof a?.start_date_local === 'string' && a.start_date_local) {
    const asUtc = Date.parse(a.start_date_local.slice(0, 19) + 'Z');
    if (Number.isFinite(asUtc)) return asUtc - offsetMin(zone, asUtc) * 60_000;
  }
  return null;
}

/**
 * The watch's recording of the workout among `activities`, or null: a strength activity that
 * started within MATCH_START_MS of it, or covers MATCH_OVERLAP of the shorter of the two. The one
 * that overlaps most wins, then the closest start. openGym's own manual activity never counts,
 * nor does another logging app's (LOGGING_APPS).
 */
export function findRecording(activities, { start, end, zone = SERVER_ZONE, ext = null }) {
  if (!Number.isFinite(start)) return null;
  const wEnd = Number.isFinite(end) && end > start ? end : null;
  let best = null;
  for (const a of Array.isArray(activities) ? activities : []) {
    if (!a || a.deleted || !STRENGTH_TYPES.has(a.type) || (ext && a.external_id === ext)) continue;
    if (LOGGING_APPS.has(String(a.source || '').toUpperCase())) continue;
    const s = startOf(a, zone);
    if (s == null) continue;
    const len = num(a.elapsed_time) > 0 ? a.elapsed_time * 1000 : num(a.moving_time) > 0 ? a.moving_time * 1000 : 0;
    const diff = Math.abs(s - start);
    let overlap = 0;
    if (wEnd && len) {
      const shared = Math.max(0, Math.min(s + len, wEnd) - Math.max(s, start));
      overlap = shared / Math.min(len, wEnd - start);
    }
    if (diff > MATCH_START_MS && overlap < MATCH_OVERLAP) continue;
    if (!best || overlap > best.overlap + 1e-9 || (Math.abs(overlap - best.overlap) <= 1e-9 && diff < best.diff)) best = { a, overlap, diff };
  }
  return best ? best.a : null;
}

/* ---------------------------------------------------------- the network -- */

const day = ms => new Date(ms).toISOString().slice(0, 10);

async function request(fetchFn, method, url, key, body, version) {
  const ctrl = new AbortController();
  const tm = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
  tm.unref?.();
  const t0 = Date.now();
  try {
    const headers = { Authorization: 'Basic ' + Buffer.from('API_KEY:' + key).toString('base64'), Accept: 'application/json', 'User-Agent': 'openGym/' + version };
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    const r = await fetchFn(url, { method, headers, ...(body !== undefined ? { body: JSON.stringify(body) } : {}), signal: ctrl.signal });
    let data = null;
    try { data = await r.json(); } catch { /* no body */ }
    return { status: r.status, data, ms: Date.now() - t0 };
  } finally { clearTimeout(tm); }
}

// An answer that is not a success, as what the outbox should do with it.
function failure(res, what) {
  const s = res.status;
  if (s === 401 || s === 403) return { ok: false, retry: false, gone: true, status: s, code: 'reconnect', msg: 'Intervals.icu refused the API key. Add the connection again with a new key.' };
  if (s === 429) return { ok: false, retry: true, retryAfterMs: 60_000, status: s, code: 'rate', msg: 'Intervals.icu says slow down, trying again in a minute.' };
  if (s >= 500 || s === 404 || s === 408) return { ok: false, retry: true, status: s, code: 'http', msg: `Intervals.icu answered ${s} to ${what}.` };
  return { ok: false, retry: false, status: s, code: 'http', msg: `Intervals.icu refused ${what} (${s}).` };
}
const NETWORK = { ok: false, retry: true, code: 'network', msg: 'Could not reach Intervals.icu.' };
const okStatus = s => s >= 200 && s < 300;

/* ---------------------------------------------------------- the provider -- */

export function intervalsProvider({ fetchFn = globalThis.fetch, now = Date.now, version = 'dev' } = {}) {
  const call = (method, path, key, body) => request(fetchFn, method, API + path, key, body, version);

  return {
    id: 'intervals',
    kind: 'apikey',
    category: 'training',
    events: ['workout.finished', UPDATE_EVENT],
    env: [],
    configured: () => true,
    max: 1,
    rate: RATE,
    connRate: CONN_RATE,

    /** The form: the API key, and the athlete id when it is not the key's own (0). */
    connect(input) {
      const fail = (message, code = 'invalid') => { throw Object.assign(new Error(message), { status: 400, code }); };
      const key = String(input?.apiKey ?? '').trim();
      if (!KEY_RE.test(key)) fail('That does not look like an Intervals.icu API key. Copy it from Settings, Developer Settings on intervals.icu.', 'key');
      const athlete = String(input?.athleteId ?? '0').trim() || '0';
      if (!ATHLETE_RE.test(athlete)) fail('The athlete id is the i and the number on intervals.icu (Settings, Developer Settings), or leave it empty.', 'athlete');
      return {
        label: athlete === '0' ? 'Intervals.icu' : 'Intervals.icu ' + athlete,
        events: ['workout.finished', UPDATE_EVENT],
        info: { athleteId: athlete, fallback: input?.fallback === false ? 'off' : 'on', rename: input?.rename === false ? 'off' : 'on' },
        secrets: { key },
      };
    },

    /** The settings: a manual activity when no recording turns up, renaming the recording. And pause. */
    update(input, rec) {
      const patch = {};
      const info = { ...(rec?.info || {}) };
      let changed = false;
      if (typeof input.fallback === 'boolean') { info.fallback = input.fallback ? 'on' : 'off'; changed = true; }
      if (typeof input.rename === 'boolean') { info.rename = input.rename ? 'on' : 'off'; changed = true; }
      if (changed) patch.info = info;
      if (typeof input.paused === 'boolean') patch.paused = input.paused;
      return patch;
    },

    /** One workout onto Intervals.icu. `reveal(name)` opens a sealed secret. */
    async deliver(job, reveal, { info = {} } = {}) {
      const key = reveal('key');
      if (!key) return { ok: false, retry: false, gone: true, code: 'reconnect', msg: 'The API key is gone. Add the connection again.' };
      const aid = ATHLETE_RE.test(String(info.athleteId || '')) ? String(info.athleteId) : '0';

      if (job.ev === 'test') {
        // "Send test" checks the key without touching an activity.
        let r;
        try { r = await call('GET', `/athlete/${aid}`, key); } catch { return NETWORK; }
        return okStatus(r.status) ? { ok: true, status: r.status, ms: r.ms } : failure(r, 'the API key');
      }

      const w = job.payload?.data?.workout;
      const strength = strengthFor(w, job.uid);
      if (!strength) return { ok: true, status: 0, msg: 'Nothing to send: no sets were done.' };
      const ext = strength.external_id;
      const rpe = sessionRpe(w);
      // A look again after openGym made its own activity (outbox.js, follow-ups).
      const followUp = Number(job.followUps) > 0;
      const start = Date.parse(w.startedAt || '');
      const end = Date.parse(w.endedAt || '');
      const zone = w.timeZone || SERVER_ZONE;
      const name = String(w.name || 'Strength training').slice(0, 120);

      // The days around it (Intervals.icu filters by the athlete's local date).
      const around = Number.isFinite(start) ? start : Date.parse((w.date || day(now())) + 'T12:00:00Z');
      let list;
      try { list = await call('GET', `/athlete/${aid}/activities?oldest=${day(around - 86400_000)}&newest=${day(around + 86400_000)}`, key); } catch { return NETWORK; }
      if (!okStatus(list.status)) return failure(list, 'the activity list');
      const acts = Array.isArray(list.data) ? list.data : [];
      const ours = acts.find(a => a && !a.deleted && a.external_id === ext) || null;
      const rec = findRecording(acts, { start, end, zone, ext });
      const waited = now() - (Number(job.createdAt) || now());
      // Still looking for a recording that comes after openGym's own activity.
      const late = Number.isFinite(start) && waited < WAIT_MS + LATE_MS;

      if (rec) {
        let full;
        try { full = await call('GET', `/activity/${encodeURIComponent(rec.id)}`, key); } catch { return NETWORK; }
        if (!okStatus(full.status)) return failure(full, 'the recording');
        const there = full.data?.strength;
        if (Array.isArray(there?.exercises) && there.exercises.length && there.external_id !== ext) {
          return { ok: true, status: full.status, ms: full.ms, msg: 'That activity already has sets from another app, left as it was.' };
        }
        const body = { strength };
        if (info.rename !== 'off' && w.name && GENERIC_NAME.test(String(full.data?.name || rec.name || '').trim())) body.name = name;
        if (rpe != null && !hasRpe(full.data) && !hasRpe(rec)) body.icu_rpe = rpe;
        let put;
        try { put = await call('PUT', `/activity/${encodeURIComponent(rec.id)}`, key, body); } catch { return NETWORK; }
        if (!okStatus(put.status)) return failure(put, 'the sets');
        // The recording came after openGym gave up waiting: its own copy goes, so the session is
        // there once. A copy that could not be removed is tried again (the sets go on again too,
        // which changes nothing); one already gone is fine.
        if (ours) {
          let del;
          try { del = await call('DELETE', `/activity/${encodeURIComponent(ours.id)}`, key); } catch { return NETWORK; }
          if (!okStatus(del.status) && del.status !== 404) return failure(del, 'removing openGym\'s own copy');
          return { ok: true, status: put.status, ms: put.ms, msg: 'The watch recording turned up: the sets are on it now, and openGym\'s own activity is gone.' };
        }
        return { ok: true, status: put.status, ms: put.ms };
      }

      if (ours) {
        // Nothing new for openGym's own activity on a look again: this job wrote it.
        if (followUp) return late ? { ok: true, quiet: true, again: LOOK_LATE_MS } : { ok: true, quiet: true };
        const body = { strength, name, ...(rpe != null ? { icu_rpe: rpe } : {}) };
        let put;
        try { put = await call('PUT', `/activity/${encodeURIComponent(ours.id)}`, key, body); } catch { return NETWORK; }
        if (!okStatus(put.status)) return failure(put, 'the sets');
        return { ok: true, status: put.status, ms: put.ms, ...(late ? { again: LOOK_LATE_MS } : {}) };
      }
      // openGym's own activity was removed on Intervals.icu meanwhile: it is not made again.
      if (followUp) return { ok: true, quiet: true };

      // No recording yet: look again in a while, without spending a retry.
      if (Number.isFinite(start) && waited < WAIT_MS) return { defer: lookAgainAfter(waited) };
      if (info.fallback === 'off') return { ok: true, status: 0, msg: 'No watch recording of this workout turned up, so nothing was sent.' };

      const elapsed = Number.isFinite(start) && Number.isFinite(end) && end > start ? Math.round((end - start) / 1000) : Math.max(60, Math.round((Number(w.durationMin) || 45) * 60));
      const act = {
        type: 'WeightTraining',
        name,
        start_date_local: Number.isFinite(start) ? localTime(start, zone) : (w.date || day(now())) + 'T12:00:00',
        elapsed_time: elapsed,
        moving_time: elapsed,
        external_id: ext,
        ...(rpe != null ? { icu_rpe: rpe } : {}),
        strength,
      };
      let made;
      try { made = await call('POST', `/athlete/${aid}/activities/manual`, key, act); } catch { return NETWORK; }
      if (!okStatus(made.status)) return failure(made, 'the activity');
      // A manual activity can come back without the effort it was sent with: set it on its own.
      const id = made.data?.id;
      if (rpe != null && id != null && !hasRpe(made.data)) {
        try { await call('PUT', `/activity/${encodeURIComponent(id)}`, key, { icu_rpe: rpe }); } catch { /* the activity is there; the effort is not worth a second one */ }
      }
      return { ok: true, status: made.status, ms: made.ms, msg: 'No watch recording turned up, so it is on Intervals.icu as an activity of its own.', ...(late ? { again: LOOK_LATE_MS } : {}) };
    },
  };
}
