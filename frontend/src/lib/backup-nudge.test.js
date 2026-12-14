import { describe, it, expect, beforeEach, vi } from 'vitest'
import { NUDGE_EVERY, backupNudgeDue, clampNudgeAt, iosNotInstalled, persistStorage, forgetPersistAsked } from './backup-nudge.js'

describe('backupNudgeDue', () => {
  it('only for a guest, and only once something is logged', () => {
    expect(backupNudgeDue({ count: 1, guest: false })).toBe(false)
    expect(backupNudgeDue({ count: 0, guest: true })).toBe(false)
    expect(backupNudgeDue({ guest: true })).toBe(false)
    expect(backupNudgeDue()).toBe(false)
  })

  it('after the first workout, then every ten more', () => {
    expect(NUDGE_EVERY).toBe(10)
    expect(backupNudgeDue({ count: 1, lastAt: null, guest: true })).toBe(true)
    expect(backupNudgeDue({ count: 1, lastAt: 1, guest: true })).toBe(false)
    expect(backupNudgeDue({ count: 10, lastAt: 1, guest: true })).toBe(false)
    expect(backupNudgeDue({ count: 11, lastAt: 1, guest: true })).toBe(true)
    expect(backupNudgeDue({ count: 25, lastAt: 21, guest: true })).toBe(false)
  })

  it('a guest who already had many workouts sees it once, not every session', () => {
    expect(backupNudgeDue({ count: 40, guest: true })).toBe(true)
    expect(backupNudgeDue({ count: 40, lastAt: 40, guest: true })).toBe(false)
    expect(backupNudgeDue({ count: 41, lastAt: 40, guest: true })).toBe(false)
  })

  it('fewer workouts than the stamp: the stamp comes down to the count, so the card is ten away again', () => {
    expect(clampNudgeAt({ count: 5, lastAt: 50 })).toBe(5)
    expect(clampNudgeAt({ count: 0, lastAt: 3 })).toBe(0)
    expect(clampNudgeAt({ count: 50, lastAt: 41 })).toBe(41)
    expect(clampNudgeAt({ count: 5, lastAt: null })).toBe(null)
    // Kept at 5, the card is due at 15, not at 60.
    expect(backupNudgeDue({ count: 15, lastAt: clampNudgeAt({ count: 5, lastAt: 50 }), guest: true })).toBe(true)
    expect(backupNudgeDue({ count: 14, lastAt: 5, guest: true })).toBe(false)
  })

  it('a damaged stamp reads as never shown', () => {
    expect(backupNudgeDue({ count: 3, lastAt: 'x', guest: true })).toBe(true)
    expect(backupNudgeDue({ count: 3, lastAt: NaN, guest: true })).toBe(true)
  })
})

describe('iosNotInstalled', () => {
  const iphone = 'Mozilla/5.0 (iPhone; CPU iPhone OS 15_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/15.5 Mobile/15E148 Safari/604.1'
  it('an iPhone in Safari, not on the Home Screen', () => {
    expect(iosNotInstalled({ ua: iphone })).toBe(true)
  })
  it('installed, either way the browser says so', () => {
    expect(iosNotInstalled({ ua: iphone, standalone: true })).toBe(false)
    expect(iosNotInstalled({ ua: iphone, displayStandalone: true })).toBe(false)
  })
  it('an iPad asking for the desktop site', () => {
    expect(iosNotInstalled({ ua: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)', maxTouchPoints: 5 })).toBe(true)
    expect(iosNotInstalled({ ua: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)', maxTouchPoints: 0 })).toBe(false)
  })
  it('not on Android or a desktop', () => {
    expect(iosNotInstalled({ ua: 'Mozilla/5.0 (Linux; Android 14; Pixel 7)' })).toBe(false)
    expect(iosNotInstalled({ ua: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)' })).toBe(false)
    expect(iosNotInstalled()).toBe(false)
  })
})

describe('persistStorage', () => {
  beforeEach(() => forgetPersistAsked())

  it('asks once per start', () => {
    const persist = vi.fn(() => Promise.resolve(true))
    const nav = { storage: { persist } }
    expect(persistStorage(nav)).toBe(true)
    expect(persistStorage(nav)).toBe(false)
    expect(persist).toHaveBeenCalledTimes(1)
  })

  it('a browser without the API, or one that throws or refuses, is fine', async () => {
    expect(persistStorage({})).toBe(false)
    forgetPersistAsked()
    expect(persistStorage(null)).toBe(false)
    forgetPersistAsked()
    expect(persistStorage({ storage: { persist: () => { throw new Error('no') } } })).toBe(false)
    forgetPersistAsked()
    const refused = Promise.reject(new Error('denied'))
    expect(persistStorage({ storage: { persist: () => refused } })).toBe(true)
    await Promise.resolve()
  })
})
