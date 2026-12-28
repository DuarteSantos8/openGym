/* The calendar through the MCP (#116). set_coach_week writes the floating coach week (`S.queue`,
   frontend lib/queue.ts) the way an API planner does (docs/API_TOKENS.md, #566): the week's
   sessions in order, done on whatever days the user trains. set_day_plan changes one date as the
   day sheet does (lib/history dayPickFor, lib/day-pick.ts setDayPick), in any schedule mode.
   set_week_plan sets weekdays of the weekly plan as Plan's weekday sheet does, in fixed-week mode
   only. They save through the api like the routine tools (writePlan), with a paired session or a
   scoped token that holds Plans at "Change directly"; get_week_plan's `revision` is what
   expected_revision takes. */
import { z } from 'zod'
import { isoDate, getWeekPlan } from './tools.js'
import { localUid, withProfile, currentProfile } from './state.js'
import { writePlan } from './routine-tools.js'
import { queueOf, queueRemaining } from '../../frontend/src/lib/queue.ts'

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
// A routine given twice is refused the same way in all three calendar tools.
const REPEATED = 'a routine id is given twice: give each routine once'
const repeated = ids => new Set(ids).size !== ids.length

// What the library's readers need, whatever the token may read: a plans-only token gets no
// workouts, and the coach week's done rule walks them (an unknown history reads as nothing done).
export const readable = S => ({ ...S, routines: list(S.routines), workouts: list(S.workouts), week: isMap(S.week) ? S.week : {}, dayPlan: isMap(S.dayPlan) ? S.dayPlan : {} })
export const unknownIds = (S, ids) => ids.filter(id => !list(S.routines).some(r => r && r.id === id))
export const problem = (field, text) => ({ problems: [{ field, problem: text }] })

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
  if (p.end === true) {
    if (p.sessions?.length) return problem('end', 'end takes no sessions: end the running week, or write a new one with sessions')
    if (!cur) return problem('end', 'no coach week is running')
    S.queue = null
    return { ended: { label: cur.label || '', rotation: !!cur.rotationId }, what: 'coach week ended' }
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
    const what = cur.rotationId ? 'The user\'s own rotation is running' : `The coach week${cur.label ? ` "${cur.label}"` : ''} has ${left.length} session(s) still to do`
    return problem('replace', `${what}. Nothing was changed: show the user what it has left (get_week_plan), and call again with replace: true once they agree to replace it.`)
  }
  // A session is done by a workout started from `since` on (lib/queue.ts, DONE RULE): a week that
  // starts later counts from the start of its first day, so training before it is not one of its sessions.
  const since = Math.max(now, new Date(startsOn + 'T00:00:00').getTime())
  S.queue = { ids: [...ids], since, startsOn, label: String(p.label ?? '').trim() }
  return { replaced: cur ? { label: cur.label || '', rotation: !!cur.rotationId, sessions_left: left.length } : null, what: `coach week from ${startsOn} (${ids.length} sessions)` }
}

export const setCoachWeekTool = {
  name: 'set_coach_week',
  description: [
    'Write the user\'s coach week: the week\'s sessions as an ordered list of routine ids (list_routines). openGym runs them in order on whatever days the user trains: the first one not done is the session of the next day they train, and the user can still move a session to a date in the app. This is the way to plan a week around a life that moves (shifts, travel, a sport on fixed evenings).',
    'Their own weekly plan stays beside it: routines they planned on a weekday ride along with the session.',
    'A week can start later (starts_on, up to 28 days ahead): it waits, and Home shows it as next week.',
    'A running coach week with sessions left, or the user\'s own rotation, is only replaced with replace: true, after the user agrees. end: true ends the running week.',
    'Read get_week_plan first and pass its revision as expected_revision; call with dry_run: true, show the user the week, and save once they agree.',
  ].join(' '),
  schema: {
    sessions: z.array(z.string().min(1)).max(COACH_WEEK_MAX).optional().describe(`The week's sessions, routine ids in the order they are done, at most ${COACH_WEEK_MAX}, each once.`),
    label: z.string().max(LABEL_MAX).optional().describe('A short title for the week, shown on Home\'s progress row (e.g. "Base W1").'),
    starts_on: isoDate().optional().describe('YYYY-MM-DD the week starts; defaults to today. Not in the past, at most 28 days ahead.'),
    replace: z.boolean().optional().describe('Replace a running coach week that has sessions left, or the user\'s own rotation. Only after the user agrees.'),
    end: z.boolean().optional().describe('End the running coach week instead (no sessions with it).'),
    expected_revision: z.number().int().min(0).optional().describe('The revision get_week_plan read: if the profile moved since, nothing is saved and you get a conflict to read again.'),
    dry_run: z.boolean().optional(),
  },
  handler: async (p, { env = process.env, fetchImpl } = {}) => {
    const now = Date.now(), today = localIso(new Date(now))
    return writePlan({
      env, fetchImpl, dryRun: p.dry_run === true, exact: p.expected_revision ?? null, reread: REREAD,
      change: S => setCoachWeek(S, p, now, today),
      view: (S, out) => ({ ...weekView(S), ...(out.replaced ? { replaced: out.replaced } : {}), ...(out.ended ? { ended: out.ended } : {}) }),
    })
  },
}

export const PLAN_TOOLS = [setCoachWeekTool]
