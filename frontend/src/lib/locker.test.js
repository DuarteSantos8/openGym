// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { lockerNumber, setLocker } from './locker.ts'

beforeEach(() => { localStorage.clear(); vi.useFakeTimers(); vi.setSystemTime(new Date(2026, 11, 20, 18, 0)) })
afterEach(() => vi.useRealTimers())

describe('today’s locker number (#1096)', () => {
  it('is kept for the day, tidied and short, and cleared by an empty one', () => {
    expect(setLocker('  A   12 \n')).toBe('A 12')
    expect(lockerNumber()).toBe('A 12')
    vi.setSystemTime(new Date(2026, 11, 20, 23, 59))
    expect(lockerNumber()).toBe('A 12')
    expect(setLocker('x'.repeat(40))).toHaveLength(16)
    setLocker('')
    expect(lockerNumber()).toBe('')
  })
  it('goes with the day, but not in the middle of a session past midnight', () => {
    setLocker('12')
    vi.setSystemTime(new Date(2026, 11, 21, 8, 0))
    expect(lockerNumber()).toBe('')
    expect(localStorage.getItem('og_locker')).toBeNull()
    vi.setSystemTime(new Date(2026, 11, 21, 23, 0))
    setLocker('7')
    vi.setSystemTime(new Date(2026, 11, 22, 1, 0))
    expect(lockerNumber()).toBe('7')
  })
  it('survives a broken value', () => {
    localStorage.setItem('og_locker', '{oops')
    expect(lockerNumber()).toBe('')
  })
})
