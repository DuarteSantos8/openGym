// @vitest-environment happy-dom
// #2065: the finish summary's "Next time" showed a per-side lift's both-sides total (20 for 10 a
// side). It now says what each side opens at.
import { describe, expect, it } from 'vitest'
import { nextReps } from './sheets.jsx'

describe('"Next time" reps on the finish summary', () => {
  it('a per-side lift says the reps for each side', () => {
    expect(nextReps({ r: 20, sides: { L: 10, R: 10 } })).toBe('10 per side')
    expect(nextReps({ r: 19, sides: { L: 10, R: 9 } })).toBe('L 10 · R 9')
  })
  it('any other lift keeps its reps, and a 5/3/1 top set its plus', () => {
    expect(nextReps({ r: 8 })).toBe('8')
    expect(nextReps({ r: 1, amrap: true })).toBe('1+')
  })
})
