// What is true about the lifter's log at a workout's start, after a set and at the finish.
// Facts only, no words, good news only (a fact that would say "behind" is never made).
// The clock is passed in (`now`, ms); nothing here reads it.
// Where each is said: start = dayPart, planToday, trend4w; set = milestone (sets, tonnes); finish = weekCount, weekVsSamePoint,
// weekTotal, todayVsUsual, milestone, streak, weekLeft, records, planNext.
import { totalsOf, workSetsOf } from './report.js'
import { isoOf, weekKey, weekStartOf } from './format.js'
import { bestSetOf } from './onerm.js'
import { streakInfo } from './streak.js'
import { workoutsLeft } from './week-left.js'
import { sessionVolume, workoutAt, doneUnits, entryExcluded } from './history.js'
import { isWarmupRow } from './workout-model.js'
import { EXIDX } from './exercises.js'
import { exerciseNameFor, dateLocale } from './i18n-core.js'
import { shownWeight } from './ex-unit.js'
import { spokenName, weekWords } from './voice-lines.js'
import { queueOf, queueView, weekTally } from './queue.js'
import { daySessions } from './day-sessions.js'
import { refillAfter, sequenceOf, isSimpleSequence, segmentAt } from './rotation.js'

// Round and sparse. Tonnes are volume / 1000, in the profile's unit (stored weights are in S.unit, not always kg).
export const LADDERS = {
  workouts: [10, 25, 50, 100, 150, 200, 250, 300, 400, 500, 750, 1000],
  sets: [100, 250, 500, 1000, 2500, 5000, 10000, 25000],
  tonnes: [10, 25, 50, 100, 250, 500, 1000]
}

const DAY = 86400000
// The upper middle on an even count, on purpose: a stricter bar, never a false "more than usual".
const median = a => { const s = [...a].sort((x, y) => x - y); return s[Math.floor(s.length / 2)] }
// The name the set line says: the catalogue name in the app's language, else the custom exercise's, else '' (no fact then).
const exName = (S, id) => spokenName((EXIDX[id] ? exerciseNameFor(EXIDX[id]) : (S.customEx || []).find(c => c.id === id)?.n) || '')
// The routines a workout was made of, as one key: a combined A+B day is only like other A+B days.
const routinesKey = w => [...(w.routineIds?.length ? w.routineIds : w.routineId ? [w.routineId] : [])].sort().join('+')
// The plan helpers read these arrays unguarded; a state without them is a state with no plan.
const planState = S => ({ ...S, routines: S.routines || [], workouts: S.workouts || [], week: S.week || {}, dayPlan: S.dayPlan || {} })
// lean: not deriveSessionName (session-merge.js): its "A + B + 2 more" has an English-only "more"; a spoken name stays whole.
const routineNames = (S, ids) => ids.map(id => S.routines.find(r => r.id === id)?.name).filter(Boolean).join(' + ')

// Where today's workout stands in the week's plan: `{ name, n, of }`. With no plan `of` is 0 and the line says the
// week's count (null for the week's first workout: not news). `count` is this workout's place among the week's.
function planToday(S, today, count) {
  const st = planState(S)
  // The same count as the week-left line (the weekly target in rotation mode), so the two never disagree; a rotation with no target falls back to the pass size.
  let left = workoutsLeft(st, today)
  if (!left) { try { const t = weekTally(st, today); left = { of: t.planned, done: t.done } } catch { /* no plan */ } }
  const A = S.active
  const name = routineNames(st, A?.routineIds?.length ? A.routineIds : A?.routineId ? [A.routineId] : [])
  if (left?.of) return { name, n: left.done + 1, of: left.of }
  return count >= 2 ? { name: '', n: count, of: 0 } : null
}

// What comes after this workout, S2 having it saved: `{ when, name }` or `{ when, rest: true }`; null with no plan.
function planNext(S2, day, workout, now) {
  const st = planState(S2)
  const tomorrow = isoOf(new Date(Date.parse(`${day}T12:00:00`) + DAY))
  const q = queueOf(st)
  // A coach week that starts later answers only when no weekday plan does (R60).
  const waiting = !!q && tomorrow < q.startsOn
  const fromQueue = () => {
    const view = queueView(st, day)
    if (!view.complete) {
      const pins = view.items.filter(i => i.state === 'pinned').sort((a, b) => (a.on < b.on ? -1 : a.on > b.on ? 1 : 0))
      const pin = pins.find(i => i.on === tomorrow)
      // lean: says only the queue's session even when the lifter also has a weekday routine on the day it floats to; add it if reports come in
      const next = pin || view.items.find(i => i.state === 'next') || pins[0] || view.items.find(i => i.state !== 'done')
      return { when: pin ? 'tomorrow' : 'next', name: next.name }
    }
    // The app's own refill says what the next pass is; a clone, so nothing here is saved.
    const seq = sequenceOf(st)
    const rest = !isSimpleSequence(seq) && segmentAt(seq, st.rotation?.at)?.rest > 0
    const after = structuredClone(st)
    if (refillAfter(after, workout, day, now)) {
      return rest ? { when: 'next', rest: true } : { when: 'next', name: routineNames(after, [queueOf(after).ids[0]]) }
    }
    return null
  }
  if (q && !waiting) { const r = fromQueue(); if (r) return r }
  // A pin for tomorrow answers like a weekday plan, so it counts even with no weekday plan (R61).
  const sessions = daySessions(st, tomorrow, day)
  if (sessions.length) return { when: 'tomorrow', name: new Intl.ListFormat(dateLocale(), { type: 'conjunction' }).format(sessions.map(ids => routineNames(st, ids))) }
  if (Object.values(st.week).some(ids => [].concat(ids || []).some(id => st.routines.some(r => r.id === id)))) return { when: 'tomorrow', rest: true }
  return q && waiting ? fromQueue() : null
}

const crossed = (kind, before, after) => LADDERS[kind].filter(r => before < r && after >= r).slice(-1)
  .map(n => ({ kind: 'milestone', vals: { what: kind, n } }))

// The last ticked work set of a workout: the newest `at`, else the last one in order.
function lastTicked(w) {
  let best = null
  for (const e of w?.entries || []) for (const s of e.sets || []) {
    if (isWarmupRow(s) || !doneUnits(s)) continue
    if (!best || (s.at ?? 0) >= (best.s.at ?? 0)) best = { e, s }
  }
  return best
}

function rungsCrossed(before, after) {
  return [
    ...crossed('sets', before.sets, after.sets),
    ...crossed('tonnes', before.vol / 1000, after.vol / 1000)
  ]
}

const lifetime = (S, ws) => ({ sets: ws.reduce((n, w) => n + workSetsOf(w), 0), vol: ws.reduce((n, w) => n + sessionVolume(w, S), 0) })

export function factsFor(S, moment, { now, workout } = {}) {
  const facts = []
  const saved = S.workouts || []
  const hour = new Date(now).getHours()
  const today = isoOf(new Date(now))
  const ws = weekStartOf(S)
  const finish = moment === 'finish'
  // At the finish the built workout counts as saved; at the start the active one is "this one".
  // "This week" is the week of the day the finished workout belongs to, not of when it ended.
  const day = finish ? (workout.d || isoOf(new Date(workout.start || now))) : today
  const all = finish ? [...saved, { ...workout, d: day }] : saved
  const S2 = finish ? { ...S, workouts: all } : S

  // This week's workouts (the unsaved one included) against last week at the same point.
  const thisWk = weekKey(day, ws)
  const wkOf = w => weekKey(w.d, ws)
  const mineNow = all.filter(w => wkOf(w) === thisWk)

  if (moment === 'start') {
    let plan = null
    try { plan = planToday(S, today, mineNow.length + 1) } catch { /* a bad plan leaves the plain greeting */ }
    // With a plan line the greeting is the bare day part.
    facts.push({ kind: 'dayPart', vals: { part: hour >= 4 && hour <= 11 ? 'morning' : hour >= 12 && hour <= 16 ? 'afternoon' : hour >= 17 && hour <= 21 ? 'evening' : 'night', bare: !!plan } })
    if (plan) facts.push({ kind: 'planToday', vals: plan })
    // The start looks forward: the one fact it may add is the trend (counts and week totals are said at the finish, R42).
    // Like with like: the best estimate of the newest 14 days against the 14 before, so a light/heavy pattern that has not changed says nothing.
    // Cut by day, not by hour: a session exactly 14 days back is always in the older half. Built from noon so a clock change never moves the day.
    const dayAgo = n => isoOf(new Date(Date.parse(`${today}T12:00:00`) - n * DAY))
    const best = (id, lo, hi) => saved.filter(w => w.d > dayAgo(hi) && w.d <= dayAgo(lo))
      .flatMap(w => (w.entries || []).filter(e => e?.id === id && !entryExcluded(w, e)).map(e => bestSetOf(e)?.est))
      .filter(Number.isFinite).reduce((m, x) => Math.max(m, x), -Infinity)
    // Every rising lift, in workout order: the ranker leaves out one said lately with the same number (R43) and keeps one.
    for (const e of S.active?.entries || []) {
      const name = exName(S, e.id)
      const kg = Math.round((best(e.id, 0, 14) - best(e.id, 14, 28)) * 10) / 10
      // The phraser says a whole kilo or pound in the exercise's shown unit; less than one is no news.
      const shown = Math.round(shownWeight(S, e.id, kg))
      if (name && Number.isFinite(kg) && shown >= 1 && !facts.some(f => f.kind === 'trend4w' && f.vals.id === e.id)) facts.push({ kind: 'trend4w', vals: { id: e.id, name, kg, n: shown } })
    }
    return facts
  }

  if (moment === 'set') {
    const hit = lastTicked(S.active)
    if (hit) {
      const after = lifetime(S, [...saved, S.active])
      const one = { ...S.active, entries: [{ ...hit.e, sets: [hit.s] }] }
      const mine = lifetime(S, [one])
      facts.push(...rungsCrossed({ sets: after.sets - doneUnits(hit.s), vol: after.vol - mine.vol }, after))
    }
    return facts
  }

  const n = mineNow.length
  if (n >= 2) facts.push({ kind: 'weekCount', vals: { n } }) // the first workout of a week is not news

  // Last week at this point is cut by day, never by clock time: the same weekday both weeks compares like with like.
  const weekAgo = isoOf(new Date(Date.parse(`${day}T12:00:00`) - 7 * DAY))
  const lastWk = weekKey(weekAgo, ws)
  const lastSame = all.filter(w => wkOf(w) === lastWk && w.d <= weekAgo)
  const first = Math.min(...saved.map(workoutAt).filter(Number.isFinite))
  const established = now - first >= 14 * DAY
  if (established && lastSame.length >= 1 && n > lastSame.length) facts.push({ kind: 'weekVsSamePoint', vals: { n, before: lastSame.length } })
  if (established) {
    const kg = totalsOf(mineNow, [], S).volume
    const before = totalsOf(lastSame, [], S).volume
    // R73: a real gain (5%) that also sounds higher, or the same words would repeat week after week.
    if (before > 0 && kg >= before * 1.05 && weekWords(S, kg)[2] > weekWords(S, before)[2]) facts.push({ kind: 'weekTotal', vals: { kg } })
  }

  // finish
  const rid = routinesKey(workout)
  if (rid && workout.name) {
    const past = saved.filter(w => routinesKey(w) === rid).sort((a, b) => workoutAt(b) - workoutAt(a)).slice(0, 8)
    if (past.length >= 4 && sessionVolume(workout, S) > 1.1 * median(past.map(w => sessionVolume(w, S)))) {
      facts.push({ kind: 'todayVsUsual', vals: { name: workout.name } })
    }
  }
  facts.push(...crossed('workouts', saved.length, saved.length + 1), ...rungsCrossed(lifetime(S, saved), lifetime(S, all)))
  // Only the week's first workout, with this week counted: the number is then the run it just kept going (R44).
  const weeks = n === 1 ? streakInfo(S2, day).current : 0
  if (weeks >= 2) facts.push({ kind: 'streak', vals: { weeks } })
  const left = workoutsLeft(S2, day)
  // "Week done" is said by the workout that reaches the target, not by the ones after it.
  // Compare the counts: `left` is floored to 1 while today is open, so a workout past the target would look like the one that reaches it.
  const before = left?.left === 0 && workoutsLeft({ ...S, workouts: saved }, day)
  if (left && (left.left > 0 || (before && before.done < before.of))) facts.push({ kind: 'weekLeft', vals: { left: left.left } })
  const prs = [...new Set(workout?.prs || [])]
  const recName = prs.length === 1 ? exName(S, prs[0]) : ''
  if (prs.length && (prs.length > 1 || recName)) facts.push({ kind: 'records', vals: { n: prs.length, name: recName } })
  let next = null
  try { next = planNext(S2, day, { ...workout, d: day }, now) } catch { /* the ranked facts still stand */ }
  if (next) facts.push({ kind: 'planNext', vals: next })
  return facts
}
