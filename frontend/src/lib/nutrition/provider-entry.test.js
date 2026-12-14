import { describe, expect, it } from 'vitest'
import { NUTRITRACE_SOURCE, addProviderEntry, nutriTraceEntry, providerEntryLogged } from './provider-entry.js'
import { normalizeEntry } from './entry.js'

const skyr = { id: '7', name: 'Skyr', brand: 'Arla', portion: 150, unit: 'g', basis: '100g',
  per100: { kcal: 63, proteinG: 11, carbohydrateG: 4, fatG: 0.2 }, perPortion: { kcal: 95, proteinG: 16.5, carbohydrateG: 6, fatG: 0.3 } }
const when = { now: new Date('2026-11-13T09:00:00Z'), timeZone: 'UTC' }
const where = { day: '2026-11-13', meal: 'breakfast', amount: 150 }

describe('a food from the NutriTrace library', () => {
  it('becomes an entry of the canonical diary that says where it came from', () => {
    const entry = nutriTraceEntry(skyr, { ...where, ...when })
    expect(entry).toMatchObject({ day: '2026-11-13', meal: 'breakfast', amountG: 150,
      source: NUTRITRACE_SOURCE, externalId: '7', createdBy: 'provider-import' })
    expect(entry.label).toBe('Skyr (Arla)')
    // The totals of the amount that was chosen, not the values per 100 the library states.
    expect(entry.energyKcal).toBe(94.5)
    expect(entry.proteinG).toBe(16.5)
    expect(entry.carbohydrateG).toBe(6)
    expect(entry.fatG).toBe(0.3)
    expect(normalizeEntry(entry).supported).toBe(true)
  })
  it('a value the library does not state is absent, never a zero', () => {
    const entry = nutriTraceEntry({ ...skyr, per100: { kcal: 63, proteinG: null, carbohydrateG: null, fatG: null } }, { ...where, ...when })
    expect(entry.energyKcal).toBe(94.5)
    expect(entry).not.toHaveProperty('proteinG')
    expect(entry).not.toHaveProperty('carbohydrateG')
    expect(entry).not.toHaveProperty('fatG')
  })
  it('a food the diary cannot weigh gives no entry at all', () => {
    expect(nutriTraceEntry({ ...skyr, unit: 'cup', basis: null, per100: null }, { ...where, ...when })).toBe(null)
    expect(nutriTraceEntry({ ...skyr, per100: { kcal: 5000, proteinG: null, carbohydrateG: null, fatG: null }, problem: 'implausible' }, { ...where, ...when })).toBe(null)
    expect(nutriTraceEntry({ ...skyr, name: '  ' }, { ...where, ...when })).toBe(null)
    // A food without an id cannot say where it came from: it is not written.
    expect(nutriTraceEntry({ ...skyr, id: undefined }, { ...where, ...when })).toBe(null)
  })
  it('an amount nobody can have is refused with the reason the hand-typed food gives', () => {
    expect(() => nutriTraceEntry(skyr, { ...where, ...when, amount: 0 })).toThrow(/amount between 1 and 5000/)
    expect(() => nutriTraceEntry(skyr, { ...where, ...when, amount: 5001 })).toThrow(/amount between 1 and 5000/)
    expect(() => nutriTraceEntry(skyr, { ...where, ...when, amount: NaN })).toThrow(/amount between 1 and 5000/)
  })
  it('millilitres stay millilitres', () => {
    const entry = nutriTraceEntry({ ...skyr, basis: '100ml' }, { ...where, ...when })
    expect(entry.amountMl).toBe(150)
    expect(entry).not.toHaveProperty('amountG')
  })
})

describe('the same food, imported again', () => {
  const entry = nutriTraceEntry(skyr, { ...where, ...when })
  const logged = { source: NUTRITRACE_SOURCE, externalId: '7', day: '2026-11-13', meal: 'breakfast' }
  it('in the same meal of the same day it is already there', () => {
    const S = { nutritionEntries: [entry] }
    expect(providerEntryLogged(S, logged)).toBe(true)
    expect(providerEntryLogged(S, { ...logged, meal: 'lunch' })).toBe(false)
    expect(providerEntryLogged(S, { ...logged, day: '2026-11-14' })).toBe(false)
    expect(providerEntryLogged(S, { ...logged, source: 'manual' })).toBe(false)
    expect(providerEntryLogged(S, { ...logged, externalId: '9' })).toBe(false)
  })
  it('an entry that was removed is not there any more', () => {
    const S = { nutritionEntries: [entry], deleted: { nutritionEntries: { [entry.id]: 5 } } }
    expect(providerEntryLogged(S, logged)).toBe(false)
  })
  it('a row the diary cannot read is not the food: the diary hides it, so it is not there', () => {
    // The same food in the same meal, but a row the diary does not support (a schema it does not
    // know): the diaries leave it out of the day (lib/nutrition-diary.js dayRows), so it cannot
    // be what says the food is already logged.
    const unreadable = { ...entry, id: '22222222-2222-4222-8222-222222222222', schemaVersion: 2 }
    expect(normalizeEntry(unreadable).supported).toBe(false)
    const S = { nutritionEntries: [unreadable] }
    expect(providerEntryLogged(S, logged)).toBe(false)
    addProviderEntry(S, entry)
    expect(S.nutritionEntries).toHaveLength(2)
  })
  it('a diary without it has nothing to dedupe', () => {
    expect(providerEntryLogged({}, logged)).toBe(false)
    expect(providerEntryLogged({ nutritionEntries: [] }, logged)).toBe(false)
  })
})

describe('writing a food of the library into the diary', () => {
  it('the same food in the same meal of the same day is written once', () => {
    const S = { nutritionEntries: [] }
    const entry = nutriTraceEntry(skyr, { ...where, ...when })
    addProviderEntry(S, entry)
    expect(S.nutritionEntries).toHaveLength(1)
    expect(() => addProviderEntry(S, { ...entry, id: '11111111-1111-4111-8111-111111111111' })).toThrow(/duplicate/)
    expect(S.nutritionEntries).toHaveLength(1)
  })
  it('another meal, or another day, is another row', () => {
    const S = { nutritionEntries: [] }
    addProviderEntry(S, nutriTraceEntry(skyr, { ...where, ...when }))
    addProviderEntry(S, nutriTraceEntry(skyr, { ...where, ...when, meal: 'lunch' }))
    addProviderEntry(S, nutriTraceEntry(skyr, { ...where, ...when, day: '2026-11-14' }))
    expect(S.nutritionEntries).toHaveLength(3)
  })
})
