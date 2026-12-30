/* update_workout and delete_workout: change or remove a session already in the history, the way
   the app's own editor does (frontend/src/lib/session-edit.js). They save through the api like the
   other write tools (writePlan in routine-tools.js), with a token that holds Workouts at "Change
   directly".

   The edit runs the app's editor on a copy of the profile: it opens the session as a draft, the
   changes go into the draft, and the editor's Save writes the record back, works out its volume
   and badges again, stamps it so the edit reaches every device, and lowers a kept working weight
   the edit took away (a typed 1000 corrected to 100). Delete is the editor's delete. A session
   running on a device at that moment is put back exactly as it was.

   New sets are built the way log_workout builds them (lib/log-workout.ts buildLoggedWorkout): the
   same exercise matching, units, set kinds and cardio fields, so "the second set was 60 kg, not
   80" reads the same here as in a logged session. */
import { z } from 'zod'
import { writePlan } from './routine-tools.js'
import { entryView, withCustomsIndexed } from './tools.js'
import { setSchema } from './write-tools.js'
import { buildLoggedWorkout, BODY_PARTS, LOG_LIMITS } from '../../frontend/src/lib/log-workout.ts'
import { editCompletedSession, saveWorkoutEdit, deleteEditedWorkout } from '../../frontend/src/lib/session-edit.js'
import { joinSessionNoProg } from '../../frontend/src/lib/session-noprog.js'
import { setVideosOf } from '../../frontend/src/lib/set-videos.js'
import { legacySyncKey } from '../../frontend/src/lib/workout-date.ts'

const list = v => (Array.isArray(v) ? v : [])
const keyOf = w => (w?.id != null ? w.id : legacySyncKey(w))
const findWorkout = (S, id) => list(S.workouts).find(w => String(keyOf(w)) === String(id)) || null
const problem = (field, text) => ({ problems: [{ field, problem: text }] })
// Fields of an entry that say how it was done in the session, not what was lifted: kept when its
// sets are replaced.
const ENTRY_KEEP = ['sg', 'note', 'notePin', 'noProg', 'rid', 'planned', 'muscleSnapshot']
// What a set row says about how that set went, not what was lifted: its form video, its own note,
// its colour tag, the heart rate the watch gave it and when it was ticked. A set given again keeps
// these from the set at its place, as a set corrected in the app's editor does; a set or an
// exercise taken out takes its own with it, as there. Warm-up, failure and effort are not kept:
// they are what the new set says.
const SET_KEEP = ['media', 'note', 'tag', 'hr', 'at']
const keepSetMeta = (was, next) => {
  const out = { ...next }
  for (const k of SET_KEEP) if (was?.[k] !== undefined && out[k] === undefined) out[k] = structuredClone(was[k])
  return out
}
// The form videos an edit takes out with their sets, by the exercise's position and the set's.
const videosOf = (entry, position, from = 0) => list(entry?.sets).flatMap((s, j) => (j >= from && setVideosOf(s).length ? [{ position, set: j + 1 }] : []))

const inputSets = sets => list(sets).map(s => ({ reps: s.reps, seconds: s.seconds, weight: s.weight, warmup: s.warmup, failure: s.failure, rir: s.rir, rpe: s.rpe, minutes: s.minutes, speed: s.speed, distance: s.distance, incline: s.incline }))

// The session read back the way get_workout reads one, with each exercise's position for a next edit.
const workoutView = (S, w) => withCustomsIndexed(S, () => ({
  workout_id: w.id ?? null,
  date: w.d,
  name: w.name || null,
  ...(w.note ? { note: w.note } : {}),
  unit: S.unit || 'kg',
  exercises: list(w.entries).map((e, i) => ({ position: i + 1, ...entryView(e, S) })),
}))

// writePlan words its conflicts for routines; these are about a workout.
const reworded = r => (r?.conflict ? { ...r, message: `The profile changed since the revision given (it is at ${r.revision ?? 'a newer one'} now). Nothing was saved: read the workout again (get_workout), show the user what it is now, and ask before trying again.` } : r)

// Runs `fn` on the app's editor with no session running, then puts a running one back.
function withEditor(S, fn) {
  const running = S.active ?? null
  S.active = null
  try { return fn() } finally { S.active = running }
}

const editSchema = z.looseObject({
  position: z.number().int().min(1).max(LOG_LIMITS.maxExercises).describe('The exercise to change, by its position in the workout (get_workout lists them in order, the first is 1).'),
  remove: z.literal(true).optional().describe('Take this exercise out of the workout, with all its sets.'),
  sets: z.array(setSchema).min(1).max(LOG_LIMITS.maxSets).optional().describe('All the sets of this exercise as they really were, in order. They replace the logged ones; give every set, not only the one that changes.'),
  note: z.string().max(280).optional().describe('This exercise\'s note in the workout. "" clears it.'),
})
const addSchema = z.looseObject({
  exercise: z.string().min(1).max(120).describe('Exercise name as the user said it, or an id from search_exercises.'),
  create_custom: z.boolean().optional().describe('Create this as the user\'s own exercise when the library has nothing matching. Only after the user confirms.'),
  body_part: z.enum(BODY_PARTS).optional().describe('Body part of a new custom exercise, when its name does not say.'),
  note: z.string().max(280).optional(),
  sets: z.array(setSchema).min(1).max(LOG_LIMITS.maxSets),
})

/** The change to the profile: the edited record, or problems. Pure, for the tests. */
export function editWorkout(S, p, { now = Date.now() } = {}) {
  const current = findWorkout(S, p.workout_id)
  if (!current) return problem('workout_id', 'no workout with this id; list_workouts has them')
  if (S.active?.editingWorkoutId != null && String(S.active.editingWorkoutId) === String(keyOf(current))) {
    return problem('workout_id', 'this workout is open in the app\'s editor right now: save or close it there first')
  }
  const edits = list(p.exercises)
  const count = list(current.entries).length
  const seen = new Set()
  for (const e of edits) {
    if (e.position > count) return problem('exercises', `position ${e.position}: the workout has ${count} exercise${count === 1 ? '' : 's'}`)
    if (seen.has(e.position)) return problem('exercises', `position ${e.position} is given twice`)
    seen.add(e.position)
    if (e.remove && (e.sets || e.note != null)) return problem('exercises', `position ${e.position}: remove it, or change it, not both`)
    if (!e.remove && !e.sets && e.note == null) return problem('exercises', `position ${e.position}: nothing to change (give sets, note or remove)`)
  }
  if (p.name == null && p.note == null && !edits.length && !list(p.add_exercises).length) {
    return problem('workout', 'nothing to change: pass name, note, exercises or add_exercises')
  }

  // New sets, built as log_workout builds a session: one throw-away session holds them all.
  const replaced = edits.filter(e => e.sets)
  const wanted = [
    ...replaced.map(e => ({ exercise: String(current.entries[e.position - 1].id), sets: inputSets(e.sets) })),
    ...list(p.add_exercises).map(a => ({ exercise: a.exercise, createCustom: a.create_custom, bodyPart: a.body_part, note: a.note, sets: inputSets(a.sets) })),
  ]
  let built = null
  if (wanted.length) {
    built = withCustomsIndexed(S, () => buildLoggedWorkout(S, { date: current.d, unit: p.unit, speedUnit: p.speed_unit, exercises: wanted }, { now, unit: p.unit }))
    if (built.problems) {
      // Problems name the exercises of that session; say which edit each one came from.
      const label = i => (i < replaced.length ? `exercises (position ${replaced[i].position})` : `add_exercises[${i - replaced.length}]`)
      return { problems: built.problems.map(x => {
        const m = /^exercises\[(\d+)\](.*)$/.exec(String(x.field || ''))
        return m ? { ...x, field: label(+m[1]) + m[2] } : x
      }) }
    }
  }
  const builtEntries = built ? built.workout.entries : []
  // buildLoggedWorkout drops an exercise with no set done; every set given here counts as done.
  if (builtEntries.length !== wanted.length) return problem('exercises', 'an exercise came out without any set: give each set its reps, seconds or minutes')

  return withEditor(S, () => {
    const draft = editCompletedSession(S, keyOf(current))
    if (p.name != null) draft.name = String(p.name).trim().slice(0, 80)
    if (p.note != null) draft.note = String(p.note).trim().slice(0, 500)
    const entries = list(draft.entries).slice()
    const videosGone = []
    replaced.forEach((e, i) => {
      const was = entries[e.position - 1]
      const next = { ...builtEntries[i] }
      for (const k of ENTRY_KEEP) if (was?.[k] !== undefined && next[k] === undefined) next[k] = was[k]
      next.sets = list(next.sets).map((row, j) => keepSetMeta(list(was?.sets)[j], row))
      videosGone.push(...videosOf(was, e.position, next.sets.length))
      // A dumbbell weight keeps the meaning it was logged with (each bell or both together), not
      // the profile's default of today: the same 20 stays the same load and the same volume. An
      // entry with no meaning stamped on it was logged as entered (lib/dumbbells.ts entryDbLoad).
      if (next.target && typeof next.target === 'object') {
        const target = { ...next.target }
        const logged = was?.target?.dbLoad
        if (logged === 'each' || logged === 'total') target.dbLoad = logged
        else delete target.dbLoad
        next.target = target
      }
      entries[e.position - 1] = next
    })
    for (const e of edits) {
      if (e.note == null || e.remove) continue
      const n = String(e.note).trim().slice(0, 280)
      if (n) entries[e.position - 1] = { ...entries[e.position - 1], note: n }
      else { const { note, notePin, ...rest } = entries[e.position - 1]; entries[e.position - 1] = rest }
    }
    const gone = new Set(edits.filter(e => e.remove).map(e => e.position - 1))
    for (const i of gone) videosGone.push(...videosOf(entries[i], i + 1))
    // An exercise added to a session kept out of progression as a whole stays out with the rest,
    // as one added in the app's editor does.
    const added = builtEntries.slice(replaced.length).map(e => joinSessionNoProg(draft, e))
    draft.entries = [...entries.filter((_, i) => !gone.has(i)), ...added]
    if (!draft.entries.length) { S.active = null; return problem('exercises', 'that takes out every exercise: delete the workout instead (delete_workout)') }
    // The user's own exercises the call made, as log_workout files them: before the save, so the
    // volume, the badges and the kept weight read them as they read every other (an assisted one
    // counts the help given, not a load). The profile is a copy; nothing is kept on a problem.
    S.customEx = list(S.customEx)
    const known = new Set(S.customEx.map(c => c?.id))
    for (const c of built?.customEx || []) if (!known.has(c.id) && draft.entries.some(x => x.id === c.id)) S.customEx.push({ ...c })
    let saved
    try { saved = withCustomsIndexed(S, () => saveWorkoutEdit(S, now)) } catch (err) { S.active = null; return problem('workout', String(err?.message || err)) }
    return { workout: saved, videosGone, what: `workout ${saved.id} edited` }
  })
}

/** The change to the profile: the workout taken out, or problems. Pure, for the tests. */
export function removeWorkout(S, id) {
  const current = findWorkout(S, id)
  if (!current) return problem('workout_id', 'no workout with this id; list_workouts has them')
  if (S.active?.editingWorkoutId != null && String(S.active.editingWorkoutId) === String(keyOf(current))) {
    return problem('workout_id', 'this workout is open in the app\'s editor right now: close it there first')
  }
  return withEditor(S, () => {
    editCompletedSession(S, keyOf(current))
    // The kept weight the delete lowers is read as the app reads it, the user's own exercises included.
    withCustomsIndexed(S, () => deleteEditedWorkout(S))
    return { workout: current, what: `workout ${keyOf(current)} deleted` }
  })
}

export const updateWorkoutTool = {
  name: 'update_workout',
  description: [
    'Correct a workout already in the user\'s openGym history (it syncs to their devices): a wrong weight or rep count, a set that was not logged, an exercise logged by mistake or forgotten, the name or the note.',
    'Read it first with get_workout (by workout_id from list_workouts): its exercises are numbered by position, the first is 1.',
    'To change an exercise\'s sets, give `sets` with ALL its sets as they really were, in order (they replace the logged ones), set by set as in log_workout: {reps, weight}, {seconds}, warmup, failure, rir or rpe, cardio minutes with speed or distance.',
    '`remove: true` takes an exercise out; `add_exercises` adds ones that were done but not logged, matched by name or id like log_workout.',
    'When the session happened (its day and times) is not changed here: the app does that on the workout.',
    'A set given again keeps its form video, note, colour tag, heart rate and time from the set at its place; a set or exercise taken out takes its video with it, and the answer lists those (videos_removed): tell the user before saving.',
    'Call with dry_run: true first, show the user the workout as it would be, and save once they agree. With expected_revision (get_workout\'s revision) it saves only over the version the user saw.',
  ].join(' '),
  schema: {
    workout_id: z.string().min(1).max(120).describe('The workout to change, from list_workouts or get_workout.'),
    name: z.string().max(80).optional().describe('A new name for the session.'),
    note: z.string().max(500).optional().describe('The note on the whole session. "" clears it.'),
    exercises: z.array(editSchema).max(LOG_LIMITS.maxExercises).optional().describe('Changes to the exercises it has, by position.'),
    add_exercises: z.array(addSchema).max(LOG_LIMITS.maxExercises).optional().describe('Exercises done in that session but not logged, added after the others.'),
    unit: z.enum(['kg', 'lb']).optional().describe('The unit weights are given in; defaults to the profile\'s. Converted when it differs.'),
    speed_unit: z.enum(['kmh', 'mph']).optional(),
    expected_revision: z.number().int().min(0).optional(),
    dry_run: z.boolean().optional(),
  },
  handler: async (p, { env = process.env, fetchImpl } = {}) => {
    const now = Date.now()
    return reworded(await writePlan({
      env, fetchImpl, dryRun: p.dry_run === true, exact: p.expected_revision ?? null,
      change: S => editWorkout(S, p, { now }),
      view: (S, out) => ({
        workout: workoutView(S, out.workout),
        ...(out.videosGone?.length ? { videos_removed: out.videosGone } : {}),
      }),
    }))
  },
}

export const deleteWorkoutTool = {
  name: 'delete_workout',
  description: [
    'Delete one workout from the user\'s openGym history, on every device, as the app\'s Delete workout does. Its photos and videos go with it.',
    'Only when the user clearly asked for this workout to go: show it (get_workout) and get their yes first.',
    'It needs confirm: true and expected_revision, the revision get_workout gave, so it removes only the workout the user saw.',
  ].join(' '),
  schema: {
    workout_id: z.string().min(1).max(120),
    confirm: z.literal(true).describe('The user agreed to delete this workout.'),
    expected_revision: z.number().int().min(0),
    dry_run: z.boolean().optional(),
  },
  handler: async (p, { env = process.env, fetchImpl } = {}) => reworded(await writePlan({
    env, fetchImpl, dryRun: p.dry_run === true, exact: p.expected_revision,
    change: S => removeWorkout(S, p.workout_id),
    view: (S, out) => ({ deleted: { workout_id: out.workout.id ?? null, date: out.workout.d, name: out.workout.name || null, exercises: list(out.workout.entries).length } }),
  })),
}

export const WORKOUT_EDIT_TOOLS = [updateWorkoutTool, deleteWorkoutTool]
