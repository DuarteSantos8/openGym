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
 *   workout.updated   a workout both documents have whose payload (what a receiver gets) differs:
 *                     its sets edited, its note corrected, an exercise in it renamed. Bookkeeping
 *                     alone (`_ts`, `_f`) or a set that is not done changes nothing a receiver
 *                     sees, so it is no update. A workout that was deleted and is back (Undo, the
 *                     sync putting it back, a backup restored after "Reset everything", or a
 *                     reopened workout finished again) is one too: its workout.finished went out
 *                     before
 *   workout.deleted   a workout the old document had, gone from the new one with a deletion this
 *                     write recorded (a `deleted.workouts` stamp that is positive and new or
 *                     changed), or taken by a newer "Reset everything" (`resetAt` moved; it
 *                     records what it wiped in `resetIds`, not `deleted`). Merely missing, from a
 *                     partial document, is not. Nor is a stamp left from an earlier deletion it
 *                     was brought back from (deletion records never shrink, sync-stamps.js), nor
 *                     Reopen: it takes the workout out of the log with a deletion stamp like any
 *                     removal, but the device's running workout (`active`) is that same workout
 *
 * A workout whose new time is outside the window but whose old one was inside (its date moved
 * back) still gets its update: the receiver has it on the old date otherwise.
 *
 * Updates and deletions are per revision: their entity carries the write's `revision`, which the
 * hub takes from the server clock and never lets go back, so each version goes out once and a
 * return to an earlier version is a new one. Not the document's `_rev`: a backup restored over
 * the data directory brings back a lower one, and a receiver would then drop every later edit.
 * The payload carries it as `revision`, for the receiver to drop a version older than the one it
 * has (the outbox does not promise order: a retry waits).
 *
 * MAX_PER_WRITE caps the other kinds only (capEvents). Updates and deletions are bounded by
 * RECENT_MS already, and one dropped would never be sent; the outbox's own bounds (queue size,
 * payload size) still hold.
 *
 * Only what is recent counts (RECENT_MS, by the entry's own time): a backup restored over the
 * profile, a first sync of a phone that trained offline for months, or an import from another
 * app brings in hundreds of "new" workouts that are not news. The hub also skips anything older
 * than the connection itself. Pure, so the tests can feed it documents. */
import { libraryName } from '../coach/core/library.js';

export const EVENTS = ['workout.started', 'workout.finished', 'workout.pr', 'weighin.logged', 'workout.updated', 'workout.deleted'];
// Of these, the ones where a newer version makes a waiting older one of the same workout moot.
export const VERSIONED = ['workout.updated', 'workout.deleted'];
export const RECENT_MS = 7 * 86400_000;
// A start is news for a few hours, not a week: a phone that comes back online with a session it
// started yesterday and never finished is not starting a workout now.
export const STARTED_RECENT_MS = 6 * 3600_000;
export const MAX_PER_WRITE = 10;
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

const recent = (at, now) => !!at && now - at <= RECENT_MS && at - now <= 86400_000;
const isMap = v => !!v && typeof v === 'object' && !Array.isArray(v);
const deletedWorkouts = doc => (isMap(doc?.deleted) && isMap(doc.deleted.workouts) ? doc.deleted.workouts : {});
const has = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
// A deletion this write recorded: a positive stamp (an add-back is negative) that the old document
// did not have. A stamp left over from an earlier deletion, which never goes away, is not one.
const newlyDeleted = (prevDel, nextDel, id) => {
  const at = Number(nextDel[id]) || 0;
  return at > 0 && at !== (Number(prevDel[id]) || 0);
};

const byTime = (x, y) => x.at - y.at;

/** Oldest first; at most MAX_PER_WRITE of the kinds other than updates and deletions (the newest
 * of them), every update and deletion. The hub applies it per connection, after picking the
 * types that connection asked for, so events it never wanted cannot push out one it did. */
export function capEvents(evs) {
  const capped = evs.filter(e => !VERSIONED.includes(e.type)).sort(byTime).slice(-MAX_PER_WRITE);
  return [...capped, ...evs.filter(e => VERSIONED.includes(e.type))].sort(byTime);
}

/** [{ type, entity, at, data, createdAt?, revision? }] for what is new in `next`, oldest first,
 * capped by capEvents unless `cap: false`. `at` is when the thing happened (the workout's time),
 * `createdAt` when an update or deletion reached the server, `revision` the write's (see above;
 * the hub passes it, the server clock otherwise). */
export function detectEvents(prev, next, { now = Date.now(), active = null, revision = now, cap = true } = {}) {
  const out = [];
  const prevById = new Map(list(prev?.workouts).filter(w => w.id != null).map(w => [String(w.id), w]));
  const before = new Set(prevById.keys());
  const rev = revision;
  const wasDeleted = deletedWorkouts(prev);
  // What an earlier "Reset everything" wiped: such a workout coming back (a backup restored over
  // the profile) was sent, and deleted, before.
  const wasReset = new Set(isMap(prev?.resetIds) && Array.isArray(prev.resetIds.workouts) ? prev.resetIds.workouts.map(String) : []);
  const a = active && typeof active === 'object' && !Array.isArray(active) ? active : null;
  // Reopen: the device's running workout is a saved one it took out of the log to carry on.
  const reopened = a && a.id != null && !a.editingWorkoutId ? String(a.id) : null;
  // Not an old workout opened to edit, nor one typed in after the fact (backfill), nor one that
  // is already in the log (finished on this push, or reopened).
  if (a && a.id != null && !a.editingWorkoutId && !a.backfill
    && !before.has(String(a.id)) && !list(next?.workouts).some(w => String(w.id) === String(a.id))) {
    const at = num(a.start) || 0;
    if (at && now - at <= STARTED_RECENT_MS && at - now <= 86400_000) out.push({ type: 'workout.started', entity: String(a.id).slice(0, 80), at, data: a });
  }
  const nextIds = new Set();
  for (const w of list(next?.workouts)) {
    if (w.id == null) continue;
    const id = String(w.id);
    nextIds.add(id);
    const at = workoutTime(w);
    const old = prevById.get(id);
    // A known workout counts while either its old or its new time is recent: one moved back out
    // of the window is corrected once, not left on its old date.
    if (!recent(at, now) && !(old && recent(workoutTime(old), now))) continue;
    const entity = id.slice(0, 80);
    if (old) {
      // Each side's names from its own document: a renamed custom exercise is a change.
      if (JSON.stringify(workoutPayload(old, prev)) !== JSON.stringify(workoutPayload(w, next))) {
        out.push({ type: 'workout.updated', entity: `${entity}:r${rev}`, at, createdAt: now, revision: rev, data: w });
      }
      continue;
    }
    if (has(wasDeleted, id) || wasReset.has(id)) {
      out.push({ type: 'workout.updated', entity: `${entity}:r${rev}`, at, createdAt: now, revision: rev, data: w });
      continue;
    }
    out.push({ type: 'workout.finished', entity, at, revision: rev, data: w });
    if (Array.isArray(w.prs) && w.prs.length) out.push({ type: 'workout.pr', entity, at, data: w });
  }
  const nowDeleted = deletedWorkouts(next);
  const reset = (num(next?.resetAt) || 0) > (num(prev?.resetAt) || 0);
  for (const [id, w] of prevById) {
    if (nextIds.has(id) || id === reopened || !(reset || newlyDeleted(wasDeleted, nowDeleted, id))) continue;
    const at = workoutTime(w);
    if (!recent(at, now)) continue;
    out.push({ type: 'workout.deleted', entity: `${id.slice(0, 80)}:r${rev}`, at, createdAt: now, revision: rev, data: w });
  }
  const old = new Map(list(prev?.bodyweight).map(b => [String(b.d), num(b.w)]));
  for (const b of list(next?.bodyweight)) {
    const w = num(b.w);
    if (w == null || typeof b.d !== 'string' || old.get(String(b.d)) === w) continue;
    const at = weighinTime(b);
    if (!at || now - at > RECENT_MS || at - now > 86400_000) continue;
    out.push({ type: 'weighin.logged', entity: `${b.d.slice(0, 10)}:${w}`, at, data: b });
  }
  return cap ? capEvents(out) : out.sort(byTime);
}

/* ---------- payloads (docs/INTEGRATIONS.md is the reference) ---------- */

const MAX_EXERCISES = 60;
const MAX_SETS = 50;
const NAME_MAX = 80;
const NOTE_MAX = 500;

function exerciseName(id, doc) {
  const own = list(doc?.customEx).find(c => String(c.id) === String(id));
  // The app keeps a custom exercise's name in `n` (sheets.jsx); `name` is read as calendar.js does.
  return text(own?.n, NAME_MAX) || text(own?.name, NAME_MAX) || text(libraryName(String(id)), NAME_MAX) || String(id).slice(0, NAME_MAX);
}

const isWarmup = s => (s?.phase != null && s.phase !== '' ? s.phase === 'warmup' : s?.warmup === true);

function setOut(s) {
  if (s?.sides && typeof s.sides === 'object' && s.sides.L && s.sides.R) {
    return { sides: { left: setOut(s.sides.L), right: setOut(s.sides.R) } };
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
  return o;
}
const done = s => (s?.sides ? s.sides.L?.done === true || s.sides.R?.done === true : s?.done === true);

export function workoutPayload(w, doc) {
  const exercises = list(w.entries).slice(0, MAX_EXERCISES).map(e => ({
    id: String(e.id).slice(0, 40),
    name: exerciseName(e.id, doc),
    sets: list(e.sets).filter(done).slice(0, MAX_SETS).map(setOut),
  }));
  let sets = 0, reps = 0, volume = 0;
  for (const e of exercises) for (const s of e.sets) {
    if (s.warmup) continue;
    sets += 1;
    const parts = s.sides ? [s.sides.left, s.sides.right] : [s];
    for (const p of parts) { reps += p.reps || 0; volume += (p.weight || 0) * (p.reps || 0); }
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

/** The `data` of an event, as a receiver gets it. `revision` is the write's (detectEvents), added
 * here and not in workoutPayload: detectEvents compares payloads, and the revision moves on
 * every write. */
export function eventData(ev, doc) {
  const revision = num(ev.revision) ?? 0;
  if (ev.type === 'workout.started') return { workout: startedPayload(ev.data, doc) };
  if (ev.type === 'workout.finished' || ev.type === 'workout.updated') return { workout: { ...workoutPayload(ev.data, doc), revision } };
  if (ev.type === 'workout.deleted') {
    const w = ev.data;
    return { workout: { id: String(w.id).slice(0, 80), date: typeof w.d === 'string' ? w.d.slice(0, 10) : null, revision } };
  }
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
    records: [], revision: 1,
  };
  if (type === 'workout.pr') return { workout: { id: 'test', name: 'Test workout', date: workout.date }, unit: 'kg', records: [{ id: '0025', name: 'barbell bench press', weight: 60, reps: 8 }] };
  if (type === 'workout.deleted') return { workout: { id: 'test', date: workout.date, revision: 1 } };
  return { workout };
}
