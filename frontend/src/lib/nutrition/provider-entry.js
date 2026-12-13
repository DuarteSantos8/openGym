// A food from a provider's own library (the user's NutriTrace), as an entry of the canonical
// diary.
//
// The diary keeps what was eaten: the totals of the amount that was chosen, not the values per
// 100 the library states. A value the library does not state stays unknown: absent from the
// entry, never a zero.
//
// Where it came from is kept: the provider's own id and the food's id in that library, so the
// same food imported again is recognised and does not become a second row. The canonical source
// snapshot (lib/nutrition/food-source.js) knows Open Food Facts only, so there is no snapshot
// here: the food's name and its numbers are kept, and its brand travels with the name.

import { AMOUNT_MAX, nutriTraceProblem } from '../nutrition-diary.js'
import { visibleOptionalEntries } from '../sync-merge.js'
import { createEntry, normalizeEntry } from './entry.js'
import { addEntry } from './diary.js'

// The provider's own id, the one the connection and the server use for NutriTrace.
export const NUTRITRACE_SOURCE = 'nutritrace'

// The nutrients the diary keeps, and the names the library states them under.
const CANONICAL = { kcal: 'energyKcal', proteinG: 'proteinG', carbohydrateG: 'carbohydrateG', fatG: 'fatG' }
const num = v => (v == null || v === '' ? null : Number.isFinite(Number(v)) ? Number(v) : Number.NaN)
const text = (v, max) => (typeof v === 'string' ? v.trim().slice(0, max) : '')

/**
 * The canonical entry of a food of the user's NutriTrace library, or null for one the diary
 * cannot take: a food measured in cups or pieces has no grams without a density, and one whose
 * values per 100 no food could have is refused as a whole.
 */
export function nutriTraceEntry(food, { day, meal, amount, now = new Date(), timeZone } = {}) {
  if (nutriTraceProblem(food)) return null
  const name = text(food?.name, 80)
  // A food without an id cannot say where it came from: it is not written.
  if (!name || food?.id == null || food.id === '') return null
  const size = Number(amount)
  // The same limit, and the same words, as the food typed in by hand.
  if (!(size > 0) || size > AMOUNT_MAX) throw new Error(`Enter an amount between 1 and ${AMOUNT_MAX}`)
  const brand = text(food?.brand, 60)
  const per = food.per100 || {}
  const totals = {}
  for (const [from, to] of Object.entries(CANONICAL)) {
    const value = num(per[from])
    if (value == null) continue
    totals[to] = value * size / 100
  }
  const entry = createEntry({
    label: brand ? `${name} (${brand})` : name, day, meal, amount: size,
    unit: food.basis === '100ml' ? 'mL' : 'g', ...totals,
  }, { now, timeZone, source: NUTRITRACE_SOURCE, externalId: String(food.id) })
  // A food that came from a provider's library was not typed in by hand.
  entry.createdBy = 'provider-import'
  return entry
}

/**
 * Is this provider's food already in that meal of that day?
 *
 * The same food from the same source, in the same meal of the same day, is one row: importing it
 * again does not duplicate it. Another meal or another day is another row, as it always was. An
 * entry that was removed is not there any more, and neither is a row the diary cannot read
 * (normalizeEntry): the diary leaves it out of the day, so it cannot say the food is logged.
 */
export function providerEntryLogged(S, { source, externalId, day, meal }) {
  return visibleOptionalEntries(S, 'nutritionEntries').some(e =>
    e?.source === source && e?.externalId === externalId && e?.day === day && e?.meal === meal && normalizeEntry(e).supported)
}

/**
 * Writes a provider's food into the diary, unless it is already there.
 *
 * The same food from the same source, in the same meal of the same day, is one row: importing it
 * again does not duplicate it, and the person is told it is there.
 */
export function addProviderEntry(S, entry) {
  if (providerEntryLogged(S, { source: entry?.source, externalId: entry?.externalId, day: entry?.day, meal: entry?.meal }))
    throw new Error('duplicate')
  addEntry(S, entry)
}
