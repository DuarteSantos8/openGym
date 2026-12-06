// @vitest-environment happy-dom
import { describe, it, expect, beforeEach, vi } from 'vitest'

// The browser's small secrets (lib/coach-secrets.js): kept in localStorage under the key the
// secure-storage plugin's web implementation used, so values saved before the native shells were
// removed are still found, survive a reload, and a remove deletes them.
const LEGACY = 'capacitor-storage_webdav.password'

describe('coach-secrets', () => {
  beforeEach(() => { localStorage.clear(); vi.resetModules() })

  it('keeps a value across a reload (a fresh module) and forgets it on remove', async () => {
    let m = await import('./coach-secrets.js')
    await m.secureSet('webdav.password', '  hunter2  ')
    expect(localStorage.getItem(LEGACY)).toBe('"hunter2"')
    vi.resetModules()
    m = await import('./coach-secrets.js')
    expect(await m.secureGet('webdav.password')).toBe('hunter2')
    await m.secureRemove('webdav.password')
    expect(await m.secureGet('webdav.password')).toBeNull()
    expect(localStorage.getItem(LEGACY)).toBeNull()
  })

  it('reads a value the plugin saved before, and a remove deletes it', async () => {
    localStorage.setItem('capacitor-storage_gym_sister_nutrition_token.x', JSON.stringify('tok'))
    const m = await import('./coach-secrets.js')
    expect(await m.secureGet('gym_sister_nutrition_token.x')).toBe('tok')
    await m.secureRemove('gym_sister_nutrition_token.x')
    expect(localStorage.getItem('capacitor-storage_gym_sister_nutrition_token.x')).toBeNull()
  })

  it('treats a blank value as a remove', async () => {
    const m = await import('./coach-secrets.js')
    await m.secureSet('k', 'v')
    await m.secureSet('k', '   ')
    expect(await m.secureGet('k')).toBeNull()
    expect(localStorage.getItem('capacitor-storage_k')).toBeNull()
  })

  it('keeps the value for the visit when localStorage throws', async () => {
    const m = await import('./coach-secrets.js')
    const set = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('quota') })
    const get = vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => null)
    try {
      await m.secureSet('k2', 'v2')
      expect(await m.secureGet('k2')).toBe('v2')
    } finally { set.mockRestore(); get.mockRestore() }
  })
})
