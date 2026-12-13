// The meal the Coach proposes for the food diary (api/coach/core/ask-actions.js): the card the
// person confirms, and the entries it writes into the canonical diary.
//
// The ids are derived from the card, not drawn at random: the same meal confirmed twice (a
// double tap, a replay of the chat) writes the same entries, and the diary's own duplicate
// guard (lib/nutrition/diary.js addEntry) keeps the second write from making a second row.
//
// Pure: no store, no clock of its own, nothing user-facing in it. The card's words live in the
// component that shows them (components/CoachActions.jsx).
import { createEntry } from './nutrition/entry.js'

export const MEAL_UNITS = ['g', 'ml', 'serving']
// The nutrients a meal item may carry (lib/nutrition/entry.js NUTRIENTS).
export const MEAL_NUTRIENTS = ['energyKcal', 'proteinG', 'carbohydrateG', 'fatG']

// A number the diary would take (lib/nutrition/entry.js number()).
const num = v => {
  if (typeof v === 'number') return Number.isFinite(v) ? v : null
  if (typeof v === 'string' && v.trim()) { const n = Number(v); return Number.isFinite(n) ? n : null }
  return null
}
// FNV-1a, four times over, so the id holds 64 bits of what it is derived from.
const hash = (s, seed) => {
  let h = seed >>> 0
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619) >>> 0 }
  return h >>> 0
}
const hex = n => (n >>> 0).toString(16).padStart(8, '0')
const digest = s => {
  let out = ''
  for (let k = 0; k < 4; k++) out += hex(hash(`${s}:${k}`, (2166136261 ^ Math.imul(k + 1, 0x9e3779b9)) >>> 0))
  return out
}

/** What the card is, in one string: the same meal always gets the same card id. */
export function mealKey(action) {
  const items = (action?.items || []).map(it => [it?.label, it?.amount, it?.unit, ...MEAL_NUTRIENTS.map(k => it?.[k])].join(':')).join('|')
  return `${action?.day || ''}|${action?.meal || ''}|${items}`
}

/** The card's own id. The same meal in the chat is the same card, on every device. */
export function mealCardId(action) {
  return 'meal-' + digest(mealKey(action)).slice(0, 16)
}

/** The id of one entry of that card: a UUID, so the diary takes it, and the same every time. */
export function mealEntryId(cardId, index) {
  const s = digest(`${cardId}:${index}`)
  // The shape lib/nutrition/entry.js expects of an id: a v4 UUID, with the version and the
  // variant bits set, so normalizeEntry() reads it as an entry this app wrote.
  const variant = ((parseInt(s[16], 16) & 3) | 8).toString(16)
  return `${s.slice(0, 8)}-${s.slice(8, 12)}-4${s.slice(13, 16)}-${variant}${s.slice(17, 20)}-${s.slice(20, 32)}`
}

/**
 * The canonical entries a meal card writes: one per item, filed on the day and the meal the
 * Coach named.
 *
 * The numbers are the Coach's estimates and the card says so. A nutrient it did not give stays
 * absent: the diary tells an unknown value from a missing one, never from a zero.
 *
 * A serving the Coach does not weigh is filed without an amount. The diary keeps a serving as
 * a count and what one serving weighs (lib/nutrition/entry.js servingAmount), and the Coach
 * said neither, so there is nothing to file but the food and its numbers — which is the
 * diary's own "amount unknown", not a made-up weight.
 */
export function mealEntries(action, { now = new Date(), timeZone } = {}) {
  const cardId = mealCardId(action)
  return (action?.items || []).map((it, i) => {
    const input = { label: String(it?.label || '').trim(), day: action?.day, meal: action?.meal }
    const unit = it?.unit
    if (unit === 'g') { input.amount = num(it.amount); input.unit = 'g' }
    else if (unit === 'ml') { input.amount = num(it.amount); input.unit = 'mL' }
    for (const k of MEAL_NUTRIENTS) { const v = num(it?.[k]); if (v != null) input[k] = v }
    const entry = createEntry(input, { now, timeZone, source: 'coach' })
    // The id the card and the item decide, so the same meal never becomes a second row.
    entry.id = mealEntryId(cardId, i)
    return entry
  })
}
