// What is true about the lifter's log at a workout's start, after a set and at the finish.
// Facts only, no words, good news only (a fact that would say "behind" is never made).
// The clock is passed in (`now`, ms); nothing here reads it.
import { totalsOf, workSetsOf } from './report.js'
import { isoOf, weekKey, weekStartOf } from './format.js'
import { insightsFor } from './coach-insights.js'
import { streakInfo } from './streak.js'
import { workoutsLeft } from './week-left.js'
import { sessionVolume, workoutAt, doneUnits } from './history.js'
import { isWarmupRow } from './workout-model.js'
import { EXIDX } from './exercises.js'
import { exerciseNameFor } from './i18n-core.js'
import { shownWeight } from './ex-unit.js'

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
const exName = (S, id) => (EXIDX[id] ? exerciseNameFor(EXIDX[id]) : (S.customEx || []).find(c => c.id === id)?.n) || ''
// The routines a workout was made of, as one key: a combined A+B day is only like other A+B days.
const routinesKey = w => [...(w.routineIds?.length ? w.routineIds : w.routineId ? [w.routineId] : [])].sort().join('+')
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

  if (moment === 'start') {
    facts.push({ kind: 'dayPart', vals: { part: hour >= 5 && hour <= 11 ? 'morning' : hour >= 12 && hour <= 16 ? 'afternoon' : hour >= 17 && hour <= 21 ? 'evening' : 'night' } })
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

  // This week's workouts (the unsaved one included) against last week at the same point.
  const thisWk = weekKey(day, ws)
  const wkOf = w => weekKey(w.d, ws)
  const mineNow = all.filter(w => wkOf(w) === thisWk)
  const n = mineNow.length + (finish ? 0 : 1)
  if (n >= 2) facts.push({ kind: 'weekCount', vals: { n } }) // the first workout of a week is not news

  const ago = new Date(now); ago.setDate(ago.getDate() - 7)
  const lastWk = weekKey(isoOf(new Date(Date.parse(`${day}T12:00:00`) - 7 * DAY)), ws)
  const lastSame = all.filter(w => wkOf(w) === lastWk && workoutAt(w) <= ago.getTime())
  const first = Math.min(...saved.map(workoutAt).filter(Number.isFinite))
  const established = now - first >= 14 * DAY
  if (established && lastSame.length >= 1 && n > lastSame.length) facts.push({ kind: 'weekVsSamePoint', vals: { n, before: lastSame.length } })
  if (finish && established) {
    const kg = totalsOf(mineNow, [], S).volume
    const before = totalsOf(lastSame, [], S).volume
    if (before > 0 && kg > before) facts.push({ kind: 'weekTotal', vals: { kg } })
  }

  if (moment === 'start') {
    const from = isoOf(new Date(now - 28 * DAY))
    const strength = insightsFor(S, { from, to: today }, { topN: 50 }).strength
    for (const e of S.active?.entries || []) {
      const t = strength.find(x => x.id === e.id)
      const name = t && exName(S, t.id)
      // The phraser says a whole kilo or pound in the exercise's shown unit; less than one is no news.
      if (name && t.sessions >= 3 && Math.round(shownWeight(S, t.id, t.delta)) >= 1) { facts.push({ kind: 'trend4w', vals: { id: t.id, name, kg: t.delta } }); break }
    }
    if (LADDERS.workouts.includes(saved.length + 1)) facts.push({ kind: 'milestone', vals: { what: 'workouts', n: saved.length + 1 } })
    const weeks = streakInfo(S, today).current
    if (weeks >= 2) facts.push({ kind: 'streak', vals: { weeks } })
    return facts
  }

  // finish
  const rid = routinesKey(workout)
  if (rid && workout.name) {
    const past = saved.filter(w => routinesKey(w) === rid).sort((a, b) => workoutAt(b) - workoutAt(a)).slice(0, 8)
    if (past.length >= 4 && sessionVolume(workout, S) > 1.1 * median(past.map(w => sessionVolume(w, S)))) {
      facts.push({ kind: 'todayVsUsual', vals: { name: workout.name } })
    }
  }
  facts.push(...rungsCrossed(lifetime(S, saved), lifetime(S, all)))
  const left = workoutsLeft(S2, day)
  if (left) facts.push({ kind: 'weekLeft', vals: { left: left.left } })
  const prs = workout?.prs || []
  const recName = prs.length === 1 ? exName(S, prs[0]) : ''
  if (prs.length && (prs.length > 1 || recName)) facts.push({ kind: 'records', vals: { n: prs.length, name: recName } })
  return facts
}
