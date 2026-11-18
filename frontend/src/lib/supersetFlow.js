import { supersetMeta } from './superset-meta.js'
// Pure decisions for the active-workout superset flow. Keeping these independent of React and
// the stores makes the uneven-round and re-check rules explicit and directly testable.
import { isWarmupRow } from './workout-model.ts'

const hasWork = (entries, idx) => !!entries[idx]?.sets?.some(set => !set.done)

/**
 * The unit Prev (`dir` -1) or Next (+1) lands on from unit `from` in Cards and Focus, or -1 at
 * either end. With "Skip completed exercises" (#523, `skipDone`) it jumps over units whose every
 * set is done; when everything that way is done it takes the next one after all, so the buttons
 * and the swipe still step through a finished session.
 */
export function stepUnitIndex(entries, units, from, dir, skipDone = false) {
  const n = from + dir
  if (!Array.isArray(units) || n < 0 || n >= units.length) return -1
  if (!skipDone) return n
  for (let i = n; i >= 0 && i < units.length; i += dir) if ((units[i] || []).some(idx => hasWork(entries, idx))) return i
  return n
}

// Return the first unfinished navigation unit after the current one, wrapping once so a user
// who completed units out of order is never offered workout completion while earlier work remains.
export function nextUnfinishedUnit(entries, units, fromIdx) {
  if (!Array.isArray(entries) || !Array.isArray(units) || units.length === 0) return null
  const current = units.findIndex(unit => unit.includes(fromIdx))
  const ordered = current < 0
    ? units
    : [...units.slice(current + 1), ...units.slice(0, current)]
  return ordered.find(unit => unit.some(idx => hasWork(entries, idx))) || null
}

// The current exercise may be one member of a contiguous superset. Insert after that complete
// navigation unit; invalid/empty state safely falls back to the end of the entry list.
export function insertionIndexAfterCurrentUnit(units, currentIndex, entryCount) {
  const length = Math.max(0, Number(entryCount) || 0)
  if (!Array.isArray(units) || units.length === 0) return length
  const unit = units.find(candidate => candidate.includes(currentIndex))
  if (!unit?.length) return length
  return Math.min(length, Math.max(...unit) + 1)
}

// A completion is new progress only when it takes this exercise beyond the largest number of
// simultaneously completed sets seen in this mounted session. Uncheck/re-check therefore does
// not repeat navigation or rest side effects, while completing an added set still can.
export function setProgressHighWater(entry, previous = 0) {
  const done = entry?.sets?.reduce((count, set) => count + (set.done ? 1 : 0), 0) || 0
  return { isNew: done > previous, highWater: Math.max(previous, done) }
}

/**
 * Whether completing a set should start a rest timer.
 *
 * A rest belongs after every completed set — the last set of an exercise included, because
 * another exercise follows it and you rest before that one too. The only set with nothing
 * left to time is the last set of the last exercise, where the session is over.
 *
 * Ordinary exercises used to "finish quietly" instead: an exercise started no rest on its
 * closing set, so a two-set exercise timed one rest instead of two (issue #3) and a rest
 * never carried across the gap into the next exercise. Supersets already did it this way.
 */
export function restAfterSet({ unitDone, lastUnit }) {
  return !unitDone || !lastUnit
}

/**
 * Whether re-checking an already-completed set should start a rest.
 *
 * The high-water rule deliberately swallows a re-check so that unchecking and re-checking
 * finished work does not replay navigation or reopen sheets. But a re-check is still you
 * telling the app a set is done, and that is the other half of issue #3 — "after the first
 * set, sometimes a break doesn't appear". That is what it looks like when you uncheck a set
 * to correct the reps after its rest has already run out: nothing times the rest you are
 * actually about to take.
 *
 * So: fill a gap, never disturb a rest that is already counting down. A timer that is running
 * belongs to the set you finished most recently, which is a better answer than restarting it.
 */
// `roundDone`: in a superset, whether this was the round's last open member. A set ticked again in
// the middle of a round owes no rest yet: the round's rest comes after its last member (#1623).
export function restOnRecheck({ timerRunning, unitDone, lastUnit, roundDone = true }) {
  return !timerRunning && (unitDone || roundDone) && restAfterSet({ unitDone, lastUnit })
}

/**
 * How long the rest after a completed set should run, in seconds.
 *
 * An exercise may carry its own `restSec` in its target (issue #10) — a heavy triple and a set
 * of curls do not want the same break. One that carries none inherits `defaultRestSec`, the
 * global rest timer, which is what every routine did before the field existed.
 *
 * `unit` is the superset group the set belongs to, as entry indices — a plain exercise is a
 * group of one. A group rests once, after the round, so it takes the LONGEST rest any of its
 * members asked for: the shortest would send you back to the bar before the member that needs
 * the most recovery is ready.
 *
 * `defaultRestSec` of 0 is the rest timer turned off (v1.2.11). That silences the members that
 * have no rest of their own, but an exercise that explicitly asks for one still gets it — the
 * setting is a default, and this field overrides the default.
 */
export function restSecFor(entries, unit, defaultRestSec, setRest = null) {
  const fallback = defaultRestSec > 0 ? defaultRestSec : 0
  const idxs = Array.isArray(unit) && unit.length ? unit : []
  if (!idxs.length) return fallback
  // A superset with a rest of its own (#292) rests exactly that after each round.
  if (idxs.length > 1) {
    const { rest } = supersetMeta(entries, idxs, { onTarget: true })
    if (rest > 0) return rest
  }
  return idxs.reduce((longest, idx) => {
    // `setRest` is the ticked set's own rest ({ idx, sec }, a pyramid set): it stands in for
    // that member's exercise rest, and a superset still takes the longest of the group.
    const own = setRest && setRest.idx === idx && setRest.sec > 0 ? setRest.sec : ownExerciseRest(entries?.[idx]?.target)
    return Math.max(longest, own ?? fallback)
  }, 0)
}

/**
 * An exercise's own rest after its work sets: its `restSec`, 0 when it is set to "No timer"
 * (`restOff`, Discord: a 0:00 rest used to mean "the default", so there was no way to say none),
 * or null when it has none of its own and the default applies. Older apps don't know `restOff`
 * and read such an exercise as following the default, which is what it did before. A time picked
 * on one of them next to a restOff it kept wins: it is the newer choice.
 */
export function ownExerciseRest(target) {
  const v = Math.round(Number(target?.restSec)) || 0
  if (v > 0) return v
  return target?.restOff === true ? 0 : null
}

/**
 * The rest after the last set of an exercise (or a superset's last round), into the next one
 * (D#487): walking to another machine, loading another bar. The exercise's own `nextRestSec`
 * (`nextRestOff` for "No timer"), the longest across a superset; else the profile's
 * (Settings > Workout, `profileSec`, 0 = no timer); else null, which means "like the work sets",
 * the rest every exercise took into the next before this existed.
 */
export function transitionRestFor(entries, unit, profileSec) {
  const idxs = Array.isArray(unit) && unit.length ? unit : []
  let own = null
  for (const idx of idxs) {
    const tg = entries?.[idx]?.target
    const v = Math.round(Number(tg?.nextRestSec)) || 0
    if (v > 0) own = Math.max(own ?? 0, v)
    else if (tg?.nextRestOff === true) own = Math.max(own ?? 0, 0)
  }
  if (own !== null) return own
  return typeof profileSec === 'number' && Number.isFinite(profileSec) && profileSec >= 0 ? Math.round(profileSec) : null
}

/**
 * The rest a completed set earns when it was a warm-up ramp set.
 *
 * Ramp sets are light and short, so an exercise may carry its own `warmupRestSec` in its target
 * next to `restSec`. It applies between ramp sets only: the break after the LAST ramp set, into
 * the first work set, is `workRestSec` (the value restSecFor resolved), because that is the rest
 * the first heavy set actually needs. An exercise without the field falls back to `profileSec`,
 * the profile's warm-up rest (0 = no timer), and without that, like a work set, rests
 * `workRestSec` — exactly what every routine did before either existed.
 */
export function warmupRestSecFor(entry, setIdx, workRestSec, profileSec) {
  const sets = Array.isArray(entry?.sets) ? entry.sets : []
  const set = sets[setIdx]
  if (!set || !isWarmupRow(set)) return workRestSec
  const next = sets.slice(setIdx + 1).find(s => !s.done)
  if (!next || !isWarmupRow(next)) return workRestSec
  // "No timer" between ramp sets: an optional `warmupRestOff` (set in the exercise's settings).
  if (entry?.target?.warmupRestOff === true) return 0
  const own = Number(entry?.target?.warmupRestSec)
  if (own > 0) return own
  // Then the profile's (Settings > Workout, S.warmupRestSec): 0 is "no timer", absent is like
  // the work sets.
  const all = typeof profileSec === 'number' && Number.isFinite(profileSec) ? Math.round(profileSec) : null
  if (all === 0) return 0
  return all > 0 ? all : workRestSec
}

/**
 * One set's own rest, picked from its set menu for this session (#609), or null for none.
 * 0 is a real choice ("No timer"), so only a missing or broken field means "as the exercise".
 */
export function ownSetRest(row) {
  const v = row?.restSec
  return typeof v === 'number' && Number.isFinite(v) && v >= 0 ? Math.round(v) : null
}

/**
 * The break between the two sides of one per-side set, or null for none. An exercise may set its
 * own `sideRestSec` (optional, Discord "set-specific rest timers"). Without it nothing changes:
 * a timed hold pauses `switchSec` (capped at the set's rest, and none with the rest switched off),
 * and a reps set has no break between its sides, as before the field existed. `sideRestOff`
 * is "no timer" for a hold that wants its switch pause gone but keeps its set rest (#636).
 * `ownSec` is the set's own rest from its menu (ownSetRest, #609): given, it is this one set's
 * pause between its sides too (0 = none), before anything the exercise says (#853).
 * `profileSec` is the profile's break for a reps set without one of its own (Settings, off when
 * absent or 0); a hold keeps its switch pause.
 */
export function sideRestFor(target, { timed, restAfter, switchSec, ownSec = null, profileSec = null }) {
  if (typeof ownSec === 'number' && Number.isFinite(ownSec) && ownSec >= 0) return ownSec > 0 ? Math.round(ownSec) : null
  if (target?.sideRestOff === true) return null
  const own = Math.round(Number(target?.sideRestSec)) || 0
  if (own > 0) return own
  const all = Math.round(Number(profileSec)) || 0
  if (!timed && all > 0) return all
  if (timed && restAfter > 0) return Math.min(switchSec, restAfter)
  return null
}

/** The pause to switch sides between the two halves of a timed per-side set, in seconds. */
export const SWITCH_SIDES_SEC = 10

/**
 * The other side of the timed per-side set row `i` is half of (its L and R rows sit next to each
 * other): that row's index while it is still to do, else -1.
 */
export function openSideOf(rows, i) {
  const row = rows?.[i]
  if (!row || isWarmupRow(row)) return -1
  const j = row.side === 'L' ? i + 1 : row.side === 'R' ? i - 1 : -1
  const other = rows[j]
  return other && !other.done && !isWarmupRow(other) && other.side === (row.side === 'L' ? 'R' : 'L') ? j : -1
}

// Where a superset goes after a warm-up of member `fromIdx`: on up its own ramp, then a partner's,
// then the first member that has not done a work set yet (the round's opener, or the one whose ramp
// held the round up), else the member itself, else whoever has work left.
function afterWarmup(entries, unit, fromIdx, wrapped) {
  const nextRow = idx => entries[idx]?.sets?.find(set => !set.done)
  const onRamp = idx => { const next = nextRow(idx); return !!next && isWarmupRow(next) }
  if (onRamp(fromIdx)) return fromIdx
  const fresh = idx => !!nextRow(idx) && !entries[idx].sets.some(set => set.done && !isWarmupRow(set))
  return wrapped.find(onRamp) ?? unit.find(fresh) ?? (nextRow(fromIdx) ? fromIdx : wrapped.find(idx => nextRow(idx)) ?? null)
}

// Decide where a newly completed superset set goes next. Spent members are skipped, including
// across the wrap. A round ends when no later member in display order has work left; this makes
// the last *active* member the boundary rather than blindly using the group's last array index.
//
// Warm-ups are not part of a round (#2051). Given the ticked row (`fromSet`), a warm-up leads to the
// next warm-up of its own exercise, then to a partner's, then into the rounds, and rests after each
// (`warmup: true`, the rest warmupRestSecFor says): it used to alternate with the partner's sets and
// get no rest at all. The watches follow the same steps (SessionCore.swift and SessionCore.kt next).
//
// One side of a timed per-side hold leads to its other side (`side: true`) before the partner: the
// two rows are one set, and the pause between them is sideRestFor's.
export function supersetFlowStep(entries, unit, fromIdx, fromSet = null) {
  if (!Array.isArray(entries) || !Array.isArray(unit) || unit.length <= 1) return null
  const pos = unit.indexOf(fromIdx)
  if (pos < 0) return null

  const unitDone = !unit.some(idx => hasWork(entries, idx))
  if (unitDone) return { unitDone: true, roundDone: false, nextIdx: null }

  const wrapped = [...unit.slice(pos + 1), ...unit.slice(0, pos + 1)]
  const row = fromSet == null ? null : entries[fromIdx]?.sets?.[fromSet]
  if (row && isWarmupRow(row)) return { unitDone: false, roundDone: false, warmup: true, nextIdx: afterWarmup(entries, unit, fromIdx, wrapped) }
  if (fromSet != null && openSideOf(entries[fromIdx]?.sets, fromSet) >= 0) return { unitDone: false, roundDone: false, side: true, nextIdx: fromIdx }
  const nextIdx = wrapped.find(idx => hasWork(entries, idx)) ?? null
  const roundDone = !unit.slice(pos + 1).some(idx => hasWork(entries, idx))
  return { unitDone: false, roundDone, nextIdx }
}

/**
 * The superset's own short rest between its members (#1656, `sgGap`), in seconds, 0 for none:
 * A, then 15 s, then B. Off unless the group set one. A circuit (lib/circuit.js) times its own
 * stations, so a gap a member still carries from before it became one does nothing there.
 */
export function supersetGapFor(entries, unit) {
  if (!Array.isArray(entries) || !Array.isArray(unit) || unit.length < 2) return 0
  if (unit.some(idx => entries[idx]?.target?.sgCircuit)) return 0
  return supersetMeta(entries, unit, { onTarget: true }).gap || 0
}

/**
 * The rest a newly ticked set of member `fromIdx` earns on its way to the next member of the same
 * round (#1656), or 0: no gap set, the round is over (its rest is the round's, restSecFor) or the
 * whole group is done (the rest into the next exercise, transitionRestFor). A warm-up (`fromSet`)
 * has its own rest instead.
 */
export function supersetGapRest(entries, unit, fromIdx, fromSet = null) {
  const step = supersetFlowStep(entries, unit, fromIdx, fromSet)
  if (!step || step.unitDone || step.warmup || step.side || step.roundDone || step.nextIdx == null) return 0
  return supersetGapFor(entries, unit)
}

/**
 * Where Cards and Focus move on their own once the rest after a timed exercise's last set has run
 * out (#532): a plank or an L-sit has nothing to adjust before the next exercise, so the screen
 * goes there without a tap. Only when every exercise of the unit the rest was for is timed
 * (`isTimed(idx)`) and finished, and that unit is still the one on screen; then the next unit with
 * work left (nextUnfinishedUnit), its first exercise. null for anything else: weighted work still
 * waits for Next, as before, unless the profile asked for it to move on too (#1017, Settings →
 * Workout → "Next exercise comes up", on by default): the caller then passes an `isTimed` that says yes
 * to every exercise. A superset still only moves on once its whole round is done.
 */
export function advanceAfterTimedRest(entries, units, forIdx, cur, isTimed) {
  if (!Array.isArray(entries) || !Array.isArray(units) || !Number.isInteger(forIdx)) return null
  const unit = units.find(u => u.includes(forIdx))
  if (!unit || !unit.includes(cur)) return null
  if (!unit.every(idx => isTimed(idx) && (entries[idx]?.sets || []).length > 0 && !hasWork(entries, idx))) return null
  const next = nextUnfinishedUnit(entries, units, forIdx)
  return next ? next[0] : null
}


/**
 * The kind of rest a ticked set starts (#165), for the sound at its end: 'exercise' once the unit
 * is done and another one follows, 'superset' between the rounds of a superset, 'warmup' after a
 * warm-up set, 'work' between working sets. Settings → Sound can give each its own.
 */
export function restKindAfter({ row, unitDone = false, superset = false }) {
  if (unitDone) return 'exercise'
  if (superset) return 'superset'
  if (row && isWarmupRow(row)) return 'warmup'
  return 'work'
}
