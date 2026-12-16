// A session described rather than tapped through ("dumbbell curls, 12 kg, 12/12/10") turned into
// the workout the app would have saved had it been logged on the phone. Written for the MCP
// server's log_workout tool, which hands it a structured description an LLM read out of what the
// user said, and kept here, pure and beside its test, because it decides what lands in the history.
//
// It follows the finish sheet (sheets.jsx finishWorkout) step for step, not the CSV importer: one
// session someone just did is the app's own kind of workout, so a session logged for today gets
// its PR badges and moves the confirmed weights the way Finish does, and one logged into the past
// is a backfill — badges held against the history around it (rebuildPrHistory), confirmed weights
// left alone. A common name resolves the way an import resolves it, to the catalogue's default
// variant ("shoulder press" is the barbell one), and the reply says which; what it does not do is
// pick between names the catalogue spells alike or invent an exercise: those come back as a
// problem to put to the user instead of a workout filed under the wrong lift.
import { EXIDX, canonicalExId, betterWeight, beatsWeight, isCardio, allExercises } from './exercises.ts'
import { ALL_EQUIPMENT } from './equipment.js'
import { mergedInto } from './exercise-merge.js'
import { exerciseCandidates, importId, bpFromName } from './import-csv.js'
import { bestWeightFor, bestWeightForEntry, workoutVolume, EFFORT } from './history.ts'
import { buildCompletedWorkout } from './finish-workout.ts'
import { supersetLabel, supersetUnits, misplacedLabels } from './history/supersets.ts'
import { withMeaning, entryDbLoad } from './dumbbells.ts'
import { isWarmupRow } from './workout-model.ts'
import { insertChronological, backfillStart } from './backfill.js'
import { rebuildPrHistory } from './workout-date.ts'
import { stampWorkout } from './sync-merge.ts'
import { exerciseMuscleSnapshot, MUSCLES, inMuscleOrder, MUSCLE_MODEL } from './muscles.ts'
import { fromSpeed, speedUnitOf, KMH_PER_MPH } from './speed.js'
import { clampIncline, inclineFits } from './incline.js'
import type { Entry, ISODate, SetRow, State, WeightUnit, Workout } from '../types/model.ts'

/** One of the profile's own exercises (S.customEx). */
export interface CustomExercise {
  id: string
  n: string
  custom?: boolean
  eq?: string
  tg?: string
  desc?: string
  bp?: string | null
  [key: string]: unknown
}

/** The profile, with what logging a workout reads and writes beyond types/model.ts. */
export interface LogProfile extends State {
  customEx?: CustomExercise[]
  exWeights?: Record<string, { w?: number; d?: ISODate; [key: string]: unknown }>
  /** The device's save stamp (useStore persist). */
  _ts?: number
}

/** One described set (the MCP tool's schema; anything else is refused here too). */
export interface LoggedSetInput {
  reps?: number | null
  seconds?: number | null
  weight?: number | null
  warmup?: boolean
  failure?: boolean
  rir?: number | null
  rpe?: number | null
  minutes?: number | null
  speed?: number | null
  distance?: number | null
  incline?: number | null
  [key: string]: unknown
}

export interface LoggedExerciseInput {
  exercise?: unknown
  createCustom?: boolean
  bodyPart?: string | null
  note?: string | null
  /** A superset label ("A"): neighbours with the same one were done as one superset. */
  superset?: string | null
  sets: LoggedSetInput[]
}

/** A described session (buildLoggedWorkout). */
export interface LoggedWorkoutInput {
  date?: unknown
  start?: string | null
  durationMin?: number | null
  name?: string | null
  note?: string | null
  unit?: string | null
  speedUnit?: string | null
  exercises?: LoggedExerciseInput[]
}

export interface LogProblem {
  field: string
  problem: string
  exercise?: unknown
  candidates?: unknown[]
  /** The value refused, when echoing it helps the caller find it (a misplaced superset label). */
  input?: unknown
}

export interface ResolvedExercise {
  input: unknown
  id: string
  name: string
  mode: string
  weightMeans?: string
  created?: true
}

/** `kind` on a library hit: 'alias' or 'exact' when the name is the library's own, 'near' when
 *  only every word of it is in a longer name. `ambiguous` on a problem: the name means several. */
export type ExerciseHit =
  | { id: string; name: string; custom?: true; created?: true; kind?: string; problem?: undefined; candidates?: undefined; ambiguous?: undefined }
  | { problem: string; candidates?: { id: string; name: string; equipment?: string | null; bodyPart?: string | null }[]; ambiguous?: true; id?: undefined; name?: undefined; custom?: undefined; created?: undefined; kind?: undefined }

export interface BuiltWorkout {
  workout: Workout
  past: boolean
  customEx: CustomExercise[]
  resolved: ResolvedExercise[]
}

interface ProfileUnit {
  toKg (w: number): number
  convert (w: number): number
}

const LB_TO_KG = 0.45359237
// The importer's bounds (import-csv.js MAX_KG / MAX_REPS): nobody lifts 2 t or does 1,000 reps.
export const LOG_LIMITS = { maxKg: 2000, maxReps: 1000, maxSec: 6 * 3600, maxSets: 50, maxExercises: 40, maxDurationMin: 24 * 60, maxCardioMin: 360, maxKmh: 60, maxIncline: 40 }
export const BODY_PARTS = ['back', 'cardio', 'chest', 'lower arms', 'lower legs', 'neck', 'shoulders', 'upper arms', 'upper legs', 'waist']
/** The longest name a user's own exercise is made with, here and in the routine tools. */
export const CUSTOM_NAME_MAX = 80

// The least a "just did" squeezed in after today's last session lasts.
const MIN_ROOM_MS = 5 * 60000
const ISO = /^\d{4}-\d{2}-\d{2}$/
const HHMM = /^([01]\d|2[0-3]):([0-5]\d)$/
const localIso = (t: number | Date): ISODate => {
  const d = new Date(t)
  return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0')
}
const nameKey = (n: unknown): string => String(n || '').toLowerCase().replace(/\s+/g, ' ').trim()
// Enough to tell candidates apart when the user is asked: the catalogue spells some names twice.
const candidateOf = (id: string) => ({ id, name: EXI[id]!.n, equipment: EXI[id]!.eq || null, bodyPart: EXI[id]!.bp || null })
// The catalogue by id (lib/exercises.js), as this file reads it.
const EXI = EXIDX as Record<string, { n: string; eq?: string; bp?: string } | undefined>
const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null)

/**
 * The exercise a reference names: a catalogue id (a drawing alias filed under its canonical id,
 * as the importer does), one of the profile's own exercises by id or by name, else a catalogue
 * name that means exactly one entry. Anything else is a problem with the candidates to choose from.
 */
export function resolveExercise(S: LogProfile, ref: unknown): ExerciseHit {
  const text = String(ref ?? '').trim()
  if (!text) return { problem: 'no exercise named' }
  const customs = (S.customEx || []).filter(c => c && c.id)
  const own = customs.find(c => c.id === text)
  if (own) return { id: own.id, name: own.n, custom: true }
  // Own keys only: `constructor` or `__proto__` is on every object and names no exercise.
  const canon = canonicalExId(text)
  if (Object.hasOwn(EXIDX, text) && Object.hasOwn(EXIDX, canon)) return { id: canon, name: EXI[canon]!.n }
  // Compared as stored: an exercise made from a longer name keeps its first CUSTOM_NAME_MAX
  // characters, and the same long name has to find it again instead of making it twice.
  const named = customs.filter(c => nameKey(c.n) === nameKey(text.slice(0, CUSTOM_NAME_MAX)))
  if (named.length === 1) return { id: named[0]!.id, name: named[0]!.n, custom: true }
  if (named.length > 1) {
    return { problem: 'several of your own exercises have this name; pass one id', ambiguous: true, candidates: named.map(c => ({ id: c.id, name: c.n })) }
  }
  const { id, candidates, kind } = exerciseCandidates(text)
  if (id && EXI[id]) return { id, name: EXI[id]!.n, kind }
  return {
    problem: kind === 'none' || !candidates.length
      ? 'no exercise in the library matches' + (candidates.length ? '; these only share a word with it' : '')
      : 'more than one exercise matches; pass one id',
    candidates: candidates.filter((c: string) => EXI[c]).map(candidateOf),
    // The library's own name for several entries ("pull up"): a question for the user, never a
    // new exercise of that name.
    ...(kind === 'exact' && candidates.length ? { ambiguous: true as const } : {}),
  }
}

/**
 * One of the profile's own exercises made from a name the library does not have (log_workout's and
 * the routine tools' create_custom, and create_exercise), or the problem with it. The body part is
 * the one given, else read off the name. The id comes from the name, like an import's, so the same
 * name made twice before a sync, or by two of the tools, is one exercise.
 */
export function newCustomExercise(name: unknown, bodyPart?: unknown): { custom: CustomExercise; problem?: undefined } | { problem: string; custom?: undefined } {
  const n = String(name ?? '').trim().slice(0, CUSTOM_NAME_MAX)
  const bp = (bodyPart ?? bpFromName(n)) as string | null
  if (!BODY_PARTS.includes(bp as string)) return { problem: `needed for a new exercise: one of ${BODY_PARTS.join(', ')}` }
  return { custom: { id: importId('mc', nameKey(n)), n, custom: true, eq: 'custom', tg: '', desc: '', bp } }
}

export interface NewExerciseInput {
  name?: unknown
  body_part?: unknown
  equipment?: unknown
  description?: unknown
  primary_muscles?: unknown
  secondary_muscles?: unknown
}

type Candidate = { id: string; name: string | null; equipment?: string | null; bodyPart?: string | null }

/**
 * create_exercise: one of the profile's own exercises added to `S.customEx` (mutated), with no
 * session and no routine. A name the library or the profile already has, in any case, is refused
 * with the id to use, as the app's own form refuses it; so is one the other tools would file under
 * an existing exercise. → { exercise, close_matches? } or { problems } (S untouched).
 */
export function createCustomExercise(S: LogProfile, input: NewExerciseInput | null | undefined): { exercise: CustomExercise; close_matches?: Candidate[]; problems?: undefined } | { problems: LogProblem[]; exercise?: undefined } {
  const raw = String(input?.name ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim()
  if (!raw) return { problems: [{ field: 'name', problem: 'an exercise needs a name' }] }
  if (raw.length > CUSTOM_NAME_MAX) return { problems: [{ field: 'name', problem: `at most ${CUSTOM_NAME_MAX} characters` }] }
  const all = allExercises(S) as { id: string; n: string }[]
  const dup = all.find(e => nameKey(e.n) === nameKey(raw))
  if (dup) return { problems: [{ field: 'name', problem: 'this exercise already exists; use its id', candidates: [{ id: dup.id, name: dup.n }] }] }
  // Matched the way log_workout and create_custom match it, so a name they would file under an
  // existing exercise ("skull crusher", "push up") is not made as a new one here.
  const hit = resolveExercise(S, raw)
  if (hit.ambiguous) return { problems: [{ field: 'name', problem: 'this name already means more than one exercise; use one of these ids', candidates: hit.candidates }] }
  if (hit.id && hit.kind !== 'near') {
    return { problems: [{ field: 'name', candidates: [hit.custom ? { id: hit.id, name: hit.name } : candidateOf(hit.id)],
      problem: hit.custom ? 'you already have this exercise; use its id' : `the library already has this as "${hit.name}"; use its id, or a more specific name if it is a different exercise` }] }
  }
  // Every word of it in a longer library name: made, with those listed for the user to check.
  const close: Candidate[] = hit.kind === 'near' && hit.id ? [candidateOf(hit.id)] : []
  const made = newCustomExercise(raw, input?.body_part)
  if (made.problem) return { problems: [{ field: 'body_part', problem: made.problem }] }
  const custom = made.custom!
  if (input?.equipment != null && !(ALL_EQUIPMENT as string[]).includes(input.equipment as string)) return { problems: [{ field: 'equipment', problem: `one of ${(ALL_EQUIPMENT as string[]).join(', ')}` }] }
  const muscles = (v: unknown): string[] => [...new Set(Array.isArray(v) ? v.map(String) : [])]
  const prim0 = muscles(input?.primary_muscles), sec0 = muscles(input?.secondary_muscles)
  const unknown = [...prim0, ...sec0].filter(m => !(MUSCLES as string[]).includes(m))
  if (unknown.length) return { problems: [{ field: 'muscles', problem: `not muscles the app knows: ${unknown.join(', ')}` }] }
  // The id comes from the name it was first made under: one renamed or merged away since still holds it.
  const into = mergedInto(S, custom.id) as string
  const held = (S.customEx || []).some(c => c?.id === custom.id) ? custom.id : into !== custom.id ? into : null
  if (held) return { problems: [{ field: 'name', problem: 'an exercise first made under this name is still yours, renamed or merged; use its id', candidates: [{ id: held, name: all.find(e => e.id === held)?.n ?? null }] }] }
  if (input?.equipment != null) custom.eq = input.equipment as string
  const desc = String(input?.description ?? '').trim().slice(0, 1000)
  if (desc) custom.desc = desc
  // Stored as the app's form stores them (sheets.jsx save). Without any, muscle_balance scores it
  // from its body part, as it does one made in the form with none picked.
  if (prim0.length || sec0.length || custom.bp === 'cardio') {
    const prim: string[] = custom.bp === 'cardio' ? ['cardiovascular system'] : inMuscleOrder(prim0)
    const sm: string[] = inMuscleOrder(sec0.filter(m => !prim.includes(m)))
    Object.assign(custom, { tg: prim0.find(m => prim.includes(m)) || prim[0] || '', sm, muscleGroups: [...prim, ...sm], primaries: prim, secondaries: sm, mv: MUSCLE_MODEL })
  }
  S.customEx = [...(S.customEx || []), custom]
  return { exercise: custom, ...(close.length ? { close_matches: close } : {}) }
}

// One described set as the row the app stores, or a reason it cannot be one. `mode` is the
// exercise's: reps and seconds are two different exercises' worth of meaning, never one row.
function rowOf(set: LoggedSetInput, mode: string, toProfile: ProfileUnit): { row: SetRow; problem?: undefined } | { problem: string; row?: undefined } {
  const reps = num(set.reps), secs = num(set.seconds), weight = set.weight == null ? 0 : num(set.weight)
  if (weight == null || weight < 0) return { problem: 'weight must be a number of 0 or more' }
  const kg = toProfile.toKg(weight)
  if (kg > LOG_LIMITS.maxKg) return { problem: `weight over ${LOG_LIMITS.maxKg} kg` }
  const row: SetRow = mode === 'time'
    ? { sec: secs, w: toProfile.convert(weight), done: true }
    : { w: toProfile.convert(weight), r: reps, done: true }
  if (set.warmup === true) row.phase = 'warmup'
  if (set.failure === true) {
    if (set.warmup === true) return { problem: 'a warm-up set is not taken to failure' }
    row.failure = true
  }
  if (set.rir != null || set.rpe != null) {
    if (mode === 'time') return { problem: 'effort (RIR/RPE) is logged on rep sets only' }
    if (set.rir != null && set.rpe != null) return { problem: 'give RIR or RPE, not both' }
    const kind = set.rir != null ? 'rir' as const : 'rpe' as const
    const v = num(set[kind]), e = EFFORT[kind]
    if (v == null || v < e.min || v > e.max) return { problem: `${e.hd} must be between ${e.min} and ${e.max}` }
    row[kind] = v
  }
  return { row }
}

// A cardio exercise's described sets as the rows the app stores: { min, speed (km/h), km?, incline?,
// rpe?, done }, as a cardio set finished on the phone. Minutes are whole, as the app's stepper is;
// a distance stands in for the speed (and is kept, lib/distance.js); no weight, reps or RIR.
function cardioRows(sets: LoggedSetInput[], at: string, ex: unknown, speedUnit: string, problems: LogProblem[]): SetRow[] | null {
  const rows: SetRow[] = []
  const before = problems.length
  const distUnit = speedUnit === 'mph' ? 'mi' : 'km'
  sets.forEach((s, j) => {
    const where = `${at}.sets[${j}]`
    for (const k of ['reps', 'seconds', 'weight', 'rir']) if (s?.[k] != null) { problems.push({ field: where, problem: `a cardio set is minutes (and speed or distance), not ${k}` }); return }
    if (s?.warmup === true || s?.failure === true) { problems.push({ field: where, problem: 'a cardio set is not a warm-up or taken to failure' }); return }
    const min = num(s?.minutes)
    if (!Number.isInteger(min) || min! < 1 || min! > LOG_LIMITS.maxCardioMin) { problems.push({ field: where + '.minutes', problem: `whole minutes, 1–${LOG_LIMITS.maxCardioMin}` }); return }
    if (s.speed != null && s.distance != null) { problems.push({ field: where, problem: 'give the speed or the distance, not both' }); return }
    const row: { min: number; speed: number; done: boolean; km?: number; incline?: number; rpe?: number } = { min: min!, speed: 0, done: true }
    if (s.speed != null) {
      const v = num(s.speed)
      if (v == null || v < 0) { problems.push({ field: where + '.speed', problem: 'must be 0 or more' }); return }
      row.speed = fromSpeed(v, speedUnit)
    } else if (s.distance != null) {
      const d = num(s.distance)
      if (d == null || d <= 0) { problems.push({ field: where + '.distance', problem: 'must be more than 0' }); return }
      const km = distUnit === 'mi' ? d * KMH_PER_MPH : d
      row.km = Math.round(km * 10000) / 10000
      row.speed = Math.round(km / (min! / 60) * 100) / 100
    }
    if (row.speed > LOG_LIMITS.maxKmh) { problems.push({ field: where, problem: `over ${LOG_LIMITS.maxKmh} km/h: check the unit (speed_unit) or the minutes` }); return }
    if (s.incline != null) {
      if (!inclineFits(ex)) { problems.push({ field: where + '.incline', problem: 'this exercise has no incline (a bike or a rower)' }); return }
      const g = clampIncline(s.incline)
      // a null num() compares as 0: inside the range, and clampIncline already said no to it
      if (g == null || num(s.incline)! < 0 || num(s.incline)! > LOG_LIMITS.maxIncline) { problems.push({ field: where + '.incline', problem: `percent, 0–${LOG_LIMITS.maxIncline}` }); return }
      if (g > 0) row.incline = g
    }
    if (s.rpe != null) {
      const v = num(s.rpe), e = EFFORT.rpe
      if (v == null || v < e.min || v > e.max) { problems.push({ field: where + '.rpe', problem: `RPE must be between ${e.min} and ${e.max}` }); return }
      row.rpe = v
    }
    rows.push(row)
  })
  return problems.length > before ? null : rows
}

/**
 * Build the workout a description stands for, against profile `S`, without touching it.
 *
 * `input`: { date: 'YYYY-MM-DD', start?: 'HH:MM', durationMin?, name?, note?, unit?: 'kg'|'lb',
 *   exercises: [{ exercise, createCustom?, bodyPart?, note?,
 *     sets: [{ reps? | seconds?, weight?, warmup?, failure?, rir? | rpe? }] }] }
 *
 * Returns { workout, past, customEx, resolved } or { problems }: every problem in the whole
 * description at once, so one round trip to the user settles them all.
 *
 * `unit` is what a description without its own unit is read in, and `meanings` what each
 * dumbbell weight means (exercise id → 'as' | 'each' | 'total'). The caller fixes both once per
 * request, from the profile as it first read it: another device switching kg ↔ lb, or a
 * dumbbell default from each to total, between two attempts must not change what the same 20 is.
 */
export function buildLoggedWorkout(S: LogProfile, input: LoggedWorkoutInput | null | undefined, { now = Date.now(), unit: fallbackUnit, meanings }: { now?: number; unit?: unknown; meanings?: Record<string, string> | null } = {}): BuiltWorkout | { problems: LogProblem[] } {
  const problems: LogProblem[] = []
  const today = localIso(now)
  const date = input?.date
  if (typeof date !== 'string' || !ISO.test(date) || localIso(new Date(date + 'T12:00:00')) !== date) {
    problems.push({ field: 'date', problem: 'must be a real YYYY-MM-DD date' })
  } else if (date > today) problems.push({ field: 'date', problem: 'is in the future' })
  if (input?.start != null && !HHMM.test(String(input.start))) problems.push({ field: 'start', problem: 'must be HH:MM (24 h)' })
  const dur = input?.durationMin
  if (dur != null && !((num(dur) ?? 0) > 0 && dur <= LOG_LIMITS.maxDurationMin)) problems.push({ field: 'durationMin', problem: `must be 1–${LOG_LIMITS.maxDurationMin} minutes` })
  const profileUnit = S.unit === 'lb' ? 'lb' : 'kg'
  const unit = input?.unit == null ? (fallbackUnit === 'lb' || fallbackUnit === 'kg' ? fallbackUnit : profileUnit) : input.unit
  if (unit !== 'kg' && unit !== 'lb') problems.push({ field: 'unit', problem: "must be 'kg' or 'lb'" })
  // Cardio speeds and distances: in the unit given, else the profile's speed unit; stored in km/h and km.
  const speedUnit = input?.speedUnit == null ? speedUnitOf(S) : input.speedUnit
  if (speedUnit !== 'kmh' && speedUnit !== 'mph') problems.push({ field: 'speedUnit', problem: "must be 'kmh' or 'mph'" })
  const toProfile: ProfileUnit = {
    toKg: w => (unit === 'lb' ? w * LB_TO_KG : w),
    // Converted only when the description is in the other unit, to the tenth the importer keeps.
    convert: w => (unit === profileUnit ? w : Math.round((unit === 'lb' ? w * LB_TO_KG : w / LB_TO_KG) * 10) / 10),
  }
  const exercises = Array.isArray(input?.exercises) ? input.exercises : []
  if (!exercises.length) problems.push({ field: 'exercises', problem: 'at least one exercise' })
  if (exercises.length > LOG_LIMITS.maxExercises) problems.push({ field: 'exercises', problem: `at most ${LOG_LIMITS.maxExercises}` })

  const customEx: CustomExercise[] = []
  const resolved: ResolvedExercise[] = []
  const entries: Entry[] = []
  exercises.slice(0, LOG_LIMITS.maxExercises).forEach((ex, i) => {
    const at = `exercises[${i}]`
    let hit = resolveExercise({ ...S, customEx: [...(S.customEx || []), ...customEx] }, ex?.exercise)
    // A name that means several exercises is a question, never a new one.
    if (hit.problem && !hit.ambiguous && ex?.createCustom === true && String(ex?.exercise ?? '').trim()) {
      const made = newCustomExercise(ex.exercise, ex.bodyPart)
      if (made.problem) {
        problems.push({ field: at + '.bodyPart', problem: made.problem })
        return
      }
      const c = made.custom!
      customEx.push(c)
      hit = { id: c.id, name: c.n, custom: true, created: true }
    }
    // (hit.problem is never '': past this, hit is an exercise)
    if (hit.problem) {
      problems.push({ field: at + '.exercise', exercise: ex?.exercise ?? null, problem: hit.problem, ...(hit.candidates ? { candidates: hit.candidates } : {}) })
      return
    }
    const sets = Array.isArray(ex.sets) ? ex.sets : []
    if (!sets.length || sets.length > LOG_LIMITS.maxSets) {
      problems.push({ field: at + '.sets', problem: `1–${LOG_LIMITS.maxSets} sets` })
      return
    }
    const own = [...(S.customEx || []), ...customEx].find(c => c?.id === hit.id!)
    if (isCardio(hit.id!) || own?.bp === 'cardio') {
      const rows = cardioRows(sets, at, own || EXI[hit.id!], speedUnit, problems)
      if (!rows) return
      const note = String(ex.note ?? '').trim().slice(0, 280)
      entries.push({ id: hit.id!, sets: rows, target: { id: hit.id!, mode: 'cardio' }, ...(note ? { note } : {}) })
      resolved.push({ input: ex.exercise, id: hit.id!, name: hit.name!, mode: 'cardio', ...(hit.created ? { created: true } : {}) })
      return
    }
    if (sets.some(st => st?.minutes != null || st?.speed != null || st?.distance != null || st?.incline != null)) {
      problems.push({ field: at + '.sets', problem: 'minutes, speed, distance and incline are for cardio exercises; this one takes reps or seconds' })
      return
    }
    const timed = sets.some(s => s?.seconds != null), counted = sets.some(s => s?.reps != null)
    if (timed && counted) {
      problems.push({ field: at + '.sets', problem: 'every set is reps or every set is seconds, not a mix' })
      return
    }
    const mode = timed ? 'time' : 'reps'
    const rows: SetRow[] = []
    sets.forEach((s, j) => {
      const where = `${at}.sets[${j}]`
      const v = mode === 'time' ? num(s?.seconds) : num(s?.reps)
      const ok = mode === 'time'
        ? v != null && v >= 1 && v <= LOG_LIMITS.maxSec
        : Number.isInteger(v) && v! >= 1 && v! <= LOG_LIMITS.maxReps
      if (!ok) {
        problems.push({ field: where, problem: mode === 'time' ? `seconds must be 1–${LOG_LIMITS.maxSec}` : `reps must be a whole number 1–${LOG_LIMITS.maxReps}` })
        return
      }
      const { row, problem } = rowOf(s, mode, toProfile)
      if (problem) problems.push({ field: where, problem })
      else rows.push(mode === 'time' ? { ...row, sec: Math.round(v!) } : row!)
    })
    // The meaning of a dumbbell weight is stamped the way a freestyle entry gets it (sheets.jsx
    // swapActiveWorkoutExercise): the exercise's own default, so "20 each" stays 20 each.
    const cfg: { id: string; mode?: string } = mode === 'time' ? { id: hit.id!, mode: 'time' } : { id: hit.id! }
    const fixed = meanings && Object.hasOwn(meanings, hit.id!) ? meanings[hit.id!] : null
    const target: { id: string; mode?: string; dbLoad?: string } = fixed === 'each' || fixed === 'total' ? { ...cfg, dbLoad: fixed } : fixed === 'as' ? cfg : withMeaning(S, cfg, hit.id!)
    const note = String(ex.note ?? '').trim().slice(0, 280)
    entries.push({ id: hit.id!, sets: rows, target, ...(note ? { note } : {}) })
    resolved.push({ input: ex.exercise, id: hit.id!, name: hit.name!, mode, ...(target.dbLoad ? { weightMeans: target.dbLoad } : {}), ...(hit.created ? { created: true } : {}) })
  })
  checkSupersets(exercises.slice(0, LOG_LIMITS.maxExercises), problems)
  if (problems.length) return { problems }
  numberSupersets(exercises, entries)

  const past = (date as string) < today
  // The minutes of cardio and holds are logged facts: a length nobody gave covers them, and a
  // length or start someone gave has to hold them.
  const timedMin = entries.reduce((m, e) => m + e.sets.reduce((a, r) => a + (Number(r.min) || 0) + (Number(r.sec) || 0) / 60, 0), 0)
  if (dur != null && dur < timedMin) return { problems: [{ field: 'durationMin', problem: `the timed work alone is ${Math.ceil(timedMin)} minutes, longer than the session` }] }
  const fallMin = Math.max(60, Math.ceil(timedMin))
  // A length nobody gave is the backfill's hour (backfill.js), as when a session is logged in the
  // app. Into the past without a start: the backfill's 18:00. Today without one it is "just did":
  // it ended now. A length the caller gave is kept as given; the hour that stands in for a missing
  // one is only as long as fits after today's last session (and after midnight), so a "just did"
  // lands after the session just logged in the app rather than overlapping it.
  let start: number, end: number
  if (input!.start != null) {
    start = new Date(`${date}T${input!.start}:00`).getTime()
    end = start + (dur ?? fallMin) * 60000
    if (dur == null && !past) end = Math.max(start, Math.min(end, now))
  } else if (past) {
    start = backfillStart(date)
    end = start + (dur ?? fallMin) * 60000
  } else {
    end = now
    const midnight = new Date(date + 'T00:00:00').getTime()
    if (dur != null) {
      start = end - dur * 60000
      if (start < midnight) return { problems: [{ field: 'durationMin', problem: 'a session that long ending now began yesterday: give the date and start it began on' }] }
    } else {
      const lastEnd = Math.max(0, ...(S.workouts || []).filter(w => w?.d === date).map(w => Number(w.end) || Number(w.start) || 0))
      start = Math.max(end - fallMin * 60000, Math.min(lastEnd, end - Math.ceil(timedMin) * 60000), midnight)
      // Too little room after it — a session on file that ended moments ago, or ends after now
      // (another device's clock ahead) — would make a session of seconds, read back as "0 min":
      // the floor instead, overlapping the last minutes of the one before as the app's backfill
      // allows, and still starting after it began, so it is filed after it as a live finish.
      // (One that starts later still is jumped, and the chronological rule below handles that.)
      if (end - start < MIN_ROOM_MS) start = Math.max(end - MIN_ROOM_MS, midnight)
    }
  }
  if (start > now) return { problems: [{ field: 'start', problem: 'is later than now' }] }
  // As the app's own backfill refuses one (sheets.jsx endsInFuture): a finished session that has
  // not finished yet would count its whole length into the stats now.
  if (end > now) return { problems: [{ field: 'durationMin', problem: 'the session would end later than now' }] }

  const name = String(input!.name ?? '').trim().slice(0, 80) || 'Workout'
  const note = String(input!.note ?? '').trim().slice(0, 500)
  // The id is the description's, not the clock's: the same call made again — its answer lost to a
  // timeout, a client retrying — names the same workout, and appendLoggedWorkout keeps one.
  // Only what the caller sent goes in, never the start filled in from `now` or a converted weight.
  const id = importId('mw', JSON.stringify([
    date, input!.start ?? null, dur ?? null, input!.name ?? null, input!.note ?? null, input!.unit ?? null,
    // Superset labels stay out: the same sets grouped another way are the same session, and an MCP
    // from before labels names a retry of a labelled call as this one does.
    exercises.map(ex => [ex.exercise, ex.createCustom === true, ex.note ?? null,
      ex.sets.map(s => {
        const row = [s.reps ?? null, s.seconds ?? null, s.weight ?? null, s.warmup === true, s.failure === true, s.rir ?? null, s.rpe ?? null]
        // Cardio's fields join only when there are any: every lifting description keeps the id it
        // always had, so a retry across versions still finds its workout.
        const cardio = [s.minutes, s.speed, s.distance, s.incline]
        return cardio.some(v => v != null) ? [...row, ...cardio.map(v => v ?? null), input!.speedUnit ?? null] : row
      })]),
  ]))
  // A custom exercise's muscles go with the entry, as Finish writes them: a device that deletes
  // the exercise without ever having seen this workout would otherwise leave its sets crediting
  // no muscle at all.
  const customs = [...(S.customEx || []), ...customEx]
  const workout: Workout = buildCompletedWorkout(
    // `date` was checked above: a problem returned before this for anything but a real YYYY-MM-DD.
    { id, d: date as string, start, name, bw: null, routineIds: [], note, entries },
    { end, prs: [], snapshotFor: (e: { id: string }) => { const c = customs.find(x => x?.id === e.id); return c ? exerciseMuscleSnapshot(c) : null } },
  )
  // finish-workout's whitelist keeps `target`, which a timed hold and a dumbbell meaning need to
  // read back; volume as Finish stores it (warm-ups out, "each" counted per bell).
  workout.vol = workoutVolume(workout)
  return { workout, past, customEx, resolved }
}

const labelOf = (ex: LoggedExerciseInput | null | undefined): string => supersetLabel(ex?.superset)

// Each superset named by where it starts ("sg-0", "sg-3"), not by its label: the label is the
// caller's text, and a workout goes to a trainer who may not see the notes. Its place is the same
// on every attempt, the dry run included. Runs only: checkSupersets has refused a label that comes
// back, and an entry is made for every exercise, in order.
function numberSupersets(exercises: LoggedExerciseInput[], entries: Entry[]): void {
  const labels = exercises.map(labelOf)
  let start = 0
  labels.forEach((label, i) => {
    if (!label) return
    if (labels[i - 1] !== label) start = i
    entries[i]!.sg = 'sg-' + start
  })
}

// A label that comes back further down is a mistake to ask about, by the rule the routine tools
// use (misplacedLabels). A label on one exercise alone is no superset, there as here: Finish
// drops it (cleanupSg).
function checkSupersets(exercises: LoggedExerciseInput[], problems: LogProblem[]): void {
  for (const i of misplacedLabels(exercises.map(labelOf))) {
    problems.push({ field: `exercises[${i}].superset`, input: exercises[i]!.superset, problem: 'the exercises of one superset go next to each other' })
  }
}

const sameEntries = (a: Entry[] | null | undefined, b: Entry[] | null | undefined): boolean =>
  JSON.stringify((a || []).map(e => [e.id, e.sets])) === JSON.stringify((b || []).map(e => [e.id, e.sets]))

/** Whether two sessions group their exercises into the same supersets, whatever the ids are called. */
export const sameSupersets = (a: Entry[] | null | undefined, b: Entry[] | null | undefined): boolean =>
  JSON.stringify(supersetUnits(a || [])) === JSON.stringify(supersetUnits(b || []))

/**
 * The workout already in `S` this one repeats: the same request (its id) first, else the same day
 * with the same sets. `sameRequest` tells the two apart: a repeated request is never filed again,
 * the same sets are when the caller says it was a second session.
 */
export function findDuplicate(S: LogProfile, workout: Workout): { workout: Workout; sameRequest: boolean } | null {
  const list = (S.workouts || []).filter(Boolean)
  const own = list.find(w => w.id === workout.id)
  if (own) return { workout: own, sameRequest: true }
  const same = list.find(w => w.d === workout.d && sameEntries(w.entries, workout.entries))
  return same ? { workout: same, sameRequest: false } : null
}

/**
 * File a built workout into `S` (mutated): its new custom exercises, the workout in day order,
 * and — as Finish does — its PR badges and confirmed weights for a session logged today, or for one
 * logged into the past its badges against the history around it and no confirmed weight moved.
 * `allowDuplicate` files a session identical to one already there (two real 3×10s on one day).
 */
export function appendLoggedWorkout(S: LogProfile, built: BuiltWorkout, { now = Date.now(), allowDuplicate = false }: { now?: number; allowDuplicate?: boolean } = {}): { added: boolean; reason?: 'duplicate'; workout: Workout } {
  const dup = findDuplicate(S, built.workout)
  // A second session with the same sets has its own id already (its start or name differs, and
  // both are in the id), so a retry of it is caught by that id like any other.
  if (dup && (dup.sameRequest || !allowDuplicate)) return { added: false, reason: 'duplicate', workout: dup.workout }
  const w: Workout & { prs?: string[] } = JSON.parse(JSON.stringify(built.workout))
  S.customEx = Array.isArray(S.customEx) ? S.customEx : []
  const known = new Set(S.customEx.map(c => c?.id))
  for (const c of built.customEx || []) if (!known.has(c.id) && w.entries.some(e => e.id === c.id)) S.customEx.push({ ...c })
  S.workouts = Array.isArray(S.workouts) ? S.workouts : []
  // Filed before a session already logged — an earlier day, or this morning when tonight's is
  // already in — it is a backfill: a badge it leads with, and one it falsifies on a later session
  // taken away, which the live-finish rule below would leave standing.
  const later = S.workouts.some(x => x && (x.d > w.d || (x.d === w.d && (Number(x.start) || 0) > w.start!)))
  if (built.past || later) {
    stampWorkout(w, now)
    const touched = [...new Set(w.entries.map(e => e.id))]
    S.workouts = rebuildPrHistory(insertChronological(S.workouts, w), touched, w)
  } else {
    w.prs = []
    w.entries.forEach(e => {
      const loads = e.sets.filter(s => s.done && !isWarmupRow(s)).map(s => s.w).filter((x): x is number => x! > 0)
      const mx = loads.length ? loads.reduce((a, b) => betterWeight(e.id, a, b)) : 0
      if (beatsWeight(e.id, mx, bestWeightFor(S, e.id, entryDbLoad(e)))) w.prs!.push(e.id)
    })
    S.exWeights = S.exWeights && typeof S.exWeights === 'object' ? S.exWeights : {}
    w.entries.forEach(e => {
      const mx = bestWeightForEntry(e)
      if (mx > 0 && beatsWeight(e.id, mx, (S.exWeights![e.id] || {}).w || 0)) S.exWeights![e.id] = { w: mx, d: w.d }
    })
    S.workouts = insertChronological(S.workouts, w)
  }
  // What a device's own save stamps (useStore persist): a copy restored without its sync marker
  // compares this, and must not take the server's document for older than its own.
  S._ts = Math.max(now, (Number(S._ts) || 0) + 1)
  return { added: true, workout: S.workouts.find(x => x.id === w.id) || w }
}
