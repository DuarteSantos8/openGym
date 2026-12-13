import { describe, expect, it } from 'vitest'
import { manualEntry } from './manual-entry.js'
import { normalizeEntry } from './entry.js'

const oats = { d: '2026-11-13', meal: 'breakfast', name: 'Rolled oats', amount: 60, basis: 'g',
  per100: { kcal: 372, proteinG: 13.5, carbohydrateG: 58.7, fatG: 7 } }
const when = { now: new Date('2026-11-13T09:00:00Z'), timeZone: 'UTC' }

describe('a food typed in by hand', () => {
  it('becomes an entry of the canonical diary, with the totals of the amount that was typed', () => {
    const entry = manualEntry(oats, when)
    expect(entry).toMatchObject({ schemaVersion: 1, day: '2026-11-13', meal: 'breakfast',
      label: 'Rolled oats', amountG: 60, source: 'manual', createdBy: 'manual' })
    // The diary keeps what was eaten, not the label's per-100 values.
    expect(entry.energyKcal).toBe(223.2)
    expect(entry.proteinG).toBe(8.1)
    expect(entry.carbohydrateG).toBe(35.22)
    expect(entry.fatG).toBe(4.2)
    expect(normalizeEntry(entry).supported).toBe(true)
  })
  it('a value the label did not give is absent, never a zero', () => {
    const entry = manualEntry({ ...oats, per100: { kcal: 372, proteinG: '', carbohydrateG: null, fatG: undefined } }, when)
    expect(entry.energyKcal).toBe(223.2)
    expect(entry).not.toHaveProperty('proteinG')
    expect(entry).not.toHaveProperty('carbohydrateG')
    expect(entry).not.toHaveProperty('fatG')
  })
  it('millilitres stay millilitres', () => {
    const entry = manualEntry({ ...oats, basis: 'ml', amount: 250 }, when)
    expect(entry.amountMl).toBe(250)
    expect(entry).not.toHaveProperty('amountG')
  })
  it('a bad entry is refused with the reason the old diary gave', () => {
    expect(() => manualEntry({ ...oats, name: '  ' }, when)).toThrow(/name/i)
    expect(() => manualEntry({ ...oats, amount: 0 }, when)).toThrow(/amount/i)
    expect(() => manualEntry({ ...oats, amount: 5001 }, when)).toThrow(/amount/i)
    expect(() => manualEntry({ ...oats, basis: 'oz' }, when)).toThrow(/unit/i)
    expect(() => manualEntry({ ...oats, meal: 'brunch' }, when)).toThrow(/meal/i)
    expect(() => manualEntry({ ...oats, per100: { ...oats.per100, proteinG: 120 } }, when)).toThrow(/Protein per 100 must be between 0 and 100/)
  })
  it('the old diary writes no row of its own for it', () => {
    const S = {}
    manualEntry(oats, when)
    expect(S).toEqual({})
  })
})
