/* update_workout: corrects logged sets of a workout already in history ("the first set was 6 kg,
   not 6.5"). The save is the app's own workout editor (frontend/src/lib/session-edit.js), so the
   volume, the top set and the kept working weight follow the edit the same way. The trophies are
   read by record-rebuild.js, each workout at its own gym, and only where the edit can reach: the
   corrected exercises, from the corrected day on. */
import { z } from 'zod'
import { writePlan } from './write-plan.js'
import { editCompletedSession, saveWorkoutEdit } from '../../frontend/src/lib/session-edit.js'
import { recomputeTrophies } from '../../frontend/src/lib/record-rebuild.js'
import { EXIDX } from '../../frontend/src/lib/exercises.ts'
import { isSideSet, isDropSet, isRestPauseSet } from '../../frontend/src/lib/workout-model.ts'
import { LOG_LIMITS } from '../../frontend/src/lib/log-workout.ts'
import { stampChange, stampWorkout } from '../../frontend/src/lib/sync-merge.ts'

const LB_PER_KG = 2.2046226218
const list = v => (Array.isArray(v) ? v : [])
const nameOfEx = (S, id) => list(S.customEx).find(c => c?.id === id)?.n ?? EXIDX[id]?.n ?? String(id)
const key = v => String(v ?? '').trim().toLowerCase()
const valuesOf = s => ({ weight: s.w ?? null, ...(s.sec > 0 ? { seconds: s.sec } : { reps: s.r ?? null }) })

// Why a row cannot take this correction, or null.
function rowProblem(row, c) {
  if (isSideSet(row) || isDropSet(row) || isRestPauseSet(row) || row.min != null || row.km != null || row.m != null) {
    return 'only plain rep and timed sets can be corrected here; change per-side, drop, rest-pause, cardio and distance sets in the app'
  }
  if (c.weight === undefined && c.reps === undefined && c.seconds === undefined) return 'nothing to change: pass weight, reps or seconds'
  if (row.sec > 0 && c.reps !== undefined) return 'this set is timed: pass seconds, not reps'
  if (!(row.sec > 0) && c.seconds !== undefined) return 'this set is counted in reps: pass reps, not seconds'
  return null
}

function changeWorkout(S, doc, p, now) {
  delete S.active
  const target = list(S.workouts).find(w => w?.id === p.workout_id)
  if (!target) return { problems: [{ field: 'workout_id', input: p.workout_id, problem: 'no completed workout has this id (list_workouts has them)' }] }
  const active = editCompletedSession(S, target)
  const maxWeight = S.unit === 'lb' ? LOG_LIMITS.maxKg * LB_PER_KG : LOG_LIMITS.maxKg
  const problems = [], changed = []
  p.sets.forEach((c, i) => {
    const bad = (problem, extra) => problems.push({ field: `sets[${i}]`, input: c.exercise, problem, ...extra })
    const hits = list(active.entries).filter(e => key(e.id) === key(c.exercise) || key(nameOfEx(S, e.id)) === key(c.exercise))
    if (!hits.length) return bad('this workout has no such exercise', { candidates: list(active.entries).map(e => ({ id: e.id, name: nameOfEx(S, e.id) })) })
    if (hits.length > 1 && c.occurrence === undefined) return bad(`this workout has the exercise ${hits.length} times: pass occurrence (1 is the first)`)
    const entry = hits[(c.occurrence ?? 1) - 1]
    if (!entry) return bad(`this workout has the exercise ${hits.length} time(s) only`)
    const row = list(entry.sets)[c.set_number - 1]
    if (!row) return bad(`this exercise has ${list(entry.sets).length} sets`)
    const problem = rowProblem(row, c)
    if (problem) return bad(problem)
    if (c.weight > maxWeight) return bad(`a weight is at most ${Math.floor(maxWeight)}`)
    const before = valuesOf(row)
    if (c.weight !== undefined) row.w = c.weight
    if (c.reps !== undefined) row.r = c.reps
    if (c.seconds !== undefined) row.sec = c.seconds
    changed.push({ exercise: nameOfEx(S, entry.id), id: entry.id, set_number: c.set_number, before, after: valuesOf(row) })
  })
  if (problems.length) return { problems }

  const volume = { before: target.vol ?? null, after: target.vol ?? null }
  const trophies = { added: [], removed: [] }
  const summary = { workout_id: target.id, date: target.d, name: target.name ?? null, unit: S.unit === 'lb' ? 'lb' : 'kg', changed, volume, trophies }
  if (changed.every(c => JSON.stringify(c.before) === JSON.stringify(c.after))) return { unchanged: true, what: 'workout', summary }

  const saved = saveWorkoutEdit(S, now)
  delete S.active
  volume.after = saved.vol ?? null
  S.workouts = doc.workouts.map(w => (w?.id === saved.id ? { ...saved, prs: list(w.prs) } : w))
  const edited = new Set(changed.map(c => c.id))
  const earned = recomputeTrophies(S, now, { from: saved.d }).workouts
  S.workouts = S.workouts.map((w, i) => {
    const had = list(w?.prs), has = list(earned[i]?.prs)
    const added = has.filter(id => edited.has(id) && !had.includes(id))
    const removed = had.filter(id => edited.has(id) && !has.includes(id))
    if (!added.length && !removed.length) return w
    for (const id of added) trophies.added.push({ date: w.d, id, exercise: nameOfEx(S, id) })
    for (const id of removed) trophies.removed.push({ date: w.d, id, exercise: nameOfEx(S, id) })
    return stampWorkout({ ...w, prs: [...had.filter(id => !removed.includes(id)), ...added] }, now)
  })
  stampChange(doc, S, now)
  return { what: 'workout', summary }
}

export const updateWorkoutTool = {
  name: 'update_workout',
  description: [
    'Correct the weight, reps or seconds of sets in a workout already in the history ("the first set was 6 kg, not 6.5"). Take workout_id, the exercise and set_number from get_workout; only the values you pass change. It does not add or remove sets, and does not change per-side, drop, rest-pause, cardio or distance sets.',
    'The volume is worked out again, and so are the trophies (PRs) of the corrected exercises in this workout and every later one: a trophy that no longer holds goes, and a later workout can earn one.',
    'Call with dry_run: true first, show the user the sets before and after and the trophies added or removed, and save once they agree. Pass expected_revision (the preview\'s revision) so nothing is saved if the profile moved meanwhile.',
  ].join(' '),
  schema: {
    workout_id: z.string().min(1).describe('The id from list_workouts or get_workout.'),
    sets: z.array(z.object({
      exercise: z.string().min(1).max(120).describe('The exercise\'s id or full name, as get_workout gives it.'),
      set_number: z.number().int().min(1).describe('The set\'s number in get_workout, warm-ups included.'),
      occurrence: z.number().int().min(1).optional().describe('Only when the workout has the exercise more than once: which one, 1 is the first.'),
      weight: z.number().min(0).optional().describe('In the profile\'s unit (kg or lb), counted the way get_workout shows it.'),
      reps: z.number().int().min(1).max(LOG_LIMITS.maxReps).optional(),
      seconds: z.number().int().min(1).max(LOG_LIMITS.maxSec).optional().describe('For a timed set.'),
    })).min(1).max(100),
    dry_run: z.boolean().optional(),
    expected_revision: z.number().int().min(0).optional(),
  },
  handler: async (p, { env = process.env, fetchImpl } = {}) => writePlan({
    env, fetchImpl, dryRun: p.dry_run === true, exact: p.expected_revision ?? null,
    change: (S, doc) => changeWorkout(S, doc, p, Date.now()),
    view: (S, out) => out.summary,
  }),
}

export const WORKOUT_EDIT_TOOLS = [updateWorkoutTool]
