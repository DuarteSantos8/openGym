// @vitest-environment happy-dom
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import Settings from './Settings.jsx'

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
})
afterEach(() => {
  act(() => root.unmount())
  host.remove()
})

const mount = () => act(() => root.render(<Settings page="look" />))
const tiles = () => [...host.querySelectorAll('.stylep-t')]
const tile = name => tiles().find(b => b.textContent === name)
const rowOf = title => [...host.querySelectorAll('.lrow')].find(r => r.querySelector('.lrow-t')?.textContent === title)

describe('Settings → Look & Home → Style', () => {
  it('shows every style with a picture, Classic chosen', () => {
    mount()
    expect(tiles().map(b => b.textContent)).toEqual(['Classic', 'Midnight', 'Paper', 'Hazard', 'Quest'])
    expect(tile('Classic').getAttribute('aria-pressed')).toBe('true')
    expect(tile('Paper').querySelector('.stylep-prev').style.getPropertyValue('--p-bg')).toBe('#f4f2ed')
  })
  it('a tap picks a style; Theme then says what the style is', () => {
    mount()
    act(() => tile('Paper').click())
    expect(mocks.S.appStyle).toBe('paper')
    mount()
    expect(tile('Paper').getAttribute('aria-pressed')).toBe('true')
    expect(rowOf('Theme').textContent).toContain('This style is always light.')
    expect(rowOf('Theme').querySelector('.seg')).toBeNull()
    expect(mocks.S.theme).toBe('dark')
  })
  it('Classic takes the pick away again and gives Theme back', () => {
    mocks.S.appStyle = 'hazard'
    mount()
    act(() => tile('Classic').click())
    expect('appStyle' in mocks.S).toBe(false)
    mount()
    expect(rowOf('Theme').querySelector('.seg')).not.toBeNull()
  })
})

describe('Settings → Workout → Next exercise comes up', () => {
  it('says what the choice does and gives a long choice its own line', () => {
    act(() => root.render(<Settings page="workout" />))
    const row = rowOf('Next exercise comes up')
    expect(row.querySelector('.lrow-v').textContent).toBe('When the rest ends')
    expect(row.querySelector('.lrow-s').textContent).toContain('Once the rest after the last set runs out.')
    expect(row.classList.contains('lrow-vlong')).toBe(true)
  })
})

describe('Settings → Look & Home → Dark animations', () => {
  it('is Off by default and stores only a choice that is not Off', () => {
    mount()
    const seg = () => rowOf('Dark animations').querySelectorAll('.seg button')
    expect([...seg()].map(b => b.textContent)).toEqual(['Off', 'In dark mode', 'Always'])
    expect(seg()[0].getAttribute('aria-pressed')).toBe('true')
    act(() => seg()[1].click())
    expect(mocks.S.darkMedia).toBe('auto')
    mount()
    act(() => seg()[0].click())
    expect('darkMedia' in mocks.S).toBe(false)
  })
})
