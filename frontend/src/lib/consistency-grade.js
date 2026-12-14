// N12 (round 2, the Strength Journeys idea): how consistent the training was over the last 4, 13,
// 26 and 52 finished weeks, as a letter against one stated target.
//
// The target is the number of days the week plan trains (only routines that still exist count;
// a rotation counts its sessions instead of the weekdays its routines kept), or one workout a week
// without a plan, which is what the streak asks. Each finished week scores
// the share of that target it trained, capped at 1: two of three planned days is two thirds, a
// fifth workout on top adds nothing. A week that fell short and carries a sick, travel or injured
// note (lib/day-notes.js, the streak's excuse tags) is left out, as out of your hands; a rest note
// is a choice and stays in. The week in progress is never graded, and a window is only graded once
// the history covers all of it. Pure: the Stats card reads it.
import { weekKey, weekStartOf, todayISO } from './format.js'
import { workoutDay } from './history.js'
import { queueOf } from './queue.js'
import { EXCUSE_TAGS } from '../../../api/domain/streak.js'

export const GRADE_WINDOWS = [4, 13, 26, 52]
const GRADES = [[0.9, 'A'], [0.75, 'B'], [0.6, 'C'], [0.4, 'D']]
export const gradeOf = share => (GRADES.find(([min]) => share >= min) || [0, 'F'])[1]

const DAY = 86400000
const weeksBack = (key, n) => new Date(Date.parse(key + 'T12:00:00Z') - n * 7 * DAY).toISOString().slice(0, 10)

/** { n, from: 'plan' | 'default' }: the workouts a week the grades are measured against. */
export function weeklyTarget(S) {
  const ids = new Set((S?.routines || []).map(r => r.id))
  // A rotation (S.queue, lib/queue.js) is a week of sessions with no weekday: its routines no
  // longer train on the weekdays they kept (effectiveRoutineIds in history.js hides them), and
  // each of its sessions is a workout of the week.
  const rotation = queueOf(S)?.ids || []
  const days = Object.values(S?.week || {})
    .filter(list => [].concat(list || []).some(id => ids.has(id) && !rotation.includes(id))).length + rotation.length
  return days > 0 ? { n: Math.min(7, days), from: 'plan' } : { n: 1, from: 'default' }
}

/**
 * @returns {{ weeks: number, share: number, grade: string, counted: number }[]} one per window the
 *   history covers, shortest first; `counted` is the weeks graded (excused ones left out).
 */
export function consistencyGrades(S, today = todayISO()) {
  const ws = weekStartOf(S)
  const current = weekKey(today, ws)
  const perWeek = new Map()
  let first = null
  for (const w of S?.workouts || []) {
    const d = workoutDay(w)
    if (!d || d > today) continue
    const k = weekKey(d, ws)
    perWeek.set(k, (perWeek.get(k) || 0) + 1)
    if (first == null || k < first) first = k
  }
  if (first == null) return []
  const excused = new Set()
  const notes = S?.dayNotes && typeof S.dayNotes === 'object' && !Array.isArray(S.dayNotes) ? S.dayNotes : {}
  for (const [iso, n] of Object.entries(notes)) {
    if (/^\d{4}-\d{2}-\d{2}$/.test(iso) && n && EXCUSE_TAGS.includes(n.tag)) excused.add(weekKey(iso, ws))
  }
  const target = weeklyTarget(S).n
  const out = []
  for (const weeks of GRADE_WINDOWS) {
    if (weeksBack(current, weeks) < first) break
    let sum = 0
    let counted = 0
    for (let i = 1; i <= weeks; i++) {
      const k = weeksBack(current, i)
      const score = Math.min(1, (perWeek.get(k) || 0) / target)
      if (score < 1 && excused.has(k)) continue
      sum += score
      counted++
    }
    if (!counted) continue
    const share = sum / counted
    out.push({ weeks, share, grade: gradeOf(share), counted })
  }
  return out
}
