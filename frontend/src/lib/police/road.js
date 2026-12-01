// The Road (BadgeFit): this week's days as stops on the way to the test, where Hayden stands, how
// the week is going toward its stripe, the shift-worker valve, and Hayden's mood and lines. Pure:
// everything is read from the profile as it stands (lib/police/day-info.js), so the Road, the plan
// and Hayden always say the same thing.
//
// Stripes, not streaks: one stripe for each week on plan (four sessions, or every planned one in a
// lighter week). A shift pass, one a month, makes a week the roster wrecked count. Nothing is ever
// taken away: a missed day is just a day.
//
// Hayden's lines follow docs/dev/BADGEFIT_HAYDEN_BOT.md: twelve words or fewer, real numbers and
// real names only, dry and on your side, never guilt, never "Great job!", no emoji.
import { dayInfo } from './day-info.js'
import { effectiveRoutines, effectiveRoutineIds } from '../history.js'
import { planLogged } from './reopen.js'
import { mondayOf, weekDays } from './week-edit.js'
import { daysUntil } from './programme.js'
import { latestResult, evaluate, scoreOf, standardById, DEFAULT_BEEP_TARGET } from './standards.js'
import { runById, fitRun, runMinutes } from './runs.js'

const DAY = 86400000
export const addDays = (iso, n) => new Date(Date.parse(iso + 'T00:00:00Z') + n * DAY).toISOString().slice(0, 10)
const weekday = iso => new Date(iso + 'T12:00:00Z').toLocaleDateString('en-AU', { weekday: 'long', timeZone: 'UTC' })
const shortDay = iso => new Date(iso + 'T12:00:00Z').toLocaleDateString('en-AU', { weekday: 'short', day: 'numeric', timeZone: 'UTC' })

/** The test's name as the member calls it: "PCT" unless they named it. */
export const testNameOf = P => (P?.testName || '').trim() || 'PCT'

/** The number of sessions that earns a week its stripe. */
export const STRIPE_AT = 4

// --- the stops -------------------------------------------------------------------------------

/** The day the member joined: set at setup (police.joined), else their first session or plan start. */
export function joinedOf(S) {
  const P = S?.police || {}
  if (P.joined) return P.joined
  const firstTrained = (S?.workouts || []).reduce((a, w) => (w?.d && (!a || w.d < a) ? w.d : a), null)
  return [P.start, firstTrained].filter(Boolean).sort()[0] || null
}

/**
 * The first session, for someone who has never trained here: ten minutes, today, whatever the
 * plan says. Tiny on purpose: the first win should be easy. Jog-walk for someone who cannot jog
 * 20 minutes yet.
 */
export function firstRun(P) {
  const base = runById(P?.runWalk ? 'run-walk-1' : 'easy-30')
  return base ? { ...fitRun(base, 10), name: 'First session', first: true } : null
}

// A profile from the store always has these; a partial one (a test, an old backup) gets them empty.
const norm = S => (S?.dayPlan && S?.routines && S?.week ? S : { ...(S || {}), dayPlan: S?.dayPlan || {}, routines: S?.routines || [], week: S?.week || {}, workouts: S?.workouts || [] })

const stateOf = (d, iso, today) => {
  const planned = d.kind !== 'rest'
  if (d.trained) return 'done'
  if (iso === today) return planned ? 'today' : 'rest'
  if (iso < today) return planned ? 'missed' : 'rest'
  return planned ? 'ahead' : 'rest'
}

/**
 * The stops on this week's road, in order: each day from Monday (or the plan's first day) to
 * Sunday, cut at the test; then the test itself when it is later; then what comes after it.
 * Every stop: { id, iso, kind, name, minutes, state }.
 *   kind  gym | run | walk | rest | test | next
 *   state done | today | missed | rest | ahead (days); test | far | unset (the test); locked | open (next)
 */
export function roadStops(S0, today) {
  const S = norm(S0)
  const P = S.police || {}
  const mon = mondayOf(today), sun = addDays(mon, 6)
  const test = P.testDate || null
  // Days before you joined are not yours: they never show, so nobody starts with missed days.
  const first = [mon, joinedOf(S)].filter(Boolean).sort().at(-1)
  const fresh = !(S?.workouts || []).length
  const stops = []
  for (let iso = first; iso <= sun; iso = addDays(iso, 1)) {
    if (test && iso > test) break
    if (iso === test) { stops.push(testStop(P, iso, today)); continue }
    const d = dayInfo(S, iso)
    // Joined late in the week: the plan starts on Monday, and the days till then are free.
    if (P.start && iso < P.start && !d.trained) d.kind = 'rest'
    if (fresh && iso === today) { const run = firstRun(P); if (run) { stops.push({ id: iso, iso, kind: 'first', name: run.name, minutes: runMinutes(run), state: 'today', run }); continue } }
    stops.push({ id: iso, iso, kind: d.kind, name: d.kind === 'rest' ? 'Rest' : d.name, minutes: d.minutes || null, state: stateOf(d, iso, today) })
  }
  if (test && test > sun) stops.push(testStop(P, test, today))
  if (!test) stops.push({ id: 'test', iso: null, kind: 'test', name: testNameOf(P), minutes: null, state: 'unset' })
  // After a PCT comes the Academy: locked until you pass. On the Academy road it is the start.
  if (P.track !== 'academy') stops.push({ id: 'next', iso: null, kind: 'next', name: 'Academy prep', minutes: null, state: P.afterTest === 'passed' ? 'open' : 'locked' })
  return stops
}

function testStop(P, iso, today) {
  const left = daysUntil(iso, today)
  return { id: 'test', iso, kind: 'test', name: testNameOf(P), minutes: null, state: left > 6 ? 'far' : 'test', left }
}

/** The stop Hayden stands on: today, or the test once nothing else is left this week. */
export function haydenStop(stops, today) {
  return stops.find(s => s.iso === today) || stops.find(s => s.kind === 'test') || stops[0] || null
}

// --- stripes ---------------------------------------------------------------------------------

/**
 * How a week is going: { mon, done, target, earned, pass }. `done` counts the days with a
 * session (a short version counts), `target` the sessions that earn the stripe: four, or every
 * planned day in a lighter week. The test day itself is not a session to count.
 */
export function weekTally(S0, today, mon = mondayOf(today)) {
  const S = norm(S0)
  const P = S.police || {}
  const joined = joinedOf(S)
  const days = weekDays(mon).filter(iso => (!joined || iso >= joined) && iso !== P.testDate)
  // The days between joining late in a week and the plan's first Monday are free, not planned.
  const free = iso => !!P.start && iso < P.start && !!joined && mondayOf(iso) === mondayOf(joined)
  const planned = days.filter(iso => !free(iso) && effectiveRoutines(S, iso).length > 0).length
  const done = days.filter(iso => iso <= today && planLogged(S, iso).length > 0).length
  const target = Math.min(STRIPE_AT, planned)
  const pass = !!P.shiftPasses?.[mon]
  return { mon, done, target, earned: pass || (target > 0 && done >= target), pass }
}

/** The weeks on plan so far: every week, from the first one trained, that earned its stripe. */
export function stripesOf(S, today) {
  const from = joinedOf(S)
  if (!from) return 0
  let n = 0
  for (let m = mondayOf(from), end = mondayOf(today); m <= end; m = addDays(m, 7)) if (weekTally(S, today, m).earned) n++
  return n
}

/** Whether this month's shift pass is still there (one a calendar month). */
export function shiftPassFree(P, today) {
  const month = today.slice(0, 7)
  return !Object.values(P?.shiftPasses || {}).some(at => String(at).slice(0, 7) === month)
}

/** The police patch that spends this month's shift pass on the week of `today`. */
export function shiftPassPatch(P, today) {
  if (!shiftPassFree(P, today)) return null
  const keep = Object.fromEntries(Object.entries(P?.shiftPasses || {}).filter(([m]) => m >= addDays(today, -400)))
  return { shiftPasses: { ...keep, [mondayOf(today)]: today } }
}

// --- the shift valve -------------------------------------------------------------------------

/**
 * On shift today: today's session and the ones after it move a day later, up to the next rest
 * day, which takes the last of them (the test day is never trained on, and a week never spills
 * into the next). Returns the dayPlan entries to set, or null when there is nothing to move.
 */
export function pushBack(S0, from) {
  const S = norm(S0)
  const P = S.police || {}
  const first = effectiveRoutineIds(S, from)[0]
  if (!first) return null
  const sun = addDays(mondayOf(from), 6)
  const out = { [from]: 'rest' }
  let carry = first
  for (let iso = addDays(from, 1); iso <= sun && carry; iso = addDays(iso, 1)) {
    if (iso === P.testDate) break
    const here = effectiveRoutineIds(S, iso)[0] || null
    out[iso] = carry
    carry = here
  }
  return out
}

/** A session's short version: half the sets of every exercise (at least one), the same exercises. */
export const halfEntries = entries => (entries || []).map(e => ({ ...e, sets: (e.sets || []).slice(0, Math.max(1, Math.ceil((e.sets || []).length / 2))) }))

/** A run's short version: half the minutes, at least five. */
export const halfMinutes = min => Math.max(5, Math.round((Number(min) || 0) / 2))

// --- Hayden's mood ---------------------------------------------------------------------------

/** The personal bests set on `iso`: results that beat every earlier attempt at that standard. */
export function bestsOn(results, iso) {
  const out = []
  for (const r of results || []) {
    if (r.at !== iso || scoreOf(r.id, r.v) == null) continue
    const std = standardById(r.id)
    const before = (results || []).filter(x => x !== r && x.id === r.id && x.at < iso).map(x => scoreOf(x.id, x.v)).filter(v => v != null)
    if (!before.length) continue
    const s = scoreOf(r.id, r.v)
    if (std.better === 'lower' ? s < Math.min(...before) : s > Math.max(...before)) out.push(r)
  }
  return out
}

export const MOODS = ['ready', 'proud', 'sleepy', 'focused', 'fired', 'cap']

/**
 * Hayden's mood today: cap on once you have passed, fired up after a PB or your crew's cheers,
 * proud once today is trained, focused in test week, sleepy on a rest day, ready otherwise.
 */
export function moodOf(S0, today, { cheers = 0 } = {}) {
  const S = norm(S0)
  const P = S.police || {}
  if (P.afterTest === 'passed' || P.pctPassed) return 'cap'
  const d = dayInfo(S, today)
  if (d.trained) return bestsOn(P.results, today).length || cheers > 0 ? 'fired' : 'proud'
  const left = P.testDate ? daysUntil(P.testDate, today) : null
  if (left != null && left >= 0 && left <= 7) return 'focused'
  if (d.kind === 'rest') return 'sleepy'
  return 'ready'
}

// --- Hayden's lines --------------------------------------------------------------------------

const words = n => ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten'][n] ?? String(n)
const cap1 = s => s.charAt(0).toUpperCase() + s.slice(1)
const lower = s => String(s || '').replace(/^[A-Z](?![A-Z])/, c => c.toLowerCase())
const KIND_TIP = { run: 'Chatty pace.', walk: 'Easy legs.', gym: 'Clean reps.' }
// A run's tip follows what kind of run it is: easy is easy, hard is hard.
const RUN_TIP = { base: 'Chatty pace.', recovery: 'Easy legs.', walk: 'Easy legs.', vo2: 'Hard means hard.', intervals: 'Fast reps, full rests.', tempo: 'Comfortably hard.', beep: 'Turn fast.' }

/** "22 push-ups. Three to go." for the standard closest to its pass mark, or ''. */
export function gapLine(P) {
  const tb = P?.beepTarget || DEFAULT_BEEP_TARGET
  const near = ['pushups', 'bridge', 'jump'].map(id => {
    const r = latestResult(P?.results || [], id), ev = r && evaluate(id, r.v, tb)
    return ev && !ev.pass ? { id, ev } : null
  }).filter(Boolean).sort((a, b) => b.ev.pct - a.ev.pct)[0]
  if (!near) return ''
  const gap = Math.round(near.ev.target - near.ev.score)
  if (near.id === 'pushups') return `${near.ev.score} push-ups. ${cap1(words(gap))} to go.`
  if (near.id === 'bridge') return `${near.ev.score} second hold. ${gap} seconds to go.`
  return `${near.ev.score} cm jump. ${gap} cm to go.`
}

/**
 * Hayden's muster: one line for the top of the Road, from what today really is.
 * `crew`: the crew as api/crew.js lists it ({ name, today, title }).
 */
export function musterLine(S, today, { crew = [] } = {}) {
  const P = S?.police || {}
  const name = testNameOf(P)
  if (P.afterTest === 'passed' && !P.testDate) return 'Recruit now. The Academy road starts here.'
  const left = P.testDate ? daysUntil(P.testDate, today) : null
  if (left === 0) return `${name} today. Warm up ten minutes, then go.`
  const d = dayInfo(S, today)
  if (left === 1) return d.trained ? `${name} tomorrow. Early night, big breakfast.` : `${name} tomorrow. Easy legs, early night.`
  // Brand new: the first session is ten minutes, and that is the whole ask.
  if (!(S?.workouts || []).length) return "Ten minutes today. That's all it takes to start."
  if (d.trained) {
    const mate = crew.find(c => c.today)
    return mate ? `Done for today. ${mate.name} trained too.` : nextLine(S, today, 'Done for today.')
  }
  if (d.kind === 'rest') return left != null && left > 0 && left <= 7 ? `Rest today. ${weekday(P.testDate)} is the one that counts.` : 'Rest day. Legs up, water in.'
  const what = `${d.name}${d.minutes ? `, ${d.minutes} min` : ''}.`
  if (left != null && left > 0 && left <= 7) return `${what} Keep it light for ${weekday(P.testDate)}.`
  const mate = crew.find(c => c.today)
  if (mate) return `${mate.name} ${mate.title ? `did ${lower(mate.title)}` : 'trained today'}. Your turn.`
  if (d.kind === 'gym') { const g = gapLine(P); if (g) return g }
  const tip = (d.kind === 'run' || d.kind === 'walk') && d.runs[0]?.cat ? RUN_TIP[d.runs[0].cat] : KIND_TIP[d.kind]
  return `${what} ${tip || ''}`.trim()
}

/** The next thing on the road after today: { iso, name, minutes, test } for the next session or the test, or null. */
export function nextStop(S0, today) {
  const S = norm(S0)
  const P = S.police || {}
  for (let i = 1; i <= 14; i++) {
    const iso = addDays(today, i)
    if (P.testDate && iso === P.testDate) return { iso, name: testNameOf(P), minutes: null, test: true }
    if (P.testDate && iso > P.testDate) return null
    const d = dayInfo(S, iso)
    if (d.kind !== 'rest') return { iso, name: d.name, minutes: d.minutes || null, test: false }
  }
  return null
}

/** What comes next after today, said short: "Strides tomorrow." "Rest day tomorrow." */
function nextLine(S, today, lead) {
  const P = S?.police || {}
  for (let i = 1; i <= 7; i++) {
    const iso = addDays(today, i)
    if (P.testDate && iso === P.testDate) return `${lead} ${testNameOf(P)} ${i === 1 ? 'tomorrow' : 'on ' + weekday(iso)}.`
    const d = dayInfo(S, iso)
    if (d.kind === 'rest') { if (i === 1) return `${lead} Rest day tomorrow.`; continue }
    return `${lead} ${d.name} ${i === 1 ? 'tomorrow' : 'on ' + weekday(iso)}.`
  }
  return lead
}

/**
 * Hayden's line on the Done screen, about what comes next: a first session, a stripe earned,
 * the test close, or the next session by name. `first`: this was the first session ever.
 */
export function doneLine(S, today, { first = false } = {}) {
  const P = S?.police || {}
  const left = P.testDate ? daysUntil(P.testDate, today) : null
  if (left === 0) return "You're warm. Go and get it."
  if (left === 1) return `Done. ${testNameOf(P)} tomorrow. Sleep well.`
  if (first) return "First one done. That's how it starts."
  const w = weekTally(S, today)
  if (w.target > 0 && w.done === w.target) return "That's the week. Stripe earned."
  return nextLine(S, today, w.done === 1 ? 'One down.' : 'Done.')
}

/** The day's short label on the road: "Today", "Tomorrow", or "Thu 3". */
export function stopDay(iso, today) {
  if (!iso) return ''
  if (iso === today) return 'Today'
  if (iso === addDays(today, 1)) return 'Tomorrow'
  return shortDay(iso)
}
