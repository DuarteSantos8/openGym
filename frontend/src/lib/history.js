// Pure helpers over the state object S (ported 1:1 from the vanilla app).
export { modeOf, isTimed, isBw, isPerSide, sideReps, repStep, setsFromRows, fmtMetres, fmtSec } from './history/modes.ts'
import { modeOf, isPerSide } from './history/modes.ts'
export { EFFORT, stepEffort, capEffort, effortOf, warmupEffortOn } from './history/effort.ts'
export { metricRowsForEntry, metricModeForEntry, entriesForExercise, metricEntriesForExercise, completedRepsOf, bestWeightForEntry } from './history/metrics.ts'
export { workoutAt, entryExcluded, entryRoutineId, lastAcrossRoutines, lastEntryFor, NOTE_MAX, pinnedNoteFor, exNoteFor, freestyleConfig, bestWeightFor } from './history/lookups.ts'
import { entryExcluded, lastEntryFor } from './history/lookups.ts'
export { cleanupSg, pairAdjacent, unpairSuperset, supersetUnits, sessionSections, moveSupersetUnit, moveRoutineEntry, unitOf } from './history/supersets.ts'
export { effectiveRoutineIds, effectiveRoutines, effectiveRoutineId, effectiveRoutine, nextTrainingDay } from './history/day-plan.ts'
export { workoutVolume, countsWarmups, sessionVolume, lifetimeVolume, workoutDay, workoutDuration, setUnits, doneUnits, setUnitsTotal, setsDone, setsDoneActive, lastBW, workSetsDone, countsBodyweight } from './history/volume.ts'
export { cascadeWeight, setSpanAt, copySpanAt, copyRowAt, insertRowAt, removeRowAt, removeLastSet } from './history/row-edit.ts'
export { rerampWarmups, liveReramp, insertWarmupRow, canBeWarmup, makeWarmupAt, makeWorkAt } from './history/warmups.ts'
import { insertWarmupRow } from './history/warmups.ts'
export { setLabel, setsRepsOf, exLine } from './history/labels.ts'
import { syncSupersetMeta } from './superset-meta.js'
import { isOn } from './modules.js'
import { todayISO, isoOf, weekKey, weekStartOf, fmtNum } from './format.ts'
import { fmtSpeed, speedUnitOf } from './speed.js'
import { cardioStartSpeed } from './cardio-kind.js'
import { fmtDist, fmtPace } from './distance.js'
import { setBandsOf, bandText, bandsOf, usesBands, withSetBands, nextBandsUp } from './bands.js'
import { hasIncline, inclineFrom, hasLevel, levelFrom } from './incline.js'
import { isCardio, isHold, isDistanceEx, isOneLimb, isBodyweightEq, isAssisted, betterWeight, exerciseOf } from './exercises.ts'
import { barWeightFor } from './bar.ts'
import { phaseForSet, modeForSet, modeForEntry, isWarmupRow, isFailureSet, isDropSet, isRestPauseSet, normalizeMode, completedVolumeOf, hasCompletedWork, nextDropWeight, splitBurstReps, splitClusterReps, makeSideSet, isSideSet, syncSideAggregate, WEIGHT_ORIGIN_MANUAL, dropsOf, clustersOf } from './workout-model.ts'
import { backoffAt, backoffStepOf, backoffWeights } from './backoff.js'
import { dbLoadOf, bellsIn, volumeFactor, historyAs, ownedFloor } from './dumbbells.ts'
import { isRungRow, rungWeight } from './warmup-snap.js'
import { bodyLoadOf, bodyweightFor, countsBodyweight } from './bw-load.js'
// i18n-core, not i18n: this file is imported by mcp/, which is plain Node with no Vite and no
// React. i18n.js is the Vite half — import.meta.glob over the locale packs, useSyncExternalStore
// for the hook — and it re-exports this very `t` from core, so nothing changes here except what
// gets dragged along behind it.
import { t } from './i18n-core.ts'
import { isoRun, ltrRun } from './bidi.js'
import { gymSplitView } from './gym-split.js'
import { queueNext, pinState, queueLiveOn } from './queue.ts'
import { failureSetSelected, failureSuffix, hasFailurePlan } from './failure-selection.ts'
import { isPyramid, pyramidLabel, pyramidTargetAt, pyramidWeightAt, normalizePyramidWeight, PYRAMID_MAX } from './pyramid.js'

// Default config for a freshly added exercise. A catalogue hold starts timed; `modeOf` itself is
// left alone, so an entry saved without a mode (a plank logged as reps) still reads as it did.
// Cardio starts at a pace that fits what it is (lib/cardio-kind.js): a walk at 5 km/h, a run at 8.
// With the profile's state `S` it is a round number in the unit that profile reads (3 mph).
export function defaultConfig(id, mode, S) {
  const m = mode || (isHold(id) ? 'time' : isDistanceEx(id) ? 'distance' : modeOf({ id }))
  if (m === 'cardio') {
    const ex = exerciseOf(id)
    return { sets: 1, min: 20, speed: cardioStartSpeed(ex?.n, ex?.eq, speedUnitOf(S)) }
  }
  // Written only when it is true, so a barbell config is byte-for-byte what it was before
  // the flag existed and a plan file gains nothing it does not need.
  const bw = isBodyweightEq(id) ? { bodyweight: true } : {}
  if (m === 'time') return { sets: 3, sec: 45, weight: 0, mode: 'time', ...bw }
  if (m === 'distance') return { sets: 3, m: 20, weight: 0, mode: 'distance', ...bw }
  return { sets: 3, reps: 10, weight: 0, mode: 'reps', ...bw }
}
// How `id` was logged last time, for the next time it is picked: `time` when its work sets were
// all timed holds (no reps, a time), `side` when they were all per side. Read from the sets, not
// the settings, so an imported history counts too. Both false with no history, or for cardio.
export function lastLoggedShape(S, id) {
  // lastEntryFor keeps the done work sets only.
  const work = (S && id && !isCardio(id) ? lastEntryFor(S, id)?.sets : null) || []
  if (!work.length) return { time: false, side: false }
  return {
    time: work.every(s => !(s.r > 0)) && work.some(s => s.sec > 0),
    side: work.every(isSideSet),
  }
}
// What an exercise picked from the library starts with: `defaultConfig`, and per side for a
// one-arm or one-leg exercise, at ten reps a side (per-side reps are both sides' total). Kept out
// of `defaultConfig` itself, which is also spread under saved targets: a lift switched off per
// side is stored without the flag, and must not get it back. With the profile's state `S`, an
// exercise also starts the way it was logged last time (`lastLoggedShape`): a timed hold, per
// side, or both, unless `mode` names the mode.
export function pickedExerciseConfig(id, mode, S) {
  const last = lastLoggedShape(S, id)
  const cfg = ownStart(defaultConfig(id, mode || (last.time ? 'time' : undefined), S), S)
  if (!(isOneLimb(id) || last.side) || !('mode' in cfg)) return cfg
  return { ...cfg, side: true, ...(cfg.mode === 'reps' ? { reps: cfg.reps * 2 } : {}) }
}

// What a newly added exercise starts with, the profile's own pick (Settings → Workout → New
// exercises start with, QOL Q10): S.newExDefaults = { sets, reps, sec }, each optional, clamped.
// Not cardio, which starts as one block of time. Without a pick it is 3 × 10 and 3 × 0:45.
export const NEW_EX_DEFAULTS = { sets: 3, reps: 10, sec: 45 }
const NEW_EX_LIMITS = { sets: [1, 10], reps: [1, 50], sec: [5, 600] }
export function newExDefaultsOf(S) {
  const own = S?.newExDefaults && typeof S.newExDefaults === 'object' ? S.newExDefaults : {}
  const out = {}
  for (const [k, [lo, hi]] of Object.entries(NEW_EX_LIMITS)) {
    const v = Math.round(Number(own[k]))
    out[k] = Number.isFinite(v) && v >= lo ? Math.min(hi, v) : NEW_EX_DEFAULTS[k]
  }
  return out
}
function ownStart(cfg, S) {
  if (!S?.newExDefaults || !('mode' in cfg) || cfg.mode === 'distance') return cfg
  const d = newExDefaultsOf(S)
  return cfg.mode === 'time' ? { ...cfg, sets: d.sets, sec: d.sec } : { ...cfg, sets: d.sets, reps: d.reps }
}

/**
 * Build the rows a planned exercise starts a session with: its work sets, preceded by however
 * many warm-up sets the routine asks for (`cfg.warmupSets`, 0 by default so an existing plan
 * behaves exactly as before).
 *
 * The warm-ups are stacked with insertWarmupRow, one call each, so the ramp is the same one
 * the in-session "Add warm-up set" button produces: each row halves the gap left to the work
 * weight, giving 50% / 75% / 87.5% for three, and never under the bar on a barbell lift
 * (barFloor). `options.step` is the exercise's loading step, passed in by the caller (see
 * insertWarmupRow for why this module cannot read it itself).
 */
export function buildSets(S, cfg, options = {}) {
  const rows = seedBands(S, cfg, buildWorkSets(S, cfg, options), options)
  const warm = Math.max(0, Math.min(MAX_PLANNED_WARMUPS, Math.round(cfg.warmupSets) || 0))
  if (!warm) return rows
  const mode = modeOf(cfg)
  let out = rows
  const floor = barFloor(S, cfg.id)
  for (let i = 0; i < warm; i++) out = insertWarmupRow(out, mode, cfg, options.step, floor)
  return out
}

/**
 * The bands each work row starts with (lib/bands.js, Reddit): last time's, set by set, else the
 * plan's (`cfg.bands`). Bands go up like double progression goes up in weight: once every work
 * set last time reached the top of the reps (the range's top, else the plan's reps), each row
 * moves to the next heavier band and starts again from the bottom of the range. An exercise
 * that also carries weight, or whose progression is off, keeps last time's bands.
 */
function bandSeed(S, cfg, options = {}) {
  if (!cfg || modeOf(cfg) !== 'reps' || !usesBands(S, cfg.id, cfg)) return null
  const plan = setBandsOf({ bands: cfg.bands })
  const last = options.useTarget ? null : lastEntryFor(S, cfg.id, options.rid)
  // Per-side sets keep one band choice for the pair (#1351), so they seed like any work set.
  const lastWork = last ? (last.sets || []).filter(x => !isWarmupRow(x)) : []
  const anyBands = lastWork.some(x => setBandsOf(x).length)
  if (!anyBands && !plan.length) return null
  const top = cfg.repsMax > 0 ? cfg.repsMax : cfg.reps
  const climb = anyBands && cfg.prog !== 'off' && !(cfg.weight > 0) && top > 0 && lastWork.every(x => !isSideSet(x) && Number(x.r) >= top)
  const from = cfg.repsMin > 0 ? cfg.repsMin : cfg.reps
  return { plan, lastWork, anyBands, climb, from }
}

/**
 * The reps a session restarts at because its bands go up (seedBands), else 0. The prescription
 * that runs after the rows are built (progression.js applyPrescription) would otherwise hand
 * out one rep more on top of the heavier band (night QA 146).
 */
export function bandClimbReps(S, cfg, options = {}) {
  const seed = bandSeed(S, cfg, options)
  if (!seed?.climb || !(seed.from > 0)) return 0
  const list = bandsOf(S)
  const first = setBandsOf(seed.lastWork[0])
  return first.length && nextBandsUp(first, list) ? seed.from : 0
}

export function seedBands(S, cfg, rows, options = {}) {
  const seed = bandSeed(S, cfg, options)
  if (!seed) return rows
  const { plan, lastWork, anyBands, climb, from } = seed
  const list = bandsOf(S)
  let wi = 0
  return rows.map(r => {
    if (isWarmupRow(r)) return r
    const prev = lastWork[wi] || lastWork[lastWork.length - 1]
    wi++
    let ids = anyBands ? setBandsOf(prev) : plan
    if (!ids.length) ids = plan
    if (!ids.length) return r
    if (climb) {
      const up = nextBandsUp(ids, list)
      if (up) return { ...withSetBands(r, up), ...(from > 0 ? { r: from } : {}) }
    }
    return withSetBands(r, ids)
  })
}

/** Beyond this a "warm-up" is its own workout; the config stepper stops here too. */
export const MAX_PLANNED_WARMUPS = 5

/**
 * The lightest warm-up a lift can have: the bar it is done with (bar.js barWeightFor, the
 * athlete's own bar weight included), 0 for anything without one. Half of a 55 lb press is
 * 25 lb, which no one can load onto a 45 lb bar, so a warm-up rung never goes under it.
 */
export const barFloor = (S, exId) => barWeightFor(S, exId) || 0

function buildWorkSets(S, cfg, options = {}) {
  const preferLast = !!options.preferLast
  const useTarget = !!options.useTarget
  // `lastEntryFor` now skips any entry that does not count — a planned deload, or a rehab
  // block merged into a real session (entryExcluded) — so the rows seed from the last
  // *counting* session without this function pre-filtering the history itself. `options.rid`
  // is the routine the rows are for: its own last session of the exercise comes first (#216).
  const last = lastEntryFor(S, cfg.id, options.rid)
  const n = Math.max(1, cfg.sets || 1)
  const mode = modeOf(cfg)
  const sets = []
  // A deload routine must use its own prescription instead of carrying regular-session values
  // into the workout. Other planned sessions read the weight from history (and the reps too,
  // unless the plan owns them — see planReps below).
  const prevAt = i => (!useTarget && last ? (last.sets[i] || last.sets[last.sets.length - 1]) : null)
  // `options.planReps`: a planned session opens at the routine's own reps, and history only
  // decides the weight (Settings → "Planned sessions start from", lib/session-start.js). Without
  // it every row copied last session's reps, so a plan edited from 15 to 10 — or trained at 15
  // once — kept opening at 15 while the routine still read "2 × 10" (#275). Freestyle has no
  // plan to own anything and keeps reproducing what you did (preferLast).
  const planReps = !!options.planReps && !preferLast && cfg.reps > 0

  if (mode === 'cardio') {
    for (let i = 0; i < n; i++) {
      const prev = prevAt(i)
      // The grade is last time's when it had one, else the routine's own (set in the exercise's
      // settings, Discord "can not set incline"): a flat walk last time never hides it.
      sets.push({ min: prev ? prev.min : (cfg.min || 20), speed: prev ? prev.speed : (cfg.speed || 8), ...inclineFrom(hasIncline(prev) ? prev : cfg), ...levelFrom(hasLevel(prev) ? prev : cfg), done: false })
    }
    return sets
  }
  if (mode === 'distance') {
    // A carry or a sled (Reddit, #1011): a load over a distance. Last time's metres and load
    // carry over when that was a distance set, else the plan's; no progression of its own yet.
    for (let i = 0; i < n; i++) {
      const prev = prevAt(i)
      const carried = prev && prev.m > 0 ? prev : null
      sets.push({ m: carried ? carried.m : (cfg.m || 20), w: carried ? (carried.w || 0) : (cfg.weight || 0), done: false })
    }
    return sets
  }
  if (mode === 'time') {
    // A timed hold has no rep count to split in half, so "per side" here means the whole hold
    // happens once per side rather than once total: the planned sets double (2 sets of 30s
    // becomes 2 left + 2 right, each still 30s) instead of the duration being divided. Plain
    // rows tagged with `side`, not the L/R sub-row pair reps uses (isSideSet) — there is only
    // one duration to log per row, not two independent values to track side by side.
    const count = isPerSide(cfg) ? n * 2 : n
    for (let i = 0; i < count; i++) {
      // Only carry a previous value over when it came from a timed set — switching an
      // exercise from reps to time must not seed the duration from a rep count.
      const prev = prevAt(i)
      const carried = prev && prev.sec > 0 ? prev : null
      const row = { sec: carried ? carried.sec : (cfg.sec || 45), w: carried ? (carried.w || 0) : (cfg.weight || 0), done: false }
      if (isPerSide(cfg)) row.side = i % 2 === 0 ? 'L' : 'R'
      sets.push(row)
    }
    return sets
  }
  const conf = (S.exWeights || {})[cfg.id]
  for (let i = 0; i < n; i++) {
    const prev = prevAt(i)
    const usable = prev && prev.r > 0 ? prev : null
    // The weight comes from the last session this routine trained (or any, for a routine that
    // never has). The confirmed working weight is keyed by exercise alone, so it is only the
    // fallback once there is no session to read: taken first, it handed a light day the heavy
    // day's number (#216). A progression policy overwrites this anyway (applyPrescription).
    // A deload uses the routine's target weight; a routine that never set one (weight 0) falls
    // back to the last regular load rather than prescribing an empty bar.
    const lastRegular = last ? (last.sets[i] || last.sets[last.sets.length - 1]) : null
    const w = useTarget
      ? (cfg.weight > 0 ? cfg.weight : (lastRegular && lastRegular.r > 0 ? lastRegular.w : cfg.weight))
      : usable ? usable.w : (conf && conf.w > 0 ? conf.w : cfg.weight)
    const row = { w, r: planReps || !usable ? cfg.reps : usable.r, done: false }
    // Pyramid sets: the plan owns each set's own target; a max set opens at what you managed
    // in that same set last time, so the number to beat is already there.
    if (isPyramid(cfg)) {
      const target = pyramidTargetAt(cfg.pyramid, i)
      // A pyramid is never progressed, so a planned session builds it with `useTarget` and
      // `usable` is null there: the max set reads the same set last time directly.
      const seed = usable || (lastRegular && lastRegular.r > 0 ? lastRegular : null)
      if (target === PYRAMID_MAX) { row.r = seed ? seed.r : 0; row.max = true }
      else row.r = target
      // Each set's weight is the plan's own for that set, else what that same set lifted last
      // time. The flat `weight` is no pyramid field the editor shows, so it is only the first
      // session's fallback — ahead of history it handed every set one hidden number (#445).
      // Freestyle keeps reproducing what you did (preferLast) once there is something to copy.
      // So does a planned session set to start from your last one (Settings, `fromLast`, #1581).
      const planned = pyramidWeightAt(cfg, i)
      if (planned > 0 && !((preferLast || options.fromLast) && usable)) row.w = planned
      else if (useTarget && seed) row.w = seed.w
    }
    // A unilateral exercise logs each side on its own (issue #60): the row splits into L/R,
    // each seeded with half the total reps at the same weight. When "last time" was itself a
    // per-side set, carry its two sides over so an asymmetry you logged persists — both sides'
    // weights always, their reps only when the plan does not own them.
    if (isPerSide(cfg)) sets.push(usable && isSideSet(usable) ? seedSideFromLast(row, usable, planReps) : makeSideSet(row))
    else sets.push(row)
  }
  return sets
}

// Seed a fresh per-side row from a previous per-side set: same reps/weight each side, nothing
// done, no effort carried (that is logged afresh each session). Falls back to an even split if
// the previous row was not actually per-side. With `planReps` the reps are the row's own —
// the plan's total, split the way makeSideSet splits it — and only the weights carry over.
function seedSideFromLast(row, prev, planReps) {
  const base = makeSideSet(row)
  if (!isSideSet(prev)) return base
  const carry = (s, key) => ({ w: Number(s?.w) || 0, r: planReps ? base.sides[key].r : Number(s?.r) || 0, done: false })
  return syncSideAggregate({ ...base, sides: { L: carry(prev.sides.L, 'L'), R: carry(prev.sides.R, 'R') } })
}

/**
 * Stamp every work row with the exercise's planned intensifier and pre-fill its drops/clusters,
 * already computed and editable — the plan designs the set, not a button pressed mid-workout.
 *
 * Must run AFTER applyPrescription: a drop-set's chain of drops is a percentage of each row's
 * own `w`, so it has to be computed from the final prescribed weight, not the pre-progression
 * one buildSets started from — otherwise a bumped working weight would leave stale, cheaper
 * drops sitting underneath it. `grid` puts each drop on a loadable weight (nextDropWeight).
 */
/** Whether a planned drop-set drops on the last work set only (`on: 'last'`) rather than on every one. */
export const dropsOnLast = x => !!x && x.type === 'dropset' && x.on === 'last'

export function applyIntensifierPlan(sets, cfg, grid) {
  return applyFailurePlan(shapeRows(sets, cfg, grid), cfg)
}

/**
 * Sets planned to failure (`cfg.lastToFailure` for the last one, `cfg.failureSets` for 'all' or
 * the 1-based numbers of the sets, see failure-selection.ts; each written only when on): the
 * chosen work rows of a freshly built exercise are marked as taken to failure, the way Greyskull's
 * final set is an AMRAP. Only rows not logged yet; every other row keeps what it had, so a plan
 * without either builds exactly the rows it always did. Runs inside applyIntensifierPlan, the step
 * every way of building an exercise's rows ends with, so none of them can forget it.
 */
export function applyFailurePlan(sets, cfg) {
  if (!cfg || !hasFailurePlan(cfg) || modeOf(cfg) === 'cardio') return sets
  // A set is a work row, or a timed per-side hold's L row and R row together: both halves are the set.
  const groups = []
  for (let i = 0; i < sets.length; i++) {
    if (isWarmupRow(sets[i])) continue
    const pair = sets[i]?.side === 'L' && sets[i + 1]?.side === 'R' && !isWarmupRow(sets[i + 1])
    groups.push(pair ? [i, ++i] : [i])
  }
  const marked = new Set(groups.filter((_, n) => failureSetSelected(cfg, n, groups.length)).flat())
  if (!marked.size) return sets
  return sets.map((s, i) => (marked.has(i) && !s.done ? { ...s, failure: true } : s))
}

function shapeRows(sets, cfg, grid) {
  const kind = cfg && cfg.intensifier && cfg.intensifier.type
  if (kind !== 'dropset' && kind !== 'restpause' && kind !== 'cluster') return sets
  if (kind === 'cluster') {
    // Every work set becomes a cluster set: its own reps cut into mini-sets of `size` at the same
    // weight, `restSec` between them (lib/workout-model.js isClusterSet). The sets, the warm-ups
    // and the progression stay what they were; only how each set is done changes.
    const size = Math.max(1, Math.round(cfg.intensifier.size) || 3)
    const restSec = Math.max(5, Math.round(cfg.intensifier.restSec) || 20)
    const cut = row => ({ ...row, type: 'restpause', cluster: true, clusters: splitClusterReps(row.r, size).map(r => ({ r, restSec })) })
    return sets.map(s => {
      if (isWarmupRow(s) || modeForSet(s) === 'time') return s
      if (isSideSet(s)) return syncSideAggregate({ ...s, type: 'restpause', cluster: true, sides: { L: cut(s.sides.L), R: cut(s.sides.R) } })
      return cut(s)
    })
  }
  if (kind === 'dropset') {
    const count = Math.max(1, Math.round(cfg.intensifier.count) || 1)
    const pct = cfg.intensifier.pct
    // Stamp a descending chain of drops onto a row (or one side of a per-side row): each drop is
    // pct% lighter than the last, at that row/side's own rep count.
    const withDrops = row => {
      const drops = []
      let w = row.w || 0
      for (let k = 0; k < count; k++) { w = nextDropWeight(w, pct, grid); drops.push({ w, r: row.r }) }
      return { ...row, type: 'dropset', drops }
    }
    // Reddit: "drop sets only on the last set, in the plan". `on: 'last'` stamps the last work
    // row only; without it every work row drops, as plans always did.
    let lastWork = -1
    sets.forEach((s, i) => { if (!isWarmupRow(s)) lastWork = i })
    const onlyLast = dropsOnLast(cfg.intensifier)
    return sets.map((s, i) => {
      if (isWarmupRow(s) || (onlyLast && i !== lastWork)) return s
      // A unilateral set drops per side (issue #60): stamp each side, then resync the aggregate.
      if (isSideSet(s)) return syncSideAggregate({ ...s, sides: { L: withDrops(s.sides.L), R: withDrops(s.sides.R) } })
      return withDrops(s)
    })
  }
  // Rest-pause trains as exactly two sets, not one per configured `sets` count: a warm-up at
  // the exercise's own configured reps, then a single rest-pause work set. Doing the full
  // activation+bursts protocol several times over isn't how rest-pause is actually trained, so
  // planning it replaces whatever buildSets built rather than stamping each of those rows.
  // The work row's own reps are the total — not "the total minus what the bursts carry" — and
  // the bursts are the full breakdown of that same total, down to the last one. See
  // extraVolumeOf/setTonnage: a rest-pause row's `clusters` are read-only display of how `r`
  // breaks down, not extra volume on top of it, precisely so this doesn't double-count.
  //
  // #1252 (rebuilt from @jclainezr's #1253): the activation set used to be a row of its own,
  // marked as a warm-up at the full working weight, so it left volume, records and progression,
  // and read "Warm-up". It is the start of the one work row now: `r` is the activation set plus
  // the bursts, `clusters` the bursts alone, and `act` says the leftover in front of the bursts
  // is that activation set (the label reads "60×8+4+2+1+1"). That is the shape bursts added live
  // already have. Warm-ups the plan asks for stay in front of it.
  const restSec = Math.max(5, cfg.intensifier.restSec || 15)
  const burstReps = Math.max(1, Math.round(cfg.intensifier.totalReps) || 1)
  const activation = Math.max(1, Math.round(cfg.reps) || 1)
  const warm = sets.filter(isWarmupRow)
  const source = sets.find(s => !isWarmupRow(s))
  const w = (source || sets[0] || {}).w || 0
  const rowOf = (weight, a, b) => ({ w: weight, r: a + b, done: false, type: 'restpause', act: true, clusters: splitBurstReps(b).map(r => ({ r, restSec })) })
  if (isPerSide(cfg)) {
    // Both numbers cover both limbs (issue #60), split the way makeSideSet splits a row's reps.
    const sideW = key => source?.sides?.[key]?.w ?? w
    const row = rowOf(w, activation, burstReps)
    return [...warm, syncSideAggregate({ ...row, sides: {
      L: rowOf(sideW('L'), Math.ceil(activation / 2), Math.ceil(burstReps / 2)),
      R: rowOf(sideW('R'), Math.floor(activation / 2), Math.floor(burstReps / 2)),
    } })]
  }
  return [...warm, rowOf(w, activation, burstReps)]
}

/**
 * The reps a rest-pause row asks for (#1252): its activation set and its bursts. A row planned
 * since 1.4.6 carries both in `r` (`act`); an older one was the bursts alone, behind a warm-up.
 */
export function restPauseGoal(target, row) {
  const bursts = Math.max(1, Math.round(target?.intensifier?.totalReps) || 1)
  const activation = Math.max(1, Math.round(target?.reps) || 1)
  if (isSideSet(row)) {
    const act = row.sides?.L?.act === true || row.act === true
    return (act ? activation : 0) + bursts
  }
  return (row?.act === true ? activation : 0) + bursts
}

// The week streak, with its freezes and badges, lives in lib/streak.js.
export { streakWeeks } from './streak.ts'

