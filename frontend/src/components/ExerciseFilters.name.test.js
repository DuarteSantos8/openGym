// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest'
import { newExerciseName } from './ExerciseFilters.jsx'

describe('the name offered for your own exercise', () => {
  const found = [{ id: 'c1', n: 'Zercher March', custom: true }]
  it('is what you typed', () => expect(newExerciseName(found, ' zercher ')).toBe('zercher'))
  it('is left empty when a result already has exactly that name', () => {
    expect(newExerciseName(found, 'zercher march ')).toBe('')
    expect(newExerciseName([], 'zercher march')).toBe('zercher march')
  })
  it('is empty without a search', () => expect(newExerciseName(found, '  ')).toBe(''))
})
