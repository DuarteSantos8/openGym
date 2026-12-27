import { describe, expect, it } from 'vitest'
import { cascadeEntryWeight } from './backoff-cascade.ts'
import { readSession } from './progression.ts'
import type { Entry, State } from '../types/model.ts'

const LIFT = '0025'
const CURL = '0315'
const state = (extra = {}) => ({ unit: 'kg', workouts: [], routines: [], ...extra } as State)

describe('cascadeEntryWeight', () => {
  it('keeps a corrected completed top and its derived thresholds aligned', () => {
    const entry = {
      id: LIFT,
      target: { mode: 'reps', sets: 3, reps: 6, weight: 15, inc: 2.5, backoff: true, rowWeights: [15, 12.5, 10] },
      sets: [{ w: 20, r: 6, done: true }, { w: 17.5, r: 6 }, { w: 15, r: 6 }],
    } as Entry
    const out = cascadeEntryWeight(state(), entry, 0, 20, undefined, 15)
    expect(out.sets.map(row => row.w)).toEqual([20, 17.5, 15])
    expect(out.target?.rowWeights).toEqual([20, 17.5, 15])
    const completed = { ...entry, ...out, sets: out.sets.map(row => ({ ...row, done: true })) }
    expect(readSession(completed).ok).toBe(true)
  })

  it('uses the saved gym inventory during a historical edit', () => {
    const entry = {
      id: CURL,
      target: { mode: 'reps', sets: 3, reps: 6, weight: 15, inc: 2.5, backoff: true, rowWeights: [15, 12.5, 10] },
      sets: [{ w: 17.5, r: 6, done: true }, { w: 12.5, r: 6 }, { w: 10, r: 6 }],
    } as Entry
    const S = state({
      activeEquipId: 'B',
      active: { editingWorkoutId: 'w1', gym: { id: 'A', name: 'A' }, entries: [] },
      dumbbells: { kg: { weights: [10, 15], _ts: 1 } },
      equipProfiles: [
        { id: 'A', dumbbells: { kg: { weights: [10, 12.5, 15, 17.5], _ts: 1 } } },
        { id: 'B', dumbbells: { kg: { weights: [10, 15], _ts: 1 } } },
      ],
    })
    const out = cascadeEntryWeight(S, entry, 0, 17.5, undefined, 15)
    expect(out.sets.map(row => row.w)).toEqual([17.5, 15, 12.5])
    expect(out.target?.rowWeights).toEqual([17.5, 15, 12.5])
  })

  it('uses the owned minimum instead of an unavailable arithmetic weight', () => {
    const entry = {
      id: CURL,
      target: { mode: 'reps', sets: 3, reps: 6, weight: 10, inc: 2.5, backoff: true, rowWeights: [15, 10, 10] },
      sets: [{ w: 10, r: 6 }, { w: 10, r: 6 }, { w: 10, r: 6 }],
    } as Entry
    const S = state({ dumbbells: { kg: { weights: [10, 15], _ts: 1 } } })
    const out = cascadeEntryWeight(S, entry, 0, 10, undefined, 15)
    expect(out.sets.map(row => row.w)).toEqual([10, 10, 10])
    expect(out.target?.rowWeights).toEqual([10, 10, 10])
    const completed = { ...entry, ...out, sets: out.sets.map(row => ({ ...row, done: true })) }
    expect(readSession(completed).ok).toBe(true)
  })
})
