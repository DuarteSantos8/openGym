// Pausing a running workout (#976). A phone call, the kids, a machine queue: the workout clock
// stops, and so do the rest, a hold and its count-in (store/useUI.js pauseAuto), with their
// notifications. Resuming carries on from where it stopped.
//
// S.active.pausedAt is when it was paused (ms), so a reload, another device and the watch all see
// it paused. Resuming moves `start` on by the time paused, so everything that reads the workout's
// length from start and end (the header clock, the saved duration, Apple Health, the watch) counts
// time trained, not time on the clock; `pausedMs` adds up the pauses, for the record. Finishing
// while paused ends the workout at the pause. `pauses` keeps each pause's span ({ from, to }) for
// the live session only: the sets keep their real tick times, so the session's end
// (lib/finish-workout.js sessionEnd) must not read a 30-minute pause between two sets as the
// workout being over (#1021).

const num = v => (typeof v === 'number' && Number.isFinite(v) ? v : 0)

/** Whether this workout is paused. Only a live one can be: not a past workout logged or edited. */
export const isPaused = A => !!A && num(A.pausedAt) > 0

/** Whether this workout can be paused at all: running live, with a start. */
export const canPause = A => !!A && !A.backfill && A.editingWorkoutId == null && num(A.start) > 0

/** The workout paused at `now`; unchanged if it cannot be or already is. Mutates and returns `A`. */
export function pauseWorkout(A, now = Date.now()) {
  if (!canPause(A) || isPaused(A)) return A
  A.pausedAt = Math.max(num(A.start), now)
  return A
}

/** The workout running again at `now`, its start moved on by the pause. Mutates and returns `A`. */
export function resumeWorkout(A, now = Date.now()) {
  if (!isPaused(A)) return A
  const held = Math.max(0, now - num(A.pausedAt))
  A.start = num(A.start) + held
  A.pausedMs = num(A.pausedMs) + held
  if (held > 0) A.pauses = [...(Array.isArray(A.pauses) ? A.pauses : []), { from: num(A.pausedAt), to: now }]
  delete A.pausedAt
  return A
}

/** How long the workout has run at `now`, its pauses left out (ms). */
export const elapsedMs = (A, now = Date.now()) =>
  !A || !(num(A.start) > 0) ? 0 : Math.max(0, (isPaused(A) ? num(A.pausedAt) : now) - num(A.start))

/** When a workout finished at `end` stopped: at its pause, if it was paused. */
export const stopAt = (A, end) => (isPaused(A) ? Math.min(end, num(A.pausedAt)) : end)

/** The spans this workout stood paused, up to `now` (a pause still running included). */
export function pauseSpans(A, now = Date.now()) {
  const spans = (Array.isArray(A?.pauses) ? A.pauses : [])
    .filter(p => num(p?.from) > 0 && num(p?.to) > num(p?.from))
    .map(p => ({ from: num(p.from), to: num(p.to) }))
  if (isPaused(A) && now > num(A.pausedAt)) spans.push({ from: num(A.pausedAt), to: now })
  return spans
}

/** How much of the time between `a` and `b` the workout stood paused. */
export function pausedBetween(spans, a, b) {
  let ms = 0
  for (const p of spans || []) ms += Math.max(0, Math.min(b, p.to) - Math.max(a, p.from))
  return ms
}

// Moving the start of a running workout. Start tapped on the way in, then a wait for a machine
// nobody paused for: the clock counts minutes that were not trained, and until now the only fix
// was Change date & time and Change duration once the workout was saved.
//
// `start` is not the wall-clock moment the workout began: each resume moves it on by its pause.
// So the moment it began is `start` less the pauses that ended (`pausedMs`), and moving it to
// `at` drops the pauses before `at` (one that spans it is cut at `at`) and puts the start at `at`
// plus the pauses left. The clock, the saved length and the session end then read as if the
// workout had begun at `at` with those pauses. A pause still running stays as it is.
// The rest timer, a hold and each set's `at` keep their own times: only the workout clock moves.

/** When this running workout really began (ms): its start before the pauses moved it on. */
export const liveStartAt = A => num(A?.start) - num(A?.pausedMs)

// A row counts as ticked when either side of a unilateral set is: `done` on the row only turns
// true with both (lib/workout-model.ts syncSideAggregate).
const ticked = s => !!s && (s.done === true || s.sides?.L?.done === true || s.sides?.R?.done === true)

/** Whether any set of this workout, or either side of one, is ticked right now. */
export const anyTicked = A => (A?.entries || []).some(e => (e?.sets || []).some(ticked))

/**
 * The first time a set of this workout was ticked (ms), or null before any. A row's `at` is moved
 * on by its second side and "Mark all sets done" stamps none, so the workout keeps its own first
 * tick as well (`tickedAt`, views/Workout.jsx) and the earlier of the two counts. A tick taken
 * back leaves `tickedAt` as it was: the work started no later than that.
 */
export function firstTickAt(A) {
  let first = num(A?.tickedAt) > 0 ? num(A.tickedAt) : null
  for (const e of A?.entries || []) for (const s of e?.sets || []) {
    if (ticked(s) && num(s.at) > 0 && (first == null || s.at < first)) first = s.at
  }
  return first
}

/** Notes the first tick of a live workout at `at` (ms), for firstTickAt. Mutates `A`. */
export function noteTick(A, at = Date.now()) {
  if (!canPause(A)) return
  if (!(num(A.tickedAt) > 0) || at < A.tickedAt) A.tickedAt = at
}

/** The latest start this workout can take at `now`: not after now, its pause, or its first set. */
export function latestStart(A, now = Date.now()) {
  let max = now
  if (isPaused(A)) max = Math.min(max, num(A.pausedAt))
  const first = firstTickAt(A)
  if (first != null) max = Math.min(max, first)
  return max
}

/**
 * The running workout begun at `at` instead (ms). Mutates `A` and returns null, or leaves it as it
 * is and returns why not: 'notLive' (a past workout logged or edited), 'future' (after now or the
 * running pause), 'afterSet' (after the first set ticked).
 */
export function setLiveStart(A, at, now = Date.now()) {
  if (!canPause(A)) return 'notLive'
  const when = Math.floor(num(at))
  if (!(when > 0) || when > now || (isPaused(A) && when > num(A.pausedAt))) return 'future'
  const first = firstTickAt(A)
  if (first != null && when > first) return 'afterSet'
  const kept = (Array.isArray(A.pauses) ? A.pauses : [])
    .filter(p => num(p?.to) > when && num(p?.to) > num(p?.from))
    .map(p => ({ from: Math.max(num(p.from), when), to: num(p.to) }))
  const held = kept.reduce((ms, p) => ms + (p.to - p.from), 0)
  A.start = when + held
  // The day goes with the start: begun at 23:50 and started again at 00:10 (Start now), the
  // workout is the new day's, as it would be had Start been tapped then.
  const day = dayOf(when)
  if (typeof A.d === 'string' && A.d !== day) A.d = day
  if (held > 0) A.pausedMs = held
  else delete A.pausedMs
  if (kept.length) A.pauses = kept
  else delete A.pauses
  return null
}

// The start on the wheels (components/DurationWheel.jsx TimeOfDayWheel) is a time of day, seconds
// since midnight on the day the workout began. Where the clocks go back, the hour after the change
// reads the same as the hour before it, so a time of day is two moments: these pick the one the
// workout can take, so the wheels, the read-out and Save agree.

/** Seconds since midnight on the clock at `ms`. */
export const wallSec = ms => { const d = new Date(ms); return d.getHours() * 3600 + d.getMinutes() * 60 + d.getSeconds() }

/** The local day of a moment, as the workout's `d` writes it: YYYY-MM-DD. */
export const dayOf = ms => { const d = new Date(ms); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0') }

const sameDay = (a, b) => {
  const x = new Date(a), y = new Date(b)
  return x.getFullYear() === y.getFullYear() && x.getMonth() === y.getMonth() && x.getDate() === y.getDate()
}

/**
 * The moment (ms) the clock reads `sec` on the day of `dayMs`. In the hour the clocks repeat, the
 * later of the two that is not after `latest`; otherwise the one the clock shows.
 */
export function wallToMs(dayMs, sec, latest = Infinity) {
  const d = new Date(dayMs)
  const v = Math.max(0, Math.min(86399, Math.floor(num(sec))))
  const first = new Date(d.getFullYear(), d.getMonth(), d.getDate(), Math.floor(v / 3600), Math.floor(v / 60) % 60, v % 60).getTime()
  // The repeated hour is an hour in most places and half of one in a few (Lord Howe).
  for (const shift of [3600e3, 1800e3]) {
    const again = first + shift
    if (again <= latest && sameDay(again, dayMs) && wallSec(again) === v) return again
  }
  return first
}

/**
 * Whether the clock never reads `sec` on the day of `dayMs`: the hour skipped where the clocks go
 * forward (02:00 to 02:59 in New York on the second Sunday of March). The wheels grey it out, since
 * a time picked there would be saved an hour later.
 */
export const wallMissing = (dayMs, sec) => {
  const at = wallToMs(dayMs, sec)
  return !sameDay(at, dayMs) || wallSec(at) !== Math.max(0, Math.min(86399, Math.floor(num(sec))))
}

/**
 * The latest time of day (seconds) on the day of `dayMs` that is a moment not after `latest`:
 * every second of the day once `latest` is a later day. Past a change that puts the clocks back,
 * the hour before it still counts, though the clock now reads less.
 */
export function wallMax(dayMs, latest) {
  if (!sameDay(dayMs, latest)) return latest > dayMs ? 86399 : 0
  let top = wallSec(latest)
  const d = new Date(dayMs)
  const midnight = new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime()
  // The clocks went back between midnight and `latest` when the offset grew: find the change.
  if (new Date(latest).getTimezoneOffset() > new Date(midnight).getTimezoneOffset()) {
    let lo = midnight, hi = latest
    while (hi - lo > 1000) {
      const mid = Math.floor((lo + hi) / 2)
      if (new Date(mid).getTimezoneOffset() > new Date(midnight).getTimezoneOffset()) hi = mid
      else lo = mid
    }
    top = Math.max(top, wallSec(lo))
  }
  return top
}
