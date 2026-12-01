// Apple's own rating prompt (BadgeFit, ReviewAskPlugin.swift), asked only after a real win: a
// personal best, or a week's stripe earned. Never in the first week, never before five sessions,
// never rewarded, and not again for months; Apple also shows it at most three times a year and
// decides whether it shows at all. The app never learns what anyone answered.
import { MOBILE } from '../mobile.js'

const KEY = 'badgefit_review_ask'
export const REVIEW_GAP_DAYS = 120
const days = (a, b) => Math.round((Date.parse(b + 'T00:00:00Z') - Date.parse(a + 'T00:00:00Z')) / 86400000)

/** Whether a win today may bring the prompt: five sessions, a week in, months since the last ask. */
export function shouldAsk({ sessions = 0, firstDay = null, last = null, today }) {
  if (sessions < 5 || !firstDay || days(firstDay, today) < 7) return false
  return !last || days(last, today) >= REVIEW_GAP_DAYS
}

/** Asks, when shouldAsk says so, on the phone app only. True when the prompt was asked for. */
export async function askForReview(S, today) {
  if (!MOBILE) return false
  let last = null
  try { last = localStorage.getItem(KEY) } catch { /* private mode */ }
  const firstDay = (S?.workouts || []).reduce((a, w) => (w?.d && (!a || w.d < a) ? w.d : a), null)
  if (!shouldAsk({ sessions: (S?.workouts || []).length, firstDay, last, today })) return false
  try {
    const { registerPlugin } = await import('@capacitor/core')
    await registerPlugin('ReviewAsk').ask()
    try { localStorage.setItem(KEY, today) } catch { /* private mode */ }
    return true
  } catch { return false }
}
