// A routine described rather than built in the editor ("squat 3 × 8 at 60 kg, plank 3 × 45 s,
// Mondays and Thursdays"), for the MCP server's create_routine, update_routine and delete_routine
// tools. Pure and beside its test, like log-workout.js, because it decides what lands in the plan.
//
// It builds what the routine editor would have built: an exercise starts the way picking it in the
// editor starts it (pickedExerciseConfig: the profile's own defaults, a hold as a hold, per side
// for a one-arm lift), and only what the description says is set on top. An edit keeps everything
// a slot already had that the description does not mention (rest, warm-ups, progression, notes),
// slot by slot, and a routine's place on the weekdays is changed only when weekdays are given.
// Names resolve like log_workout's (resolveExercise): a name the library spells twice, or one it
// does not have, comes back as a problem with candidates instead of a guess.
// A slot's warm-ups (`warmups`) are stored the way "Keep these warm-ups" stores them
// (routines.js keepOwnWarmups): each row a percent of the work weight, so they climb with it.
import { resolveExercise } from './log-workout.js'
import { pickedExerciseConfig, cleanupSg, modeOf } from './history.js'
import { deleteRoutine } from './routines.js'
import { isCardio } from './exercises.js'
import { cleanOwnRow, MAX_OWN_WARMUPS, OWN_PCT_MIN, OWN_PCT_MAX, OWN_REPS_MAX } from './warmup-ramp.js'

const LB_TO_KG = 0.45359237
export const ROUTINE_LIMITS = { maxExercises: 40, maxSets: 20, maxReps: 100, maxSec: 3600, maxRestSec: 900, maxKg: 2000, maxName: 80, maxNote: 280 }
// JS getDay() order, the state's own (S.week is keyed 0 Sunday … 6 Saturday).
export const WEEKDAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday']

const num = v => (typeof v === 'number' && Number.isFinite(v) ? v : null)
const clean = (v, n) => (typeof v === 'string' ? v.replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, n) : '')

/** The weekday indexes a description names ('monday' or 1), or a problem. */
export function weekdaysOf(list) {
  if (!Array.isArray(list)) return { problem: 'weekdays must be a list' }
  const out = new Set()
  for (const d of list) {
    const i = typeof d === 'number' ? d : WEEKDAYS.indexOf(String(d).toLowerCase().trim())
    if (!Number.isInteger(i) || i < 0 || i > 6) return { problem: `not a weekday: ${JSON.stringify(d)}` }
    out.add(i)
  }
  return { days: [...out].sort() }
}

export const WARMUP_LIMITS = { maxRows: MAX_OWN_WARMUPS, minPct: OWN_PCT_MIN, maxPct: OWN_PCT_MAX, maxReps: OWN_REPS_MAX }

// A slot's warm-ups from a description, onto `slot` (its mode and weight already set): a list of
// { reps, percent | weight | bar } becomes its own block (warmup 'own', warmupRows), 'auto' the
// generator, 'none' or [] no warm-ups. `weight` is in `unit` and becomes a percent of the slot's
// planned weight, so it needs one. `typedWork` is the work weight this same description set, in `unit`:
// a load is measured against it as typed, before the slot's copy was converted and rounded.
// Problems go to `problems` and leave the slot as it was.
function applyWarmups(S, slot, want, unit, at, problems, typedWork = null) {
  if (modeOf(slot) !== 'reps') { problems.push({ field: at, problem: 'warm-up sets are for rep exercises (not holds or cardio)' }); return }
  if (slot.intensifier?.type === 'restpause') { problems.push({ field: at, problem: 'a rest-pause exercise builds its own warm-up set' }); return }
  if (want === 'auto' || want === 'none' || (Array.isArray(want) && !want.length)) {
    slot.warmup = want === 'auto' ? 'auto' : 'none'
    delete slot.warmupRows; delete slot.warmupSets
    return
  }
  if (!Array.isArray(want)) { problems.push({ field: at, problem: 'a list of warm-up sets, "auto" or "none"' }); return }
  if (want.length > MAX_OWN_WARMUPS) { problems.push({ field: at, problem: `at most ${MAX_OWN_WARMUPS} warm-up sets` }); return }
  const work = Number(slot.weight) || 0
  const rows = []
  want.forEach((row, j) => {
    const here = `${at}[${j}]`
    const reps = num(row?.reps)
    if (reps == null || reps < 1 || reps > OWN_REPS_MAX) { problems.push({ field: `${here}.reps`, problem: `must be 1 to ${OWN_REPS_MAX}` }); return }
    const given = ['percent', 'weight', 'bar'].filter(k => row?.[k] != null)
    if (given.length !== 1) { problems.push({ field: here, problem: 'give exactly one of percent, weight or bar' }); return }
    let out
    if (given[0] === 'bar') {
      if (row.bar !== true) { problems.push({ field: `${here}.bar`, problem: 'bar: true, or leave it out' }); return }
      out = { wb: true, r: reps }
    } else {
      let pct = num(row.percent)
      if (given[0] === 'weight') {
        const w = num(row.weight)
        if (w == null || w < 0) { problems.push({ field: `${here}.weight`, problem: 'must be 0 or more' }); return }
        const profileUnit = S.unit === 'lb' ? 'lb' : 'kg'
        const own = unit === profileUnit ? w : (unit === 'lb' ? w * LB_TO_KG : w / LB_TO_KG)
        if (own === 0) pct = 0
        else if (typedWork > 0) pct = (w / typedWork) * 100
        else if (!(work > 0)) { problems.push({ field: `${here}.weight`, problem: 'this exercise has no planned weight to measure the load against: give percent, or a weight for the exercise' }); return }
        else pct = (own / work) * 100
      }
      // Checked before rounding: a load just above zero is not the body alone, nor 95.4% a 95% row.
      // To a millionth of a percent first, so float error does not refuse an exact 5% or 95%.
      if (pct != null) pct = Math.round(pct * 1e6) / 1e6
      if (pct == null || (pct !== 0 && (pct < OWN_PCT_MIN || pct > OWN_PCT_MAX))) {
        problems.push({ field: here, problem: `the load is ${Math.round(pct * 10) / 10}% of the work weight; a warm-up sits between ${OWN_PCT_MIN}% and ${OWN_PCT_MAX}% (0: the body alone)` }); return
      }
      out = { wp: Math.round(pct), r: reps }
    }
    const clean = cleanOwnRow(out)
    if (clean) rows.push(clean)
    else problems.push({ field: here, problem: 'not a warm-up set' })
  })
  if (rows.length !== want.length) return
  slot.warmup = 'own'
  slot.warmupRows = rows
  delete slot.warmupSets
}

// One described exercise as a slot. `base` is the slot it edits (its settings stay), else a fresh
// pick. Weight is in `unit` and stored in the profile's.
function slotOf(S, ex, base, unit, at, problems) {
  const want = ex?.exercise
  let hit
  if (base && (want == null || want === base.id)) hit = { id: base.id }
  else {
    hit = resolveExercise(S, want)
    if (hit.problem) { problems.push({ field: at + '.exercise', input: want ?? null, problem: hit.problem, ...(hit.candidates ? { candidates: hit.candidates } : {}) }); return null }
  }
  const timed = ex?.seconds != null
  if (timed && ex?.reps != null) { problems.push({ field: at, problem: 'give reps or seconds, not both' }); return null }
  if (isCardio(hit.id) && (ex?.reps != null || timed)) { problems.push({ field: at, problem: 'a cardio exercise is planned in minutes in the app; leave reps and seconds out' }); return null }
  const slot = base && base.id === hit.id ? { ...base } : { id: hit.id, ...pickedExerciseConfig(hit.id, timed ? 'time' : undefined, S) }
  if (timed && slot.mode !== 'time') { slot.mode = 'time'; delete slot.reps; delete slot.repsMin }
  if (ex?.reps != null && slot.mode === 'time') { slot.mode = 'reps'; delete slot.sec }
  const check = (k, v, lo, hi) => {
    if (v == null) return undefined
    const n = num(v)
    if (n == null || n < lo || n > hi) { problems.push({ field: `${at}.${k}`, problem: `must be ${lo} to ${hi}` }); return undefined }
    return n
  }
  const sets = check('sets', ex?.sets, 1, ROUTINE_LIMITS.maxSets)
  if (sets != null) slot.sets = Math.round(sets)
  const reps = check('reps', ex?.reps, 1, ROUTINE_LIMITS.maxReps)
  if (reps != null) { slot.reps = Math.round(reps); if (slot.repsMin >= slot.reps) delete slot.repsMin }
  const sec = check('seconds', ex?.seconds, 1, ROUTINE_LIMITS.maxSec)
  if (sec != null) slot.sec = Math.round(sec)
  const rest = check('rest_sec', ex?.rest_sec, 0, ROUTINE_LIMITS.maxRestSec)
  if (rest != null) { if (rest > 0) slot.restSec = Math.round(rest); else delete slot.restSec }
  if (ex?.weight != null) {
    const w = num(ex.weight)
    const kg = w == null ? null : unit === 'lb' ? w * LB_TO_KG : w
    if (w == null || w < 0 || kg > ROUTINE_LIMITS.maxKg) problems.push({ field: `${at}.weight`, problem: `must be 0 to ${ROUTINE_LIMITS.maxKg} kg` })
    else {
      const profileUnit = S.unit === 'lb' ? 'lb' : 'kg'
      slot.weight = unit === profileUnit ? w : Math.round((unit === 'lb' ? w * LB_TO_KG : w / LB_TO_KG) * 10) / 10
    }
  }
  if (ex?.note != null) { const n = clean(ex.note, ROUTINE_LIMITS.maxNote); if (n) slot.note = n; else delete slot.note }
  if (ex?.warmups != null) applyWarmups(S, slot, ex.warmups, unit, `${at}.warmups`, problems, num(ex?.weight))
  return slot
}

// The slots a list of described exercises stands for. With `old` (an edit), each exercise named
// again takes the next unused slot of that exercise, so repeated slots keep their own settings.
function slotsOf(S, list, old, unit, field, problems) {
  if (!Array.isArray(list) || !list.length) { problems.push({ field, problem: 'at least one exercise' }); return [] }
  if (list.length > ROUTINE_LIMITS.maxExercises) { problems.push({ field, problem: `at most ${ROUTINE_LIMITS.maxExercises}` }); return [] }
  const used = new Set()
  return list.map((ex, i) => {
    let base = null
    if (old) {
      const ref = ex?.exercise
      const id = ref == null ? null : (old.find((s, j) => !used.has(j) && s.id === ref) ? ref : resolveExercise(S, ref).id)
      const j = old.findIndex((s, k) => !used.has(k) && s.id === id)
      if (j >= 0) { used.add(j); base = old[j] }
    }
    return slotOf(S, ex, base, unit, `${field}[${i}]`, problems)
  }).filter(Boolean)
}

function placeOnWeekdays(S, id, days) {
  S.week = S.week && typeof S.week === 'object' ? S.week : {}
  for (let d = 0; d < 7; d++) {
    const ids = [].concat(S.week[d] ?? []).filter(x => x != null && x !== '')
    const has = ids.includes(id)
    const want = days.includes(d)
    if (has === want) continue
    const next = want ? [...ids, id] : ids.filter(x => x !== id)
    if (next.length) S.week[d] = next; else delete S.week[d]
  }
}

/**
 * A new routine into `S` (mutated). `input`: { name, exercises: [{ exercise, sets?, reps? | seconds?,
 * weight?, rest_sec?, note?, warmups? }], weekdays?, unit? }. → { routine } or { problems } (S untouched).
 */
export function createRoutine(S, input, { id } = {}) {
  const problems = []
  const name = clean(input?.name, ROUTINE_LIMITS.maxName)
  if (!name) problems.push({ field: 'name', problem: 'a routine needs a name' })
  if ((S.routines || []).some(r => r && String(r.name || '').toLowerCase() === name.toLowerCase())) {
    problems.push({ field: 'name', problem: 'a routine with this name exists already; update it, or pick another name' })
  }
  const unit = input?.unit === 'lb' || input?.unit === 'kg' ? input.unit : S.unit === 'lb' ? 'lb' : 'kg'
  const ex = slotsOf(S, input?.exercises, null, unit, 'exercises', problems)
  const days = input?.weekdays == null ? { days: null } : weekdaysOf(input.weekdays)
  if (days.problem) problems.push({ field: 'weekdays', problem: days.problem })
  if (problems.length) return { problems }
  const routine = { id: id || 'mr' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6), name, emoji: 'figureStrength', ex }
  cleanupSg(routine.ex)
  S.routines = [...(S.routines || []), routine]
  if (days.days) placeOnWeekdays(S, routine.id, days.days)
  return { routine }
}

/**
 * An existing routine changed in `S` (mutated). `patch`: { name?, exercises? (the whole new list),
 * add_exercises? (appended), weekdays? (the days it is on, all of them), unit? }.
 */
export function updateRoutine(S, routineId, patch) {
  const i = (S.routines || []).findIndex(r => r && r.id === routineId)
  if (i < 0) return { problems: [{ field: 'routine_id', problem: 'no routine with this id; list_routines has them' }] }
  const old = S.routines[i]
  const problems = []
  const next = { ...old }
  if (patch?.name != null) {
    const name = clean(patch.name, ROUTINE_LIMITS.maxName)
    if (!name) problems.push({ field: 'name', problem: 'a routine needs a name' })
    else if (S.routines.some((r, j) => j !== i && r && String(r.name || '').toLowerCase() === name.toLowerCase())) problems.push({ field: 'name', problem: 'another routine has this name' })
    else next.name = name
  }
  const unit = patch?.unit === 'lb' || patch?.unit === 'kg' ? patch.unit : S.unit === 'lb' ? 'lb' : 'kg'
  const oldEx = Array.isArray(old.ex) ? old.ex : []
  if (patch?.exercises != null) next.ex = slotsOf(S, patch.exercises, oldEx, unit, 'exercises', problems)
  if (patch?.add_exercises != null) next.ex = [...(next.ex || oldEx), ...slotsOf(S, patch.add_exercises, null, unit, 'add_exercises', problems)]
  if ((next.ex || []).length > ROUTINE_LIMITS.maxExercises) problems.push({ field: 'exercises', problem: `at most ${ROUTINE_LIMITS.maxExercises}` })
  const days = patch?.weekdays == null ? { days: null } : weekdaysOf(patch.weekdays)
  if (days.problem) problems.push({ field: 'weekdays', problem: days.problem })
  if (problems.length) return { problems }
  if (next.ex !== old.ex) { next.ex = next.ex.map(s => ({ ...s })); cleanupSg(next.ex) }
  const routines = [...S.routines]
  routines[i] = next
  S.routines = routines
  if (days.days) placeOnWeekdays(S, routineId, days.days)
  return { routine: next }
}

/** A routine gone from `S` (mutated), off every weekday and date it was planned on. */
export function removeRoutine(S, routineId) {
  const r = (S.routines || []).find(x => x && x.id === routineId)
  if (!r) return { problems: [{ field: 'routine_id', problem: 'no routine with this id; list_routines has them' }] }
  S.routines = [...S.routines]
  S.week = { ...(S.week || {}) }
  S.dayPlan = { ...(S.dayPlan || {}) }
  const dropped = deleteRoutine(S, routineId)
  return { routine: r, dropped }
}

/** The weekdays a routine is planned on, as names. */
export const routineWeekdays = (S, id) => WEEKDAYS.filter((_, d) => [].concat(S?.week?.[d] ?? []).includes(id))
