/* The plan's write tools: create_routine, update_routine and delete_routine (#960, #310). They save
   through the openGym api like log_workout (api-client.js), with a paired session or a scoped token
   that holds Plans at "Change directly". The rules are frontend/src/lib/routine-write.js.

   The revision contract (#310): list_routines and get_routine say the profile's `revision`. An edit
   given `expected_revision` and a delete (which always needs one, and confirm: true) are written over
   exactly that revision or not at all: when the profile moved, the answer is a conflict to read again
   and put to the user, never a retry against data the user did not see. A new routine, or an edit
   without expected_revision, is built again on the current document after a conflict, like a
   logged workout. */
import crypto from 'node:crypto'
import { z } from 'zod'
import { getRoutine, withCustomsIndexed } from './tools.js'
import { localUid, invalidate, withProfile, currentProfile } from './state.js'
import { apiConfig, apiFetch, profilePaths } from './api-client.js'
import { savesOf, WRITE_LIMIT } from './write-tools.js'
import { createRoutine, updateRoutine, removeRoutine, routineWeekdays, ROUTINE_LIMITS, WEEKDAYS, POLICY_INPUTS } from '../../frontend/src/lib/routine-write.js'
import { resolveExercise } from '../../frontend/src/lib/log-workout.js'
import { POLICIES_FOR } from '../../frontend/src/lib/progression.js'

const MAX_ATTEMPTS = 3
const fail = (code, message) => Object.assign(new Error(message), { code })

/**
 * Reads the profile, applies `change(S)` (→ { problems } | { result }), and writes it back.
 * `exact`: a revision the write must land on, no retry. → the tool's answer.
 */
async function writePlan({ change, exact = null, dryRun = false, env, fetchImpl, view }) {
  const cfg = apiConfig(env)
  const opts = fetchImpl ? { fetchImpl } : {}
  const paths = profilePaths(cfg)
  const now = Date.now()
  const saves = savesOf(crypto.createHash('sha256').update(cfg.token).digest('hex'), now)
  if (!dryRun && saves.length >= WRITE_LIMIT) throw fail('ERATE', `already ${WRITE_LIMIT} saves in the last hour, the most this takes in one go; nothing was saved`)
  const me = await apiFetch(cfg, paths.me, opts)
  const uid = me.body?.user?.id
  if (typeof uid !== 'string' || !uid) throw fail('EAPI', `the openGym server did not say which profile the token belongs to (GET ${paths.me}); nothing was saved`)
  const local = localUid()
  if (local && local !== uid) {
    console.error(`[opengym-mcp] the token is for profile ${uid}, this server reads ${local}`)
    throw fail('EPROFILE', 'the token belongs to another profile than the one this server reads: nothing was saved (the ids are on the server\'s stderr)')
  }
  let got = await apiFetch(cfg, paths.data, opts)
  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
    const doc = got.body?.state
    if (!doc || typeof doc !== 'object') throw fail('ENOSTATE', 'this profile has no synced data on the server yet: open openGym and sign in on a device once, then try again')
    const rev = got.body.rev ?? 0
    if (exact != null && rev !== exact) {
      return { saved: false, conflict: true, revision: rev, message: `The profile changed since revision ${exact} (it is at ${rev} now). Nothing was saved: read the routine again (get_routine), show the user what it is now, and ask before trying again.` }
    }
    const S = structuredClone(doc)
    const out = withCustomsIndexed(S, () => change(S))
    if (out.conflict) return { saved: false, conflict: true, revision: rev, message: out.message }
    if (out.problems) return { saved: false, problems: out.problems, next: 'Nothing was saved. Settle these with the user (pick a candidate id, fix a number) and call again.' }
    const shown = view(S, out)
    if (dryRun) return { saved: false, dry_run: true, would_save: shown, revision: rev }
    const put = await apiFetch(cfg, paths.data, { ...opts, method: 'PUT', body: { state: S, baseRev: rev, ...(typeof got.body.wid === 'string' ? { baseWid: got.body.wid } : typeof doc._wid === 'string' ? { baseWid: doc._wid } : {}) } })
    if (put.status !== 409) {
      invalidate()
      saves.push(now)
      console.error(`[opengym-mcp] plan saved (${out.what}), rev ${put.body?.rev ?? '?'}`)
      return { saved: true, ...shown, revision: put.body?.rev ?? null }
    }
    if (exact != null) {
      return { saved: false, conflict: true, revision: put.body?.rev ?? null, message: 'Another device saved in between. Nothing was saved: read the routine again and ask the user before trying again.' }
    }
    if (!put.body?.state || typeof put.body.state !== 'object' || typeof put.body.rev !== 'number') throw fail('EAPI', 'the openGym server answered 409 without the current profile; nothing was saved')
    got = { status: 200, body: { state: put.body.state, rev: put.body.rev, wid: put.body.wid } }
  }
  throw fail('ECONFLICT', `the profile kept changing on the server (${MAX_ATTEMPTS} attempts); nothing was saved, try again in a moment`)
}

// The routine as get_routine reads it, from the document just built.
const routineView = (S, id) => {
  const p = currentProfile()
  const v = withProfile({ ...(p || {}), state: S, user: p?.user || { id: localUid() || 'profile', name: '' } }, () => getRoutine.handler({ routine_id: id }))
  delete v.revision
  return { routine: { ...v, weekdays: routineWeekdays(S, id) } }
}

// A backup with its own plan. Every plan field is optional, and a plan that gives a field but no
// sets takes the slot's sets.
const backupObjSchema = z.object({
  exercise: z.string().min(1).max(120).describe('Backup exercise name or id.'),
  sets: z.number().int().min(1).max(ROUTINE_LIMITS.maxSets).optional(),
  reps: z.number().int().min(1).max(ROUTINE_LIMITS.maxReps).optional(),
  reps_min: z.number().int().min(1).max(ROUTINE_LIMITS.maxReps).optional(),
  policy: z.enum(POLICY_INPUTS).optional(),
  bands: z.array(z.string().min(1).max(40)).max(4).optional(),
  seconds: z.number().int().min(1).max(ROUTINE_LIMITS.maxSec).optional(),
  minutes: z.number().int().min(1).max(360).optional(),
  speed: z.number().positive().optional(),
  incline: z.number().min(0).max(40).optional(),
  weight: z.number().min(0).optional(),
  rest_sec: z.number().int().min(0).max(ROUTINE_LIMITS.maxRestSec).optional(),
  note: z.string().max(ROUTINE_LIMITS.maxNote).optional(),
})
// A backup is an id or a name, or that plus its own plan. The routine-write parser accepts a
// string entry or an object entry.
const backupSchema = z.union([z.string().min(1).max(120), backupObjSchema])

const exerciseSchema = z.object({
  exercise: z.string().min(1).max(120).describe('Exercise name as the user said it ("barbell squat"), or an exercise id from search_exercises or an earlier answer (an id never matches the wrong exercise).'),
  sets: z.number().int().min(1).max(ROUTINE_LIMITS.maxSets).optional().describe('Number of sets. Omit for the profile\'s default (3 unless they set their own).'),
  reps: z.number().int().min(1).max(ROUTINE_LIMITS.maxReps).optional().describe('Reps per set, for a rep exercise. With reps_min it is the top of the rep range.'),
  reps_min: z.number().int().min(1).max(ROUTINE_LIMITS.maxReps).optional().describe('The bottom of a rep range, below reps: "8 to 12" is reps_min 8, reps 12 (what get_routine reads back as reps_min and reps). Only under double, steady or triple progression, set by `policy` here or on the routine.'),
  policy: z.enum(POLICY_INPUTS).optional().describe('This exercise\'s own progression rule, over the routine\'s (get_routine: policy_override). linear, greyskull, double, steady, triple, undulating, density, ladder or off for reps; time or off for a hold. default takes the override away.'),
  superset: z.string().max(20).optional().describe('A superset label ("A", "B"). Exercises next to each other with the same label are done as one superset (a pair, a tri-set, a circuit) and rest once, after the round, taking the longest rest_sec of the group. "" takes the exercise out of its superset; omitted, update_routine keeps the group the slot had.'),
  bands: z.array(z.string().min(1).max(40)).max(4).optional().describe('The resistance bands each set starts with, by the profile\'s band names or ids (they climb to heavier bands once every set reaches the top of the reps). [] takes them away. Do not give a band\'s resistance as weight: on a band exercise a weight is refused, since it would stop the bands from moving up.'),
  seconds: z.number().int().min(1).max(ROUTINE_LIMITS.maxSec).optional().describe('Seconds per set, for a hold (plank). Not with reps.'),
  minutes: z.number().int().min(1).max(360).optional().describe('Cardio target duration in whole minutes. Only for cardio-mode slots; distance-mode slots are rejected. A note does not set this numeric target.'),
  speed: z.number().positive().optional().describe('Positive cardio target speed in speed_unit, or the profile speed unit when omitted. Omit to keep the existing/default speed. For cardio-mode slots only; distance-mode slots are rejected.'),
  incline: z.number().min(0).max(40).optional().describe('Cardio incline in percent (0–40), only on incline-capable cardio such as treadmill/walking in cardio mode. Distance-mode slots are rejected; 0 clears an existing incline.'),
  weight: z.number().min(0).optional().describe('Planned load in `unit`; omit or 0 to start from what the user lifted last time. Not on an exercise loaded with bands (use bands).'),
  rest_sec: z.number().int().min(0).max(ROUTINE_LIMITS.maxRestSec).optional().describe('Rest after each set, seconds. 0 or omitted: the global rest timer.'),
  note: z.string().max(ROUTINE_LIMITS.maxNote).optional().describe('A note shown with this exercise in the workout.'),
  backups: z.array(backupSchema).max(5).optional().describe(
    'Backup exercises for this slot, at most five. The user swaps to one in the workout when the machine is busy. ' +
    'Each backup can carry its own plan. Omit to keep the existing backups. Pass [] to remove them all.'
  ),
})
const weekdaysSchema = z.array(z.enum(WEEKDAYS)).max(7)
const routinePolicySchema = z.enum([...POLICIES_FOR.reps, 'default']).describe('The routine\'s progression rule for its exercises (get_routine: policy): linear, greyskull, double, steady, triple, undulating, density, ladder or off. default follows the profile\'s. An exercise\'s own policy wins over it.')

export const createRoutineTool = {
  name: 'create_routine',
  description: [
    'Create a routine in the user\'s openGym plan (it syncs to all their devices), e.g. "squat 5 × 5 at 100 kg, plank 3 × 60 s, Tuesdays and Fridays".',
    'Exercises are matched against the library like log_workout: when a name matches several or none, nothing is saved and `problems` lists candidates to put to the user.',
    'Each exercise starts the way picking it in the app starts it; only what you pass is set on top. For cardio, set numeric targets on that exercise, for example {exercise: "treadmill", minutes: 10, speed: 5, incline: 1}. `minutes` is 1–360 whole minutes; `incline` is 0–40 percent on incline-capable cardio. A note is text only and does not set duration. Do not set these fields on a slot already configured in distance mode; change its mode in the app first. `speed` uses top-level `speed_unit` (`kmh` or `mph`), defaulting to the profile unit. `weekdays` puts it on those days of the weekly plan, next to whatever is planned there already.',
    'Rep ranges and progression: `policy` on the routine or an exercise ("double"), and `reps_min` with `reps` for the range, e.g. {exercise: "bench press", reps_min: 8, reps: 12}. Supersets: the same `superset` label on exercises next to each other. Band exercises: `bands` by the profile\'s band names, never a weight.',
    'Backups: `backups` sits inside each exercise. It lists the exercises that the user can swap to when a machine is busy. A string sets an id with the slot plan. An object sets an id and its own plan. Omit it to keep the backups that a slot has. Pass [] to clear the list. Use update_routine_slot_backups to change one slot only.',
    'Call with dry_run: true first when you interpreted anything, show the preview, and save once the user agrees.',
  ].join(' '),
  schema: {
    name: z.string().min(1).max(ROUTINE_LIMITS.maxName),
    exercises: z.array(exerciseSchema).min(1).max(ROUTINE_LIMITS.maxExercises),
    policy: routinePolicySchema.optional(),
    weekdays: weekdaysSchema.optional().describe('The weekdays to plan it on.'),
    unit: z.enum(['kg', 'lb']).optional().describe('The unit weights are given in; defaults to the profile\'s.'),
    speed_unit: z.enum(['kmh', 'mph']).optional().describe('The unit cardio speed is given in; defaults to the profile speed unit.'),
    dry_run: z.boolean().optional(),
  },
  handler: async (p, { env = process.env, fetchImpl } = {}) => writePlan({
    env, fetchImpl, dryRun: p.dry_run === true,
    change: S => { const r = createRoutine(S, p); return r.problems ? r : { ...r, what: `new routine ${r.routine.id}` } },
    view: (S, out) => routineView(S, out.routine.id),
  }),
}

export const updateRoutineTool = {
  name: 'update_routine',
  description: [
    'Change a routine: rename it, replace its exercise list, append exercises, or move it to other weekdays. Use routine_id from list_routines.',
    '`exercises` is the whole new list in order; an exercise named again keeps everything its slot had (rest, warm-ups, progression, notes) except what you pass. For cardio, set numeric targets on the exercise itself, e.g. {exercise: "treadmill", minutes: 10, speed: 5, incline: 1}. `minutes` is 1–360 whole minutes; `incline` is 0–40 percent when supported. Notes are text only and do not set duration. Do not set these fields on a slot already configured in distance mode; change its mode in the app first. `speed` uses top-level `speed_unit` (`kmh` or `mph`), defaulting to the profile unit. `add_exercises` appends. `weekdays` is every day it should be on (it leaves the others); omit it to leave the schedule alone.',
    'Each exercise takes the same reps_min, policy, superset and bands as in create_routine; `policy` at the top changes the routine\'s own rule.',
    '`backups` sits inside each exercise. Omit it to keep the backups that a slot has, or pass [] to clear the list. To change one slot only, use update_routine_slot_backups.',
    'Pass expected_revision (from get_routine) when the user confirmed a change against what they saw: if the profile moved since, nothing is saved and you get a conflict to read again.',
  ].join(' '),
  schema: {
    routine_id: z.string().min(1),
    name: z.string().min(1).max(ROUTINE_LIMITS.maxName).optional(),
    exercises: z.array(exerciseSchema).min(1).max(ROUTINE_LIMITS.maxExercises).optional(),
    add_exercises: z.array(exerciseSchema).min(1).max(ROUTINE_LIMITS.maxExercises).optional(),
    policy: routinePolicySchema.optional(),
    weekdays: weekdaysSchema.optional(),
    unit: z.enum(['kg', 'lb']).optional(),
    speed_unit: z.enum(['kmh', 'mph']).optional(),
    expected_revision: z.number().int().min(0).optional(),
    dry_run: z.boolean().optional(),
  },
  handler: async (p, { env = process.env, fetchImpl } = {}) => {
    if (p.name == null && p.exercises == null && p.add_exercises == null && p.weekdays == null && p.policy == null) {
      return { saved: false, problems: [{ field: 'routine', problem: 'nothing to change: pass name, exercises, add_exercises, policy or weekdays' }] }
    }
    return writePlan({
      env, fetchImpl, dryRun: p.dry_run === true, exact: p.expected_revision ?? null,
      change: S => { const r = updateRoutine(S, p.routine_id, p); return r.problems ? r : { ...r, what: `routine ${p.routine_id} changed` } },
      view: S => routineView(S, p.routine_id),
    })
  },
}

export const deleteRoutineTool = {
  name: 'delete_routine',
  description: 'Delete a routine from the plan, and from every weekday and date it was planned on. Logged workouts stay. Only after the user said yes to deleting that routine by name: pass confirm: true and expected_revision from get_routine or list_routines. If the profile changed since, nothing is deleted and you get a conflict to read again.',
  schema: {
    routine_id: z.string().min(1),
    confirm: z.literal(true).describe('The user agreed to delete this routine.'),
    expected_revision: z.number().int().min(0),
    dry_run: z.boolean().optional(),
  },
  handler: async (p, { env = process.env, fetchImpl } = {}) => {
    if (p.confirm !== true) return { saved: false, problems: [{ field: 'confirm', problem: 'ask the user first, then pass confirm: true' }] }
    if (!Number.isInteger(p.expected_revision)) return { saved: false, problems: [{ field: 'expected_revision', problem: 'read the routine first (get_routine) and pass its revision' }] }
    return writePlan({
      env, fetchImpl, dryRun: p.dry_run === true, exact: p.expected_revision,
      change: S => { const r = removeRoutine(S, p.routine_id); return r.problems ? r : { ...r, what: `routine ${p.routine_id} deleted` } },
      view: (S, out) => ({ deleted: { id: out.routine.id, name: out.routine.name }, ...(Object.keys(out.dropped || {}).length ? { dates_cleared: Object.keys(out.dropped) } : {}) }),
    })
  },
}

// The slot that `p.exercise` or `p.position` names, or a problem. A number names a 1-based
// position. A string goes through resolveExercise, then every slot that holds the id is a
// candidate.
function slotOfEdit(S, r, p) {
  const ex = r.ex || []
  const posGiven = p.position != null
  if (posGiven && (p.position < 1 || p.position > ex.length)) {
    return { problems: [{ field: 'position', problem: `the routine has ${ex.length} slots, so position ${p.position} does not exist` }] }
  }
  if (typeof p.exercise === 'number') {
    if (p.exercise > ex.length) return { problems: [{ field: 'exercise', problem: `the routine has ${ex.length} slots, so exercise ${p.exercise} does not exist` }] }
    if (posGiven && p.position !== p.exercise) return { problems: [{ field: 'exercise', problem: 'position and exercise name different slots' }] }
    return { slot: ex[p.exercise - 1], pos: p.exercise }
  }
  if (typeof p.exercise === 'string') {
    const hit = resolveExercise(S, p.exercise)
    if (hit.problem) return { problems: [{ field: 'exercise', input: p.exercise, problem: hit.problem, ...(hit.candidates ? { candidates: hit.candidates } : {}) }] }
    if (posGiven) {
      if (ex[p.position - 1].id !== hit.id) return { problems: [{ field: 'exercise', problem: 'position and exercise name different slots' }] }
      return { slot: ex[p.position - 1], pos: p.position }
    }
    const holds = ex.map((s, i) => (s.id === hit.id ? i + 1 : 0)).filter(Boolean)
    if (!holds.length) return { problems: [{ field: 'exercise', input: p.exercise, problem: 'no slot in this routine holds that exercise' }] }
    if (holds.length > 1) return { problems: [{ field: 'exercise', input: p.exercise, problem: 'more than one slot holds that exercise; pass position', candidates: holds }] }
    return { slot: ex[holds[0] - 1], pos: holds[0] }
  }
  if (posGiven) return { slot: ex[p.position - 1], pos: p.position }
  return { problems: [{ field: 'position', problem: 'pass exercise or position to name the slot' }] }
}

export const updateRoutineSlotBackupsTool = {
  name: 'update_routine_slot_backups',
  description: [
    'Change the backup exercises of one routine slot. The tool keeps the other slots and their settings as they are, so use it instead of update_routine for a one-slot change.',
    'Name the slot with `exercise` (an id or a name) or with `position` (a 1-based slot number). Pass `backups` as a new list. A string sets an id with the slot plan. An object sets an id and its own plan. Pass [] to remove every backup.',
    'Pass expected_revision from get_routine when the user confirmed the change against what they saw: if the profile moved since, the tool saves nothing and returns a conflict to read again.',
  ].join(' '),
  schema: {
    routine_id: z.string().min(1),
    exercise: z.union([
      z.string().min(1).max(120),
      z.number().int().min(1).max(ROUTINE_LIMITS.maxExercises)
    ]).optional().describe('The slot by exercise id or name, or by 1-based position as a number. A name or an id is a string, so pass an id as a string even when it looks numeric.'),
    position: z.number().int().min(1).max(ROUTINE_LIMITS.maxExercises).optional().describe('The 1-based slot position. Pass it alone to name the slot.'),
    backups: z.array(backupSchema).max(5).describe('The new backup list for the slot. A string sets an id with the slot plan. An object sets an id and its own plan. Pass [] to remove every backup.'),
    unit: z.enum(['kg', 'lb']).optional().describe('The unit of a backup plan weight. It defaults to the profile unit.'),
    speed_unit: z.enum(['kmh', 'mph']).optional().describe('The unit of a backup plan speed. It defaults to the profile speed unit.'),
    expected_revision: z.number().int().min(0).optional().describe('The exact revision, as in update_routine.'),
    dry_run: z.boolean().optional(),
  },
  handler: async (p, { env = process.env, fetchImpl } = {}) => {
    const isPositional = p.position != null || typeof p.exercise === 'number'
    let firstSlotIds = null
    let firstSlotId = null
    return writePlan({
      env, fetchImpl, dryRun: p.dry_run === true, exact: p.expected_revision ?? null,
      change: S => {
        const r = (S.routines || []).find(x => x && x.id === p.routine_id)
        if (!r) return { problems: [{ field: 'routine_id', problem: 'no routine with this id; list_routines has them' }] }
        const slotIds = (r.ex || []).map(s => s?.id)
        if (isPositional && firstSlotIds !== null && (slotIds.length !== firstSlotIds.length || slotIds.some((id, i) => id !== firstSlotIds[i]))) {
          return { conflict: true, message: 'Another device changed the routine slots in between. Nothing was saved: read the routine again (get_routine) and try again.' }
        }
        // A string name must still point at the same exercise. A changed ID means that another device changed the exercise with that name.
        if (typeof p.exercise === 'string' && firstSlotId !== null) {
          const hit = resolveExercise(S, p.exercise)
          if (hit.problem || hit.id !== firstSlotId) {
            return { conflict: true, message: 'Another device changed the target exercise in between. Nothing was saved: read the routine again (get_routine) and try again.' }
          }
        }
        const found = slotOfEdit(S, r, p)
        if (found.problems) return found
        if (firstSlotId !== null && found.slot.id !== firstSlotId) {
          return { conflict: true, message: 'Another device changed the target exercise in between. Nothing was saved: read the routine again (get_routine) and try again.' }
        }
        if (firstSlotId === null) firstSlotId = found.slot.id
        if (isPositional && firstSlotIds === null) firstSlotIds = slotIds
        const exercises = (r.ex || []).map(s => (s === found.slot ? { exercise: s.id, backups: p.backups } : { exercise: s.id }))
        const out = updateRoutine(S, p.routine_id, { exercises, unit: p.unit, speed_unit: p.speed_unit })
        return out.problems ? out : { ...out, what: `routine ${p.routine_id} backups changed` }
      },
      view: S => routineView(S, p.routine_id),
    })
  },
}

export const ROUTINE_TOOLS = [createRoutineTool, updateRoutineTool, deleteRoutineTool, updateRoutineSlotBackupsTool]
