// A routine that a caller describes rather than builds in the editor ("squat 3 × 8 at 60 kg,
// plank 3 × 45 s, Mondays and Thursdays"), for the MCP server's create_routine, update_routine
// and delete_routine tools. Pure and beside its test, like log-workout.js, because it decides
// what lands in the plan.
//
// It builds what the routine editor builds: an exercise starts the way the editor starts it
// (pickedExerciseConfig: the profile's own defaults, a hold as a hold, per side for a one-arm
// lift), and the description sets only its own fields on top. An edit keeps every setting that a
// slot already has and that the description does not mention (rest, warm-ups, progression,
// notes), slot by slot. It changes a routine's place on the weekdays only when the caller gives
// weekdays. It resolves names through resolveExercise, the same way log_workout does. If the
// library spells a name twice or lacks it, the call returns a problem with candidates instead
// of a guess.
import { resolveExercise } from './log-workout.js'
import { pickedExerciseConfig, cleanupSg, modeOf } from './history.js'
import { deleteRoutine } from './routines.js'
import { exerciseOf, isCardio, isDistanceEx } from './exercises.js'
import { fromSpeed, speedUnitOf } from './speed.js'
import { cardioStartSpeed } from './cardio-kind.js'
import { clampIncline, inclineFits } from './incline.js'
import { POLICIES_FOR, policyFor, profileRule } from './progression.js'
import { normalizeRepRange } from './rep-range.js'
import { bandsOf, usesBands, MAX_SET_BANDS } from './bands.js'
import { withBackups, MAX_BACKUPS } from './routine-backups.js'

const LB_TO_KG = 0.45359237
export const ROUTINE_LIMITS = { maxExercises: 40, maxSets: 20, maxReps: 100, maxSec: 3600, maxRestSec: 900, maxKg: 2000, maxName: 80, maxNote: 280 }
// JS getDay() order, the state's own (S.week keys 0 for Sunday and 6 for Saturday).
export const WEEKDAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday']

// The rules whose reps climb a range (`repsMin` .. `reps`), the ones the editor shows "Reps from"
// and "Reps up to" for (sheets.jsx climbsRange).
export const RANGE_POLICIES = ['double', 'steady', 'triple']
// A rule that a caller gives as `policy`: one of the app's, or 'default' to remove the override.
// Then the slot follows its routine, and the routine follows the profile.
export const POLICY_INPUTS = [...POLICIES_FOR.reps, 'time', 'default']
const SG_LABEL_MAX = 20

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

// The plan fields that a backup can override, the same fields that slotOf reads.
const BACKUP_PLAN_FIELDS = ['sets', 'reps', 'reps_min', 'policy', 'bands', 'seconds', 'minutes', 'speed', 'incline', 'weight', 'rest_sec', 'note']

// Resolve one backup entry to an id and an optional plan. `entry` is a string id or name, or an
// object { exercise, ...plan }. The call rejects the slot's own exercise and reports each problem.
function backupOf(S, entry, slot, unit, speedUnit, at, problems, routine) {
  const want = typeof entry === 'string' ? entry : entry?.exercise
  const hit = resolveExercise(S, want)
  if (hit.problem) {
    problems.push({ field: `${at}.exercise`, input: want ?? null, problem: hit.problem, ...(hit.candidates ? { candidates: hit.candidates } : {}) })
    return null
  }
  if (hit.id === slot.id) {
    problems.push({ field: at, problem: 'a backup cannot be the slot exercise itself' })
    return null
  }
  const before = problems.length
  const plan = typeof entry === 'object' && entry
    ? backupPlanOf(S, entry, slot, unit, speedUnit, at, problems, routine)
    : null
  if (problems.length > before) return null
  return { id: hit.id, plan }
}

// Build the plan that a backup entry describes. It calls `slotOf`, so the plan stores the
// internal keys (repsMin, sec, min, restSec, prog, mode). It converts weight by `unit` and speed
// by `speedUnit`, resolves bands by name, cleans the note, and checks each number. It removes the
// identity and superset fields. A plan that sets some fields but no sets takes the slot's sets,
// because cleanBackupConfig drops a plan with no positive sets.
function backupPlanOf(S, entry, slot, unit, speedUnit, at, problems, routine) {
  if (!BACKUP_PLAN_FIELDS.some(k => entry[k] != null)) return null
  const src = { exercise: entry.exercise }
  for (const k of BACKUP_PLAN_FIELDS) {
    if (entry[k] != null) src[k] = entry[k]
  }
  if (src.sets == null) src.sets = slot.sets
  const built = slotOf(S, src, null, unit, speedUnit, at, problems, routine)
  if (!built) return null
  for (const k of ['id', 'subs', 'subCfg', 'sg', 'sgName', 'sgRest', 'sgCircuit']) delete built[k]
  return Object.keys(built).length ? built : null
}

// Turn one exercise that the caller describes into a slot. `base` is the slot that this call
// edits, and its settings stay. Without `base`, the call starts from a fresh pick. `unit` gives
// the weight's unit, and the slot stores the weight in the profile's unit.
function slotOf(S, ex, base, unit, speedUnit, at, problems, routine = null) {
  const want = ex?.exercise
  let hit
  if (base && (want == null || want === base.id)) hit = { id: base.id }
  else {
    hit = resolveExercise(S, want)
    if (hit.problem) { problems.push({ field: at + '.exercise', input: want ?? null, problem: hit.problem, ...(hit.candidates ? { candidates: hit.candidates } : {}) }); return null }
  }
  const cardioEx = (S.customEx || []).find(item => item?.id === hit.id) || exerciseOf(hit.id)
  const cardio = isCardio(cardioEx)
  const timed = ex?.seconds != null
  if (timed && ex?.reps != null) { problems.push({ field: at, problem: 'give reps or seconds, not both' }); return null }
  if (cardio && (ex?.reps != null || timed)) { problems.push({ field: at, problem: 'a cardio exercise is planned in minutes in the app; leave reps and seconds out' }); return null }
  if (!cardio && ['minutes', 'speed', 'incline'].some(k => ex?.[k] != null)) {
    for (const k of ['minutes', 'speed', 'incline']) if (ex?.[k] != null) problems.push({ field: `${at}.${k}`, problem: 'cardio targets can only be set on a cardio exercise' })
    return null
  }
  if (cardio && (base ? base.mode === 'distance' : isDistanceEx(cardioEx)) && ['minutes', 'speed', 'incline'].some(k => ex?.[k] != null)) {
    problems.push({ field: at, problem: 'this cardio exercise is configured in distance mode; change it to cardio mode in the app before setting minutes, speed, or incline' })
    return null
  }
  const cardioMode = cardio && !isDistanceEx(cardioEx)
  const slot = base && base.id === hit.id
    ? { ...base }
    : { id: hit.id, ...(cardioMode ? { mode: 'cardio' } : {}), ...pickedExerciseConfig(hit.id, cardioMode ? 'cardio' : (timed ? 'time' : undefined), S) }
  // A custom cardio exercise is not in the global index, so defaultConfig cannot read its name.
  // Set its start speed here from the name and equipment in the profile state.
  if (!(base && base.id === hit.id) && cardioMode && !exerciseOf(hit.id)) slot.speed = cardioStartSpeed(cardioEx?.n, cardioEx?.eq, speedUnitOf(S))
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
  // The slot's own rule (#1258), what get_routine reads back as policy_override.
  const mode = modeOf(slot)
  if (ex?.policy != null) {
    const allowed = POLICIES_FOR[mode] || ['off']
    if (ex.policy === 'default') delete slot.prog
    else if (!allowed.includes(ex.policy)) problems.push({ field: `${at}.policy`, problem: `not a rule for a ${mode} exercise; one of ${allowed.join(', ')}, or default` })
    else slot.prog = ex.policy
  }
  // A rep range, the editor's "Reps from" (reps is "Reps up to"): only where the rule climbs one.
  if (ex?.reps_min != null) {
    const low = check('reps_min', ex.reps_min, 1, ROUTINE_LIMITS.maxReps)
    const policy = policyFor(slot, routine, mode, profileRule(S))
    if (low == null) { /* see above */ }
    else if (mode !== 'reps') problems.push({ field: `${at}.reps_min`, problem: 'a rep range is for an exercise done in reps' })
    else if (!RANGE_POLICIES.includes(policy)) problems.push({ field: `${at}.reps_min`, problem: `a rep range only climbs under double, steady or triple progression and this exercise follows ${policy}; pass policy (on the exercise or the routine) as well` })
    else if (!(Math.round(low) < (slot.reps || 0))) problems.push({ field: `${at}.reps_min`, problem: 'must be below reps, which is the top of the range' })
    else {
      const range = normalizeRepRange(slot.reps, Math.round(low), slot.side ? 2 : 1)
      slot.reps = range.reps
      slot.repsMin = range.repsMin
    }
  }
  // The bands each set starts with (#1371, lib/bands.js), by id or by name from the profile's own.
  if (ex?.bands != null) {
    const list = bandsOf(S)
    const ids = []
    for (const [k, want] of (Array.isArray(ex.bands) ? ex.bands : [ex.bands]).entries()) {
      const key = String(want ?? '').trim().toLowerCase()
      const hitBand = list.find(b => b.id.toLowerCase() === key) || list.find(b => b.name.toLowerCase() === key)
      if (!hitBand) { problems.push({ field: `${at}.bands[${k}]`, input: want ?? null, problem: list.length ? 'not one of the profile\'s bands' : 'this profile has no bands yet; add them in the app (Settings, Bands) first', ...(list.length ? { candidates: list.map(b => ({ id: b.id, name: b.name, ...(b.kg ? { kg: b.kg } : {}) })) } : {}) }); continue }
      if (!ids.includes(hitBand.id)) ids.push(hitBand.id)
    }
    if (mode !== 'reps') problems.push({ field: `${at}.bands`, problem: 'bands are for an exercise done in reps' })
    else if (S?.bandEx?.[hit.id] === false) problems.push({ field: `${at}.bands`, problem: 'bands are switched off for this exercise in the app' })
    else if (ids.length > MAX_SET_BANDS) problems.push({ field: `${at}.bands`, problem: `at most ${MAX_SET_BANDS} bands on one set` })
    else if (ids.length) slot.bands = ids
    else if (!(Array.isArray(ex.bands) && ex.bands.length)) delete slot.bands
  }
  const rest = check('rest_sec', ex?.rest_sec, 0, ROUTINE_LIMITS.maxRestSec)
  if (rest != null) { if (rest > 0) slot.restSec = Math.round(rest); else delete slot.restSec }
  if (mode === 'cardio') {
    const minutes = check('minutes', ex?.minutes, 1, 360)
    if (minutes != null) {
      if (!Number.isInteger(minutes)) problems.push({ field: `${at}.minutes`, problem: 'must be a whole number of minutes' })
      else slot.min = minutes
    }
    if (ex?.speed != null) {
      const value = num(ex.speed)
      const kmh = value == null || value < 0 ? null : fromSpeed(value, speedUnit)
      if (kmh == null || kmh <= 0 || kmh > 60) problems.push({ field: `${at}.speed`, problem: 'must be more than 0 and at most 60 km/h after converting speed_unit; omit it to keep the existing/default speed' })
      else slot.speed = kmh
    }
    if (ex?.incline != null) {
      const value = num(ex.incline)
      const incline = clampIncline(value)
      if (!inclineFits(cardioEx)) problems.push({ field: `${at}.incline`, problem: 'this cardio exercise has no incline' })
      else if (value == null || value < 0 || value > 40) problems.push({ field: `${at}.incline`, problem: 'percent, 0–40' })
      else if (incline > 0) slot.incline = incline
      else delete slot.incline
    }
  }
  // A weight on a slot that uses bands stops the bands from a move up (history.js bandSeed). A
  // band's resistance is not a load to add. The code reports this problem, and the slot does not
  // quietly lose its climb.
  if (num(ex?.weight) > 0 && mode === 'reps' && usesBands(S, hit.id, slot)) {
    problems.push({ field: `${at}.weight`, problem: 'this exercise is loaded with bands: a weight here would stop its bands from moving up. Leave weight out and set bands; an exercise with both bands and a weight is set up in the app' })
  } else if (ex?.weight != null) {
    const w = num(ex.weight)
    const kg = w == null ? null : unit === 'lb' ? w * LB_TO_KG : w
    if (w == null || w < 0 || kg > ROUTINE_LIMITS.maxKg) problems.push({ field: `${at}.weight`, problem: `must be 0 to ${ROUTINE_LIMITS.maxKg} kg` })
    else {
      const profileUnit = S.unit === 'lb' ? 'lb' : 'kg'
      slot.weight = unit === profileUnit ? w : Math.round((unit === 'lb' ? w * LB_TO_KG : w / LB_TO_KG) * 10) / 10
    }
  }
  if (ex?.note != null) { const n = clean(ex.note, ROUTINE_LIMITS.maxNote); if (n) slot.note = n; else delete slot.note }
  // Backups (#978, #649): the exercise ids that the slot can swap to, with an optional plan for
  // each. Omit `backups` to keep the list on the slot. Pass `[]` to clear both fields.
  if (ex?.backups != null) {
    const list = Array.isArray(ex.backups) ? ex.backups : [ex.backups]
    if (list.length > MAX_BACKUPS) {
      problems.push({ field: `${at}.backups`, problem: `at most ${MAX_BACKUPS} backups` })
      return null
    }
    const ids = []
    const configs = {}
    for (const [k, entry] of list.entries()) {
      const got = backupOf(S, entry, slot, unit, speedUnit, `${at}.backups[${k}]`, problems, routine)
      if (!got) continue
      if (ids.includes(got.id)) {
        problems.push({ field: `${at}.backups[${k}]`, problem: 'this backup is already in the list' })
        continue
      }
      ids.push(got.id)
      if (got.plan) configs[got.id] = got.plan
    }
    const built = withBackups(ids, hit.id, id => !!exerciseOf(id) || (S.customEx || []).some(x => x?.id === id), configs)
    delete slot.subs
    delete slot.subCfg
    Object.assign(slot, built)
  }
  return slot
}

// Return the slots for a list of exercises that the caller describes. With `old` (an edit), each
// exercise that the caller names again takes the next unused slot of that exercise. Thus repeated
// slots keep their own settings.
function slotsOf(S, list, old, unit, speedUnit, field, problems, routine = null) {
  if (!Array.isArray(list) || !list.length) { problems.push({ field, problem: 'at least one exercise' }); return [] }
  if (list.length > ROUTINE_LIMITS.maxExercises) { problems.push({ field, problem: `at most ${ROUTINE_LIMITS.maxExercises}` }); return [] }
  const used = new Set()
  const slots = list.map((ex, i) => {
    let base = null
    if (old) {
      const ref = ex?.exercise
      const id = ref == null ? null : (old.find((s, j) => !used.has(j) && s.id === ref) ? ref : resolveExercise(S, ref).id)
      const j = old.findIndex((s, k) => !used.has(k) && s.id === id)
      if (j >= 0) { used.add(j); base = old[j] }
    }
    return slotOf(S, ex, base, unit, speedUnit, `${field}[${i}]`, problems, routine)
  })
  groupSupersets(list, slots, field, problems)
  return slots.filter(Boolean)
}

// Superset labels (#1257): consecutive exercises with the same `superset` ("A", "B") form one
// group, a pair, a tri-set or a whole circuit. An empty label takes the exercise out of its
// group. No label keeps whatever group the slot had. A group whose members already share one
// group keeps it, its name, and its rest between rounds. A new group gets a fresh id (the routine
// editor's 'sg' + id) and none of the meta that its members bring from elsewhere.
function groupSupersets(list, slots, field, problems) {
  const labels = list.map(ex => (ex?.superset == null ? null : clean(String(ex.superset), SG_LABEL_MAX).toLowerCase()))
  if (labels.every(l => l == null)) return
  const runs = new Map()
  labels.forEach((l, i) => {
    if (!l) return
    const run = runs.get(l)
    if (run && run[run.length - 1] !== i - 1) { problems.push({ field: `${field}[${i}].superset`, input: list[i].superset, problem: 'the exercises of one superset go next to each other' }); return }
    if (run) run.push(i); else runs.set(l, [i])
  })
  if (problems.length) return
  const taken = new Set(slots.map(s => s?.sg).filter(Boolean))
  labels.forEach((l, i) => {
    if (l === '' && slots[i]) { delete slots[i].sg; delete slots[i].sgName; delete slots[i].sgRest; delete slots[i].sgCircuit }
  })
  for (const run of runs.values()) {
    const members = run.map(i => slots[i])
    const kept = members[0].sg
    if (kept && members.every(m => m.sg === kept) && slots.filter(x => x?.sg === kept).length === members.length) continue
    let sg
    do sg = 'sg' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7)
    while (taken.has(sg))
    taken.add(sg)
    for (const m of members) { delete m.sgName; delete m.sgRest; delete m.sgCircuit; m.sg = sg }
  }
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

// The routine's own rule (#1258): one of the reps rules, or 'default' for the profile's. It
// returns the rule to store, or null. Null means that the caller gives no rule, gives 'default',
// or hits a problem that the code reports.
function routinePolicy(v, problems) {
  if (v == null || v === 'default') return null
  if (!POLICIES_FOR.reps.includes(v)) { problems.push({ field: 'policy', problem: `one of ${POLICIES_FOR.reps.join(', ')}, or default` }); return null }
  return v
}

/**
 * Add a new routine to `S`, which this call mutates. `input`: { name, exercises: [{ exercise,
 * backups?, sets?, reps? | seconds?, reps_min?, policy?, superset?, bands?, weight?, rest_sec?,
 * minutes?, speed?, incline?, note? }], policy?, weekdays?, unit?, speed_unit? }. It returns
 * { routine }, or { problems } and leaves `S` untouched.
 */
export function createRoutine(S, input, { id } = {}) {
  const problems = []
  const name = clean(input?.name, ROUTINE_LIMITS.maxName)
  if (!name) problems.push({ field: 'name', problem: 'a routine needs a name' })
  if ((S.routines || []).some(r => r && String(r.name || '').toLowerCase() === name.toLowerCase())) {
    problems.push({ field: 'name', problem: 'a routine with this name exists already; update it, or pick another name' })
  }
  const unit = input?.unit === 'lb' || input?.unit === 'kg' ? input.unit : S.unit === 'lb' ? 'lb' : 'kg'
  const speedUnit = input?.speed_unit === 'kmh' || input?.speed_unit === 'mph' ? input.speed_unit : speedUnitOf(S)
  const prog = routinePolicy(input?.policy, problems)
  const ex = slotsOf(S, input?.exercises, null, unit, speedUnit, 'exercises', problems, prog ? { prog } : null)
  const days = input?.weekdays == null ? { days: null } : weekdaysOf(input.weekdays)
  if (days.problem) problems.push({ field: 'weekdays', problem: days.problem })
  if (problems.length) return { problems }
  const routine = { id: id || 'mr' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6), name, emoji: 'figureStrength', ...(prog ? { prog } : {}), ex }
  cleanupSg(routine.ex)
  S.routines = [...(S.routines || []), routine]
  if (days.days) placeOnWeekdays(S, routine.id, days.days)
  return { routine }
}

/**
 * Change an existing routine in `S`, which this call mutates. `patch`: { name?, exercises? (the
 * whole new list), add_exercises? (the tools append them), policy?, weekdays? (all the days that
 * the routine is on), unit?, speed_unit? }. Each exercise in `exercises` and `add_exercises` can
 * hold `backups`. Omit `backups` to keep the backups on a slot, pass `[]` to remove them, or pass
 * a list to replace them.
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
  const speedUnit = patch?.speed_unit === 'kmh' || patch?.speed_unit === 'mph' ? patch.speed_unit : speedUnitOf(S)
  if (patch?.policy != null) {
    const prog = routinePolicy(patch.policy, problems)
    if (prog) next.prog = prog
    else if (patch.policy === 'default') delete next.prog
  }
  const oldEx = Array.isArray(old.ex) ? old.ex : []
  if (patch?.exercises != null) next.ex = slotsOf(S, patch.exercises, oldEx, unit, speedUnit, 'exercises', problems, next)
  if (patch?.add_exercises != null) next.ex = [...(next.ex || oldEx), ...slotsOf(S, patch.add_exercises, null, unit, speedUnit, 'add_exercises', problems, next)]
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

/** Remove a routine from `S`, which this call mutates, and from every weekday and date where the plan schedules it. */
export function removeRoutine(S, routineId) {
  const r = (S.routines || []).find(x => x && x.id === routineId)
  if (!r) return { problems: [{ field: 'routine_id', problem: 'no routine with this id; list_routines has them' }] }
  S.routines = [...S.routines]
  S.week = { ...(S.week || {}) }
  S.dayPlan = { ...(S.dayPlan || {}) }
  const dropped = deleteRoutine(S, routineId)
  return { routine: r, dropped }
}

/** Return the weekday names for the routine's planned days. */
export const routineWeekdays = (S, id) => WEEKDAYS.filter((_, d) => [].concat(S?.week?.[d] ?? []).includes(id))
