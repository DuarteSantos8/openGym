import { describe, expect, it } from 'vitest'
import { cleanLocker, lockerOf, setLocker, LOCKER_MAX } from './locker.ts'

describe('cleanLocker', () => {
  it('keeps what you typed on one line, spaces collapsed', () => {
    expect(cleanLocker('  B 12 ')).toBe('B 12')
    expect(cleanLocker('214\nleft')).toBe('214 left')
    expect(cleanLocker(42)).toBe('42')
  })
  it('caps the length and refuses what is not text', () => {
    expect(cleanLocker('x'.repeat(40))).toHaveLength(LOCKER_MAX)
    expect(cleanLocker(null)).toBe('')
    expect(cleanLocker({})).toBe('')
    expect(cleanLocker('   ')).toBe('')
  })
})

describe('lockerOf', () => {
  it('says whether the number is today’s', () => {
    expect(lockerOf({ locker: { n: '214', d: '2026-12-21' } }, '2026-12-21')).toEqual({ n: '214', d: '2026-12-21', today: true })
    expect(lockerOf({ locker: { n: '214', d: '2026-12-20' } }, '2026-12-21')).toEqual({ n: '214', d: '2026-12-20', today: false })
  })
  it('reads none from nothing, an empty number or a malformed value', () => {
    expect(lockerOf({}, '2026-12-21')).toBeNull()
    expect(lockerOf({ locker: null }, '2026-12-21')).toBeNull()
    expect(lockerOf({ locker: { n: '  ' } }, '2026-12-21')).toBeNull()
    expect(lockerOf({ locker: '214' }, '2026-12-21')).toBeNull()
    expect(lockerOf(null, '2026-12-21')).toBeNull()
  })
  it('a number without a usable day still shows, as not today’s', () => {
    expect(lockerOf({ locker: { n: '7', d: 'soon' } }, '2026-12-21')).toEqual({ n: '7', d: null, today: false })
  })
})

describe('setLocker', () => {
  it('stamps the day it was set, and an empty number clears it', () => {
    const s = {}
    setLocker(s, ' 33 ', '2026-12-21')
    expect(s.locker).toEqual({ n: '33', d: '2026-12-21' })
    setLocker(s, '', '2026-12-22')
    expect('locker' in s).toBe(false)
  })
})
