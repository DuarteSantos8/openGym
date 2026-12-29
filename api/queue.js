// Floating coach week — the "what's next" rule for web-push reminders. Hand-copied (not
// imported) from frontend/src/lib/queue.js / lib/history.js: the same rules on both sides, kept
// as a tiny standalone module here (rather than inline in server.js) so it can be unit-tested
// without booting the whole server. `S.queue` is written by a planner — any API client that PUTs
// state with a queue (a coaching agent, a script) — or by the frontend's own rotation feature
// (marked by `rotationId`; see frontend/src/lib/rotation.js). Three rules live here:
//
// DONE RULE (shared with the frontend, and the rule a planner has to mirror): a queue session
// counts as done once a finished workout on its routine exists, started at/after the queue was
// applied (`S.queue.since`) — or a "past workout" logged with an early clock but DATED inside the
// week (on or after `startsOn`) whose merged name (`'A + B'`) names the routine under its current
// title. The date bound keeps a past week's workout, which a planner's reused ids and names can
// make look identical, from counting. Only finished workouts (`S.workouts`) count; an in-progress
// session never does. Missed sets are the planner's business, not the queue's. A queue with
// `strict: true` (the app's "Start new pass") drops the dated name clause: only a workout started
// at/after `since` counts, so a session logged earlier that day stays the old pass's. `since` is
// a clock only while it is positive: 0 is no apply time at all, and every workout ever logged
// would start after it. The name clause stops at today: a workout dated later has not happened
// yet (one an API client wrote, or the one that closed the previous rotation pass on a device
// whose calendar runs ahead). Here today is the date the reminder asks about (`iso`).
//
// NEXT RULE (shared with the frontend): once `startsOn` is reached, the day's session is the
// first not-done one in slot order — unless pins say otherwise.
//
// PINS (shared with the frontend; a planner need not read them — `dayPlan` is the athlete's): the
// day sheet can give a session a day by writing the per-date override that already exists,
// `S.dayPlan[iso] = <queue routine id>`; nothing new is stored. An active pin is a dayPlan entry
// dated today or later that names a session still to do. On its day the pinned session is the
// day's session, ahead of the floating order; on every other day from today on the floating rule
// skips it. A pin on a past day is stale (the session floats again), and a pin on a done session
// is fulfilled (`pinState === 'done'`) and reads as no override at all. A pin dated today or
// later on a session already done is fulfilled only when that routine was trained in the pin's
// own calendar week (Monday, or Sunday or Saturday by `S.weekStart`), on or before its day; otherwise the day
// still trains it. Pins change which session is NEXT, never what counts as DONE, so the tally a
// planner reads is untouched.
//
// The `?.` on each workout is this copy's own, like the one on each routine below: a state file
// written before PUT /api/data dropped null entries can still hold one, and a throw here is
// caught by the tick and logged, so that profile's day reminders stop with nothing to say why.
function routineIdsOf(w) {
  return Array.isArray(w?.routineIds) ? w.routineIds : (w?.routineId ? [w.routineId] : []);
}
// Does this workout's name name this routine? The frontend's namesRoutine: a routine can itself
// be named 'Push + Pull', so the name is looked for at a ' + ' boundary, never split out.
function namesRoutine(w, name) {
  if (!name) return false;
  const n = String(w.name || '');
  return n === name || n.startsWith(name + ' + ') || n.endsWith(' + ' + name) || n.includes(' + ' + name + ' + ');
}
// The reminder tick runs everything below every ten seconds for each profile with a reminder on,
// over whatever its state file holds: a queue, routines and workouts of any length a 5 MB PUT
// allows. So each function reads each list once and looks things up in Sets, never walking one
// list inside a walk of another. The nested walks (indexOf inside filter, the workouts once per
// session, the routines once per weekday entry) held the event loop for minutes on a crafted
// file, and every other user's requests and reminders waited behind it.
//
// The nudge (nudge.js) then asks these functions about up to fifteen days of one state, and each
// answer worked the queue out again: a dedupe over every id in `S.queue.ids`, a Set of every
// routine id, and doneIds' Sets of the same. Near the 5 MB limit that was seconds per nudge, and
// GET /api/nudge-check runs one whenever a signed-in client asks. What they work out depends only
// on the queue, the routines and the zone, so stateQueue does it once per state and keeps it while
// those are the same objects. A state read from disk is never edited in place; the list lengths,
// the week's dates and the zone are compared too, so a caller that adds to a list or moves the
// week between questions gets fresh answers.
const derived = new WeakMap();
function stateQueue(S) {
  const q = S.queue;
  if (!q || typeof q !== 'object' || !Array.isArray(q.ids)) return null;
  if (q.strict === true && !(q.since > 0)) return null; // a strict pass with no clock, as in the frontend
  const routines = S.routines, tz = S.reminder?.tz;
  const hit = derived.get(q);
  if (hit && hit.routines === routines && hit.routineCount === (routines?.length ?? 0) && hit.ids === q.ids
    && hit.idCount === q.ids.length && hit.rawStartsOn === q.startsOn && hit.since === q.since && hit.tz === tz) return hit;
  const known = new Set((routines || []).map(r => r?.id));
  const startsOn = typeof q.startsOn === 'string' ? q.startsOn : (q.since > 0 ? dayIn(q.since, tz) : null);
  // First valid occurrence of each id — the same normalization as the frontend's queueOf.
  const ids = [...new Set(q.ids)].filter(id => known.has(id));
  const want = new Set(ids), names = new Map();
  for (const r of routines || []) if (want.has(r?.id) && !names.has(r.id)) names.set(r.id, r.name);
  const entry = {
    routines, routineCount: routines?.length ?? 0, ids: q.ids, idCount: q.ids.length,
    rawStartsOn: q.startsOn, since: q.since, tz, known,
    queue: ids.length && startsOn ? { ids, startsOn, want, names } : null,
  };
  derived.set(q, entry);
  return entry;
}
// The sessions of `q` that count as done under the DONE RULE as of `today`, in one pass over the
// workouts. A session's name is that of the first routine with its id, as the rule reads it. The
// pass stops once every session is done.
function doneIds(S, q, today) {
  const { want, names } = q, done = new Set();
  for (const w of S.workouts || []) {
    if (done.size === want.size) break;
    const ids = routineIdsOf(w);
    const byClock = S.queue.since > 0 && (w?.start ?? 0) >= S.queue.since;
    const byName = S.queue.strict !== true && String(w?.d || '') >= q.startsOn && String(w?.d || '') <= today;
    if (!byClock && !byName) continue;
    for (const id of ids) {
      if (!want.has(id) || done.has(id)) continue;
      if (byClock || namesRoutine(w, names.get(id))) done.add(id);
    }
  }
  return done;
}
// The calendar date of an instant where the USER is. The frontend's fallback for a missing
// startsOn is the device's local date of the apply; the closest thing here is the zone the
// reminder already fires by (S.reminder.tz), so the two copies name the same day. UTC when the
// zone is unset or invalid (Intl throws on an unknown zone).
function dayIn(ms, tz) {
  try {
    const parts = new Intl.DateTimeFormat('en-CA', { timeZone: tz || 'UTC', year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(new Date(ms));
    const g = t => parts.find(x => x.type === t)?.value;
    return `${g('year')}-${g('month')}-${g('day')}`;
  } catch { return new Date(ms).toISOString().slice(0, 10); }
}
// Tolerant reader, as in the frontend: a missing or malformed queue reads as none. A missing
// startsOn means active since the day of the apply (dayIn above), and one with no apply time
// either is none, as in the frontend: dated from 0 the week began in 1970 and read as finished.
// A session whose routine was deleted is dropped from the week (the frontend's queue.js does the
// same — it could never be started or logged).
// A date's pick by hand (the frontend's lib/day-pick.ts): `S.dayPlan[iso]` holds one routine id
// (or 'rest'), the one every app version reads; a date given several (app 1.4.7) also keeps the
// whole list in `S.dayPlanIds[iso]`, which counts only while its first id is still dayPlan's (an
// older app that changed the day rewrote dayPlan alone, so a mismatch means a stale list).
// The ids in pick order; [] for no pick and for 'rest'.
export function dayPick(S, iso) {
  const ov = S?.dayPlan && typeof S.dayPlan === 'object' ? S.dayPlan[iso] : undefined;
  if (typeof ov !== 'string' || !ov || ov === 'rest') return [];
  const raw = S.dayPlanIds && typeof S.dayPlanIds === 'object' ? S.dayPlanIds[iso] : undefined;
  if (Array.isArray(raw) && raw[0] === ov) {
    const ids = [...new Set(raw.filter(x => typeof x === 'string' && x && x !== 'rest'))];
    if (ids.length > 1) return ids;
  }
  return [ov];
}

function queueOf(S) {
  return stateQueue(S)?.queue ?? null;
}
// The date the queue becomes active, worked out from `since` when it carries none; null without a queue.
export const queueStartsOn = S => queueOf(S)?.startsOn ?? null;
// The reminder tick only ever asks "what's next right now" — there is no separate "today" to
// preview a different date against, so `today` in the spec's `next(iso, today)` is just `iso`.
// That collapses `iso === max(today, startsOn)` to the equivalent, simpler `iso >= startsOn`, and
// "pins dated today or later" to "pins dated `iso` or later", and the DONE RULE's "up to today"
// to "up to `iso`".
function queueNext(S, iso) {
  const q = queueOf(S);
  if (!q || iso < q.startsOn) return null;
  const done = doneIds(S, q, iso);
  const remaining = q.ids.filter(id => !done.has(id));
  const open = new Set(remaining);
  // Every queue session of a date's pick is pinned there, a combined pick's too (dayPick).
  const pins = Object.keys(S.dayPlan && typeof S.dayPlan === 'object' ? S.dayPlan : {})
    .filter(d => d >= iso).flatMap(d => dayPick(S, d).filter(id => open.has(id)).map(id => [d, id]));
  const here = pins.find(([d]) => d === iso);
  if (here) return here[1];
  const pinned = new Set(pins.map(([, id]) => id));
  return remaining.find(id => !pinned.has(id)) ?? null;
}

// What a per-date override pointing at `id` on the date `iso` means for the queue: 'open' — the
// day trains the session (one still to do, skipped elsewhere; or one already done, picked again
// for a day from today on); 'done' — a fulfilled pin, to be read as no override; null — not a
// queue session (no queue, a malformed one, a routine override, 'rest', a deleted routine), so
// the plain override rules apply. As of `today`: by default the user's date in the zone the
// reminder fires by, as the frontend's copy defaults to the device's. Without `iso` a done
// session's pin is fulfilled, the rule for a pin before today.
export function pinState(S, id, today = dayIn(Date.now(), S.reminder?.tz), iso) {
  const q = queueOf(S);
  if (!q || !id || !q.ids.includes(id)) return null;
  if (!doneIds(S, q, today).has(id)) return 'open';
  if (!iso || iso < today) return 'done';
  const from = weekStartOn(iso, S.weekStart === 0 || S.weekStart === 6 ? S.weekStart : 1);
  for (const w of S.workouts || []) {
    const d = String(w?.d || '');
    if (d >= from && d <= iso && routineIdsOf(w).includes(id)) return 'done';
  }
  return 'open';
}

// The first day of the calendar week `iso` is in, for a week starting on weekday `ws` (0 Sunday,
// 1 Monday): the frontend's weekKey (lib/format.js). Noon, so a DST change cannot move the day.
function weekStartOn(iso, ws) {
  const d = new Date(iso + 'T12:00:00');
  d.setDate(d.getDate() - (d.getDay() - ws + 7) % 7);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

// A weekday can hold a routine-id list (combine routines); the reminder only needs the first.
// The `?.` on each routine entry is this copy's own: it reads whatever is on disk, including a
// file written before PUT /api/data dropped null entries.
// Per-date overrides: 'rest' -> null; a pin on an open queue session -> that session; a pin on a
// done one is fulfilled and ignored once trained in its own week; an explicit routine id -> that id.
// The pin is judged as of `today` (the user's date by default), as the phone judges it, so a past
// pin on a done session is fulfilled even when `iso` is asked about as if it were today. Otherwise a live queue's
// next session wins over the plain weekday assignment, falling back to the weekday only once the
// queue is finished, not yet started, or absent.
// The routines of the loop the app runs (the frontend's loopIds in lib/queue.ts), as a Set; empty
// for a fixed week and for a planner's queue. The loop says when they are trained, so a weekday
// they were planned on before is no day of theirs (#1913, idea and first version by @skrillmurray
// in #1956). The whole sequence, not `S.queue.ids`: a loop with rest days runs one segment at a
// time. Routines outside the loop keep their weekdays beside it.
export function loopIds(S) {
  const r = S?.rotation;
  if (!r || typeof r !== 'object' || !r.id || !Array.isArray(r.sequence)) return new Set();
  const inCharge = queueOf(S) ? S.queue.rotationId === r.id : S.scheduleMode === 'rotation';
  return new Set(inCharge ? r.sequence.filter(id => typeof id === 'string' && id !== 'rest') : []);
}

// The routine ids the weekly plan has for `iso`. Before the date a weekday's plan was made it has
// none (`weekFrom`, frontend lib/week-from.ts): the days before a starter plan are no missed ones.
export function weekIdsOn(S, iso) {
  const wd = new Date(iso + 'T12:00:00').getDay();
  const from = S?.weekFrom?.[wd];
  if (typeof from === 'string' && iso < from) return [];
  return [].concat(S?.week?.[wd] || []);
}

export function effectiveRoutineId(S, iso, today = dayIn(Date.now(), S.reminder?.tz)) {
  const ov = S.dayPlan?.[iso];
  if (ov === 'rest') return null;
  // A combined pick: its first routine still there and not a fulfilled pin.
  const pick = dayPick(S, iso);
  if (pick.length > 1) {
    const first = pick.find(id => S.routines?.some(r => r?.id === id) && pinState(S, id, today, iso) !== 'done');
    if (first) return first;
  }
  const pin = pinState(S, ov, today, iso);
  if (pin === 'open') return ov;
  if (!pin && ov && S.routines?.some(r => r?.id === ov)) return ov;
  const q = queueNext(S, iso);
  if (q) return q;
  // The planner's weekday pointers stay hidden on a live queue day even when it has no session for
  // it (every remaining one pinned to another day): those sessions have their days.
  const live = queueLiveOn(S, iso);
  const list = weekIdsOn(S, iso);
  if (!list.length) return null;
  const sq = stateQueue(S);
  const known = sq ? sq.known : new Set((S.routines || []).map(r => r?.id));
  // A live queue has its known ids in `want`, and only known ids are looked up in it.
  const queued = live ? sq.queue.want : null;
  const loop = loopIds(S);
  return list.find(id => known.has(id) && !loop.has(id) && !(live && queued.has(id))) || null;
}

// Is `iso` a day the queue speaks for, with sessions still to do? (`today === iso` here, so
// "the queue's day" is any day from startsOn on.)
export function queueLiveOn(S, iso) {
  const q = queueOf(S);
  if (!q || iso < q.startsOn) return false;
  const done = doneIds(S, q, iso);
  return q.ids.some(id => !done.has(id));
}
