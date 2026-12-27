// A calm Home for a new profile (1.4.9): cards appear when there is a reason for them.
//
//   S.calmHome: true   set by freshState (store/useStore.js) on a profile started from nothing.
//
// An optional mark, never cleared and never set on a profile that has none: one from before 1.4.9
// keeps every card exactly as it was, and an older app carries the mark along untouched. Everything
// else is worked out from what the profile holds. No module is switched off for anyone.
//
//  - Before the first finished workout: the week, the plan card and the seasonal card. Of the cards
//    below them only one already in use (a weigh-in, a measurement, a streak switched on for sport).
//  - The gym check-in with its locker line: once a code is saved, or its module was switched on by
//    hand. Settings → Look & Home → Check in leads there before that.
//  - The streak question: after STREAK_ASK_FROM workouts, when there is a streak to be strict about.
//    This one goes for every profile that has not answered it yet.
import { MODULE_IDS } from './modules.js'
import { isCustom } from './page-layout.js'
import { activitiesOf } from './activities.js'
import type { State } from '../types/model.ts'

export const STREAK_ASK_FROM = 3

type Profile = Partial<State> | null | undefined
const count = (v: unknown): number => (Array.isArray(v) ? v.length : 0)

/** A new profile that has not finished a workout yet. */
export const beforeFirstWorkout = (S: Profile): boolean => S?.calmHome === true && !count(S.workouts)

// "Everything" writes every module, the check-in with it: that is a preset, not a switch flipped by hand.
function checkinByHand(S: Profile): boolean {
  const m = S?.modules as Record<string, boolean> | undefined
  return m?.checkin === true && !MODULE_IDS.every(id => m[id] === true)
}

/** Whether Home has a reason yet to show the card `id` (lib/page-layout.js); its module has its own say. */
export function homeCardDue(S: Profile, id: string): boolean {
  if (S?.calmHome !== true) return true
  if (id === 'checkin') return count(S.gymCards) > 0 || checkinByHand(S)
  if (!beforeFirstWorkout(S)) return true
  // Switched on in Settings: sport or recovery counts for the streak, or its weekly sets line.
  if (id === 'streak') return S.activityStreak === true || S.recoveryStreak === true || S.homeMuscleSets === true
  if (id === 'bodyweight') return count(S.bodyweight) > 0 || !!S.targetW
  return id === 'measurements' && count(S.measurements) > 0
}

/**
 * Whether Stats is the calm page of a new profile (1.4.10): one card that says what appears there and
 * when, instead of a column of empty ones. Until the first workout, and never on a page the person
 * arranged (Customize). After that it is the page everyone has.
 */
export const calmStats = (S: Profile): boolean => beforeFirstWorkout(S) && !isCustom(S, 'stats')

/** Of the cards a calm Stats page can draw without a workout, whether `id` has something to show. */
export function statsCardDue(S: Profile, id: string): boolean {
  if (id === 'bodyweight') return count(S?.bodyweight) > 0 || !!S?.targetW
  return id === 'activity' && activitiesOf(S).length > 0
}

/** Whether Home asks how strict the streak should be (components/StreakRule.jsx). */
export const streakRuleDue = (S: Profile): boolean => S?.streakRuleAsk === true && !S.streakRule && count(S.workouts) >= STREAK_ASK_FROM
