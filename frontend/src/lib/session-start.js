// How a session's exercise entries are built from a routine. Shared by the live start and by
// "log a past workout", which is the same screen pointed at another day — both must walk up
// to identical entries, or the two paths drift apart the first time a prescription rule changes.
// Imports both history.js and progression.js (which itself imports history.js); nothing in
// either imports this file, so there is no cycle.
import { buildSets, applyIntensifierPlan, modeOf, barFloor, isBw, isPerSide, lastEntryFor, insertWarmupRow, bandClimbReps } from './history.ts'
import { isWarmupRow, isSideSet, makeSideSet, syncSideAggregate } from './workout-model.ts'
import { nextPrescription, applyPrescription, defaultIncrement, weightIncrement, plannedOf, deloadTo, DELOAD_FACTOR, sessionsFor, profileRule } from './progression.ts'
import { dropGrid } from './plates.ts'
import { backoffStepOf, applyBackoff, backoffPctOf, backoffRepsOf, applyBackoffReps } from './backoff.js'
import { dbLoadFor, dbLoadOf, historyAs, ownedFloor, ownedWeightsFor, rowsOnOwned, movedOnOwned, withMeaning } from './dumbbells.ts'
import { isAssisted } from './exercises.ts'
import { sessionHistory } from './backfill.js'
import { programmeSlot, pctWeight, programmeStatus } from './programmes.js'
import { isDeloadDay, deloadSets } from './deload-cycle.js'
import { todayISO } from './format.ts'
import { emomSets } from './circuit.js'
import { exConverted, exView, viewTarget, storedTarget, storedRow } from './ex-unit.js'
import { warmupSource, warmupModeOf, withWarmupBlock } from './warmup-ramp.js'
import { targetsFor, withSessionTarget } from './session-targets.js'
import { isTmPolicy } from './training-max.ts'
import { dayEditOf, routineOnDay } from './day-edit.ts'
import { PLAN_NUMBERS, dayDiff, dayMark, dayPlanOf, ownSlotIndexes } from './day-entry.ts'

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
  // the full work weight; carrying that in front of today's work row would do it twice. Rest-pause on
  // the last set only (`on: 'last'`, 1.4.8) stays off too: the session it would carry from may be
  // one of those, from before the slot was switched. Its planned and generated warm-ups still come.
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
 * `own` is given when `cfg` was edited for one day only (lib/day-edit.ts): the routine's slot it
 * was edited from, or null for an exercise that is there for the day only. What the day changed
 * then opens exactly as typed, and what it left alone as the routine would open it.
 */
export function buildPlannedEntry(stored, cfg, routine, { noProg = false, own } = {}) {
  cfg = onEmom(cfg, routine)
  // The routine's own slot is counted in the routine as saved, not in a group edited for the day.
  if (own) own = onEmom(own, (stored?.routines || []).find(r => r.id === routine?.id) || routine)
  if (own === undefined) return inExUnit(stored, cfg, null, (st, c) => planEntry(st, c, routine, { noProg }))
  const { typed, changed } = dayDiff(own, cfg, routine, profileRule(stored))
  // Nothing about its numbers changed: the routine's own exercise, built as on any other day.
  if (own && !changed) return inExUnit(stored, cfg, null, (st, c) => planEntry(st, c, routine, { noProg }))
  return inExUnit(stored, cfg, own, (st, c, o) => planEntry(st, c, routine, { noProg, own: o, typed }))
}

// In an EMOM the clock decides how many sets each exercise gets (lib/circuit.js), so they are counted
// from the group as it is now: a routine saved with the first one's sets on every exercise, or
// reordered since, would ask for a set that never comes up, and the session would read as missed.
function onEmom(cfg, routine) {
  const sets = Array.isArray(cfg?.pyramid) && cfg.pyramid.length ? null : emomSets(routine?.ex, cfg, modeOf)
  if (sets == null) return cfg
  // Triple progression's ceiling too: a set added on top would have no interval either.
  const over = cfg.setsMax > sets
  return sets === cfg.sets && !over ? cfg : { ...cfg, sets, ...(over ? { setsMax: sets } : {}) }
}

// What the prescription is asked about on an edited day: the routine's own numbers, so it answers
// what is due as if nothing had been changed. An exercise done another way that day is asked about
// as it is (`cfg`).
function askedOf(cfg, own, typed) {
  if (!own || typed.rule) return cfg
  const out = { ...cfg }
  for (const k of PLAN_NUMBERS) { if (own[k] != null) out[k] = own[k]; else delete out[k] }
  return out
}

// Today's aim inside the reps (or seconds) the day asks for: the due one where the day gives a
// range it fits in, else the day's own number.
const aimIn = (due, lo, hi) => (lo > 0 && lo < hi ? Math.min(hi, Math.max(lo, due > 0 ? due : lo)) : hi)

// The prescription with what the day typed over it. Its reason goes with the first number that is
// not its own any more.
function planAsTyped(plan, cfg, typed) {
  const out = { ...plan }
  const n = Math.max(1, Math.round(Number(cfg.sets)) || 1)
  const fit = xs => (Array.isArray(xs) && xs.length ? Array.from({ length: n }, (_, i) => xs[Math.min(i, xs.length - 1)]) : undefined)
  if (typed.sets) {
    out.sets = n
    for (const k of ['rowReps', 'rowWeights', 'rowAmrap']) if (out[k]) out[k] = fit(out[k])
  }
  if (typed.weight) { out.weight = Number(cfg.weight) || 0; delete out.rowWeights }
  if (typed.reps && cfg.reps > 0) {
    out.reps = aimIn(plan.reps, cfg.repsMin, cfg.reps)
    delete out.rowReps
    delete out.rowAmrap
    delete out.dup
  }
  if (typed.sec && cfg.sec > 0) out.sec = aimIn(plan.sec, cfg.secMin, cfg.sec)
  if (typed.rest) delete out.rest
  if (typed.weight || typed.reps || typed.sec || (typed.sets && plan.sets != null)) {
    delete out.why
    delete out.next
    if (out.kind !== 'off' && out.kind !== 'first' && out.kind !== 'programme') out.kind = 'hold'
  }
  // Which of today's numbers the day set, for who explains where a number came from (the MCP).
  out.typed = ['weight', 'reps', 'sets', 'sec'].filter(k => typed[k])
  return out
}

// The work rows at the numbers the day typed: last, so no rack, floor or carried load moves them.
function rowsAsTyped(rows, cfg, plan, typed) {
  const mode = modeOf(cfg)
  if (mode === 'cardio' || (Array.isArray(cfg.pyramid) && cfg.pyramid.length)) return rows
  const w = typed.weight ? Number(cfg.weight) || 0 : null
  const reps = mode === 'reps' && typed.reps && plan.reps > 0 ? plan.reps : null
  const sec = mode === 'time' && typed.sec && plan.sec > 0 ? plan.sec : null
  return rows.map(row => {
    if (isWarmupRow(row)) return row
    if (isSideSet(row)) {
      const fresh = reps != null ? makeSideSet({ w: 0, r: reps, done: false }) : row
      const side = k => ({ ...row.sides[k], ...(w != null ? { w } : {}), r: fresh.sides[k].r })
      return syncSideAggregate({ ...row, sides: { L: side('L'), R: side('R') } })
    }
    return { ...row, ...(w != null ? { w } : {}), ...(reps != null ? { r: reps } : {}), ...(sec != null ? { sec } : {}) }
  })
}

function planEntry(stored, cfg, routine, { noProg = false, own = null, typed = null } = {}) {
  // What a dumbbell weight means for this exercise today (lib/dumbbells.js): the history it
  // progresses from is read in that meaning, so a switch from "40 total" to per bell opens at
  // 20, not at 40 a hand. Only a switch between the two explicit meanings converts anything.
  const meaning = dbLoadFor(stored, cfg)
  const st = historyAs(stored, cfg.id, meaning)
  // `plan` is kept on the entry purely so the workout can explain the number it chose.
  let plan = noProg ? { policy: 'off', kind: 'off' } : nextPrescription(st, typed ? askedOf(cfg, own, typed) : cfg, routine)
  if (typed?.mode) plan = { policy: 'off', kind: 'off' }
  // The warm-up ramp and the prescription snap to the exercise's own increment (1.25 kg
  // plates exist), not the unit default; a timed exercise's `inc` is seconds, so it keeps the
  // default for its optional load.
  const step = modeOf(cfg) === 'reps' ? weightIncrement(cfg, st.unit) : defaultIncrement(cfg.id, st.unit)
  // A running programme's target for this exercise this week (lib/programmes.js) replaces the
  // policy's prescription: the weight from the %1RM, the reps from the routine, so neither the
  // policy nor "Your last session" moves numbers the programme set.
  // A training-max rule (lib/training-max.ts) runs its own percentages: a programme's %1RM and a
  // deload week of your own leave it alone, as its fourth week is the deload already.
  // Reps or a weight typed in for the day are not the rule's any more.
  const tmRule = isTmPolicy(plan.policy) && plan.tm > 0 && !(typed && (typed.weight || typed.reps))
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
  const policyKind = plan.kind
  if (slot) plan = programmePlan(st, cfg, plan, slot, step)
  if (typed) plan = planAsTyped(plan, cfg, typed)
  const rowCfg = cycle || (tmRule && plan.sets > 0) ? { ...cfg, sets: plan.sets } : cfg
  const planReps = !startsFromLast(st) || plan.kind === 'programme' || !!typed?.reps
  const fromLast = !noProg && policyKind === 'off' && !slot && startsFromLast(st)
    && !(typed && (typed.rule || !['reps', 'time'].includes(modeOf(cfg))))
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
  if (climbReps && !typed?.reps) plan = { ...plan, reps: climbReps, rowReps: undefined, why: undefined }
  // On the gym's own bells or stack: history or the confirmed weight may hold a load this rack lacks.
  const owned = modeOf(cfg) === 'reps' ? ownedWeightsFor(st, cfg) : null
  // Typed numbers are applied whatever the rule had to say, so the warm-ups ramp to them too.
  const applied = typed ? { ...plan, kind: 'hold' } : plan
  // The routine's own weight, with nothing progressing it, opens as it was saved (#2197): a list that
  // stops short of it is a list to finish, not a reason to go back to the old weight. With gyms to
  // tell apart it may be the other gym's, and moves onto this one's bells.
  const planWeights = buildOpts.useTarget && !((stored?.equipProfiles || []).length > 1) ? [cfg.weight, ...(Array.isArray(cfg.pyramidWeight) ? cfg.pyramidWeight : [])].map(Number).filter(w => w > 0) : []
  const planRows = applyPrescription(buildSets(st, warmCarry || block ? { ...rowCfg, warmupSets: 0 } : rowCfg, buildOpts), applied, ramp, barFloor(st, cfg.id), isAssisted(cfg))
  const onRack = rowsOnOwned(planRows, owned, planWeights)
  const racked = !typed?.weight && movedOnOwned(planRows, onRack)
  const built = typed ? rowsAsTyped(onRack, cfg, plan, typed) : onRack
  const stepped = withAmrap(backoffStep ? applyBackoff(built, backoffStep, backoffPct, backoffPct ? dropGrid(st, cfg) : null, dropGrid(st, cfg)) : built, plan.rowAmrap)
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
  if (owned && plan.weight > 0 && !typed?.weight) plan = { ...plan, weight: ownedFloor(owned, plan.weight) }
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
  // On an edited day it stays the routine's: the plan was not edited (lib/day-entry.ts).
  return { target, plan, sets, planned: plannedOf(own || cfg), ...(carried ? { carried: true } : {}), ...(racked ? { racked: true } : {}), ...(slot?.deload || cycle ? { deload: true } : {}) }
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
function inExUnit(stored, cfg, own, build) {
  const id = cfg?.id
  if (!exConverted(stored, id)) return build(stored, cfg, own)
  const out = build(exView(stored, id), viewTarget(stored, id, cfg), own ? viewTarget(stored, id, own) : null)
  return {
    ...out,
    target: storedTarget(stored, id, out.target, cfg),
    ...(out.planned ? { planned: storedTarget(stored, id, out.planned, plannedOf(own || cfg)) } : {}),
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
  const planned = dayPlanOf(entry)
  if (!planned) return out
  for (const key of ['sets', 'reps', 'repsMin', 'sec', 'secMin']) {
    if (planned[key] != null) out[key] = planned[key]
    // A plan with no range has no bottom to keep.
    else if (key === 'repsMin' || key === 'secMin') delete out[key]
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
  return inExUnit(st, full, null, v => freestyleEntry(v, id, viewTarget(st, id, cfg)))
}

function freestyleEntry(st, id, cfg) {
  const full = { ...cfg, id }
  const past = sessionHistory(st)
  // Freestyle stamps the meaning of a dumbbell weight and reads last time in it, the way
  // buildPlannedEntry does for a planned exercise (lib/dumbbells.js).
  const step = modeOf(full) === 'reps' ? (ownedWeightsFor(st, full) || weightIncrement(full, st.unit)) : defaultIncrement(id, st.unit)
  const block = ['auto', 'own'].includes(warmupSource(st, full).kind)
  const owned = modeOf(full) === 'reps' ? ownedWeightsFor(st, full) : null
  const last = buildSets(historyAs(past, id, dbLoadFor(st, full)), block ? { ...full, warmupSets: 0 } : full, { step, preferLast: true })
  const onRack = rowsOnOwned(last, owned)
  const rows = applyIntensifierPlan(onRack, full, dropGrid(st, full))
  const sets = block ? withWarmupBlock(st, full, rows, { grid: dropGrid(st, full), floor: barFloor(st, id), unit: st.unit }) : rows
  return { target: withMeaning(st, cfg, id), plan: null, sets, ...(movedOnOwned(last, onRack) ? { racked: true } : {}) }
}

// Returns a bare array of session entries. "Excluded from progression" is per-entry now
// (`entry.noProg`, written only when true) rather than a wrapper flag — a rehab routine merged
// into real work must exclude only its own exercises. The merge helper (lib/session-merge.js)
// stamps `entry.rid`, so the single-routine and combined paths share this builder unchanged; it
// only reads the routine's id, to start each exercise from that routine's own history (#216).
//
// `day` (an ISO date): the date it starts on, so a routine edited for that date only
// (lib/day-edit.ts) builds that day's exercises, held against the routine's own (day-entry.ts).
/**
 * @param {any} st
 * @param {any} r
 * @param {{ day?: string | null }} [opts]
 */
export function buildSessionEntries(st, r, { day = null } = {}) {
  const edit = r && day ? dayEditOf(st, day, r.id) : null
  const own = edit ? ownSlotIndexes(r.ex, edit.ex) : null
  const saved = r
  if (edit) r = routineOnDay(st, r, day)
  // The prescription is applied as the session is built, so you walk up to the bar with the
  // right weight already on the screen instead of being told about it afterwards.
  const noProg = r?.excludeFromProgression === true
  const entries = (r ? r.ex : []).map((cfg, i) => {
    const base = own ? saved.ex[own[i]] || null : undefined
    const { deload, ...built } = buildPlannedEntry(st, cfg, r, { noProg, own: base })
    if (edit) {
      // An EMOM's sets as each group shares them out: taking an exercise out changes the others' too.
      const [was, is] = [base && onEmom(base, saved), onEmom(cfg, r)]
      built.dayEdit = dayMark(edit.at, dayDiff(was, is, r, profileRule(st)), was, is)
    }
    // A programme's deload week stays out of progression, as a deload routine does. `deload` says why,
    // so the statistics still count it once the switch or the deload weeks changed (#2326).
    return { id: cfg.id, sg: cfg.sg, ...built, ...(noProg || deload ? { noProg: true, deload: true } : {}) }
  })
  // The rows a coach or planner set for this routine on this day (#972, lib/session-targets.js),
  // in place of the prescription's; the routine and its targets stay what they built.
  const iso = st?.active?.d || todayISO()
  const targeted = withSessionTarget(st, r, entries, iso, TARGET_HELPERS)
  if (!edit || targeted === entries) return targeted
  // Numbers the lifter typed for the day after those rows were set are the last word on them.
  const setAt = targetsFor(st, r.id, iso)[0]?._ts || 0
  return targeted.map((e, i) => (entries[i].dayEdit?.plan && edit.at > setAt ? entries[i] : e))
}
const TARGET_HELPERS = { modeOf, isPerSide }

/**
 * A routine's slots for a line that says what is coming up (Plan, the Today widget, the printed plan):
 * the sets and reps as planned, the weight the one Start opens at. A slot keeps the weight it was
 * made with; what is on the bar weeks later comes from the progression (#1985). Read from the entries
 * Start itself builds, so the two cannot disagree. Display only: never written back or shared.
 * Pyramids, training-max rules (their own numbers are on the line), timed holds, cardio and a routine
 * kept out of progression stay as they are. `day`: the date, for a routine edited for that day only.
 */
export function comingUpSlots(S, r, day = null) {
  const slots = routineOnDay(S, r, day)?.ex || []
  if (r?.excludeFromProgression === true) return slots
  let entries
  try { entries = buildSessionEntries({ ...S, active: day ? { d: day } : null }, r, { day }) } catch { return slots }
  return slots.map((cfg, i) => {
    if (modeOf(cfg) !== 'reps' || (Array.isArray(cfg.pyramid) && cfg.pyramid.length) || isTmPolicy(cfg.prog) || entries[i]?.target?.tm != null) return cfg
    const work = (entries[i]?.sets || []).filter(s => !isWarmupRow(s)).map(s => Number(s.w) || 0)
    const w = work.find(x => x > 0) || 0
    // No weight on any row is a real answer for a dip without the belt or a machine without its help;
    // for a loaded lift it only means nobody typed one yet.
    if (!work.length || w === (cfg.weight || 0) || (!w && !isBw(cfg) && !isAssisted(cfg))) return cfg
    return { ...cfg, weight: w }
  })
}
