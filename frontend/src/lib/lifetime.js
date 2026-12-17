// Two small sums for Stats, both asked for on Discord and in Discussions:
//   lifetimeTotals — everything ever logged: workouts, work sets, hours in the gym, with a
//                    playful size for the total lifted ("about 9 blue whales")
//   cardioWeeks    — cardio minutes per week, this week and the ones before it, against an
//                    optional weekly goal (D#84: the 150 minutes a week health advice talks about)
// Pure, from the profile; nothing is stored.
import { doneUnits, workoutDuration } from './history.ts'
import { isWarmupRow } from './workout-model.ts'
import { cardioWeekTotals } from './cardio-goals.js'
import { todayISO, fmtNum } from './format.ts'
import { t } from './i18n-core.ts'

// A session longer than this is a timer left running, not training: it would add a day to the hours.
const LONGEST_MS = 6 * 3600e3

/**
 * { workouts, sets, extraSets, hours } over the whole history. `work` is the work-lens state
 * (lib/extra-sets.ts workState): its extra blocks add work sets but never workout count or hours.
 * Imported sessions without a clock add no hours.
 */
export function lifetimeTotals(S, work = S) {
  const list = Array.isArray(S?.workouts) ? S.workouts : []
  const workList = Array.isArray(work?.workouts) ? work.workouts : list
  let sets = 0, extraSets = 0, ms = 0
  for (const w of workList) {
    for (const e of w?.entries || []) for (const s of e?.sets || []) {
      if (!s || isWarmupRow(s)) continue
      const n = doneUnits(s)
      sets += n
      if (w?._extra === true) extraSets += n
    }
  }
  for (const w of list) {
    const d = workoutDuration(w)
    if (d >= 60000 && d <= LONGEST_MS) ms += d
  }
  return { workouts: list.length, sets, extraSets, hours: ms / 3600e3 }
}

// Things of a known weight, heaviest first, in kg: the line names the first one the total
// reaches. Written without plurals ("12×"), so every language reads it the same way.
export const LIKENESS = [
  { kg: 150000, line: n => (n === 1 ? t('About as heavy as a blue whale.') : t('About {0}× a blue whale.', fmtNum(n))) },
  { kg: 6000, line: n => (n === 1 ? t('About as heavy as an elephant.') : t('About {0}× an elephant.', fmtNum(n))) },
  { kg: 1500, line: n => (n === 1 ? t('About as heavy as a car.') : t('About {0}× a car.', fmtNum(n))) },
  { kg: 400, line: n => (n === 1 ? t('About as heavy as a grand piano.') : t('About {0}× a grand piano.', fmtNum(n))) },
]
/** The line for a total in kg, or '' below a grand piano. */
export function likenessOf(kg) {
  for (const l of LIKENESS) {
    const n = Math.floor(kg / l.kg)
    if (n >= 1) return l.line(n)
  }
  return ''
}

/**
 * Cardio minutes per week, oldest first, `weeks` of them ending with the current one:
 * [{ week, min }]. The weeks are the profile's (its first day of the week). Sport logged as an
 * activity counts too since 1.4.5 (lib/cardio-goals.js cardioWeekTotals, which this reads).
 */
export function cardioWeeks(S, { weeks = 8, today = todayISO() } = {}) {
  return cardioWeekTotals(S, { weeks, today }).map(w => ({ week: w.week, min: Math.round(w.by.any?.min || 0) }))
}

/** The any-cardio goal in minutes, or 0 for none (all the goals: lib/cardio-goals.js cardioGoalsOf). */
export const cardioGoalOf = S => {
  const n = Math.round(Number(S?.cardioGoal))
  return Number.isFinite(n) && n > 0 && n <= 3000 ? n : 0
}
