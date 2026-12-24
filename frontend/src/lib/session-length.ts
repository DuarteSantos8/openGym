// How long a workout usually takes you (1.4.9): "Usually 52 min" in the start preview, and the
// time and length "Log a past workout" opens on. Read from the log, nothing is stored.
//
// Only a length somebody measured counts (clockedMinutes). The saved start and end already leave
// pauses out (lib/workout-pause.js moves the start on). Left out are:
//   - a workout that ended by itself, or runs past LONGEST_MIN: forgotten, not trained;
//   - one without a length: an import from an app that keeps no clock;
//   - one written down afterwards: its length is a guess (it was the preset hour more often than
//     not). Its sets were ticked after it was over, or carry no time at all ("Mark all sets done",
//     typed as text, logged by an assistant), which a workout trained in the app always has.
import { workoutAt } from './history.ts'
import { ownExerciseRest } from './supersetFlow.js'
import { isSideSet, isWarmupRow, modeForEntry } from './workout-model.ts'
import { estimateMinutes } from './session-builder.js'
import type { Entry, SetRow, State, Workout } from '../types/model.ts'

/** Longer than this is a clock left running. */
export const LONGEST_MIN = 4 * 60
/** How many of the last sessions are read. */
export const LAST_SESSIONS = 5
const MIN = 60000

type Log = Pick<State, 'workouts'> | null | undefined
type Ticked = SetRow & { at?: number }

// Without a tick time: an import has its own length ('iw', lib/import-csv.js); a typed or assistant
// one has the id of lib/log-workout.ts, and one logged in the app the stamp of when it was filed
// (`_ts`). A workout of an old build, which stamped neither, was trained live and counts.
function writtenDown(w: Workout & { _ts?: number }): boolean {
  const id = String(w.id ?? '')
  return id.startsWith('mw') || (!id.startsWith('iw') && Number(w._ts) > 0)
}

/** The minutes a finished workout was timed at, or null when its length says nothing. */
export function clockedMinutes(w: Workout | null | undefined): number | null {
  const start = Number(w?.start), end = Number(w?.end)
  if (!w || !(start > 0) || !(end - start >= MIN) || end - start > LONGEST_MIN * MIN || w.autoEnded) return null
  const ticks = (w.entries || []).flatMap(e => (e?.sets || []) as Ticked[]).filter(s => s?.done && Number(s.at) > 0).map(s => Number(s.at))
  // A pause moves the start past the sets before it, so only a tick after the end tells.
  if (ticks.length ? ticks.every(at => at > end) : writtenDown(w)) return null
  return (end - start) / MIN
}

/** The workouts done from exactly these routines, whatever the order; every workout without any. */
function doneFrom(w: Workout, ids: string[]): boolean {
  if (!ids.length) return true
  const own = new Set(Array.isArray(w.routineIds) ? w.routineIds : w.routineId ? [w.routineId] : [])
  return own.size === new Set(ids).size && ids.every(id => own.has(id))
}

/** The last timed workouts of `ids` (a routine, or the routines of a combined session), newest first. */
export function lastClocked(S: Log, ids: string[] = [], n: number = LAST_SESSIONS): Workout[] {
  return (S?.workouts || []).filter(w => w && doneFrom(w, ids) && clockedMinutes(w) != null)
    .sort((a, b) => workoutAt(b) - workoutAt(a)).slice(0, n)
}

function median(values: number[]): number {
  const v = [...values].sort((a, b) => a - b), mid = v.length >> 1
  return v.length % 2 ? v[mid]! : (v[mid - 1]! + v[mid]!) / 2
}

/** The minutes these routines usually take: the median of the last five, null with fewer than two. */
export function usualMinutes(S: Log, ids: string[]): number | null {
  if (!ids.length) return null
  const last = lastClocked(S, ids)
  return last.length < 2 ? null : Math.round(median(last.map(w => clockedMinutes(w)!)))
}

/**
 * About how long planned entries take (lib/session-builder.js estimateMinutes), to five minutes;
 * null for none. A superset rests once a round, and a warm-up set takes about a minute.
 */
export function plannedMinutes(entries: Entry[] | null | undefined, restSec?: unknown): number | null {
  const list = (entries || []).filter(e => e?.sets?.length)
  if (!list.length) return null
  const rest = Number(restSec) > 0 ? Number(restSec) : 90
  let warm = 0
  const cfgs = list.map((e, i) => {
    const work = e.sets!.filter(s => !isWarmupRow(s))
    warm += e.sets!.length - work.length
    const mode = modeForEntry(e, 'reps')
    const row = (work[0] || {}) as SetRow
    const joined = e.sg != null && e.sg !== '' && list[i - 1]?.sg === e.sg
    // A hold per side is a left and a right row: one set of twice the time.
    const halves = work.filter(s => s.side === 'L' || s.side === 'R').length
    return {
      mode, sets: work.length - Math.floor(halves / 2),
      reps: isSideSet(row) ? (Number(row.sides.L?.r) || 0) + (Number(row.sides.R?.r) || 0) : Number(row.r) || 0,
      sec: (Number(row.sec) || 30) * (halves ? 2 : 1), min: Number(row.min) || 0,
      restSec: joined ? 0 : ownExerciseRest(e.target) ?? rest,
    }
  })
  return Math.max(5, Math.round((estimateMinutes(cfgs) + warm) / 5) * 5)
}

/**
 * The start time and length "Log a past workout" opens on: yours, from the last timed workouts of
 * the routine, else of any. `null` without one, and the sheet keeps its 18:00 and an hour.
 */
export function usualSlot(S: Log, ids: string[] = []): { time: string; min: number } | null {
  let last = lastClocked(S, ids)
  if (!last.length && ids.length) last = lastClocked(S)
  if (!last.length) return null
  // The middle one, never a mean: half mornings and half evenings do not make a noon.
  const at = last.map(w => { const d = new Date(w.start!); return d.getHours() * 60 + d.getMinutes() }).sort((a, b) => a - b)[last.length >> 1]!
  const slot = Math.min(1435, Math.round(at / 5) * 5)
  const two = (n: number) => String(n).padStart(2, '0')
  return { time: two(Math.floor(slot / 60)) + ':' + two(slot % 60), min: Math.max(5, Math.round(median(last.map(w => clockedMinutes(w)!)) / 5) * 5) }
}
