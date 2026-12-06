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
import { logWeighIn, setWeightGoal, setProgression, createProgramme, PROGRESSION_RULES, BODY_LIMITS, PROGRAMME_LIMITS } from '../../frontend/src/lib/assistant-write.js'
import { PCT_MIN, PCT_MAX, RPE_MIN, RPE_MAX, programmeStatus } from '../../frontend/src/lib/programmes.js'
import { POLICY_DESC } from '../../frontend/src/lib/progression.js'
import { fatigueOf, strengthOf, LB_TO_KG } from '../../frontend/src/lib/recovery.js'
import { fatigueStateOf, fatigueRecoveryMs } from '../../frontend/src/lib/recovery-view.js'
import { activityStimuli } from '../../frontend/src/lib/activities.js'
import { MUSCLES } from '../../frontend/src/lib/muscles.js'
import { workoutAt, setsDone } from '../../frontend/src/lib/history.js'
import { streakInfo } from '../../frontend/src/lib/streak.js'

const p2 = n => String(n).padStart(2, '0')
const localIso = d => `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}`
const clockOf = d => `${p2(d.getHours())}:${p2(d.getMinutes())}`
const round1 = n => Math.round(n * 10) / 10
const noState = () => ({ error: 'no synced state yet: sign in at least once from a device so the openGym api can save a state file for this profile', unit: 'kg' })

/* ---------- write ---------- */

export const logBodyweightTool = {
  name: 'log_bodyweight',
  description: [
    'Log a weigh-in to the user\'s openGym body-weight log (it syncs to all their devices), e.g. "81.4 this morning".',
    'One call per weigh-in. Without `date` it is today; without `time` it is now for today and unknown for an earlier day. Saying the same day and time again corrects that weigh-in instead of adding a second one.',
    'The weight is in `unit`, or the profile\'s unit when you leave it out: check get_bodyweight first if you are not sure which the user means.',
  ].join(' '),
  schema: {
    weight: z.number().positive().describe(`Body weight, ${BODY_LIMITS.minKg} to ${BODY_LIMITS.maxKg} kg (or the same in lb).`),
    unit: z.enum(['kg', 'lb']).optional().describe('The unit `weight` is given in; defaults to the profile\'s.'),
    date: isoDate().optional().describe('The day of the weigh-in, YYYY-MM-DD. Defaults to today; not in the future.'),
    time: z.string().regex(/^\d{1,2}:\d{2}$/, 'must be HH:MM').optional().describe('Local time of the weigh-in, 24-hour HH:MM.'),
    dry_run: z.boolean().optional(),
  },
  handler: async (p, { env = process.env, fetchImpl, now = new Date() } = {}) => writePlan({
    env, fetchImpl, dryRun: p.dry_run === true,
    change: S => {
      const r = logWeighIn(S, p, { today: localIso(now), clock: clockOf(now), now: now.getTime() })
      return r.problems ? r : { ...r, what: `weigh-in ${r.weighIn.date}` }
    },
    view: (S, out) => ({ weigh_in: out.weighIn, goal: Number.isFinite(S.targetW) && S.targetW > 0 ? S.targetW : null }),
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
      change: S => { const r = setWeightGoal(S, p); return r.problems ? r : { ...r, what: r.goal == null ? 'weight goal cleared' : 'weight goal set' } },
      view: (S, out) => ({ goal: out.goal, unit: out.unit, previous_goal: out.was }),
    })
  },
}

const RULE_HELP = Object.entries(POLICY_DESC || {}).map(([k, v]) => `${k}: ${v}`).join(' ')

export const setProgressionTool = {
  name: 'set_progression',
  description: [
    'Choose the progression rule a routine follows, or one exercise in it: how openGym raises the weight, reps or time from one session to the next.',
    'Without exercise_id the rule is the routine\'s, for its rep exercises. With exercise_id (from get_routine) it is that exercise\'s own and overrides the routine\'s. `default` takes an override away, so the level above decides again: the routine\'s rule for an exercise, the profile\'s for a routine.',
    'A hold takes `time` or `off`; cardio takes `off`. The answer lists the rule every exercise in the routine now follows and where it comes from.',
    RULE_HELP,
  ].filter(Boolean).join(' '),
  schema: {
    routine_id: z.string().min(1),
    rule: z.enum(PROGRESSION_RULES),
    exercise_id: z.string().min(1).optional().describe('One exercise in the routine; omit for the routine\'s own rule.'),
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
    `Create a programme: the plan the user trains by now, run as a block of 1 to ${PROGRAMME_LIMITS.maxWeeks} calendar weeks, each week with optional targets (a %1RM or an RPE per exercise, an RPE for the whole week, a deload week).`,
    'The programme takes the current schedule (get_week_plan), so set up the routines and their weekdays first. `weeks` is a number for plain weeks, or one object per week.',
    'With start: true it starts today and its schedule becomes the plan; a programme already running is ended first. Without it the programme is saved for the user to start in the app.',
    'Call with dry_run: true first, show the weeks, and save once the user agrees. get_programme reads it back.',
  ].join(' '),
  schema: {
    name: z.string().min(1).max(PROGRAMME_LIMITS.maxName),
    weeks: z.union([z.number().int().min(1).max(PROGRAMME_LIMITS.maxWeeks), z.array(weekSchema).min(1).max(PROGRAMME_LIMITS.maxWeeks)]),
    start: z.boolean().optional().describe('Start it today. Only when the user asked to start it.'),
    dry_run: z.boolean().optional(),
  },
  handler: async (p, { env = process.env, fetchImpl, now = new Date() } = {}) => writePlan({
    env, fetchImpl, dryRun: p.dry_run === true,
    change: S => { const r = createProgramme(S, p, { today: localIso(now), now: now.getTime() }); return r.problems ? r : { ...r, what: `new programme ${r.programme.id}` } },
    view: (S, out) => {
      const st = out.started ? programmeStatus(S, localIso(now)) : null
      return {
        programme: {
          id: out.programme.id, name: out.programme.name, weeks: out.programme.weeks.length,
          schedule: out.programme.sequence ? { kind: 'rotation', sequence: out.programme.sequence } : { kind: 'weekdays', days: out.programme.days },
          week_plan: out.programme.weeks.map((w, i) => ({ week: i + 1, deload: w.deload === true, rpe: w.rpe ?? null, targets: Object.keys(w.t || {}).length })),
        },
        started: out.started === true,
        ...(st ? { running: { week: st.week, weeks: st.weeks, started_on: st.run.startedOn } } : {}),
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
  description: 'The user\'s training week by week: for each of the last `weeks` weeks (7 days ending today, newest first) the number of sessions, sets done, time trained and the days trained, with averages over the period, the weekdays the plan trains on (null when none is planned or the plan was not granted) and the weekly streak (weeks in a row with a workout, the best run, freezes banked). Useful for "how consistent have I been?" and "am I doing more or less than last month?". For what was trained use muscle_balance, for one session get_workout.',
  schema: {
    weeks: z.number().int().min(1).max(26).optional().describe('How many weeks back, 1 to 26. Defaults to 8.'),
  },
  handler: ({ weeks = 8 } = {}, { now = new Date() } = {}) => {
    const S = getState()
    if (!S) return noState()
    const today = localIso(now)
    // Whole local days: week 1 is the 7 dates ending today, week 2 the 7 before, and so on.
    const dayStart = back => new Date(now.getFullYear(), now.getMonth(), now.getDate() - back).getTime()
    const rows = Array.from({ length: weeks }, (_, i) => {
      const from = dayStart(i * 7 + 6), to = dayStart(i * 7 - 1)
      const mine = (S.workouts || []).filter(w => { const at = workoutAt(w); return at >= from && at < to })
      const ms = mine.reduce((sum, w) => sum + (w.end && w.start && w.end > w.start ? w.end - w.start : 0), 0)
      return {
        from: localIso(new Date(from)), to: localIso(new Date(to - 1)),
        sessions: mine.length,
        sets_done: mine.reduce((sum, w) => sum + (setsDone(w) || 0), 0),
        minutes: Math.round(ms / 60000),
        days_trained: [...new Set(mine.map(w => w.d).filter(Boolean))].sort(),
      }
    })
    const total = key => rows.reduce((sum, r) => sum + r[key], 0)
    const streak = streakInfo(S, today)
    // Null when no weekday is planned, or the plan is not this connection's to see: a reader without
    // the plan gets an empty one, and the two cannot be told apart here.
    const days = Object.values(S.week && typeof S.week === 'object' ? S.week : {}).filter(v => [].concat(v ?? []).some(x => x != null && x !== '')).length
    const planned = days || null
    const last = (S.workouts || []).map(w => w.d).filter(Boolean).sort().at(-1) || null
    return {
      today, weeks,
      totals: { sessions: total('sessions'), sets_done: total('sets_done'), minutes: total('minutes') },
      per_week_average: { sessions: round1(total('sessions') / weeks), sets_done: round1(total('sets_done') / weeks), minutes: Math.round(total('minutes') / weeks) },
      weeks_trained: rows.filter(r => r.sessions > 0).length,
      planned_training_days_per_week: planned,
      last_workout: last,
      streak: { weeks: streak.current, best: streak.best, freezes: streak.freezes, this_week_done: streak.thisWeekDone === true },
      by_week: rows,
    }
  },
}

export const ASSISTANT_WRITE_TOOLS = [logBodyweightTool, setWeightGoalTool, setProgressionTool, createProgrammeTool]
export const ASSISTANT_READ_TOOLS = [getRecoveryTool, getTrainingSummaryTool]
export const ASSISTANT_TOOLS = [...ASSISTANT_READ_TOOLS, ...ASSISTANT_WRITE_TOOLS]
