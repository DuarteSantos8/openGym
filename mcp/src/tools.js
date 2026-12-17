import { strengthProgress, BASELINE_FORMULA, explainEstimate } from '../../shared/strength/e10rm.ts'
import { currentDbLoad, historyAs } from '../../frontend/src/lib/dumbbells.js'
import { isGymSplit, brandAt, currentGymId } from '../../frontend/src/lib/gym-split.js'
import { recordHistory, inRecordPeriod } from '../../frontend/src/lib/record-period.js'
/* The read-only tools. Each handler returns JSON; labels.js pre-substitutes any
   {0}/{1} template the lib returns so the LLM gets final text, not template strings.
   ISO dates are validated on the way in; the handlers never see 'yesterday'. */
import { z } from 'zod'
import { getState, getUser } from './state.js'
import { setNoteOf } from '../../frontend/src/lib/set-notes.js'
import { setTagCell } from '../../frontend/src/lib/set-tags.js'
import { speedUnitOf } from '../../frontend/src/lib/speed.js'
import {
  fmt, setLabel, exLine, muscleName, policyName, friendlyDuration, ratio, muscleOrder
} from './labels.js'
import {
  isBw, modeOf, workoutVolume, setsDone, setUnitsTotal, effectiveRoutine, effectiveRoutineIds, lastEntryFor, workoutAt
} from '../../frontend/src/lib/history.js'
import { queueView, queueNext, pinState } from '../../frontend/src/lib/queue.js'
import { exOr, registerCustom, allExercises, searchScore, CATEGORIES, isAssisted } from '../../frontend/src/lib/exercises.js'
import { isWarmupRow, isFailureSet, hasCompletedWork } from '../../frontend/src/lib/workout-model.js'
import {
  bestSetOf, best1RM, e1rmSeries, DEFAULT_FORMULA, REP_CAP
} from '../../frontend/src/lib/onerm.js'
import { loadOfWorkouts, rankOf, levelsOf } from '../../frontend/src/lib/muscles.js'
import { policyFor, profileRule } from '../../frontend/src/lib/progression.js'
import { buildSessionEntries, startsFromLast } from '../../frontend/src/lib/session-start.js'
import { programmesOf, programmeStatus, programmeRoutineIds } from '../../frontend/src/lib/programmes.js'
import { readingsOf, dailyModeOf } from '../../frontend/src/lib/weigh-ins.js'
import { setVideosOf, setVideoCount } from '../../frontend/src/lib/set-videos.js'
import { DEFAULT_SECONDS_PER_REP, estimatedRepDuration, estimateWorkoutRest } from './rest-estimation.js'
import { workoutMuscleProfiles, addMuscleOverlap } from './muscle-overlap.js'

/* ---------- helpers ---------- */

// A 'YYYY-MM-DD' the calendar actually has. The regex alone let 2026-02-30 through, and
// new Date('2026-02-30T12:00:00') rolls over to March 2 — so preview_session answered for
// March 2 while echoing February 30 back as the date it had answered for. Round-trip the string
// through the same local-noon construction the handlers use and insist it comes back unchanged;
// as a zod refine that is a -32602 at the SDK boundary instead of a confident wrong answer.
const localIso = d => d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0')
const todayIso = () => localIso(new Date())
export const isoDate = () => z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'must be YYYY-MM-DD').refine(
  v => { const d = new Date(v + 'T12:00:00'); return !Number.isNaN(d.getTime()) && localIso(d) === v },
  { message: 'not a date the calendar has (YYYY-MM-DD)' }
)

// A custom exercise lives in S.customEx and is merged into EXIDX by registerCustom() at
// store load (useStore.js:54). The MCP server deliberately never calls it: http.js serves
// several profiles from one process behind withRemoteState, so mutating the module-global
// index would leak one profile's customs into another's reads.
const customOf = (id, S) => (S.customEx || []).find(ex => ex.id === id)
// exOr's miss is a placeholder object, not null — callers that only need a name are fine
// with it, callers feeding muscle resolution are NOT. Use customOf directly there.
const exerciseOf = (id, S) => customOf(id, S) || exOr(id)
// The session builder, though, reads each exercise's equipment and body part from that global
// index, so preview_session built a custom leg lift with the small load step where the app (which
// registers its customs) takes the larger one. It registers the profile's customs for the length
// of one synchronous build and takes them back out in the same call: nothing else, and no other
// profile's read, can run in between.
export function withCustomsIndexed(S, build) {
  registerCustom(Array.isArray(S.customEx) ? S.customEx : [])
  try { return build() } finally { registerCustom([]) }
}

// The app stamps a set's `at` when it is checked off.  It does not record
// actual start/end of the physical effort.  Imported/legacy sets have no `at`.
// Never make up an event time from the workout start or the row's UI position.
function validTimestampMs(at) {
  return typeof at === 'number' && Number.isFinite(at) && at > 0 && Number.isFinite(new Date(at).getTime()) ? at : null
}
function setCompletionMs(s) {
  return hasCompletedWork(s) ? validTimestampMs(s.at) : null
}

// Real completion order, independent of the exercise/row order in the plan.
// Durations are intervals between *completion ticks*, NOT measured rest periods:
// a new set's work, transitions and any intervening exercises are in that gap.
function workoutSetTimeline(w, S) {
  const events = (w.entries || []).flatMap((e, entryIndex) => (e.sets || []).flatMap((s, setIndex) => {
    const at = setCompletionMs(s)
    if (at == null) return []
    return [{
      exercise_id: e.id,
      exercise_name: exerciseOf(e.id, S).n,
      entry_index: entryIndex,
      set_index: setIndex,
      set_number: setIndex + 1,
      completed_at: new Date(at).toISOString(),
      completed_at_ms: at,
      weight: Number(s.w) || 0,
      reps: Number(s.r) || 0,
      ...(Number(s.sec) > 0 ? { seconds: Number(s.sec) } : {}),
      ...(Number(s.min) > 0 ? { minutes: Number(s.min) } : {}),
      ...(typeof s.id === 'string' && s.id ? { set_id: s.id } : {}),
      ...(isWarmupRow(s) ? { warmup: true } : {}),
      ...(isFailureSet(s) ? { failure: true } : {}),
      ...(s.rir != null && Number.isFinite(Number(s.rir)) ? { rir: Number(s.rir) } : {}),
      ...(s.rpe != null && Number.isFinite(Number(s.rpe)) ? { rpe: Number(s.rpe) } : {}),
      ...(setNoteOf(s) ? { note: setNoteOf(s) } : {}),
    }]
  }))
  events.sort((a, b) => a.completed_at_ms - b.completed_at_ms || a.entry_index - b.entry_index || a.set_index - b.set_index)
  const lastByExercise = new Map()
  events.forEach((e, i) => {
    const previous = events[i - 1]
    const previousSame = lastByExercise.get(e.exercise_id)
    e.completion_order = i + 1
    e.seconds_since_previous_completion = previous ? (e.completed_at_ms - previous.completed_at_ms) / 1000 : null
    e.seconds_since_previous_same_exercise_completion = previousSame ? (e.completed_at_ms - previousSame.completed_at_ms) / 1000 : null
    lastByExercise.set(e.exercise_id, e)
  })
  return events
}

function setDurationFields(s, mode, secondsPerRep) {
  const d = estimatedRepDuration(s, mode, secondsPerRep)
  return d ? { estimated_set_duration_sec: d.seconds, estimated_set_duration_range_sec: [d.min, d.max] } : {}
}

export function entryView(e, S, secondsPerRep = DEFAULT_SECONDS_PER_REP, speedUnit = speedUnitOf(S)) {
  const ex = exerciseOf(e.id, S)
  // Spread id into the cfg the way every call site in the app does (Workout.jsx, Stats.jsx,
  // progression.js) — the sheet saves a cardio target as {sets, min, speed} with no id and no
  // mode, so modeOf needs the id to fall through to isCardio(id).
  const cfg = { ...(e.target || {}), id: e.id }
  const mode = modeOf(cfg)
  return {
    id: e.id,
    name: ex.n,
    body_part: ex.bp || null,
    mode,
    target: e.target || null,
    sets: (e.sets || []).map((s, i) => ({
      set_number: i + 1,
      done: !!s.done,
      // Cardio in the profile's speed unit (mph on an lb profile that never chose), as the app shows it.
      label: setLabel(e.id, { ...s, done: undefined }, cfg, speedUnit),
      // Taken to failure (the app's "F"): RIR 0 for effort when nothing was rated by hand.
      ...(isFailureSet(s) ? { failure: true } : {}),
      w: Number(s.w) || 0,
      r: Number(s.r) || 0,
      sec: Number(s.sec) || 0,
      min: Number(s.min) || 0,
      speed: Number(s.speed) || 0,
      ...setDurationFields(s, mode, secondsPerRep),
      ...(setCompletionMs(s) != null ? {
        completed_at: new Date(s.at).toISOString(),
        completed_at_ms: s.at,
      } : {}),
      ...(typeof s.id === 'string' && s.id ? { set_id: s.id } : {}),
      ...(isWarmupRow(s) ? { warmup: true } : {}),
      ...(s.rir != null && Number.isFinite(Number(s.rir)) ? { rir: Number(s.rir) } : {}),
      ...(s.rpe != null && Number.isFinite(Number(s.rpe)) ? { rpe: Number(s.rpe) } : {}),
      // The set's own note (set menu → Note in the app), when it has one.
      ...(setNoteOf(s) ? { note: setNoteOf(s) } : {}),
      // The set's colour tag (set menu → Colour tag), the lifter's own code: "red", "blue", …
      ...(setTagCell(s) ? { color_tag: setTagCell(s) } : {})
    })),
    // How many of its sets have a form video (frontend lib/set-videos.js) — the count only. The
    // videos themselves, their files and their refs never reach a client of this server.
    ...(formVideos(e) ? { form_videos: formVideos(e) } : {})
  }
}
const formVideos = e => (Array.isArray(e?.sets) ? e.sets.reduce((n, s) => n + setVideosOf(s).length, 0) : 0)

// The place a split exercise's numbers are read at (#68, lib/gym-split.js): the gym's name and the
// brand there. Null for an exercise that is not split, which reads every gym.
function placeOf(S, exId) {
  if (!isGymSplit(S, exId)) return null
  const gym = currentGymId(S)
  const profile = (S.equipProfiles || []).find(p => p.id === gym)
  return { gym: String(profile?.name || '').trim() || null, brand: brandAt(S, exId, gym) || null }
}

// Best estimate per exercise, mirroring the UI's PR table: every eligible set across history, biggest wins.
// It asks bestSetOf() rather than scanning the rows here, so this table and the per-exercise answer of
// estimate_1rm are the same reading of the same history. They were not while this scanned: a unilateral
// set is one row carrying both sides, so the row's `r` is L+R and went over the rep cap while bestSetOf
// read each side's own reps, and a row with one side still unchecked is not `done` here but is completed
// work for the limb that finished it. The exercise then had a 1RM and no line in the PR table at once.
// An assistance machine is left out the same way (issue #232): the load is the help you were given.
// Warm-ups are skipped for the same reason bestSetOf() skips them (onerm.js): a heavy ramp row is not a
// record. Without this the coach's PR and the athlete's PR silently disagree for the same exercise.
// Each exercise is read from its records (recordHistory: the records period, and for a split exercise
// the place it is done now), the same history the app's trophies compare with (#68).
function prTable(S, formula) {
  const ids = new Set()
  for (const w of (S.workouts || [])) for (const e of (w.entries || [])) ids.add(e.id)
  const rows = []
  for (const id of ids) {
    let top = null
    for (const w of (recordHistory(S, id).workouts || [])) {
      for (const e of (w.entries || [])) {
        if (e.id !== id) continue
        const best = bestSetOf(e, formula)
        if (best && (!top || best.est > top.best.est)) top = { best, date: w.d }
      }
    }
    if (!top) continue
    const ex = exerciseOf(id, S)
    const place = placeOf(S, id)
    // exId as well as exName: the consumer needs an id, not a name — exOr() treats any
    // string as both, so passing exName where exId belongs would silently "work" wrong.
    rows.push({ exId: id, exName: ex.n, bp: ex.bp || null, est: top.best.est, w: top.best.w, r: top.best.r, date: top.date, ...(place ? { per_gym: place } : {}) })
  }
  return rows.sort((a, b) => b.est - a.est)
}

/* ---------- the 8 tools ---------- */

/** list_routines — names + counts of each routine in the user's plan. */
export const listRoutines = {
  name: 'list_routines',
  description: 'List the workout routines saved in the user\'s openGym profile (the same list the Plan screen shows). Each routine is a named set of exercises with set/rep targets. Use this to discover the plan structure before diving into a specific routine or today\'s workout.',
  schema: {},
  handler: () => {
    const S = getState()
    if (!S) return noState()
    return {
      unit: S.unit || 'kg',
      // The profile's revision: what update_routine and delete_routine take as expected_revision.
      revision: typeof S._rev === 'number' ? S._rev : null,
      routines: (S.routines || []).map(r => ({
        id: r.id,
        name: r.name,
        emoji: r.emoji || null,
        exercise_count: (r.ex || []).length,
        superset_groups: [...new Set((r.ex || []).map(e => e.sg).filter(Boolean))].length || 0,
        policy: policyFor(null, r, 'reps', profileRule(S)),
        exclude_from_progression: r.excludeFromProgression === true
      }))
    }
  }
}

/** get_routine — the full exercise list for one routine, including set/rep targets. */
export const getRoutine = {
  name: 'get_routine',
  description: 'Get the full exercise list for a single routine (the same view the routine editor shows). Returns mode (reps/time/cardio), set/rep/weight targets (a `pyramid` list of per-set rep targets, \'max\' meaning as many reps as possible, when the exercise uses pyramid sets, with `pyramid_rest_sec` and `pyramid_weight` per set where planned, 0 meaning the exercise\'s rest or last time\'s weight), superset links, any per-exercise custom increment or Epley deload factor, and each exercise\'s own rest in seconds (absent means it inherits the global rest timer). Use routine_id from list_routines.',
  schema: { routine_id: z.string().min(1) },
  handler: ({ routine_id }) => {
    const S = getState()
    if (!S) return noState()
    const r = (S.routines || []).find(x => x.id === routine_id)
    if (!r) { const e = new Error(`no routine with id ${JSON.stringify(routine_id)}`); e.code = 'ENOENT'; throw e }
    return {
      id: r.id,
      name: r.name,
      emoji: r.emoji || null,
      policy: policyFor(null, r, 'reps', profileRule(S)),
      policy_name: policyName(policyFor(null, r, 'reps', profileRule(S))),
      exclude_from_progression: r.excludeFromProgression === true,
      unit: S.unit || 'kg',
      revision: typeof S._rev === 'number' ? S._rev : null,
      exercises: (r.ex || []).map((cfg, i) => {
        const ex = exerciseOf(cfg.id, S)
        const mode = modeOf(cfg)
        return {
          position: i + 1,
          id: cfg.id,
          name: ex.n,
          body_part: ex.bp || null,
          mode,
          sets: cfg.sets || 1,
          reps: mode === 'reps' ? (cfg.reps || 0) : undefined,
          reps_min: mode === 'reps' && cfg.repsMin != null ? cfg.repsMin : undefined,
          reps_max: mode === 'reps' && cfg.repsMax != null ? cfg.repsMax : undefined,
          // Pyramid sets: one rep target per set, in order; 'max' is as many reps as possible.
          pyramid: mode === 'reps' && Array.isArray(cfg.pyramid) && cfg.pyramid.length ? cfg.pyramid : undefined,
          // Each pyramid set's own rest in seconds, 0 meaning the exercise's rest.
          pyramid_rest_sec: mode === 'reps' && Array.isArray(cfg.pyramid) && cfg.pyramid.length && Array.isArray(cfg.pyramidRest) && cfg.pyramidRest.length ? cfg.pyramidRest : undefined,
          // Each pyramid set's own planned weight (#445), 0 meaning it starts from that set last time.
          pyramid_weight: mode === 'reps' && Array.isArray(cfg.pyramid) && cfg.pyramid.length && Array.isArray(cfg.pyramidWeight) && cfg.pyramidWeight.length ? cfg.pyramidWeight : undefined,
          sec: mode === 'time' ? (cfg.sec || 0) : undefined,
          min: mode === 'cardio' ? (cfg.min || 0) : undefined,
          speed: mode === 'cardio' ? (cfg.speed || 0) : undefined,
          weight: cfg.weight != null ? cfg.weight : undefined,
          increment: cfg.inc != null ? cfg.inc : undefined,
          deload_factor: cfg.deloadFactor != null ? cfg.deloadFactor : undefined,
          // The exercise's own rest (issue #10). Absent means it inherits the global rest
          // timer; a superset rests once, taking the longest its members ask for.
          rest_sec: cfg.restSec > 0 ? cfg.restSec : undefined,
          policy: policyFor(cfg, r, mode, profileRule(S)),
          policy_override: cfg.prog || null,
          superset_group: cfg.sg || null,
          summary: exLine(cfg, S.unit || 'kg')
        }
      })
    }
  }
}

/** get_week_plan — what's scheduled each weekday + today, and the coach week when one is running. */
const DAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']
export const getWeekPlan = {
  name: 'get_week_plan',
  description: 'Show the user\'s training plan. `days` is the authoritative answer to "what is planned when": the next seven dates from today with the routines planned for each (a date can hold several — a combined day) and how each was decided: a coach-week session ("coach"), a session the user pinned to that date ("pinned"), a one-off routine override ("override"), a "rest" override ("rest_override"), the weekday plan ("weekday") or nothing ("rest"). `coach_week` is the current coach week when one is running (a week written by an external planner through the API, never by the app): its sessions are done IN ORDER on whatever days the user trains (no weekday attached), the first undone one is today\'s session, a session can be pinned to a date, and `waiting` means the week starts on `starts_on`. `weekdays` is the user\'s own weekly plan keyed by JS getDay() (Sunday=0 … Saturday=6, the openGym state convention) — in a coach week it holds only the routines the user planned themselves, which ride along beside the coach-week session.',
  schema: {},
  handler: () => {
    const S = getState()
    if (!S) return noState()
    const today = new Date()
    const isoToday = today.getFullYear() + '-' + String(today.getMonth() + 1).padStart(2, '0') + '-' + String(today.getDate()).padStart(2, '0')
    const todayWd = today.getDay()
    const routines = S.routines || []
    const nameOf = id => routines.find(x => x.id === id)?.name || null
    // A weekday holds a routine-id list (combine routines); older states hold one id.
    const weekdayIds = d => [].concat(S.week?.[d] || []).filter(id => routines.some(x => x.id === id))
    const todayIds = effectiveRoutineIds(S, isoToday, isoToday)
    const view = queueView(S, isoToday)
    // How a date's plan was decided — the same precedence as effectiveRoutineIds, named.
    const plannedBy = (iso, ids) => {
      const ov = S.dayPlan?.[iso]
      if (ov === 'rest') return 'rest_override'
      const pin = pinState(S, ov)
      if (pin === 'open') return 'pinned'
      if (!pin && ov && routines.some(x => x.id === ov)) return 'override'
      if (ids.length && queueNext(S, iso, isoToday) === ids[0]) return 'coach'
      return ids.length ? 'weekday' : 'rest'
    }
    const days = Array.from({ length: 7 }, (_, i) => {
      const d = new Date(today.getFullYear(), today.getMonth(), today.getDate() + i, 12)
      const iso = d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0')
      const ids = effectiveRoutineIds(S, iso, isoToday)
      return { date: iso, weekday: d.getDay(), weekday_name: DAY_NAMES[d.getDay()], routine_ids: ids, routine_names: ids.map(nameOf), planned_by: plannedBy(iso, ids) }
    })
    return {
      today: isoToday,
      today_routine_id: todayIds[0] ?? null,
      today_routine_name: todayIds.length ? nameOf(todayIds[0]) : null,
      today_routine_ids: todayIds,
      today_routine_names: todayIds.map(nameOf),
      coach_week: view ? {
        label: view.label,
        starts_on: view.startsOn,
        waiting: view.waiting,
        complete: view.complete,
        // state: done | next (today's session) | pinned (to `pinned_to`) | later
        sessions: view.items.map(i => ({ routine_id: i.id, routine_name: i.name, state: i.state, pinned_to: i.on ?? null }))
      } : null,
      days,
      weekdays: [0, 1, 2, 3, 4, 5, 6].map(d => {
        const ids = weekdayIds(d)
        // Surface today's override only (not the whole dayPlan dict — usually empty, but might
        // have grown from repeated "move this day" actions).
        const overrideForToday = d === todayWd ? (S.dayPlan?.[isoToday] ?? null) : null
        return {
          weekday: d,
          weekday_name: DAY_NAMES[d],
          routine_ids: ids,
          routine_names: ids.map(nameOf),
          routine_id: ids[0] ?? null,
          routine_name: ids.length ? nameOf(ids[0]) : null,
          routine_emoji: ids.length ? (routines.find(x => x.id === ids[0])?.emoji || null) : null,
          override_for_today_or_null: overrideForToday
        }
      })
    }
  }
}

// Live sessions are a distinct DO projection, not part of S.workouts or any
// progression/history calculation. Prefer a completed workout with the same ID:
// the client may have finished while another snapshot was in flight.
const LIVE_TTL_MS = 24 * 60 * 60 * 1000
const LIVE_STALE_MS = 5 * 60 * 1000
function workoutViews(S) {
  const done = (S.workouts || []).map(workout => ({workout, status:'completed'}))
  const completedIds = new Set(done.map(x => x.workout.id).filter(Boolean))
  const byId = new Map()
  for (const w of (S._liveWorkouts || [])) {
    if (!w || typeof w.id !== 'string' || !Array.isArray(w.entries) ||
      !Number.isFinite(w.synced_at) || Date.now() - w.synced_at >= LIVE_TTL_MS ||
      completedIds.has(w.id)) continue
    const prior = byId.get(w.id)
    if (!prior || w.synced_at > prior.synced_at) byId.set(w.id, w)
  }
  const live = [...byId.values()].map(workout => ({workout, status:'in_progress'}))
  return [...live, ...done].sort((a,b) =>
    (b.workout.d || '').localeCompare(a.workout.d || '') ||
    (b.workout.synced_at || b.workout.start || 0) - (a.workout.synced_at || a.workout.start || 0))
}
const snapshotFields = (w, status) => status === 'in_progress'
  ? {updated_at: new Date(Number.isFinite(w.updated_at) ? w.updated_at : w.synced_at).toISOString(),
     synced_at: new Date(w.synced_at).toISOString(),
     stale: Date.now() - w.synced_at > LIVE_STALE_MS}
  : {}

/** Estimated 10RM from raw sets, with formula and model provenance. */
export const getStrengthProgress = {
  name: 'get_strength_progress',
  description: 'Show estimated 10RM, recent trend and the PR for an exercise, using the same pure strength model as the app. The PR and trend cover the records period (record_since, when set) and, for an exercise kept per gym, only the place it is done now (per_gym). `trend` is the current level: the median of the last up to 5 sessions within 84 days before the last session of this exercise, not a slope. `trend_as_of` and `days_since_last` say how old it is; `trend_rir_sources` counts its sets by logged RIR/RPE or failure versus an assumed RIR of 0. Includes the formula, RIR assumptions and historical calibration evidence. This replaces e1RM as the preferred strength-progress measure.',
  schema: { exercise_id: z.string().min(1).describe('Exercise id from a routine or get_workout') },
  handler: ({ exercise_id }) => {
    const S=getState()
    if (!S) return noState()
    const ex=exerciseOf(exercise_id,S)
    const sample=(S.workouts || []).flatMap(w=>w.entries||[]).find(e=>String(e.id)===String(exercise_id))
    if(isAssisted(exercise_id)||sample?.target?.assisted||isBw({ ...sample?.target,id:exercise_id }))
      return {exercise_id,error:'bodyweight/assisted exercises are not comparable by stack load'}
    // Compare equivalent dumbbell loads in a single meaning, as the frontend does.
    // Only explicit each/total histories convert; legacy as-entered loads stay unchanged.
    const normalized=historyAs(recordHistory(S,exercise_id),exercise_id,currentDbLoad(S,exercise_id))
    const result=strengthProgress(normalized.workouts || [],exercise_id)
    return {...result,exercise_name:ex.n || exercise_id,unit:S.unit || 'kg',record_since:S.recordSince || null,per_gym:placeOf(S,exercise_id),
      explanation:result.all_time_pr?explainEstimate(result.all_time_pr,result.model,'en',S.unit || 'kg'):null,
      baseline_formula:BASELINE_FORMULA}
  }
}

/** list_workouts — newest-first summary of recent sessions. */
export const listWorkouts = {
  name: 'list_workouts',
  description: 'List recent running and completed workouts, newest first. Running sessions include checked-off and pending sets, a freshness timestamp and stale flag. prs counts only sessions inside the records period (record_since, when set): a trophy from before it is no longer a current record. Use get_workout for full set detail.',
  schema: {
    from: isoDate().optional().describe('Inclusive start date YYYY-MM-DD. Defaults to no lower bound (list most recent).'),
    to: isoDate().optional().describe('Inclusive end date YYYY-MM-DD. Defaults to today.'),
    limit: z.number().int().min(1).max(200).optional().describe('Max items to return. Defaults to 25.')
  },
  handler: ({ from, to, limit }) => {
    const S = getState()
    if (!S) return noState()
    const lim = Math.min(Math.max(limit || 25, 1), 200)
    // `to` is documented as defaulting to today, and had no default at all. A row dated in the
    // future — another device with a wrong clock — was listed first as the most recent session.
    const all = workoutViews(S)
    // At local midnight the worker's UTC day can still be yesterday. Never
    // hide a running session simply because its client is one date ahead.
    const activeDay = all.filter(x => x.status === 'in_progress').map(x => x.workout.d).sort().at(-1)
    const hi = to || (activeDay && activeDay > todayIso() ? activeDay : todayIso())
    const matching = all.filter(({workout:w}) => {
      if (from && w.d < from) return false
      if (w.d > hi) return false
      return true
    })
    const filtered = matching.slice(0, lim)
    return {
      unit: S.unit || 'kg',
      // total_count is all-time and predates the filter — kept as it is, since callers read it
      // that way. matching_count is how many are in the from/to range, and truncated says the
      // limit cut the list: without them "how many sessions did I do in March" was unanswerable,
      // because 25 rows and a total of 340 say nothing about the 40 in March.
      total_count: all.length,
      record_since: S.recordSince || null,
      matching_count: matching.length,
      returned_count: filtered.length,
      truncated: filtered.length < matching.length,
      workouts: filtered.map(({workout:w, status}) => ({
        status,
        ...snapshotFields(w, status),
        // The only thing that identifies a session uniquely. Two workouts on one day is
        // ordinary — a lifting session and an evening run — and without an id here the second
        // one cannot be asked about at all.
        id: w.id || null,
        date: w.d,
        routine_id: w.routineId || w.routineIds?.[0] || null,
        routine_name: w.name || null,
        exercise_count: (w.entries || []).length,
        sets_done: setsDone(w),
        sets_planned: setUnitsTotal(w.entries),
        sets_ratio: ratio(setsDone(w), setUnitsTotal(w.entries)),
        volume: workoutVolume(w),
        duration_ms: w.end && w.start ? (w.end - w.start) : null,
        duration: w.end && w.start ? friendlyDuration(w.end - w.start) : null,
        // Only inside the records period (record_since): an older trophy is not a current record.
        prs: inRecordPeriod(S, w) ? (w.prs || []).length : 0,
        bodyweight_at_workout: w.bw || null,
        // The gym (equipment profile) it was done at, since 1.4.4; null before, or with no gyms.
        gym: gymOf(w)
      }))
    }
  }
}

// Where a workout was done: the name of the gym (equipment profile) the app recorded (#808).
const gymOf = w => (w && w.gym && typeof w.gym === 'object' && String(w.gym.name || '').trim()) || null

/** get_workout — full entry/set breakdown for one date. */
export const getWorkout = {
  name: 'get_workout',
  description: 'Get running or completed workouts using the same set schema. With no arguments, prefer a fresh running workout, otherwise the most recent completed workout; stale live workouts remain addressable by id/status. Use workout_id, date or status to select; live snapshots include synced_at and stale. Get workout sets, real check-off timestamps, canonical per-exercise muscle_weights (OpenGym muscle model), and a chronological set_timeline showing last work affecting the same muscles and overlapping exercises between two same-exercise sets. Estimated intervals and muscle loads are model descriptors, NOT measured muscle recovery.  Estimated_set_duration_sec, estimated_idle_before_sec (passive time before this set), estimated_same_exercise_recovery_sec (time since prior same-exercise finish minus this set duration, INCLUDES intervening exercises), and estimated_passive_since_previous_same_exercise_sec (subtracts intervening work) are modelled using seconds_per_rep (default 3), with scenario ranges. Neither is actual measured rest or local muscle recovery. Intervals require all completed sets timestamped; timed/cardio and complex sets have no tempo estimate. Identify by workout_id or date; call list_workouts first.',
  schema: {
    date: isoDate().optional().describe('The workout date as YYYY-MM-DD. If two sessions share that date, the answer lists them instead and asks for a workout_id.'),
    workout_id: z.string().min(1).optional().describe('The id from list_workouts. Preferred: it names one session even on a day with two.'),
    status: z.enum(['in_progress','completed']).optional().describe('Restrict selection to a running or completed workout.'),
    seconds_per_rep: z.number().min(1).max(8).optional().describe('Assumed average duration in seconds per repetition for model-based passive-rest and same-exercise recovery estimates. Defaults to 3; scenario range is +/- 1 second per rep, NOT statistical confidence.')
  },
  handler: ({ date, workout_id, status, seconds_per_rep }) => {
    const S = getState()
    if (!S) return noState()
    const views = workoutViews(S).filter(x => !status || x.status === status)
    // A date-less lookup should not pick a future-dated completed workout.
    const recent = views.filter(x => x.workout.d <= todayIso())
    let selected
    if (workout_id) {
      selected = views.find(x => x.workout.id === workout_id)
      if (!selected) { const e = new Error(`no workout with id ${workout_id}`); e.code = 'ENOENT'; throw e }
    } else {
      // A running workout might have tomorrow's local date while the worker
      // still runs on UTC yesterday. Freshness, not server-local date, wins.
      const fresh = views.filter(x => x.status === 'in_progress' && Date.now() - x.workout.synced_at <= LIVE_STALE_MS)
      const completed = recent.filter(x => x.status === 'completed')
      const matching = date ? views.filter(x => x.workout.d === date) :
        status === 'in_progress' ? views :
        status === 'completed' ? completed.slice(0, 1) :
        fresh.length ? fresh : completed.length ? completed.slice(0, 1) : views.slice(0, 1)
      if (!matching.length) {
        const e = new Error(date ? `no workout on ${date}` : 'no workout found')
        e.code = 'ENOENT'; throw e
      }
      if (matching.length > 1) return {
        ambiguous:true, ...(date ? {date} : {}),
        message:`${matching.length} workouts match — call get_workout with one of these workout_id values.`,
        workouts:matching.map(({workout:w,status:state}) => ({
          id:w.id || null, status:state, ...snapshotFields(w,state),
          routine_name:w.name || null, sets_done:setsDone(w),
          volume:workoutVolume(w),
          duration:w.end && w.start ? friendlyDuration(w.end-w.start) : null
        }))
      }
      selected = matching[0]
    }
    const {workout:w, status:state} = selected
    const tempo = seconds_per_rep ?? DEFAULT_SECONDS_PER_REP
    const profiles = workoutMuscleProfiles(w.entries || [], S)
    const entries = (w.entries || []).map((e, i) => ({ ...entryView(e, S, tempo), ...profiles[i] }))
    const { timeline, model } = estimateWorkoutRest(workoutSetTimeline(w, S), w.entries || [], tempo)
    const overlap = addMuscleOverlap(timeline, w.entries || [], profiles)
    // The same useful pause estimates are available on the individual sets,
    // not only in the workout-wide chronological timeline.
    const restFields = ['estimated_idle_before_sec', 'estimated_idle_before_range_sec',
      'estimated_same_exercise_recovery_sec', 'estimated_same_exercise_recovery_range_sec',
      'estimated_passive_since_previous_same_exercise_sec', 'estimated_passive_since_previous_same_exercise_range_sec',
      'intervening_set_count', 'intervening_exercise_ids', 'rest_estimate_unavailable',
      'last_work_by_muscle', 'latest_overlapping_set',
      'intervening_overlapping_sets', 'intervening_overlapping_set_count',
      'intervening_muscle_load', 'intervening_muscle_set_counts', 'intervening_suspect_timestamp_set_count', 'muscle_overlap_unavailable']
    for (const event of timeline) {
      const set = entries[event.entry_index]?.sets?.[event.set_index]
      if (set) for (const key of restFields) if (Object.hasOwn(event, key)) set[key] = event[key]
    }
    return {
      id: w.id || null,
      status: state,
      ...snapshotFields(w,state),
      date: w.d,
      routine_id: w.routineId || w.routineIds?.[0] || null,
      routine_name: w.name || null,
      unit: S.unit || 'kg',
      bodyweight_at_workout: w.bw || null,
      gym: gymOf(w),
      volume: workoutVolume(w),
      sets_done: setsDone(w),
      sets_planned: setUnitsTotal(w.entries),
      duration: w.end && w.start ? friendlyDuration(w.end - w.start) : null,
      // Only inside the records period (record_since), as the app shows them.
      prs: inRecordPeriod(S, w) ? (w.prs || []).map(id => {
        const ex = exerciseOf(id, S)
        return ex.missing ? id : ex.n
      }) : [],
      record_since: S.recordSince || null,
      entries,
      ...(validTimestampMs(w.start) != null ? { started_at: new Date(w.start).toISOString(), started_at_ms: w.start } : {}),
      ...(validTimestampMs(w.end) != null ? { ended_at: new Date(w.end).toISOString(), ended_at_ms: w.end } : {}),
      set_timeline: timeline,
      rest_estimation_model: model,
      muscle_overlap_model: overlap,
      timing_note: 'Completion timestamps are when sets were checked off, not precise end-of-effort measurements. Intervals between completions include the next set, transitions and any other exercises; they are not measured rest. Imported and older sets may have no timestamp.',
      // The number of sets filmed that day (form videos), nothing about the videos themselves.
      ...(setVideoCount(w) ? { form_videos: setVideoCount(w) } : {})
    }
  }
}

/** get_bodyweight — recent weigh-ins with the goal line. */
export const getBodyweight = {
  name: 'get_bodyweight',
  description: 'Get the body-weight log: one entry per day, chronological, with the day\'s weight, current goal, deltas vs goal (signed positive = above goal), and a latest summary. A day can hold several weigh-ins: each entry lists them under `readings` with their local time (HH:MM, null when unknown), and the day\'s `weight` is the one the profile\'s daily-value setting picks (`daily_value`: first = morning, avg = average of the day, last). Useful for "am I trending toward my weight goal?" questions.',
  schema: {
    from: isoDate().optional().describe('Inclusive start date YYYY-MM-DD.'),
    to: isoDate().optional().describe('Inclusive end date YYYY-MM-DD. Defaults to today.')
  },
  handler: ({ from, to }) => {
    const S = getState()
    if (!S) return noState()
    const goal = S.targetW || null
    // Same documented default as list_workouts: a future-dated weigh-in is not "latest".
    const hi = to || todayIso()
    const bw = (S.bodyweight || []).filter(b => {
      if (from && b.d < from) return false
      if (b.d > hi) return false
      return true
    }).sort((a, b) => (a.d || '').localeCompare(b.d || ''))
    const latest = bw.length ? bw[bw.length - 1] : null
    return {
      unit: S.unit || 'kg',
      goal,
      daily_value: dailyModeOf(S),
      count: bw.length,
      latest: latest ? { date: latest.d, weight: latest.w, delta_vs_goal: goal != null ? Math.round((latest.w - goal) * 10) / 10 : null } : null,
      entries: bw.map(b => ({
        date: b.d,
        weight: b.w,
        delta_vs_goal: goal != null ? Math.round((b.w - goal) * 10) / 10 : null,
        readings: readingsOf(b).map(r => ({ time: r.at || null, weight: r.w, ...(r.src ? { source: r.src } : {}) }))
      }))
    }
  }
}

/** estimate_1rm — best-ever 1RM for one exercise or a PR table across all reps-mode exercises. */
export const estimate1rm = {
  name: 'estimate_1rm',
  description: `Estimate one-rep max using Epley, Brzycki or Lombardi formulas. If an exercise_id is given, returns the best estimate for that exercise with the source set (weight × reps + date) and the trend across history, within the records period (record_since, when set) and, for an exercise kept per gym, only at the place it is done now (per_gym). If no exercise_id is given, returns a PR table across all reps-mode exercises (sorted highest first), read the same way per exercise. Refuses to guess above ${REP_CAP} reps — above that, formulas diverge past 10% and "work capacity" is read instead of "maximal strength".`,
  schema: {
    // .min(1): an empty string is falsy, so it used to fall through to "no exercise_id given" and
    // answer a question about one exercise with the whole PR table.
    exercise_id: z.string().min(1).optional().describe('An exercise id from list_routines or get_workout entries. If omitted, returns a full PR table.'),
    formula: z.enum(['epley', 'brzycki', 'lombardi']).optional().describe(`Formula to use. Defaults to ${DEFAULT_FORMULA}.`)
  },
  handler: ({ exercise_id, formula }) => {
    const S = getState()
    if (!S) return noState()
    const f = formula || DEFAULT_FORMULA
    if (exercise_id) {
      const ex = exerciseOf(exercise_id, S)
      // The records this exercise is judged by: the records period and, when kept per gym, its place now (#68).
      const records = recordHistory(S, exercise_id)
      const best = best1RM(records, exercise_id, f)
      const series = e1rmSeries(records, exercise_id, f)
      // A null best has two very different causes: never trained, or trained only above the
      // rep cap. Without saying which, an exercise logged for years at 15 reps reads as "no
      // records for calf raise" — a confident statement about the opposite of the truth.
      const trainedAtAll = (S.workouts || []).some(w =>
        (w.entries || []).some(e => e.id === exercise_id && (e.sets || []).some(s => s.done)))
      // exOr's miss is a placeholder named "Unknown exercise", not null. A typo'd or made-up id
      // therefore came back as "No completed sets logged for this exercise" — a statement about
      // the athlete's training, when the truth is that no such exercise exists. A deleted custom
      // is unknown to the catalogue too, but it has logged sets, so it keeps the real answer.
      const unknown = !!ex.missing && !trainedAtAll
      // w/r (not weight/reps) matches pr_table and entry-view — every set in the API surface uses the same couple.
      return {
        exercise: { id: exercise_id, name: ex.n, body_part: ex.bp || null, ...(unknown ? { unknown: true } : {}) },
        formula: f,
        formula_note: `Estimates use the ${f} formula. Cap at ${REP_CAP} reps applies; r=1 is treated as the measurement, not an estimate.`,
        best: best ? { est: best.est, w: best.w, r: best.r, date: best.d } : null,
        no_estimate_reason: best ? null
          : trainedAtAll
            ? `This exercise has logged sets, but none of them qualify: every set was above the ${REP_CAP}-rep cap, or carried no weight. That is not the same as never having trained it.`
            : unknown
              ? `No exercise with id ${JSON.stringify(exercise_id)} exists — not in the catalogue, not among this profile's custom exercises, and nothing is logged against it. Check the id against list_routines or a get_workout entry.`
              : 'No completed sets logged for this exercise.',
        trend: series.map(p => ({ date: p.d, est: p.y, w: p.w, r: p.r })),
        record_since: S.recordSince || null,
        per_gym: placeOf(S, exercise_id)
      }
    }
    return {
      formula: f,
      formula_note: `Estimates use the ${f} formula. Cap at ${REP_CAP} reps applies; r=1 is treated as the measurement, not an estimate.`,
      record_since: S.recordSince || null,
      pr_table: prTable(S, f)
    }
  }
}

/** muscle_balance — training distribution per muscle over a period (week/month/all). */
export const muscleBalance = {
  name: 'muscle_balance',
  description: 'Show which muscles the user has trained in a period, ranked by "effective sets" (volume in kg is intentionally not used — 100 kg leg press vs 12 kg lateral raise say nothing about which muscle worked harder). Reports worked muscles with a 0-4 relative level (1 = some work, 4 = most worked) and the muscles trained zero times in that period — useful for "what am I neglecting?" questions.',
  schema: {
    period: z.enum(['week', 'month', 'all']).describe('window: last 7 days, last 30 days, or all-time')
  },
  handler: ({ period }) => {
    const S = getState()
    if (!S) return noState()
    // Whole local days, counting today: a week is the 7 dates ending today, a month the 30. The
    // cutoff used to be an instant 7 x 24h back, which for the workouts that carry no clock — an
    // import, a hand-added session; they fall back to their date at local noon — pulled in an
    // EIGHTH calendar date, the one 7 days ago. "Last 7 days" listing 8 of them.
    const now = new Date()
    const midnightDaysBack = n => new Date(now.getFullYear(), now.getMonth(), now.getDate() - n).getTime()
    const cutoff = period === 'week' ? midnightDaysBack(6)
      : period === 'month' ? midnightDaysBack(29)
        : Number.NEGATIVE_INFINITY
    const workouts = (S.workouts || []).filter(w => workoutAt(w) >= cutoff)
    // loadOf() resolves each entry through EXIDX, which holds the catalogue only, so a
    // custom exercise's sets score zero here. Attaching the custom itself lets loadOf's own
    // `historical` branch resolve it. Only a *found* custom: exOr's miss placeholder carries
    // no muscle metadata and no muscleSnapshot, so attaching that would displace the entry
    // and silently zero a *deleted* custom, whose snapshot loadOf reads off the entry
    // (muscles.js:245 → metadataOf, snapshot written at sheets.jsx:421-426).
    const load = loadOfWorkouts(workouts.map(w => ({
      ...w,
      entries: (w.entries || []).map(e => {
        const c = e.exercise ? null : customOf(e.id, S)
        return c ? { ...e, exercise: c } : e
      })
    })))
    const { worked, missed } = rankOf(load)
    const levels = levelsOf(load)
    return {
      period,
      // Local, like every other date this API reports (get_week_plan.today, every workout date).
      // toISOString() reads UTC, so late in the evening west of Greenwich the reported cutoff was
      // the day AFTER the one the filter used, and east of Greenwich the day before.
      cutoff_iso: period === 'all' ? null : localIso(new Date(cutoff)),
      workouts_in_period: workouts.length,
      worked: worked.map(slug => ({ slug, name: muscleName(slug), level: levels[slug], effective_sets: Math.round((load[slug] || 0) * 10) / 10 })),
      neglected: missed.map(slug => ({ slug, name: muscleName(slug) })),
      muscle_order_head_to_toe: muscleOrder()
    }
  }
}

/* ---------- preview_session ---------- */

// Where a number on the session screen actually came from. A routine's own weight is the LAST
// fallback, not the first: buildSets() takes the weight of this routine's last session of the
// exercise (any routine's, when this one never trained it), then the confirmed working weight,
// and applyPrescription() then overwrites it with whatever the progression policy decided. The
// reps are the routine's own unless the profile starts planned sessions from the last session
// (startFrom 'last'), or a policy that moves reps moved them. Reporting the winner is the whole
// point of this tool — "the plan says 60" is not an answer to "what will the app show me".
function sourceOf(S, cfg, plan, field, routine) {
  // Progression off (or a deload routine): the session is built from the routine's own target,
  // exactly as session-start.js does with useTarget — history and the confirmed weight are ignored.
  // Except progression off under "start from your last session" (#217): there both the weight and
  // the reps are last time's, when there is a last time. A deload routine keeps its own numbers.
  if (!plan) return 'routine_plan'
  // A running programme's %1RM set the weight (lib/programmes.js); its reps are the routine's.
  if (plan.kind === 'programme') {
    if (field === 'weight' && plan.prog?.pct != null && plan.weight != null) return 'programme'
    if (field === 'reps') return 'routine_plan'
  }
  if (plan.kind === 'off') {
    const fromLast = startsFromLast(S) && routine?.excludeFromProgression !== true
    return fromLast && lastEntryFor(S, cfg.id, routine && routine.id) ? 'last_session' : 'routine_plan'
  }
  const decided = plan.kind !== 'first' && plan[field] != null
  // A policy that settles on the routine's own reps or hold — a restart after the plan was
  // edited, a bodyweight hold at the plan's count — is the plan speaking, not an override.
  if (decided) return field !== 'weight' && plan[field] === cfg[field] ? 'routine_plan' : 'progression'
  const last = lastEntryFor(S, cfg.id, routine && routine.id)
  if (field === 'reps') return startsFromLast(S) && last ? 'last_session' : 'routine_plan'
  if (last) return 'last_session'
  const conf = (S.exWeights || {})[cfg.id]
  return conf && conf.w > 0 ? 'confirmed_weight' : 'routine_plan'
}

const SOURCE_TEXT = {
  programme: 'the running programme\'s %1RM target for this week, from the best estimated 1RM',
  progression: 'the progression policy overrode the routine',
  confirmed_weight: 'your confirmed working weight for this exercise',
  last_session: 'carried over from the last time this routine had this exercise (or any routine, if this one never has)',
  routine_plan: "the routine's own target"
}

/** preview_session — what starting this routine will actually put on screen. */
export const previewSession = {
  name: 'preview_session',
  description:
    'Preview the session a routine will actually open with — the numbers the user will see after the progression policy and their training history have overridden the routine\'s own targets. This is NOT the same as get_routine: a routine storing "squat 3x8 @ 60kg" can open at 75kg because the policy progressed or deloaded from that routine\'s last logged session. The reps are the routine\'s own unless a policy that moves reps moved them, or the profile starts planned sessions from the last session (starts_from). Always call this (not get_routine) before telling someone what weight they are about to lift, or before judging whether an edit to a routine had any effect. Returns, per exercise, the planned target, the policy\'s decision and its stated reason, the opening set rows, and where each number came from. Defaults to today\'s scheduled routine.',
  schema: {
    routine_id: z.string().min(1).optional().describe('Routine to preview. Defaults to the routine scheduled for `date`.'),
    date: isoDate().optional().describe('Date the session would be started on, YYYY-MM-DD. Affects which routine is scheduled and any one-off day override. Defaults to today.')
  },
  handler: ({ routine_id, date }) => {
    const S = getState()
    if (!S) return noState()
    const now = new Date()
    const iso = date || (now.getFullYear() + '-' + String(now.getMonth() + 1).padStart(2, '0') + '-' + String(now.getDate()).padStart(2, '0'))

    let r
    if (routine_id) {
      r = (S.routines || []).find(x => x.id === routine_id)
      if (!r) { const e = new Error(`no routine with id ${JSON.stringify(routine_id)}`); e.code = 'ENOENT'; throw e }
    } else {
      r = effectiveRoutine(S, iso)
      if (!r) return { date: iso, routine_id: null, routine_name: null, rest_day: true, note: 'no routine is scheduled for this date (rest day)', exercises: [] }
    }

    const unit = S.unit || 'kg'
    // The same builder the app starts a session with (sheets.jsx beginWorkout → session-start.js):
    // prescription, step, progression-off targets, deload routines and warm-up ramps all come from
    // there, so the preview cannot drift from what the screen shows.
    const built = withCustomsIndexed(S, () => buildSessionEntries(S, r))
    const exercises = (r.ex || []).map((cfg, i) => {
      const ex = exerciseOf(cfg.id, S)
      const mode = modeOf({ ...cfg, id: cfg.id })
      const plan = built[i].plan
      const rows = built[i].sets
      const work = rows.filter(s => !isWarmupRow(s))
      const openW = work.length ? (work[0].w || 0) : 0
      const openR = work.length ? (work[0].r || 0) : 0
      const openSec = work.length ? (work[0].sec || 0) : 0
      const openMin = work.length ? (work[0].min || 0) : 0
      const wSrc = sourceOf(S, cfg, plan, 'weight', r)
      const rSrc = sourceOf(S, cfg, plan, 'reps', r)
      return {
        position: i + 1,
        id: cfg.id,
        name: ex.n,
        mode,
        policy: plan.policy,
        policy_name: policyName(plan.policy),
        planned: {
          sets: cfg.sets || 1,
          reps: mode === 'reps' ? (cfg.reps || 0) : undefined,
          sec: mode === 'time' ? (cfg.sec || 0) : undefined,
          min: mode === 'cardio' ? (cfg.min || 0) : undefined,
          weight: cfg.weight != null ? cfg.weight : undefined,
          summary: exLine(cfg, unit)
        },
        prescription: {
          kind: plan.kind,
          weight: plan.weight != null ? plan.weight : undefined,
          reps: plan.reps != null ? plan.reps : undefined,
          sets: plan.sets != null ? plan.sets : undefined,
          // Triple progression aims each set on its own ("12, 12, 12, 9"); `reps` is the first set's.
          row_reps: Array.isArray(plan.rowReps) ? plan.rowReps : undefined,
          sec: plan.sec != null ? plan.sec : undefined,
          why: plan.why ? fmt(plan.why[0], plan.why.slice(1)) : null,
          // This week's target of a running programme, when it speaks to this exercise.
          programme: plan.prog ? { week: plan.prog.week, weeks: plan.prog.weeks, pct_1rm: plan.prog.pct, target_rpe: plan.prog.rpe, deload: plan.prog.deload === true } : undefined
        },
        opening_sets: rows.map(s => ({
          phase: isWarmupRow(s) ? 'warmup' : 'work',
          type: s.type || 'straight',
          ...(isFailureSet(s) ? { failure: true } : {}),
          label: setLabel(cfg.id, { ...s, done: undefined }, { ...cfg, id: cfg.id }),
          w: Number(s.w) || 0,
          r: Number(s.r) || 0,
          sec: Number(s.sec) || 0,
          min: Number(s.min) || 0,
          speed: Number(s.speed) || 0
        })),
        weight_source: wSrc,
        weight_source_text: SOURCE_TEXT[wSrc],
        reps_source: mode === 'reps' ? rSrc : undefined,
        reps_source_text: mode === 'reps' ? SOURCE_TEXT[rSrc] : undefined,
        // The headline: did editing the routine change anything the user will see? Tracked per
        // dimension — a bodyweight exercise whose weight is 0 either way still counts when the
        // rep target moved, and saying which one moved saves the caller diffing it themselves.
        changed: [
          ...(mode === 'reps' && cfg.weight != null && openW !== cfg.weight ? ['weight'] : []),
          ...(mode === 'reps' && (cfg.reps || 0) > 0 && openR !== cfg.reps ? ['reps'] : []),
          ...(mode === 'time' && (cfg.sec || 0) > 0 && openSec !== cfg.sec ? ['sec'] : []),
          ...(mode === 'cardio' && (cfg.min || 0) > 0 && openMin !== cfg.min ? ['min'] : [])
        ],
        differs_from_plan:
          (mode === 'reps' && cfg.weight != null && openW !== cfg.weight) ||
          (mode === 'reps' && (cfg.reps || 0) > 0 && openR !== cfg.reps) ||
          (mode === 'time' && (cfg.sec || 0) > 0 && openSec !== cfg.sec) ||
          (mode === 'cardio' && (cfg.min || 0) > 0 && openMin !== cfg.min)
      }
    })

    const differing = exercises.filter(e => e.differs_from_plan)
    return {
      date: iso,
      routine_id: r.id,
      routine_name: r.name,
      unit,
      // The profile's "Planned sessions start from" setting: 'plan' opens at the routine's own
      // reps, 'last_session' carries them over from the last time.
      starts_from: startsFromLast(S) ? 'last_session' : 'plan',
      policy: policyFor(null, r, 'reps', profileRule(S)),
      policy_name: policyName(policyFor(null, r, 'reps', profileRule(S))),
      exercises,
      // Surfaced separately so a coach reading this cannot miss it: these are the exercises
      // where what the routine stores and what the athlete will see are two different numbers.
      overridden_count: differing.length,
      overridden: differing.map(e => ({
        name: e.name,
        planned_weight: e.planned.weight,
        opening_weight: e.opening_sets.filter(s => s.phase === 'work')[0]?.w ?? null,
        planned_reps: e.planned.reps,
        opening_reps: e.opening_sets.filter(s => s.phase === 'work')[0]?.r ?? null,
        planned_sec: e.planned.sec,
        opening_sec: e.opening_sets.filter(s => s.phase === 'work')[0]?.sec ?? null,
        planned_min: e.planned.min,
        opening_min: e.opening_sets.filter(s => s.phase === 'work')[0]?.min ?? null,
        changed: e.changed,
        reason: e.prescription.why || e.weight_source_text
      }))
    }
  }
}

/* ---------- registration list ---------- */

/* ---------- get_programme ---------- */

/** get_programme — the programmes saved, and where the running one stands (#159). */
export const getProgramme = {
  name: 'get_programme',
  description: 'Show the user\'s programmes: routines run as a block of 1 to 16 calendar weeks, each week with optional targets (a %1RM per exercise, an RPE per exercise or for the whole week, a deload week). `running` is the one in progress, or null: its current week (1-based) of how many, whether it is paused or done, and this week\'s targets. While one runs, its schedule IS the user\'s weekday plan or rotation (get_week_plan shows it), and preview_session already opens sessions at its targets. `programmes` lists every saved one with its schedule and weeks. Targets are keyed by exercise id, or by "routineId:exerciseId" for one routine only.',
  schema: {},
  handler: () => {
    const S = getState()
    if (!S) return noState()
    const nameOf = id => (S.routines || []).find(r => r.id === id)?.name || null
    const weekOut = w => ({
      deload: w.deload === true,
      rpe: w.rpe ?? null,
      targets: Object.entries(w.t || {}).map(([key, v]) => {
        const i = key.indexOf(':')
        const exId = i < 0 ? key : key.slice(i + 1)
        return { exercise_id: exId, exercise_name: exerciseOf(exId, S).n, routine_id: i < 0 ? null : key.slice(0, i), pct_1rm: v.pct ?? null, rpe: v.rpe ?? null }
      }),
    })
    const st = programmeStatus(S, todayIso())
    return {
      today: todayIso(),
      running: st ? {
        id: st.programme.id, name: st.programme.name, week: st.week, weeks: st.weeks,
        paused: st.paused, done: st.done, round: st.cycle, started_on: st.run.startedOn,
        extra_pct_1rm: Number(st.run.bump) || 0,
        this_week: st.current ? weekOut(st.current) : null,
      } : null,
      programmes: programmesOf(S).map(p => ({
        id: p.id, name: p.name, weeks: p.weeks.length,
        schedule: p.sequence
          ? { kind: 'rotation', sequence: p.sequence.map(id => (id === 'rest' ? 'rest' : nameOf(id))) }
          : { kind: 'weekdays', days: Object.fromEntries(Object.entries(p.days || {}).map(([d, ids]) => [DAY_NAMES[d], ids.map(nameOf).filter(Boolean)])) },
        routine_ids: programmeRoutineIds(S, p),
        week_targets: p.weeks.map(weekOut),
      })),
    }
  }
}

/* ---------- search_exercises ---------- */

const BODY_PARTS = ['back', 'cardio', 'chest', 'lower arms', 'lower legs', 'neck', 'shoulders', 'upper arms', 'upper legs', 'waist']
/** search_exercises — the exercise library (thousands built in, plus the user's own), with ids. */
export const searchExercises = {
  name: 'search_exercises',
  description: [
    'Search openGym\'s exercise library (the built-in catalogue plus the user\'s own exercises) by name, muscle or equipment, e.g. "romanian deadlift", "rear delt dumbbell", "pull-up bar".',
    'Returns ids with name, body part, target muscle, equipment and category, best match first.',
    'Use it before create_routine, update_routine or log_workout whenever a name could mean several exercises (there are many curls and presses): pass the id you picked as `exercise`, and the save cannot land on the wrong one.',
    'Filter with body_part, equipment (as the results spell it: "barbell", "dumbbell", "body weight", "cable", "leverage machine", "band"...) or category to build a plan from what the user owns.',
  ].join(' '),
  schema: {
    query: z.string().max(80).optional().describe('Words to look for. Omit to list by the filters alone.'),
    body_part: z.enum(BODY_PARTS).optional(),
    equipment: z.string().max(40).optional(),
    category: z.enum(CATEGORIES).optional(),
    limit: z.number().int().min(1).max(50).optional().describe('How many to return, 15 by default.'),
  },
  handler: p => {
    const S = getState() || {}
    const eq = String(p.equipment || '').toLowerCase().trim()
    const scored = []
    for (const ex of allExercises(S)) {
      if (!ex || !ex.id || !ex.n) continue
      if (p.body_part && ex.bp !== p.body_part) continue
      if (eq && !String(ex.eq || '').toLowerCase().includes(eq)) continue
      if (p.category && (ex.cat || 'strength') !== p.category) continue
      const score = p.query ? searchScore(ex, p.query) : 1
      if (score > 0) scored.push([score, ex])
    }
    scored.sort((a, b) => b[0] - a[0] || String(a[1].n).localeCompare(String(b[1].n)))
    const limit = p.limit || 15
    return {
      total: scored.length,
      exercises: scored.slice(0, limit).map(([, ex]) => ({
        id: ex.id, name: ex.n, body_part: ex.bp || null, target: ex.tg || null, equipment: ex.eq || null,
        category: ex.cat || 'strength', ...(ex.hd ? { mode: 'time' } : ex.bp === 'cardio' ? { mode: 'cardio' } : {}),
        ...((S.customEx || []).some(c => c && c.id === ex.id) ? { own: true } : {}),
      })),
      ...(scored.length > limit ? { more: `${scored.length - limit} more: narrow the query or add a filter` } : {}),
    }
  }
}

export const TOOLS = [
  getStrengthProgress,
  listRoutines, getRoutine, previewSession, getWeekPlan, listWorkouts, getWorkout, getBodyweight, estimate1rm, muscleBalance, getProgramme, searchExercises
]

export function noState() {
  return {
    error: 'no synced state yet — sign in at least once from a device so the openGym api can save a state file for this profile',
    unit: 'kg'
  }
}
