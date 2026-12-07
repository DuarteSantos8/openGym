// The API cannot import the frontend, so lib/social-api.js mirrors the tiers and board of
// api/social/rank.js, and the rank engine keeps its own copy of the masters age coefficients of
// lib/strength-level.js. This holds the copies together: change one side, change the other.
// The rank engine's standards are its own (api/social/standards.js, docs/SOCIAL.md), wider than
// the Strength levels module's thirteen lifts, so those are not compared.
import { describe, it, expect } from 'vitest'
import { ageCoefficient as appAge } from './strength-level.js'
import * as api from '../../../api/social/rank.js'
import { TIERS, BOARD, tierOf, GROUPS } from './social-api.js'
import { MUSCLES } from './muscles.js'

describe('social ranks: the server copy matches the app', () => {
  it('adjusts for age the same way', () => {
    for (const age of [null, 20, 40, 43, 50, 57, 66, 79, 80, 95]) expect(api.ageCoefficient(age)).toBeCloseTo(appAge(age), 9)
  })
  it('has the same tiers and board', () => {
    expect(TIERS.map(x => [x.id, x.min])).toEqual(api.TIERS.map(x => [x.id, x.min]))
    expect(BOARD).toEqual(api.BOARD)
    for (const s of [0, 1, 150, 199, 200, 555, 899, 900, 1000]) expect(tierOf(s)).toBe(api.tierOf(s))
  })
  it('groups only muscles the body map draws', () => {
    for (const g of GROUPS) for (const m of g.muscles) expect(MUSCLES).toContain(m)
    for (const m of BOARD) expect(GROUPS.some(g => g.muscles.includes(m))).toBe(true)
  })
})
