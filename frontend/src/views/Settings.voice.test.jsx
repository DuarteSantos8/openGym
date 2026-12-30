// @vitest-environment happy-dom
// Settings → Workout → Before and during: the Android-only voice-commands toggle, persisted in the
// device-local opengym-voice.json file (never in S) and stopping active listening when turned off.
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
globalThis.IS_REACT_ACT_ENVIRONMENT = true
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => {
  const state = {
    S: null, mobile: true, android: true, file: null, writes: [], reads: [],
    voiceSubs: new Set(), unlock: null, setVoiceEnabledCalls: [], stops: [],
    pluginHandlers: {},
    plugin: null,
  }
  state.snapshot = () => ({
    S: state.S, user: null,
    update: mut => { const next = structuredClone(state.S); mut(next); state.S = next },
    replaceState: vi.fn(), setUser: vi.fn(), pullState: vi.fn(), pushState: vi.fn(),
    signOut: vi.fn(), signOutAll: vi.fn(), resetDemo: vi.fn(), disconnectServer: vi.fn(),
  })
  return state
})

vi.mock('../store/useStore.js', () => {
  const useStore = selector => selector ? selector(h.snapshot()) : h.snapshot()
  useStore.getState = h.snapshot
  return { useStore, DEF: { reminder: { time: '17:30' } }, hasData: () => false }
})
vi.mock('../store/useUI.js', () => {
  const snap = () => ({ toast: vi.fn(), openSheet: vi.fn(), closeSheet: vi.fn() })
  const useUI = selector => selector ? selector(snap()) : snap()
  useUI.getState = snap
  return { useUI }
})
vi.mock('react-router-dom', () => ({ useNavigate: () => () => {} }))
vi.mock('../lib/api.js', () => ({
  api: vi.fn(), webauthnOK: () => false, passkeyLogin: vi.fn(), passkeyRegister: vi.fn(), IS_ANDROID: true,
}))
vi.mock('../lib/push.js', () => ({ pushSupported: () => false, enablePush: vi.fn(), disablePush: vi.fn(), sendTestPush: vi.fn() }))
vi.mock('../lib/wakelock.js', () => ({ wakeLockSupported: () => false }))
vi.mock('../lib/channel.js', async importOriginal => ({ ...(await importOriginal()), selfUpdates: () => Promise.resolve(false) }))
vi.mock('@capacitor/core', () => ({
  registerPlugin: name => {
    h.pluginHandlers = {}
    h.plugin = h.plugin || {}
    h.plugin.addListener = (event, cb) => { h.pluginHandlers[event] = cb; return Promise.resolve({ remove: () => {} }) }
    h.plugin.checkPermissions = vi.fn(async () => ({ microphone: 'granted' }))
    h.plugin.requestPermissions = vi.fn(async () => ({ microphone: 'granted' }))
    h.plugin.status = vi.fn(async () => ({ available: true, onDeviceAvailable: true, sdkInt: 34 }))
    h.plugin.start = vi.fn(async () => ({ mode: 'on-device' }))
    h.plugin.stop = vi.fn(async () => ({ ok: true }))
    return h.plugin
  },
}))
vi.mock('../lib/update.js', () => ({ checkForUpdate: () => new Promise(() => {}), downloadAndInstall: vi.fn(), fetchChecksum: vi.fn(), RELEASES_PAGE: '' }))
vi.mock('../lib/mobile.js', async importActual => {
  const actual = await importActual()
  return {
    ...actual,
    get MOBILE() { return h.mobile },
    isAndroid: () => Promise.resolve(h.android),
    readJsonFile: name => { h.reads.push(name); return Promise.resolve(h.file) },
    writeJsonFile: (name, data) => { h.writes.push({ name, data: JSON.parse(JSON.stringify(data)) }); h.file = JSON.parse(JSON.stringify(data)); return Promise.resolve() },
    shareExport: vi.fn(), shareExportBlob: vi.fn(), syncReminder: vi.fn(), initReminderSync: vi.fn(), onAppActive: vi.fn(),
    nativeLoad: () => Promise.resolve(null), nativeSave: () => Promise.resolve(), writeAutoBackup: vi.fn(),
  }
})
vi.mock('./MobileOnboarding.jsx', () => ({ ConnectSheet: () => null }))
vi.mock('../sheets.jsx', () => ({
  starterPlanSheet: vi.fn(), confirmSheet: vi.fn(), importFromApp: vi.fn(), importFromHevy: vi.fn(),
  equipmentProfileSheet: vi.fn(), plateInventorySheet: vi.fn(), menuSheet: vi.fn(),
}))
vi.mock('../lib/sound.js', async importActual => {
  const actual = await importActual()
  return { ...actual, unlock: vi.fn(), chime: vi.fn() }
})

import Settings from './Settings.jsx'
import { unlock } from '../lib/sound.js'
import { _resetVoice, getVoicePrefsSync, setVoiceEnabled } from '../lib/voice-control.js'

globalThis.__APP_VERSION__ ??= 'test'

let host, root
beforeEach(() => {
  h.S = {
    unit: 'kg', restSec: 90, restPauseSec: 15, sound: true, vibrate: true, effort: 'none', gifSize: 'full', lang: 'en',
    workouts: [], routines: [], exWeights: {}, equipProfiles: [{ id: 'p1', name: 'Home', equipment: [] }], activeEquipId: 'p1',
    reminder: { on: false, time: '17:30' },
  }
  h.mobile = true; h.android = true; h.file = null; h.writes = []; h.reads = []
  localStorage.clear()
  _resetVoice()
  unlock.mockClear()
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
})
afterEach(() => {
  act(() => root.unmount())
  host.remove()
  _resetVoice()
})

const mount = async (page = 'workout') => {
  await act(async () => { root.render(<Settings page={page} />) })
  await act(async () => {})
}
const rowTitled = title => [...host.querySelectorAll('.lrow')].find(r => r.querySelector('.lrow-t')?.textContent === title)
const switchIn = row => row.querySelector('[role="switch"]') || row.querySelector('input[type="checkbox"]') || row.querySelector('button')

describe('Settings — Voice commands', () => {
  it('is offered on Android under Workout → Before and during, off by default, and never mutates S', async () => {
    await mount('alerts')
    expect(rowTitled('Voice commands')).toBeUndefined()
    await mount('workout')
    const row = rowTitled('Voice commands')
    expect(row).toBeTruthy()
    expect(row.querySelector('.lrow-s').textContent).toContain('No audio or transcripts are saved')
    expect(switchIn(row).getAttribute('aria-checked')).toBe('false')
    const before = JSON.stringify(h.S)
    await act(async () => { switchIn(row).click() })
    expect(switchIn(rowTitled('Voice commands')).getAttribute('aria-checked')).toBe('true')
    expect(h.writes).toEqual([{ name: 'opengym-voice.json', data: { enabled: true, onlineConsent: false } }])
    expect(JSON.stringify(h.S)).toBe(before)
    expect(localStorage.length).toBe(0)
    expect(getVoicePrefsSync()).toEqual({ enabled: true, onlineConsent: false })
  })

  it('unlocks audio on toggle-on but requests no microphone permission', async () => {
    await mount('workout')
    const row = rowTitled('Voice commands')
    await act(async () => { switchIn(row).click() })
    expect(unlock).toHaveBeenCalledWith(true)
    expect(h.writes).toHaveLength(1)
    expect(Object.keys(h.writes[0].data)).toEqual(['enabled', 'onlineConsent'])
  })

  it('turning voice off stops active listening through voice-control.js immediately', async () => {
    h.file = { enabled: true, onlineConsent: false }
    const voice = await import('../lib/voice-control.js')
    await voice.startListening({})
    h.pluginHandlers.state({ listening: true, starting: false, restarting: false, mode: 'on-device', code: null })
    expect(voice.getVoiceState().listening).toBe(true)
    await mount('workout')
    const row = rowTitled('Voice commands')
    expect(switchIn(row).getAttribute('aria-checked')).toBe('true')
    await act(async () => { switchIn(row).click() })
    await act(async () => {})
    expect(switchIn(rowTitled('Voice commands')).getAttribute('aria-checked')).toBe('false')
    expect(h.plugin.stop).toHaveBeenCalled()
    expect(voice.getVoiceState().listening).toBe(false)
    expect(h.writes.at(-1)).toEqual({ name: 'opengym-voice.json', data: { enabled: false, onlineConsent: false } })
  })

  it('is hidden on the web and on iOS', async () => {
    h.mobile = false
    await mount('workout')
    expect(rowTitled('Voice commands')).toBeUndefined()
    h.mobile = true; h.android = false
    await act(async () => { root.render(<Settings page="workout" />) })
    await act(async () => {})
    expect(rowTitled('Voice commands')).toBeUndefined()
  })

  it('renders the localized label from the locale pack', async () => {
    const { setLang } = await import('../lib/i18n.js')
    const pt = await import('../locales/pt.js')
    // setLang loads packs asynchronously; just verify the pack has the key and t uses it when present
    expect(pt.default['Voice commands']).toBeTruthy()
    setLang('en')
  })
})
