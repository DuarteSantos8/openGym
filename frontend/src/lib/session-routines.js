import { uid } from './format.ts'
import { modeOf, defaultConfig, isPerSide, entryRoutineId, setsFromRows } from './history.ts'
import { isSideSet, isWarmupRow, hasCompletedWork, modeForEntry, dropsOf, activationReps } from './workout-model.ts'
import { dayPlanOf } from './day-entry.ts'

// A saved workout is evidence of what was logged, not a live routine. Copy only its flat
// exercise setup on this explicit action; finishing a workout never calls this helper.
const sessionEntries = session => Array.isArray(session?.entries) ? session.entries : []

function groupIds(ex) {
  const next = ex.map(entry => ({ ...entry }))
  let i = 0
  while (i < next.length) {
    const raw = next[i].sg
    if (raw == null || raw === '') { delete next[i].sg; i++; continue }
    const start = i
    while (i + 1 < next.length && next[i + 1].sg === raw) i++
    const end = i
    if (end === start) delete next[start].sg
    else {
      const mapped = `sg-${uid()}`
      for (let j = start; j <= end; j++) next[j].sg = mapped
    }
    i++
  }
  return next
}

const scalarGroup = value => {
  if (typeof value !== 'string' && typeof value !== 'number') return null
  const text = String(value)
  return text ? text : null
}

const finite = value => Number.isFinite(Number(value)) ? Number(value) : null
const positive = value => {
  const n = finite(value)
  return n != null && n > 0 ? n : null
}

// A flat per-side routine stores the total across both limbs. makeSideSet() then splits that
// total into two equal planned sides, so an odd/asymmetric logged total is rounded to the nearest
// representable even total. The copy keeps the target when only one limb was completed: a flat
// routine cannot encode partial completion or two different side prescriptions.
function perSideReps(row, target) {
  if (!isSideSet(row)) return positive(row?.r)
  const done = ['L', 'R'].filter(key => row.sides[key]?.done === true)
  if (done.length === 1) return evenTotal(target?.reps) ?? evenTotal(row.sides[done[0]]?.r)
  if (done.length < 2) return null
  return evenTotal(done.reduce((total, key) => total + (positive(row.sides[key]?.r) || 0), 0))
}

function evenTotal(value) {
  const n = positive(value)
  return n == null ? null : Math.max(2, 2 * Math.round(n / 2))
}

function perSideWeight(row) {
  if (!isSideSet(row)) return finite(row?.w)
  const done = ['L', 'R'].filter(key => row.sides[key]?.done === true)
  const weights = done.map(key => finite(row.sides[key]?.w)).filter(value => value != null)
  return weights.length ? Math.max(...weights) : null
}

// The half of a per-side row that carries the drops (a unilateral drop-set is logged per limb),
// or the row itself.
const dropSource = row => (isSideSet(row) ? [row.sides.L, row.sides.R].find(s => dropsOf(s).length) || row : row)

// A drop-set that was logged but never planned: a freestyle session, or a history imported from
// another app, where every drop sits on its set and no target says so. The copy plans what the
// rows show, so the routine opens with the drops already there instead of a set to fix by hand
// in every exercise. Drops on the last work set become a last-set-only drop-set, drops on every
// set an every-set one; the count is the last set's, and the step is the average drop it took,
// on the 5 % grid the routine editor steps in. Drops that skip the last set fit neither, and
// nothing is planned.
function loggedDropset(done) {
  const last = done.at(-1)
  if (!last) return null
  const src = dropSource(last)
  const drops = dropsOf(src)
  if (!drops.length) return null
  const chain = [src.w, ...drops.map(d => d.w)].map(Number)
  const steps = chain.slice(1).map((w, i) => chain[i] > 0 && w < chain[i] ? (1 - w / chain[i]) * 100 : null).filter(p => p != null)
  // Float noise trimmed first: 100 down to 92.5 is 7.4999… and would round to 5, not 10.
  const avg = steps.length ? Math.round(steps.reduce((a, b) => a + b, 0) / steps.length * 1e6) / 1e6 : null
  const pct = avg != null ? Math.min(90, Math.max(5, Math.round(avg / 5) * 5)) : 20
  const every = done.every(r => dropsOf(dropSource(r)).length)
  return { type: 'dropset', count: drops.length, pct, ...(every ? {} : { on: 'last' }) }
}

function copiedEntry(entry, source) {
  const rows = Array.isArray(entry?.sets) ? entry.sets : []
  const work = rows.filter(row => !isWarmupRow(row))
  // A saved entry can retain planned rows after an early finish. Match history.js lastEntryFor:
  // only a fully completed work row may seed the copied target. A partially checked per-side row
  // is still retained by buildCompletedWorkout, but its two-limb state cannot fit a flat routine.
  const done = work.filter(candidate => candidate?.done === true)
  const row = done.at(-1) || null
  const hasTarget = !!entry?.target && typeof entry.target === 'object'
  const target = hasTarget ? structuredClone(entry.target) : {}
  // Copy the mode that was logged, even if the catalogue's default has since changed (#678).
  const defaults = defaultConfig(entry?.id, modeForEntry(entry, modeOf({ ...target, id: entry?.id })))
  const cfg = { ...defaults, ...target, id: entry?.id, sets: Math.max(1, setsFromRows({ ...defaults, ...target }, work.length) || 1), warmupSets: rows.filter(isWarmupRow).length }
  const mode = modeOf(cfg)
  // An entry with no saved setup at all (an imported history) can only say it was per side
  // through its rows. Every done work set logged per side makes the copy per side, the way
  // lastLoggedShape starts an exercise picked from the library. With a setup, its flag decides:
  // a lift switched off per side is stored without it and must not get it back (#736).
  if (!hasTarget && mode === 'reps' && done.length && done.every(isSideSet)) cfg.side = true
  if (mode === 'time' && row) Object.assign(cfg, { sec: row.sec ?? cfg.sec, weight: row.w ?? cfg.weight ?? 0 })
  else if (mode === 'cardio' && row) Object.assign(cfg, { min: row.min ?? cfg.min, speed: row.speed ?? cfg.speed })
  else if (mode === 'reps') {
    // A planned session's intensifier comes with its target; the plan owns it (see below).
    if (!cfg.intensifier && !entry?.planned) {
      const drop = loggedDropset(done)
      if (drop) cfg.intensifier = drop
    }
    // A rest-pause row (#1252) holds its bursts in `r` too: the plan's reps are its activation set.
    const bursts = row ? (Number(row.r) || 0) - activationReps(row) : 0
    const reps = row && bursts > 0 ? (isPerSide(cfg) ? evenTotal(activationReps(row)) : positive(activationReps(row)))
      : row && isPerSide(cfg) ? perSideReps(row, cfg) : positive(row?.r)
    if (reps != null) cfg.reps = reps
    if (row) {
      const weight = perSideWeight(row)
      if (weight != null) cfg.weight = weight
    }
    if (isPerSide(cfg) && row == null) cfg.reps = evenTotal(cfg.reps) ?? cfg.reps
  }

  // A planned entry says what its routine asked for (`planned`, session-start.js), and the plan
  // owns a planned session's sets and reps. Today's target is the prescription and the rows are
  // what was done with it: a double-progression aim inside the range, a set the bodyweight
  // ceiling added, a bonus set, or reps carried over from last time. Copied as the new plan,
  // each of those reads as an edited plan on the copy's first session (nextPrescription):
  // "Plan changed", a range narrowed to the reps of one day, the climb started again. The copy
  // takes the plan's sets and reps instead, so it continues from where the source routine
  // stands. The weight is still the one lifted — history decides it either way.
  // A day edited on its own (day-entry.ts) is copied as it was trained that day.
  const own = dayPlanOf(entry)
  const planned = own && typeof own === 'object' ? own : null
  if (planned) {
    cfg.sets = Math.max(1, positive(planned.sets) || 1)
    if (mode === 'reps' && positive(planned.reps) != null) {
      cfg.reps = planned.reps
      // A plan with no range has no bottom to keep, whatever the target carried.
      if (positive(planned.repsMin) != null) cfg.repsMin = planned.repsMin
      else delete cfg.repsMin
    }
    if (mode === 'time' && positive(planned.sec) != null) {
      cfg.sec = planned.sec
      if (positive(planned.secMin) != null) cfg.secMin = planned.secMin
      else delete cfg.secMin
    }
    if (mode === 'distance' && positive(planned.m) != null) cfg.m = planned.m
  }
  // A rule set on the source routine rather than on the exercise decides how the plan is read:
  // a range is a double-progression aim there and a flat target under the default. A copy
  // without it would open 3 × 8–12 at 12. Each exercise keeps its own routine's rule, since a
  // combined session can hold routines that progress differently.
  if (!cfg.prog && typeof source?.prog === 'string' && source.prog) cfg.prog = source.prog

  // buildCompletedWorkout carries setup.sg inside target, while older records may carry it on
  // the entry. Keep either form, but never copy session-only ownership fields such as rid.
  const sg = scalarGroup(entry?.sg ?? target.sg)
  if (sg) cfg.sg = sg
  else delete cfg.sg
  // What a session stamps on its entries describes that session, not a plan. None of it belongs
  // in a routine: a copied `planned` or `rid` would tell the next session it had been built from
  // another plan or another routine.
  for (const key of SESSION_ONLY) delete cfg[key]
  return cfg
}

// `rowReps` is one session's per-set aim under triple progression (progression.js), not a plan.
const SESSION_ONLY = ['planned', 'plan', 'carried', 'dayEdit', 'rid', 'noProg', 'noProgBy', 'muscleSnapshot', 'rowReps']

// `routines` are the ones the session was built from, when they still exist: the rule each copied
// exercise is read under comes from there (see copiedEntry).
export function routineFromSession(session, name = session?.name, routines = []) {
  const byId = new Map((Array.isArray(routines) ? routines : []).filter(r => r?.id != null).map(r => [r.id, r]))
  const ex = groupIds(sessionEntries(session).filter(entry => entry?.sets?.length)
    .map(entry => copiedEntry(entry, byId.get(entryRoutineId(session, entry)))))
  if (!ex.length) throw new Error('no exercises')
  return { id: uid(), name: String(name || 'Workout').trim() || 'Workout', ex }
}

export function saveSessionAsRoutine(state, session, name) {
  const routine = routineFromSession(session, name, state.routines)
  state.routines.push(routine)
  return routine.id
}

// An exercise added in the middle of a routine's session (#592) is stamped `addedInSession` by
// the workout screen's Add exercise. Finishing offers to keep it in that routine for next time,
// once, on the summary; nothing is written unless that offer is taken (addToRoutine).
// One group per routine (a combined day can add to two), only exercises the routine does not
// have yet and that had a completed set: a skipped one was not part of the workout. A swap keeps
// its slot and is not an addition.
export function routineAdditions(active, routines = []) {
  const groups = new Map()
  for (const entry of sessionEntries(active)) {
    if (entry?.addedInSession !== true || !entry.rid || !(entry.sets || []).some(hasCompletedWork)) continue
    const routine = (Array.isArray(routines) ? routines : []).find(r => r?.id === entry.rid)
    if (!routine || !Array.isArray(routine.ex) || routine.ex.some(x => x?.id === entry.id)) continue
    if (!groups.has(routine.id)) groups.set(routine.id, { routine, entries: [] })
    const list = groups.get(routine.id).entries
    if (!list.some(e => e.id === entry.id)) list.push(entry)
  }
  // The setup copied the way Save as routine copies it (copiedEntry): sets, reps and weight as
  // done today, never what only described today's session.
  return [...groups.values()].map(({ routine, entries }) => ({
    routineId: routine.id, name: routine.name, ex: groupIds(entries.map(e => copiedEntry(e, routine))),
  }))
}

/**
 * One session entry set up as a slot of `routine`, the way Save as routine and "New in this
 * workout" copy it (copiedEntry): its own superset tag kept as it was, for the caller to tidy.
 */
export const slotFromEntry = (entry, routine) => copiedEntry(entry, routine)

/** Append those exercises to the routine (a store draft), skipping any it has by now. Returns how many. */
export function addToRoutine(routine, ex) {
  if (!routine || !Array.isArray(routine.ex)) return 0
  const fresh = (Array.isArray(ex) ? ex : []).filter(cfg => cfg?.id != null && !routine.ex.some(x => x?.id === cfg.id))
  // groupIds again: a superset tag of the copies must not collide with one the routine has.
  routine.ex.push(...groupIds(fresh.map(cfg => structuredClone(cfg))))
  return fresh.length
}

// "Routine from a past workout" on Plan (idea by @alexgrandasoto, #1010): someone who imported
// years of training, or just trains without routines, starts from what they really did. The
// newest workout of each name, so a history of two hundred "Push day"s offers one, newest first.
// Only workouts with an exercise that has sets: those are the ones Save as routine can copy.
export function routineSources(workouts, limit = 40) {
  const list = (Array.isArray(workouts) ? workouts : [])
    .filter(w => w && sessionEntries(w).some(e => e?.id && Array.isArray(e.sets) && e.sets.length))
    .map((w, i) => ({ w, i, at: Number(w.start) || Date.parse(w.d || '') || 0 }))
    .sort((a, b) => (b.at - a.at) || (b.i - a.i))
  const seen = new Set()
  const out = []
  for (const { w } of list) {
    const name = String(w.name || '').trim()
    const key = name ? 'n:' + name.toLowerCase() : 'd:' + (w.d || '') + ':' + (w.id || '')
    if (seen.has(key)) continue
    seen.add(key)
    out.push({ w, exercises: sessionEntries(w).filter(e => e?.id && e.sets?.length).length })
    if (out.length >= limit) break
  }
  return out
}
