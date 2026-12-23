/* The plan's write tools: create_routine, update_routine and delete_routine (#960, #310), and
   create_exercise (#1596), one of the user's own exercises with no routine and no session. They save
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
import { createRoutine, updateRoutine, removeRoutine, routineWeekdays, ROUTINE_LIMITS, WARMUP_LIMITS, WEEKDAYS, POLICY_INPUTS, TM_LIMITS } from '../../frontend/src/lib/routine-write.ts'
import { ROUTINE_POLICIES } from '../../frontend/src/lib/progression.ts'
import { TM_DEFAULTS } from '../../frontend/src/lib/training-max.ts'
import { BACKOFF_PCT_MIN, BACKOFF_PCT_MAX } from '../../frontend/src/lib/backoff.js'
import { ROUTINE_NOTE_MAX } from '../../frontend/src/lib/routine-note.ts'
import { REP_HOLD_MAX } from '../../frontend/src/lib/rep-hold.ts'
import { FOLDER_MAX } from '../../frontend/src/lib/routine-folders.js'
import { BODY_PARTS, CUSTOM_NAME_MAX, createCustomExercise } from '../../frontend/src/lib/log-workout.ts'
import { ALL_EQUIPMENT } from '../../frontend/src/lib/equipment.js'
import { MUSCLES } from '../../frontend/src/lib/muscles.ts'

const MAX_ATTEMPTS = 3
const fail = (code, message) => Object.assign(new Error(message), { code })
/** Stands in for the write id of a document stored before write ids (writePlan). */
const docDigest = doc => 'h:' + crypto.createHash('sha256').update(JSON.stringify(doc)).digest('base64url')

/**
 * Reads the profile, applies `change(S)` (→ { problems } | { result }), and writes it back over the
 * revision it read (PUT with baseRev), building again on a conflict. log_bodyweight writes this way too.
 * `exact`: a revision the write must land on, no retry. `exactWid`: with `exact`, the write id that
 * revision had when it was read (a restore can bring a revision number back for other data; the write
 * id is random per write). A document stored before write ids has none, so a dry run answers a digest
 * of the document it read in its place (`h:` and the SHA-256), and `exactWid` binds to that: a backup
 * from before write ids, restored at the same revision with other data, is refused instead of written
 * over. The PUT can only quote a real write id, so the digest is checked on the read the write is built
 * from. → the tool's answer.
 */
export async function writePlan({ change, exact = null, exactWid = null, dryRun = false, env, fetchImpl, view }) {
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
    const wid = typeof got.body.wid === 'string' ? got.body.wid : typeof doc._wid === 'string' ? doc._wid : null
    const seen = wid ?? docDigest(doc)
    if (exact != null && (rev !== exact || (exactWid != null && seen !== exactWid))) {
      return { saved: false, conflict: true, revision: rev, message: `The profile changed since revision ${exact} (it is at ${rev} now). Nothing was saved: read the routine again (get_routine), show the user what it is now, and ask before trying again.` }
    }
    const S = structuredClone(doc)
    const out = change(S)
    if (out.problems) return { saved: false, problems: out.problems, next: 'Nothing was saved. Settle these with the user (pick a candidate id, fix a number) and call again.' }
    const shown = view(S, out)
    if (dryRun) return { saved: false, dry_run: true, would_save: shown, revision: rev, write_id: seen }
    const put = await apiFetch(cfg, paths.data, { ...opts, method: 'PUT', body: { state: S, baseRev: rev, ...(wid ? { baseWid: wid } : {}) } })
    if (put.status !== 409) {
      invalidate()
      saves.push(now)
      console.error(`[opengym-mcp] saved (${out.what}), rev ${put.body?.rev ?? '?'}`)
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

// The routine, and the user's own exercises the call made for it, so a preview shows both.
const planView = (S, out, id) => ({
  ...routineView(S, id),
  ...(out.created?.length ? { new_custom_exercises: out.created.map(c => ({ id: c.id, name: c.n, body_part: c.bp })) } : {}),
})

const warmupRowSchema = z.looseObject({
  reps: z.number().int().min(1).max(WARMUP_LIMITS.maxReps).describe('Reps of this warm-up set.'),
  percent: z.number().min(0).max(WARMUP_LIMITS.maxPct).optional().describe(`Load as a percent of the work weight (${WARMUP_LIMITS.minPct}-${WARMUP_LIMITS.maxPct}); 0 is the body alone on a weighted bodyweight lift.`),
  weight: z.number().min(0).optional().describe('Load in `unit`; saved as a percent of the exercise\'s work weight (the `weight` in the same call, else the planned one), so the exercise needs one.'),
  bar: z.literal(true).optional().describe('The empty bar.'),
})
const warmupsSchema = z.union([z.array(warmupRowSchema).max(WARMUP_LIMITS.maxRows), z.enum(['auto', 'none'])])
  .describe(`Warm-up sets before the work sets, lightest first, at most ${WARMUP_LIMITS.maxRows}, each with reps and exactly one of percent, weight or bar. Saved as percents of the work weight, as the app's "Keep these warm-ups" does, so they climb with progression. "auto": the app's generated ramp. "none" or []: no warm-ups. Omit to keep what the slot has. Rep exercises only.`)

const exerciseSchema = z.looseObject({
  exercise: z.string().min(1).max(120).describe('Exercise name as the user said it ("barbell squat"), or an exercise id from search_exercises or an earlier answer (an id never matches the wrong exercise).'),
  create_custom: z.boolean().optional().describe(`Make this the user's own exercise when the library has nothing matching, as log_workout does (named with its first ${CUSTOM_NAME_MAX} characters). Only after the user confirms the name; listed under new_custom_exercises. Not for cardio: make that with create_exercise first.`),
  body_part: z.enum(BODY_PARTS).optional().describe('Body part of a new custom exercise, when its name does not say.'),
  sets: z.number().int().min(1).max(ROUTINE_LIMITS.maxSets).optional().describe('Number of sets. Omit for the profile\'s default (3 unless they set their own).'),
  reps: z.number().int().min(1).max(ROUTINE_LIMITS.maxReps).optional().describe('Reps per set, for a rep exercise. With reps_min it is the top of the rep range.'),
  reps_min: z.number().int().min(1).max(ROUTINE_LIMITS.maxReps).optional().describe('The bottom of a rep range, below reps: "8 to 12" is reps_min 8, reps 12 (what get_routine reads back as reps_min and reps). Only under double, steady or triple progression, set by `policy` here or on the routine.'),
  policy: z.enum(POLICY_INPUTS).optional().describe('This exercise\'s own progression rule, over the routine\'s (get_routine: policy_override). linear, greyskull, double, steady, triple, undulating, density, ladder, wendler (5/3/1), accumulation (accumulation / intensification) or off for reps; time or off for a hold. default takes the override away. wendler and accumulation run on a training max and are set per exercise only.'),
  training_max: z.number().positive().optional().describe('The training max (TM) wendler and accumulation work every set out of, in `unit`. Omit to start from 90 % of the best estimated 1RM, or to keep the one the slot has. Setting it starts the rule again from week 1 / accumulation.'),
  training_max_increment: z.number().positive().optional().describe('What the training max goes up by each new cycle, in `unit`. Omit for the exercise\'s weight step.'),
  accumulation_percent: z.number().min(TM_LIMITS.pct[0]).max(TM_LIMITS.pct[1]).optional().describe(`accumulation only: the share of the training max the accumulation sets use, percent (default ${TM_DEFAULTS.accPct}). Their reps climb from reps_min to reps.`),
  intensification_sets: z.number().int().min(TM_LIMITS.intSets[0]).max(TM_LIMITS.intSets[1]).optional().describe(`accumulation only: sets of an intensification session (default ${TM_DEFAULTS.intSets}).`),
  intensification_reps: z.number().int().min(TM_LIMITS.intReps[0]).max(TM_LIMITS.intReps[1]).optional().describe(`accumulation only: reps of each intensification set (default ${TM_DEFAULTS.intReps}).`),
  intensification_percent: z.number().min(TM_LIMITS.pct[0]).max(TM_LIMITS.pct[1]).optional().describe(`accumulation only: the share of the training max for intensification, percent (default ${TM_DEFAULTS.intPct}).`),
  intensification_sessions: z.number().int().min(TM_LIMITS.intWins[0]).max(TM_LIMITS.intWins[1]).optional().describe(`accumulation only: good intensification sessions before the training max goes up and accumulation starts over (default ${TM_DEFAULTS.intWins}).`),
  back_off_percent: z.number().min(0).max(BACKOFF_PCT_MAX).optional().describe(`Top set, then back-off sets: every set after the first at this percent of the top set (${BACKOFF_PCT_MIN} to ${BACKOFF_PCT_MAX}), e.g. 90 for "100 kg, then 3 × 90 kg". 0 goes back to stepping each set down by the weight step. Rep exercises without pyramid sets or rest-pause.`),
  back_off_reps: z.number().int().min(0).max(ROUTINE_LIMITS.maxReps).optional().describe('Reps of the back-off sets, when they differ from the top set\'s (e.g. top set 5, back-off sets 8). Needs back_off_percent; 0 gives them the top set\'s reps again.'),
  sets_to_failure: z.union([z.enum(['last', 'all']), z.array(z.number().int().min(1).max(ROUTINE_LIMITS.maxSets)).max(ROUTINE_LIMITS.maxSets)]).optional().describe('Sets planned to failure: "last", "all", or the set numbers (1 is the first set), e.g. [3, 4]. [] for none. Omit to keep what the slot has.'),
  superset: z.string().max(20).optional().describe('A superset label ("A", "B"). Exercises next to each other with the same label are done as one superset (a pair, a tri-set, a circuit) and rest once, after the round, taking the longest rest_sec of the group. "" takes the exercise out of its superset; omitted, update_routine keeps the group the slot had.'),
  bands: z.array(z.string().min(1).max(40)).max(4).optional().describe('The resistance bands each set starts with, by the profile\'s band names or ids (they climb to heavier bands once every set reaches the top of the reps). [] takes them away. Do not give a band\'s resistance as weight: on a band exercise a weight is refused, since it would stop the bands from moving up.'),
  seconds: z.number().int().min(1).max(ROUTINE_LIMITS.maxSec).optional().describe('Seconds per set, for a hold (plank). Not with reps.'),
  minutes: z.number().int().min(1).max(360).optional().describe('Cardio target duration in whole minutes. Only for cardio-mode slots; distance-mode slots are rejected. A note does not set this numeric target.'),
  speed: z.number().positive().optional().describe('Positive cardio target speed in speed_unit, or the profile speed unit when omitted. Omit to keep the existing/default speed. For cardio-mode slots only; distance-mode slots are rejected.'),
  incline: z.number().min(0).max(40).optional().describe('Cardio incline in percent (0–40), only on incline-capable cardio such as treadmill/walking in cardio mode. Distance-mode slots are rejected; 0 clears an existing incline.'),
  weight: z.number().min(0).optional().describe('Planned load in `unit`; omit or 0 to start from what the user lifted last time. Not on an exercise loaded with bands (use bands).'),
  side: z.boolean().optional().describe('Per side (lunges, one-arm rows, side planks). For reps, `reps` stays the TOTAL of both sides, as the app logs it: 3 × 16 per side is 8 each side, and an odd total is rounded up to even. For a hold, the whole hold is done once per side. false switches it off. One-limb exercises start per side already.'),
  bodyweight: z.boolean().optional().describe('Done with the body as the load (no weight asked per set). true sets the weight to 0 unless you pass `weight` too, which is then the load added (a dip belt). Omit to keep what the library says.'),
  increment: z.number().positive().optional().describe('This exercise\'s own progression step: the weight added each time it moves up, in `unit` (e.g. 2.5), or seconds for a hold. Omit for the default step.'),
  warmups: warmupsSchema.optional(),
  rest_sec: z.number().int().min(0).max(ROUTINE_LIMITS.maxRestSec).optional().describe('Rest after each set, seconds. 0 or omitted: the global rest timer.'),
  hold_sec: z.number().int().min(0).max(REP_HOLD_MAX).optional().describe(`Hold each rep: seconds every rep stops in the position before going back to rest (1 to ${REP_HOLD_MAX}), as rehab plans write "3 × 10, hold 5 s". Rep exercises only. 0 takes it away; omitted, update_routine keeps what the slot has.`),
  note: z.string().max(ROUTINE_LIMITS.maxNote).optional().describe('A note shown with this exercise in the workout.'),
})
const weekdaysSchema = z.array(z.enum(WEEKDAYS)).max(7)
// The length is judged on the tidied name (routine-write.ts), which answers with a problem to
// settle; the bound here only keeps a runaway string out.
const folderSchema = z.string().max(FOLDER_MAX * 3)
// The training-max rules need a TM per lift, so a whole routine never takes them (ROUTINE_POLICIES).
const routinePolicySchema = z.enum([...ROUTINE_POLICIES, 'default']).describe('The routine\'s progression rule for its exercises (get_routine: policy): linear, greyskull, double, steady, triple, undulating, density, ladder or off. default follows the profile\'s. An exercise\'s own policy wins over it. wendler and accumulation are only an exercise\'s own policy.')
const noteSchema = z.string().max(ROUTINE_NOTE_MAX * 2)

export const createRoutineTool = {
  name: 'create_routine',
  description: [
    'Create a routine in the user\'s openGym plan (it syncs to all their devices), e.g. "squat 5 × 5 at 100 kg, plank 3 × 60 s, Tuesdays and Fridays".',
    'Exercises are matched against the library like log_workout: when a name matches several or none, nothing is saved and `problems` lists candidates to put to the user.',
    'Each exercise starts the way picking it in the app starts it; only what you pass is set on top. For cardio, set numeric targets on that exercise, for example {exercise: "treadmill", minutes: 10, speed: 5, incline: 1}. `minutes` is 1–360 whole minutes; `incline` is 0–40 percent on incline-capable cardio. A note is text only and does not set duration. Do not set these fields on a slot already configured in distance mode; change its mode in the app first. `speed` uses top-level `speed_unit` (`kmh` or `mph`), defaulting to the profile unit. `weekdays` puts it on those days of the weekly plan, next to whatever is planned there already.',
    'Rep ranges and progression: `policy` on the routine or an exercise ("double"), and `reps_min` with `reps` for the range, e.g. {exercise: "bench press", reps_min: 8, reps: 12}, and `increment` for its own weight step. `side: true` plans it per side, with `reps` the total of both sides (8 each side is reps 16); `bodyweight: true` for a bodyweight exercise, where `weight` is the load added. Supersets: the same `superset` label on exercises next to each other. Band exercises: `bands` by the profile\'s band names, never a weight.',
    'Warm-ups: `warmups` on an exercise, e.g. [{bar: true, reps: 10}, {percent: 50, reps: 5}, {percent: 75, reps: 3}], or "auto" / "none".',
    'An exercise the user confirms is not in the library is made as their own with create_custom (and body_part when the name does not say); the answer lists it under new_custom_exercises. A name close to one library exercise is planned as that one, so check the names in the answer.',
    '`folder` files it under that folder in Plan: when the user keeps related routines in a folder (a programme, a training block), put the new one there too, and ask when it is not clear which.',
    'Training max rules, per exercise: {exercise: "squat", policy: "wendler", training_max: 140} runs 5/3/1 (5s, 3s, 5/3/1 with the last set as many reps as possible, then a deload week); policy "accumulation" with reps_min and reps builds reps at a share of the training max, then a few heavy intensification sessions. Top set and back-off: back_off_percent (and back_off_reps). sets_to_failure: "last", "all" or set numbers.',
    '`note` is a note for the whole routine, shown at the top of its workout.',
    'Call with dry_run: true first when you interpreted anything, show the preview, and save once the user agrees.',
  ].join(' '),
  schema: {
    name: z.string().min(1).max(ROUTINE_LIMITS.maxName),
    folder: folderSchema.optional().describe(`The folder Plan lists it under, by name (at most ${FOLDER_MAX} characters). list_routines has the folders in use: an existing one\'s name (in any case) files it there in that folder\'s spelling, a new name starts a folder. Omit for no folder.`),
    note: noteSchema.optional().describe(`A note for the whole routine (how to run it), shown at the top of its workout. Plain text, line breaks kept, at most ${ROUTINE_NOTE_MAX} characters.`),
    exercises: z.array(exerciseSchema).min(1).max(ROUTINE_LIMITS.maxExercises),
    policy: routinePolicySchema.optional(),
    weekdays: weekdaysSchema.optional().describe('The weekdays to plan it on.'),
    unit: z.enum(['kg', 'lb']).optional().describe('The unit weights are given in; defaults to the profile\'s.'),
    speed_unit: z.enum(['kmh', 'mph']).optional().describe('The unit cardio speed is given in; defaults to the profile speed unit.'),
    dry_run: z.boolean().optional(),
  },
  handler: async (p, { env = process.env, fetchImpl } = {}) => writePlan({
    env, fetchImpl, dryRun: p.dry_run === true,
    change: S => withCustomsIndexed(S, () => { const r = createRoutine(S, p); return r.problems ? r : { ...r, what: `new routine ${r.routine.id}` } }),
    view: (S, out) => planView(S, out, out.routine.id),
  }),
}

export const updateRoutineTool = {
  name: 'update_routine',
  description: [
    'Change a routine: rename it, replace its exercise list, append exercises, move it to another folder, or move it to other weekdays. Use routine_id from list_routines.',
    '`exercises` is the whole new list in order; an exercise named again keeps everything its slot had (rest, warm-ups, progression, notes) except what you pass. For cardio, set numeric targets on the exercise itself, e.g. {exercise: "treadmill", minutes: 10, speed: 5, incline: 1}. `minutes` is 1–360 whole minutes; `incline` is 0–40 percent when supported. Notes are text only and do not set duration. Do not set these fields on a slot already configured in distance mode; change its mode in the app first. `speed` uses top-level `speed_unit` (`kmh` or `mph`), defaulting to the profile unit. `add_exercises` appends. `weekdays` is every day it should be on (it leaves the others); omit it to leave the schedule alone.',
    'Each exercise takes the same reps_min, policy, training_max (and the other training-max numbers), back_off_percent, back_off_reps, sets_to_failure, superset, bands, side, bodyweight, increment, hold_sec, warmups and create_custom as in create_routine; `policy` at the top changes the routine\'s own rule.',
    '`folder` moves it to that folder (an existing one from list_routines, or a new name) and "" takes it out of its folder; omit it to leave it where it is.',
    '`note` replaces the routine\'s own note and "" clears it; omit it to leave the note as it is.',
    'Pass expected_revision (from get_routine) when the user confirmed a change against what they saw: if the profile moved since, nothing is saved and you get a conflict to read again.',
  ].join(' '),
  schema: {
    routine_id: z.string().min(1),
    name: z.string().min(1).max(ROUTINE_LIMITS.maxName).optional(),
    folder: folderSchema.optional().describe(`The folder to move it to, as in create_routine (at most ${FOLDER_MAX} characters). "" takes it out of its folder. Omit to leave it where it is.`),
    note: noteSchema.optional().describe(`The routine's note, as in create_routine (at most ${ROUTINE_NOTE_MAX} characters). "" clears it. Omit to leave it as it is.`),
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
    if (p.name == null && p.exercises == null && p.add_exercises == null && p.weekdays == null && p.policy == null && p.folder == null && p.note == null) {
      return { saved: false, problems: [{ field: 'routine', problem: 'nothing to change: pass name, exercises, add_exercises, policy, folder, note or weekdays' }] }
    }
    return writePlan({
      env, fetchImpl, dryRun: p.dry_run === true, exact: p.expected_revision ?? null,
      change: S => withCustomsIndexed(S, () => { const r = updateRoutine(S, p.routine_id, p); return r.problems ? r : { ...r, what: `routine ${p.routine_id} changed` } }),
      view: (S, out) => planView(S, out, p.routine_id),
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

export const createExerciseTool = {
  name: 'create_exercise',
  description: [
    'Add an exercise of the user\'s own to their openGym library (it syncs to their devices, and only they see it), for something the library does not have, e.g. "Tindeq 20 mm half crimp pull".',
    'Search with search_exercises first. A name the library or the user already has, a common name for one ("skull crusher") or another spelling ("push up") is refused with the id to use; a name that means several ("pull up") comes back with the candidates to ask about.',
    'A name a word or two short of library names is still made, with those in close_matches: show them in the dry run, and use one of their ids instead if it is the same exercise.',
    'body_part is needed when the name does not say it. primary_muscles and secondary_muscles are optional, as in the app; without them muscle_balance counts it from its body part. The new id works in create_routine, update_routine and log_workout at once.',
    'Call with dry_run: true first, show the user the name, and save once they agree.',
  ].join(' '),
  schema: {
    name: z.string().min(1).max(CUSTOM_NAME_MAX).describe(`The exercise's name, at most ${CUSTOM_NAME_MAX} characters.`),
    body_part: z.enum(BODY_PARTS).optional().describe('Body part, when the name does not say.'),
    equipment: z.enum(ALL_EQUIPMENT).optional().describe('What it is done with. Omit when none of these fit.'),
    description: z.string().max(1000).optional().describe('How to do it, shown on the exercise in the app.'),
    primary_muscles: z.array(z.enum(MUSCLES)).max(MUSCLES.length).optional().describe('The muscles it mainly works, as the app\'s form picks them.'),
    secondary_muscles: z.array(z.enum(MUSCLES)).max(MUSCLES.length).optional().describe('Muscles it works less.'),
    dry_run: z.boolean().optional(),
  },
  handler: async (p, { env = process.env, fetchImpl } = {}) => writePlan({
    env, fetchImpl, dryRun: p.dry_run === true,
    change: S => { const r = createCustomExercise(S, p); return r.problems ? r : { ...r, what: `new exercise ${r.exercise.id}` } },
    view: (S, { exercise: c, close_matches }) => ({
      exercise: {
        id: c.id, name: c.n, body_part: c.bp, equipment: c.eq, ...(c.desc ? { description: c.desc } : {}),
        ...(c.primaries ? { primary_muscles: c.primaries, secondary_muscles: c.secondaries } : {}),
      },
      ...(close_matches ? { close_matches } : {}),
    }),
  }),
}

export const ROUTINE_TOOLS = [createRoutineTool, updateRoutineTool, deleteRoutineTool, createExerciseTool]
