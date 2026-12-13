import { supersetUnits, unitOf, modeOf, isBw, isPerSide } from './history.ts'
import { hasCompletedWork } from './workout-model.ts'
import { isAssisted } from './exercises.ts'
import { entryDbLoad } from './dumbbells.ts'
import { bandsHelp, setBandsOf } from './bands.js'

function hasLoggedSet(entry) {
  return Array.isArray(entry?.sets) && entry.sets.some(hasCompletedWork)
}

const hasBands = entry => Array.isArray(entry?.sets) && entry.sets.some(set => setBandsOf(set).length > 0)

const cfgOf = entry => ({ ...(entry?.target || {}), id: entry?.id })

/**
 * Whether an entry's logged rows still mean the same thing under another exercise: the same
 * logging mode, and the same reading of `w` (total load, added weight on a bodyweight exercise,
 * assistance on an assisted one, one bell or both on a dumbbell lift: the meaning the session
 * stamped on its target, lib/dumbbells.js) and of a rep count (both sides, or per-side rows).
 * Rows with bands also need the bands to work the same way: help on a band assisted pull-up,
 * resistance on a pull-up (lib/bands.js bandsHelp, which reads the exercise, not its target).
 * Barbell deadlift → Romanian deadlift carries; pull-up → lat pulldown or plank → crunch does not.
 */
export function setsCarryTo(current, replacement) {
  if (!current || !replacement) return false
  const from = cfgOf(current)
  const to = cfgOf(replacement)
  return modeOf(from) === modeOf(to)
    && isPerSide(from) === isPerSide(to)
    && isBw(from) === isBw(to)
    && isAssisted(from) === isAssisted(to)
    && entryDbLoad(current) === entryDbLoad(replacement)
    && (!hasBands(current) || bandsHelp(from) === bandsHelp(to))
}

// What described the old exercise rather than this occurrence: what its routine planned (#275),
// a custom exercise's muscle snapshot and name, the machine brand of a gym split (#988) and the
// top weight of a finished record (worked out again from the rows). The same fields
// lib/exercise-merge.js retarget() rewrites when one exercise becomes another. What the person
// did or wrote today stays: the note and its pin, the superset, the routine slot, the session
// target the workout used, and whether it counts for progression.
const OLD_EXERCISE_KEYS = ['planned', 'carried', 'muscleSnapshot', 'n', 'brand', 'topW']
// …and what the replacement says about itself in their place, when it says anything.
const NEW_EXERCISE_KEYS = ['planned', 'muscleSnapshot', 'brand']

/**
 * The swap for "I logged this on the wrong exercise": the entry becomes `replacement` where it
 * stands and keeps every row exactly as logged. Only offered after an explicit choice, and only
 * when setsCarryTo() says the rows read the same; swapActiveExercise() stays the default.
 *
 * The target and plan are the replacement's: what that exercise would have been prescribed for
 * this session (buildSessionEntry, from the history before it when a saved workout is edited).
 * Progression reads the next session against that target (readSession), so its set count is the
 * plan's, not the rows the wrong card happened to hold.
 */
export function relabelActiveExercise(active, index, replacement) {
  if (!active || !Array.isArray(active.entries) || !replacement || index < 0 || index >= active.entries.length) return null
  const current = active.entries[index]
  if (!setsCarryTo(current, replacement)) return null

  const metadata = Object.fromEntries(Object.entries(current).filter(([key]) => (
    !['id', 'target', 'plan', 'sets', ...OLD_EXERCISE_KEYS].includes(key)
  )))
  const own = Object.fromEntries(NEW_EXERCISE_KEYS.filter(key => replacement[key] != null).map(key => [key, replacement[key]]))
  active.entries[index] = {
    ...metadata,
    ...own,
    id: replacement.id,
    target: replacement.target,
    ...(replacement.plan ? { plan: replacement.plan } : {}),
    sets: current.sets || []
  }
  active.cur = index
  return { relabelled: true, index }
}

/**
 * Swap one exact active-workout occurrence.
 *
 * Unlogged occurrences are replaced in place. Logged results are never relabelled: after explicit
 * confirmation, the replacement is inserted beside the original. A logged group member also
 * requires an explicit choice to keep the replacement in the group or detach it after the group.
 */
export function swapActiveExercise(active, index, replacement, {
  loggedConfirmed = false,
  groupDisposition
} = {}) {
  if (!active || !Array.isArray(active.entries) || !replacement || index < 0 || index >= active.entries.length) return null

  const current = active.entries[index]
  if (!hasLoggedSet(current)) {
    const metadata = Object.fromEntries(Object.entries(current).filter(([key]) => (
      !['id', 'target', 'plan', 'planned', 'carried', 'sets', 'sg'].includes(key)
    )))
    active.entries[index] = {
      ...metadata, ...replacement, ...(current.sg ? { sg: current.sg } : {}),
      // What the slot was before, kept to the end of the session and into the saved workout: the
      // replacement did the slot's job, so lib/leftovers.js must not offer the original next time.
      swapFrom: [...(Array.isArray(current.swapFrom) ? current.swapFrom : []), current.id],
    }
    active.cur = index
    return { inserted: false, index }
  }

  if (!loggedConfirmed) return { needsConfirmation: true, grouped: !!current.sg, index }
  if (current.sg && !['keep', 'detach'].includes(groupDisposition)) {
    return { needsConfirmation: true, grouped: true, index }
  }

  const unit = unitOf(supersetUnits(active.entries), index)
  const keepGroup = current.sg && groupDisposition === 'keep'
  const insertAt = keepGroup ? index + 1 : (unit.length > 1 ? unit.at(-1) + 1 : index + 1)
  active.entries.splice(insertAt, 0, {
    ...replacement,
    // A swap does not change which routine the slot belongs to — carry its `rid` the same
    // way `sg` is carried, so a combined session's WorkoutDetail groups stay contiguous.
    ...(current.rid ? { rid: current.rid } : {}),
    ...(keepGroup ? { sg: current.sg } : {})
  })
  active.cur = insertAt
  return { inserted: true, index: insertAt }
}
