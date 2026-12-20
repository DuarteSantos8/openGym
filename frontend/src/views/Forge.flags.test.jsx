// @vitest-environment happy-dom
// The Forge as a module (lib/modules.js): registered, off by default, and every surface it shows
// follows the switch. The route half is the e2e journey (frontend/e2e/forge.e2e.mjs), the Home
// half is Home.modules.test.jsx; this file holds the registry facts the two rest on.
import { describe, expect, it } from 'vitest'
import { MODULE_IDS, MODULES, isOn, presetModules } from '../lib/modules.js'

describe('the Forge module', () => {
  it('is registered, off by default, and in the Everything preset', () => {
    expect(MODULES.map(m => m.id)).toContain('forge')
    expect(MODULE_IDS).toContain('forge')
    // optIn: a profile that never chose says nothing about it, and it stays off.
    expect(isOn({}, 'forge')).toBe(false)
    expect(isOn({ modules: {} }, 'forge')).toBe(false)
    expect(isOn({ modules: { forge: true } }, 'forge')).toBe(true)
    expect(isOn({ modules: { forge: false } }, 'forge')).toBe(false)
    // Everything turns it on; the two smaller presets leave it off.
    expect(presetModules('all').forge).toBe(true)
    expect(presetModules('training').forge).toBe(false)
    expect(presetModules('body').forge).toBe(false)
  })

  it('is an extra, with an icon and words of its own', () => {
    const forge = MODULES.find(m => m.id === 'forge')
    expect(forge.group).toBe('extras')
    expect(forge.icon).toBeTruthy()
    expect(forge.title).toBe('IronVane Forge')
    expect(forge.desc).toBeTruthy()
  })
})
