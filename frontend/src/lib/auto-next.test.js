import { describe, expect, it } from 'vitest'
import { autoNextMode } from './auto-next.js'

describe('autoNextMode', () => {
  it('reads the three settings of the row', () => {
    expect(autoNextMode('off')).toBe('off')
    expect(autoNextMode('rest')).toBe('rest')
    expect(autoNextMode('now')).toBe('now')
  })

  // The row was a switch before it was a choice (#1017), so profiles carry `true`. It has to keep
  // the behaviour its owner turned on: the move at the end of the rest, not a new one.
  it('reads a saved switch as "when the rest ends"', () => {
    expect(autoNextMode(true)).toBe('rest')
  })

  // #1149: the move is on by default, so a profile that never touched the row carries nothing and
  // still moves on. This is the reading Workout.jsx had before the choice existed
  // (`S.autoNextExercise !== false`), and the one a profile written by that version expects.
  it('reads an untouched profile as on, because the move is on by default since #1149', () => {
    expect(autoNextMode(undefined)).toBe('rest')
    expect(autoNextMode(null)).toBe('rest')
  })

  // Only an explicit no turns it off: `false` is what the row writes for Off, and what the switch
  // wrote when off meant deleting the key and the default was still on.
  it('reads an explicit false as off', () => {
    expect(autoNextMode(false)).toBe('off')
  })

  // Anything else this app never writes stays on the default rather than becoming off: a stray or
  // half-written value must not silently change behaviour the owner never asked for.
  it('leaves a value this app never writes on the default', () => {
    for (const value of [0, '', 'Now', 'REST', 'yes', {}, []]) {
      expect(autoNextMode(value), JSON.stringify(value)).toBe('rest')
    }
  })
})
