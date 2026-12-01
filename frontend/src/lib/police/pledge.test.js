import { describe, it, expect } from 'vitest'
import { pledgeText, pledgeSub, signPatch, unsignPatch, hasPledged } from './pledge.js'

describe('the pledge', () => {
  it('says the test and the day in full, or the start of training without a date', () => {
    expect(pledgeText({ testDate: '2026-12-20' })).toBe("I'm sitting the PCT on Sunday 20 December")
    expect(pledgeText({})).toBe("I'm training for the PCT, starting today")
    expect(pledgeText({ track: 'academy', testDate: '2027-02-15' })).toBe('I start the Academy on Monday 15 February')
  })
  it('adds when they train, and ten minutes today for someone new', () => {
    expect(pledgeSub({ trainAt: 'morning' }, { fresh: true })).toBe('Four sessions a week, mornings. Ten minutes today.')
    expect(pledgeSub({ trainAt: 'shifts' })).toBe('Four sessions a week, around my shifts.')
    expect(pledgeSub({})).toBe('Four sessions a week.')
  })
  it('signing keeps the day and the date; taking it down leaves nothing behind', () => {
    const P = { testDate: '2026-12-20', ...signPatch({ testDate: '2026-12-20' }, '2026-12-01') }
    expect(P.pledge).toEqual({ at: '2026-12-01', test: '2026-12-20' })
    expect(hasPledged(P)).toBe(true)
    expect(hasPledged({ ...P, ...unsignPatch() })).toBe(false)
  })
})
