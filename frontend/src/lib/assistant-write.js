// What an assistant may change besides routines and logged workouts (mcp/src/assistant-tools.js):
// a weigh-in, the weight goal, which progression rule a routine or one of its exercises follows,
// and a programme over the plan the profile trains by.
//
// Like lib/routine-write.js and lib/log-workout.js, these take the profile document and a
// description, change the document in place, and say what they did, or give back `problems` and
// change nothing. The rules themselves are the app's own (lib/weigh-ins.js, lib/progression.js,
// lib/programmes.js): this file only checks what was asked and calls them, so an assistant can
// never store something a screen of the app could not have.

import { addWeighIn, editWeighIn, cleanTime, readingsOf } from './weigh-ins.js'
import { POLICIES, POLICIES_FOR, POLICY_NAME, policyFor, profileRule } from './progression.js'
import { modeOf } from './history.js'
import {
  MAX_WEEKS, PCT_MIN, PCT_MAX, RPE_MIN, RPE_MAX, IMPORT_MAX_PROGRAMMES, IMPORT_MAX_TARGETS,
  cleanPct, cleanRpe, newProgramme, saveProgramme, startProgramme, programmesOf, programmeRoutineIds, currentSchedule,
} from './programmes.js'

export const LB_PER_KG = 2.2046226218
export const BODY_LIMITS = { minKg: 20, maxKg: 400 }
export const PROGRAMME_LIMITS = { maxWeeks: MAX_WEEKS, maxName: 80, maxProgrammes: IMPORT_MAX_PROGRAMMES, maxTargets: IMPORT_MAX_TARGETS }
/** The rules a caller may name, and `default`: take the override away again. */
export const PROGRESSION_RULES = [...POLICIES, 'default']

// A date the calendar has, read in local time like every date the app stores.
const isDate = d => {
  if (typeof d !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(d)) return false
  const x = new Date(d + 'T12:00:00')
  return !Number.isNaN(x.getTime()) && x.getFullYear() === +d.slice(0, 4) && x.getMonth() + 1 === +d.slice(5, 7) && x.getDate() === +d.slice(8, 10)
}
const unitOf = (S, unit) => (unit === 'lb' || unit === 'kg' ? unit : S?.unit === 'lb' ? 'lb' : 'kg')
const profileUnit = S => (S?.unit === 'lb' ? 'lb' : 'kg')
const round1 = n => Math.round(n * 10) / 10
// A body weight in the profile's unit, from one given in `unit`: { w } or { problem }.
function bodyWeight(S, weight, unit) {
  const n = typeof weight === 'number' && Number.isFinite(weight) ? weight : null
  if (n == null) return { problem: 'a number' }
  const from = unitOf(S, unit), to = profileUnit(S)
  const kg = from === 'lb' ? n / LB_PER_KG : n
  if (kg < BODY_LIMITS.minKg || kg > BODY_LIMITS.maxKg) return { problem: `must be ${BODY_LIMITS.minKg} to ${BODY_LIMITS.maxKg} kg` }
  return { w: round1(from === to ? n : to === 'lb' ? kg * LB_PER_KG : kg) }
}

/** The date `n` days from `d` ('YYYY-MM-DD'), in local time. */
export const shiftDay = (d, n) => { const x = new Date(d + 'T12:00:00'); x.setDate(x.getDate() + n); return `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, '0')}-${String(x.getDate()).padStart(2, '0')}` }
const nextDay = d => shiftDay(d, 1)
const NEED_DATE = 'pass the user\'s own date today, YYYY-MM-DD: this server does not know their time zone, and its own date may be a day off theirs'
/** The last day that is not "in the future": `today`, or the day after when the caller's clock may
    be a time zone behind the person's (`exact: false`, a server that does not know theirs). */
export const lastDay = (today, exact = true) => (isDate(today) ? (exact ? today : nextDay(today)) : null)

/**
 * A weigh-in into `S` (mutated). `input`: { weight, unit?, date?, time?, replace? }. `today` is the date
 * where the person is and `clock` the time there ('HH:MM'), or the caller's own with
 * `exact: false` when it does not know their time zone: then no time is guessed, the date has to
 * be given, and one a day ahead of the caller's is still taken as theirs. A later day is refused.
 *
 * Said twice, a weigh-in is stored once: the same day and time corrects the reading, and without
 * a time the same weight on that day is that weigh-in again (`again: true`), not a second one.
 * `replace: true` corrects instead of adding: without a time it takes the place of the one reading
 * entered by hand that day ("it was 81, not 80"); with several that day it needs the time of one.
 * → { problems } | { weighIn: { date, time, weight, unit, day_weight, readings }, again, corrected }
 */
export function logWeighIn(S, input, { today, clock = null, exact = true, now = Date.now(), correcting = null } = {}) {
  const problems = []
  const date = input?.date == null ? today : input.date
  const last = lastDay(today, exact)
  // Without the person's time zone "today" is only the caller's own day, which around midnight is
  // not theirs: the day is asked for instead of guessed.
  if (input?.date == null && !exact) problems.push({ field: 'date', problem: NEED_DATE })
  else if (!isDate(date)) problems.push({ field: 'date', problem: 'must be YYYY-MM-DD' })
  else if (last && date > last) problems.push({ field: 'date', problem: 'is in the future' })
  let time = null, inferred = null
  if (input?.time != null) {
    time = cleanTime(input.time)
    if (!time) problems.push({ field: 'time', problem: 'must be HH:MM, 24-hour' })
  } else if (exact && date === today) inferred = cleanTime(clock)
  const bw = bodyWeight(S, input?.weight, input?.unit)
  if (bw.problem) problems.push({ field: 'weight', problem: bw.problem })
  if (problems.length) return { problems }
  // `corrected`: the id of the reading a replace took the place of, for a caller that has to know
  // it is still the same one when a save is built again on a newer document.
  const view = (reading, again, corrected = null) => {
    const day = S.bodyweight.find(b => b && b.d === date)
    return { weighIn: { date, time: reading.at || null, weight: reading.w, unit: profileUnit(S), day_weight: day.w, readings: readingsOf(day).length }, again, corrected }
  }
  if (input?.replace != null && typeof input.replace !== 'boolean') return { problems: [{ field: 'replace', problem: 'true or false' }] }
  const day = (Array.isArray(S.bodyweight) ? S.bodyweight : []).find(b => b && b.d === date)
  const manual = day ? readingsOf(day).filter(r => r && !r.src) : []
  // `correcting`: the reading an earlier attempt of this same call set out to correct. Gone since
  // (deleted on another device) means the correction has nothing left to correct: it is not turned
  // into a new weigh-in.
  if (correcting != null && !manual.some(r => String(r.id) === String(correcting))) {
    return { problems: [{ field: 'replace', problem: 'the weigh-in to correct was removed on another device in the meantime: nothing was saved, read the log again (get_bodyweight)' }] }
  }
  let id = null
  const times = manual.map(r => r.at || null)
  if (input?.replace === true) {
    // A correction needs one reading to correct. Which one is never guessed: not among several
    // that day when no time is named, and not among several that share the time named.
    // A retry stays with the reading the first attempt chose, by its id: if another device moved it
    // to another time in between, the time said no longer names it and may name a different one.
    const kept = correcting != null ? manual.filter(r => String(r.id) === String(correcting)) : null
    const at = kept || (input.time == null ? manual : manual.filter(r => cleanTime(r.at) === time))
    if (!kept && input.time == null && manual.length > 1) return { problems: [{ field: 'time', problem: `that day has ${manual.length} weigh-ins: pass the time of the one to correct`, candidates: times }] }
    if (input.time != null && !at.length) return { problems: [{ field: 'time', problem: 'no weigh-in at that time on that day to correct', candidates: times }] }
    if (at.length > 1) return { problems: [{ field: 'time', problem: `${at.length} weigh-ins that day share that time: correct it in the app, where one can be picked`, candidates: times }] }
    if (at.length === 1) {
      // Already what it should be: nothing to store.
      if (at[0].w === bw.w) return view(at[0], true, at[0].id)
      // The reading keeps its own time: only the weight was wrong.
      id = at[0].id
      time = at[0].at || null
    }
  } else if (input?.time == null) {
    const same = manual.find(r => r.w === bw.w)
    if (same) return view(same, true)
  }
  // The clock's time is a guess at when, not a name for a reading: two weights said in the same
  // minute are two readings, so the second moves to the next free minute instead of taking the
  // place of the first (addWeighIn corrects a reading entered by hand at the same time).
  if (id == null && input?.time == null && inferred) {
    const taken = new Set(manual.map(r => cleanTime(r.at)).filter(Boolean))
    let [h, m] = inferred.split(':').map(Number)
    while (taken.has(`${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`) && (h < 23 || m < 59)) { m++; if (m === 60) { m = 0; h++ } }
    const free = `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`
    time = taken.has(free) ? null : free
  }
  if (id != null) {
    // A correction changes the reading it chose, by its id (the editor's own editWeighIn). Adding
    // would match by time as well and could land on another reading that shares the minute.
    const done = editWeighIn(S, date, id, { w: bw.w }, now)
    const fixed = done ? readingsOf(S.bodyweight.find(b => b && b.d === date)).find(r => String(r.id) === String(id)) : null
    if (!fixed) return { problems: [{ field: 'replace', problem: 'the weigh-in to correct could not be changed: nothing was saved' }] }
    return view(fixed, false, id)
  }
  const reading = addWeighIn(S, { d: date, at: time, w: bw.w, t: now })
  if (!reading) return { problems: [{ field: 'weight', problem: 'could not be stored as a weigh-in' }] }
  return view(reading, false, id)
}

/**
 * The weight goal (S.targetW, mutated). `input`: { weight, unit? } or { clear: true }.
 * → { problems } | { goal: number|null, unit, was }
 */
export function setWeightGoal(S, input) {
  const was = Number.isFinite(S?.targetW) && S.targetW > 0 ? S.targetW : null
  if (input?.clear === true) {
    if (input.weight != null) return { problems: [{ field: 'weight', problem: 'not together with clear' }] }
    S.targetW = null
    return { goal: null, unit: profileUnit(S), was }
  }
  const bw = bodyWeight(S, input?.weight, input?.unit)
  if (bw.problem) return { problems: [{ field: 'weight', problem: bw.problem }] }
  S.targetW = bw.w
  return { goal: bw.w, unit: profileUnit(S), was }
}

const ruleView = (S, routine, slot) => {
  const mode = modeOf(slot)
  const rule = policyFor(slot, routine, mode, profileRule(S))
  return { exercise_id: slot.id, mode, rule, rule_name: POLICY_NAME[rule] || rule, set_on: slot.prog ? 'exercise' : routine.prog ? 'routine' : 'profile default' }
}

/**
 * Which progression rule a routine follows, or one exercise in it (S mutated).
 * `input`: { rule, exercise_id?, position? }. `rule` is one of the app's rules or 'default', which
 * takes the override away so the level above decides again (the routine's rule for an exercise,
 * the profile's for a routine). A rule that cannot drive the exercise's kind of logging (a rep
 * rule on a hold, anything on cardio) is refused, as the app's own picker does not offer it.
 *
 * A routine can hold the same exercise twice, each slot with its own rule (heavy bench, then
 * back-off bench). `position` (1-based, as get_routine numbers them) names one slot; with
 * `exercise_id` as well, the two have to agree. An exercise that is there more than once is
 * never changed without a position.
 * → { problems } | { routine: { id, name, rule }, exercises: [...] }
 */
export function setProgression(S, routineId, input) {
  const routine = (S?.routines || []).find(r => r && r.id === routineId)
  if (!routine) return { problems: [{ field: 'routine_id', problem: 'no such routine' }] }
  const rule = input?.rule
  if (!PROGRESSION_RULES.includes(rule)) return { problems: [{ field: 'rule', problem: `one of ${PROGRESSION_RULES.join(', ')}` }] }
  const slots = Array.isArray(routine.ex) ? routine.ex : []
  if (input?.exercise_id != null || input?.position != null) {
    let slot
    if (input.position != null) {
      slot = Number.isInteger(input.position) ? slots[input.position - 1] : null
      if (!slot) return { problems: [{ field: 'position', problem: `1 to ${slots.length}, as get_routine numbers the exercises` }] }
      if (input.exercise_id != null && slot.id !== input.exercise_id) return { problems: [{ field: 'position', problem: `that position holds ${slot.id}, not ${input.exercise_id}: read the routine again (get_routine)` }] }
    } else {
      const at = slots.map((x, i) => (x && x.id === input.exercise_id ? i + 1 : 0)).filter(Boolean)
      if (!at.length) return { problems: [{ field: 'exercise_id', problem: 'not in this routine', candidates: slots.filter(Boolean).map(x => x.id) }] }
      if (at.length > 1) return { problems: [{ field: 'position', problem: `this exercise is in the routine ${at.length} times: pass position`, candidates: at }] }
      slot = slots[at[0] - 1]
    }
    const allowed = POLICIES_FOR[modeOf(slot)] || ['off']
    if (rule !== 'default' && !allowed.includes(rule)) return { problems: [{ field: 'rule', problem: `this exercise is logged by ${modeOf(slot)}: one of ${[...allowed, 'default'].join(', ')}` }] }
    if (rule === 'default') delete slot.prog; else slot.prog = rule
  } else {
    // A routine's rule is for its rep exercises; a hold or cardio in it keeps its own kind's rule.
    if (rule !== 'default' && !POLICIES_FOR.reps.includes(rule)) return { problems: [{ field: 'rule', problem: `a routine's rule is one of ${[...POLICIES_FOR.reps, 'default'].join(', ')}; pass exercise_id for a hold` }] }
    // Null, not a missing key: a write that carries no stamps (an API token's) has a key it left
    // out put back by the server (api/sync-stamps.js keepUnknown), so only a stored null resets it.
    routine.prog = rule === 'default' ? null : rule
  }
  return {
    routine: { id: routine.id, name: routine.name, rule: routine.prog || null, profile_default: profileRule(S) },
    exercises: slots.filter(Boolean).map((x, i) => ({ position: i + 1, ...ruleView(S, routine, x) })),
  }
}

/**
 * A programme over the plan the profile trains by now (S mutated): 1 to 16 weeks, each with an
 * optional deload mark, a week-wide RPE, and targets per exercise (a %1RM, an RPE, or both).
 * `input`: { name, weeks: number | [{ deload?, rpe?, targets?: [{ exercise_id, routine_id?, pct_1rm?, rpe? }] }], advance?, start?, start_date? }.
 * `advance`: 'sessions' for weeks that move on once their sessions are done, 'calendar' (the
 * default) for calendar weeks (lib/programmes.js).
 * A target has to name an exercise that is in a routine the plan schedules; with `routine_id` it
 * holds for that routine only. `start: true` starts it, ending one that is running: on `start_date`
 * when given, else on `today`. That date is the person's today: never an earlier day, and with
 * `exact: false` at most one day off the caller's either way.
 * → { problems } | { programme, started }
 */
export function createProgramme(S, input, { today, exact = true, now = Date.now() } = {}) {
  const problems = []
  const name = String(input?.name ?? '').trim()
  if (!name || name.length > PROGRAMME_LIMITS.maxName) problems.push({ field: 'name', problem: `1 to ${PROGRAMME_LIMITS.maxName} characters` })
  if (programmesOf(S).length >= PROGRAMME_LIMITS.maxProgrammes) problems.push({ field: 'programme', problem: `the profile already has ${PROGRAMME_LIMITS.maxProgrammes} programmes: delete one in the app first` })
  const list = Array.isArray(input?.weeks) ? input.weeks : null
  const count = list ? list.length : input?.weeks
  if (!Number.isInteger(count) || count < 1 || count > MAX_WEEKS) problems.push({ field: 'weeks', problem: `1 to ${MAX_WEEKS} weeks` })
  const draft = newProgramme(S, name, Number.isInteger(count) ? count : 1, now)
  const routineIds = draft ? programmeRoutineIds(S, draft) : []
  if (!routineIds.length) problems.push({ field: 'plan', problem: 'the plan schedules no routine yet: put routines on weekdays first (create_routine or update_routine with weekdays)' })
  const inRoutine = new Map(routineIds.map(id => [id, new Set(((S.routines || []).find(r => r.id === id)?.ex || []).map(s => s && s.id).filter(Boolean))]))
  const anywhere = new Set([...inRoutine.values()].flatMap(set => [...set]))
  const weeks = []
  let targets = 0
  for (const [i, w] of (list || []).entries()) {
    const at = `weeks[${i}]`
    const week = {}
    if (w?.deload === true) week.deload = true
    if (w?.rpe != null) {
      const rpe = cleanRpe(w.rpe)
      if (rpe == null) problems.push({ field: `${at}.rpe`, problem: `${RPE_MIN} to ${RPE_MAX}` }); else week.rpe = rpe
    }
    for (const [j, t] of (Array.isArray(w?.targets) ? w.targets : []).entries()) {
      const tat = `${at}.targets[${j}]`
      targets++
      const exId = t?.exercise_id
      if (typeof exId !== 'string' || !exId) { problems.push({ field: `${tat}.exercise_id`, problem: 'an exercise id from get_routine' }); continue }
      if (t.routine_id != null && !inRoutine.has(t.routine_id)) { problems.push({ field: `${tat}.routine_id`, problem: 'not a routine this plan schedules', candidates: routineIds }); continue }
      const pool = t.routine_id != null ? inRoutine.get(t.routine_id) : anywhere
      if (!pool.has(exId)) { problems.push({ field: `${tat}.exercise_id`, problem: t.routine_id != null ? 'not in that routine' : 'not in any routine this plan schedules' }); continue }
      const pct = t.pct_1rm == null ? null : cleanPct(t.pct_1rm)
      const rpe = t.rpe == null ? null : cleanRpe(t.rpe)
      if (t.pct_1rm != null && pct == null) problems.push({ field: `${tat}.pct_1rm`, problem: `${PCT_MIN} to ${PCT_MAX}` })
      if (t.rpe != null && rpe == null) problems.push({ field: `${tat}.rpe`, problem: `${RPE_MIN} to ${RPE_MAX}` })
      if (t.pct_1rm == null && t.rpe == null) problems.push({ field: tat, problem: 'pct_1rm, rpe or both' })
      if (pct == null && rpe == null) continue
      const key = t.routine_id != null ? `${t.routine_id}:${exId}` : exId
      week.t = { ...(week.t || {}), [key]: { ...(pct != null ? { pct } : {}), ...(rpe != null ? { rpe } : {}) } }
    }
    weeks.push(week)
  }
  if (targets > PROGRAMME_LIMITS.maxTargets) problems.push({ field: 'weeks', problem: `at most ${PROGRAMME_LIMITS.maxTargets} targets in all` })
  if (input?.advance != null && !['calendar', 'sessions', 'sessions_each'].includes(input.advance)) problems.push({ field: 'advance', problem: 'calendar, sessions or sessions_each' })
  if (input?.start != null && typeof input.start !== 'boolean') problems.push({ field: 'start', problem: 'true or false' })
  const startOn = input?.start_date == null ? today : input.start_date
  if (input?.start_date != null && input?.start !== true) problems.push({ field: 'start_date', problem: 'only with start: true' })
  else if (input?.start === true) {
    // Starting ends the plan in force and clears what it pinned from that day on (lib/rotation.js),
    // so the day has to be the person's today and never an earlier one: a programme is not
    // backdated here. A caller that does not know their zone may be a day off either way.
    const first = isDate(today) ? (exact ? today : shiftDay(today, -1)) : null
    const last = lastDay(today, exact)
    if (input.start_date == null && !exact) problems.push({ field: 'start_date', problem: NEED_DATE })
    else if (!isDate(startOn)) problems.push({ field: 'start_date', problem: 'must be YYYY-MM-DD' })
    else if (last && startOn > last) problems.push({ field: 'start_date', problem: 'is in the future' })
    else if (first && startOn < first) problems.push({ field: 'start_date', problem: 'is in the past: a programme starts today (the app can move its start later)' })
  }
  if (problems.length) return { problems }
  const programme = saveProgramme(S, { ...draft, ...(list ? { weeks } : {}), ...(input?.advance === 'sessions' || input?.advance === 'sessions_each' ? { advance: input.advance } : {}) })
  if (!programme) return { problems: [{ field: 'programme', problem: 'could not be stored' }] }
  const started = input?.start === true ? startProgramme(S, programme.id, startOn, now) : false
  return { programme, started, startedOn: started ? startOn : null, schedule: currentSchedule(S) }
}
