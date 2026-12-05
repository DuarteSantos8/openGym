// @vitest-environment happy-dom
import { beforeEach, describe, expect, it } from 'vitest'

/* The animation packs on this device (lib/anim-packs.js): store-delivered packs, inert on the web
   since ADR 0016 (the native AnimationPacks plugin went with the app shells). What is left: the
   per-device choice, and that the web registers, downloads and offers nothing. */

import * as packs from './anim-packs.js'

const phone = { shortSide: 390 }
beforeEach(() => {
  localStorage.clear()
  packs._resetAnimPacks()
})

describe('the choice is this device’s', () => {
  it('defaults to auto over Wi-Fi only, and is kept in localStorage, nowhere else', () => {
    expect(packs.readPrefs()).toEqual({ choice: 'auto', wifiOnly: true, offer: null })
    packs.writePrefs({ choice: 720, wifiOnly: false })
    expect(JSON.parse(localStorage.getItem(packs.PREFS_KEY))).toEqual({ choice: 720, wifiOnly: false, offer: null })
    expect(packs.readPrefs()).toEqual({ choice: 720, wifiOnly: false, offer: null })
  })
  it('reads junk as the defaults', () => {
    localStorage.setItem(packs.PREFS_KEY, '{nope')
    expect(packs.readPrefs()).toEqual({ choice: 'auto', wifiOnly: true, offer: null })
    localStorage.setItem(packs.PREFS_KEY, JSON.stringify({ choice: 'ultra', wifiOnly: 'yes' }))
    expect(packs.readPrefs()).toEqual({ choice: 'auto', wifiOnly: true, offer: null })
  })
})

describe('on the web', () => {
  const wifi = { unmetered: true, freeBytes: 8 * 1024 ** 3 }
  it('registers nothing', async () => {
    await packs.refresh()
    expect(packs.getState()).toMatchObject({ available: false, checked: true })
  })
  it('downloads nothing, whatever the choice', async () => {
    await packs.refresh()
    for (const choice of ['auto', 720, 'still', 'builtin']) {
      packs.writePrefs({ choice })
      expect(packs.ensureWanted('male', phone)).toBeNull()
    }
  })
  it('offers nothing and asks for no consent', async () => {
    await packs.refresh()
    expect(packs.offerFor('male', wifi, phone)).toBeNull()
    expect(packs.needsConsent()).toBe(false)
  })
})
