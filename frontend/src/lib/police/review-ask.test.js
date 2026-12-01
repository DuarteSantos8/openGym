import { describe, it, expect } from 'vitest'
import { shouldAsk, REVIEW_GAP_DAYS } from './review-ask.js'

describe('the rating ask', () => {
  it('never in the first week or before five sessions', () => {
    expect(shouldAsk({ sessions: 4, firstDay: '2026-11-01', today: '2026-12-01' })).toBe(false)
    expect(shouldAsk({ sessions: 9, firstDay: '2026-11-28', today: '2026-12-01' })).toBe(false)
    expect(shouldAsk({ sessions: 9, firstDay: '2026-11-20', today: '2026-12-01' })).toBe(true)
  })
  it('not again for months after the last ask', () => {
    expect(shouldAsk({ sessions: 30, firstDay: '2026-09-01', last: '2026-11-01', today: '2026-12-01' })).toBe(false)
    expect(REVIEW_GAP_DAYS).toBeGreaterThanOrEqual(90)
    expect(shouldAsk({ sessions: 30, firstDay: '2026-01-01', last: '2026-06-01', today: '2026-12-01' })).toBe(true)
  })
})
