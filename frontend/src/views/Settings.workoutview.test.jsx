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
  loadStarterPlan: vi.fn(), starterPlanSheet: vi.fn(), confirmSheet: vi.fn(), importFromApp: vi.fn(),
  importFromHevy: vi.fn(), equipmentProfileSheet: vi.fn(),
}))

// The Settings view reads the build-time version constant at render time.
globalThis.__APP_VERSION__ ??= 'test'

let host, root
beforeEach(() => {
  mocks.S = {
    unit: 'kg', restSec: 90, restPauseSec: 15, sound: false, effort: 'none',
    gifSize: 'full', workouts: [], routines: [], exWeights: {},
  }
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
})
afterEach(() => {
  act(() => root.unmount())
  host.remove()
})

const mount = (page = 'workout') => act(() => root.render(<Settings page={page} />))
const segButton = label => [...host.querySelectorAll('.seg button')].find(b => b.textContent === label)

describe('Settings — workout view', () => {
  it('offers Cards / List / Compact / Focus and writes workoutView to the store', () => {
    mount()
    expect(['Cards', 'List', 'Compact', 'Focus'].every(label => segButton(label))).toBe(true)
    expect(segButton('Cards').getAttribute('aria-pressed')).toBe('true')

    for (const [label, value] of [['List', 'list'], ['Compact', 'compact'], ['Focus', 'focus'], ['Cards', 'cards']]) {
      act(() => { segButton(label).click() })
      expect(mocks.S.workoutView).toBe(value)
      mount()
      expect(segButton(label).getAttribute('aria-pressed')).toBe('true')
    }
  })

  it('shows a legacy/absent value as Cards', () => {
    mocks.S.workoutView = 'grid'
    mount()
    expect(segButton('Cards').getAttribute('aria-pressed')).toBe('true')
    expect(segButton('Focus').getAttribute('aria-pressed')).toBe('false')
  })

  it('labels Focus and legacy layouts on the Settings root Workout row', () => {
    for (const [value, label] of [['focus', 'Focus'], ['cards', 'Cards'], ['list', 'List'], ['compact', 'Compact'], ['grid', 'Cards']]) {
      mocks.S.workoutView = value
      mount(null)
      const val = [...host.querySelectorAll('.sp-root-row')].find(r => r.querySelector('.lrow-t')?.textContent === 'Workout')?.querySelector('.lrow-v')?.textContent
      expect(val).toBe('1:30 rest · ' + label)
    }
  })
})
