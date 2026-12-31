import { describe, expect, it } from 'vitest'
import { workoutsCSV, WORKOUT_COLUMNS } from './export-csv.js'
import { parseWorkoutCSV, parseCSV, mergeImport } from './import-csv.js'

// Reddit band colours: the CSV says "Red + Yellow" and our importer gives the set its bands back.
const BANDS = [{ id: 'y', name: 'Yellow', color: '#f2c94c' }, { id: 'r', name: 'Red', color: '#eb5757' }]
const S = { unit: 'kg', bands: BANDS, workouts: [{ id: 'w', d: '2026-11-01', start: 0, end: 0, name: 'Pull', entries: [
  { id: '0005', target: { mode: 'reps' }, sets: [{ w: 0, r: 15, bands: ['r', 'y'], done: true }, { w: 0, r: 12, done: true }] },
] }] }

describe('bands in the CSV', () => {
  it('writes the names in a column of their own, blank for a set without', () => {
    const rows = parseCSV(workoutsCSV(S).replace(/^﻿/, ''))
    const col = rows[0].indexOf('bands')
    expect(col).toBe(WORKOUT_COLUMNS.indexOf('bands'))
    expect(rows.slice(1).map(r => r[col])).toEqual(['Red + Yellow', ''])
  })

  it('reads them back onto the set, matched to the bands this profile has', () => {
    const back = parseWorkoutCSV(workoutsCSV(S), { unit: 'kg', bands: BANDS })
    expect(back.workouts[0].entries[0].sets.map(s => s.bands)).toEqual([['r', 'y'], undefined])
    expect(back.bands).toBeUndefined()
  })

  it('a band the profile lacks comes in as a new one', () => {
    const back = parseWorkoutCSV(workoutsCSV(S), { unit: 'kg', bands: [] })
    expect(back.bands.map(b => b.name)).toEqual(['Red', 'Yellow'])
    const into = { unit: 'kg', workouts: [], customEx: [], exWeights: {}, bands: [] }
    mergeImport(into, back)
    expect(into.bands.map(b => b.name)).toEqual(['Red', 'Yellow'])
    expect(into.workouts[0].entries[0].sets[0].bands).toEqual(into.bands.map(b => b.id))
  })

  it('keeps bands on rebuilt per-side rep sets across a round trip', () => {
    const sided = {
      unit: 'kg',
      bands: BANDS,
      workouts: [{
        id: 'w2', d: '2026-11-02', start: 0, end: 0, name: 'Arms',
        entries: [{
          id: '0294',
          target: { mode: 'reps', side: true },
          sets: [{
            done: true, w: 10, r: 20, bands: ['r', 'y'],
            sides: { L: { w: 10, r: 10, done: true }, R: { w: 10, r: 10, done: true } },
          }],
        }],
      }],
    }
    const back = parseWorkoutCSV(workoutsCSV(sided), { unit: 'kg', bands: BANDS })
    expect(back.workouts[0].entries[0].sets).toHaveLength(1)
    expect(back.workouts[0].entries[0].sets[0].bands).toEqual(['r', 'y'])
    expect(back.workouts[0].entries[0].sets[0].sides.L).toMatchObject({ w: 10, r: 10, done: true })
    expect(back.workouts[0].entries[0].sets[0].sides.R).toMatchObject({ w: 10, r: 10, done: true })
  })
})

// A band's rated range (lib/bands.js bandRangeKg): the set's bands added up, in the row's unit.
describe('band ranges in the CSV', () => {
  const ranged = {
    ...S,
    bands: [{ id: 'y', name: 'Yellow', color: '#f2c94c', kg: 10 }, { id: 'r', name: 'Red', color: '#eb5757', kg: 15 }],
    bandRanges: { r: { lo: 10, hi: 20, mid: 15 } },
  }
  const cells = state => {
    const rows = parseCSV(workoutsCSV(state).replace(/^\uFEFF/, ''))
    const lo = rows[0].indexOf('range_low'), hi = rows[0].indexOf('range_high')
    return rows.slice(1).map(r => [r[lo], r[hi]])
  }

  it('writes range_low and range_high, a single resistance as both, blank without bands', () => {
    expect(cells(ranged)).toEqual([['20', '30'], ['', '']])
    expect(cells({ ...ranged, unit: 'lb' })).toEqual([['44.09', '66.14'], ['', '']])
  })

  it('leaves them blank when a band has no resistance', () => {
    expect(cells(S)).toEqual([['', ''], ['', '']])
  })

  it('the importer reads the sets back as before and leaves the bands alone', () => {
    const back = parseWorkoutCSV(workoutsCSV(ranged), { unit: 'kg', bands: ranged.bands })
    expect(back.workouts[0].entries[0].sets.map(s => s.bands)).toEqual([['r', 'y'], undefined])
    expect(back.bands).toBeUndefined()
  })
})
