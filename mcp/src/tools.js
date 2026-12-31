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
  modeOf, workoutVolume, setsDone, setUnitsTotal, supersetUnits, effectiveRoutine, effectiveRoutineIds, lastEntryFor, pinnedNoteFor, exNoteFor, workoutAt, isBw, isPerSide
} from '../../frontend/src/lib/history.ts'
import { isGymSplit } from '../../frontend/src/lib/gym-split.js'
import { activeGym, gymsOf } from '../../frontend/src/lib/gym-inventory.ts'
import { gymNoteText } from '../../frontend/src/lib/journal.js'
import { circuitOf, roundsPerStation } from '../../frontend/src/lib/circuit.js'
import { supersetMeta } from '../../frontend/src/lib/superset-meta.js'
import { queueView, queueNext, pinState } from '../../frontend/src/lib/queue.ts'
import { dayPick } from '../../frontend/src/lib/day-pick.ts'
import { dayEditedIds, routineOnDay } from '../../frontend/src/lib/day-edit.ts'
import { exOr, isAssisted, registerCustom, allExercises, searchScore, CATEGORIES } from '../../frontend/src/lib/exercises.ts'
import { isWarmupRow, isFailureSet } from '../../frontend/src/lib/workout-model.ts'
import {
  bestSetOf, best1RM, e1rmSeries, estimate1RMRange, formulaOf, FORMULAS, DEFAULT_FORMULA, REP_CAP
} from '../../frontend/src/lib/onerm.ts'
import { isTmPolicy, tmParams, tmIn } from '../../frontend/src/lib/training-max.ts'
import { isBackoff, backoffPctOf, backoffRepsOf } from '../../frontend/src/lib/backoff.js'
import { failureSetsOf } from '../../frontend/src/lib/failure-selection.ts'
import { routineNoteOf } from '../../frontend/src/lib/routine-note.ts'
import { convertStep, convertExact } from '../../frontend/src/lib/units.js'
import { loadOfWorkouts, rankOf, levelsOf } from '../../frontend/src/lib/muscles.ts'
import { policyFor, profileRule } from '../../frontend/src/lib/progression.ts'
import { buildSessionEntries, startsFromLast } from '../../frontend/src/lib/session-start.js'
import { programmesOf, programmeStatus, programmeRoutineIds } from '../../frontend/src/lib/programmes.js'
import { readingsOf, dailyModeOf } from '../../frontend/src/lib/weigh-ins.js'
import { setVideosOf, setVideoCount } from '../../frontend/src/lib/set-videos.js'
import { workoutMediaOf } from '../../frontend/src/lib/media-refs.js'
import { sanitizeHr } from '../../frontend/src/lib/heart-rate.js'
import { folderOf, foldersOf } from '../../frontend/src/lib/routine-folders.js'
import { warmupModeOf, warmupAutoOf, ownRowsOf, ownRowsLine } from '../../frontend/src/lib/warmup-ramp.js'
import { MEASUREMENT_FIELDS, MEASUREMENT_KEYS, builtinUnit, normalizeMeasurementsState, sameMeasurementKind } from '../../frontend/src/lib/measurements.js'
import { cleanRepHold } from '../../frontend/src/lib/rep-hold.ts'
import { favIds } from '../../frontend/src/lib/favourites.js'
import { mergedInto } from '../../frontend/src/lib/exercise-merge.js'
import { countedWorkouts, countedPrs } from '../../frontend/src/lib/counted-log.js'
import { hasCompletedWork } from '../../frontend/src/lib/workout-model.ts'
import { bandsOf, bandRangesOf, bandRangeInfo } from '../../frontend/src/lib/bands.js'
import { t } from './i18n.js'

/* ---------- helpers ---------- */

// A 'YYYY-MM-DD' the calendar actually has. The regex alone let 2026-02-30 through, and
// new Date('2026-02-30T12:00:00') rolls over to March 2 — so preview_session answered for
// March 2 while echoing February 30 back as the date it had answered for. Round-trip the string
// through the same local-noon construction the handlers use and insist it comes back unchanged;
// as a zod refine that is a -32602 at the SDK boundary instead of a confident wrong answer.
const localIso = d => d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0')
const todayIso = () => localIso(new Date())
export const isoDate = () => z.string().regex(/^\d{4}-\d{2}-\d{2}$/, t('date_format')).refine(
  v => { const d = new Date(v + 'T12:00:00'); return !Number.isNaN(d.getTime()) && localIso(d) === v },
  { message: t('invalid_date') }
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

// The routine as the workout screen groups it (#1350): each lone exercise a block of its own, a
// superset or circuit one block done in rounds. `setsAt(i)` is how many work sets exercise i has.
function blocksOf(list, setsAt) {
  return supersetUnits(list).map(unit => {
    const circuit = circuitOf(list, unit)
    const grouped = unit.length > 1 || !!circuit
    return {
      exercise_positions: unit.map(i => i + 1),
      name: (grouped && supersetMeta(list, unit).name) || null,
      circuit: circuit?.mode ?? null,
      // A circuit runs its own count, whatever its members' sets say; an AMRAP runs until its time is up.
      rounds: circuit?.mode === 'amrap' ? null : circuit ? roundsPerStation(circuit, unit.length) : Math.max(...unit.map(i => setsAt(i) || 1))
    }
  })
}

export function entryView(e, S, speedUnit = speedUnitOf(S)) {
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
    // The superset it was done in: neighbouring entries with the same value are one.
    ...(e.sg ? { superset_group: e.sg } : {}),
    sets: (e.sets || []).map(s => ({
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
      // A carry or a sled push logged by distance: its metres.
      ...(Number(s.m) > 0 ? { distance_m: Number(s.m) } : {}),
      // The set's own note (set menu → Note in the app), when it has one.
      ...(setNoteOf(s) ? { note: setNoteOf(s) } : {}),
      // The set's colour tag (set menu → Colour tag), the lifter's own code: "red", "blue", …
      ...(setTagCell(s) ? { color_tag: setTagCell(s) } : {}),
      // When the set was ticked, ms since epoch (#1837): the one timestamp the app keeps per set,
      // which places it inside the session. Absent on sets logged before the app stored it.
      ...(Number(s.at) > 0 ? { at: Number(s.at) } : {}),
      // Its heart rate, { avg, max } bpm, from the watch or the phone's health hub, dropped when
      // implausible the way the app's own label drops it (heart-rate.js sanitizeHr).
      ...(sanitizeHr(s.hr) ? { hr: sanitizeHr(s.hr) } : {})
    })),
    // The note written on the exercise that day ("swapped for the plate-loaded row"), and
    // whether it is pinned: a pinned note shows again the next time the exercise comes up.
    ...(noteOf(e.note) ? { note: noteOf(e.note), ...(e.notePin ? { note_pinned: true } : {}) } : {}),
    // How many of its sets have a form video (frontend lib/set-videos.js) — the count only. The
    // videos themselves, their files and their refs never reach a client of this server.
    ...(formVideos(e) ? { form_videos: formVideos(e) } : {}),
    // When its first set was ticked (ISO). Entries keep the workout's own order: the routine's,
    // changed only where an exercise was moved or added during the session. This says when each
    // one was really started.
    ...(firstDoneAt(e) ? { first_set_done_at: firstDoneAt(e) } : {})
  }
}
const firstDoneAt = e => {
  const at = (Array.isArray(e?.sets) ? e.sets : []).filter(s => s && s.done && Number(s.at) > 0).map(s => Number(s.at))
  return at.length ? new Date(Math.min(...at)).toISOString() : null
}
const noteOf = v => (typeof v === 'string' ? v.trim() : '')
const notedExercises = w => (w.entries || []).filter(e => noteOf(e?.note)).length
// What the app keeps to be read before the exercise is trained (#2209): the note that always holds,
// the one pinned last time for this time, and the ones that hold at one gym only. First the slot's own
// (#1350), the `note` create_routine and update_routine write.
const notesFor = (cfg, S) => {
  const exId = cfg.id
  const standing = exNoteFor(S, exId), next = pinnedNoteFor(S, exId), active = activeGym(S)
  const atGyms = gymsOf(S).map(g => ({ gym: noteOf(g.name) || null, note: gymNoteText(S, g.id, exId), ...(active && active.id === g.id ? { current: true } : {}) })).filter(x => x.note)
  return {
    ...(noteOf(cfg.note) ? { note: noteOf(cfg.note) } : {}),
    ...(standing ? { standing_note: standing } : {}),
    ...(next ? { next_time_note: { note: next.note, date: next.d } } : {}),
    ...(atGyms.length ? { gym_notes: atGyms } : {})
  }
}
const formVideos = e => (Array.isArray(e?.sets) ? e.sets.reduce((n, s) => n + setVideosOf(s).length, 0) : 0)

// Best estimate per exercise, mirroring the UI's PR table: every eligible set across history, biggest wins.
// It asks bestSetOf() rather than scanning the rows here, so this table and the per-exercise answer of
// estimate_1rm are the same reading of the same history. They were not while this scanned: a unilateral
// set is one row carrying both sides, so the row's `r` is L+R and went over the rep cap while bestSetOf
// read each side's own reps, and a row with one side still unchecked is not `done` here but is completed
// work for the limb that finished it. The exercise then had a 1RM and no line in the PR table at once.
// An assistance machine is left out the same way (issue #232): the load is the help you were given.
// Warm-ups are skipped for the same reason bestSetOf() skips them (onerm.js): a heavy ramp row is not a
// record. Without this the coach's PR and the athlete's PR silently disagree for the same exercise.
// The spread of the estimate (onerm.ts estimate1RMRange): what the other models make of the same
// set, as low and high around `est`. A single is a measurement, so low = high = est.
function rangeOf(best, formula) {
  const range = estimate1RMRange(best.w, best.r, formula)
  if (!range) return { low: best.est, high: best.est }
  return { low: Math.min(range.low, best.est), high: Math.max(range.high, best.est) }
}

// The log records are read from (#2138): every entry kept out of progression left out, a deload
// routine's too. Stats still counts a deload as training (counted-log.js countedS); a record it is not.
const recordsView = S => ({ ...S, workouts: countedWorkouts(S.workouts) })

function prTable(S, formula) {
  const byId = new Map()
  for (const w of (S.workouts || [])) {
    for (const e of (w.entries || [])) {
      const best = bestSetOf(e, formula)
      if (!best) continue
      const prev = byId.get(e.id)
      if (!prev || best.est > prev.est) {
        const ex = exerciseOf(e.id, S)
        // exId as well as exName: the consumer needs an id, not a name — exOr() treats any
        // string as both, so passing exName where exId belongs would silently "work" wrong.
        byId.set(e.id, { exId: e.id, exName: ex.n, bp: ex.bp || null, est: best.est, ...rangeOf(best, formula), w: best.w, r: best.r, date: w.d })
      }
    }
  }
  return [...byId.values()].sort((a, b) => b.est - a.est)
}

// Each routine's folder as Plan shows it (#1740): folders match without case and take the spelling
// of the first routine in them, so "abf" reads as "ABF" beside it. → r => the name, or null.
const shownFolders = S => {
  const names = new Map(foldersOf(S.routines).map(f => [f.toLowerCase(), f]))
  return r => names.get(folderOf(r).toLowerCase()) ?? null
}

// A slot's warm-ups (#1631) in the shape create_routine and update_routine take them: 'own' rows
// are percents of the work weight, `about` that percent of the planned weight in the profile's unit.
// On an assistance machine the weight is help, and a warm-up opens with more of it (warmup-ramp.js):
// 50% asks for half as much again, and there is no bar.
// 'count' is the older ramp-set number, 'setting' a slot that follows Settings → Warm-ups.
function warmupsOf(S, cfg, mode) {
  if (mode !== 'reps') return undefined
  const own = warmupModeOf(cfg)
  if (own === 'own') {
    const rows = ownRowsOf(cfg)
    if (!rows.length) return { mode: 'none' }
    const work = Number(cfg.weight) || 0
    const assisted = isAssisted(cfg)
    const about = wp => Math.round(work * (assisted ? 200 - Math.min(100, wp) : wp) / 50) / 2
    return {
      mode: 'own',
      sets: rows.filter(r => !(assisted && r.wb)).map(r => (r.wb ? { bar: true, reps: r.r } : { percent: r.wp, reps: r.r, ...(work > 0 && r.wp > 0 ? { about: about(r.wp) } : {}) })),
      summary: ownRowsLine(rows),
    }
  }
  if (own === 'auto' || own === 'none') return { mode: own }
  if ((Math.round(cfg.warmupSets) || 0) > 0) return { mode: 'count', count: Math.round(cfg.warmupSets) }
  return { mode: 'setting', setting: warmupAutoOf(S) }
}

/* ---------- the 8 tools ---------- */

/** list_routines — names + counts of each routine in the user's plan. */
export const listRoutines = {
  name: 'list_routines',
  description: t('tool_list_routines'),
  schema: {},
  handler: () => {
    const S = getState()
    if (!S) return noState()
    const folder = shownFolders(S)
    return {
      unit: S.unit || 'kg',
      // The profile's revision: what update_routine and delete_routine take as expected_revision.
      revision: typeof S._rev === 'number' ? S._rev : null,
      // The folders in use, in the order Plan lists them.
      folders: foldersOf(S.routines),
      routines: (S.routines || []).map(r => ({
        id: r.id,
        name: r.name,
        folder: folder(r),
        emoji: r.emoji || null,
        exercise_count: (r.ex || []).length,
        superset_groups: [...new Set((r.ex || []).map(e => e.sg).filter(Boolean))].length || 0,
        policy: policyFor(null, r, 'reps', profileRule(S)),
        exclude_from_progression: r.excludeFromProgression === true
      }))
    }
  }
}

// What create_routine / update_routine take for the training-max rules, % back-off and sets to
// failure, read back from a slot under the same names. Weights are in the profile's unit (a TM an
// older app left in the other unit is converted, as the session builder converts it); the
// accumulation numbers are the ones the rule runs on, defaults included. Absent when not set.
function ruleFieldsOf(cfg, policy, mode, unit) {
  const out = {}
  if (mode === 'reps' && isTmPolicy(policy)) {
    const tm = tmIn(cfg.tm, cfg.tmU, unit)
    if (tm != null) out.training_max = Math.round(tm * 10) / 10
    const inc = Number(cfg.tmInc)
    if (inc > 0) out.training_max_increment = (cfg.tmU === 'kg' || cfg.tmU === 'lb') && cfg.tmU !== unit ? Number(convertStep(inc, cfg.tmU, unit)) : inc
    if (policy === 'accumulation') {
      const p = tmParams(cfg)
      Object.assign(out, { accumulation_percent: p.accPct, intensification_sets: p.intSets, intensification_reps: p.intReps, intensification_percent: p.intPct, intensification_sessions: p.intWins })
    }
  }
  if (isBackoff(cfg)) {
    out.back_off = true
    const pct = backoffPctOf(cfg)
    if (pct) out.back_off_percent = pct
    const reps = backoffRepsOf(cfg)
    if (reps) out.back_off_reps = reps
  }
  if (mode === 'reps' || mode === 'time') {
    const sel = failureSetsOf(cfg)
    if (typeof sel === 'string' || sel.length) out.sets_to_failure = sel
  }
  return out
}

// How the slot's sets are done (the exercise sheet's "Set type"), read only: a drop-set, a
// rest-pause or clusters, and `last_set_only` when only the last work set is one (drop-sets since
// 1.4.5, rest-pause since 1.4.8). Without it a rest-pause is one long set in place of the sets.
function setTypeOf(x) {
  const type = x && typeof x === 'object' ? x.type : null
  const lastOnly = x?.on === 'last' ? { last_set_only: true } : {}
  if (type === 'dropset') return { type: 'drop_set', drops: Number(x.count) || 1, drop_percent: Number(x.pct) || 20, ...lastOnly }
  if (type === 'restpause') return { type: 'rest_pause', extra_reps: Number(x.totalReps) || 1, rest_sec: Number(x.restSec) || 15, ...lastOnly }
  if (type === 'cluster') return { type: 'cluster', reps_per_mini_set: Number(x.size) || 3, rest_sec: Number(x.restSec) || 20 }
  return undefined
}

/** get_routine — the full exercise list for one routine, including set/rep targets. */
export const getRoutine = {
  name: 'get_routine',
  description: t('tool_get_routine'),
  schema: { routine_id: z.string().min(1) },
  handler: ({ routine_id }) => {
    const S = getState()
    if (!S) return noState()
    const r = (S.routines || []).find(x => x.id === routine_id)
    if (!r) { const e = new Error(t('no_routine', { id: JSON.stringify(routine_id) })); e.code = 'ENOENT'; throw e }
    return withCustomsIndexed(S, () => ({
      id: r.id,
      name: r.name,
      folder: shownFolders(S)(r),
      // The note for the whole routine (#1742), null when it has none.
      note: routineNoteOf(r) || null,
      emoji: r.emoji || null,
      policy: policyFor(null, r, 'reps', profileRule(S)),
      policy_name: policyName(policyFor(null, r, 'reps', profileRule(S))),
      exclude_from_progression: r.excludeFromProgression === true,
      unit: S.unit || 'kg',
      // Cardio speed stored in a routine is always canonical km/h.
      speed_unit: 'kmh',
      revision: typeof S._rev === 'number' ? S._rev : null,
      blocks: blocksOf(r.ex || [], i => r.ex[i].sets),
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
          // The bottom of a hold's time range (policy timeDouble); `sec` is the top.
          sec_min: mode === 'time' && cfg.secMin != null ? cfg.secMin : undefined,
          min: mode === 'cardio' ? (cfg.min || 0) : undefined,
          minutes: mode === 'cardio' ? (cfg.min || 0) : undefined,
          // The editor treats an unset/zero speed as its 8 km/h default. Report that effective target
          // so it agrees with the summary and the session the app opens.
          speed: mode === 'cardio' ? (cfg.speed || 8) : undefined,
          speed_unit: mode === 'cardio' ? 'kmh' : undefined,
          incline: mode === 'cardio' && cfg.incline != null ? cfg.incline : undefined,
          weight: cfg.weight != null ? cfg.weight : undefined,
          // Per side (#1614): `reps` (and reps_min) are the total of both sides, as the app logs
          // them; a hold is done once per side. Bodyweight: `weight` is the load added.
          side: (mode === 'reps' || mode === 'time') && isPerSide(cfg) ? true : undefined,
          reps_per_side: mode === 'reps' && isPerSide(cfg) ? (cfg.reps || 0) / 2 : undefined,
          bodyweight: mode === 'reps' || mode === 'time' ? isBw(cfg) : undefined,
          increment: cfg.inc != null ? cfg.inc : undefined,
          deload_factor: cfg.deloadFactor != null ? cfg.deloadFactor : undefined,
          // The exercise's own rest (issue #10). Absent means it inherits the global rest
          // timer; a superset rests once, taking the longest its members ask for.
          rest_sec: cfg.restSec > 0 ? cfg.restSec : undefined,
          // Hold each rep (lib/rep-hold.ts): seconds every rep is held, rep exercises only.
          hold_sec: mode === 'reps' && cleanRepHold(cfg.repHold) ? cleanRepHold(cfg.repHold) : undefined,
          warmups: warmupsOf(S, cfg, mode),
          set_type: mode === 'reps' ? setTypeOf(cfg.intensifier) : undefined,
          policy: policyFor(cfg, r, mode, profileRule(S)),
          policy_override: cfg.prog || null,
          ...ruleFieldsOf(cfg, policyFor(cfg, r, mode, profileRule(S)), mode, S.unit === 'lb' ? 'lb' : 'kg'),
          superset_group: cfg.sg || null,
          summary: exLine(cfg, S.unit || 'kg'),
          ...notesFor(cfg, S)
        }
      })
    }))
  }
}

/** get_week_plan — what's scheduled each weekday + today, and the coach week when one is running. */
const DAY_NAMES = t('weekday_names')
export const getWeekPlan = {
  name: 'get_week_plan',
  description: t('tool_get_week_plan'),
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
      // A date given several routines in the app (dayPlanIds, frontend lib/day-pick.ts): the
      // routines its pick still trains, pinned when a coach-week session is among them.
      const pick = dayPick(S, iso)
      if (pick.length > 1 && ids.length && ids.every(id => pick.includes(id))) return pick.some(id => pinState(S, id, isoToday, iso) === 'open') ? 'pinned' : 'override'
      const pin = pinState(S, ov, isoToday, iso)
      if (pin === 'open') return 'pinned'
      if (!pin && ov && routines.some(x => x.id === ov)) return 'override'
      if (ids.length && queueNext(S, iso, isoToday) === ids[0]) return 'coach'
      return ids.length ? 'weekday' : 'rest'
    }
    const days = Array.from({ length: 7 }, (_, i) => {
      const d = new Date(today.getFullYear(), today.getMonth(), today.getDate() + i, 12)
      const iso = d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0')
      const ids = effectiveRoutineIds(S, iso, isoToday)
      // Routines the app edited for that date only (frontend lib/day-edit.ts): they start as edited.
      const edited = dayEditedIds(S, iso).filter(id => ids.includes(id))
      return { date: iso, weekday: d.getDay(), weekday_name: DAY_NAMES[d.getDay()], routine_ids: ids, routine_names: ids.map(nameOf), planned_by: plannedBy(iso, ids), ...(edited.length ? { edited_for_day: edited } : {}) }
    })
    return {
      today: isoToday,
      today_routine_id: todayIds[0] ?? null,
      today_routine_name: todayIds.length ? nameOf(todayIds[0]) : null,
      today_routine_ids: todayIds,
      today_routine_names: todayIds.map(nameOf),
      coach_week: view ? {
        label: view.label,
        // Whose week it is: a planner's, or a pass of the user's own rotation (frontend lib/rotation.js).
        kind: S.rotation && S.queue?.rotationId === S.rotation.id ? 'rotation' : 'coach',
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

/** list_workouts — newest-first summary of recent sessions. */
export const listWorkouts = {
  name: 'list_workouts',
  description: t('tool_list_workouts'),
  schema: {
    from: isoDate().optional().describe(t('arg_from_workouts')),
    to: isoDate().optional().describe(t('arg_to')),
    limit: z.number().int().min(1).max(200).optional().describe(t('arg_workout_limit'))
  },
  handler: ({ from, to, limit }) => {
    const S = getState()
    if (!S) return noState()
    const lim = Math.min(Math.max(limit || 25, 1), 200)
    // `to` is documented as defaulting to today, and had no default at all. A row dated in the
    // future — another device with a wrong clock — was listed first as the most recent session.
    const hi = to || todayIso()
    const all = (S.workouts || []).slice().sort((a, b) => (b.d || '').localeCompare(a.d || ''))
    const matching = all.filter(w => {
      if (from && w.d < from) return false
      if (w.d > hi) return false
      return true
    })
    const filtered = matching.slice(0, lim)
    return withCustomsIndexed(S, () => ({
      unit: S.unit || 'kg',
      // total_count is all-time and predates the filter — kept as it is, since callers read it
      // that way. matching_count is how many are in the from/to range, and truncated says the
      // limit cut the list: without them "how many sessions did I do in March" was unanswerable,
      // because 25 rows and a total of 340 say nothing about the 40 in March.
      total_count: all.length,
      matching_count: matching.length,
      returned_count: filtered.length,
      truncated: filtered.length < matching.length,
      workouts: filtered.map(w => ({
        // The only thing that identifies a session uniquely. Two workouts on one day is
        // ordinary — a lifting session and an evening run — and without an id here the second
        // one cannot be asked about at all.
        id: w.id || null,
        date: w.d,
        routine_id: w.routineId || null,
        routine_name: w.name || null,
        exercise_count: (w.entries || []).length,
        sets_done: setsDone(w),
        sets_planned: setUnitsTotal(w.entries),
        sets_ratio: ratio(setsDone(w), setUnitsTotal(w.entries)),
        volume: workoutVolume(w),
        duration_ms: w.end && w.start ? (w.end - w.start) : null,
        duration: w.end && w.start ? friendlyDuration(w.end - w.start) : null,
        prs: countedPrs(w).length,
        bodyweight_at_workout: w.bw || null,
        // The gym (equipment profile) it was done at, since 1.4.4; null before, or with no gyms.
        gym: gymOf(w),
        // The session's note, and how many of its exercises have one: get_workout has the words.
        ...(noteOf(w.note) ? { note: noteOf(w.note) } : {}),
        ...(notedExercises(w) ? { exercise_notes: notedExercises(w) } : {})
      }))
    }))
  }
}

// Where a workout was done: the name of the gym (equipment profile) the app recorded (#808).
const gymOf = w => (w && w.gym && typeof w.gym === 'object' && String(w.gym.name || '').trim()) || null

// A finished workout's heart rate: { avg, max } as the app shows it, plus where it came from
// ('watch', 'hc' Health Connect, 'ah' Apple Health) and how many samples it was worked out from.
const sessionHr = v => {
  const hr = sanitizeHr(v)
  if (!hr) return null
  return { ...hr, ...(typeof v.src === 'string' && v.src ? { src: v.src } : {}), ...(Number(v.n) > 0 ? { n: Math.round(Number(v.n)) } : {}) }
}

/** get_workout — full entry/set breakdown for one date. */
export const getWorkout = {
  name: 'get_workout',
  description: t('tool_get_workout'),
  schema: {
    date: isoDate().optional().describe(t('arg_workout_date')),
    workout_id: z.string().min(1).optional().describe(t('arg_workout_id'))
  },
  handler: ({ date, workout_id }) => {
    const S = getState()
    if (!S) return noState()
    const workouts = S.workouts || []
    return withCustomsIndexed(S, () => {
      let w
      if (workout_id) {
        w = workouts.find(x => x.id === workout_id)
        if (!w) { const e = new Error(t('no_workout_id', { id: workout_id })); e.code = 'ENOENT'; throw e }
      } else if (date) {
        const sameDay = workouts.filter(x => x.d === date)
        if (!sameDay.length) { const e = new Error(t('no_workout_date', { date })); e.code = 'ENOENT'; throw e }
        // Answering with the first of two is how a question about the evening run gets the
        // morning's lifting numbers, stated with total confidence. Say there are two instead.
        if (sameDay.length > 1) {
          return {
            ambiguous: true,
            date,
            message: t('ambiguous_workouts', { count: sameDay.length, date }),
            workouts: sameDay.map(x => ({
              id: x.id || null,
              routine_name: x.name || null,
              sets_done: setsDone(x),
              volume: workoutVolume(x),
              duration: x.end && x.start ? friendlyDuration(x.end - x.start) : null
            }))
          }
        }
        w = sameDay[0]
      } else {
        const e = new Error(t('need_workout_selector')); e.code = 'EINVAL'; throw e
      }
      return {
        id: w.id || null,
        date: w.d,
        routine_id: w.routineId || null,
        routine_name: w.name || null,
        unit: S.unit || 'kg',
        bodyweight_at_workout: w.bw || null,
        gym: gymOf(w),
        volume: workoutVolume(w),
        sets_done: setsDone(w),
        sets_planned: setUnitsTotal(w.entries),
        duration: w.end && w.start ? friendlyDuration(w.end - w.start) : null,
        // The session's window, ms since epoch: with each set's `at`, where in it the work sat.
        ...(Number(w.start) > 0 ? { started_at: Number(w.start) } : {}),
        ...(Number(w.end) > 0 ? { finished_at: Number(w.end) } : {}),
        // The session's own heart rate, kept even when no single set got one.
        ...(sessionHr(w.hr) ? { hr: sessionHr(w.hr) } : {}),
        prs: countedPrs(w).map(id => {
          const ex = exerciseOf(id, S)
          return ex.missing ? id : ex.n
        }),
        // The note on the whole session, when it has one.
        ...(noteOf(w.note) ? { note: noteOf(w.note) } : {}),
        entries: (w.entries || []).map(e => entryView(e, S)),
        // The number of sets filmed that day (form videos), nothing about the videos themselves.
        ...(setVideoCount(w) ? { form_videos: setVideoCount(w) } : {}),
        // How many photos and videos are attached to the workout (#1585), counted as the app
        // shows them (workoutMediaOf). A count only: no hash, no kind, nothing to fetch them by.
        ...(workoutMediaOf(w).length ? { attached_media: workoutMediaOf(w).length } : {})
      }
    })
  }
}

/** get_bodyweight — recent weigh-ins with the goal line. */
export const getBodyweight = {
  name: 'get_bodyweight',
  description: t('tool_get_bodyweight'),
  schema: {
    from: isoDate().optional().describe(t('arg_from_bodyweight')),
    to: isoDate().optional().describe(t('arg_to'))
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

/** get_measurements — the body measurements (#1205), with each field's change over the window. */
// What a custom field's stored value is in: storage is canonical (lib/measurements.js), so a field
// shown in inches or pounds is still cm or kg here, and a field without a unit has none.
const customUnitOf = u => (u === '%' ? '%' : u === 'kg' || u === 'lb' ? 'kg' : u === 'none' ? null : 'cm')
const FIELD_LABEL = new Map(MEASUREMENT_FIELDS.map(f => [f.key, f.label]))
export const getMeasurements = {
  name: 'get_measurements',
  description: t('tool_get_measurements', { keys: MEASUREMENT_KEYS.join(', ') }),
  schema: {
    from: isoDate().optional().describe(t('arg_from_bodyweight')),
    to: isoDate().optional().describe(t('arg_to')),
    fields: z.array(z.string().min(1).max(80)).max(60).optional().describe(t('arg_measurement_fields'))
  },
  handler: ({ from, to, fields }) => {
    if (from && to && from > to) { const e = new Error(t('from_after_to', { from, to })); e.code = 'EINVAL'; throw e }
    const S = getState()
    if (!S) return noState()
    const hi = to || todayIso()
    // The pass the screen runs first: rows completed, readings checked and rounded, and two rows
    // for one date folded into one, so a backup's duplicate day is not read as a change.
    const state = normalizeMeasurementsState({
      customMeasurements: S.customMeasurements, measurementEnabled: S.measurementEnabled, measurements: S.measurements
    })
    const defs = new Map(state.customMeasurements.map(c => [c.id, c]))
    const want = fields?.length ? new Set(fields.map(f => f.trim().toLowerCase())) : null
    const wanted = (key, label) => !want || want.has(key.toLowerCase()) || (!!label && want.has(label.toLowerCase()))
    const units = {}, labels = {}
    const entries = []
    for (const e of state.measurements) {
      if ((from && e.d < from) || e.d > hi) continue
      const values = {}
      for (const k of MEASUREMENT_KEYS) {
        if (e[k] == null || !wanted(k, FIELD_LABEL.get(k))) continue
        values[k] = e[k]
        units[k] = builtinUnit(k) || 'cm'
        labels[k] = FIELD_LABEL.get(k)
      }
      for (const o of e.other || []) {
        // Keyed apart from the built-ins, so a custom "waist" never reads as the waist.
        const key = `other:${o.id}`
        const def = defs.get(o.id)
        const name = def?.name || o.name || 'Other'
        if (o.value == null || !wanted(key, name)) continue
        const fieldUnit = def?.unit || o.unit
        // A reading of another kind than its field now is (a length under a field made a
        // percentage) cannot be put on one line with the others.
        if (!sameMeasurementKind(o.unit || fieldUnit, fieldUnit)) continue
        values[key] = o.value
        units[key] = customUnitOf(fieldUnit)
        labels[key] = name
      }
      if (Object.keys(values).length) entries.push({ date: e.d, values, ...(e.note ? { note: e.note } : {}) })
    }
    const keys = [...new Set(entries.flatMap(e => Object.keys(e.values)))]
    const change = {}
    for (const k of keys) {
      const pts = entries.filter(e => k in e.values)
      if (pts.length < 2) continue
      const first = pts[0], last = pts[pts.length - 1]
      change[k] = { from: { date: first.date, value: first.values[k] }, to: { date: last.date, value: last.values[k] }, delta: Math.round((last.values[k] - first.values[k]) * 10) / 10 }
    }
    const last = entries[entries.length - 1] || null
    return {
      count: entries.length,
      fields: keys,
      units: Object.fromEntries(keys.map(k => [k, units[k]])),
      labels: Object.fromEntries(keys.map(k => [k, labels[k]])),
      latest: last ? { date: last.date, values: last.values } : null,
      change,
      entries,
      ...(entries.length ? {} : { note: t('no_measurements') })
    }
  }
}

/** estimate_1rm — best-ever 1RM for one exercise or a PR table across all reps-mode exercises. */
export const estimate1rm = {
  name: 'estimate_1rm',
  description: t('tool_estimate_1rm', { cap: REP_CAP }),
  schema: {
    // .min(1): an empty string is falsy, so it used to fall through to "no exercise_id given" and
    // answer a question about one exercise with the whole PR table.
    exercise_id: z.string().min(1).optional().describe(t('arg_estimate_exercise')),
    formula: z.enum([...Object.keys(FORMULAS), 'weighted']).optional().describe(t('arg_formula', { formula: DEFAULT_FORMULA }))
  },
  handler: ({ exercise_id, formula }) => {
    const S = getState()
    if (!S) return noState()
    // The formula the user picked in Settings, unless the call names one.
    const f = formula || formulaOf(S)
    return withCustomsIndexed(S, () => {
      if (exercise_id) {
        const ex = exerciseOf(exercise_id, S)
        // Records read the log Stats reads (counted-log.js, #2138): a session kept out of
        // progression sets none, here as in the app.
        const C = recordsView(S)
        const best = best1RM(C, exercise_id, f)
        const series = e1rmSeries(C, exercise_id, f)
        // A null best has two very different causes: never trained, or trained only above the
        // rep cap. Without saying which, an exercise logged for years at 15 reps reads as "no
        // records for calf raise" — a confident statement about the opposite of the truth.
        const trainedAtAll = (S.workouts || []).some(w =>
          (w.entries || []).some(e => e.id === exercise_id && (e.sets || []).some(hasCompletedWork)))
        // exOr's miss is a placeholder named "Unknown exercise", not null. A typo'd or made-up id
        // therefore came back as "No completed sets logged for this exercise" — a statement about
        // the athlete's training, when the truth is that no such exercise exists. A deleted custom
        // is unknown to the catalogue too, but it has logged sets, so it keeps the real answer.
        const unknown = !!ex.missing && !trainedAtAll
        const countedAtAll = (C.workouts || []).some(w =>
          (w.entries || []).some(e => e.id === exercise_id && (e.sets || []).some(hasCompletedWork)))
        // w/r (not weight/reps) matches pr_table and entry-view — every set in the API surface uses the same couple.
        return {
          exercise: { id: exercise_id, name: ex.n, body_part: ex.bp || null, ...(unknown ? { unknown: true } : {}) },
          formula: f,
          formula_note: t('estimate_note', { formula: f, cap: REP_CAP }),
          best: best ? { est: best.est, ...rangeOf(best, f), w: best.w, r: best.r, date: best.d } : null,
          no_estimate_reason: best ? null
            : trainedAtAll && !countedAtAll
              ? t('only_excluded_sets')
            : trainedAtAll
              ? t('no_qualifying_sets', { cap: REP_CAP })
              : unknown
                ? t('unknown_exercise', { id: JSON.stringify(exercise_id) })
                : t('no_completed_sets'),
          trend: series.map(p => ({ date: p.d, est: p.y, w: p.w, r: p.r }))
        }
      }
      return {
        formula: f,
        formula_note: t('estimate_note', { formula: f, cap: REP_CAP }),
        pr_table: prTable(recordsView(S), f)
      }
    })
  }
}

/** muscle_balance — training distribution per muscle over a period (week/month/all). */
export const muscleBalance = {
  name: 'muscle_balance',
  description: t('tool_muscle_balance'),
  schema: {
    period: z.enum(['week', 'month', 'all']).optional().describe(t('arg_period')),
    from: isoDate().optional().describe(t('arg_from_balance')),
    to: isoDate().optional().describe(t('arg_to_balance'))
  },
  handler: ({ period, from, to }) => {
    // A window of dates (#1099) or a period ending today, one of the two.
    const dated = from != null || to != null
    const invalid = key => { const e = new Error(t(key, { from, to })); e.code = 'EINVAL'; throw e }
    if (dated && period) invalid('balance_period_or_dates')
    if (!dated && !period) invalid('balance_needs_window')
    if (from && to && from > to) invalid('from_after_to')
    const S = getState()
    if (!S) return noState()
    // Whole local days, counting today: a week is the 7 dates ending today, a month the 30. The
    // cutoff used to be an instant 7 x 24h back, which for the workouts that carry no clock — an
    // import, a hand-added session; they fall back to their date at local noon — pulled in an
    // EIGHTH calendar date, the one 7 days ago. "Last 7 days" listing 8 of them.
    const now = new Date()
    const midnightDaysBack = n => new Date(now.getFullYear(), now.getMonth(), now.getDate() - n).getTime()
    // A date window is the same whole local days: midnight of `from` up to the midnight after `to`.
    const midnightOf = (iso, plus = 0) => { const [y, m, d] = iso.split('-').map(Number); return new Date(y, m - 1, d + plus).getTime() }
    const cutoff = dated ? (from ? midnightOf(from) : Number.NEGATIVE_INFINITY)
      : period === 'week' ? midnightDaysBack(6)
        : period === 'month' ? midnightDaysBack(29)
          : Number.NEGATIVE_INFINITY
    const until = dated ? midnightOf(to || todayIso(), 1) : Number.POSITIVE_INFINITY
    const workouts = (S.workouts || []).filter(w => { const at = workoutAt(w); return at >= cutoff && at < until })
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
      ...(dated ? { from: from || null, to: to || todayIso() } : { period }),
      // Local, like every other date this API reports (get_week_plan.today, every workout date).
      // toISOString() reads UTC, so late in the evening west of Greenwich the reported cutoff was
      // the day AFTER the one the filter used, and east of Greenwich the day before.
      cutoff_iso: cutoff === Number.NEGATIVE_INFINITY ? null : localIso(new Date(cutoff)),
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
  // A number typed in for this one day ("Edit for this day") opens as typed, whatever was due.
  if (plan.typed?.includes(field)) return 'routine_plan'
  // A running programme's %1RM set the weight (lib/programmes.js); its reps are the routine's.
  if (plan.kind === 'programme') {
    if (field === 'weight' && plan.prog?.pct != null && plan.weight != null) return 'programme'
    if (field === 'reps') return 'routine_plan'
  }
  if (plan.kind === 'off') {
    const fromLast = startsFromLast(S) && routine?.excludeFromProgression !== true
    return fromLast && lastEntryFor(S, cfg.id, routine && routine.id) ? 'last_session' : 'routine_plan'
  }
  // A first session decides nothing, unless it carries per-set rows (steady, triple, ladder)
  // or opens a hold at the bottom of its time range (timeDouble):
  // applyPrescription writes those, so the reps are the policy's.
  const decided = (plan.kind !== 'first' || Array.isArray(plan.rowReps) || plan.sec != null) && plan[field] != null
  // A policy that settles on the routine's own reps or hold — a restart after the plan was
  // edited, a bodyweight hold at the plan's count — is the plan speaking, not an override.
  if (decided) return field !== 'weight' && plan[field] === cfg[field] ? 'routine_plan' : 'progression'
  const last = lastEntryFor(S, cfg.id, routine && routine.id)
  if (field === 'reps') return startsFromLast(S) && last ? 'last_session' : 'routine_plan'
  if (last) return 'last_session'
  // An exercise kept per gym never opens at the confirmed weight (build-sets.ts): it may be another gym's.
  const conf = isGymSplit(S, cfg.id) ? null : (S.exWeights || {})[cfg.id]
  return conf && conf.w > 0 ? 'confirmed_weight' : 'routine_plan'
}

const SOURCE_TEXT = Object.fromEntries(['programme', 'progression', 'confirmed_weight', 'last_session', 'routine_plan'].map(key => [key, t(`source_${key}`)]))

/** preview_session — what starting this routine will actually put on screen. */
export const previewSession = {
  name: 'preview_session',
  description: t('tool_preview_session'),
  schema: {
    routine_id: z.string().min(1).optional().describe(t('arg_preview_routine')),
    date: isoDate().optional().describe(t('arg_preview_date'))
  },
  handler: ({ routine_id, date }) => {
    const S = getState()
    if (!S) return noState()
    const now = new Date()
    const iso = date || (now.getFullYear() + '-' + String(now.getMonth() + 1).padStart(2, '0') + '-' + String(now.getDate()).padStart(2, '0'))

    let r
    if (routine_id) {
      r = (S.routines || []).find(x => x.id === routine_id)
      if (!r) { const e = new Error(t('no_routine', { id: JSON.stringify(routine_id) })); e.code = 'ENOENT'; throw e }
    } else {
      r = effectiveRoutine(S, iso)
      if (!r) return { date: iso, routine_id: null, routine_name: null, rest_day: true, note: t('no_routine_scheduled'), blocks: [], exercises: [] }
    }
    // Edited in the app for this date only (frontend lib/day-edit.ts): the session starts from that
    // day's exercises, so the preview does too. The routine itself is unchanged.
    const saved = r
    r = routineOnDay(S, r, iso)

    const unit = S.unit || 'kg'
    const speedUnit = speedUnitOf(S)
    // The same builder the app starts a session with (sheets.jsx beginWorkout → session-start.js):
    // prescription, step, progression-off targets, deload routines and warm-up ramps all come from
    // there, so the preview cannot drift from what the screen shows.
    let blocks
    const exercises = withCustomsIndexed(S, () => {
      const built = buildSessionEntries(S, saved, { day: iso })
      // The sets it opens with, which a progression can move off the plan's; left and right are one set.
      blocks = blocksOf(r.ex || [], i => built[i].sets.filter(s => !isWarmupRow(s) && s.side !== 'R').length)
      return (r.ex || []).map((cfg, i) => {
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
            sec_min: mode === 'time' && cfg.secMin != null ? cfg.secMin : undefined,
            min: mode === 'cardio' ? (cfg.min || 0) : undefined,
            distance_m: mode === 'distance' ? (cfg.m || 20) : undefined,
            weight: cfg.weight != null ? cfg.weight : undefined,
            summary: exLine(cfg, unit, speedUnit)
          },
          ...notesFor(cfg, S),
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
            label: setLabel(cfg.id, { ...s, done: undefined }, { ...cfg, id: cfg.id }, speedUnit),
            w: Number(s.w) || 0,
            r: Number(s.r) || 0,
            sec: Number(s.sec) || 0,
            min: Number(s.min) || 0,
            speed: Number(s.speed) || 0,
            // A hold per side opens as a left row and a right row.
            ...(s.side ? { side: s.side } : {})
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
    })

    const differing = exercises.filter(e => e.differs_from_plan)
    return {
      date: iso,
      routine_id: r.id,
      routine_name: r.name,
      ...(r !== saved ? { edited_for_day: true } : {}),
      unit,
      // The profile's "Planned sessions start from" setting: 'plan' opens at the routine's own
      // reps, 'last_session' carries them over from the last time.
      starts_from: startsFromLast(S) ? 'last_session' : 'plan',
      policy: policyFor(null, r, 'reps', profileRule(S)),
      policy_name: policyName(policyFor(null, r, 'reps', profileRule(S))),
      blocks,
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
/** One exercise as search_exercises and list_favourites give it. */
const libraryRow = (ex, S) => ({
  id: ex.id, name: ex.n, body_part: ex.bp || null, target: ex.tg || null, equipment: ex.eq || null,
  category: ex.cat || 'strength', ...(ex.hd ? { mode: 'time' } : ex.bp === 'cardio' ? { mode: 'cardio' } : {}),
  ...((S.customEx || []).some(c => c && c.id === ex.id) ? { own: true } : {}),
})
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
      exercises: scored.slice(0, limit).map(([, ex]) => libraryRow(ex, S)),
      ...(scored.length > limit ? { more: `${scored.length - limit} more: narrow the query or add a filter` } : {}),
    }
  }
}

/* ---------- list_favourites ---------- */

/**
 * list_favourites: the exercises the user starred (S.favEx, lib/favourites.js), in the order they
 * starred them. Read-only. A star on an exercise merged into another since (lib/exercise-merge.js)
 * names the one it went into, once; a star whose exercise is gone says so instead of vanishing.
 * Idea and first version by @mark-major in #1577.
 */
export const listFavourites = {
  name: 'list_favourites',
  description: [
    'List the exercises the user starred as favourites in openGym, in the order they starred them, with id, name, body part, target muscle, equipment and category.',
    'The app puts these first in its exercise picker: when building or changing a plan, prefer them, and pass their ids to create_routine, update_routine or log_workout.',
    'An exercise that no longer exists comes back with missing: true.',
  ].join(' '),
  schema: {},
  handler: () => {
    const S = getState()
    if (!S) return noState()
    const seen = new Set()
    const exercises = []
    for (const star of favIds(S)) {
      if (typeof star !== 'string' || !star) continue
      const id = mergedInto(S, star)
      if (seen.has(id)) continue
      seen.add(id)
      const ex = exerciseOf(id, S)
      exercises.push({ ...libraryRow(ex, S), ...(ex.missing ? { missing: true } : {}) })
    }
    return { total: exercises.length, exercises }
  }
}

/* ---------- list_bands ---------- */

/**
 * list_bands: the user's resistance bands (S.bands, lib/bands.js), lightest first, each with its
 * rated range from S.bandRanges in the profile's unit. Read only: bands are edited in the app.
 */
export const listBands = {
  name: 'list_bands',
  description: [
    'List the user\'s resistance bands, lightest first as the app orders them (the order progression climbs through), with name, level and colour.',
    '`range` is the band\'s rated resistance, `low` to `high` in `unit` (the same for a band with one value), null when none is set; its midpoint is the load the app counts in volume and set trends. A set\'s bands are named in its label in get_workout, and their ranges add up.',
    '`range_changed_elsewhere: true` means an older app changed the band\'s resistance after the range was set, so that value is what counts until the user checks the range in the app.',
    'Bands are added and edited in the app (Settings, Equipment, Resistance bands).',
  ].join(' '),
  schema: {},
  handler: () => {
    const S = getState()
    if (!S) return noState()
    const unit = S.unit === 'lb' ? 'lb' : 'kg'
    const inUnit = kg => convertExact(kg, 'kg', unit, 2)
    const ranges = bandRangesOf(S)
    const bands = bandsOf(S).map(b => {
      const { range, stale } = bandRangeInfo(b, ranges)
      return {
        id: b.id, name: b.name, level: b.level || null, color: b.color,
        range: range ? { low: inUnit(range[0]), high: inUnit(range[1]) } : null,
        ...(stale ? { range_changed_elsewhere: true } : {}),
      }
    })
    return { unit, bands }
  }
}

export const TOOLS = [
  listRoutines, getRoutine, previewSession, getWeekPlan, listWorkouts, getWorkout, getBodyweight, getMeasurements, estimate1rm, muscleBalance, getProgramme, searchExercises, listFavourites, listBands
]

function noState() {
  return {
    error: t('no_state'),
    unit: 'kg'
  }
}
