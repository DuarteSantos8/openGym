// @vitest-environment happy-dom
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import Settings from './Settings.jsx'

globalThis.IS_REACT_ACT_ENVIRONMENT = true

// Settings → About on the web (ADR 0016): no in-app updater (it downloaded an .apk for the
// Android shell, which is gone), no APK kind in the version row, and the donation links.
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
  state.confirmSheet = vi.fn()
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
vi.mock('../sheets.jsx', () => ({
  starterPlanSheet: vi.fn(), confirmSheet: (...a) => mocks.confirmSheet(...a), importFromApp: vi.fn(),
  importFromHevy: vi.fn(), equipmentProfileSheet: vi.fn(), menuSheet: vi.fn(),
}))

globalThis.__APP_VERSION__ ??= 'test'

let host, root
beforeEach(() => {
  mocks.S = {
    unit: 'kg', restSec: 90, restPauseSec: 15, sound: false, effort: 'none',
    gifSize: 'full', workouts: [], routines: [], exWeights: {},
  }
  mocks.confirmSheet.mockClear()
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
})
afterEach(() => {
  act(() => root.unmount())
  host.remove()
})

const mount = async () => {
  await act(async () => { root.render(<Settings page="about" />) })
  await act(async () => { for (let i = 0; i < 4; i++) await Promise.resolve() })
}
const updateRow = () => [...host.querySelectorAll('.lrow')].find(r => r.textContent.includes('Update to openGym'))
const checkRow = () => [...host.querySelectorAll('.lrow')].find(r => r.textContent.includes('Check for updates'))

describe('Settings — no in-app update check', () => {
  it('has no update or check row', async () => {
    await mount()
    expect(updateRow()).toBeUndefined()
    expect(checkRow()).toBeUndefined()
  })
})

const versionRow = () => [...host.querySelectorAll('.lrow')].find(r => r.textContent.includes('Version'))
describe('Settings → About: the version row', () => {
  it('names no APK kind', async () => {
    await mount()
    expect(versionRow().textContent).not.toContain('APK,')
  })
})

describe('Settings → About: credits and links', () => {
  it('asks for no donations, credits openGym and links the source', async () => {
    await mount()
    for (const gone of ['Buy me a coffee', 'Ko-fi', 'GitHub Sponsors', 'Support openGym']) expect(host.textContent).not.toContain(gone)
    expect(host.textContent).toContain('Based on openGym, © 2026 Duarte Santos')
    expect(host.textContent).toContain('Open source (AGPL v3), provided without warranty')
    expect([...host.querySelectorAll('.sp-version a')].map(a => a.textContent)).toContain('Source code')
  })
  it('a server of one’s own shows none of the hosted service’s pages or contact', async () => {
    await mount()
    for (const hosted of ['About IronVane', 'Privacy policy', '@']) expect(host.textContent).not.toContain(hosted)
  })
})
