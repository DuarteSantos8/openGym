import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { ONE_BELL } from './one-bell.ts'
import { bellsIn, volumeFactor, ownedWeightsFor } from './dumbbells.ts'
import { workoutVolume, setLabel } from './history.ts'

const read = id => JSON.parse(readFileSync(new URL(`../../../catalogue/exercises/${id}.json`, import.meta.url)))
const set = (w, r) => ({ w, r, done: true })

describe('exercises done with one bell (#2097)', () => {
  it('every listed exercise says so in its own catalogue text', () => {
    expect(ONE_BELL.size).toBeGreaterThan(200)
    for (const id of ONE_BELL) {
      const d = read(id)
      const text = [d.description, ...(d.instructions || [])].join(' ')
      expect(['dumbbell', 'kettlebell'], id).toContain(d.equipment)
      expect(/(dumbbell|kettlebell|\bbell\b)/i.test(text), id).toBe(true)
      expect(/dumbbells|kettlebells|in each hand|both (dumb|kettle)bells/i.test(text), id).toBe(false)
    }
  })
  it('the assisted Bulgarian split squat with Each counts its one dumbbell once', () => {
    const w = target => ({ entries: [{ id: '4443', target: { mode: 'reps', side: true, ...target }, sets: [set(7.5, 20), set(7.5, 20)] }] })
    expect(workoutVolume(w({ dbLoad: 'each' }))).toBe(300)
    expect(workoutVolume(w({ dbLoad: 'total' }))).toBe(300)
    expect(volumeFactor({ id: '4443', target: { dbLoad: 'each' } })).toBe(1)
  })
  it('a split squat with a dumbbell in each hand still counts both', () => {
    expect(bellsIn({ id: '0410', side: true })).toBe(2)
  })
  it('one bell has no "each" to say, and a total does not ask for pairs', () => {
    expect(setLabel('0375', set(20, 8), { mode: 'reps', dbLoad: 'each' })).toBe('20×8')
    expect(ownedWeightsFor({ unit: 'kg', dumbbells: { kg: { weights: [10, 20] } } }, { id: '0375', dbLoad: 'total' })).toEqual([10, 20])
  })
})
