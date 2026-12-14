// A food typed in by hand, as an entry of the canonical diary.
//
// The manual form asks for the label's values per 100 and the amount that was eaten. The diary
// keeps what was eaten: the totals of that amount. A value the label does not give stays
// unknown: absent from the entry, never a zero.
//
// The check is the old diary's (lib/nutrition-diary.js), so the reasons a person reads are the
// same words as before.

import { foodEntryProblem } from '../nutrition-diary.js'
import { createEntry } from './entry.js'

// The nutrients the diary keeps, and the names the old diary gave them.
const CANONICAL = { kcal: 'energyKcal', proteinG: 'proteinG', carbohydrateG: 'carbohydrateG', fatG: 'fatG' }

// A value nobody gave is unknown, not a zero. A blank field is blank, not 0.
const num = v => (v == null || v === '' || (typeof v === 'string' && !v.trim()) ? null : Number.isFinite(Number(v)) ? Number(v) : Number.NaN)

/**
 * The canonical entry of a food typed in by hand.
 *
 * `input` is the old diary's shape: { d, meal, name, amount, basis, per100 }. Throws with the
 * reason a person can read when the entry cannot be made.
 */
export function manualEntry(input, { now = new Date(), timeZone } = {}) {
  const problem = foodEntryProblem(input)
  if (problem) throw new Error(problem)
  const amount = Number(input.amount)
  const totals = {}
  for (const [from, to] of Object.entries(CANONICAL)) {
    const value = num(input.per100?.[from])
    if (value == null) continue
    totals[to] = value * amount / 100
  }
  return createEntry({
    label: String(input.name).trim(), day: input.d, meal: input.meal, amount,
    unit: input.basis === 'ml' ? 'mL' : 'g', ...totals,
  }, { now, timeZone })
}
