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
 *      tagged with external_id "opengym:<workout id>". If the recording turns up later, the sets
 *      move onto it and openGym removes its own manual activity, so the session is there once.
 *
 * An edit of a logged workout (workout.updated) sends the sets again: Intervals.icu replaces
 * the whole list, so the activity always shows the workout as it is now.
 *
 * Each person brings their own API key (intervals.icu → Settings → Developer Settings), so there
 * is nothing for the admin to register: INTEGRATIONS=intervals is enough. The key is sealed by
 * the hub (crypto.js). The API is https://intervals.icu/api/v1, Basic auth with the user name
 * API_KEY. `fetchFn` is the network, injectable for the tests: (url, { method, headers, body })
 * → { status, json() }. docs/INTEGRATIONS.md, Intervals.icu. */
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

// The catalogue names its exercises in lower case ("barbell bench press"); on Intervals.icu they
// read like the app shows them. The person's own exercises keep the name they gave them.
function displayName(e) {
  const name = String(e.name || e.id || 'Exercise').slice(0, 80);
  const lib = LIB_BY_ID.get(String(e.id));
  if (lib && lib.n === e.name) return name.replace(/(^|[\s(/-])([a-z])/g, (m, a, b) => a + b.toUpperCase());
  return name;
}

// A per-side row as one set that counts for both sides: the left side's reps or time (a side
// done short shows on the left), the heavier side's weight.
function flat(s) {
  if (!s?.sides) return s || {};
  const L = s.sides.left || {}, R = s.sides.right || {};
  const pick = k => num(L[k]) ?? num(R[k]);
  return { ...s, sides: undefined, reps: pick('reps'), seconds: pick('seconds'), weight: Math.max(num(L.weight) ?? 0, num(R.weight) ?? 0) || null };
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

  const sets = rows.map(s => {
    const o = { type: s.warmup ? 'warmup' : s.failure ? 'failure' : s.drop ? 'drop' : 'normal' };
    if (num(s.reps) != null) o.reps = Math.max(0, Math.round(s.reps));
    const kg = toKg(s.weight);
    if (kg != null) o.kg = kg;
    const sec = isCardio(s) ? num(s.minutes) * 60 : num(s.seconds);
    if (sec != null) o.seconds = Math.max(0, Math.round(sec));
    if (num(s.distanceKm) > 0) o.meters = Math.round(s.distanceKm * 1000);
    const rpe = num(s.rpe) ?? (num(s.rir) != null ? 10 - s.rir : null);
    if (rpe != null) o.rpe = Math.min(10, Math.max(0, rpe));
    return o;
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

export const externalId = w => 'opengym:' + String(w?.id || '').slice(0, 80);

/** The `strength` value for a workout, or null when it has no sets at all. */
export function strengthFor(w) {
  const unit = w?.unit === 'lb' ? 'lb' : 'kg';
  const exercises = (Array.isArray(w?.exercises) ? w.exercises : []).map(e => exerciseFor(e, unit)).filter(Boolean);
  return exercises.length ? { external_id: externalId(w), exercises } : null;
}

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

/* ---------------------------------------------------------- the calendar -- */

// How far ahead the plan is read: two weeks, as a coach plans them.
export const PLAN_DAYS = 14;
export const PLAN_MAX_DAYS = 21;
const PLAN_TYPES = new Set(['WeightTraining']);
export const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;
export function isoPlus(iso, n) {
  const d = new Date(iso + 'T12:00:00Z');
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

/** Intervals.icu's calendar entries as the planned strength sessions: [{ id, date, name }]. */
export function planEvents(list, from, to) {
  const out = [];
  for (const e of Array.isArray(list) ? list : []) {
    if (!e || typeof e !== 'object') continue;
    if (String(e.category || 'WORKOUT').toUpperCase() !== 'WORKOUT' || !PLAN_TYPES.has(String(e.type || ''))) continue;
    const date = String(e.start_date_local || '').slice(0, 10);
    if (!ISO_DAY.test(date) || date < from || date > to) continue;
    const name = String(e.name || '').replace(/\s+/g, ' ').trim().slice(0, 120);
    if (!name) continue;
    out.push({ id: String(e.id ?? '').slice(0, 40), date, name });
  }
  return out.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0)).slice(0, 60);
}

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
      if (typeof input.plan === 'boolean') { info.plan = input.plan ? 'on' : 'off'; changed = true; }
      if (changed) patch.info = info;
      if (typeof input.paused === 'boolean') patch.paused = input.paused;
      return patch;
    },

    /**
     * The strength sessions planned on the calendar from `from` for `days` days (read only):
     * [{ id, date, name }] or { error }. Only the Weight Training workouts, so a physio or
     * mobility routine planned as a plain "Workout" is not taken for a gym session.
     */
    async plan(reveal, { info = {}, from, days = PLAN_DAYS } = {}) {
      const key = reveal('key');
      if (!key) return { error: 'Its settings cannot be read any more. Add it again.', code: 'sealed' };
      const aid = ATHLETE_RE.test(String(info.athleteId || '')) ? String(info.athleteId) : '0';
      const to = isoPlus(from, days - 1);
      let r;
      try { r = await call('GET', `/athlete/${aid}/events?oldest=${from}&newest=${to}&category=WORKOUT`, key); } catch { return { error: NETWORK.msg, code: 'network' }; }
      if (!okStatus(r.status)) { const f = failure(r, 'the calendar'); return { error: f.msg, code: f.code }; }
      return { from, to, events: planEvents(r.data, from, to) };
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
      const strength = strengthFor(w);
      if (!strength) return { ok: true, status: 0, msg: 'Nothing to send: no sets were done.' };
      const ext = strength.external_id;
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
        let put;
        try { put = await call('PUT', `/activity/${encodeURIComponent(rec.id)}`, key, body); } catch { return NETWORK; }
        if (!okStatus(put.status)) return failure(put, 'the sets');
        // The recording came after openGym gave up waiting: its own copy goes, so the session is there once.
        if (ours) {
          try { await call('DELETE', `/activity/${encodeURIComponent(ours.id)}`, key); } catch { /* the next edit tries again */ }
        }
        return { ok: true, status: put.status, ms: put.ms };
      }

      if (ours) {
        let put;
        try { put = await call('PUT', `/activity/${encodeURIComponent(ours.id)}`, key, { strength, name }); } catch { return NETWORK; }
        return okStatus(put.status) ? { ok: true, status: put.status, ms: put.ms } : failure(put, 'the sets');
      }

      // No recording yet: look again in a while, without spending a retry.
      const waited = now() - (Number(job.createdAt) || now());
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
        strength,
      };
      let made;
      try { made = await call('POST', `/athlete/${aid}/activities/manual`, key, act); } catch { return NETWORK; }
      return okStatus(made.status) ? { ok: true, status: made.status, ms: made.ms, msg: 'No watch recording turned up, so it is on Intervals.icu as an activity of its own.' } : failure(made, 'the activity');
    },
  };
}
