// @vitest-environment happy-dom
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import Settings from './Settings.jsx'
import { setRestAccent } from '../lib/rest-alert.js'

globalThis.IS_REACT_ACT_ENVIRONMENT = true

const mocks = vi.hoisted(() => {
  const state = { S: null }
  state.snapshot = () => ({
    S: state.S,
    user: null,
    update: mut => {
      const next = structuredClone(state.S)
      mut(next)
      state.S = next
    },
    replaceState: vi.fn(), setUser: vi.fn(), pullState: vi.fn(), pushState: vi.fn(),
    signOut: vi.fn(), signOutAll: vi.fn(), resetDemo: vi.fn(), disconnectServer: vi.fn(),
  })
  return state
})
vi.mock('../store/useStore.js', () => {
  const useStore = selector => selector ? selector(mocks.snapshot()) : mocks.snapshot()
  useStore.getState = mocks.snapshot
  return { useStore, DEF: { reminder: { time: '17:30' } }, hasData: () => false }
})
vi.mock('../store/useUI.js', () => {
  const snap = () => ({ toast: vi.fn(), openSheet: vi.fn() })
  const useUI = selector => selector ? selector(snap()) : snap()
  useUI.getState = snap
  return { useUI }
})
vi.mock('react-router-dom', () => ({ useNavigate: () => () => {} }))
vi.mock('../lib/api.js', () => ({
  api: vi.fn(), webauthnOK: () => false, passkeyLogin: vi.fn(), passkeyRegister: vi.fn(), IS_ANDROID: false,
}))
vi.mock('../lib/push.js', () => ({ pushSupported: () => false, enablePush: vi.fn(), disablePush: vi.fn(), sendTestPush: vi.fn() }))
vi.mock('../lib/wakelock.js', () => ({ wakeLockSupported: () => false }))
vi.mock('../lib/mobile.js', () => ({ MOBILE: false, isAndroid: () => Promise.resolve(false), shareExport: vi.fn(), syncReminder: vi.fn() }))
vi.mock('./MobileOnboarding.jsx', () => ({ ConnectSheet: () => null }))
vi.mock('../sheets.jsx', () => ({
  starterPlanSheet: vi.fn(), confirmSheet: vi.fn(), importFromApp: vi.fn(),
  importFromHevy: vi.fn(), equipmentProfileSheet: vi.fn(),
}))

// The Settings view reads the build-time version constant at render time.
globalThis.__APP_VERSION__ ??= 'test'

vi.mock('../lib/rest-alert.js', () => ({ setRestAccent: vi.fn() }))

let host, root
beforeEach(() => {
  mocks.S = { unit: 'kg', theme: 'dark', accent: 'lime', workouts: [], routines: [], exWeights: {} }
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
  setRestAccent.mockClear()
})
afterEach(() => {
  act(() => root.unmount())
  host.remove()
})

const mount = () => act(() => root.render(<Settings page="look" />))
const radio = name => host.querySelector(`[role="radio"][aria-label="${name}"]`)

describe('Settings: theme', () => {
  it('the light/dark row is called Appearance', () => {
    mount()
    const row = [...host.querySelectorAll('.lrow')].find(r => r.textContent.includes('Appearance'))
    expect(row).toBeTruthy()
    for (const w of ['Dark', 'Light', 'System']) expect(row.textContent).toContain(w)
  })

  it('picking Pride stores it', () => {
    mount()
    act(() => radio('Pride').click())
    expect(mocks.S.skin).toBe('pride')
    mount()
    expect(radio('Pride').getAttribute('aria-checked')).toBe('true')
    expect(radio('None').getAttribute('aria-checked')).toBe('false')
  })

  it('picking None removes it and leaves the accent alone', () => {
    mocks.S = { ...mocks.S, accent: 'custom', accentCustom: '#123456', skin: 'pride' }
    mount()
    act(() => radio('None').click())
    expect('skin' in mocks.S).toBe(false)
    expect(mocks.S.accent).toBe('custom')
    expect(mocks.S.accentCustom).toBe('#123456')
  })

  it('with a theme on, the accent row says so', () => {
    mocks.S.skin = 'trans'
    mount()
    expect(host.textContent).toContain('Set by the theme')
    expect(host.querySelector('.swatch[aria-label="Blue"]')).toBe(null)
  })

  it('an unknown stored skin shows None selected and stays stored', () => {
    mocks.S.skin = 'bi'
    mount()
    expect(radio('None').getAttribute('aria-checked')).toBe('true')
    expect(mocks.S.skin).toBe('bi')
    expect(host.textContent).not.toContain('Set by the theme')
  })
})
