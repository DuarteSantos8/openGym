/* What an assistant can do besides the plan's routines and logged workouts.

   Write tools, saved through the openGym api like the routine tools (routine-tools.js writePlan:
   the profile is read, changed and written back on its revision, never the file):
     log_bodyweight    a weigh-in                        Body weight at "Change directly"
     set_weight_goal   the goal weight, or none          Body weight at "Change directly"
     set_progression   the rule a routine or one of its  Plans at "Change directly"
                       exercises follows
     create_programme  a block of weeks over the plan    Plans at "Change directly"

   Read tools, from the profile as it is:
     get_recovery            how recovered each muscle is, and when it is ready again
     get_training_summary    week by week: sessions, sets, time, and the streak

   The rules are the app's own (frontend/src/lib/assistant-write.js and the libs it calls), so
   what is saved here is what a screen of the app could have saved. */
import { z } from 'zod'
import { getState } from './state.js'
import { isoDate, customOf } from './tools.js'
import { writePlan } from './routine-tools.js'
import { muscleName, friendlyDuration } from './labels.js'
import { logWeighIn, setWeightGoal, setProgression, createProgramme, shiftDay, PROGRESSION_RULES, BODY_LIMITS, PROGRAMME_LIMITS } from '../../frontend/src/lib/assistant-write.js'
import { PCT_MIN, PCT_MAX, RPE_MIN, RPE_MAX, programmeStatus, currentSchedule, advanceOf } from '../../frontend/src/lib/programmes.js'
import { POLICY_DESC } from '../../frontend/src/lib/progression.js'
import { fatigueOf, strengthOf, LB_TO_KG } from '../../frontend/src/lib/recovery.js'
import { fatigueStateOf, fatigueRecoveryMs } from '../../frontend/src/lib/recovery-view.js'
import { activityStimuli } from '../../frontend/src/lib/activities.js'
import { MUSCLES } from '../../frontend/src/lib/muscles.js'
import { setsDone } from '../../frontend/src/lib/history.js'
import { statsS } from '../../frontend/src/lib/stats-exclude.js'
import { streakInfo } from '../../frontend/src/lib/streak.js'
import { scheduleModeOf } from '../../frontend/src/lib/rotation.js'

const p2 = n => String(n).padStart(2, '0')
const localIso = d => `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}`
const clockOf = d => `${p2(d.getHours())}:${p2(d.getMinutes())}`
const round1 = n => Math.round(n * 10) / 10
/**
 * The date and time where the person is. The profile says its time zone while reminders are
 * switched on (S.reminder.tz), and then this is exact. Without one all there is is this server's
 * own clock, which on a hosted server is another zone than theirs: `exact` is false, so no time
 * of day is guessed and a date one day ahead of the server's is still taken as theirs.
 */
export function personNow(S, now = new Date()) {
  // Only while reminders are on: the app keeps the zone current for those (store restampTz), and
  // leaves it where it was once they are switched off, which after a trip is another zone.
  const tz = S?.reminder?.on === true && typeof S.reminder.tz === 'string' ? S.reminder.tz : ''
  if (tz) {
    try {
      const parts = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(now).map(x => [x.type, x.value]))
      const today = `${parts.year}-${parts.month}-${parts.day}`
      if (/^\d{4}-\d{2}-\d{2}$/.test(today)) return { today, clock: `${parts.hour}:${parts.minute}`, exact: true, time_zone: tz }
    } catch { /* not a zone this runtime knows: fall through to the server's clock */ }
  }
  return { today: localIso(now), clock: clockOf(now), exact: false, time_zone: null }
}
/**
 * A weight given without a unit means the profile's unit as it was when the call was made. A save
 * that meets a conflict is built again on the newer document: had another device switched kg and
 * lb in between, the same number would be read in the other unit and stored as another weight.
 * So the unit of the first document read is the unit of every attempt.
 */
const pinUnit = (p, change) => {
  let unit = p.unit === 'kg' || p.unit === 'lb' ? p.unit : null
  return S => { unit ??= S?.unit === 'lb' ? 'lb' : 'kg'; return change(S, { ...p, unit }) }
}
const DATE_HELP = 'Pass the user\'s own date: this server may be in another time zone than they are, and unless the profile says its zone the date is required (the answer says so and nothing is saved).'
const noState = () => ({ error: 'no synced state yet: sign in at least once from a device so the openGym api can save a state file for this profile', unit: 'kg' })

/* ---------- write ---------- */

export const logBodyweightTool = {
  name: 'log_bodyweight',
  description: [
    'Log a weigh-in to the user\'s openGym body-weight log (it syncs to all their devices), e.g. "81.4 this morning".',
    'One call per weigh-in. Said twice it is stored once: the same day and time corrects that reading, and without a time the same weight on that day is that weigh-in again (`again: true`). A different weight without a time is a second reading of the day, unless you pass replace: true to correct the one that is there.',
    `${DATE_HELP} A time is only stored when you pass one, unless the profile says its time zone. Pass the time when the user has another weigh-in that day: one without a time is listed before the timed ones.`,
    'The weight is in `unit`, or the profile\'s unit when you leave it out: check get_bodyweight first if you are not sure which the user means.',
  ].join(' '),
  schema: {
    weight: z.number().positive().describe(`Body weight, ${BODY_LIMITS.minKg} to ${BODY_LIMITS.maxKg} kg (or the same in lb).`),
    unit: z.enum(['kg', 'lb']).optional().describe('The unit `weight` is given in; defaults to the profile\'s.'),
    date: isoDate().optional().describe('The day of the weigh-in where the user is, YYYY-MM-DD. Not in the future. Only a profile that says its time zone can leave it out.'),
    time: z.string().regex(/^\d{1,2}:\d{2}$/, 'must be HH:MM').optional().describe('Local time of the weigh-in where the user is, 24-hour HH:MM.'),
    replace: z.boolean().optional().describe('Correct a weigh-in instead of adding one ("it was 81, not 80"). Without time it replaces the one weigh-in entered that day; with several that day, pass the time of the one to correct.'),
    dry_run: z.boolean().optional(),
  },
  handler: async (p, { env = process.env, fetchImpl, now = new Date() } = {}) => writePlan({
    env, fetchImpl, dryRun: p.dry_run === true,
    change: (() => {
      // The reading a correction set out to correct on its first attempt. A save that meets a
      // conflict is built again on the newer document: if that reading is gone there, the
      // correction stops instead of adding a weigh-in the user had just deleted.
      let correcting = null
      return pinUnit(p, (S, input) => {
        const at = personNow(S, now)
        const r = logWeighIn(S, input, { today: at.today, clock: at.clock, exact: at.exact, now: now.getTime(), correcting })
        if (r.problems) return r
        correcting ??= r.corrected
        return { ...r, at, what: `weigh-in ${r.weighIn.date}` }
      })
    })(),
    view: (S, out) => ({ weigh_in: out.weighIn, again: out.again === true, goal: Number.isFinite(S.targetW) && S.targetW > 0 ? S.targetW : null, time_zone: out.at.time_zone }),
  }),
}

export const setWeightGoalTool = {
  name: 'set_weight_goal',
  description: 'Set the body weight the user is working toward (the goal line in their weight chart), or take it away with clear: true. Only when the user named the goal themselves. The answer says what the goal was before.',
  schema: {
    weight: z.number().positive().optional().describe(`The goal weight, ${BODY_LIMITS.minKg} to ${BODY_LIMITS.maxKg} kg (or the same in lb).`),
    unit: z.enum(['kg', 'lb']).optional().describe('The unit `weight` is given in; defaults to the profile\'s.'),
    clear: z.literal(true).optional().describe('Remove the goal. Not together with weight.'),
    dry_run: z.boolean().optional(),
  },
  handler: async (p, { env = process.env, fetchImpl } = {}) => {
    if (p.weight == null && p.clear !== true) return { saved: false, problems: [{ field: 'weight', problem: 'pass weight, or clear: true' }] }
    return writePlan({
      env, fetchImpl, dryRun: p.dry_run === true,
      change: pinUnit(p, (S, input) => { const r = setWeightGoal(S, input); return r.problems ? r : { ...r, what: r.goal == null ? 'weight goal cleared' : 'weight goal set' } }),
      view: (S, out) => ({ goal: out.goal, unit: out.unit, previous_goal: out.was }),
    })
  },
}

const RULE_HELP = Object.entries(POLICY_DESC || {}).map(([k, v]) => `${k}: ${v}`).join(' ')

export const setProgressionTool = {
  name: 'set_progression',
  description: [
    'Choose the progression rule a routine follows, or one exercise in it: how openGym raises the weight, reps or time from one session to the next.',
    'Without exercise_id or position the rule is the routine\'s, for its rep exercises. With one of them (from get_routine) it is that exercise\'s own and overrides the routine\'s. A routine can hold the same exercise twice, each with its own rule: then pass `position`, the number get_routine gives the slot, and nothing is changed without it. `default` takes an override away, so the level above decides again: the routine\'s rule for an exercise, the profile\'s for a routine.',
    'A hold takes `time` or `off`; cardio takes `off`. The answer lists the rule every exercise in the routine now follows and where it comes from.',
    RULE_HELP,
  ].filter(Boolean).join(' '),
  schema: {
    routine_id: z.string().min(1),
    rule: z.enum(PROGRESSION_RULES),
    exercise_id: z.string().min(1).optional().describe('One exercise in the routine; omit for the routine\'s own rule.'),
    position: z.number().int().min(1).optional().describe('The slot in the routine, as get_routine numbers its exercises from 1. Needed when the exercise is in the routine more than once; with exercise_id too, the two have to agree.'),
    expected_revision: z.number().int().min(0).optional().describe('From get_routine, when the user confirmed against what they saw.'),
    dry_run: z.boolean().optional(),
  },
  handler: async (p, { env = process.env, fetchImpl } = {}) => writePlan({
    env, fetchImpl, dryRun: p.dry_run === true, exact: p.expected_revision ?? null,
    change: S => { const r = setProgression(S, p.routine_id, p); return r.problems ? r : { ...r, what: `progression of ${p.routine_id}` } },
    view: (S, out) => ({ routine: out.routine, exercises: out.exercises }),
  }),
}

const targetSchema = z.object({
  exercise_id: z.string().min(1).describe('An exercise id from get_routine: it has to be in a routine the plan schedules.'),
  routine_id: z.string().min(1).optional().describe('Hold the target for this routine only; omit for the exercise wherever it is trained.'),
  pct_1rm: z.number().min(PCT_MIN).max(PCT_MAX).optional().describe(`Percent of the estimated one-rep max, ${PCT_MIN} to ${PCT_MAX}.`),
  rpe: z.number().min(RPE_MIN).max(RPE_MAX).optional().describe(`Target effort, RPE ${RPE_MIN} to ${RPE_MAX}.`),
})
const weekSchema = z.object({
  deload: z.boolean().optional().describe('A lighter week.'),
  rpe: z.number().min(RPE_MIN).max(RPE_MAX).optional().describe('Effort for everything this week without a target of its own.'),
  targets: z.array(targetSchema).max(PROGRAMME_LIMITS.maxTargets).optional(),
})

export const createProgrammeTool = {
  name: 'create_programme',
  description: [
    `Create a programme: the plan the user trains by now, run as a block of 1 to ${PROGRAMME_LIMITS.maxWeeks} weeks, each week with optional targets (a %1RM or an RPE per exercise, an RPE for the whole week, a deload week).`,
    'Its weeks are calendar weeks unless advance is "sessions": then a week ends once the sessions it asks for (each routine on its weekdays, or the loop once round) are done, on any days; or "sessions_each": the same, but every scheduled routine has to be done as often as the schedule asks for it, not just any of them. Only when the user asked for that.',
    'The programme takes the current schedule (get_week_plan), so set up the routines and their weekdays first. `weeks` is a number for plain weeks, or one object per week.',
    `With start: true it starts and its schedule becomes the plan; a programme already running is ended first. Without it the programme is saved for the user to start in the app. It starts today: pass start_date with the user\'s own date, which is required unless the profile says its time zone. A programme cannot be backdated.`,
    'Call with dry_run: true first, show the weeks, and save once the user agrees. get_programme reads it back.',
  ].join(' '),
  schema: {
    name: z.string().min(1).max(PROGRAMME_LIMITS.maxName),
    weeks: z.union([z.number().int().min(1).max(PROGRAMME_LIMITS.maxWeeks), z.array(weekSchema).min(1).max(PROGRAMME_LIMITS.maxWeeks)]),
    advance: z.enum(['calendar', 'sessions', 'sessions_each']).optional().describe('How its weeks move on: calendar (the default), sessions (any of the sessions it asks for) or sessions_each (each scheduled routine).'),
    start: z.boolean().optional().describe('Start it. Only when the user asked to start it.'),
    start_date: isoDate().optional().describe('With start: true, today\'s date where the user is, YYYY-MM-DD, for when this server is in another time zone. A programme is not backdated or scheduled ahead.'),
    dry_run: z.boolean().optional(),
  },
  handler: async (p, { env = process.env, fetchImpl, now = new Date() } = {}) => writePlan({
    env, fetchImpl, dryRun: p.dry_run === true,
    change: S => {
      const at = personNow(S, now)
      const r = createProgramme(S, p, { today: at.today, exact: at.exact, now: now.getTime() })
      return r.problems ? r : { ...r, at, what: `new programme ${r.programme.id}` }
    },
    view: (S, out) => {
      // As of the person's today. That is the start date: a programme starts today, and where their
      // zone is not known the start date is the day they gave, while this server's may be a day off
      // and across a week boundary, which would report week two of a block that has just begun.
      const st = out.started ? programmeStatus(S, out.at.exact ? out.at.today : out.startedOn) : null
      return {
        programme: {
          id: out.programme.id, name: out.programme.name, weeks: out.programme.weeks.length, advance: advanceOf(out.programme),
          schedule: out.programme.sequence ? { kind: 'rotation', sequence: out.programme.sequence } : { kind: 'weekdays', days: out.programme.days },
          week_plan: out.programme.weeks.map((w, i) => ({ week: i + 1, deload: w.deload === true, rpe: w.rpe ?? null, targets: Object.keys(w.t || {}).length })),
        },
        started: out.started === true,
        ...(st ? { running: { week: st.week, weeks: st.weeks, started_on: st.run.startedOn, done: st.done === true, ...(st.sessions ? { sessions_done: st.sessions.done, sessions_per_week: st.sessions.of } : {}) } } : {}),
        time_zone: out.at.time_zone,
      }
    },
  }),
}

/* ---------- read ---------- */

// The body-mass part of a bodyweight exercise's load, as views/Stats.jsx reads it: the last weigh-in, in kg.
function profileBodyweightKg(S) {
  const last = (S.bodyweight || []).slice().sort((a, b) => String(a.d).localeCompare(String(b.d))).at(-1)
  if (!last || !(last.w > 0)) return null
  return S.unit === 'lb' ? last.w * LB_TO_KG : last.w
}
// A custom exercise's muscles are on the exercise, not in the catalogue: attach it, as muscle_balance does.
const withCustoms = (S, workouts) => workouts.map(w => ({
  ...w,
  entries: (w.entries || []).map(e => { const c = e.exercise ? null : customOf(e.id, S); return c ? { ...e, exercise: c } : e }),
}))

export const getRecoveryTool = {
  name: 'get_recovery',
  description: 'How recovered each muscle is right now, from the sets the user logged: the same model the app\'s recovery map draws. Each muscle is `ready`, `recovering` or `fatigued`, with a fatigue value from 0 to 1 and, while it is not ready, about when it will be. `retained` is how much of its trained strength a muscle keeps: 1 for two weeks after it was last trained, then fading toward 0.5. An estimate from logged training, not a measurement: sleep, stress and soreness are not in it. Useful for "what should I train today?" and "is it too soon to train legs again?".',
  schema: {},
  handler: (_p, { now = Date.now() } = {}) => {
    const S = getState()
    if (!S) return noState()
    const workouts = withCustoms(S, S.workouts || [])
    const opts = { bodyweightKg: profileBodyweightKg(S), unit: S.unit }
    const fatigue = fatigueOf(workouts, now, { ...opts, activities: activityStimuli(S, now) })
    const strength = strengthOf(workouts, now, opts)
    const muscles = MUSCLES.map(slug => {
      const value = fatigue[slug] || 0
      const { toReadyMs } = fatigueRecoveryMs(value, slug)
      return {
        slug, name: muscleName(slug), state: fatigueStateOf(value), fatigue: Math.round(value * 100) / 100,
        ready_in: toReadyMs > 0 ? friendlyDuration(toReadyMs) : null,
        ready_at: toReadyMs > 0 ? new Date(now + toReadyMs).toISOString() : null,
        retained: Math.round((strength[slug] ?? 0) * 100) / 100,
      }
    })
    const names = state => muscles.filter(m => m.state === state).map(m => m.name)
    return {
      as_of: new Date(now).toISOString(),
      workouts_logged: (S.workouts || []).length,
      fatigued: names('fatigued'), recovering: names('recovering'), ready: names('ready'),
      detrained: muscles.filter(m => m.retained < 1).map(m => m.name),
      muscles,
    }
  },
}

export const getTrainingSummaryTool = {
  name: 'get_training_summary',
  description: 'The user\'s training week by week: for each of the last `weeks` weeks (7 days ending today, newest first; `today_from` says how today was told) the number of sessions, sets done, time trained and the days trained, with averages over the period, how many weekdays the plan trains on (null for a rotation, when none is planned, or when the plan was not granted) and the weekly streak (weeks in a row with a workout, the best run, freezes banked). Useful for "how consistent have I been?" and "am I doing more or less than last month?". For what was trained use muscle_balance, for one session get_workout.',
  schema: {
    weeks: z.number().int().min(1).max(26).optional().describe('How many weeks back, 1 to 26. Defaults to 8.'),
    today: isoDate().optional().describe('The user\'s own date today, YYYY-MM-DD, when you know it: the weeks end on it. Leave it out for a profile that says its time zone. `today_from` in the answer says which date was used.'),
  },
  handler: ({ weeks = 8, today: asked = null } = {}, { now = new Date() } = {}) => {
    const S = getState()
    if (!S) return noState()
    // The person's today when the profile says their zone, and each workout by the calendar date it
    // was logged under: a session is in the week its own date is in, wherever this server is.
    const at = personNow(S, now)
    // Without their zone, a workout logged under the day after this server's is the proof that
    // the person is a day ahead: the weeks end on that day, so today's session is in this week.
    const ahead = at.exact ? null : (S.workouts || []).map(w => w?.d).filter(d => d === shiftDay(at.today, 1))[0] || null
    // A date the caller gives is the person's own word for today and wins over that inference (a
    // workout imported from a zone ahead is dated tomorrow too). It has to be a day this server's
    // date could be for someone somewhere: its own, the day before or the day after.
    if (asked != null && (at.exact ? asked !== at.today : asked < shiftDay(at.today, -1) || asked > shiftDay(at.today, 1))) {
      return { error: at.exact ? `today is ${at.today} in the profile's time zone (${at.time_zone}): leave \`today\` out` : `\`today\` has to be the user's date now, within a day of this server's ${at.today}`, today: at.today }
    }
    const today = asked || ahead || at.today
    const rows = Array.from({ length: weeks }, (_, i) => {
      const from = shiftDay(today, -(i * 7 + 6)), to = shiftDay(today, -(i * 7))
      const inWeek = ws => (ws || []).filter(w => typeof w?.d === 'string' && w.d >= from && w.d <= to)
      const mine = inWeek(S.workouts)
      const ms = mine.reduce((sum, w) => sum + (w.end && w.start && w.end > w.start ? w.end - w.start : 0), 0)
      return {
        from, to,
        sessions: mine.length,
        // Sets done is a total: an exercise left out of statistics (R10) is not in it. Sessions,
      // minutes, days and the streak count the workout, so they read the log as it is.
      sets_done: inWeek(statsS(S).workouts).reduce((sum, w) => sum + (setsDone(w) || 0), 0),
        minutes: Math.round(ms / 60000),
        days_trained: [...new Set(mine.map(w => w.d))].sort(),
      }
    })
    const total = key => rows.reduce((sum, r) => sum + r[key], 0)
    const streak = streakInfo(S, today)
    // What the profile trains by now (lib/programmes.js currentSchedule): a rotation leaves the weekday
    // grid as it was, dormant, so its days are not the plan. Null when nothing is planned, or the plan
    // is not this connection's to see: a reader without it gets an empty one, and the two look alike here.
    const sched = currentSchedule(S)
    // Rotation chosen but no loop built yet is still rotation mode (lib/rotation.js scheduleModeOf):
    // currentSchedule falls back to the weekday grid there, for a programme to copy, not as the plan.
    const rotation = Array.isArray(sched.sequence) || scheduleModeOf(S) === 'rotation'
    const days = rotation ? 0 : Object.values(sched.days || {}).filter(v => [].concat(v ?? []).some(x => x != null && x !== '')).length
    const planned = days || null
    // The streak excuses a week with a sick, travel or injury note (api/coach/core/streak.js). Those
    // notes are their own grant: without them the walk cannot see an excused week and may count shorter.
    const notesSeen = S.dayNotes && typeof S.dayNotes === 'object' && Object.keys(S.dayNotes).length > 0
    const last = (S.workouts || []).map(w => w.d).filter(Boolean).sort().at(-1) || null
    return {
      today, today_from: at.exact ? 'profile time zone' : asked ? 'given' : ahead ? 'latest workout date' : 'server date', weeks,
      totals: { sessions: total('sessions'), sets_done: total('sets_done'), minutes: total('minutes') },
      per_week_average: { sessions: round1(total('sessions') / weeks), sets_done: round1(total('sets_done') / weeks), minutes: Math.round(total('minutes') / weeks) },
      weeks_trained: rows.filter(r => r.sessions > 0).length,
      schedule: rotation ? 'rotation' : planned ? 'weekdays' : null,
      planned_training_days_per_week: planned,
      last_workout: last,
      streak: {
        weeks: streak.current, best: streak.best, freezes: streak.freezes, this_week_done: streak.thisWeekDone === true,
        ...(notesSeen ? {} : { caveat: 'No day notes were readable (none written, or Notes not granted): a week excused by a sick, travel or injury note would count as missed here, so the app may show a longer streak.' }),
      },
      by_week: rows,
    }
  },
}

export const ASSISTANT_WRITE_TOOLS = [logBodyweightTool, setWeightGoalTool, setProgressionTool, createProgrammeTool]
export const ASSISTANT_READ_TOOLS = [getRecoveryTool, getTrainingSummaryTool]
export const ASSISTANT_TOOLS = [...ASSISTANT_READ_TOOLS, ...ASSISTANT_WRITE_TOOLS]
