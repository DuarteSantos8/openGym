// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest'
import { DEF } from '../store/useStore.js'
import { nextUpAfter } from './next-up.ts'

// 2026-12-23 is a Wednesday.
const TODAY = '2026-12-23'
const S = (over = {}) => ({ ...JSON.parse(JSON.stringify(DEF)),
  routines: [{ id: 'a', name: 'Full Body A', ex: [{ id: '0025', sets: 1 }] }, { id: 'c', name: 'Full Body C', ex: [{ id: '0047', sets: 1 }] }], ...over })
const did = ids => [{ id: 'w', d: TODAY, start: 1, end: 2, name: 'x', routineIds: ids, routineId: ids[0], entries: [{ id: '0025', sets: [{ w: 1, r: 1, done: true }] }] }]

describe('nextUpAfter', () => {
  it('names the next planned weekday', () => {
    expect(nextUpAfter(S({ week: { 3: ['a'], 5: ['c'] }, workouts: did(['a']) }), TODAY)).toEqual({ name: 'Full Body C', today: false, weekday: 5 })
  })
  it('the same weekday next week, on a one-day plan', () => {
    expect(nextUpAfter(S({ week: { 3: ['a'] }, workouts: did(['a']) }), TODAY)).toEqual({ name: 'Full Body A', today: false, weekday: 3 })
  })
  it('the other session of a day trained separately is still today', () => {
    expect(nextUpAfter(S({ week: { 3: ['a', 'c'] }, weekApart: { 3: true }, workouts: did(['a']) }), TODAY)).toEqual({ name: 'Full Body C', today: true, weekday: null })
  })
  it('a rotation goes by order and names no day', () => {
    const q = { ids: ['a', 'c'], startsOn: TODAY, since: 1, rotationId: 'r' }
    expect(nextUpAfter(S({ rotation: { id: 'r', sequence: ['a', 'c'], at: 0 }, scheduleMode: 'rotation', queue: q, workouts: did(['a']) }), TODAY)).toEqual({ name: 'Full Body C', today: false, weekday: null })
  })
  it('nothing without a plan', () => {
    expect(nextUpAfter(S({ workouts: did(['a']) }), TODAY)).toBeNull()
  })
})
