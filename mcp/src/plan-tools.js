/* Plan writes. A bot sets the weekday table, moves one date, or saves a routine.
   The document goes through PUT /api/data, the same path log_workout uses, so a phone
   sync cannot drop the change. Reads of the plan use GET /api/data, so this works from
   a machine that does not have the data directory. */
import { z } from 'zod'
import { apiConfig, apiFetch, isScoped, profilePaths } from './api-client.js'
import { invalidate, localUid } from './state.js'
import { isoDate } from './tools.js'
import { resolveExercise } from '../../frontend/src/lib/log-workout.ts'
import { cleanupSg, modeOf, pickedExerciseConfig } from '../../frontend/src/lib/history.ts'
import { normalizePyramid } from '../../frontend/src/lib/pyramid.js'
import { stampChange } from '../../frontend/src/lib/sync-merge.ts'
import { uid } from '../../frontend/src/lib/format.ts'
import { dayPick, setDayPick } from '../../frontend/src/lib/day-pick.ts'
import { convertWeight } from '../../frontend/src/lib/units.js'
import { speedUnitOf } from '../../frontend/src/lib/speed.js'

const DAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday']
const MAX_ATTEMPTS = 3
const WRITE_LIMIT = 60
const WINDOW_MS = 60 * 60000
let saves = []
export const _resetPlanWindow = () => { saves = [] }

function fail(code, message) {
  const err = new Error(message)
  err.code = code
  return err
}

const localIso = d => d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0')
const profileUnit = S => (S?.unit === 'lb' ? 'lb' : 'kg')

/** A YYYY-MM-DD the calendar actually has. The regex alone lets 2026-02-30 through. */
export function requireCalendarDate(date, label = 'date') {
  if (typeof date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(date)) throw fail('EINVAL', `${label} must be YYYY-MM-DD`)
  const d = new Date(date + 'T12:00:00')
  if (Number.isNaN(d.getTime()) || localIso(d) !== date) throw fail('EINVAL', `${label} is not a date the calendar has (YYYY-MM-DD)`)
  return date
}

/** The pairing token must name the same profile local reads use, when a local profile is set.
 *  A scoped token is never enough: folder-mode stdio lists every tool, and a failed startup
 *  identity check does too, so the tools themselves refuse `ogt_…`. */
export async function assertPairedProfile(cfg, opts = {}) {
  if (isScoped(cfg.token)) throw fail('ESCOPE', 'these tools need a paired session, not a scoped API token')
  const me = await apiFetch(cfg, profilePaths(cfg).me, opts)
  const id = me.body?.user?.id
  if (typeof id !== 'string' || !id) throw fail('EAPI', 'the openGym server did not say which profile the token belongs to; nothing was saved')
  const local = localUid()
  if (local && local !== id) {
    console.error(`[opengym-mcp] OPENGYM_TOKEN is for profile ${id}, this server reads ${local}`)
    throw fail('EPROFILE', 'OPENGYM_TOKEN belongs to another profile than the one this server reads: nothing was saved')
  }
  return id
}

export function weekdayNumber(value) {
  if (typeof value === 'number' && value >= 0 && value <= 6) return value
  const name = String(value ?? '').trim().toLowerCase()
  const n = DAYS.indexOf(name)
  if (n < 0) throw fail('EINVAL', 'weekday must be 0-6 (Sunday is 0) or a day name')
  return n
}

function routineById(S, id) {
  return (S.routines || []).find(r => r.id === id) || null
}

export function assignWeekday(S, weekday, routineId) {
  const day = weekdayNumber(weekday)
  if (!S.week || typeof S.week !== 'object' || Array.isArray(S.week)) S.week = {}
  if (routineId == null || routineId === 'rest') {
    delete S.week[day]
    return { weekday: day, weekday_name: DAYS[day], routine_ids: [] }
  }
  if (!routineById(S, routineId)) throw fail('ENOENT', `no routine with id ${JSON.stringify(routineId)}`)
  S.week[day] = [routineId]
  return { weekday: day, weekday_name: DAYS[day], routine_ids: [routineId], routine_name: routineById(S, routineId).name }
}

export function overrideDay(S, date, routineId) {
  requireCalendarDate(date)
  if (routineId == null || routineId === 'clear') {
    setDayPick(S, date, null)
    return { date, override: null }
  }
  if (routineId === 'rest') {
    setDayPick(S, date, 'rest')
    return { date, override: 'rest', routine_name: null }
  }
  if (!routineById(S, routineId)) {
    throw fail('ENOENT', `no routine with id ${JSON.stringify(routineId)}`)
  }
  setDayPick(S, date, [routineId])
  return { date, override: routineId, routine_name: routineById(S, routineId).name }
}

function slotFor(id, item, fromUnit, toUnit, S) {
  const slot = pickedExerciseConfig(id, item.mode, S)
  const weightOf = w => (w == null ? w : convertWeight(w, fromUnit, toUnit))
  if (item.sets != null) slot.sets = item.sets
  // A cardio default is { min: 20, speed: 8 } and has no mode field. modeOf still calls it cardio.
  // Checking slot.mode left the 20 and the 8 in place and the reply said "reps".
  const mode = item.mode || modeOf({ ...slot, id })
  const minutes = item.minutes ?? item.duration
  if (mode === 'cardio') {
    slot.mode = 'cardio'
    if (minutes != null) slot.min = minutes
    if (item.speed != null) slot.speed = item.speed
    if (item.incline != null) slot.incline = item.incline
  } else if (mode === 'time') {
    if (item.seconds != null) slot.sec = item.seconds
    if (item.weight != null) slot.weight = weightOf(item.weight)
  } else {
    if (item.reps != null) slot.reps = item.reps
    if (item.weight != null) slot.weight = weightOf(item.weight)
    if (item.reps_min != null) slot.repsMin = item.reps_min
    if (Array.isArray(item.pyramid) && item.pyramid.length) {
      const side = item.side != null ? item.side : slot.side
      slot.pyramid = normalizePyramid(item.pyramid, side ? 2 : 1)
      slot.sets = slot.pyramid.length || slot.sets
      slot.mode = 'reps'
    }
  }
  if (item.side === true) slot.side = true
  else if (item.side === false) delete slot.side
  if (item.rest_sec != null) slot.restSec = item.rest_sec
  if (item.note) slot.note = String(item.note).trim().slice(0, 280)
  if (item.group) slot.sg = String(item.group)
  return slot
}

export function upsertRoutine(S, input, fromUnit) {
  const problems = []
  const toUnit = profileUnit(S)
  const saidUnit = fromUnit === 'lb' || fromUnit === 'kg' ? fromUnit : toUnit
  const ex = (input.exercises || []).map(item => {
    const found = resolveExercise(S, item.exercise)
    if (found.problem) {
      problems.push({ exercise: item.exercise, problem: found.problem, candidates: found.candidates || [] })
      return null
    }
    return { id: found.id, ...slotFor(found.id, item, saidUnit, toUnit, S), name: found.name }
  })
  if (problems.length) return { saved: false, problems }
  if (!Array.isArray(S.routines)) S.routines = []
  let routine = null
  if (input.routine_id) {
    routine = routineById(S, input.routine_id)
    if (!routine) throw fail('ENOENT', `no routine with id ${JSON.stringify(input.routine_id)}`)
  } else if (input.name) {
    const same = S.routines.filter(r => String(r.name || '').trim().toLowerCase() === input.name.trim().toLowerCase())
    if (same.length === 1) routine = same[0]
    if (same.length > 1) throw fail('EINVAL', `several routines are named ${JSON.stringify(input.name)}; pass routine_id`)
  }
  const slots = ex.map(({ name, ...slot }) => slot)
  cleanupSg(slots)
  if (routine) {
    routine.name = input.name || routine.name
    if (input.emoji) routine.emoji = input.emoji
    routine.ex = slots
  } else {
    routine = { id: uid(), name: input.name, emoji: input.emoji || '🏋️', ex: slots }
    S.routines.push(routine)
  }
  return {
    saved: true,
    routine_id: routine.id,
    name: routine.name,
    exercises: ex.map(e => {
      const mode = e.mode || modeOf(e)
      return {
        id: e.id, name: e.name, sets: e.sets, mode,
        ...(mode === 'cardio'
          ? { minutes: e.min, speed: e.speed, ...(e.incline != null ? { incline: e.incline } : {}) }
          : { reps: e.reps, weight: e.weight }),
      }
    }),
  }
}

export function planView(S) {
  const routines = S.routines || []
  const nameOf = id => routines.find(r => r.id === id)?.name || null
  const week = {}
  for (let d = 0; d <= 6; d++) {
    const ids = [].concat(S.week?.[d] || []).filter(id => nameOf(id))
    week[DAYS[d]] = ids.map(id => ({ routine_id: id, name: nameOf(id) }))
  }
  const dayPlan = {}
  for (const [date, value] of Object.entries(S.dayPlan || {})) {
    if (value === 'rest') { dayPlan[date] = 'rest'; continue }
    const ids = dayPick(S, date)
    dayPlan[date] = ids.length > 1
      ? { routine_id: ids[0], name: nameOf(ids[0]), routine_ids: ids, names: ids.map(nameOf) }
      : { routine_id: value, name: nameOf(value) }
  }
  return {
    routines: routines.map(r => ({
      routine_id: r.id,
      name: r.name,
      exercises: (r.ex || []).map(e => ({
        id: e.id, sets: e.sets, reps: e.reps, weight: e.weight, mode: modeOf(e),
        ...(e.repsMin ? { reps_min: e.repsMin } : {}),
        ...(e.sec != null ? { seconds: e.sec } : {}),
        ...(e.min != null ? { minutes: e.min } : {}),
        ...(e.speed != null ? { speed: e.speed } : {}),
        ...(e.incline != null ? { incline: e.incline } : {}),
        ...(e.side ? { side: true } : {}),
        ...(e.sg ? { group: e.sg } : {}),
        ...(e.pyramid ? { pyramid: e.pyramid } : {}),
        ...(e.note ? { note: e.note } : {}),
        ...(e.restSec != null ? { rest_sec: e.restSec } : {}),
      })),
    })),
    week,
    day_plan: dayPlan,
  }
}

export async function commit(env, mutate, fetchImpl) {
  const now = Date.now()
  saves = saves.filter(t => now - t < WINDOW_MS)
  if (saves.length >= WRITE_LIMIT) throw fail('ERATE', `plan writes already saved ${WRITE_LIMIT} times this hour; nothing was saved`)
  const cfg = apiConfig(env)
  const opts = fetchImpl ? { fetchImpl } : {}
  await assertPairedProfile(cfg, opts)
  let got = await apiFetch(cfg, profilePaths(cfg).data, opts)
  let summary = null
  let firstUnit = null
  let firstSpeedUnit = null
  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
    const doc = got.body?.state
    if (!doc || typeof doc !== 'object') throw fail('ENOSTATE', 'this profile has no synced data yet: open openGym and sign in once, then try again')
    const S = structuredClone(doc)
    firstUnit = firstUnit || profileUnit(S)
    firstSpeedUnit = firstSpeedUnit || speedUnitOf(S)
    summary = mutate(S, firstUnit, firstSpeedUnit)
    if (summary && summary.saved === false) return summary
    S._ts = stampChange(doc, S, now)
    const put = await apiFetch(cfg, profilePaths(cfg).data, {
      ...opts,
      method: 'PUT',
      body: { state: S, baseRev: got.body.rev ?? 0, ...(typeof doc._wid === 'string' ? { baseWid: doc._wid } : {}) },
    })
    if (put.status !== 409) {
      invalidate()
      saves.push(now)
      return { ...summary, revision: put.body?.rev ?? null }
    }
    if (!put.body?.state || typeof put.body.rev !== 'number') throw fail('EAPI', 'the openGym server answered 409 without the current profile; nothing was saved')
    got = { status: 200, body: { state: put.body.state, rev: put.body.rev } }
  }
  throw fail('ECONFLICT', `the profile kept changing (${MAX_ATTEMPTS} attempts); nothing was saved`)
}

const exerciseSchema = z.object({
  exercise: z.string().min(1).max(120).describe('Exercise name or id. If several match, the reply lists candidates and nothing is saved.'),
  sets: z.number().int().min(1).max(20).optional(),
  reps: z.number().int().min(1).max(1000).optional(),
  weight: z.number().min(0).max(2000).optional().describe('Kilograms, or the profile unit. 0 is bodyweight.'),
  seconds: z.number().min(1).max(3600).optional().describe('For a hold.'),
  minutes: z.number().min(1).max(600).optional().describe('For cardio.'),
  duration: z.number().min(1).max(600).optional().describe('Cardio minutes, when you say duration instead of minutes.'),
  speed: z.number().min(0).max(200).optional(),
  incline: z.number().min(0).max(100).optional(),
  mode: z.enum(['reps', 'time', 'cardio']).optional(),
  side: z.boolean().optional().describe('Per side. Reps are the total of both sides.'),
  rest_sec: z.number().int().min(0).max(600).optional(),
  note: z.string().max(280).optional(),
  group: z.string().min(1).max(40).optional().describe('Superset id. Adjacent exercises with the same group are linked.'),
  reps_min: z.number().int().min(1).max(1000).optional().describe('Bottom of a rep range. reps is the top.'),
  pyramid: z.array(z.union([z.number().int().min(1).max(1000), z.literal('max')])).max(10).optional(),
})

export const readPlan = {
  name: 'read_plan',
  description: 'Read the signed-in profile\'s routines, weekday plan, and per-date overrides from the openGym server. Use this before assigning days. Needs OPENGYM_URL and OPENGYM_TOKEN.',
  schema: {},
  handler: async (_params, { env = process.env, fetchImpl } = {}) => {
    const cfg = apiConfig(env)
    const opts = fetchImpl ? { fetchImpl } : {}
    await assertPairedProfile(cfg, opts)
    const got = await apiFetch(cfg, profilePaths(cfg).data, opts)
    const doc = got.body?.state
    if (!doc || typeof doc !== 'object') throw fail('ENOSTATE', 'this profile has no synced data yet: open openGym and sign in once')
    return planView(doc)
  },
}

export const assignWeekdayTool = {
  name: 'assign_weekday',
  description: 'Put one routine on a weekday, or clear that weekday to rest. Sunday is 0. This replaces that weekday. It does not change other days. Needs OPENGYM_URL and OPENGYM_TOKEN.',
  schema: {
    weekday: z.union([z.number().int().min(0).max(6), z.string()]).describe('0-6 (Sunday is 0) or sunday..saturday'),
    routine_id: z.string().min(1).describe('A routine_id from read_plan, or "rest" to clear the weekday'),
  },
  handler: (params, ctx = {}) => commit(ctx.env || process.env, S => assignWeekday(S, params.weekday, params.routine_id), ctx.fetchImpl),
}

export const overrideDayTool = {
  name: 'override_day',
  description: 'Move one calendar date onto a routine, mark that date rest, or clear the override so the weekday plan applies again. Needs OPENGYM_URL and OPENGYM_TOKEN.',
  schema: {
    date: isoDate(),
    routine_id: z.string().min(1).describe('A routine_id, "rest", or "clear"'),
  },
  handler: (params, ctx = {}) => commit(ctx.env || process.env, S => overrideDay(S, params.date, params.routine_id), ctx.fetchImpl),
}

export const saveRoutineTool = {
  name: 'save_routine',
  description: 'Create a routine or replace the exercises of one that already has this routine_id or this exact name. Exercise names that match several library entries are not guessed: nothing is saved and candidates come back. A slot can be reps, a hold, cardio, a rep range, a pyramid, per side, or a superset via group. Needs OPENGYM_URL and OPENGYM_TOKEN.',
  schema: {
    name: z.string().min(1).max(80),
    routine_id: z.string().min(1).optional(),
    emoji: z.string().max(8).optional(),
    exercises: z.array(exerciseSchema).min(1).max(40),
  },
  handler: (params, ctx = {}) => commit(ctx.env || process.env, (S, unit) => upsertRoutine(S, params, unit), ctx.fetchImpl),
}

export const PLAN_TOOLS = [readPlan, assignWeekdayTool, overrideDayTool, saveRoutineTool]
