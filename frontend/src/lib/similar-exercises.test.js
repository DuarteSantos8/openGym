import { describe, expect, it } from 'vitest'
import { muscleOverlap, byOverlap } from './similar-exercises.js'
import { relatedSubstitutes } from './exercise-substitutes.js'
import { backupSuggestions } from './backup-suggestions.js'
import { EXIDX } from './exercises.js'

// Custom exercises carry their own weights, so each score is known exactly.
const ex = (id, muscleWeights, extra = {}) => ({ id, n: id, custom: true, tg: 'chest', cat: 'strength', eq: 'barbell', muscleWeights, ...extra })
const press = ex('press', { chest: 1, 'front-delts': 0.5, triceps: 0.5 })
const fly = ex('fly', { chest: 1, 'front-delts': 0.25 })
const dip = ex('dip', { chest: 0.5, triceps: 1 })
const curl = ex('curl', { biceps: 1 }, { tg: 'biceps' })

describe('muscleOverlap (O4)', () => {
  it('is 1 for the same muscles and 0 for none shared', () => {
    expect(muscleOverlap(press, press)).toBe(1)
    expect(muscleOverlap(press, curl)).toBe(0)
  })
  it('is symmetric', () => {
    expect(muscleOverlap(press, fly)).toBe(muscleOverlap(fly, press))
    expect(muscleOverlap(dip, press)).toBe(muscleOverlap(press, dip))
  })
  it('is the shared weight over the combined weight', () => {
    // min: chest 1 + delts 0.25 = 1.25; max: chest 1 + delts 0.5 + triceps 0.5 = 2
    expect(muscleOverlap(press, fly)).toBeCloseTo(0.625)
    // min: chest 0.5 + triceps 0.5 = 1; max: chest 1 + delts 0.5 + triceps 1 = 2.5
    expect(muscleOverlap(press, dip)).toBeCloseTo(0.4)
  })
  it('is 0 for an exercise with no muscle data, or none at all', () => {
    expect(muscleOverlap(press, { id: 'x', custom: true })).toBe(0)
    expect(muscleOverlap(press, null)).toBe(0)
  })
  it('scores catalogue exercises from their own weights', () => {
    // A barbell bench press is closer to a dumbbell bench press than to a barbell curl.
    expect(muscleOverlap(EXIDX['0025'], EXIDX['0289'])).toBeGreaterThan(muscleOverlap(EXIDX['0025'], EXIDX['0031']))
  })
})

describe('byOverlap', () => {
  it('puts the closest first and keeps the given order on a tie', () => {
    const twin = ex('twin', { chest: 1, 'front-delts': 0.25 })
    expect(byOverlap([dip, fly, twin, curl], press).map(e => e.id)).toEqual(['fly', 'twin', 'dip', 'curl'])
  })
  it('returns a new array and leaves the list alone', () => {
    const list = [dip, fly]
    expect(byOverlap(list, press)).not.toBe(list)
    expect(list.map(e => e.id)).toEqual(['dip', 'fly'])
  })
})

describe('suggestions rank by overlap after the reviewed families', () => {
  it('related substitutes lead with the closest muscles', () => {
    expect(relatedSubstitutes([dip, fly], press).map(e => e.id)).toEqual(['fly', 'dip'])
  })
  it('a reviewed family still comes before a closer stranger', () => {
    // 0289 is in the bench press's family; a custom twin of the bench press is not.
    const twin = { ...EXIDX['0025'], id: 'twin', custom: true, muscleWeights: { ...Object.fromEntries(Object.entries(EXIDX['0025'].muscleWeights || {})) } }
    const out = backupSuggestions([twin, EXIDX['0289']], EXIDX['0025'], { n: 2 })
    expect(out[0].id).toBe('0289')
  })
})
