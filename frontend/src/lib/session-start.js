// How a session's exercise entries are built from a routine. Shared by the live start and by
// "log a past workout", which is the same screen pointed at another day — both must walk up
// to identical entries, or the two paths drift apart the first time a prescription rule changes.
// Imports both history.js and progression.js (which itself imports history.js); nothing in
// either imports this file, so there is no cycle.
import { buildSets, applyIntensifierPlan, modeOf, barFloor, isBw, isPerSide, lastEntryFor, insertWarmupRow, bandClimbReps } from './history.ts'
import { isWarmupRow, isSideSet, syncSideAggregate } from './workout-model.ts'
import { nextPrescription, applyPrescription, defaultIncrement, weightIncrement, plannedOf, deloadTo, DELOAD_FACTOR, sessionsFor } from './progression.ts'
import { dropGrid } from './plates.ts'
import { backoffStepOf, applyBackoff, backoffPctOf, backoffRepsOf, applyBackoffReps } from './backoff.js'
import { dbLoadFor, dbLoadOf, historyAs, ownedFloor, ownedWeightsFor, rowsOnOwned, withMeaning } from './dumbbells.ts'
import { isAssisted, isLoadedEq } from './exercises.ts'
import { sessionHistory } from './backfill.js'
import { programmeSlot, pctWeight, programmeStatus } from './programmes.js'
import { isDeloadDay, deloadSets } from './deload-cycle.js'
import { todayISO } from './format.ts'
import { exConverted, exView, viewTarget, storedTarget, storedRow } from './ex-unit.js'
import { warmupSource, warmupModeOf, withWarmupBlock } from './warmup-ramp.js'
import { withSessionTarget } from './session-targets.js'
import { isTmPolicy } from './training-max.ts'

/**
 * Where a planned session's reps come from (Settings → During a workout). 'plan', the default:
 * the routine's own sets × reps, with history and the progression policy deciding the weight —
 * and a policy that moves reps (double progression, bodyweight, a timed hold) still moving them
 * from there. 'last': the reps you logged last time, the way every planned session opened before
 * this setting existed. A profile saved before it, or one that never chose, reads as 'plan'.
 *
 * An exercise whose progression is off has no prescription, so its rows open at the routine's own
 * weight and reps. 'last' sends those to last time's weight and reps too (the weight as well as
 * the reps, since no policy is there to decide it). A deload or rehab routine (`noProg`) keeps the
 * routine's numbers.
 */
export const startsFromLast = st => st?.startFrom === 'last'

/**
 * One carried warm-up row: the load and reps (or duration) the last session logged, reset for
 * the new one. Nothing else survives — not done, not effort, not the tick time, not drops or
 * bursts. A per-side row keeps each side's own numbers and resyncs its aggregate. `edited`
 * stays, so a warm-up you set by hand is carried again next time.
 */
const carriedWarmupRow = (row, mode) => {
  if (isSideSet(row)) {
    const side = s => ({ w: Number(s?.w) || 0, r: Number(s?.r) || 0, done: false })
    return syncSideAggregate({ phase: 'warmup', warmup: true, edited: true, sides: { L: side(row.sides.L), R: side(row.sides.R) } })
  }
  if (mode === 'time') return { sec: row.sec, w: Number(row.w) || 0, done: false, phase: 'warmup', warmup: true, edited: true }
  return { w: Number(row.w) || 0, r: Number(row.r) || 0, done: false, phase: 'warmup', warmup: true, edited: true }
}

/**
 * Puts a carried warm-up block in front of the finished work rows. Only the rows you set by hand
 * (`edited`, lib/workout-model.js markWarmupEdited) keep last time's numbers; an automatic rung in
 * the block is built again with insertWarmupRow, so it still ramps toward today's work weight
 * instead of freezing at the one it was made for. The block's length is last time's.
 */
function withCarriedWarmups(rows, carry, mode, cfg, step, floor) {
  let out = rows
  for (const row of carry) {
    if (!row.edited) { out = insertWarmupRow(out, mode, cfg, step, floor); continue }
    const at = out.findIndex(x => !isWarmupRow(x))
    out = at === -1 ? [...out, carriedWarmupRow(row, mode)] : [...out.slice(0, at), carriedWarmupRow(row, mode), ...out.slice(at)]
  }
  return out
}

/**
 * The warm-up block "Your last session" carries into a planned build (#525), or null when
 * there is nothing to carry — no last entry, no warm-up rows in it, or rows that no longer fit
 * the exercise's mode (a rep count for an exercise that is timed now, or none for one that is
 * reps now). Null means the ramp is built from the routine's `warmupSets` exactly as before.
 * A block with no row set by hand is an automatic ramp, so that is null too: carrying it would
 * freeze the first session's 50/75% rungs while the work weight climbs, and the routine's own
 * warm-up count would stop mattering. Rows from before the `edited` mark read as automatic.
 */
function carriedWarmups(st, cfg, routine, noProg) {
  // Rest-pause sessions logged before #1252 (1.4.6) hold the activation set as a warm-up row at
  // the full work weight; carrying that in front of today's work row would do it twice.
  if (!startsFromLast(st) || noProg || cfg.intensifier?.type === 'restpause') return null
  // A slot that chose its warm-ups (auto, its own saved rows, none) keeps that choice: today's
  // tweaks are today's, and the saved block is not overwritten by them (#525).
  if (warmupModeOf(cfg)) return null
  const mode = modeOf(cfg)
  // Cardio has no carried warm-up block. A rep exercise with progression off still carries
  // marked warm-ups when it starts its work rows from the last session.
  if (mode === 'cardio') return null
  const rows = lastEntryFor(st, cfg.id, routine?.id)?.warmups || []
  if (!rows.some(row => row.edited)) return null
  const fits = row => (mode === 'time' ? row.sec > 0 : isSideSet(row) || row.r > 0)
  return rows.every(fits) ? rows : null
}

/**
 * One planned exercise, built the way a session builds it: the prescription, the rows it opens
 * with and the target it is judged against. The session start, a mid-session edit of the
 * exercise, and an exercise added to or swapped into a planned session all build through here,
 * so an entry cannot come out differently depending on where it was made. `routine` is the one
 * the exercise is planned in: its own history comes first (#216) and its policy applies.
 * `noProg` builds the routine's own numbers with no prescription, as an excluded routine does.
 */
export function buildPlannedEntry(stored, cfg, routine, opts) {
  return inExUnit(stored, cfg, (st, c) => planEntry(st, c, routine, opts))
}

function planEntry(stored, cfg, routine, { noProg = false } = {}) {
  // What a dumbbell weight means for this exercise today (lib/dumbbells.js): the history it
  // progresses from is read in that meaning, so a switch from "40 total" to per bell opens at
  // 20, not at 40 a hand. Only a switch between the two explicit meanings converts anything.
  const meaning = dbLoadFor(stored, cfg)
  const st = historyAs(stored, cfg.id, meaning)
  // `plan` is kept on the entry purely so the workout can explain the number it chose.
  let plan = noProg ? { policy: 'off', kind: 'off' } : nextPrescription(st, cfg, routine)
  // The warm-up ramp and the prescription snap to the exercise's own increment (1.25 kg
  // plates exist), not the unit default; a timed exercise's `inc` is seconds, so it keeps the
  // default for its optional load.
  const step = modeOf(cfg) === 'reps' ? weightIncrement(cfg, st.unit) : defaultIncrement(cfg.id, st.unit)
  // A running programme's target for this exercise this week (lib/programmes.js) replaces the
  // policy's prescription: the weight from the %1RM, the reps from the routine, so neither the
  // policy nor "Your last session" moves numbers the programme set.
  // A training-max rule (lib/training-max.ts) runs its own percentages: a programme's %1RM and a
  // deload week of your own leave it alone, as its fourth week is the deload already.
  const tmRule = isTmPolicy(plan.policy) && plan.tm > 0
  const slot = noProg || tmRule ? null : programmeSlot(stored, routine?.id, cfg.id, stored?.active?.d || todayISO())
  // A deload week of your own (lib/deload-cycle.js), with no programme running: fewer work sets,
  // the weight and reps where they were, and the session kept out of progression (the caller
  // reads `deload`). Only a lifting exercise of a routine; a timed hold or cardio trains as usual.
  const iso = stored?.active?.d || todayISO()
  const cycle = !noProg && !slot && !tmRule && !!routine && modeOf(cfg) === 'reps' && !(Array.isArray(cfg.pyramid) && cfg.pyramid.length)
    && isDeloadDay(stored, iso, !!programmeStatus(stored, iso)?.current)
  if (cycle) {
    const lastW = sessionsFor(st, cfg.id, cfg, routine?.id).filter(x => x.mode === 'reps').at(-1)?.weight
    const n = deloadSets(cfg.sets)
    plan = {
      policy: plan.policy, kind: 'deloadweek', sets: n,
      ...(lastW > 0 ? { weight: lastW } : plan.weight != null && plan.kind !== 'up' ? { weight: plan.weight } : cfg.weight > 0 ? { weight: cfg.weight } : {}),
      ...(cfg.reps > 0 ? { reps: cfg.reps } : {}),
      why: ['Deload week: {0} of {1} sets, same weight. Lighter on purpose.', n, Math.max(1, cfg.sets || 1)],
      prog: { deload: true },
    }
  }
  // What the rows are built from: the routine's own, with a deload week's fewer sets, or the
  // sets a training-max rule asks for (5/3/1's three, intensification's own).
  const rowCfg = cycle || (tmRule && plan.sets > 0) ? { ...cfg, sets: plan.sets } : cfg
  const policyKind = plan.kind
  if (slot) plan = programmePlan(st, cfg, plan, slot, step)
  const planReps = !startsFromLast(st) || plan.kind === 'programme'
  const fromLast = !noProg && policyKind === 'off' && !slot && startsFromLast(st)
  // Warm-ups ramp over the dumbbells you own when the profile lists them (issue #376): a rung
  // lands on the heaviest bell under it, never on a weight in between that no rack holds.
  const ramp = (modeOf(cfg) === 'reps' && ownedWeightsFor(st, cfg)) || step
  // Back-off sets step down from the top set by the exercise's own step (lib/backoff.js).
  const backoffStep = !tmRule && modeOf(cfg) === 'reps' && backoffStepOf(cfg, st.unit) ? step : 0
  // Or at a share of the top set (backoff.js backoffPctOf), with reps of their own when the plan
  // names them and no rule decided every row's reps. The share lands on what the gym can load
  // (dropGrid, as warm-ups and drop sets do), never on a tenth nobody can put on the bar.
  const backoffPct = backoffStep ? backoffPctOf(cfg) : 0
  const backoffReps = backoffPct && !Array.isArray(plan.rowReps) ? backoffRepsOf(cfg) : 0
  // Warm-ups carried from the last session ("Your last session") are final: they go in front
  // AFTER the prescription, back-off and intensifier steps, none of which may rewrite them.
  const warmCarry = carriedWarmups(st, cfg, routine, noProg)
  // A generated or saved warm-up block (lib/warmup-ramp.js) is built last too, from the weight the
  // first work set really opens at, on the active gym's plates and dumbbells.
  const block = !warmCarry && ['auto', 'own'].includes(warmupSource(st, cfg).kind)
  const buildOpts = { step: ramp, rid: routine?.id, useTarget: policyKind === 'off' && !fromLast, planReps, fromLast }
  // Bands that go up start the reps again from the bottom (history.js seedBands): the heavier band
  // is this session's progress, not one rep more on top of it.
  const climbReps = plan.reps != null ? bandClimbReps(st, rowCfg, buildOpts) : 0
  if (climbReps) plan = { ...plan, reps: climbReps, rowReps: undefined, why: undefined }
  // On the gym's own bells or stack: history or the confirmed weight may hold a load this rack lacks.
  const owned = modeOf(cfg) === 'reps' ? ownedWeightsFor(st, cfg) : null
  const built = rowsOnOwned(applyPrescription(buildSets(st, warmCarry || block ? { ...rowCfg, warmupSets: 0 } : rowCfg, buildOpts), plan, ramp, barFloor(st, cfg.id), isAssisted(cfg)), owned)
  const stepped = withAmrap(backoffStep ? applyBackoff(built, backoffStep, backoffPct, backoffPct ? dropGrid(st, cfg) : null) : built, plan.rowAmrap)
  const rows = backoffReps ? applyBackoffReps(stepped, backoffReps) : stepped
  const shaped = applyIntensifierPlan(rows, cfg, dropGrid(st, cfg))
  const sets = warmCarry ? withCarriedWarmups(shaped, warmCarry, modeOf(cfg), cfg, ramp, barFloor(st, cfg.id))
    : block ? withWarmupBlock(st, cfg, shaped, { grid: dropGrid(st, cfg), floor: barFloor(st, cfg.id), unit: st.unit })
      : shaped
  // `preType` is the routine editor's memory of the slot before a routine type (lib/circuit.js), not a target.
  const { preType: _preType, ...target } = cfg
  // Stamped on the session, so the meaning it was logged with stays with it (dumbbells.js).
  if (meaning !== 'as') target.dbLoad = meaning
  // The target says what the rows open at, so it sits on the same rack (rowsOnOwned above).
  if (owned && plan.weight > 0) plan = { ...plan, weight: ownedFloor(owned, plan.weight) }
  if (plan.weight != null) target.weight = plan.weight
  if (plan.reps != null) target.reps = plan.reps
  if (plan.sec != null) target.sec = plan.sec
  if (plan.sets != null) target.sets = plan.sets
  // Triple progression's per-set aim (progression.js readSession grades by it). Only a session
  // whose prescription set it carries one: a config that picked one up from a copied target
  // must not have a later session graded against an old day's aims.
  if (Array.isArray(plan.rowReps)) target.rowReps = plan.rowReps
  // Back-off sets at reps of their own: each work row's aim, the top set's first.
  else if (backoffReps) target.rowReps = rows.filter(s => !isWarmupRow(s)).map(s => Number(s.r) || 0)
  else delete target.rowReps
  // The step the back-off sets were built with, kept on the session so reading it back
  // (progression.js readSession) holds each set to its own weight even after the plan changes.
  // A % back-off session stamps its share instead: an app that knows only the step then reads its
  // rows against the plain target, not against a step-down they were never built from.
  if (backoffStep && !backoffPct) target.backoffStep = backoffStep
  else delete target.backoffStep
  if (backoffPct) target.backoffPct = backoffPct
  // A training-max rule's TM, the unit it is in, its 5/3/1 week or phase and each row's weight
  // (lib/training-max.ts): the next session reads on from them. Cleared otherwise, so a target
  // that picked them up from a copied config never reads as a stamped session.
  if (tmRule) { target.tm = plan.tm; target.tmU = st.unit === 'lb' ? 'lb' : 'kg' } else { delete target.tm; delete target.tmU }
  if (tmRule && Number.isInteger(plan.wk)) target.wk = plan.wk
  else delete target.wk
  if (tmRule && (plan.ph === 'acc' || plan.ph === 'int')) target.ph = plan.ph
  else delete target.ph
  if ((tmRule && Array.isArray(plan.rowWeights)) || backoffPct) target.rowWeights = rows.filter(s => !isWarmupRow(s)).map(s => Number(s.w) || 0)
  else delete target.rowWeights
  // Undulating's day (progression.js DUP_DAYS): the next session reads it to pick the day after.
  if (Number.isInteger(plan.dup)) target.dup = plan.dup
  else delete target.dup
  // Shorter rests (density): the rest this session runs on, which the next one steps down from.
  // "No timer" on the exercise stays no timer.
  if (plan.rest > 0 && !target.restOff) target.restSec = plan.rest
  // Rows that opened at last session's reps rather than the plan's ("Your last session", and no
  // policy that decided reps), so the workout card can say where the number came from. Written
  // only when true, and never saved with the finished workout.
  // An exercise with progression off that opened at last time's numbers (fromLast) says so too.
  const carried = !planReps && (plan.kind !== 'off' || fromLast) && plan.reps == null && modeOf(cfg) === 'reps'
    && stepped.some(s => !isWarmupRow(s) && s.r !== cfg.reps)
  // `planned` is what the routine asked for, kept apart from the target the prescription moved,
  // so the next session can tell an edited plan from a progressed one (nextPrescription).
  return { target, plan, sets, planned: plannedOf(cfg), ...(carried ? { carried: true } : {}), ...(slot?.deload || cycle ? { deload: true } : {}) }
}

// A training-max rule's AMRAP rows (5/3/1's last set of weeks 1 to 3): taken to failure, at least
// the reps they ask for. `amrap` is one flag per work row in order; a logged row is kept.
function withAmrap(rows, amrap) {
  if (!Array.isArray(amrap) || !amrap.some(Boolean)) return rows
  let k = -1
  return rows.map(s => {
    if (isWarmupRow(s)) return s
    k++
    return amrap[k] && !s.done ? { ...s, failure: true } : s
  })
}

// An exercise with a weight unit of its own (#657, lib/ex-unit.js) is built in that unit: on the
// state as it sees it, so the progression's step, the warm-up ramp, the plates and a programme's
// %1RM land on that unit's grid. What comes out is stored back in the profile's unit, the
// numbers of the config it was built from kept as they were.
function inExUnit(stored, cfg, build) {
  const id = cfg?.id
  if (!exConverted(stored, id)) return build(stored, cfg)
  const out = build(exView(stored, id), viewTarget(stored, id, cfg))
  return {
    ...out,
    target: storedTarget(stored, id, out.target, cfg),
    ...(out.planned ? { planned: storedTarget(stored, id, out.planned, plannedOf(cfg)) } : {}),
    sets: (out.sets || []).map(s => storedRow(stored, id, s)),
  }
}

/**
 * The prescription a programme's target makes of the policy's (buildPlannedEntry). A %1RM with an
 * estimate to take it from sets the weight; without one (a first session, a body-weight lift) the
 * policy's weight stands. A deload week without a %1RM takes the policy's weight down by the
 * deload factor. The reps and sets are left to the routine, the RPE rides along to be shown.
 */
export function programmePlan(st, cfg, plan, slot, step) {
  const reps = modeOf(cfg) === 'reps' && !isBw(cfg) && !isAssisted(cfg)
  const owned = reps ? ownedWeightsFor(st, cfg) : null
  const as = dbLoadOf(cfg.dbLoad) || dbLoadOf(st?.dbLoad?.[cfg.id]) || undefined
  let weight = reps && slot.pct != null ? pctWeight(st, cfg.id, slot.pct, { step, owned, floor: barFloor(st, cfg.id), as }) : null
  if (weight == null && slot.deload && reps) {
    const base = plan.weight ?? cfg.weight
    if (base > 0) weight = deloadTo(base, step, DELOAD_FACTOR)
  }
  const why = [slot.pct != null && weight != null ? 'Week {0} of {1}: {2}% of your best 1RM' : slot.deload ? 'Week {0} of {1}: deload week' : 'Week {0} of {1}',
    slot.week, slot.weeks, slot.pct]
  return {
    policy: plan.policy, kind: 'programme', why,
    // Without a weight of its own the policy's stands, so the weight still moves as it would have.
    ...(weight != null ? { weight } : plan.weight != null ? { weight: plan.weight } : {}),
    prog: { week: slot.week, weeks: slot.weeks, ...(slot.pct != null ? { pct: slot.pct } : {}), ...(slot.rpe != null ? { rpe: slot.rpe } : {}), ...(slot.deload ? { deload: true } : {}) },
  }
}

/**
 * What an exercise's settings sheet opens with in a running session: the entry's target with the
 * sets and reps (the range, the seconds) its routine planned put back in place of today's.
 *
 * The sheet edits the plan. Today's target is the prescription, and a double-progression aim, a
 * bodyweight climb or a set the rep ceiling added has moved it off the plan. Opened at those
 * numbers, a save that changed nothing stamped them as the plan, and the next build read that as
 * an edit: "Plan changed", the raise undone within the session, the climb started again the next
 * time (#275). The weight stays today's, the one on the bar. An entry built before plans were
 * stamped has only its target.
 */
export function plannedConfigOf(entry) {
  const out = { ...(entry?.target || {}) }
  const planned = entry?.planned
  if (!planned) return out
  for (const key of ['sets', 'reps', 'repsMin', 'sec']) {
    if (planned[key] != null) out[key] = planned[key]
    // A plan with no range has no bottom to keep.
    else if (key === 'repsMin') delete out.repsMin
  }
  // The training max the plan named, not the one the session ran on (a cycle may have raised it);
  // none when the plan named none and the TM is the session's own stamp. The week, the phase and
  // the row weights are the session's own.
  const stamped = out.wk != null || out.ph != null
  if (planned.tm != null) {
    out.tm = planned.tm
    if (planned.tmU) out.tmU = planned.tmU
    else delete out.tmU
  } else if (stamped) { delete out.tm; delete out.tmU }
  delete out.wk
  delete out.ph
  delete out.rowWeights
  return out
}

/**
 * Whether an entry is rebuilt the way an excluded routine builds its exercises: at the routine's
 * own numbers, with no prescription (buildPlannedEntry's `noProg`).
 *
 * `entry.noProg` comes from two places. A deload or rehab routine freezes it onto every exercise
 * it starts, and those are built without a prescription. An exercise's ⋯ menu sets it by hand for
 * one session, and that only stops the session from counting: its rows stay at the prescription.
 * Read as the first kind, a hand-set flag made a rebuild (Progression settings saved, a swap) drop
 * today's 102.5 to the routine's own 60, and its Undo then let those 60 count as progress. So only
 * an entry whose routine is itself kept out is built that way.
 */
export const builtOutOfProgression = (entry, routine) => entry?.noProg === true && routine?.excludeFromProgression === true

/**
 * An exercise added to or swapped into a running session, beside `slot`. A planned slot builds
 * it the way its routine would; freestyle reproduces what you did last time, so swapping barbell
 * for dumbbell bench does not start you at an empty bar. Read from before the session's day when
 * it is logged into the past (sessionHistory).
 */
export function buildSessionEntry(st, id, cfg, routine, slot) {
  const full = { ...cfg, id }
  const past = sessionHistory(st)
  if (routine) return buildPlannedEntry(past, full, routine, { noProg: builtOutOfProgression(slot, routine) })
  return inExUnit(st, full, v => freestyleEntry(v, id, viewTarget(st, id, cfg)))
}

function freestyleEntry(st, id, cfg) {
  const full = { ...cfg, id }
  const past = sessionHistory(st)
  // Freestyle stamps the meaning of a dumbbell weight and reads last time in it, the way
  // buildPlannedEntry does for a planned exercise (lib/dumbbells.js).
  const step = modeOf(full) === 'reps' ? (ownedWeightsFor(st, full) || weightIncrement(full, st.unit)) : defaultIncrement(id, st.unit)
  const block = ['auto', 'own'].includes(warmupSource(st, full).kind)
  const owned = modeOf(full) === 'reps' ? ownedWeightsFor(st, full) : null
  const rows = applyIntensifierPlan(rowsOnOwned(buildSets(historyAs(past, id, dbLoadFor(st, full)), block ? { ...full, warmupSets: 0 } : full, { step, preferLast: true }), owned), full, dropGrid(st, full))
  const sets = block ? withWarmupBlock(st, full, rows, { grid: dropGrid(st, full), floor: barFloor(st, id), unit: st.unit }) : rows
  return { target: withMeaning(st, cfg, id), plan: null, sets }
}

// Returns a bare array of session entries. "Excluded from progression" is per-entry now
// (`entry.noProg`, written only when true) rather than a wrapper flag — a rehab routine merged
// into real work must exclude only its own exercises. The merge helper (lib/session-merge.js)
// stamps `entry.rid`, so the single-routine and combined paths share this builder unchanged; it
// only reads the routine's id, to start each exercise from that routine's own history (#216).
export function buildSessionEntries(st, r) {
  // The prescription is applied as the session is built, so you walk up to the bar with the
  // right weight already on the screen instead of being told about it afterwards.
  const noProg = r?.excludeFromProgression === true
  const entries = (r ? r.ex : []).map(cfg => {
    const { deload, ...built } = buildPlannedEntry(st, cfg, r, { noProg })
    // A programme's deload week stays out of progression, as a deload routine does.
    return { id: cfg.id, sg: cfg.sg, ...built, ...(noProg || deload ? { noProg: true } : {}) }
  })
  // The rows a coach or planner set for this routine on this day (#972, lib/session-targets.js),
  // in place of the prescription's; the routine and its targets stay what they built.
  return withSessionTarget(st, r, entries, st?.active?.d || todayISO(), TARGET_HELPERS)
}
const TARGET_HELPERS = { modeOf, isPerSide }

/**
 * Where the weight on a routine's exercise line (Plan → a routine, the Today widget) comes from.
 * 'next', the default: the weight the next session will open at, read off buildPlannedEntry, the
 * same call Start makes (as the finish summary's "Next" is, finish-compare.js). 'last': the
 * working weight of the last counting session. 'plan': the slot's own weight, as the line read
 * before; it is also what every other source falls back to.
 */
export const PLAN_LINE_FROM = 'next'

// Where 0 is a weight of its own, as progression reads it (progression.ts climbsReps): a bodyweight
// lift with no belt, work whose equipment is no load (an ab wheel), and an assistance machine down
// to no help. On a loaded implement 0 is a weight nobody typed in.
const zeroIsWeight = cfg => isBw(cfg) || !isLoadedEq(cfg.id) || isAssisted(cfg)

// The working weight of a list of work rows: the heaviest, or on an assistance machine the
// lightest, since less help is the harder set. A 0 counts where it is a weight of its own
// (zeroIsWeight); on any other lift it is a row with no load. null when no row has a weight.
const topWeightOf = (cfg, rows) => {
  const assisted = isAssisted(cfg)
  const zero = zeroIsWeight(cfg)
  // (an empty weight is no weight, not 0: Number(null) is 0, a machine's "no help")
  const ws = (rows || []).filter(s => s && !isWarmupRow(s) && s.w != null && s.w !== '').map(s => Number(s.w))
    .filter(w => Number.isFinite(w) && (zero ? w >= 0 : w > 0))
  return ws.length ? (assisted ? Math.min(...ws) : Math.max(...ws)) : null
}

/**
 * A routine slot as its one-line summary shows it: the plan's sets and reps, with the weight you
 * are working at now in place of the one the slot was created with.
 *
 * A slot's `weight` is only where the exercise started. Once it has history the progression
 * decides the weight, and the slot keeps the number it was saved with (progression.js: "a routine
 * whose weight nobody touched still carries the one it was created with"), so the line went on
 * reading the first session's 70 kg while Start opened at 80. The weight here is the one Start
 * would put on the bar, so the plan cannot show a number the workout won't.
 *
 * Only the weight changes, and only for a lift with a load: the sets and reps stay the plan's,
 * a pyramid keeps its per-set weights, and a deload routine (which opens at its own numbers) is
 * left alone. Anything the builder cannot read keeps the slot as it is. In the profile's unit,
 * like the slot, so it goes through viewTarget as before.
 */
export function planLineTarget(stored, cfg, routine, from = PLAN_LINE_FROM) {
  if (!cfg || from === 'plan' || modeOf(cfg) !== 'reps') return cfg
  if (routine?.excludeFromProgression === true) return cfg
  if (Array.isArray(cfg.pyramid) && cfg.pyramid.length) return cfg
  let weight = null
  try {
    if (from === 'last') {
      // Read in what a dumbbell weight means for this exercise now, as the progression reads it
      // (lib/dumbbells.js): last time's "40 total" is 20 a hand once the exercise counts per bell.
      weight = topWeightOf(cfg, lastEntryFor(historyAs(stored, cfg.id, dbLoadFor(stored, cfg)), cfg.id, routine?.id)?.sets)
    } else {
      const built = buildPlannedEntry(stored, cfg, routine)
      // The rows Start puts on the screen: the prescription's, or the ones a coach or planner set
      // for this routine today (lib/session-targets.js), which buildSessionEntries lays over them
      // by the exercise's place in the routine.
      let sets = built?.sets
      const at = Array.isArray(routine?.ex) ? routine.ex.indexOf(cfg) : -1
      if (at >= 0) {
        const one = []
        one[at] = built
        sets = withSessionTarget(stored, routine, one, stored?.active?.d || todayISO(), TARGET_HELPERS)[at]?.sets || sets
      }
      weight = topWeightOf(cfg, sets)
      // Rows with no weight on them (nothing typed yet) fall back to the target's.
      if (weight == null && Number.isFinite(Number(built?.target?.weight))) weight = Number(built.target.weight)
    }
  } catch { return cfg }
  if (weight == null || weight === cfg.weight) return cfg
  // 0 is shown only where it is a weight of its own: an assistance machine down to no help, or a
  // dip that last carried a belt and is done without one now.
  return weight > 0 || (weight === 0 && zeroIsWeight(cfg) && cfg.weight > 0) ? { ...cfg, weight } : cfg
}
