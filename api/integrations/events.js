/* What happened in a profile, read off two versions of its document: the one on disk before a
 * PUT /api/data and the one it stored. The server has no other moment where it sees a workout
 * finish (the app, the watch, the MCP log_workout tool all end in that PUT), so this is the one
 * place events come from, whichever device logged them.
 *
 *   workout.started   the workout running on the device that pushed (`active`, which is never
 *                     stored), while it is not a logged workout yet: every push during a session
 *                     carries it, and the outbox's key (one per workout id) sends it once
 *   workout.finished  a workout id the old document did not have
 *   workout.pr        the same workout, when it set records (w.prs, the app's own judgement)
 *   weighin.logged    a body-weight entry the old document did not have, or whose weight changed
 *
 * Only what is recent counts (RECENT_MS, by the entry's own time): a backup restored over the
 * profile, a first sync of a phone that trained offline for months, or an import from another
 * app brings in hundreds of "new" workouts that are not news. The hub also skips anything older
 * than the connection itself. Pure, so the tests can feed it documents. */
import crypto from 'node:crypto';
import { libraryName, LIB_BY_ID } from '../coach/core/library.js';

export const EVENTS = ['workout.started', 'workout.finished', 'workout.pr', 'weighin.logged'];
// A logged workout changed after it was finished (a set fixed, an exercise added). Not offered to
// webhooks: only a provider that keeps a copy elsewhere up to date asks for it (Intervals.icu),
// and detectEvents looks for it only when asked (`updates`), so nothing else changes.
export const UPDATE_EVENT = 'workout.updated';
export const RECENT_MS = 7 * 86400_000;
// A start is news for a few hours, not a week: a phone that comes back online with a session it
// started yesterday and never finished is not starting a workout now.
export const STARTED_RECENT_MS = 6 * 3600_000;
export const MAX_PER_WRITE = 10;
// Edits are counted apart: a sync that brings many corrected sessions at once never pushes a new
// workout, a record or a weigh-in out of the MAX_PER_WRITE that every connection hears about.
export const MAX_UPDATES_PER_WRITE = 10;
export const PAYLOAD_VERSION = 1;

const list = v => (Array.isArray(v) ? v.filter(x => x && typeof x === 'object' && !Array.isArray(x)) : []);
const num = v => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const text = (v, max) => (typeof v === 'string' ? v.slice(0, max) : null);
// An IANA zone this runtime knows, or null: it comes from the device and goes into Intl.
export const zoneOf = v => {
  if (typeof v !== 'string' || !v || v.length > 64) return null;
  try { return new Intl.DateTimeFormat('en-US', { timeZone: v }).resolvedOptions().timeZone; } catch { return null; }
};
const dayMs = d => (typeof d === 'string' && /^\d{4}-\d{2}-\d{2}/.test(d) ? Date.parse(d.slice(0, 10) + 'T12:00:00Z') : NaN);

/** When a workout happened, as best the document says: its end, its start, or its day. */
export function workoutTime(w) {
  return num(w.end) || num(w.start) || dayMs(w.d) || 0;
}
const weighinTime = b => num(b.t) || dayMs(b.d) || 0;

/** A short fingerprint of what a receiver of a workout sees, to tell an edit from a re-sync. */
export function workoutVersion(w) {
  if (!w || typeof w !== 'object') return '';
  const what = JSON.stringify([w.name ?? null, w.start ?? null, w.end ?? null, w.d ?? null, w.note ?? null,
    list(w.entries).map(e => [e.id, e.sg ?? null, list(e.sets).filter(done).map(setOut)])]);
  return crypto.createHash('sha256').update(what).digest('base64url').slice(0, 12);
}

/** [{ type, entity, at, data }] for what is new in `next`, newest last, at most MAX_PER_WRITE. */
export function detectEvents(prev, next, { now = Date.now(), active = null, updates = false } = {}) {
  const out = [];
  const before = new Set(list(prev?.workouts).map(w => String(w.id)));
  const prevById = updates ? new Map(list(prev?.workouts).map(w => [String(w.id), w])) : null;
  const a = active && typeof active === 'object' && !Array.isArray(active) ? active : null;
  // Not an old workout opened to edit, nor one typed in after the fact (backfill), nor one that
  // is already in the log (finished on this push, or reopened).
  if (a && a.id != null && !a.editingWorkoutId && !a.backfill
    && !before.has(String(a.id)) && !list(next?.workouts).some(w => String(w.id) === String(a.id))) {
    const at = num(a.start) || 0;
    if (at && now - at <= STARTED_RECENT_MS && at - now <= 86400_000) out.push({ type: 'workout.started', entity: String(a.id).slice(0, 80), at, data: a });
  }
  for (const w of list(next?.workouts)) {
    if (w.id == null) continue;
    if (before.has(String(w.id))) {
      // An edit of a recent workout: one event per version of it (the outbox sends each key once).
      if (!prevById) continue;
      const at = workoutTime(w);
      if (!at || now - at > RECENT_MS || at - now > 86400_000) continue;
      const was = workoutVersion(prevById.get(String(w.id)));
      const is = workoutVersion(w);
      // The edit's stamp (sync-merge stampWorkout) is in the key with the version: a workout put back
      // to how it was before (A, then B, then A again) is a new edit to send, not one already sent.
      const stamp = num(w._ts) != null ? String(Math.round(w._ts)) : '0';
      if (was !== is) out.push({ type: UPDATE_EVENT, entity: String(w.id).slice(0, 80) + ':' + stamp + ':' + is, at, data: w });
      continue;
    }
    const at = workoutTime(w);
    if (!at || now - at > RECENT_MS || at - now > 86400_000) continue;
    out.push({ type: 'workout.finished', entity: String(w.id).slice(0, 80), at, data: w });
    if (Array.isArray(w.prs) && w.prs.length) out.push({ type: 'workout.pr', entity: String(w.id).slice(0, 80), at, data: w });
  }
  const old = new Map(list(prev?.bodyweight).map(b => [String(b.d), num(b.w)]));
  for (const b of list(next?.bodyweight)) {
    const w = num(b.w);
    if (w == null || typeof b.d !== 'string' || old.get(String(b.d)) === w) continue;
    const at = weighinTime(b);
    if (!at || now - at > RECENT_MS || at - now > 86400_000) continue;
    out.push({ type: 'weighin.logged', entity: `${b.d.slice(0, 10)}:${w}`, at, data: b });
  }
  const byTime = (a, b) => a.at - b.at;
  const edits = out.filter(e => e.type === UPDATE_EVENT).sort(byTime).slice(-MAX_UPDATES_PER_WRITE);
  const news = out.filter(e => e.type !== UPDATE_EVENT).sort(byTime).slice(-MAX_PER_WRITE);
  return [...news, ...edits].sort(byTime);
}

/* ---------- payloads (docs/INTEGRATIONS.md is the reference) ---------- */

const MAX_EXERCISES = 60;
const MAX_SETS = 50;
const NAME_MAX = 80;
const NOTE_MAX = 500;

// The person's own exercise with that id. The app names them in `n` (an older one in `name`).
const ownExercise = (id, doc) => list(doc?.customEx).find(c => String(c.id) === String(id)) || null;

function exerciseName(id, doc) {
  const own = ownExercise(id, doc);
  return text(own?.n, NAME_MAX) || text(own?.name, NAME_MAX) || text(libraryName(String(id)), NAME_MAX) || String(id).slice(0, NAME_MAX);
}

// What the exercise works, from the person's own exercise or the catalogue: its body part, its
// target muscle and its equipment, as the catalogue words them ("upper legs", "quads", "barbell").
function exerciseInfo(e, doc) {
  const src = ownExercise(e.id, doc) || LIB_BY_ID.get(String(e.id)) || null;
  const o = {};
  if (text(src?.bp, 40)) o.bodyPart = text(src.bp, 40);
  if (text(src?.tg, 40)) o.target = text(src.tg, 40);
  if (text(src?.eq, 40)) o.equipment = text(src.eq, 40);
  if (e.sg != null && e.sg !== '') o.superset = String(e.sg).slice(0, 40);
  if (e.target && typeof e.target === 'object' && e.target.assisted === true) o.assisted = true;
  return o;
}

const isWarmup = s => (s?.phase != null && s.phase !== '' ? s.phase === 'warmup' : s?.warmup === true);

// A drop set's drops: the weight and reps of each, after the main set's own.
const dropsOut = s => list(s?.drops).map(d => ({ weight: num(d?.w) ?? 0, reps: num(d?.r) ?? 0 })).filter(d => d.reps > 0);

function setOut(s) {
  if (s?.sides && typeof s.sides === 'object' && s.sides.L && s.sides.R) {
    // Warm-up and failure are the row's, not a side's: they go with the pair.
    const o = { sides: { left: setOut(s.sides.L), right: setOut(s.sides.R) } };
    if (isWarmup(s)) o.warmup = true;
    if (s.failure === true) o.failure = true;
    return o;
  }
  const o = {};
  if (num(s.w) != null) o.weight = s.w;
  if (num(s.r) != null) o.reps = s.r;
  if (num(s.sec) != null) o.seconds = s.sec;
  if (num(s.min) != null) o.minutes = s.min;
  if (num(s.speed) != null) o.speedKmh = s.speed;
  // A cardio set logged by distance (#887): that distance, as typed.
  if (num(s.km) != null && s.km > 0) o.distanceKm = s.km;
  if (num(s.incline) != null) o.incline = s.incline;
  if (num(s.rpe) != null) o.rpe = s.rpe;
  if (num(s.rir) != null) o.rir = s.rir;
  if (isWarmup(s)) o.warmup = true;
  if (s.failure === true) o.failure = true;
  if (s.type === 'dropset') {
    o.drop = true;
    const drops = dropsOut(s);
    if (drops.length) o.drops = drops;
  }
  return o;
}
const done = s => (s?.sides ? s.sides.L?.done === true || s.sides.R?.done === true : s?.done === true);

export function workoutPayload(w, doc) {
  const exercises = list(w.entries).slice(0, MAX_EXERCISES).map(e => ({
    id: String(e.id).slice(0, 40),
    name: exerciseName(e.id, doc),
    ...exerciseInfo(e, doc),
    sets: list(e.sets).filter(done).slice(0, MAX_SETS).map(setOut),
  }));
  let sets = 0, reps = 0, volume = 0;
  for (const e of exercises) for (const s of e.sets) {
    if (s.warmup) continue;
    sets += 1;
    const parts = s.sides ? [s.sides.left, s.sides.right] : [s];
    for (const p of parts) {
      reps += p.reps || 0;
      volume += (p.weight || 0) * (p.reps || 0);
      // A drop set's drops are lifted too, as the app counts them (history/volume.ts).
      for (const d of p.drops || []) volume += d.weight * d.reps;
    }
  }
  const start = num(w.start), end = num(w.end);
  return {
    id: String(w.id).slice(0, 80),
    name: text(w.name, NAME_MAX) || null,
    date: typeof w.d === 'string' ? w.d.slice(0, 10) : null,
    startedAt: start ? new Date(start).toISOString() : null,
    endedAt: end ? new Date(end).toISOString() : null,
    durationMin: start && end && end > start ? Math.round((end - start) / 60000) : null,
    ...(zoneOf(w.tz) ? { timeZone: zoneOf(w.tz) } : {}),
    unit: doc?.unit === 'lb' ? 'lb' : 'kg',
    bodyweight: num(w.bw),
    totals: { exercises: exercises.length, sets, reps, volume: Math.round(volume * 10) / 10 },
    exercises,
    records: (Array.isArray(w.prs) ? w.prs : []).slice(0, MAX_EXERCISES).map(id => ({ id: String(id).slice(0, 40), name: exerciseName(id, doc) })),
    ...(text(w.note, NOTE_MAX) ? { note: text(w.note, NOTE_MAX) } : {}),
  };
}

function recordsPayload(w, doc) {
  const full = workoutPayload(w, doc);
  return {
    workout: { id: full.id, name: full.name, date: full.date },
    unit: full.unit,
    records: full.records.map(r => {
      const ex = full.exercises.find(e => e.id === r.id);
      const best = (ex?.sets || []).filter(s => !s.warmup && s.weight != null).sort((a, b) => b.weight - a.weight || (b.reps || 0) - (a.reps || 0))[0];
      return { ...r, ...(best ? { weight: best.weight, reps: best.reps ?? null } : {}) };
    }),
  };
}

const weighinPayload = (b, doc) => ({ date: b.d.slice(0, 10), weight: b.w, unit: doc?.unit === 'lb' ? 'lb' : 'kg' });

// What a receiver hears when a session starts: what it is and what is planned, no sets yet.
function startedPayload(a, doc) {
  const start = num(a.start);
  const rid = (Array.isArray(a.routineIds) ? a.routineIds.find(x => x != null) : null) ?? a.routineId ?? null;
  const routine = rid != null ? list(doc?.routines).find(r => String(r.id) === String(rid)) : null;
  return {
    id: String(a.id).slice(0, 80),
    name: text(a.name, NAME_MAX) || null,
    date: typeof a.d === 'string' && /^\d{4}-\d{2}-\d{2}/.test(a.d) ? a.d.slice(0, 10) : start ? new Date(start).toISOString().slice(0, 10) : null,
    startedAt: start ? new Date(start).toISOString() : null,
    routine: routine ? { id: String(routine.id).slice(0, 80), name: text(routine.name, NAME_MAX) || null } : null,
    unit: doc?.unit === 'lb' ? 'lb' : 'kg',
    exercises: list(a.entries).slice(0, MAX_EXERCISES).map(e => ({ id: String(e.id).slice(0, 40), name: exerciseName(e.id, doc) })),
  };
}

/** The `data` of an event, as a receiver gets it. */
export function eventData(ev, doc) {
  if (ev.type === 'workout.started') return { workout: startedPayload(ev.data, doc) };
  if (ev.type === 'workout.finished' || ev.type === UPDATE_EVENT) return { workout: workoutPayload(ev.data, doc) };
  if (ev.type === 'workout.pr') return recordsPayload(ev.data, doc);
  if (ev.type === 'weighin.logged') return { weighin: weighinPayload(ev.data, doc) };
  return {};
}

/** The envelope every delivery has. `id` is the delivery's own, the same on every retry. */
export function envelope({ id, type, data, at = Date.now(), test = false }) {
  return { version: PAYLOAD_VERSION, id, type, createdAt: new Date(at).toISOString(), ...(test ? { test: true } : {}), data };
}

/** What a "Send test event" delivers: a small made-up workout, marked test: true. */
export function testData(type, now = Date.now()) {
  if (type === 'weighin.logged') return { weighin: { date: new Date(now).toISOString().slice(0, 10), weight: 80, unit: 'kg' } };
  if (type === 'workout.started') {
    return { workout: { id: 'test', name: 'Test workout', date: new Date(now).toISOString().slice(0, 10), startedAt: new Date(now).toISOString(), routine: null, unit: 'kg', exercises: [{ id: '0025', name: 'barbell bench press' }] } };
  }
  const workout = {
    id: 'test', name: 'Test workout', date: new Date(now).toISOString().slice(0, 10),
    startedAt: new Date(now - 45 * 60000).toISOString(), endedAt: new Date(now).toISOString(), durationMin: 45,
    unit: 'kg', bodyweight: null, totals: { exercises: 1, sets: 3, reps: 24, volume: 1440 },
    exercises: [{ id: '0025', name: 'barbell bench press', sets: [{ weight: 60, reps: 8 }, { weight: 60, reps: 8 }, { weight: 60, reps: 8 }] }],
    records: [],
  };
  if (type === 'workout.pr') return { workout: { id: 'test', name: 'Test workout', date: workout.date }, unit: 'kg', records: [{ id: '0025', name: 'barbell bench press', weight: 60, reps: 8 }] };
  return { workout };
}
