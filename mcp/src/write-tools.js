/* The write tool. log_workout files a session the user describes ("dumbbell curls, 12 kg,
   12/12/10, last set to failure") into their history, through their own openGym server
   (api-client.js), as if it had been logged on the phone: every device shows it within the
   half minute they poll the revision.

   The language is the LLM's job and the arithmetic is the lib's (frontend/src/lib/log-workout.js):
   the client turns what was said into exercises and sets, and this builds, checks and files them.
   What the lib will not guess at — a name the library spells twice, an exercise the user has not
   made yet — comes back as `problems` with candidates, for the LLM to put to the user. */
import crypto from 'node:crypto'
import { z } from 'zod'
import { isoDate, entryView, withCustomsIndexed } from './tools.js'
import { localUid, invalidate } from './state.js'
import { apiConfig, apiFetch, profilePaths } from './api-client.js'
import { buildLoggedWorkout, appendLoggedWorkout, findDuplicate, BODY_PARTS, LOG_LIMITS } from '../../frontend/src/lib/log-workout.ts'
import { friendlyDuration } from './labels.js'
import { toSpeed, speedUnitOf, KMH_PER_MPH } from '../../frontend/src/lib/speed.js'

const localIso = d => d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0')
const hhmm = t => { const d = new Date(t); return String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0') }
// Two writers racing the same profile resolve in a round or two; past that something keeps
// writing, and the user is better told than retried at.
const MAX_ATTEMPTS = 3
// Saves per hour, per profile (one process may serve several over HTTP). Logging a week someone
// forgot is a handful; a client looping on the tool is not, and each save is a full profile write
// on the server that every device pulls. The server counts a scoped token's writes too.
export const WRITE_LIMIT = 20
const WINDOW_MS = 60 * 60000
const savesBy = new Map()
export const _resetWriteWindow = () => { savesBy.clear() }
/** This hour's saves for the profile `key` (a token's or the configured one). */
export function savesOf(key, now) {
  const list = (savesBy.get(key) || []).filter(t => now - t < WINDOW_MS)
  if (savesBy.size > 1000 && !savesBy.has(key)) savesBy.clear()
  savesBy.set(key, list)
  return list
}

function fail(code, message) {
  const err = new Error(message)
  err.code = code
  return err
}

// The tool's snake_case parameters as the lib's description.
const inputOf = p => ({
  date: p.date,
  start: p.start,
  durationMin: p.duration_min,
  name: p.name,
  note: p.note,
  unit: p.unit,
  speedUnit: p.speed_unit,
  exercises: (p.exercises || []).map(ex => ({
    exercise: ex.exercise,
    createCustom: ex.create_custom,
    bodyPart: ex.body_part,
    note: ex.note,
    group: ex.group,
    perSide: ex.per_side,
    sets: (ex.sets || []).map(s => ({ reps: s.reps, seconds: s.seconds, weight: s.weight, warmup: s.warmup, failure: s.failure, rir: s.rir, rpe: s.rpe, minutes: s.minutes, speed: s.speed, distance: s.distance, incline: s.incline })),
  })),
})

// What was (or would be) saved, read back the way get_workout reads a session, so the user can
// check it in the words the app uses ("12 × 12 kg", "1:00").
function viewOf(w, S, resolved, speedUnit = speedUnitOf(S)) {
  const withCustoms = { ...S, customEx: [...(S.customEx || []), ...resolved.customEx] }
  return {
    workout_id: w.id,
    date: w.d,
    start: hhmm(w.start),
    duration: w.end > w.start ? friendlyDuration(w.end - w.start) : null,
    name: w.name,
    unit: S.unit === 'lb' ? 'lb' : 'kg',
    volume: w.vol,
    ...(w.note ? { note: w.note } : {}),
    prs: (w.prs || []).map(id => resolved.resolved.find(r => r.id === id)?.name || id),
    exercises: w.entries.map(e => {
      const v = entryView(e, withCustoms, speedUnit)
      const r = resolved.resolved.find(x => x.id === e.id)
      return {
        id: e.id,
        name: v.name,
        ...(r?.input !== undefined && r.input !== v.name ? { you_said: r.input } : {}),
        ...(r?.created ? { new_custom_exercise: true } : {}),
        ...(r?.weightMeans ? { weight_means: r.weightMeans === 'each' ? 'per dumbbell' : 'both dumbbells together' } : {}),
        // The numbers spelled out next to the app's own label ("12×10 F": 12 kg, 10 reps, to
        // failure), so reading it back to the user cannot swap the weight and the reps.
        sets: e.sets.map((row, i) => row.min != null ? {
          // A cardio set: its minutes, the speed in the unit the call used (or the profile's), the
          // distance that follows, and the grade.
          label: v.sets[i].label,
          minutes: row.min,
          speed: Math.round(toSpeed(row.speed || 0, speedUnit) * 100) / 100, speed_unit: speedUnit,
          ...(speedUnit === 'mph' ? { distance_mi: Math.round((row.km ?? row.speed * row.min / 60) / KMH_PER_MPH * 100) / 100 } : { distance_km: Math.round((row.km ?? row.speed * row.min / 60) * 100) / 100 }),
          ...(row.incline ? { incline: row.incline } : {}),
          ...(row.rpe != null ? { rpe: row.rpe } : {}),
        } : ({
          label: v.sets[i].label,
          weight: Number(row.w) || 0,
          ...(row.sec != null ? { seconds: row.sec } : { reps: row.r }),
          ...(row.phase === 'warmup' ? { warmup: true } : {}),
          ...(row.failure ? { failure: true } : {}),
          ...(row.rir != null ? { rir: row.rir } : {}),
          ...(row.rpe != null ? { rpe: row.rpe } : {}),
        })),
        ...(e.note ? { note: e.note } : {}),
      }
    }),
  }
}

const setSchema = z.looseObject({
  reps: z.number().int().min(1).max(LOG_LIMITS.maxReps).optional().describe('Reps done. Give reps for a rep exercise, or seconds for a hold, never both in one exercise.'),
  seconds: z.number().min(1).max(LOG_LIMITS.maxSec).optional().describe('Seconds held, for a timed exercise (plank, hang, wall sit).'),
  weight: z.number().min(0).optional().describe('Load in `unit`. Omit or 0 for bodyweight. On an assistance machine it is the help (less is better). For dumbbells: as the profile logs that exercise (see weight_means in the reply).'),
  warmup: z.boolean().optional().describe('A warm-up set: kept out of volume, PRs and the next suggested weight.'),
  failure: z.boolean().optional().describe('Taken to failure.'),
  rir: z.number().min(0).max(10).optional().describe('Reps in reserve, if the user said it. Not with rpe.'),
  rpe: z.number().min(6).max(10).optional().describe('RPE, if the user said it. Not with rir. The only effort a cardio set takes.'),
  minutes: z.number().int().min(1).max(LOG_LIMITS.maxCardioMin).optional().describe('Cardio only (treadmill, bike, rower…): whole minutes of this interval. A cardio set is minutes plus speed or distance, never reps or weight.'),
  speed: z.number().min(0).optional().describe('Cardio: average speed in speed_unit. Omit when nobody said it.'),
  distance: z.number().positive().optional().describe('Cardio: distance covered, km (or miles with speed_unit mph), instead of the speed. Not with speed.'),
  incline: z.number().min(0).max(LOG_LIMITS.maxIncline).optional().describe('Cardio on foot (treadmill, stairs): grade in percent. Refused on a bike or rower.'),
})

export const logWorkout = {
  name: 'log_workout',
  description: [
    'Log a workout the user describes into their openGym history (it syncs to all their devices). Turn what they said into exercises and one entry per set:',
    '"curls, 12 kg, 12/12/10" is three sets of {reps, weight: 12}; "3 sets of 12, except the last was 10" is 12, 12, 10.',
    'Ask instead of assuming when the weight, the number of sets or the reps are unclear.',
    'Exercises are matched against the user\'s library by name or id. A common name resolves to the library\'s default variant ("shoulder press" is the barbell one): when the reply\'s `name` differs from `you_said` and the variant matters (dumbbell vs barbell, machine vs cable), confirm with the user, or pass an id. If a name matches several exercises, or none, nothing is saved and `problems` lists candidates: ask the user which one, then call again with its id.',
    'Only set create_custom for an exercise the user confirms is not in the library.',
    'Call with dry_run: true first when you had to interpret anything, show the user the preview, and log it once they agree.',
    'Cardio is minutes per set plus speed or distance and an optional incline: "20 min treadmill walk at 3.5 mph, incline 7" is {exercise: "treadmill", sets: [{minutes: 20, speed: 3.5, incline: 7}]} with speed_unit "mph".',
    'Calling again with the same description does not log it twice. Exercises that share a group, and sit next to each other, are one superset. per_side marks a unilateral exercise; the reps are the total of both sides. A timed hold with per_side is one set per described row, stored as a left and a right hold of those seconds.',
  ].join(' '),
  schema: {
    date: isoDate().optional().describe('YYYY-MM-DD the session was done; defaults to today. Not in the future.'),
    start: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'HH:MM, 24 h').optional().describe('Start time HH:MM, if the user said it. Without it a session logged today ends now; one in the past starts at 18:00.'),
    duration_min: z.number().min(1).max(LOG_LIMITS.maxDurationMin).optional().describe('How long the session took, in minutes, if known.'),
    name: z.string().max(80).optional().describe('A name for the session, e.g. "Arms" or "Push day". Defaults to "Workout".'),
    note: z.string().max(500).optional().describe('A note on the whole session.'),
    unit: z.enum(['kg', 'lb']).optional().describe('The unit the user gave weights in; defaults to the profile\'s. Converted when it differs.'),
    speed_unit: z.enum(['kmh', 'mph']).optional().describe('The unit cardio speeds (and distances: km or mi) are given in; defaults to the profile\'s.'),
    exercises: z.array(z.looseObject({
      exercise: z.string().min(1).max(120).describe('Exercise name as the user said it ("dumbbell curl"), or an exercise id from search_exercises or an earlier answer.'),
      create_custom: z.boolean().optional().describe('Create this as the user\'s own exercise when the library has nothing matching. Only after the user confirms.'),
      body_part: z.enum(BODY_PARTS).optional().describe('Body part of a new custom exercise, when its name does not say.'),
      note: z.string().max(280).optional().describe('A note on this exercise today.'),
      group: z.string().min(1).max(40).optional().describe('Superset id. Adjacent exercises with the same group are one superset.'),
      per_side: z.boolean().optional().describe('Unilateral. Reps are the total of both sides. A timed hold is one set per described row, stored as left then right.'),
      sets: z.array(setSchema).min(1).max(LOG_LIMITS.maxSets),
    })).min(1).max(LOG_LIMITS.maxExercises),
    dry_run: z.boolean().optional().describe('Build and return the preview without saving anything.'),
    allow_duplicate: z.boolean().optional().describe('Log it even though the same sets are already logged that day (a genuine second session). Give it a different start or name too.'),
  },
  handler: async (params, { env = process.env, fetchImpl } = {}) => {
    const cfg = apiConfig(env)
    const opts = fetchImpl ? { fetchImpl } : {}
    // One clock for every attempt: a retry after a conflict files the same workout, not a later one.
    const now = Date.now()
    const paths = profilePaths(cfg)
    const saves = savesOf(crypto.createHash('sha256').update(cfg.token).digest('hex'), now)
    if (!params.dry_run && saves.length >= WRITE_LIMIT) {
      throw fail('ERATE', `log_workout already saved ${WRITE_LIMIT} workouts in the last hour, the most it takes in one go; nothing was saved. Wait a bit, or log the rest in the app.`)
    }
    // Hold the slot before the first await, so two overlapping calls cannot both pass the cap.
    // A preview never takes one; a call that does not save gives it back.
    let held = false
    if (!params.dry_run) { saves.push(now); held = true }
    const release = () => {
      if (!held) return
      const i = saves.indexOf(now)
      if (i >= 0) saves.splice(i, 1)
      held = false
    }
    try {
    const input = inputOf({ ...params, date: params.date || localIso(new Date(now)) })

    const me = await apiFetch(cfg, paths.me, opts)
    const uid = me.body?.user?.id
    // A guard that cannot read whose token this is refuses rather than steps aside.
    if (typeof uid !== 'string' || !uid) throw fail('EAPI', `the openGym server did not say which profile the token belongs to (GET ${paths.me}); nothing was saved`)
    const local = localUid()
    if (local && local !== uid) {
      // The ids go to the operator on stderr, not into the model's context (state.js ambiguousUid).
      console.error(`[opengym-mcp] OPENGYM_TOKEN is for profile ${uid}, this server reads ${local}`)
      throw fail('EPROFILE', 'OPENGYM_TOKEN belongs to another profile than the one this server reads: pair again from the right profile, or set OPENGYM_UID to match (the ids are on the server\'s stderr)')
    }

    let got = await apiFetch(cfg, paths.data, opts)
    // A description without a unit is in the profile's, as the profile was when first read: a
    // retry after another device switched kg ↔ lb reads the same numbers the same way.
    let unit = null, meanings = null
    for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
      const doc = got.body?.state
      if (!doc || typeof doc !== 'object') {
        throw fail('ENOSTATE', 'this profile has no synced data on the server yet: open openGym and sign in on a device once, then try again')
      }
      // The document exactly as the server sent it, plus the workout: anything else in the PUT —
      // a default filled in here — would be stamped as an edit made now and land on every device.
      const S = structuredClone(doc)
      unit = unit || (S.unit === 'lb' ? 'lb' : 'kg')
      // The profile's own exercises indexed for the build, as the app has them: a custom one-arm
      // dumbbell press counts one bell, a custom assisted machine folds towards less help.
      const built = withCustomsIndexed(S, () => buildLoggedWorkout(S, input, { now, unit, meanings }))
      if (built.problems) {
        return { logged: false, problems: built.problems, next: 'Nothing was saved. Settle these with the user (pick a candidate id, fix a set) and call again.' }
      }
      // What each dumbbell weight meant on the first read stays what it means on a retry.
      meanings = meanings || Object.fromEntries(built.workout.entries.map(e => [e.id, e.target?.dbLoad || 'as']))
      const su = params.speed_unit || speedUnitOf(S)
      if (params.dry_run) {
        // Filed into a throw-away copy, so the preview carries the PR badges the save will give
        // (they are decided against the history around it); a duplicate previews the description.
        const dup = findDuplicate(S, built.workout)
        const refused = dup && (dup.sameRequest || !params.allow_duplicate)
        let shown = built.workout, against = S
        if (!refused) {
          const copy = structuredClone(S)
          const tried = withCustomsIndexed({ customEx: [...(copy.customEx || []), ...built.customEx] }, () =>
            appendLoggedWorkout(copy, built, { now, allowDuplicate: params.allow_duplicate === true }))
          if (tried.added) { shown = tried.workout; against = copy }
        }
        return { logged: false, dry_run: true, would_log: viewOf(shown, against, built, su), ...(refused ? { duplicate_of: dup.workout.id } : {}) }
      }
      const added = withCustomsIndexed({ customEx: [...(S.customEx || []), ...built.customEx] }, () =>
        appendLoggedWorkout(S, built, { now, allowDuplicate: params.allow_duplicate === true }))
      if (!added.added) {
        return { logged: false, duplicate: true, workout_id: added.workout.id, date: added.workout.d, message: 'This session is already in the history; nothing was added. If it really was a second session, call again with allow_duplicate: true and a different start or name.' }
      }
      const put = await apiFetch(cfg, paths.data, { ...opts, method: 'PUT', body: { state: S, baseRev: got.body.rev ?? 0, ...(typeof doc._wid === 'string' ? { baseWid: doc._wid } : {}) } })
      if (put.status !== 409) {
        invalidate()
        held = false
        // The operator's trail (stderr, as the profile guard's): which workout went in, for what
        // day and at which revision. Never the token, and nothing the model sees.
        const sets = added.workout.entries.reduce((n, e) => n + e.sets.length, 0)
        console.error(`[opengym-mcp] log_workout saved ${added.workout.id} for ${added.workout.d} (${added.workout.entries.length} exercises, ${sets} sets), rev ${put.body?.rev ?? '?'}`)
        return { logged: true, ...viewOf(added.workout, S, built, su), revision: put.body?.rev ?? null }
      }
      // Another device wrote in between: the server sent its current document back with the 409,
      // so the workout is built again on top of that one. A 409 without one (a proxy's page) is
      // not something to build on.
      if (!put.body?.state || typeof put.body.state !== 'object' || typeof put.body.rev !== 'number') {
        throw fail('EAPI', 'the openGym server answered 409 without the current profile; nothing was saved')
      }
      got = { status: 200, body: { state: put.body.state, rev: put.body.rev } }
    }
    throw fail('ECONFLICT', `the profile kept changing on the server (${MAX_ATTEMPTS} attempts); nothing was saved, try again in a moment`)
    } finally {
      release()
    }
  },
}

// Batch backfill of up to BATCH_LIMIT past sessions in one PUT. It uses the
// same build as log_workout (same set fields, cardio included) and one of log_workout's hourly saves.
export const BATCH_LIMIT = 30

export function stageWorkouts(S, inputs, { now = Date.now(), apply = true, speedUnit, unit: unitIn, meanings } = {}) {
  if (!Array.isArray(inputs) || inputs.length < 1 || inputs.length > BATCH_LIMIT) {
    throw fail('EINVAL', `log_workouts takes 1 to ${BATCH_LIMIT} workouts`)
  }
  const unit = unitIn || (S.unit === 'lb' ? 'lb' : 'kg')
  const su = speedUnit || speedUnitOf(S)
  const problems = []
  const ready = []
  // Builds run on a throw-away copy so a later item can resolve a custom exercise an earlier
  // item just made, and a failed item still leaves the caller's profile untouched.
  const staging = structuredClone(S)
  // The first-read default stays on the staging copy only: putting it on the input would change
  // deterministic ids, and writing it onto S would stamp a speed-unit edit into the save.
  if (speedUnit === 'kmh' || speedUnit === 'mph') staging.speedUnit = speedUnit
  inputs.forEach((params, index) => {
    if (!params?.date) {
      problems.push({ index, problems: [{ problem: 'each workout needs a date (YYYY-MM-DD)' }] })
      return
    }
    // Keep an explicit per-item speed_unit; omit the resolved default so ids stay as log_workout's.
    const input = inputOf(params)
    const one = withCustomsIndexed(staging, () => buildLoggedWorkout(staging, input, { now, unit, meanings }))
    if (one.problems) problems.push({ index, date: params.date, problems: one.problems })
    else {
      staging.customEx = [...(staging.customEx || []), ...(one.customEx || [])]
      ready.push({ params, one })
    }
  })
  if (problems.length) return { logged: false, problems, next: 'Nothing was saved. Settle these and call again.' }
  const builtMeanings = {}
  for (const { one } of ready) {
    for (const e of one.workout.entries) {
      if (!Object.hasOwn(builtMeanings, e.id)) builtMeanings[e.id] = e.target?.dbLoad || 'as'
    }
  }
  const viewAdded = (profile, added) => added.map(({ id, params, one }) => {
    const w = (profile.workouts || []).find(x => x && x.id === id) || one.workout
    return viewOf(w, profile, one, params.speed_unit || su)
  })
  // A later item may resolve a custom exercise an earlier item created. If that earlier item is
  // skipped as a duplicate, its definition never landed on S, so carry the staged definitions
  // the accepted workout actually uses. Unused staged customs stay off the profile.
  const stagedById = new Map((staging.customEx || []).filter(c => c?.id).map(c => [c.id, c]))
  const customsFor = one => {
    const have = new Set((one.customEx || []).map(c => c.id))
    const extra = []
    const seen = new Set(have)
    for (const e of one.workout.entries || []) {
      const c = stagedById.get(e.id)
      if (!c || seen.has(c.id)) continue
      seen.add(c.id)
      extra.push(c)
    }
    return [...(one.customEx || []), ...extra]
  }
  if (!apply) {
    const copy = structuredClone(S)
    const added = []
    for (const { params, one } of ready) {
      const dup = findDuplicate(copy, one.workout)
      const refused = dup && (dup.sameRequest || !params.allow_duplicate)
      if (refused) { added.push({ id: one.workout.id, params, one, preview: one.workout }); continue }
      const customs = customsFor(one)
      const tried = withCustomsIndexed(
        { customEx: [...(copy.customEx || []), ...customs] },
        () => appendLoggedWorkout(copy, { ...one, customEx: customs }, { now, allowDuplicate: params.allow_duplicate === true }),
      )
      added.push({ id: tried.workout.id, params, one, preview: tried.added ? null : one.workout })
    }
    const would_log = added.map(({ id, params, one, preview }) => {
      const w = preview || (copy.workouts || []).find(x => x && x.id === id) || one.workout
      return viewOf(w, preview ? S : copy, one, params.speed_unit || su)
    })
    return { logged: false, dry_run: true, would_log, meanings: builtMeanings }
  }
  const added = []
  const duplicates = []
  for (const { params, one } of ready) {
    const customs = customsFor(one)
    const oneAdded = withCustomsIndexed(
      { customEx: [...(S.customEx || []), ...customs] },
      () => appendLoggedWorkout(S, { ...one, customEx: customs }, { now, allowDuplicate: params.allow_duplicate === true }),
    )
    if (!oneAdded.added) duplicates.push({ workout_id: oneAdded.workout.id, date: oneAdded.workout.d })
    else added.push({ id: oneAdded.workout.id, params, one })
  }
  if (!added.length) {
    return { logged: false, duplicate: true, duplicates, message: 'Every workout in this batch is already in the history. Nothing was saved.', meanings: builtMeanings }
  }
  // Views after every append: a later session dated earlier can take a PR badge back.
  return { logged: true, count: added.length, workouts: viewAdded(S, added), meanings: builtMeanings, ...(duplicates.length ? { duplicates } : {}) }
}

// log_workout's own fields, with the date required.
const { dry_run: _dry, date: _date, ...oneShape } = logWorkout.schema
const sessionShape = { ...oneShape, date: isoDate().describe('YYYY-MM-DD the session was done. Required here, so a batch cannot file every row as today.') }

export const logWorkouts = {
  name: 'log_workouts',
  description: `Log up to ${BATCH_LIMIT} past workouts in one save. Each item uses the same exercise and set fields as log_workout (cardio, supersets and per_side included), and each needs its own date. One call counts as one of the ${WRITE_LIMIT} saves allowed per hour, shared with log_workout. If any exercise is ambiguous, nothing is saved. A workout already in the history is skipped. Needs OPENGYM_URL and OPENGYM_TOKEN.`,
  schema: {
    workouts: z.array(z.looseObject(sessionShape)).min(1).max(BATCH_LIMIT),
    dry_run: z.boolean().optional().describe('Preview every workout and save nothing.'),
  },
  handler: async (params, { env = process.env, fetchImpl } = {}) => {
    const cfg = apiConfig(env)
    const opts = fetchImpl ? { fetchImpl } : {}
    const now = Date.now()
    const paths = profilePaths(cfg)
    const saves = savesOf(crypto.createHash('sha256').update(cfg.token).digest('hex'), now)
    if (!params.dry_run && saves.length >= WRITE_LIMIT) {
      throw fail('ERATE', `workout saves already used ${WRITE_LIMIT} of ${WRITE_LIMIT} this hour (log_workout and log_workouts share that cap); nothing was saved`)
    }
    let held = false
    if (!params.dry_run) { saves.push(now); held = true }
    const release = () => {
      if (!held) return
      const i = saves.indexOf(now)
      if (i >= 0) saves.splice(i, 1)
      held = false
    }
    try {
    const me = await apiFetch(cfg, paths.me, opts)
    const uid = me.body?.user?.id
    if (typeof uid !== 'string' || !uid) throw fail('EAPI', `the openGym server did not say which profile the token belongs to (GET ${paths.me}); nothing was saved`)
    const local = localUid()
    if (local && local !== uid) {
      console.error(`[opengym-mcp] OPENGYM_TOKEN is for profile ${uid}, this server reads ${local}`)
      throw fail('EPROFILE', 'OPENGYM_TOKEN belongs to another profile than the one this server reads: pair again from the right profile, or set OPENGYM_UID to match (the ids are on the server\'s stderr)')
    }
    let got = await apiFetch(cfg, paths.data, opts)
    // Same as log_workout: a retry after kg ↔ lb, a speed-unit change, or a dumbbell-setting
    // change reads the first profile's unit, speed unit and meanings, while the workouts
    // themselves are rebuilt on the new document.
    let unit = null, meanings = null, speedUnit = null
    for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
      const doc = got.body?.state
      if (!doc || typeof doc !== 'object') {
        throw fail('ENOSTATE', 'this profile has no synced data on the server yet: open openGym and sign in on a device once, then try again')
      }
      const S = structuredClone(doc)
      unit = unit || (S.unit === 'lb' ? 'lb' : 'kg')
      speedUnit = speedUnit || speedUnitOf(S)
      const summary = stageWorkouts(S, params.workouts, { now, apply: params.dry_run !== true, unit, meanings, speedUnit })
      meanings = meanings || summary.meanings || null
      const { meanings: _kept, ...shown } = summary
      if (!shown.logged) return shown
      const put = await apiFetch(cfg, paths.data, { ...opts, method: 'PUT', body: { state: S, baseRev: got.body.rev ?? 0, ...(typeof doc._wid === 'string' ? { baseWid: doc._wid } : {}) } })
      if (put.status !== 409) {
        invalidate()
        held = false
        console.error(`[opengym-mcp] log_workouts saved ${shown.count} for rev ${put.body?.rev ?? '?'}`)
        return { ...shown, revision: put.body?.rev ?? null }
      }
      if (!put.body?.state || typeof put.body.state !== 'object' || typeof put.body.rev !== 'number') {
        throw fail('EAPI', 'the openGym server answered 409 without the current profile; nothing was saved')
      }
      got = { status: 200, body: { state: put.body.state, rev: put.body.rev } }
    }
    throw fail('ECONFLICT', `the profile kept changing on the server (${MAX_ATTEMPTS} attempts); nothing was saved, try again in a moment`)
    } finally {
      release()
    }
  },
}

export const WRITE_TOOLS = [logWorkout, logWorkouts]
