import { describe, it, expect } from 'vitest'
import { trainedLifts } from './trained-lifts.ts'

const w = (...ids) => ({ entries: ids.map(id => ({ id })) })

describe('trainedLifts', () => {
  it('is empty for an empty or missing log', () => {
    expect(trainedLifts(null)).toEqual([])
    expect(trainedLifts({ workouts: [] })).toEqual([])
    expect(trainedLifts({ workouts: [{}, { entries: null }] })).toEqual([])
  })
  it('puts the most trained first, each id once', () => {
    expect(trainedLifts({ workouts: [w('a', 'b'), w('b'), w('b', 'c'), w('c')] })).toEqual(['b', 'c', 'a'])
  })
  it('keeps hidden ids, ahead of the rest, even past the limit or never logged', () => {
    expect(trainedLifts({ workouts: [w('a'), w('a', 'b')] }, ['z', 'b'], 1)).toEqual(['z', 'b', 'a'])
  })
})
