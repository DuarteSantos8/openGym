// Reading history back: when a workout happened, which routine an entry belongs to, the last
// counting session of an exercise, pinned and standing notes, and the best weight ever lifted.
import { gymSplitView, isGymSplit } from '../gym-split.js'
import { historyAs } from '../dumbbells.ts'
import { betterWeight } from '../exercises.ts'
import { isWarmupRow } from '../workout-model.ts'
import { swapPinsOf } from '../swap-pins.ts'
import { bestWeightForEntry } from './metrics.ts'
import { modeOf, isPerSide, setsFromRows } from './modes.ts'
import type { Entry, ISODate, State, Workout } from '../../types/model.ts'
import type { ExerciseCfg } from '../../types/training.ts'
import type { HistoryState, LastEntry } from '../../types/history.ts'

// When a workout happened, as epoch ms: its own recorded start, else noon on its calendar day.
// Noon rather than midnight because `new Date('2026-09-22')` parses as UTC midnight, which any
// negative UTC offset drags back into the day before; noon survives every zone and DST shift.
// Several copies of this rule had drifted apart — some onto UTC midnight, some onto `||`, which
// throws away a legitimate start of 0 — and readers that feed the strength/recovery decay off it
// dated start-less history up to 14 h out, in a direction set by the reader's timezone. NaN when
// the workout carries neither a start nor a usable day.
export const workoutAt = (w: Partial<Workout> | null | undefined): number => {
  if (Number.isFinite(w?.start)) return w!.start!
  const day = w?.d
  return typeof day === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(day)
    ? new Date(day + 'T12:00:00').getTime()
    : NaN
}

/**
 * Is this completed entry excluded from progression / session read-back?
 *
 * "Excluded" moved from a whole-workout flag to a per-entry one (ENG-11): a rehab routine
 * combined with real work excludes only its own exercises. A legacy workout carries the
 * whole-workout flag and no per-entry field, so every one of its entries reads as excluded.
 * `noProg` is frozen onto the entry from its source routine's `excludeFromProgression` at
 * build time — editing the routine flag later never rewrites a saved session.
 */
export function entryExcluded(w: Partial<Workout> | null | undefined, entry: Partial<Entry> | null | undefined): boolean {
  return w?.excludeFromProgression === true || entry?.noProg === true
}

/**
 * Trained at other numbers than its routine asks for, on a day edited on its own ("Edit for this
 * day", lib/day-entry.ts). The sets count as history and for records; only the next session does
 * not start from them, so a light day leaves the routine's progression where it stood.
 */
export function trainedApart(entry: Partial<Entry> | null | undefined): boolean {
  const mark = entry?.dayEdit as { apart?: unknown } | null | undefined
  return mark?.apart === true
}

/**
 * Which routine a saved entry was planned by — the "slot" its numbers belong to (issue #216).
 *
 * Every entry of a session started since combined days carries its own `rid`. A session saved
 * before that has none, and there the workout's routine stands in for all of its entries. The one
 * exception is a newer session in which some entries carry a `rid` and this one does not: that is
 * an exercise added to a freestyle session, and it belongs to no routine at all.
 */
export function entryRoutineId(w: Partial<Workout> | null | undefined, en: Partial<Entry> | null | undefined): string | null {
  if (en?.rid) return en.rid
  if ((w?.entries || []).some(e => e && e.rid)) return null
  return ([] as string[]).concat(w?.routineIds ?? [])[0] ?? w?.routineId ?? null
}

// The entry for one exercise in one saved workout. With a routine id it is that routine's own
// entry — a combined A+B day can hold the same exercise twice, and the second one is not the
// first one's history. Without, the first one, as it always was.
const entryIn = (w: Workout, exId: string, rid: string | null | undefined): Entry | undefined => (w.entries || []).find(e => e && e.id === exId && (!rid || entryRoutineId(w, e) === rid))

/**
 * Whether "last time" is the exercise's last session in any workout rather than in the routine
 * it is planned in (Settings → "Last time means", #770). Per routine by default: a heavy Monday
 * and a light Thursday keep their own numbers (#216). 'any' is for the lifter who trains the same
 * lift twice a week and wants Thursday to start from Monday. Read by the rows a session opens
 * with, the "Your last session" line and the progression baseline alike, so they never disagree.
 */
export const lastAcrossRoutines = (S: HistoryState | null | undefined): boolean => S?.lastFrom === 'any'

/**
 * The last counting session of an exercise: `{ d, sets, target, rid?, planned? }`, or null.
 *
 * Given a routine id, the routine's own last session of it (issue #216): the same bench press in
 * a heavy day and a light day is two lines of progress, not one that zigzags between them. A
 * routine that has never trained the exercise falls back to its last session anywhere, so a new
 * or copied routine starts from what you actually lift rather than from nothing. With "Last time
 * means → Any workout" (lastAcrossRoutines) the routine is ignored and the newest session wins.
 * `at`: the gym and brand an exercise kept per gym is read for, when that is not where you are now.
 */
export function lastEntryFor(S: HistoryState, exId: string, rid?: string | null, at?: { gym: unknown; brand: string } | null): LastEntry | null {
  // An exercise kept per gym (#988, lib/gym-split.js) reads only this gym's (or brand's) sessions.
  S = gymSplitView(S, exId, at)
  if (rid && !lastAcrossRoutines(S)) {
    const own = lastEntryIn(S, exId, rid)
    if (own) return own
  }
  return lastEntryIn(S, exId, null)
}

function lastEntryIn(S: HistoryState, exId: string, rid: string | null | undefined): LastEntry | null {
  const workouts = S.workouts || []
  for (let i = workouts.length - 1; i >= 0; i--) {
    const w = workouts[i]!
    const en = entryIn(w, exId, rid)
    if (!en) continue
    // A session that does not count — a planned deload, or a rehab block merged into a real
    // session — is not "last time" for the next regular prescription: its reps and durations
    // must not seed the rows any more than its weight seeds the progression.
    // Nor is a day edited to other numbers (trainedApart).
    if (entryExcluded(w, en) || trainedApart(en)) continue
    // Work sets only. Every caller asks the same question — "what did you actually lift last
    // time" — to seed the next session's rows, to size a freestyle config, and to print "Last
    // time" on the card. A warm-up answers none of them: seeding position 0 from a 50% ramp row
    // walks the working weight DOWN a little every session, and counting the ramp rows makes a
    // 3x5 come back as a 5-set exercise. Warm-ups are already excluded from volume, records and
    // progression; this is the same rule one level up.
    const work = en.sets.filter(s => !isWarmupRow(s))
    const done = work.filter(s => s.done)
    // `target` is what the session prescribed; finished workouts carry it so labels and the
    // progression engine can read a session back the way it was logged. Older workouts have
    // none — modeOf() falls back to the body part for them, which is what they were.
    if (done.length) {
      const slot = entryRoutineId(w, en)
      // The entry's warm-up rows ride along (done or not — a warm-up that was in the finished
      // session is one the lifter set up) so "start from your last session" can carry them
      // over. `sets` stays work-only: every existing caller reads what it always read.
      const warmups = en.sets.filter(isWarmupRow)
      let sideTimeSets = 0
      if (modeOf(en.target || { id: exId }) === 'time' && (isPerSide(en.target) || work.some(s => s.side === 'L' || s.side === 'R'))) {
        // Only pair adjacent L -> R rows; coach skip compacts unfinished rows, so [L, L] or [R, L]
        // came from separate sets and must each count as one.
        for (let k = 0; k < work.length; ) {
          const cur = work[k], next = work[k + 1]
          const pair = cur?.side === 'L' && next?.side === 'R'
          if (cur?.done || (pair && next?.done)) sideTimeSets++
          k += pair ? 2 : 1
        }
      }
      // `workSets` is every work row in its place, ticked or not, for a caller that pairs a set
      // with the same numbered set last time (typo-check lastRowFor, #2102): compacting the
      // unticked ones away would hold today's set 1 against last time's set 2.
      return { d: w.d, sets: done, workSets: work, target: en.target || null, ...(slot ? { rid: slot } : {}), ...(en.planned ? { planned: en.planned } : {}), ...(warmups.length ? { warmups } : {}), ...(sideTimeSets ? { sideTimeSets } : {}) }
    }
  }
  return null
}

/** How long any single note may get: a few paragraphs, so the long form cues people keep in Hevy or
 *  Strong come over whole on import (D#876) instead of being cut mid-sentence. */
export const NOTE_MAX = 2000

/**
 * The most recent session note the user pinned for this exercise, or null.
 *
 * A note written mid-session is about that session — "shoulder twinged today". Some of them are
 * about the NEXT one instead: "go a notch narrower". The pin is how the user says which, at the
 * moment of writing, when they are the only one who knows. Pinned notes surface again the next
 * time the exercise comes up; unpinned ones stay in that day's history.
 *
 * Only the latest completed workout for this exercise can carry a pin forward. Once another
 * workout logs the exercise, an older pin stays in history but is no longer a reminder.
 */
export function pinnedNoteFor(S: State | null | undefined, exId: string): { note: string; d: ISODate } | null {
  const workouts = S?.workouts || []
  // Editing a logged workout: its own pinned note is already in the editor, as that entry's
  // note, so it is not shown a second time as the note from last time. The key is the one
  // session-edit.js gives the editor (id, or day|start for a workout logged before ids).
  const editing = S?.active?.editingWorkoutId
  for (let i = workouts.length - 1; i >= 0; i--) {
    const w = workouts[i]!
    if (editing != null && (w.id != null ? w.id : `${w.d}|${w.start}`) === editing) continue
    // Combined routines can log the same exercise in more than one slot.
    let logged = false
    // A pin left when the exercise was swapped away before its first set (#2093).
    let left = ''
    for (const entry of w.entries || []) {
      if (!entry) continue
      left = swapPinsOf(entry).find(p => p.id === exId)?.note || left
      if (entry.id !== exId) continue
      logged = true
      if (!entry.notePin) continue
      const note = (entry.note || '').trim()
      if (note) return { note, d: w.d }
    }
    if (left) return { note: left, d: w.d }
    if (logged) return null
  }
  return null
}

/** The standing note for an exercise — the one that is true every session. */
export const exNoteFor = (S: State | null | undefined, exId: string): string | null => ((S?.exNotes || {})[exId] || '').trim() || null

// A freestyle exercise starts with the last target the user actually trained, rather than the
// generic config sheet defaults used when there is no history. The set rows themselves are still
// built by buildSets(), which copies each completed set by position; only the target shape and
// number of rows need to be seeded here so the config sheet and the rows agree.
export function freestyleConfig(S: State, cfg: ExerciseCfg & { id: string }): ExerciseCfg {
  const last = lastEntryFor(S, cfg.id)
  if (!last) return { ...cfg }
  // What a dumbbell weight meant last time is that session's stamp, not a choice to copy: a
  // freestyle add follows the exercise's own setting as it is now (lib/dumbbells.js).
  const { dbLoad: _meant, ...lastTarget } = last.target || {}
  const base = last.target ? (({ side: _side, ...rest }) => rest)(cfg) : cfg
  const next = { ...base, ...lastTarget, id: cfg.id }
  const sets = modeOf(next) === 'time' && isPerSide(next)
    ? (last.sideTimeSets ?? (last.sets.some(r => r.side === 'L' || r.side === 'R') ? setsFromRows(next, last.sets.length) : last.sets.length))
    : last.sets.length
  return {
    ...next,
    sets: Math.max(1, sets)
  }
}
let bestKept: { workouts: State['workouts'] | undefined; customEx: State['customEx'] | undefined; best: Map<string, number> } | null = null
/**
 * The best weight of every exercise ever logged, in one pass over the workouts: what bestWeightFor
 * says for each, for the lists that show it on every row. Without a weight an id is not in it.
 */
export function bestWeights(S: Partial<State> | null | undefined): Map<string, number> {
  const all = allBestWeights(S)
  const split = Object.keys(S?.exGym || {}).filter(id => all.has(id) && isGymSplit(S, id))
  if (!split.length) return all
  // Kept per gym (lib/gym-split.js): the best where you are, as its own page says.
  const best = new Map(all)
  for (const id of split) {
    const own = bestWeightFor(S as State, id)
    if (own > 0) best.set(id, own); else best.delete(id)
  }
  return best
}
function allBestWeights(S: Partial<State> | null | undefined): Map<string, number> {
  // Kept for the next list that asks (the Exercises tab, By muscle, coming back to either): it
  // reads nothing but the log and, for which way is better on an assistance machine, your own exercises.
  if (bestKept && bestKept.workouts === S?.workouts && bestKept.customEx === S?.customEx) return bestKept.best
  const best = new Map<string, number>()
  for (const w of S?.workouts || []) {
    for (const e of w?.entries || []) {
      const load = e?.id ? bestWeightForEntry(e) : 0
      if (!(load > 0)) continue
      const was = best.get(e.id)
      best.set(e.id, was === undefined ? load : betterWeight(e.id, was, load))
    }
  }
  bestKept = { workouts: S?.workouts, customEx: S?.customEx, best }
  return best
}
export function bestWeightFor(S: State, exId: string, as?: string | null): number {
  // `as`: the meaning of a dumbbell weight to compare in (lib/dumbbells.js) — the session's own
  // when a set is judged as a record — so a past "40 total" is the 20 each it was. Without one,
  // every weight counts as logged, as it always did.
  const V = gymSplitView(S, exId) as State
  const H = as ? historyAs(V, exId, as) : V
  // 0 means "nothing logged with a load yet" and must not win a min() for an assisted machine.
  let best = 0
  // A legacy or hand-edited workout may lack its entries list, or hold an empty slot.
  ;(H.workouts || []).forEach(w => (w?.entries || []).forEach(e => {
    if (!e || e.id !== exId) return
    const entryBest = bestWeightForEntry(e)
    if (entryBest > 0) best = best > 0 ? betterWeight(exId, best, entryBest) : entryBest
  }))
  return best
}
