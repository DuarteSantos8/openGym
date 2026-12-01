// How a member's Hayden looks (BadgeFit): his line colour and the gear he has earned. Pure.
//
// Every member gets their own line colour, picked from their account id, so two people side by
// side have different Haydens. A guest's Hayden is grey, with no gear: gear and colour come with
// an account. Gear is earned by what was actually done (lib/police/standards.js for the tests).
import { gearOf } from './kit.js'

// Clear colours that read on the off-white shell and glow on the navy visor.
export const LINE_COLOURS = ['#f2b81a', '#3fb6ff', '#2fd39a', '#ff7a59', '#b48cff', '#ff5fa2', '#20c3c3', '#9ccc3c', '#ff9f1c', '#6c8cff']
export const GUEST_COLOUR = '#9aa3b2'

/** The colour a member picked on My Hayden (S.police.botColour), else the one from their account. */
export function myColour(P, userId) {
  if (!userId) return GUEST_COLOUR
  return LINE_COLOURS.includes(P?.botColour) ? P.botColour : lineColour(userId)
}

/** A member's line colour from their account id (the same on every device), grey for a guest. */
export function lineColour(userId) {
  if (!userId) return GUEST_COLOUR
  let h = 0
  for (const c of String(userId)) h = (h * 31 + c.charCodeAt(0)) >>> 0
  return LINE_COLOURS[h % LINE_COLOURS.length]
}

const weekKey = iso => { const d = new Date(iso + 'T12:00:00'); d.setDate(d.getDate() - ((d.getDay() + 6) % 7)); return d.toISOString().slice(0, 10) }

/** How many different weeks have a session logged (the sweatband comes at 4). */
export const weeksTrained = S => new Set((S?.workouts || []).filter(w => w?.d).map(w => weekKey(w.d))).size

/**
 * The gear Hayden wears: every piece of kit earned (lib/police/kit.js, one real milestone each).
 * A guest earns it too, so the first session pays off before any account exists; it comes along
 * when they sign up.
 */
export function earnedGear(S, { today = new Date().toISOString().slice(0, 10) } = {}) {
  return gearOf(S, today)
}
