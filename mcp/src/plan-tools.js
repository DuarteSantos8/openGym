/* The calendar through the MCP (#116). set_coach_week writes the floating coach week (`S.queue`,
   frontend lib/queue.ts) the way an API planner does (docs/API_TOKENS.md, #566): the week's
   sessions in order, done on whatever days the user trains. set_day_plan changes one date as the
   day sheet does (lib/history dayPickFor, lib/day-pick.ts setDayPick), in any schedule mode.
   set_week_plan sets weekdays of the weekly plan as Plan's weekday sheet does, in fixed-week mode
   only. They save through the api like the routine tools (writePlan), with a paired session or a
   scoped token that holds Plans at "Change directly"; get_week_plan's `revision` is what
   expected_revision takes. */
import { z } from 'zod'
import { isoDate, getWeekPlan, HISTORY_NOT_READABLE, scopeReads } from './tools.js'
import { localUid, withProfile, currentProfile } from './state.js'
import { writePlan } from './routine-tools.js'
import { queueOf, queueRemaining } from '../../frontend/src/lib/queue.ts'
import { setDayPick, dayPick, dayPicks } from '../../frontend/src/lib/day-pick.ts'
import { dayPickFor, weeklyRoutineIds, effectiveRoutineIds, dayOverridden } from '../../frontend/src/lib/history.ts'
import { dayEditedIds } from '../../frontend/src/lib/day-edit.ts'
import { scheduleModeOf, stopPass } from '../../frontend/src/lib/rotation.js'
import { programmeStatus } from '../../frontend/src/lib/programmes.js'
import { WEEKDAYS } from '../../frontend/src/lib/routine-write.ts'

const localIso = d => d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0')
const plusDays = (iso, n) => { const d = new Date(iso + 'T12:00:00'); d.setDate(d.getDate() + n); return localIso(d) }
const isMap = v => !!v && typeof v === 'object' && !Array.isArray(v)
const list = v => (Array.isArray(v) ? v : [])
// A week of sessions; past two a day it is something else.
export const COACH_WEEK_MAX = 14
// How long a written week may wait before it starts (Home shows it as waiting).
const WAIT_DAYS = 28
const LABEL_MAX = 40
const REREAD = ['the plan', 'get_week_plan']
// A date planned further ahead than a year is a slip of the year.
const AHEAD_DAYS = 366
const nameOf = (S, id) => list(S.routines).find(r => r && r.id === id)?.name ?? null
// A routine given twice is refused the same way in all three calendar tools.
const REPEATED = 'a routine id is given twice: give each routine once'
const repeated = ids => new Set(ids).size !== ids.length
// A key the change emptied goes back as its empty value, never left out: the server keeps a key a
// writer leaves out (api/tokens.js mergeScoped, api/sync-stamps.js keepUnknown), and a stale
// dayPlanIds list counts again once its first id is the date's dayPlan again (lib/day-pick.ts).
function keepCleared(had, S, keys) {
  for (const k of keys) if (had.has(k) && !(k in S)) S[k] = {}
}

// What the library's readers need, whatever the token may read: a plans-only token gets no
// workouts, and the coach week's done rule walks them (an unknown history reads as nothing done).
export const readable = S => ({ ...S, routines: list(S.routines), workouts: list(S.workouts), week: isMap(S.week) ? S.week : {}, dayPlan: isMap(S.dayPlan) ? S.dayPlan : {} })
export const unknownIds = (S, ids) => ids.filter(id => !list(S.routines).some(r => r && r.id === id))
export const problem = (field, text) => ({ problems: [{ field, problem: text }] })
// Whether the history is there to read: the document holds it and the token may read it (a read
// can fill in an empty list, state.js, so the scopes tell too).
export const historyReadable = S => Array.isArray(S.workouts) && scopeReads('workouts')
// Said in every plan tool's answer when the token reads no workouts, as get_week_plan says it.
export const historyOf = S => (historyReadable(S) ? {} : HISTORY_NOT_READABLE)

// The plan as get_week_plan reads it, from the document just built.
export function weekView(S) {
  const p = currentProfile()
  const v = withProfile({ ...(p || {}), state: readable(S), user: p?.user || { id: localUid() || 'profile', name: '' } }, () => getWeekPlan.handler({}))
  return {
    coach_week: v.coach_week,
    days: v.days,
    weekdays: v.weekdays.map(w => ({ weekday: w.weekday, weekday_name: w.weekday_name, routine_ids: w.routine_ids, routine_names: w.routine_names })),
  }
}

/**
 * The coach week `p` describes, into `S` (mutated), or { problems }. `now` is the call's clock and
 * `today` its date, the same on a retry.
 */
export function setCoachWeek(S, p, now, today) {
  const R = readable(S)
  const cur = queueOf(R)
  // The old week's pins dated today or later go with it, as the app's stopPass and startNewPass
  // sweep them (lib/rotation.js): left behind, they read as plain overrides of those dates. The
  // sweep takes any date holding one of the week's routines, a day the user set by hand included,
  // so what it took is returned (`cleared`) for the assistant to show.
  const drop = () => {
    const had = new Set(Object.keys(S))
    const before = dayPicks(S).filter(([iso]) => iso >= today)
    stopPass(S, today)
    keepCleared(had, S, ['dayPlan', 'dayPlanIds'])
    return before.map(([date, ids]) => {
      const gone = ids.filter(id => !dayPick(S, date).includes(id))
      return { date, routine_ids: gone, routine_names: gone.map(id => nameOf(S, id)) }
    }).filter(c => c.routine_ids.length).sort((a, b) => (a.date < b.date ? -1 : 1))
  }
  if (p.end === true) {
    const extra = ['sessions', 'starts_on', 'label'].filter(k => p[k] !== undefined)
    if (extra.length) return problem('end', `end takes no ${extra.join(', ')}: end the running week, or write a new one without end`)
    if (!cur) return problem('end', 'no coach week is running')
    if (cur.rotationId && p.replace !== true) return problem('replace', 'The user\'s own rotation is running. Nothing was changed: ending it stops the rotation until they start it again in the app, so call again with end: true and replace: true once they agree.')
    const cleared = drop()
    return { ended: { label: cur.label || '', rotation: !!cur.rotationId, cleared }, what: 'coach week ended' }
  }
  const ids = list(p.sessions)
  if (!ids.length) return problem('sessions', 'the week\'s sessions: routine ids from list_routines, in the order they are done')
  if (repeated(ids)) return problem('sessions', REPEATED)
  const missing = unknownIds(R, ids)
  if (missing.length) return problem('sessions', `no routine with id ${missing.join(', ')}: use the ids list_routines gives`)
  const startsOn = p.starts_on || today
  if (startsOn < today) return problem('starts_on', 'not in the past')
  if (startsOn > plusDays(today, WAIT_DAYS)) return problem('starts_on', `at most ${WAIT_DAYS} days ahead`)
  const left = cur ? queueRemaining(R, today) : []
  if (cur && (cur.rotationId || left.length) && p.replace !== true) {
    // Without the history every session reads as not done: no count it cannot know.
    const todo = historyReadable(S) ? `has ${left.length} session(s) still to do` : 'may have sessions still to do (this token cannot see workouts)'
    const what = cur.rotationId ? 'The user\'s own rotation is running' : `The coach week${cur.label ? ` "${cur.label}"` : ''} ${todo}`
    return problem('replace', `${what}. Nothing was changed: show the user what it has left (get_week_plan), and call again with replace: true once they agree to replace it.`)
  }
  const cleared = cur ? drop() : []
  // A session is done by a workout started from `since` on (lib/queue.ts, DONE RULE): a week that
  // starts later counts from the start of its first day, so training before it is not one of its sessions.
  const since = Math.max(now, new Date(startsOn + 'T00:00:00').getTime())
  // A week from today starts now, so a workout logged earlier today under a session's name is not
  // one of its sessions (`strict`, as the app's startNewPass). A later start keeps the name clause:
  // the server's midnight need not be the user's. startNewPass also counts a live workout on one of
  // the pass's routines, started before now, from its start (S.active). This cannot: the server
  // never stores `active` (api/server.js commitState drops it), so no read here ever holds one,
  // and a workout under way when the week is written does not count for it.
  S.queue = { ids: [...ids], since, startsOn, label: String(p.label ?? '').trim(), ...(startsOn === today ? { strict: true } : {}) }
  // Without the history every session reads as not done, so no count is given (as in the refusal above).
  const leftOf = historyReadable(S) ? { sessions_left: left.length } : {}
  return { replaced: cur ? { label: cur.label || '', rotation: !!cur.rotationId, ...leftOf, cleared } : null, what: `coach week from ${startsOn} (${ids.length} sessions)` }
}

export const setCoachWeekTool = {
  name: 'set_coach_week',
  description: [
    'Write the user\'s coach week: the week\'s sessions as an ordered list of routine ids (list_routines). openGym runs them in order on whatever days the user trains: the first one not done is the session of the next day they train, and the user can still move a session to a date in the app. This is the way to plan a week around a life that moves (shifts, travel, a sport on fixed evenings).',
    'Their own weekly plan stays beside it: routines they planned on a weekday ride along with the session.',
    'A week can start later (starts_on, up to 28 days ahead): it waits, and Home shows it as next week.',
    'A running coach week with sessions left, or the user\'s own rotation, is only replaced with replace: true, after the user agrees. end: true ends the running week (the user\'s own rotation only with replace: true too); its sessions pinned to dates ahead are cleared with it.',
    'That sweep clears today or later any date holding one of the old week\'s routines, a day the user set by hand included: show the user the dates in `cleared` (in `ended` or `replaced`) before they agree.',
    'Read get_week_plan first and pass its revision as expected_revision; call with dry_run: true, show the user the week, and save once they agree.',
  ].join(' '),
  schema: {
    sessions: z.array(z.string().min(1)).max(COACH_WEEK_MAX).optional().describe(`The week's sessions, routine ids in the order they are done, at most ${COACH_WEEK_MAX}, each once.`),
    label: z.string().max(LABEL_MAX).optional().describe('A short title for the week, shown on Home\'s progress row (e.g. "Base W1").'),
    starts_on: isoDate().optional().describe('YYYY-MM-DD the week starts; defaults to today. Not in the past, at most 28 days ahead.'),
    replace: z.boolean().optional().describe('Replace a running coach week that has sessions left, or the user\'s own rotation; with end, end the user\'s own rotation. Only after the user agrees.'),
    end: z.boolean().optional().describe('End the running coach week instead (no sessions, starts_on or label with it).'),
    expected_revision: z.number().int().min(0).optional().describe('The revision get_week_plan read: if the profile moved since, nothing is saved and you get a conflict to read again.'),
    dry_run: z.boolean().optional(),
  },
  handler: async (p, { env = process.env, fetchImpl } = {}) => {
    const now = Date.now(), today = localIso(new Date(now))
    return writePlan({
      env, fetchImpl, dryRun: p.dry_run === true, exact: p.expected_revision ?? null, reread: REREAD,
      change: S => setCoachWeek(S, p, now, today),
      view: (S, out) => ({ ...weekView(S), ...(out.replaced ? { replaced: out.replaced } : {}), ...(out.ended ? { ended: out.ended } : {}), ...historyOf(S) }),
    })
  },
}

/** One date's plan `p.plan` into `S` (mutated), as the day sheet stores it, or { problems }. */
export function setDayPlan(S, p, today) {
  const iso = p.date
  if (iso < today) return problem('date', 'a past day: its plan changes nothing now. Log what was done instead (log_workout, log_activity).')
  if (iso > plusDays(today, AHEAD_DAYS)) return problem('date', 'at most a year ahead')
  let pick
  if (p.plan === 'rest') pick = 'rest'
  else if (p.plan === 'clear') pick = null
  else {
    const ids = list(p.plan)
    if (!ids.length) return problem('plan', 'routine ids from list_routines, "rest" or "clear"')
    if (repeated(ids)) return problem('plan', REPEATED)
    const missing = unknownIds(S, ids)
    if (missing.length) return problem('plan', `no routine with id ${missing.join(', ')}: use the ids list_routines gives`)
    // Without the history a coach week's done sessions read as not done, so the plan dayPickFor
    // compares against can be the wrong one: store the routines as given.
    pick = !historyReadable(S) && queueOf(readable(S)) ? ids : dayPickFor(readable(S), iso, ids, today)
  }
  const had = new Set(Object.keys(S))
  setDayPick(S, iso, pick)
  keepCleared(had, S, ['dayPlanIds'])
  return { date: iso, what: `day ${iso}` }
}

const dayView = (S, iso, today) => {
  const R = readable(S)
  const ids = effectiveRoutineIds(R, iso, today)
  const edited = dayEditedIds(R, iso).filter(id => ids.includes(id))
  return {
    day: {
      date: iso, routine_ids: ids, routine_names: ids.map(id => nameOf(R, id)), rest: !ids.length,
      changed_for_this_day: dayOverridden(R, iso, today),
      weekly_plan: weeklyRoutineIds(R, iso, today).map(id => nameOf(R, id)),
      // Routines whose exercises the user changed for this date only ("Edit for this day",
      // lib/day-edit.ts), as get_week_plan's edited_for_day: they start that day as edited.
      ...(edited.length ? { edited_for_day: edited } : {}),
    },
    ...historyOf(S),
  }
}

export const setDayPlanTool = {
  name: 'set_day_plan',
  description: [
    'Change what one date holds, as the app\'s day sheet does, whatever the schedule (weekly plan, coach week or rotation): routine ids (list_routines) to train that day, several for a combined day; "rest" for a rest day; "clear" to go back to the plan.',
    'Giving the routines the plan already has for that day clears the change, except under a coach week with a token that cannot read workouts: it cannot tell which sessions are done, so the routines given are stored for that date. A coach-week session given a date is pinned to it: the week then runs its other sessions on the other days.',
    'Today or later, at most a year ahead. Read get_week_plan first and pass its revision as expected_revision; dry_run: true shows the day without saving.',
  ].join(' '),
  schema: {
    date: isoDate().describe('YYYY-MM-DD of the day to change: today or later.'),
    plan: z.union([z.enum(['rest', 'clear']), z.array(z.string().min(1)).min(1)]).describe('Routine ids for that day, each once, in the order they are done; "rest"; or "clear" to go back to the plan.'),
    expected_revision: z.number().int().min(0).optional().describe('The revision get_week_plan read: if the profile moved since, nothing is saved and you get a conflict to read again.'),
    dry_run: z.boolean().optional(),
  },
  handler: async (p, { env = process.env, fetchImpl } = {}) => {
    const today = localIso(new Date())
    return writePlan({
      env, fetchImpl, dryRun: p.dry_run === true, exact: p.expected_revision ?? null, reread: REREAD,
      change: S => setDayPlan(S, p, today),
      view: (S, out) => dayView(S, out.date, today),
    })
  },
}

/** Weekdays of the weekly plan into `S` (mutated), as Plan's weekday sheet stores them, or { problems }. */
export function setWeekPlan(S, p, today) {
  const R = readable(S)
  if (scheduleModeOf(R) === 'rotation') {
    // A planner's week that is through still holds the schedule until it is ended.
    const cur = queueOf(R)
    const through = cur && !cur.rotationId && historyReadable(S) && !queueRemaining(R, today).length
    // Ending a week keeps the profile's "How you train" choice (stopPass): with Rotation chosen,
    // the weekly plan is back in charge only once the user picks Use Fixed Week in Plan.
    const after = R?.scheduleMode === 'rotation' ? ' ends it; the weekly plan is back in charge once the user also picks Use Fixed Week in Plan.' : ' puts the weekly plan back in charge.'
    return problem('days', 'This profile trains by a coach week or a rotation, which has no weekdays, so nothing was changed. Change the week with set_coach_week, or one date with set_day_plan.' + (through ? ' The coach week is finished: set_coach_week with end: true, once the user agrees,' + after : ''))
  }
  const given = isMap(p.days) ? p.days : {}
  // A misspelt weekday is refused with the rest of the call: saving the others would look done.
  const odd = Object.keys(given).find(d => !WEEKDAYS.includes(d))
  if (odd !== undefined) return problem(`days.${odd}`, `not a weekday: use ${WEEKDAYS.join(', ')}`)
  const days = Object.entries(given).filter(([, v]) => v !== undefined)
  if (!days.length) return problem('days', 'at least one weekday: a list of routine ids, or "rest"')
  for (const [d, v] of days) {
    if (v === 'rest') continue
    if (repeated(list(v))) return problem(`days.${d}`, REPEATED)
    const missing = unknownIds(R, list(v))
    if (missing.length) return problem(`days.${d}`, `no routine with id ${missing.join(', ')}: use the ids list_routines gives`)
  }
  S.week = isMap(S.week) ? S.week : {}
  for (const [d, v] of days) {
    const ids = v === 'rest' ? [] : [...list(v)]
    const wd = WEEKDAYS.indexOf(d)
    if (ids.length) S.week[wd] = ids
    else delete S.week[wd]
  }
  const run = programmeStatus(R, today)
  // A weekday a starter plan marked to count from a later date (lib/week-from.ts) stays empty until
  // then, as after Plan's weekday sheet, which leaves weekFrom alone too.
  const later = days.map(([d]) => [d, S.weekFrom?.[String(WEEKDAYS.indexOf(d))]]).filter(([, from]) => typeof from === 'string' && from > today)
  return { changed: days.map(([d]) => d), programme: run && !run.done ? (run.programme.name || run.programme.id) : null, countsFrom: Object.fromEntries(later), what: 'weekly plan' }
}

const daySchema = z.union([z.literal('rest'), z.array(z.string().min(1)).min(1)])

export const setWeekPlanTool = {
  name: 'set_week_plan',
  description: [
    'Set weekdays of the user\'s weekly plan, as Plan\'s weekday sheet does: for each weekday given, the routine ids (list_routines) to train that day, several for a combined day, or "rest". Weekdays not given stay as they are.',
    'Only for a profile on a fixed weekly plan: under a coach week or a rotation it is refused (use set_coach_week, or set_day_plan for one date), and the weekdays that ride along with its sessions are changed in the app.',
    'While a programme runs (get_programme) its schedule is the weekly plan: a change holds until the programme ends, when the plan from before it comes back.',
    'Read get_week_plan first and pass its revision as expected_revision; dry_run: true shows the week without saving.',
  ].join(' '),
  schema: {
    days: z.looseObject(Object.fromEntries(WEEKDAYS.map(d => [d, daySchema.optional()]))).describe(`Weekdays by name (${WEEKDAYS.join(', ')}), each a list of routine ids (each once) or "rest".`),
    expected_revision: z.number().int().min(0).optional().describe('The revision get_week_plan read: if the profile moved since, nothing is saved and you get a conflict to read again.'),
    dry_run: z.boolean().optional(),
  },
  handler: async (p, { env = process.env, fetchImpl } = {}) => {
    const today = localIso(new Date())
    return writePlan({
      env, fetchImpl, dryRun: p.dry_run === true, exact: p.expected_revision ?? null, reread: REREAD,
      change: S => setWeekPlan(S, p, today),
      view: (S, out) => ({
        weekdays: weekView(S).weekdays,
        ...(out.programme ? { programme_running: out.programme, note: 'A programme is running: these weekdays hold until it ends, and then the weekly plan from before it comes back.' } : {}),
        ...(Object.keys(out.countsFrom).length ? { counts_from: out.countsFrom } : {}),
        ...historyOf(S),
      }),
    })
  },
}

export const PLAN_TOOLS = [setCoachWeekTool, setDayPlanTool, setWeekPlanTool]
