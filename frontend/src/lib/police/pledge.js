// The pledge (BadgeFit): the small yes at the end of the welcome. The member says, in their own
// terms, when they sit the test and when they train; holding the button signs it, and their crew
// sees that they pledged. Breaking it costs nothing and is never thrown back at anyone: it can be
// taken down in My PCT. Pure.
import { testNameOf } from './road.js'

const longDay = iso => new Date(iso + 'T12:00:00Z').toLocaleDateString('en-AU', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' })
const WHEN = { morning: 'mornings', lunch: 'at lunch', evening: 'evenings', shifts: 'around my shifts' }

/** "I'm sitting the PCT on Sunday 20 December", or the Academy's, or no date yet. */
export function pledgeText(P) {
  const academy = P?.track === 'academy' || P?.afterTest === 'passed'
  if (academy) return P?.testDate ? `I start the Academy on ${longDay(P.testDate)}` : "I'm getting ready for the Academy"
  return P?.testDate ? `I'm sitting the ${testNameOf(P)} on ${longDay(P.testDate)}` : `I'm training for the ${testNameOf(P)}, starting today`
}

/** "Four sessions a week, mornings. Ten minutes today." `fresh`: nothing trained yet. */
export function pledgeSub(P, { fresh = false } = {}) {
  const when = WHEN[P?.trainAt] ? `, ${WHEN[P.trainAt]}` : ''
  return `Four sessions a week${when}.${fresh ? ' Ten minutes today.' : ''}`
}

/** The police patch that signs it, and the one that takes it down. */
export const signPatch = (P, today) => ({ pledge: { at: today, test: P?.testDate || null } })
export const unsignPatch = () => ({ pledge: null })
export const hasPledged = P => !!P?.pledge?.at
