// The API cannot import the frontend, so api/social/rank.js keeps a hand copy of the strength
// standards (lib/strength-level.js), and lib/social-api.js mirrors its tiers, lifts and board.
// This holds the copies together: change one side, change the other.
import { describe, it, expect } from 'vitest'
import { STANDARDS, ageCoefficient as appAge } from './strength-level.js'
import * as api from '../../../api/social/rank.js'
import { TIERS, LIFT_EX, BOARD, tierOf } from './social-api.js'

describe('social ranks: the server copy matches the app', () => {
  it('has the same strength standards', () => {
    expect(api.STANDARDS).toEqual(STANDARDS)
  })
  it('adjusts for age the same way', () => {
    for (const age of [null, 20, 40, 43, 50, 57, 66, 79, 80, 95]) expect(api.ageCoefficient(age)).toBeCloseTo(appAge(age), 9)
  })
  it('has the same tiers, lifts and board', () => {
    expect(TIERS.map(x => [x.id, x.min])).toEqual(api.TIERS.map(x => [x.id, x.min]))
    expect(Object.keys(LIFT_EX).sort()).toEqual(Object.keys(api.STANDARDS).sort())
    for (const [lift, id] of Object.entries(LIFT_EX)) expect(api.STANDARDS[lift].ids).toContain(id)
    expect(BOARD).toEqual(api.BOARD)
    for (const s of [0, 1, 150, 199, 200, 555, 899, 900, 1000]) expect(tierOf(s)).toBe(api.tierOf(s))
  })
})
