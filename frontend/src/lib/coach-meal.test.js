// The meal the Coach proposes for the food diary (components/CoachActions.jsx): the entries it
// writes, and the ids that keep a confirmed meal from becoming two rows.
import { describe, it, expect } from 'vitest'
import { mealEntries, mealCardId, mealEntryId, MEAL_NUTRIENTS } from './coach-meal.js'
import { normalizeEntry } from './nutrition/entry.js'

const action = (over = {}) => ({
  type: 'meal', day: '2026-12-13', meal: 'lunch',
  items: [
    { label: 'Oats', amount: 80, unit: 'g', energyKcal: 300, proteinG: 10, carbohydrateG: 50, fatG: 6 },
    { label: 'Milk', amount: 200, unit: 'ml', proteinG: 7 }
  ],
  ...over
})

describe('the meal the Coach proposed', () => {
  it('files one entry per food, on the day and the meal it named', () => {
    const entries = mealEntries(action())
    expect(entries).toHaveLength(2)
    expect(entries[0]).toMatchObject({
      day: '2026-12-13', meal: 'lunch', label: 'Oats', amountG: 80,
      energyKcal: 300, proteinG: 10, carbohydrateG: 50, fatG: 6
    })
    expect(entries[1]).toMatchObject({ label: 'Milk', amountMl: 200, proteinG: 7 })
    for (const entry of entries) {
      expect(entry.source).toBe('coach')
      expect(entry.sourceSnapshot).toBeUndefined()
      expect(normalizeEntry(entry).supported).toBe(true)
    }
  })

  it('a nutrient the Coach did not give stays unknown, never a zero', () => {
    const [milk] = mealEntries(action({ items: [{ label: 'Milk', amount: 200, unit: 'ml', proteinG: 7 }] }))
    expect(milk.proteinG).toBe(7)
    for (const key of MEAL_NUTRIENTS.filter(k => k !== 'proteinG')) expect(key in milk).toBe(false)
  })

  it('the same meal always gets the same ids, so confirming twice writes one row', () => {
    const first = mealEntries(action())
    const again = mealEntries(action())
    expect(again.map(e => e.id)).toEqual(first.map(e => e.id))
    expect(new Set(first.map(e => e.id)).size).toBe(2)
    // Another meal, or the same meal with another food, is another card.
    expect(mealCardId(action({ meal: 'dinner' }))).not.toBe(mealCardId(action()))
    expect(mealEntries(action({ items: [{ label: 'Rice', amount: 80, unit: 'g' }] }))[0].id).not.toBe(first[0].id)
  })

  it('the ids are ids the diary takes', () => {
    const id = mealEntryId(mealCardId(action()), 0)
    expect(id).toMatch(/^[\da-f]{8}-[\da-f]{4}-4[\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12}$/)
    expect(mealEntryId(mealCardId(action()), 1)).not.toBe(id)
  })

  it('two cards with the same food are two cards, and each writes its own entries', () => {
    // The same banana at 10:00 and again at 16:00, proposed in two answers. The food does
    // not name the card: the line each card arrived in does.
    const one = mealEntries(action(), { owner: { id: 'm1', index: 0 } })
    const two = mealEntries(action(), { owner: { id: 'm2', index: 0 } })
    expect(two.map(e => e.id)).not.toEqual(one.map(e => e.id))
    expect(new Set([...one, ...two].map(e => e.id)).size).toBe(4)
  })

  it('the same card writes the same entries every time it is confirmed', () => {
    const owner = { id: 'm1', index: 0 }
    const first = mealEntries(action(), { owner })
    const again = mealEntries(action(), { owner })
    expect(again.map(e => e.id)).toEqual(first.map(e => e.id))
  })

  it('a serving the Coach does not weigh is filed without an amount', () => {
    const [rice] = mealEntries(action({ items: [{ label: 'Rice', amount: 2, unit: 'serving', energyKcal: 200 }] }))
    // The diary keeps a serving as a count and what one serving weighs (entry.js servingAmount),
    // and the Coach said neither, so there is no weight to file.
    expect(rice.amountG).toBeUndefined()
    expect(rice.amountMl).toBeUndefined()
    expect(rice.serving).toBeUndefined()
    expect(rice.energyKcal).toBe(200)
    expect(normalizeEntry(rice).supported).toBe(true)
  })
})
