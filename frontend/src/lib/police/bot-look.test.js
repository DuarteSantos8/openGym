import { describe, it, expect } from 'vitest'
import { lineColour, earnedGear, GUEST_COLOUR, LINE_COLOURS } from './bot-look.js'

describe('a member\'s Hayden', () => {
  it('each member gets a line colour of their own, the same every time; no account is grey', () => {
    expect(lineColour(null)).toBe(GUEST_COLOUR)
    expect(LINE_COLOURS).toContain(lineColour('kIbwI2nIcHB3SH4l'))
    expect(lineColour('kIbwI2nIcHB3SH4l')).toBe(lineColour('kIbwI2nIcHB3SH4l'))
    const seen = new Set(['a1', 'b2', 'c3', 'd4', 'e5', 'f6', 'g7'].map(lineColour))
    expect(seen.size).toBeGreaterThan(2)
  })
  it('starts with no gear: nothing for opening the app', () => {
    expect(earnedGear({ police: {}, workouts: [] })).toEqual([])
  })
  it('gear is earned from real milestones: the first session, a standard at the mark, passing', () => {
    const S = { police: { results: [{ id: 'pushups', v: 30, at: '2026-11-01' }], afterTest: 'passed' }, workouts: [{ id: 'w', d: '2026-11-02' }] }
    expect(earnedGear(S, { today: '2026-11-03' })).toEqual(['headband', 'bolt', 'cap'])
  })
})
