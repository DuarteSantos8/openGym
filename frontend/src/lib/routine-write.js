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
import { resolveExercise } from './log-workout.js'
import { pickedExerciseConfig, cleanupSg, modeOf, isBw } from './history.js'
import { deleteRoutine } from './routines.js'
import { isCardio, isAssisted } from './exercises.js'
import { POLICIES_FOR, MAX_TRIPLE_SETS } from './progression.js'
import { normalizePyramid, normalizePyramidWeight, flatFromPyramid, MAX_PYRAMID_SETS, PYRAMID_MAX } from './pyramid.js'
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
  const before = problems.length
  trainingOf(S, ex, slot, unit, at, problems)
  return problems.length > before ? null : slot
}

// Rules that move a load, which bodyweight work with nothing added does not have (sheets.jsx
// ProgressionFields offers them there only once a weight is set).
const LOADED_ONLY = ['triple', 'undulating', 'density']
// The rules that climb a rep range (`repsMin`..`reps`).
const CLIMBS_RANGE = ['double', 'steady', 'triple']

// How the exercise trains, on top of sets and reps: the progression rule, its step, the rep range,
// back-off sets, a pyramid and warm-ups. Each is set only when given, and each is refused where
// the exercise's own settings sheet would not offer it: a setting the app never builds from would
// be saved and then silently do nothing. The checks run on the slot as it will be saved, so an
// edit is judged together with what the slot already had.
function trainingOf(S, ex, slot, unit, at, problems) {
  const bad = (k, problem) => problems.push({ field: `${at}.${k}`, problem })
  const mode = modeOf(slot)
  const bw = isBw(slot) && !(Number(slot.weight) > 0)

  if (ex?.pyramid != null) {
    if (!Array.isArray(ex.pyramid)) bad('pyramid', 'a list of rep targets, one per set')
    else if (!ex.pyramid.length) {
      // Off: back to "sets x reps" from the pyramid it was, as the editor's toggle does.
      if (Array.isArray(slot.pyramid) && slot.pyramid.length) Object.assign(slot, flatFromPyramid(slot.pyramid))
      delete slot.pyramid; delete slot.pyramidWeight; delete slot.pyramidRest
    } else if (mode !== 'reps') bad('pyramid', 'pyramid sets are for rep exercises')
    else if (ex.pyramid.length > MAX_PYRAMID_SETS || ex.pyramid.some(v => v !== PYRAMID_MAX && !(Number.isInteger(v) && v >= 1 && v <= ROUTINE_LIMITS.maxReps))) {
      bad('pyramid', `1 to ${MAX_PYRAMID_SETS} sets, each a whole number of reps or "${PYRAMID_MAX}"`)
    } else {
      slot.pyramid = normalizePyramid(ex.pyramid)
      slot.sets = slot.pyramid.length
      // A new list of targets invalidates per-set fields sized to the old one.
      delete slot.pyramidRest
      delete slot.pyramidWeight
    }
  }
  const pyramid = Array.isArray(slot.pyramid) && slot.pyramid.length > 0
  if (ex?.pyramid_weight != null) {
    const w = ex.pyramid_weight
    if (!pyramid) bad('pyramid_weight', 'only with pyramid sets')
    else if (!Array.isArray(w) || w.length !== slot.pyramid.length || w.some(v => num(v) == null || v < 0)) bad('pyramid_weight', `one weight per pyramid set (${slot.pyramid.length}), 0 for "from last time"`)
    else {
      const profileUnit = S.unit === 'lb' ? 'lb' : 'kg'
      const conv = v => (unit === profileUnit ? v : Math.round((unit === 'lb' ? v * LB_TO_KG : v / LB_TO_KG) * 10) / 10)
      const out = normalizePyramidWeight(w.map(conv), slot.pyramid.length)
      if (out.length) slot.pyramidWeight = out; else delete slot.pyramidWeight
    }
  }

  if (ex?.progression != null) {
    const p = ex.progression
    const allowed = POLICIES_FOR[mode] || ['off']
    if (pyramid && p !== 'off') bad('progression', 'a pyramid is never progressed: you set every set\'s reps and weight')
    else if (!allowed.includes(p)) bad('progression', `a ${mode} exercise takes one of: ${allowed.join(', ')}`)
    else if (LOADED_ONLY.includes(p) && bw) bad('progression', `${p} moves a load; this is bodyweight with nothing added`)
    else {
      slot.prog = p
      // Picked in the app, Greyskull switches "last set to failure" on unless it was decided.
      if (p === 'greyskull' && slot.lastToFailure == null) slot.lastToFailure = true
    }
  }
  const prog = slot.prog

  if (ex?.step != null) {
    const s = num(ex.step)
    if (s == null || s <= 0 || s > 100) bad('step', 'must be more than 0 and at most 100')
    else slot.inc = s
  }

  if (ex?.reps_min != null) {
    const lo = num(ex.reps_min)
    if (mode !== 'reps') bad('reps_min', 'a rep range is for rep exercises')
    else if (lo == null || !Number.isInteger(lo) || lo < 1) bad('reps_min', 'a whole number of reps, 1 or more')
    // Refused, not swapped or bumped: a range written upside down is a misunderstanding to put
    // to the user, and normalizeRepRange would quietly turn it into a different plan.
    else if (lo >= (slot.reps || 0)) bad('reps_min', `must be below reps (${slot.reps || 0}), the top of the range`)
    else slot.repsMin = lo
  } else if (CLIMBS_RANGE.includes(prog) && ex?.progression != null && !(slot.repsMin > 0) && slot.reps > 1) {
    // The editor opens a range two below the top when a rule that climbs one is picked.
    slot.repsMin = Math.max(1, slot.reps - 2)
  }

  if (ex?.sets_max != null) {
    const m = num(ex.sets_max)
    if (m == null || !Number.isInteger(m) || m < (slot.sets || 1) || m > MAX_TRIPLE_SETS) bad('sets_max', `from the starting sets (${slot.sets || 1}) to ${MAX_TRIPLE_SETS}`)
    else slot.setsMax = m
  } else if (prog === 'triple' && !(slot.setsMax > 0)) {
    // Triple progression opens with room for two more sets, the usual 3 to 5.
    slot.setsMax = Math.min(MAX_TRIPLE_SETS, Math.max(1, Math.round(slot.sets) || 1) + 2)
  }

  if (ex?.backoff != null) {
    if (ex.backoff !== true && ex.backoff !== false) bad('backoff', 'true or false')
    else if (!ex.backoff) delete slot.backoff
    // Where the sheet offers it (sheets.jsx backoffOffered): a load to step down, not a pyramid
    // (it owns each set), not a rest-pause (one work set), not an assistance machine.
    else if (mode !== 'reps' || isBw(slot) || isAssisted(slot) || pyramid || slot.intensifier?.type === 'restpause') {
      bad('backoff', 'back-off sets need a loaded rep exercise, not bodyweight, an assistance machine, a pyramid or rest-pause')
    } else slot.backoff = true
  }
  // Back-off sets step down by the step, so a plan using them, or a rule that adds weight, needs
  // one above 0 (sheets.jsx progressionStepIsValid). Absent means the exercise's default.
  if (slot.inc != null && !(slot.inc > 0) && (slot.backoff || (prog && prog !== 'off')) && !bw) {
    bad('step', 'back-off sets and a progression rule need a step above 0')
  }

  if (ex?.warmup != null) {
    const w = ex.warmup
    if (w === 'auto' || w === 'none') { slot.warmup = w; delete slot.warmupRows }
    else if (!Array.isArray(w) || !w.length || w.length > MAX_OWN_WARMUPS) bad('warmup', `"auto", "none", or 1 to ${MAX_OWN_WARMUPS} rows`)
    else {
      const rows = []
      w.forEach((r, i) => {
        // Checked here rather than left to cleanOwnRow, which clamps: 150 % saved as 95 % is not
        // what anyone asked for.
        const reps = r?.reps
        const ok = Number.isInteger(reps) && reps >= 1 && reps <= OWN_REPS_MAX
          && (r?.bar === true || (Number.isFinite(r?.percent) && (r.percent === 0 || (r.percent >= OWN_PCT_MIN && r.percent <= OWN_PCT_MAX))))
        if (!ok) { bad(`warmup[${i}]`, `{ percent: ${OWN_PCT_MIN}-${OWN_PCT_MAX} (0 for the body alone), reps: 1-${OWN_REPS_MAX} } or { bar: true, reps }`); return }
        rows.push(cleanOwnRow(r.bar === true ? { wb: true, r: reps } : { wp: r.percent, r: reps }))
      })
      if (rows.length === w.length) { slot.warmup = 'own'; slot.warmupRows = rows }
    }
  }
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
 * weight?, rest_sec?, note? }], weekdays?, unit? }. → { routine } or { problems } (S untouched).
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
