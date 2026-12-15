// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest'
import { hasWorkoutMedia } from './WorkoutThumb.jsx'
import { EXIDX } from '../lib/exercises.ts'

const animated = Object.values(EXIDX).find(e => e.gif && !e.custom)

describe('hasWorkoutMedia', () => {
  it('a custom copy of a catalogue exercise has the animation it borrows (mediaFrom)', () => {
    expect(hasWorkoutMedia({ id: 'copy-1', n: 'My row', custom: true, mediaFrom: animated.id })).toBe(true)
  })

  it('a custom with nothing of its own and no mediaFrom has nothing', () => {
    expect(hasWorkoutMedia({ id: 'c-1', n: 'Mine', custom: true })).toBe(false)
    expect(hasWorkoutMedia({ id: 'c-2', n: 'Mine', custom: true, mediaFrom: 'no-such-id' })).toBe(false)
  })
})
