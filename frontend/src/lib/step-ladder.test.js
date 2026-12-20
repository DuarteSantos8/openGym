import { describe, expect, it } from 'vitest'
import { stepLadder, nearestRung } from './step-ladder.ts'

const by = step => (v, dir) => Math.max(0, Math.round((v + dir * step) * 100) / 100)

describe('stepLadder', () => {
  it('walks the buttons’ step either way of the value', () => {
    expect(stepLadder(8, by(1), 3)).toEqual([5, 6, 7, 8, 9, 10, 11])
    expect(stepLadder(50, by(2.5), 2)).toEqual([45, 47.5, 50, 52.5, 55])
  })

  it('stops at zero and starts an empty field there', () => {
    expect(stepLadder(1, by(1), 3)).toEqual([0, 1, 2, 3, 4])
    expect(stepLadder(NaN, by(1), 2)).toEqual([0, 1, 2])
  })

  it('ends a side where the step stops moving, as at the heaviest bell owned', () => {
    const owned = [10, 12.5, 15]
    const next = (v, dir) => {
      const i = owned.indexOf(v)
      return owned[Math.min(owned.length - 1, Math.max(0, i + dir))]
    }
    expect(stepLadder(12.5, next, 5)).toEqual([10, 12.5, 15])
  })
})

describe('nearestRung', () => {
  it('finds the step closest to a typed number', () => {
    const ladder = [45, 47.5, 50, 52.5]
    expect(nearestRung(ladder, 50)).toBe(2)
    expect(nearestRung(ladder, 51)).toBe(2)
    expect(nearestRung(ladder, 99)).toBe(3)
  })
})
