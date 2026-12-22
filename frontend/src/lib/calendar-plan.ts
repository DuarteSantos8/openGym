// The calendar's plan (Intervals.icu): the strength sessions a coach planned there become the
// day plan here, as per-date picks (lib/day-pick.ts). Home, Plan, the watch, the reminders and
// the calendar feed read those already, so none of them needs to know where a pick came from.
// The server reads the calendar (GET /api/integrations/plan, providers/intervals.js plan); this
// file decides what it means for the plan and never talks to anything. Pure, so it is tested.
//
//   S.calPins  = { [iso]: string[] }             what this wrote for a date, so a session moved
//                                                on the calendar moves here and one taken off
//                                                goes, and nothing else is ever undone
//   S.calLinks = { [nameKey]: routineId | 'none' }   a calendar name matched by hand: that
//                                                routine from now on, or never a gym session
//
// A NAME IS MATCHED STRICTLY, never guessed. In order:
//   1. a name the person matched by hand (calLinks), as long as that routine still exists;
//   2. the routine with the same name, once case, accents, punctuation and "#" are set aside
//      ("Lower Body 1 (Strength #2)" is "Lower Body #1 (Strength #2)");
//   3. else the one routine that shares the most words with it, but only one whose numbers are
//      exactly the name's: "Upper 1 Light" can be "Upper #1" and never "Upper #2". A tie, no
//      shared word, or numbers that do not agree, and the name stays unmatched.
// An unmatched name plans nothing: the integration sheet lists it with "Pick a routine", and
// the pick is remembered for every later session of that name.
//
// THE PERSON'S OWN PICK WINS. A date they changed here (another routine, a rest day, the weekly
// plan back) no longer holds what this wrote, so it is left alone from then on, whatever the
// calendar says. Only dates from today on are planned; a past day keeps what it had.
import { dayPick, setDayPick } from './day-pick.ts'
import type { ISODate } from '../types/model.ts'

export interface PlannedEvent { id?: string; date: ISODate; name: string }
export interface CalendarPlan { on?: boolean; from?: ISODate; to?: ISODate; events?: PlannedEvent[]; error?: string }
export type Match = { id: string; how: 'link' | 'name' | 'words' } | { id: null; how: 'none' } | null

interface RoutineLike { id: string; name?: string | null }
export interface PlanBag {
  routines?: RoutineLike[] | null
  dayPlan?: Record<string, unknown> | null
  dayPlanIds?: Record<string, unknown> | null
  calPins?: Record<string, unknown> | null
  calLinks?: Record<string, unknown> | null
}

const ISO = /^\d{4}-\d{2}-\d{2}$/
const isMap = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)
// Small words that say nothing about which session it is (English and French, a coach's two).
const STOP = new Set(['the', 'a', 'an', 'and', 'of', 'de', 'du', 'des', 'la', 'le', 'les', 'et', 'd', 'l'])

/** A name's words: lower case, no accents, digits apart from letters, a plural as its singular. */
export function words(name: unknown): string[] {
  const s = String(name ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
    .replace(/([a-z])(?=\d)/g, '$1 ').replace(/(\d)(?=[a-z])/g, '$1 ')
  return s.split(/[^a-z0-9]+/).filter(w => w && !STOP.has(w))
    .map(w => (/^\d+$/.test(w) ? String(Number(w)) : w.length > 3 && w.endsWith('s') && !w.endsWith('ss') ? w.slice(0, -1) : w))
}
/** The key a calendar name is remembered by: its words, in order. */
export const nameKey = (name: unknown): string => words(name).join(' ')

const isNum = (w: string): boolean => /^\d+$/.test(w)
const sameSet = (a: Set<string>, b: Set<string>): boolean => a.size === b.size && [...a].every(x => b.has(x))

/** Which routine a calendar name means (see the file's header), or null when it is not sure. */
export function matchRoutine(name: string, routines: RoutineLike[] | null | undefined, links?: Record<string, unknown> | null): Match {
  const list = (Array.isArray(routines) ? routines : []).filter(r => r && typeof r.id === 'string' && r.id)
  const key = nameKey(name)
  if (!key) return null
  const link = isMap(links) ? links[key] : undefined
  if (link === 'none') return { id: null, how: 'none' }
  if (typeof link === 'string' && list.some(r => r.id === link)) return { id: link, how: 'link' }

  const same = list.filter(r => nameKey(r.name) === key)
  if (same.length === 1) return { id: same[0]!.id, how: 'name' }
  if (same.length > 1) return null

  const ew = words(name)
  const eNums = new Set(ew.filter(isNum)), eText = new Set(ew.filter(w => !isNum(w)))
  if (!eText.size) return null
  let best: { id: string; score: number } | null = null, tie = false
  for (const r of list) {
    const rw = words(r.name)
    if (!sameSet(eNums, new Set(rw.filter(isNum)))) continue
    const rText = new Set(rw.filter(w => !isNum(w)))
    const shared = [...eText].filter(w => rText.has(w)).length
    // Most of the name has to be there: "Upper 1 Light" shares upper with "Upper #1", but a
    // name that shares one word of four with a routine is not that routine.
    if (!shared || shared * 2 < eText.size) continue
    const score = shared * 10 - (eText.size - shared) * 3 - (rText.size - shared)
    if (!best || score > best.score) { best = { id: r.id, score }; tie = false }
    else if (score === best.score) tie = true
  }
  return best && !tie ? { id: best.id, how: 'words' } : null
}

const pickOf = (S: PlanBag, iso: ISODate): string[] | 'rest' | null => {
  if (isMap(S.dayPlan) && S.dayPlan[iso] === 'rest') return 'rest'
  const ids = dayPick(S, iso)
  return ids.length ? ids : null
}
const sameList = (a: unknown, b: unknown): boolean => Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((x, i) => x === b[i])
const pinsOf = (S: PlanBag): Record<string, string[]> => {
  const out: Record<string, string[]> = {}
  if (isMap(S.calPins)) for (const [iso, v] of Object.entries(S.calPins)) if (ISO.test(iso) && Array.isArray(v)) out[iso] = v.filter((x): x is string => typeof x === 'string' && !!x)
  return out
}
const setPins = (s: PlanBag, pins: Record<string, string[]>): void => {
  if (Object.keys(pins).length) s.calPins = pins
  else delete s.calPins
}

/** What the calendar plans for each date from `today`, matched: { [iso]: routine ids }. */
export function wantedDays(S: PlanBag, plan: CalendarPlan | null | undefined, today: ISODate): Record<string, string[]> {
  const want: Record<string, string[]> = {}
  for (const ev of Array.isArray(plan?.events) ? plan!.events! : []) {
    if (!ev || !ISO.test(String(ev.date)) || ev.date < today) continue
    const m = matchRoutine(ev.name, S.routines, S.calLinks)
    if (!m?.id) continue
    const day = want[ev.date] || (want[ev.date] = [])
    if (!day.includes(m.id)) day.push(m.id)
  }
  return want
}

/**
 * Brings the day plan in line with the calendar, in place on a store draft. Only the dates the
 * plan covers (its `from` to `to`) and only from `today` on; a date the person changed here is
 * theirs (see the file's header). Returns whether anything changed.
 */
export function applyCalendarPlan(s: PlanBag, plan: CalendarPlan | null | undefined, today: ISODate): boolean {
  if (!plan || plan.error || !Array.isArray(plan.events) || !ISO.test(String(plan.from)) || !ISO.test(String(plan.to))) return false
  const from = plan.from! > today ? plan.from! : today, to = plan.to!
  const pins = pinsOf(s)
  const before = JSON.stringify([s.dayPlan, s.dayPlanIds, s.calPins])
  const want = wantedDays(s, plan, today)
  for (const iso of Object.keys(pins)) if (iso < today) delete pins[iso]
  const dates = new Set([...Object.keys(want), ...Object.keys(pins)].filter(d => d >= from && d <= to))
  for (const iso of dates) {
    const mine = pins[iso]
    const cur = pickOf(s, iso)
    const ours = !!mine && cur !== 'rest' && sameList(cur, mine)
    if (cur && !ours) { delete pins[iso]; continue }
    const w = want[iso] || []
    if (w.length) {
      if (!sameList(cur, w)) setDayPick(s, iso, w)
      pins[iso] = w
    } else if (ours) {
      setDayPick(s, iso, null)
      delete pins[iso]
    }
  }
  setPins(s, pins)
  return JSON.stringify([s.dayPlan, s.dayPlanIds, s.calPins]) !== before
}

/** Takes back what the calendar planned from `today` on (it was switched off). Returns whether anything changed. */
export function clearCalendarPlan(s: PlanBag, today: ISODate): boolean {
  const pins = pinsOf(s)
  if (!Object.keys(pins).length && !('calPins' in s)) return false
  for (const [iso, mine] of Object.entries(pins)) {
    if (iso < today) continue
    const cur = pickOf(s, iso)
    if (cur !== 'rest' && sameList(cur, mine)) setDayPick(s, iso, null)
  }
  delete s.calPins
  return true
}

/** A calendar name matched by hand: a routine id, 'none' (not a gym session), or null to forget it. */
export function linkName(s: PlanBag, name: string, to: string | null): void {
  const key = nameKey(name)
  if (!key) return
  const links: Record<string, unknown> = isMap(s.calLinks) ? s.calLinks : (s.calLinks = {})
  if (to) links[key] = to
  else delete links[key]
  if (!Object.keys(links).length) delete s.calLinks
}

export interface PlanRow { date: ISODate; name: string; match: Match; routine: string | null; yours: boolean }

/** The calendar's sessions from `today` as the integration sheet lists them. */
export function planRows(S: PlanBag, plan: CalendarPlan | null | undefined, today: ISODate): PlanRow[] {
  const pins = pinsOf(S)
  return (Array.isArray(plan?.events) ? plan!.events! : []).filter(ev => ev && ISO.test(String(ev.date)) && ev.date >= today).map(ev => {
    const match = matchRoutine(ev.name, S.routines, S.calLinks)
    const routine = match?.id ? (S.routines || []).find(r => r.id === match.id)?.name || null : null
    const cur = pickOf(S, ev.date)
    // A day the person set by hand shows what they chose, not what the calendar wanted.
    const yours = !!cur && !sameList(cur, pins[ev.date])
    return { date: ev.date, name: ev.name, match, routine, yours }
  })
}

/** The calendar names from `today` that plan nothing yet: one pick each would settle them. */
export function unmatchedNames(S: PlanBag, plan: CalendarPlan | null | undefined, today: ISODate): string[] {
  const out: string[] = []
  for (const row of planRows(S, plan, today)) if (row.match === null && !out.includes(row.name)) out.push(row.name)
  return out
}
