// @vitest-environment happy-dom
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'

// The browser's small secrets (lib/device-secrets.js): kept in localStorage under the key the
// secure-storage plugin's web implementation used, so values saved before the native shells were
// removed are still found, survive a reload, and a remove deletes them.
const LEGACY = 'capacitor-storage_webdav.password'

describe('device-secrets', () => {
  beforeEach(() => { localStorage.clear(); vi.resetModules() })

  it('keeps a value across a reload (a fresh module) and forgets it on remove', async () => {
    let m = await import('./device-secrets.js')
    await m.secureSet('webdav.password', '  hunter2  ')
    expect(localStorage.getItem(LEGACY)).toBe('"hunter2"')
    vi.resetModules()
    m = await import('./device-secrets.js')
    expect(await m.secureGet('webdav.password')).toBe('hunter2')
    await m.secureRemove('webdav.password')
    expect(await m.secureGet('webdav.password')).toBeNull()
    expect(localStorage.getItem(LEGACY)).toBeNull()
  })

  it('reads a value the plugin saved before, and a remove deletes it', async () => {
    localStorage.setItem('capacitor-storage_gym_sister_nutrition_token.x', JSON.stringify('tok'))
    const m = await import('./device-secrets.js')
    expect(await m.secureGet('gym_sister_nutrition_token.x')).toBe('tok')
    await m.secureRemove('gym_sister_nutrition_token.x')
    expect(localStorage.getItem('capacitor-storage_gym_sister_nutrition_token.x')).toBeNull()
  })

  it('treats a blank value as a remove', async () => {
    const m = await import('./device-secrets.js')
    await m.secureSet('k', 'v')
    await m.secureSet('k', '   ')
    expect(await m.secureGet('k')).toBeNull()
    expect(localStorage.getItem('capacitor-storage_k')).toBeNull()
  })

  it('keeps the value for the visit when localStorage throws', async () => {
    const m = await import('./device-secrets.js')
    const set = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('quota') })
    const get = vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => null)
    try {
      await m.secureSet('k2', 'v2')
      expect(await m.secureGet('k2')).toBe('v2')
    } finally { set.mockRestore(); get.mockRestore() }
  })

  // A save that fails must never leave the previous secret answering as if it were current.
  // A stand-in storage whose calls can be made to fail one by one (spying on Storage.prototype
  // does not reach happy-dom's localStorage).
  const flaky = () => {
    const data = new Map()
    const fail = { set: false, remove: false, get: false, cut: false }
    const ls = {
      getItem: k => { if (fail.get) throw new Error('locked'); return data.has(k) ? data.get(k) : null },
      setItem: (k, v) => { if (fail.set) throw new Error('quota'); data.set(k, fail.cut ? String(v).slice(0, 4) : String(v)) },
      removeItem: k => { if (fail.remove) throw new Error('locked'); data.delete(k) }
    }
    vi.stubGlobal('localStorage', ls)
    return { data, fail }
  }

  describe('when storage fails', () => {
    afterEach(() => vi.unstubAllGlobals())

    it('does not read the old saved value after a failed save', async () => {
      const { data, fail } = flaky()
      const m = await import('./device-secrets.js')
      await m.secureSet('webdav.password', 'old-pass')
      expect(data.get(LEGACY)).toBe('"old-pass"')
      fail.set = true
      await m.secureSet('webdav.password', 'new-pass')
      expect(await m.secureGet('webdav.password')).toBe('new-pass')
      // The stale copy is cleared, so a reload cannot bring the old password back either.
      expect(data.has(LEGACY)).toBe(false)
      fail.set = false
      expect(await m.secureGet('webdav.password')).toBe('new-pass')
    })

    it('does not read the old value when neither the save nor the clean-up reaches storage', async () => {
      const { data, fail } = flaky()
      const m = await import('./device-secrets.js')
      await m.secureSet('webdav.password', 'old-pass')
      fail.set = true; fail.remove = true
      await m.secureSet('webdav.password', 'new-pass')
      expect(data.get(LEGACY)).toBe('"old-pass"')
      expect(await m.secureGet('webdav.password')).toBe('new-pass')
      fail.set = false; fail.remove = false
      expect(await m.secureGet('webdav.password')).toBe('new-pass')
    })

    it('treats a write that does not read back as failed', async () => {
      const { data, fail } = flaky()
      const m = await import('./device-secrets.js')
      await m.secureSet('webdav.password', 'old-pass')
      fail.cut = true
      await m.secureSet('webdav.password', 'new-pass')
      fail.cut = false
      expect(await m.secureGet('webdav.password')).toBe('new-pass')
      expect(data.has(LEGACY)).toBe(false)
    })

    it('treats a write it cannot read back as failed', async () => {
      const { data, fail } = flaky()
      const m = await import('./device-secrets.js')
      await m.secureSet('webdav.password', 'old-pass')
      fail.get = true
      await m.secureSet('webdav.password', 'new-pass')
      fail.get = false
      expect(await m.secureGet('webdav.password')).toBe('new-pass')
      expect(data.has(LEGACY)).toBe(false)
    })

    it('stays removed when the remove cannot reach storage', async () => {
      const { data, fail } = flaky()
      const m = await import('./device-secrets.js')
      await m.secureSet('webdav.password', 'old-pass')
      fail.remove = true
      await m.secureRemove('webdav.password')
      expect(data.get(LEGACY)).toBe('"old-pass"')
      expect(await m.secureGet('webdav.password')).toBeNull()
      fail.remove = false
      expect(await m.secureGet('webdav.password')).toBeNull()
    })

    it('a later successful save replaces the value kept in memory', async () => {
      const { data, fail } = flaky()
      const m = await import('./device-secrets.js')
      fail.set = true
      await m.secureSet('webdav.password', 'first')
      fail.set = false
      await m.secureSet('webdav.password', 'second')
      expect(data.get(LEGACY)).toBe('"second"')
      expect(await m.secureGet('webdav.password')).toBe('second')
      await m.secureRemove('webdav.password')
      expect(await m.secureGet('webdav.password')).toBeNull()
    })
  })
})
