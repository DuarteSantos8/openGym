// @vitest-environment happy-dom
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import Settings from './Settings.jsx'
import { pageVisible } from './settings-pages.js'

globalThis.IS_REACT_ACT_ENVIRONMENT = true

/* Settings → Account for a 13 to 15 account (lib/age-policy.js): accounts start at 16, so one
   from before the rule keeps only the way out. Nothing that links another device to it. */
const mocks = vi.hoisted(() => {
  const state = { S: null, user: null }
  state.toast = vi.fn()
  state.snapshot = () => ({
    S: state.S, user: state.user, coachLocal: null,
    sync: { status: 'ok', offline: false, pending: false, auth: false, lastError: null, lastSynced: Date.now(), server: 'https://gym.example.com' },
    update: vi.fn(), replaceState: vi.fn(), setUser: vi.fn(), pullState: vi.fn(), pushState: vi.fn(), resetDemo: vi.fn(),
    syncNow: vi.fn(), unsyncedChanges: () => ({ owed: false, count: 0 }), keptChanges: async () => [],
    disconnectServer: vi.fn(), signOut: vi.fn(), signOutAll: vi.fn(), adoptProfile: vi.fn(),
  })
  return state
})
vi.mock('../store/useStore.js', () => {
  const useStore = selector => selector ? selector(mocks.snapshot()) : mocks.snapshot()
  useStore.getState = mocks.snapshot
  return { useStore, DEF: { reminder: { time: '17:30' } }, hasData: () => false }
})
vi.mock('../store/useUI.js', () => {
  const snap = () => ({ toast: (...a) => mocks.toast(...a), openSheet: vi.fn() })
  const useUI = selector => selector ? selector(snap()) : snap()
  useUI.getState = snap
  return { useUI }
})
vi.mock('react-router-dom', () => ({ useNavigate: () => () => {} }))
vi.mock('../lib/api.js', () => ({
  api: vi.fn(() => Promise.resolve({})), webauthnOK: () => true, passkeyLogin: vi.fn(), passkeyRegister: vi.fn(), IS_ANDROID: false,
}))
vi.mock('../lib/push.js', () => ({ pushSupported: () => false, enablePush: vi.fn(), disablePush: vi.fn(), sendTestPush: vi.fn() }))
vi.mock('../lib/wakelock.js', () => ({ wakeLockSupported: () => false }))
vi.mock('../sheets.jsx', () => ({
  starterPlanSheet: vi.fn(), confirmSheet: vi.fn(), importFromApp: vi.fn(),
  importFromHevy: vi.fn(), equipmentProfileSheet: vi.fn(), menuSheet: vi.fn(), askAddDeviceData: vi.fn(),
}))

globalThis.__APP_VERSION__ ??= 'test'


const mounted = []
function mount(el) {
  const host = document.createElement('div')
  document.body.appendChild(host)
  const root = createRoot(host)
  mounted.push({ root, host })
  act(() => root.render(el))
  return host
}
const titles = page => [...page.querySelectorAll('.lrow-t')].map(r => r.textContent)

beforeEach(() => {
  mocks.S = { unit: 'kg', restSec: 90, restPauseSec: 15, sound: false, effort: 'none', gifSize: 'full', workouts: [], routines: [], exWeights: {}, ageBand: 'young' }
  mocks.user = { id: 'k3v9q0x2mz7a', name: 'andi' }
})
afterEach(() => { act(() => { mounted.splice(0).forEach(({ root, host }) => { root.unmount(); host.remove() }) }) })

describe('Settings → Account for a signed-in 13 to 15 account (lib/age-policy.js)', () => {
  it('offers only the way out: export, sign out, sign out everywhere, delete', () => {
    const page = mount(<Settings page="account" />)
    const rows = titles(page)
    for (const want of ['Export backup', 'Sign out', 'Sign out everywhere', 'Delete my account']) expect(rows).toContain(want)
    for (const gone of ['Sync now', 'gym.example.com', 'All synced', 'Add another device', 'Passkeys', 'Password', 'Account ID', 'Trainer & gym', 'Community', 'Choose a photo', 'Pick an icon', 'Badges on your profile']) expect(rows).not.toContain(gone)
  })

  it('the settings registry exposes only Account for restricted signed-in profiles', () => {
    const ctx = { user: mocks.user, young: true, demo: false, apiTokens: true, trainers: true, mod: () => true }
    expect(pageVisible('account', ctx)).toBe(true)
    for (const page of ['integrations', 'api-tokens', 'trainer', 'data', 'reminders', 'modules', 'workout']) {
      expect(pageVisible(page, ctx), page).toBe(false)
    }
    expect(pageVisible('api-tokens', { ...ctx, young: false })).toBe(true)
    expect(pageVisible('integrations', { ...ctx, young: false })).toBe(true)
    expect(pageVisible('integrations', { ...ctx, user: null })).toBe(true)
  })

  it('a 16 or 17 account keeps the rest of its account rows', () => {
    mocks.S = { ...mocks.S, ageBand: 'teen' }
    const page = mount(<Settings page="account" />)
    const rows = titles(page)
    for (const want of ['Sync now', 'Account ID', 'Sign out']) expect(rows).toContain(want)
    expect(rows).not.toContain('Export backup')
  })
})
