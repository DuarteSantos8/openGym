/* The rest of the profile a bot can change: history corrections, body weight,
   measurements, day notes, programmes, and a few settings. Every write goes
   through commit(), which stamps the change the way the app does. */
import { z } from 'zod'
import { commit, planView } from './plan-tools.js'
import { apiConfig, apiFetch, profilePaths } from './api-client.js'
import { buildLoggedWorkout, resolveExercise, LOG_LIMITS } from '../../frontend/src/lib/log-workout.ts'
import { readingsOf, removeWeighIn } from '../../frontend/src/lib/weigh-ins.js'
import { deleteEditedWorkout, editCompletedSession, saveWorkoutEdit } from '../../frontend/src/lib/session-edit.js'
import { canNoteDay, readDayNote, withDayNote, DAY_NOTE_TAGS } from '../../frontend/src/lib/day-notes.js'
import { MEASUREMENT_KEYS, normalizeMeasurementEntry } from '../../frontend/src/lib/measurements.js'
import { cleanWeek, deleteProgramme, endProgramme, newProgramme, pauseProgramme, programmeById, programmesOf, programmeStatus, repeatProgramme, resizeWeeks, resumeProgramme, saveProgramme, startProgramme } from '../../frontend/src/lib/programmes.js'
import { convertStateUnit } from '../../frontend/src/lib/units.js'
import { MONDAY, SUNDAY, todayISO } from '../../frontend/src/lib/format.ts'
import { stampChange } from '../../frontend/src/lib/sync-merge.ts'

function fail(code, message) {
  const err = new Error(message)
  err.code = code
  return err
}

const localIso = d => d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0')
const round1 = n => Math.round(Number(n) * 10) / 10

export function deleteBodyweight(S, { date, time, reading_id }, now = Date.now()) {
  const day = (S.bodyweight || []).find(b => b && b.d === date)
  if (!day) throw fail('ENOENT', `no weigh-in on ${date}`)
  const readings = readingsOf(day)
  let id = reading_id
  if (!id && time) {
    const hits = readings.filter(r => r.at === time)
    if (hits.length !== 1) throw fail('EINVAL', 'that time matches more than one reading; pass reading_id')
    id = hits[0].id
  }
  if (!id && readings.length === 1) id = readings[0].id
  if (!id) throw fail('EINVAL', 'pass reading_id or time')
  const gone = removeWeighIn(S, date, id, now)
  if (!gone) throw fail('ENOENT', 'that reading is not on this day')
  return { date, deleted: true, reading_id: id, day_removed: gone.day != null }
}

function described(existing, params) {
  const input = {
    date: existing.d,
    name: params.name || existing.name,
    note: params.note,
    unit: params.unit,
    speedUnit: params.speed_unit,
    exercises: (params.exercises || []).map(ex => ({
      exercise: ex.exercise,
      createCustom: ex.create_custom,
      bodyPart: ex.body_part,
      note: ex.note,
      sets: (ex.sets || []).map(s => ({
        reps: s.reps, seconds: s.seconds, minutes: s.minutes, speed: s.speed, distance: s.distance, incline: s.incline,
        weight: s.weight, warmup: s.warmup, failure: s.failure, rir: s.rir, rpe: s.rpe,
      })),
    })),
  }
  if (Number.isFinite(existing.start)) {
    const d = new Date(existing.start)
    input.start = String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0')
    input.durationMin = Number.isFinite(existing.end) ? Math.max(1, Math.round((existing.end - existing.start) / 60000)) : 60
  }
  return input
}

export function correctWorkout(S, params, now = Date.now()) {
  const existing = (S.workouts || []).find(w => w && w.id === params.workout_id)
  if (!existing) throw fail('ENOENT', `no workout with id ${JSON.stringify(params.workout_id)}`)
  const built = buildLoggedWorkout(S, described(existing, params), { now, unit: params.unit })
  if (built.problems) return { saved: false, problems: built.problems }
  try { editCompletedSession(S, params.workout_id) }
  catch (e) { throw fail(e.message === 'Finish the current workout first.' ? 'EACTIVE' : 'ENOENT', e.message) }
  S.customEx = Array.isArray(S.customEx) ? S.customEx : []
  for (const c of built.customEx || []) if (!S.customEx.some(x => x.id === c.id)) S.customEx.push(c)
  const active = S.active
  active.entries = built.workout.entries
  if (params.name) active.name = params.name
  if (params.note != null) active.note = params.note
  let saved
  try { saved = saveWorkoutEdit(S, now) }
  catch (e) { S.active = null; throw fail('EINVAL', e.message) }
  return { saved: true, workout_id: saved.id, date: saved.d, name: saved.name }
}

export function removeWorkout(S, id) {
  if (!(S.workouts || []).some(w => w && w.id === id)) throw fail('ENOENT', `no workout with id ${JSON.stringify(id)}`)
  try { editCompletedSession(S, id) }
  catch (e) { throw fail(e.message === 'Finish the current workout first.' ? 'EACTIVE' : 'ENOENT', e.message) }
  deleteEditedWorkout(S)
  return { deleted: true, workout_id: id }
}

export function setDayNote(S, { date, tag, text }, now = Date.now()) {
  if (!canNoteDay(date, localIso(new Date(now)))) throw fail('EINVAL', 'a day note is only for today or a past day')
  S.dayNotes = withDayNote(S.dayNotes, date, { tag, text }, now)
  return { date, note: readDayNote(S.dayNotes[date]) }
}

export function logMeasurement(S, input, now = Date.now()) {
  const raw = { d: input.date, t: now }
  let any = false
  for (const key of MEASUREMENT_KEYS) {
    if (input[key] == null) continue
    raw[key] = input[key]
    any = true
  }
  if (!any) throw fail('EINVAL', 'give at least one measurement')
  const clean = normalizeMeasurementEntry(raw, S.customMeasurements || [])
  if (!Array.isArray(S.measurements)) S.measurements = []
  const i = S.measurements.findIndex(m => m && m.d === input.date)
  if (i < 0) S.measurements.push(clean)
  else {
    const prev = S.measurements[i]
    for (const key of MEASUREMENT_KEYS) if (input[key] != null) prev[key] = clean[key]
    prev.t = now
  }
  S.measurements.sort((a, b) => (a.d < b.d ? -1 : a.d > b.d ? 1 : 0))
  return { saved: true, date: input.date }
}

export function saveProgrammeRecord(S, input, now = Date.now()) {
  const problems = []
  let base = input.programme_id ? programmeById(S, input.programme_id) : null
  if (input.programme_id && !base) throw fail('ENOENT', `no programme with id ${JSON.stringify(input.programme_id)}`)
  if (!base) base = newProgramme(S, input.name, input.weeks || 4, now)
  else base = { ...base, name: input.name || base.name, weeks: input.weeks ? resizeWeeks(base.weeks, input.weeks) : base.weeks, at: now }
  if (Array.isArray(input.week_targets)) {
    const weeks = resizeWeeks(base.weeks, Math.max(base.weeks.length, input.week_targets.length))
    input.week_targets.forEach((week, i) => {
      const t = {}
      for (const item of week.targets || []) {
        const found = resolveExercise(S, item.exercise)
        if (found.problem) {
          problems.push({ exercise: item.exercise, problem: found.problem, candidates: found.candidates || [] })
          continue
        }
        const target = {}
        if (item.pct != null) target.pct = item.pct
        if (item.rpe != null) target.rpe = item.rpe
        if (target.pct != null || target.rpe != null) t[found.id] = target
      }
      weeks[i] = cleanWeek({ ...(week.deload ? { deload: true } : {}), ...(week.rpe != null ? { rpe: week.rpe } : {}), t })
    })
    base = { ...base, weeks }
  }
  if (problems.length) return { saved: false, problems }
  const saved = saveProgramme(S, base)
  if (!saved) throw fail('EINVAL', 'that programme could not be saved')
  return { saved: true, programme_id: saved.id, name: saved.name, weeks: saved.weeks.length }
}

export function controlProgramme(S, { programme_id, action, date }, now = Date.now()) {
  const today = date || todayISO()
  if (action === 'start') {
    if (!startProgramme(S, programme_id, today, now)) throw fail('ENOENT', `no programme with id ${JSON.stringify(programme_id)}`)
  } else if (action === 'pause') pauseProgramme(S, today)
  else if (action === 'resume') resumeProgramme(S, today)
  else if (action === 'end') endProgramme(S, today, now)
  else if (action === 'repeat') {
    if (!repeatProgramme(S, today, 0, now)) throw fail('EINVAL', 'no programme is running')
  } else if (action === 'delete') deleteProgramme(S, programme_id, today)
  else throw fail('EINVAL', 'unknown programme action')
  const status = programmeStatus(S, today)
  return { action, programme_id: programme_id || status?.programme.id || null, running: status ? { programme_id: status.programme.id, week: status.week, paused: status.paused, done: status.done } : null }
}

export function applyProfile(S, input, now = Date.now()) {
  const changed = []
  if (input.unit && input.unit !== (S.unit === 'lb' ? 'lb' : 'kg')) {
    const converted = convertStateUnit(S, input.unit)
    for (const key of Object.keys(S)) delete S[key]
    Object.assign(S, converted)
    S.unitSet = { at: now, convert: true }
    changed.push('unit')
  }
  if (input.target_weight === null) { delete S.targetW; changed.push('target_weight') }
  else if (input.target_weight != null) { S.targetW = round1(input.target_weight); changed.push('target_weight') }
  if (input.rest_sec != null) { S.restSec = input.rest_sec; changed.push('rest_sec') }
  if (input.week_start) { S.weekStart = input.week_start === 'sunday' ? SUNDAY : MONDAY; changed.push('week_start') }
  if (input.rate_goal) { S.rateGoal = input.rate_goal; changed.push('rate_goal') }
  if (!changed.length) throw fail('EINVAL', 'nothing to change')
  return { changed, unit: S.unit === 'lb' ? 'lb' : 'kg', target_weight: S.targetW ?? null, rest_sec: S.restSec ?? null, week_start: S.weekStart === SUNDAY ? 'sunday' : 'monday' }
}

export function profileView(S, { from, to } = {}) {
  const plan = planView(S)
  const status = programmeStatus(S)
  const notes = {}
  for (const [iso, entry] of Object.entries(S.dayNotes || {})) {
    const note = readDayNote(entry)
    if (note) notes[iso] = note
  }
  const inRange = d => (!from || d >= from) && (!to || d <= to)
  const bodyweight = (S.bodyweight || []).filter(b => b?.d && inRange(b.d)).map(b => ({
    date: b.d,
    weight: b.w,
    readings: readingsOf(b).map(r => ({ reading_id: r.id, time: r.at || null, weight: r.w })),
  }))
  const measurements = (S.measurements || []).filter(m => m?.d && inRange(m.d)).map(m => {
    const values = {}
    for (const key of MEASUREMENT_KEYS) if (m[key] != null) values[key] = m[key]
    return { date: m.d, ...values }
  })
  return {
    ...plan,
    unit: S.unit === 'lb' ? 'lb' : 'kg',
    target_weight: S.targetW ?? null,
    rest_sec: S.restSec ?? null,
    week_start: S.weekStart === SUNDAY ? 'sunday' : 'monday',
    rate_goal: S.rateGoal ?? null,
    bodyweight,
    measurements,
    day_notes: notes,
    programmes: programmesOf(S).map(p => ({ programme_id: p.id, name: p.name, weeks: p.weeks })),
    running_programme: status ? { programme_id: status.programme.id, week: status.week, weeks: status.weeks, paused: status.paused, done: status.done } : null,
  }
}

// A deletion has to be stamped or the phone copies it back. Exposed for the test.
export function stampRemovedWorkout(prev, next, now) {
  return stampChange(prev, next, now)
}

const setSchema = z.object({
  reps: z.number().int().min(1).max(LOG_LIMITS.maxReps).optional(),
  seconds: z.number().min(1).max(LOG_LIMITS.maxSec).optional(),
  // Cardio fields: whole minutes, speed or distance, and optional incline on foot.
  minutes: z.number().int().min(1).max(LOG_LIMITS.maxCardioMin).optional(),
  speed: z.number().min(0).optional(),
  distance: z.number().positive().optional(),
  incline: z.number().min(0).max(LOG_LIMITS.maxIncline).optional(),
  weight: z.number().min(0).optional(),
  warmup: z.boolean().optional(),
  failure: z.boolean().optional(),
  rir: z.number().min(0).max(10).optional(),
  rpe: z.number().min(6).max(10).optional(),
})

const exerciseSchema = z.object({
  exercise: z.string().min(1).max(120),
  create_custom: z.boolean().optional(),
  body_part: z.string().max(40).optional(),
  note: z.string().max(280).optional(),
  sets: z.array(setSchema).min(1).max(LOG_LIMITS.maxSets),
})

const measureFields = Object.fromEntries(MEASUREMENT_KEYS.map(key => [key, z.number().min(0).max(500).optional()]))

const write = (mutate) => (params, ctx = {}) => commit(ctx.env || process.env, S => mutate(S, params), ctx.fetchImpl)

export const readProfile = {
  name: 'read_profile',
  description: 'Read the signed-in profile from the server: routines, the week, overrides, programmes, weigh-ins, measurements, day notes, and settings. Use this before changing any of them. Needs OPENGYM_URL and OPENGYM_TOKEN.',
  schema: {
    from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().describe('Inclusive start for weigh-ins and measurements.'),
    to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().describe('Inclusive end for weigh-ins and measurements.'),
  },
  handler: async (params, { env = process.env, fetchImpl } = {}) => {
    const cfg = apiConfig(env)
    const got = await apiFetch(cfg, profilePaths(cfg).data, fetchImpl ? { fetchImpl } : {})
    const doc = got.body?.state
    if (!doc || typeof doc !== 'object') throw fail('ENOSTATE', 'this profile has no synced data yet: open openGym and sign in once')
    return profileView(doc, params || {})
  },
}

export const deleteBodyweightTool = {
  name: 'delete_bodyweight',
  description: 'Remove one weigh-in. Pass reading_id from read_profile, or the time when the day has one reading at that time. Needs OPENGYM_URL and OPENGYM_TOKEN.',
  schema: {
    date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    time: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/).optional(),
    reading_id: z.string().min(1).optional(),
  },
  handler: write((S, p) => deleteBodyweight(S, p)),
}

export const correctWorkoutTool = {
  name: 'correct_workout',
  description: 'Replace the exercises of a logged workout. The day and the start time stay. Pass the full exercise list, the same way as log_workout. An ambiguous exercise saves nothing. Needs OPENGYM_URL and OPENGYM_TOKEN.',
  schema: {
    workout_id: z.string().min(1),
    name: z.string().max(80).optional(),
    note: z.string().max(500).optional(),
    unit: z.enum(['kg', 'lb']).optional(),
    speed_unit: z.enum(['kmh', 'mph']).optional().describe('The unit cardio speeds and distances are given in; defaults to the profile\'s.'),
    exercises: z.array(exerciseSchema).min(1).max(LOG_LIMITS.maxExercises),
  },
  handler: write((S, p) => correctWorkout(S, p)),
}

export const deleteWorkoutTool = {
  name: 'delete_workout',
  description: 'Delete one logged workout. A phone that still has it does not bring it back. Needs OPENGYM_URL and OPENGYM_TOKEN.',
  schema: { workout_id: z.string().min(1) },
  handler: write((S, p) => removeWorkout(S, p.workout_id)),
}

export const setDayNoteTool = {
  name: 'set_day_note',
  description: 'Set or clear the note on a day (sick, travel, rest, injured, or a line of text). Omit tag and text to clear it. Today or a past day only. Needs OPENGYM_URL and OPENGYM_TOKEN.',
  schema: {
    date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    tag: z.enum(DAY_NOTE_TAGS).optional(),
    text: z.string().max(500).optional(),
  },
  handler: write((S, p) => setDayNote(S, p)),
}

export const logMeasurementTool = {
  name: 'log_measurement',
  description: 'Save body measurements for one day, in centimetres except body_fat which is a percent. A later save on the same day updates only the fields you send. Needs OPENGYM_URL and OPENGYM_TOKEN.',
  schema: {
    date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    ...measureFields,
  },
  handler: write((S, p) => logMeasurement(S, p)),
}

export const saveProgrammeTool = {
  name: 'save_programme',
  description: 'Create a programme or replace one by programme_id. Weeks are 1 to 16. A target is a percent of 1RM or an RPE on an exercise. The schedule is the week you train now. Needs OPENGYM_URL and OPENGYM_TOKEN.',
  schema: {
    name: z.string().min(1).max(80),
    programme_id: z.string().min(1).optional(),
    weeks: z.number().int().min(1).max(16).optional(),
    week_targets: z.array(z.object({
      deload: z.boolean().optional(),
      rpe: z.number().min(6).max(10).optional(),
      targets: z.array(z.object({
        exercise: z.string().min(1).max(120),
        pct: z.number().min(30).max(110).optional(),
        rpe: z.number().min(6).max(10).optional(),
      })).max(40).optional(),
    })).max(16).optional(),
  },
  handler: write((S, p) => saveProgrammeRecord(S, p)),
}

export const controlProgrammeTool = {
  name: 'control_programme',
  description: 'Start, pause, resume, repeat, end, or delete a programme. Start writes its schedule onto the week and keeps the old week to restore when it ends. Needs OPENGYM_URL and OPENGYM_TOKEN.',
  schema: {
    action: z.enum(['start', 'pause', 'resume', 'end', 'repeat', 'delete']),
    programme_id: z.string().min(1).optional(),
    date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().describe('The day the action counts as. Defaults to today.'),
  },
  handler: write((S, p) => controlProgramme(S, p)),
}

export const setProfileTool = {
  name: 'set_profile',
  description: 'Change profile settings. unit converts every stored weight. target_weight null clears the goal. week_start is monday or sunday. Needs OPENGYM_URL and OPENGYM_TOKEN.',
  schema: {
    unit: z.enum(['kg', 'lb']).optional(),
    target_weight: z.number().gt(0).max(500).nullable().optional(),
    rest_sec: z.number().int().min(0).max(600).optional(),
    week_start: z.enum(['monday', 'sunday']).optional(),
    rate_goal: z.object({
      dir: z.enum(['lose', 'gain', 'hold']),
      by: z.enum(['%', 'w']),
      lo: z.number().min(0).max(20),
      hi: z.number().min(0).max(20),
    }).optional(),
  },
  handler: write((S, p) => applyProfile(S, p)),
}

export const RECORD_TOOLS = [
  readProfile, deleteBodyweightTool,
  correctWorkoutTool, deleteWorkoutTool, setDayNoteTool, logMeasurementTool,
  saveProgrammeTool, controlProgrammeTool, setProfileTool,
]
