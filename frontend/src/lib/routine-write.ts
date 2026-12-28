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
// does not have, comes back as a problem with candidates instead of a guess, unless the description
// says create_custom: then it becomes one of the profile's own exercises, as log_workout makes it.
import { resolveExercise, newCustomExercise } from './log-workout.ts'
import { pickedExerciseConfig, cleanupSg, modeOf } from './history.ts'
import { deleteRoutine } from './routines.ts'
import { exerciseOf, isCardio, isBodyweightEq } from './exercises.ts'
import { fromSpeed, speedUnitOf } from './speed.js'
import { clampIncline, inclineFits } from './incline.js'
import { POLICIES_FOR, ROUTINE_POLICIES, policyFor, profileRule } from './progression.ts'
import { normalizeRepRange } from './rep-range.js'
import { tidyFolder, cleanFolder, foldersOf, FOLDER_MAX } from './routine-folders.js'
import { cleanBackupConfigs, MAX_BACKUPS } from './routine-backups.js'
import { cleanOwnRow, MAX_OWN_WARMUPS, OWN_PCT_MIN, OWN_PCT_MAX, OWN_REPS_MAX } from './warmup-ramp.js'
import { bandsOf, usesBands, MAX_SET_BANDS } from './bands.js'
import { isTmPolicy } from './training-max.ts'
import { isBackoff, backoffPctOf, BACKOFF_PCT_MIN, BACKOFF_PCT_MAX } from './backoff.js'
import { failureFieldsOf } from './failure-selection.ts'
import type { FailureSelection } from './failure-selection.ts'
import { cleanRoutineNote, ROUTINE_NOTE_MAX } from './routine-note.ts'
import { convertStep } from './units.js'
import { cleanRepHold, REP_HOLD_MAX } from './rep-hold.ts'
import type { LogProfile, CustomExercise } from './log-workout.ts'
import type { Routine, RoutineSlot } from '../types/model.ts'

/** A routine's exercise as the editor stores it, with what this file sets on it. */
export interface PlanSlot extends RoutineSlot {
  mode?: string
  /** The slot's own progression rule; '' takes it away. */
  prog?: string
  side?: unknown
  bodyweight?: boolean
  inc?: number
  bands?: string[]
  restSec?: number
  /** Hold each rep, seconds (lib/rep-hold.ts). */
  repHold?: number
  min?: number
  speed?: number
  incline?: number | null
  weight?: number
  sg?: string
  sgName?: string
  sgRest?: number
  sgGap?: number
  sgCircuit?: unknown
  warmup?: string
  warmupRows?: { wb?: boolean; wp?: number; r: number }[]
  warmupSets?: number
  intensifier?: { type?: string } | null
  pyramid?: unknown
  /** Training-max rules (lib/training-max.ts) and % back-off (lib/backoff.js), as the editor stores them. */
  tm?: number
  tmU?: 'kg' | 'lb'
  tmInc?: number
  accPct?: number
  intSets?: number
  intReps?: number
  intPct?: number
  intWins?: number
  backoff?: boolean
  backoffPct?: number
  backoffReps?: number
  /** Sets to failure (lib/failure-selection.ts); null and false are the cleared values. */
  lastToFailure?: boolean
  failureSets?: 'all' | number[] | null
  /** Planned backup exercises (lib/routine-backups.js); [] and {} are the cleared values. */
  subs?: string[]
  subCfg?: Record<string, unknown>
}

export interface PlanRoutine extends Routine {
  ex: PlanSlot[]
  prog?: string
}

/** The profile, with what writing a routine reads beyond log-workout's. */
export interface RoutineProfile extends LogProfile {
  routines: PlanRoutine[]
  /** Bands switched off per exercise (false). */
  bandEx?: Record<string, boolean>
}

/** One described exercise (the MCP tools' schema; numbers are checked here again). */
export interface RoutineExerciseInput {
  exercise?: unknown
  sets?: unknown
  reps?: unknown
  seconds?: unknown
  reps_min?: unknown
  policy?: string | null
  superset?: unknown
  bands?: unknown
  weight?: unknown
  rest_sec?: unknown
  hold_sec?: unknown
  minutes?: unknown
  speed?: unknown
  incline?: unknown
  note?: unknown
  side?: unknown
  bodyweight?: unknown
  increment?: unknown
  create_custom?: unknown
  body_part?: unknown
  warmups?: unknown
  training_max?: unknown
  training_max_increment?: unknown
  accumulation_percent?: unknown
  intensification_sets?: unknown
  intensification_reps?: unknown
  intensification_percent?: unknown
  intensification_sessions?: unknown
  back_off_percent?: unknown
  back_off_reps?: unknown
  sets_to_failure?: unknown
  backups?: unknown
  [key: string]: unknown
}

export interface RoutineInput {
  name?: unknown
  exercises?: RoutineExerciseInput[]
  policy?: string | null
  weekdays?: unknown
  unit?: string | null
  speed_unit?: string | null
  folder?: unknown
  note?: unknown
}

export interface RoutinePatch extends RoutineInput {
  add_exercises?: RoutineExerciseInput[]
}

export interface RoutineProblem {
  field: string
  problem: string
  input?: unknown
  candidates?: unknown[]
}

const LB_TO_KG = 0.45359237
export const WARMUP_LIMITS = { maxRows: MAX_OWN_WARMUPS, minPct: OWN_PCT_MIN, maxPct: OWN_PCT_MAX, maxReps: OWN_REPS_MAX }
export { MAX_BACKUPS }
export const ROUTINE_LIMITS = { maxExercises: 40, maxSets: 20, maxReps: 100, maxSec: 3600, maxRestSec: 900, maxKg: 2000, maxName: 80, maxNote: 280, maxIncKg: 50, maxIncSec: 600 }
// JS getDay() order, the state's own (S.week is keyed 0 Sunday … 6 Saturday).
export const WEEKDAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday']

// The rules whose reps climb a range (`repsMin` .. `reps`), the ones the editor shows "Reps from"
// and "Reps up to" for (sheets.jsx climbsRange).
// Accumulation climbs one too, from the bottom of the range to its top (lib/training-max.ts).
export const RANGE_POLICIES = ['double', 'steady', 'triple', 'accumulation']
// A rule given as `policy`: one of the app's, or 'default' to take the override away (the slot
// follows its routine, the routine follows the profile).
export const POLICY_INPUTS = [...POLICIES_FOR.reps, 'time', 'default']
const SG_LABEL_MAX = 20

const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null)
const clean = (v: unknown, n: number): string => (typeof v === 'string' ? v.replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, n) : '')

/** The weekday indexes a description names ('monday' or 1), or a problem. */
type Weekdays = { problem: string; days?: undefined } | { days: number[] | null; problem?: undefined }
export function weekdaysOf(list: unknown): Weekdays {
  if (!Array.isArray(list)) return { problem: 'weekdays must be a list' }
  const out = new Set<number>()
  for (const d of list) {
    const i = typeof d === 'number' ? d : WEEKDAYS.indexOf(String(d).toLowerCase().trim())
    if (!Number.isInteger(i) || i < 0 || i > 6) return { problem: `not a weekday: ${JSON.stringify(d)}` }
    out.add(i)
  }
  return { days: [...out].sort() }
}

// One described exercise as a slot. `base` is the slot it edits (its settings stay), else a fresh
// pick. Weight is in `unit` and stored in the profile's.
function slotOf(S: RoutineProfile, ex: RoutineExerciseInput | null | undefined, base: PlanSlot | null, unit: string, speedUnit: string, at: string, problems: RoutineProblem[], routine: { prog?: string } | null = null, made: CustomExercise[] = []): PlanSlot | null {
  const want = ex?.exercise
  let hit: { id?: string; problem?: string; candidates?: unknown[] }
  if (base && (want == null || want === base.id)) hit = { id: base.id }
  else {
    // One made earlier in the same call counts as the profile's: a name twice is one exercise.
    const found = resolveExercise({ ...S, customEx: [...(S.customEx || []), ...made] }, want)
    hit = found
    if (found.problem && !found.ambiguous && ex?.create_custom === true && String(want ?? '').trim()) {
      const out = newCustomExercise(want, ex.body_part)
      if (out.problem) { problems.push({ field: at + '.body_part', problem: out.problem }); return null }
      // A cardio slot is planned from the catalogue's speeds, which an exercise made in this call
      // has none of: it would be planned as sets of reps.
      if (out.custom!.bp === 'cardio') { problems.push({ field: at + '.body_part', problem: 'a new cardio exercise cannot be planned in the call that makes it: make it with create_exercise first, then pass its id' }); return null }
      made.push(out.custom!)
      hit = { id: out.custom!.id }
    }
    if (hit.problem) { problems.push({ field: at + '.exercise', input: want ?? null, problem: hit.problem, ...(hit.candidates ? { candidates: hit.candidates } : {}) }); return null }
  }
  // (hit.problem is never '': past it, hit is an exercise)
  const cardioEx = (S.customEx || []).find(item => item?.id === hit.id) || exerciseOf(hit.id)
  const cardio = isCardio(cardioEx)
  const timed = ex?.seconds != null
  if (timed && ex?.reps != null) { problems.push({ field: at, problem: 'give reps or seconds, not both' }); return null }
  if (cardio && (ex?.reps != null || timed)) { problems.push({ field: at, problem: 'a cardio exercise is planned in minutes in the app; leave reps and seconds out' }); return null }
  if (!cardio && ['minutes', 'speed', 'incline'].some(k => ex?.[k] != null)) {
    for (const k of ['minutes', 'speed', 'incline']) if (ex?.[k] != null) problems.push({ field: `${at}.${k}`, problem: 'cardio targets can only be set on a cardio exercise' })
    return null
  }
  if (cardio && base?.mode === 'distance' && ['minutes', 'speed', 'incline'].some(k => ex?.[k] != null)) {
    problems.push({ field: at, problem: 'this cardio exercise is configured in distance mode; change it to cardio mode in the app before setting minutes, speed, or incline' })
    return null
  }
  const slot: PlanSlot = base && base.id === hit.id ? { ...base } : { id: hit.id!, ...pickedExerciseConfig(hit.id, timed ? 'time' : undefined, S) }
  if (timed && slot.mode !== 'time') { slot.mode = 'time'; delete slot.reps; delete slot.repsMin }
  if (ex?.reps != null && slot.mode === 'time') { slot.mode = 'reps'; delete slot.sec }
  const check = (k: string, v: unknown, lo: number, hi: number): number | undefined => {
    if (v == null) return undefined
    const n = num(v)
    if (n == null || n < lo || n > hi) { problems.push({ field: `${at}.${k}`, problem: `must be ${lo} to ${hi}` }); return undefined }
    return n
  }
  const sets = check('sets', ex?.sets, 1, ROUTINE_LIMITS.maxSets)
  if (sets != null) slot.sets = Math.round(sets)
  const reps = check('reps', ex?.reps, 1, ROUTINE_LIMITS.maxReps)
  if (reps != null) { slot.reps = Math.round(reps); if (slot.repsMin! >= slot.reps) delete slot.repsMin }
  const sec = check('seconds', ex?.seconds, 1, ROUTINE_LIMITS.maxSec)
  if (sec != null) slot.sec = Math.round(sec)
  // Per side and bodyweight, the editor's two switches (#1614). Per side keeps `reps` the total of
  // both sides, as the app logs it, rounded up to even the way the switch rounds it: half of an
  // odd total is a rep one side does not get. On a hold it means the whole hold once per side.
  if (ex?.side != null || ex?.bodyweight != null) {
    if (cardio || slot.mode === 'distance') {
      for (const k of ['side', 'bodyweight']) if (ex?.[k] != null) problems.push({ field: `${at}.${k}`, problem: 'not for a cardio exercise' })
    } else {
      if (ex?.side != null) { if (ex.side === true) slot.side = true; else delete slot.side }
      if (ex?.bodyweight != null) {
        const bw = ex.bodyweight === true
        // Written only when it differs from what the library says, as the editor writes it.
        if (bw === isBodyweightEq(hit.id)) delete slot.bodyweight; else slot.bodyweight = bw
        // Switched on, the weight starts at nothing, as the switch does; a weight given in the same
        // call is then the load added (a dip belt).
        if (bw && ex?.weight == null) slot.weight = 0
      }
    }
  }
  if (slot.side && slot.mode !== 'time' && !cardio && (ex?.side != null || reps != null) && slot.reps) {
    slot.reps = Math.ceil(slot.reps / 2) * 2
    if (ex?.reps_min == null && slot.repsMin! > 0) Object.assign(slot, normalizeRepRange(slot.reps, slot.repsMin, 2))
  }
  // The slot's own weight step (the editor's "Step"): in `unit` for a weight, seconds for a hold.
  if (ex?.increment != null) {
    const v = num(ex.increment)
    if (cardio) problems.push({ field: `${at}.increment`, problem: 'not for a cardio exercise' })
    else if (slot.mode === 'time') {
      if (v == null || !Number.isInteger(v) || v < 1 || v > ROUTINE_LIMITS.maxIncSec) problems.push({ field: `${at}.increment`, problem: `whole seconds, 1 to ${ROUTINE_LIMITS.maxIncSec}, for a hold` })
      else slot.inc = v
    } else {
      const kg = v == null ? null : unit === 'lb' ? v * LB_TO_KG : v
      if (v == null || v <= 0 || kg! > ROUTINE_LIMITS.maxIncKg) problems.push({ field: `${at}.increment`, problem: `more than 0 and at most ${ROUTINE_LIMITS.maxIncKg} kg` })
      else {
        const profileUnit = S.unit === 'lb' ? 'lb' : 'kg'
        slot.inc = unit === profileUnit ? v : Math.round((unit === 'lb' ? v * LB_TO_KG : v / LB_TO_KG) * 100) / 100
      }
    }
  }
  // The slot's own rule (#1258), what get_routine reads back as policy_override.
  const mode = modeOf(slot)
  if (ex?.policy != null) {
    const allowed: string[] = (POLICIES_FOR as Record<string, string[] | undefined>)[mode] || ['off']
    if (ex.policy === 'default') slot.prog = ''
    else if (!allowed.includes(ex.policy!)) problems.push({ field: `${at}.policy`, problem: `not a rule for a ${mode} exercise; one of ${allowed.join(', ')}, or default` })
    else slot.prog = ex.policy!
  }
  // A rep range, the editor's "Reps from" (reps is "Reps up to"): only where the rule climbs one.
  if (ex?.reps_min != null) {
    const low = check('reps_min', ex.reps_min, 1, ROUTINE_LIMITS.maxReps)
    const policy = policyFor(slot, routine, mode, profileRule(S))
    if (low == null) { /* said above */ }
    else if (mode !== 'reps') problems.push({ field: `${at}.reps_min`, problem: 'a rep range is for an exercise done in reps' })
    else if (!RANGE_POLICIES.includes(policy)) problems.push({ field: `${at}.reps_min`, problem: `a rep range only climbs under double, steady, triple or accumulation progression and this exercise follows ${policy}; pass policy (on the exercise or the routine) as well` })
    else if (!(Math.round(low) < (slot.reps || 0))) problems.push({ field: `${at}.reps_min`, problem: 'must be below reps, which is the top of the range' })
    else {
      const range = normalizeRepRange(slot.reps, Math.round(low), slot.side ? 2 : 1)
      slot.reps = range.reps
      slot.repsMin = range.repsMin
    }
  }
  // The bands each set starts with (#1371, lib/bands.js), by id or by name from the profile's own.
  if (ex?.bands != null) {
    const list: { id: string; name: string; kg?: number }[] = bandsOf(S)
    const ids: string[] = []
    for (const [k, want] of (Array.isArray(ex.bands) ? ex.bands : [ex.bands]).entries()) {
      const key = String(want ?? '').trim().toLowerCase()
      const hitBand = list.find(b => b.id.toLowerCase() === key) || list.find(b => b.name.toLowerCase() === key)
      if (!hitBand) { problems.push({ field: `${at}.bands[${k}]`, input: want ?? null, problem: list.length ? 'not one of the profile\'s bands' : 'this profile has no bands yet; add them in the app (Settings, Bands) first', ...(list.length ? { candidates: list.map(b => ({ id: b.id, name: b.name, ...(b.kg ? { kg: b.kg } : {}) })) } : {}) }); continue }
      if (!ids.includes(hitBand.id)) ids.push(hitBand.id)
    }
    if (mode !== 'reps') problems.push({ field: `${at}.bands`, problem: 'bands are for an exercise done in reps' })
    else if (S?.bandEx?.[hit.id!] === false) problems.push({ field: `${at}.bands`, problem: 'bands are switched off for this exercise in the app' })
    else if (ids.length > MAX_SET_BANDS) problems.push({ field: `${at}.bands`, problem: `at most ${MAX_SET_BANDS} bands on one set` })
    else if (ids.length) slot.bands = ids
    else if (!(Array.isArray(ex.bands) && ex.bands.length)) slot.bands = []
  }
  const rest = check('rest_sec', ex?.rest_sec, 0, ROUTINE_LIMITS.maxRestSec)
  if (rest != null) { if (rest > 0) slot.restSec = Math.round(rest); else delete slot.restSec }
  // Hold each rep (lib/rep-hold.ts), the exercise sheet's stepper: seconds, 0 takes it away.
  const hold = check('hold_sec', ex?.hold_sec, 0, REP_HOLD_MAX)
  if (hold != null) {
    if (hold > 0 && mode !== 'reps') problems.push({ field: `${at}.hold_sec`, problem: 'a hold on every rep is for an exercise done in reps' })
    else if (cleanRepHold(hold)) slot.repHold = cleanRepHold(hold)
    else delete slot.repHold
  }
  if (cardio) {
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
      else slot.incline = incline
    }
  }
  // A weight on a band-loaded slot stops its bands from ever moving up (history.js bandSeed): a
  // band's resistance is not a load to add. Said, instead of the slot quietly losing its climb.
  // @ts-expect-error usesBands's JS default (cfg = null) infers the slot as null only
  if ((num(ex?.weight) ?? 0) > 0 && mode === 'reps' && usesBands(S, hit.id, slot)) {
    problems.push({ field: `${at}.weight`, problem: 'this exercise is loaded with bands: a weight here would stop its bands from moving up. Leave weight out and set bands; an exercise with both bands and a weight is set up in the app' })
  } else if (ex?.weight != null) {
    const w = num(ex.weight)
    const kg = w == null ? null : unit === 'lb' ? w * LB_TO_KG : w
    if (w == null || w < 0 || kg! > ROUTINE_LIMITS.maxKg) problems.push({ field: `${at}.weight`, problem: `must be 0 to ${ROUTINE_LIMITS.maxKg} kg` })
    else {
      const profileUnit = S.unit === 'lb' ? 'lb' : 'kg'
      slot.weight = unit === profileUnit ? w : Math.round((unit === 'lb' ? w * LB_TO_KG : w / LB_TO_KG) * 10) / 10
    }
  }
  applyRuleFields(S, ex, slot, routine, unit, at, problems)
  if (ex?.note != null) { const n = clean(ex.note, ROUTINE_LIMITS.maxNote); if (n) slot.note = n; else delete slot.note }
  if (ex?.warmups != null) applyWarmups(S, slot, ex.warmups, unit, `${at}.warmups`, problems, num(ex?.weight))
  if (ex?.backups != null) applyBackups(S, slot, ex.backups, `${at}.backups`, problems, made)
  return slot
}

// The training-max rules' numbers, % back-off and sets to failure (giulioleuci's engine v2,
// #823-#825), as the editor stores them: `tm` and `tmInc` in the profile's unit with `tmU` saying
// which, the accumulation / intensification numbers, `backoff: true` with `backoffPct` (and
// `backoffReps`), and `lastToFailure` / `failureSets` (failure-selection.ts failureFieldsOf). Each
// is only taken under the rule that reads it, so nothing lands on a slot that would quietly ignore
// it. A cleared one is written as its empty value, never deleted: like `folder`, these are keys a
// v1.3.9 app does not drop, so the server would put a deleted one back (api/sync-stamps.js keepKeys).
export const TM_LIMITS = { pct: [30, 100], intSets: [1, 10], intReps: [1, 30], intWins: [1, 20] }
const ACC_FIELDS: [keyof RoutineExerciseInput, 'accPct' | 'intSets' | 'intReps' | 'intPct' | 'intWins', number, number, boolean][] = [
  ['accumulation_percent', 'accPct', TM_LIMITS.pct[0]!, TM_LIMITS.pct[1]!, false],
  ['intensification_sets', 'intSets', TM_LIMITS.intSets[0]!, TM_LIMITS.intSets[1]!, true],
  ['intensification_reps', 'intReps', TM_LIMITS.intReps[0]!, TM_LIMITS.intReps[1]!, true],
  ['intensification_percent', 'intPct', TM_LIMITS.pct[0]!, TM_LIMITS.pct[1]!, false],
  ['intensification_sessions', 'intWins', TM_LIMITS.intWins[0]!, TM_LIMITS.intWins[1]!, true],
]
function applyRuleFields(S: RoutineProfile, ex: RoutineExerciseInput | null | undefined, slot: PlanSlot, routine: { prog?: string } | null, unit: string, at: string, problems: RoutineProblem[]): void {
  if (!ex) return
  const mode = modeOf(slot)
  const policy = mode === 'reps' ? policyFor(slot, routine, mode, profileRule(S)) : 'off'
  const profileUnit: 'kg' | 'lb' = S.unit === 'lb' ? 'lb' : 'kg'
  const toKg = (v: number): number => (unit === 'lb' ? v * LB_TO_KG : v)
  const own = (v: number, per: number): number => (unit === profileUnit ? v : Math.round((unit === 'lb' ? v * LB_TO_KG : v / LB_TO_KG) * per) / per)
  const tmRule = 'a training max is for 5/3/1 (wendler) or accumulation, on an exercise done in reps; pass policy on the exercise as well'
  if (ex.training_max != null) {
    const v = num(ex.training_max)
    if (!isTmPolicy(policy)) problems.push({ field: `${at}.training_max`, problem: tmRule })
    else if (v == null || v <= 0 || toKg(v) > ROUTINE_LIMITS.maxKg) problems.push({ field: `${at}.training_max`, problem: `more than 0 and at most ${ROUTINE_LIMITS.maxKg} kg` })
    else {
      // A step stored in the TM's old unit moves with it, so `tmU` says the truth for both.
      const was = slot.tmU === 'kg' || slot.tmU === 'lb' ? slot.tmU : profileUnit
      if (was !== profileUnit && Number(slot.tmInc) > 0) slot.tmInc = Number(convertStep(Number(slot.tmInc), was, profileUnit))
      slot.tm = own(v, 10)
      slot.tmU = profileUnit
    }
  }
  if (ex.training_max_increment != null) {
    const v = num(ex.training_max_increment)
    if (!isTmPolicy(policy)) problems.push({ field: `${at}.training_max_increment`, problem: tmRule })
    else if (v == null || v <= 0 || toKg(v) > ROUTINE_LIMITS.maxIncKg) problems.push({ field: `${at}.training_max_increment`, problem: `more than 0 and at most ${ROUTINE_LIMITS.maxIncKg} kg` })
    else {
      // In the unit the slot's TM is kept in, so the two never disagree.
      const tmU = slot.tmU === 'kg' || slot.tmU === 'lb' ? slot.tmU : profileUnit
      const inProfile = own(v, 100)
      slot.tmInc = tmU === profileUnit ? inProfile : Number(convertStep(inProfile, profileUnit, tmU))
      if (!slot.tmU) slot.tmU = tmU
    }
  }
  for (const [key, field, lo, hi, whole] of ACC_FIELDS) {
    if (ex[key] == null) continue
    const v = num(ex[key])
    if (policy !== 'accumulation') problems.push({ field: `${at}.${key}`, problem: 'only for accumulation / intensification; pass policy: "accumulation" on the exercise as well' })
    else if (v == null || v < lo || v > hi || (whole && !Number.isInteger(v))) problems.push({ field: `${at}.${key}`, problem: `${whole ? 'whole numbers, ' : ''}${lo} to ${hi}` })
    else slot[field] = v
  }
  // Top set, then every back-off set at a share of it. 0 goes back to stepping down by the weight step.
  if (ex.back_off_percent != null) {
    const v = num(ex.back_off_percent)
    const could = isBackoff({ ...slot, backoff: true })
    if (!could) problems.push({ field: `${at}.back_off_percent`, problem: 'back-off sets are for an exercise done in reps, without pyramid sets or rest-pause' })
    else if (v == null || (v !== 0 && (v < BACKOFF_PCT_MIN || v > BACKOFF_PCT_MAX))) problems.push({ field: `${at}.back_off_percent`, problem: `${BACKOFF_PCT_MIN} to ${BACKOFF_PCT_MAX} percent of the top set, or 0 to step down by the weight step` })
    else if (v === 0) {
      if ('backoffPct' in slot) slot.backoffPct = 0
      if ('backoffReps' in slot) slot.backoffReps = 0
    } else { slot.backoff = true; slot.backoffPct = v }
  }
  if (ex.back_off_reps != null) {
    const v = num(ex.back_off_reps)
    if (!backoffPctOf(slot)) problems.push({ field: `${at}.back_off_reps`, problem: 'back-off reps go with back_off_percent' })
    else if (v == null || !Number.isInteger(v) || v < 0 || v > ROUTINE_LIMITS.maxReps) problems.push({ field: `${at}.back_off_reps`, problem: `whole reps, 1 to ${ROUTINE_LIMITS.maxReps}, or 0 for the top set's reps` })
    else if (v > 0) slot.backoffReps = v
    else if ('backoffReps' in slot) slot.backoffReps = 0
  }
  if (ex.sets_to_failure != null) {
    const want = ex.sets_to_failure
    const sets = Math.max(1, Number(slot.sets) || 1)
    let sel: FailureSelection | null = null
    if (mode === 'cardio' || mode === 'distance') problems.push({ field: `${at}.sets_to_failure`, problem: 'not for a cardio exercise' })
    else if (want === 'last' || want === 'all') sel = want
    else if (Array.isArray(want) && want.every(n => Number.isInteger(n) && n >= 1 && n <= sets)) sel = [...new Set(want as number[])].sort((a, b) => a - b)
    else problems.push({ field: `${at}.sets_to_failure`, problem: `"last", "all", or a list of set numbers from 1 to ${sets} ([] for none)` })
    if (sel) {
      const fields = failureFieldsOf(sel, sets)
      // The flag and the list never ride together; the one not written is emptied, not deleted
      // (null: failureSetsOf then reads the flag).
      if (fields.lastToFailure) slot.lastToFailure = true
      else if ('lastToFailure' in slot) slot.lastToFailure = false
      if (fields.failureSets) slot.failureSets = fields.failureSets
      else if ('failureSets' in slot) slot.failureSets = null
    }
  }
}

// A slot's warm-ups (#1631), stored the way "Keep these warm-ups" stores them (routines.js
// keepOwnWarmups): `warmup: 'own'` and each row a percent of the work weight, so the block climbs
// with progression. 'auto' is the generator, 'none' (or []) no warm-ups. A load in `unit` becomes a
// percent of the work weight: the one this same call typed (`typedWork`, before it was converted
// and rounded), else the slot's planned one. Problems go to `problems` and leave the slot as it was.
function applyWarmups(S: RoutineProfile, slot: PlanSlot, want: unknown, unit: string, at: string, problems: RoutineProblem[], typedWork: number | null): void {
  if (modeOf(slot) !== 'reps') { problems.push({ field: at, problem: 'warm-up sets are for an exercise done in reps (not a hold or cardio)' }); return }
  if (slot.intensifier?.type === 'restpause') { problems.push({ field: at, problem: 'a rest-pause exercise builds its own warm-up set' }); return }
  if (want === 'auto' || want === 'none' || (Array.isArray(want) && !want.length)) {
    slot.warmup = want === 'auto' ? 'auto' : 'none'
    // Emptied, not taken away: the server puts a missing key back for a writer without stamps
    // (api/sync-stamps.js keepKeys), and `warmupRows` is no key a v1.3.9 app drops. Rows are only
    // read under 'own', so [] and an absent list read the same. `warmupSets` is one it drops.
    if ('warmupRows' in slot) slot.warmupRows = []
    delete slot.warmupSets
    return
  }
  if (!Array.isArray(want)) { problems.push({ field: at, problem: 'a list of warm-up sets, "auto" or "none"' }); return }
  if (want.length > MAX_OWN_WARMUPS) { problems.push({ field: at, problem: `at most ${MAX_OWN_WARMUPS} warm-up sets` }); return }
  const work = Number(slot.weight) || 0
  const profileUnit = S.unit === 'lb' ? 'lb' : 'kg'
  const rows: { wb?: boolean; wp?: number; r: number }[] = []
  want.forEach((row: Record<string, unknown> | null, j: number) => {
    const here = `${at}[${j}]`
    const reps = num(row?.reps)
    if (reps == null || !Number.isInteger(reps) || reps < 1 || reps > OWN_REPS_MAX) { problems.push({ field: `${here}.reps`, problem: `whole reps, 1 to ${OWN_REPS_MAX}` }); return }
    const given = ['percent', 'weight', 'bar'].filter(k => row?.[k] != null)
    if (given.length !== 1) { problems.push({ field: here, problem: 'give exactly one of percent, weight or bar' }); return }
    let out: { wb?: true; wp?: number; r: number }
    if (given[0] === 'bar') {
      if (row!.bar !== true) { problems.push({ field: `${here}.bar`, problem: 'bar: true, or leave it out' }); return }
      out = { wb: true, r: reps }
    } else {
      let pct = num(row!.percent)
      if (given[0] === 'weight') {
        const w = num(row!.weight)
        if (w == null || w < 0) { problems.push({ field: `${here}.weight`, problem: 'must be 0 or more' }); return }
        const own = unit === profileUnit ? w : (unit === 'lb' ? w * LB_TO_KG : w / LB_TO_KG)
        if (own === 0) pct = 0
        else if (typedWork != null && typedWork > 0) pct = (w / typedWork) * 100
        else if (!(work > 0)) { problems.push({ field: `${here}.weight`, problem: 'this exercise has no planned weight to measure the load against: give percent, or a weight for the exercise' }); return }
        else pct = (own / work) * 100
      }
      // Checked before rounding, to a millionth first so float error does not refuse an exact 5 %:
      // a load just above zero is not the body alone, nor 95.4 % a 95 % row.
      if (pct != null) pct = Math.round(pct * 1e6) / 1e6
      if (pct == null || (pct !== 0 && (pct < OWN_PCT_MIN || pct > OWN_PCT_MAX))) {
        problems.push({ field: here, problem: `the load is ${pct == null ? '?' : Math.round(pct * 10) / 10}% of the work weight; a warm-up sits between ${OWN_PCT_MIN}% and ${OWN_PCT_MAX}% (0: the body alone)` })
        return
      }
      out = { wp: Math.round(pct), r: reps }
    }
    const kept = cleanOwnRow(out)
    if (kept) rows.push(kept); else problems.push({ field: here, problem: 'not a warm-up set' })
  })
  if (rows.length !== want.length) return
  slot.warmup = 'own'
  slot.warmupRows = rows
  delete slot.warmupSets
}

// Planned backup exercises for a slot (lib/routine-backups.js: `subs`, up to MAX_BACKUPS).
// Each item resolves by id or name like `exercise` does (including custom exercises made earlier
// in the same call). Empty list clears existing backups by value (`subs: []`, `subCfg: {}`) so
// api/sync-stamps.js keepKeys does not put removed keys back; a slot that never had any stays
// without them. When a subset of existing backups is kept, their own plans in `subCfg` stay too.
function applyBackups(S: RoutineProfile, slot: PlanSlot, want: unknown, at: string, problems: RoutineProblem[], made: CustomExercise[] = []): void {
  if (!Array.isArray(want)) { problems.push({ field: at, problem: 'a list of exercise names or ids ([] to clear)' }); return }
  if (want.length > MAX_BACKUPS) { problems.push({ field: at, problem: `at most ${MAX_BACKUPS} backups per exercise` }); return }
  const profile = made.length ? { ...S, customEx: [...(S.customEx || []), ...made] } : S
  const ids: string[] = []
  let hadError = false
  want.forEach((item: unknown, k: number) => {
    const ref = item && typeof item === 'object' && !Array.isArray(item)
      ? (typeof (item as { id?: unknown }).id === 'string' ? (item as { id: string }).id : '')
      : item
    const found = resolveExercise(profile, ref)
    if (found.problem) {
      hadError = true
      problems.push({ field: `${at}[${k}]`, input: item ?? null, problem: found.problem, ...(found.candidates ? { candidates: found.candidates } : {}) })
      return
    }
    if (found.id === slot.id) {
      hadError = true
      problems.push({ field: `${at}[${k}]`, input: item ?? null, problem: 'cannot be the same exercise as the slot itself' })
      return
    }
    if (!ids.includes(found.id!)) ids.push(found.id!)
  })
  if (hadError) return
  if (ids.length) {
    slot.subs = ids
    if (slot.subCfg && typeof slot.subCfg === 'object') {
      slot.subCfg = cleanBackupConfigs(slot.subCfg, ids)
    }
  } else {
    if ('subs' in slot) slot.subs = []
    if ('subCfg' in slot) slot.subCfg = {}
  }
}

// The slots a list of described exercises stands for. With `old` (an edit), each exercise named
// again takes the next unused slot of that exercise, so repeated slots keep their own settings.
function slotsOf(S: RoutineProfile, list: RoutineExerciseInput[] | null | undefined, old: PlanSlot[] | null, unit: string, speedUnit: string, field: string, problems: RoutineProblem[], routine: { prog?: string } | null = null, made: CustomExercise[] = []): PlanSlot[] {
  if (!Array.isArray(list) || !list.length) { problems.push({ field, problem: 'at least one exercise' }); return [] }
  if (list.length > ROUTINE_LIMITS.maxExercises) { problems.push({ field, problem: `at most ${ROUTINE_LIMITS.maxExercises}` }); return [] }
  const used = new Set<number>()
  const slots = list.map((ex, i) => {
    let base: PlanSlot | null = null
    if (old) {
      const ref = ex?.exercise
      const id = ref == null ? null : (old.find((s, j) => !used.has(j) && s.id === ref) ? ref : resolveExercise(S, ref).id)
      const j = old.findIndex((s, k) => !used.has(k) && s.id === id)
      if (j >= 0) { used.add(j); base = old[j]! }
    }
    return slotOf(S, ex, base, unit, speedUnit, `${field}[${i}]`, problems, routine, made)
  })
  groupSupersets(list, slots, field, problems)
  return slots.filter((s): s is PlanSlot => Boolean(s))
}

// Superset labels (#1257): consecutive exercises with the same `superset` ("A", "B") are one
// group, a pair, a tri-set or a whole circuit. An empty label takes the exercise out of its group;
// no label at all keeps whatever group the slot had. A group whose members already shared one
// group keeps it, its name and its rest between rounds; a new one gets a fresh id (the routine
// editor's 'sg' + id) and none of the meta its members brought from elsewhere.
// What this file writes instead of taking a key away. A routine written through the MCP goes to the
// server without `stamped: true`, so keepKeys (api/sync-stamps.js) puts back every key the stored
// copy has and the sent one lacks — and V139_DROPS cannot name these, since a v1.3.9 app does not
// know them and would wipe them (#1746). The empty value is what every reader already takes as "not
// set", the way routine-folders.js stores `folder: ''` (#1740). `sg` itself is in that list and is
// still dropped: a slot out of its group is one every older app reads the same way.
const EMPTY_META = { sgName: '', sgRest: 0, sgGap: 0, sgCircuit: null }

function clearGroupMeta(e: PlanSlot): void {
  delete e.sg
  Object.assign(e, EMPTY_META)
}

// The meta `cleanupSg` took away from a slot that had it, back as the empty value.
function keepCleared(before: PlanSlot[], ex: PlanSlot[]): void {
  ex.forEach((s, i) => {
    const o = before[i]
    if (!o) return
    for (const [k, v] of Object.entries(EMPTY_META)) if (k in o && !(k in s)) s[k] = v
  })
}

function groupSupersets(list: (RoutineExerciseInput | null | undefined)[], slots: (PlanSlot | null)[], field: string, problems: RoutineProblem[]): void {
  const labels = list.map(ex => (ex?.superset == null ? null : clean(String(ex.superset), SG_LABEL_MAX).toLowerCase()))
  if (labels.every(l => l == null)) return
  const runs = new Map<string, number[]>()
  labels.forEach((l, i) => {
    if (!l) return
    const run = runs.get(l)
    if (run && run[run.length - 1] !== i - 1) { problems.push({ field: `${field}[${i}].superset`, input: list[i]!.superset, problem: 'the exercises of one superset go next to each other' }); return }
    if (run) run.push(i); else runs.set(l, [i])
  })
  if (problems.length) return
  const taken = new Set(slots.map(s => s?.sg).filter(Boolean))
  labels.forEach((l, i) => {
    if (l === '' && slots[i]) clearGroupMeta(slots[i])
  })
  for (const run of runs.values()) {
    // (no problem said: every member's slot is there)
    const members = run.map(i => slots[i]!)
    const kept = members[0]!.sg
    if (kept && members.every(m => m.sg === kept) && slots.filter(x => x?.sg === kept).length === members.length) continue
    let sg: string
    do sg = 'sg' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7)
    while (taken.has(sg))
    taken.add(sg)
    for (const m of members) { clearGroupMeta(m); m.sg = sg }
  }
}

// The exercises a call made, into the profile, once nothing in the call has a problem.
function keepMade(S: RoutineProfile, made: CustomExercise[]): void {
  if (made.length) S.customEx = [...(S.customEx || []), ...made]
}

function placeOnWeekdays(S: RoutineProfile, id: string, days: number[]): void {
  S.week = S.week && typeof S.week === 'object' ? S.week : {}
  for (let d = 0; d < 7; d++) {
    const ids = ([] as (string | null)[]).concat((S.week as Record<number, string[] | undefined>)[d] ?? []).filter(x => x != null && x !== '')
    const has = ids.includes(id)
    const want = days.includes(d)
    if (has === want) continue
    const next = want ? [...ids, id] : ids.filter(x => x !== id)
    if (next.length) (S.week as Record<number, string[]>)[d] = next as string[]; else delete (S.week as Record<number, string[]>)[d]
  }
}

// The folder a routine is filed in (#1740, lib/routine-folders.js), as Plan stores it: the name
// tidied, a longer one than Plan takes said rather than cut, and in the spelling of a folder already
// in use when one matches without case, so "abf" joins "ABF" the way Plan groups them. `others`: the
// routines to match against (not the one being changed). → the name ('' for none), or null after a
// problem was said.
function routineFolder(v: unknown, others: PlanRoutine[], problems: RoutineProblem[]): string | null {
  if (typeof v !== 'string') { problems.push({ field: 'folder', problem: 'a folder is a name, or "" for no folder' }); return null }
  const name = tidyFolder(v)
  if (name.length > FOLDER_MAX) { problems.push({ field: 'folder', problem: `at most ${FOLDER_MAX} characters` }); return null }
  return foldersOf(others).find((f: string) => f.toLowerCase() === name.toLowerCase()) || cleanFolder(name)
}

// The note for the whole routine (#1742, lib/routine-note.ts), cleaned the way the editor cleans
// it. → the note ('' for none), or null after a problem was said.
function routineNoteInput(v: unknown, problems: RoutineProblem[]): string | null {
  if (v == null) return ''
  if (typeof v !== 'string') { problems.push({ field: 'note', problem: 'a note is text, or "" for none' }); return null }
  if (v.trim().length > ROUTINE_NOTE_MAX) { problems.push({ field: 'note', problem: `at most ${ROUTINE_NOTE_MAX} characters` }); return null }
  return cleanRoutineNote(v)
}

// The routine's own rule (#1258): one of the reps rules, or 'default' for the profile's. → the
// rule to store, or null (none given, 'default', or a problem said).
function routinePolicy(v: string | null | undefined, problems: RoutineProblem[]): string | null {
  if (v == null || v === 'default') return null
  // A training-max rule needs a TM per lift: it is an exercise's own rule, never a routine's.
  if (!ROUTINE_POLICIES.includes(v)) { problems.push({ field: 'policy', problem: `one of ${ROUTINE_POLICIES.join(', ')}, or default` }); return null }
  return v
}

/**
 * A new routine into `S` (mutated), and the exercises it made (`created`, create_custom). `input`:
 * { name, exercises: [{ exercise, create_custom?, body_part?, sets?, reps? | seconds?,
 * reps_min?, policy?, superset?, bands?, weight?, rest_sec?, minutes?, speed?, incline?, note?,
 * training_max?, training_max_increment?, accumulation_percent?, intensification_*?,
 * back_off_percent?, back_off_reps?, sets_to_failure? }], policy?, folder?, note?, weekdays?, unit?,
 * speed_unit? }. → { routine } or { problems } (S untouched).
 */
export function createRoutine(S: RoutineProfile, input: RoutineInput | null | undefined, { id }: { id?: string } = {}): { routine: PlanRoutine; created: CustomExercise[]; problems?: undefined } | { problems: RoutineProblem[]; routine?: undefined } {
  const problems: RoutineProblem[] = []
  const name = clean(input?.name, ROUTINE_LIMITS.maxName)
  if (!name) problems.push({ field: 'name', problem: 'a routine needs a name' })
  if ((S.routines || []).some(r => r && String(r.name || '').toLowerCase() === name.toLowerCase())) {
    problems.push({ field: 'name', problem: 'a routine with this name exists already; update it, or pick another name' })
  }
  const unit = input?.unit === 'lb' || input?.unit === 'kg' ? input.unit : S.unit === 'lb' ? 'lb' : 'kg'
  const speedUnit = input?.speed_unit === 'kmh' || input?.speed_unit === 'mph' ? input.speed_unit : speedUnitOf(S)
  const prog = routinePolicy(input?.policy, problems)
  const made: CustomExercise[] = []
  const ex = slotsOf(S, input?.exercises, null, unit, speedUnit, 'exercises', problems, prog ? { prog } : null, made)
  const days: Weekdays = input?.weekdays == null ? { days: null } : weekdaysOf(input.weekdays)
  if (days.problem) problems.push({ field: 'weekdays', problem: days.problem })
  const folder = input?.folder == null ? null : routineFolder(input.folder, S.routines || [], problems)
  const note = routineNoteInput(input?.note, problems)
  if (problems.length) return { problems }
  const routine: PlanRoutine = { id: id || 'mr' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6), name, emoji: 'figureStrength', ...(prog ? { prog } : {}), ...(folder ? { folder } : {}), ...(note ? { note } : {}), ex }
  cleanupSg(routine.ex)
  keepMade(S, made)
  S.routines = [...(S.routines || []), routine]
  if (days.days) placeOnWeekdays(S, routine.id, days.days)
  return { routine, created: made }
}

/**
 * An existing routine changed in `S` (mutated). `patch`: { name?, exercises? (the whole new list),
 * add_exercises? (appended), policy?, folder? ('' takes it out of its folder), note? ('' clears
 * it), weekdays? (the days
 * it is on, all of them), unit?, speed_unit? }.
 */
export function updateRoutine(S: RoutineProfile, routineId: string, patch: RoutinePatch | null | undefined): { routine: PlanRoutine; created: CustomExercise[]; problems?: undefined } | { problems: RoutineProblem[]; routine?: undefined } {
  const i = (S.routines || []).findIndex(r => r && r.id === routineId)
  if (i < 0) return { problems: [{ field: 'routine_id', problem: 'no routine with this id; list_routines has them' }] }
  const old = S.routines[i]!
  const problems: RoutineProblem[] = []
  const next: PlanRoutine = { ...old }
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
    else if (patch!.policy === 'default') next.prog = ''
  }
  const oldEx = Array.isArray(old.ex) ? old.ex : []
  const made: CustomExercise[] = []
  if (patch?.exercises != null) next.ex = slotsOf(S, patch.exercises, oldEx, unit, speedUnit, 'exercises', problems, next, made)
  if (patch?.add_exercises != null) next.ex = [...(next.ex || oldEx), ...slotsOf(S, patch.add_exercises, null, unit, speedUnit, 'add_exercises', problems, next, made)]
  if ((next.ex || []).length > ROUTINE_LIMITS.maxExercises) problems.push({ field: 'exercises', problem: `at most ${ROUTINE_LIMITS.maxExercises}` })
  const days: Weekdays = patch?.weekdays == null ? { days: null } : weekdaysOf(patch.weekdays)
  if (days.problem) problems.push({ field: 'weekdays', problem: days.problem })
  if (patch?.folder != null) {
    const folder = routineFolder(patch.folder, S.routines.filter((_, j) => j !== i), problems)
    // Out of its folder is the name emptied, never the key taken away: the MCP writes without
    // stamps, and for such a writer the server puts back a key the stored copy has and the sent one
    // lacks (api/sync-stamps.js keepKeys; `folder` is no key a v1.3.9 app drops, #1746), so the
    // folder would come back. Every reader takes '' as no folder (folderOf). A routine that never
    // had one gets no key at all.
    if (folder != null && (folder || 'folder' in old)) next.folder = folder
  }
  if (patch?.note != null) {
    // Cleared by value for the same reason: `note: ''`, which routineNoteOf reads as none.
    const note = routineNoteInput(patch.note, problems)
    if (note != null && (note || 'note' in old)) next.note = note
  }
  if (problems.length) return { problems }
  if (next.ex !== old.ex) {
    next.ex = next.ex.map(s => ({ ...s }))
    const before = next.ex.map(s => ({ ...s }))
    cleanupSg(next.ex)
    keepCleared(before, next.ex)
  }
  const routines = [...S.routines]
  routines[i] = next
  S.routines = routines
  keepMade(S, made)
  if (days.days) placeOnWeekdays(S, routineId, days.days)
  return { routine: next, created: made }
}

/** A routine gone from `S` (mutated), off every weekday and date it was planned on. */
export function removeRoutine(S: RoutineProfile, routineId: string): { routine: PlanRoutine; dropped: unknown; problems?: undefined } | { problems: RoutineProblem[]; routine?: undefined } {
  const r = (S.routines || []).find(x => x && x.id === routineId)
  if (!r) return { problems: [{ field: 'routine_id', problem: 'no routine with this id; list_routines has them' }] }
  S.routines = [...S.routines]
  S.week = { ...(S.week || {}) }
  S.dayPlan = { ...(S.dayPlan || {}) }
  if (S.dayPlanIds) S.dayPlanIds = { ...S.dayPlanIds }
  const dropped = deleteRoutine(S, routineId)
  return { routine: r, dropped }
}

/** The weekdays a routine is planned on, as names. */
export const routineWeekdays = (S: RoutineProfile | null | undefined, id: unknown): string[] => WEEKDAYS.filter((_, d) => ([] as unknown[]).concat((S?.week as Record<number, unknown> | undefined)?.[d] ?? []).includes(id))
