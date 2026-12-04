// @vitest-environment happy-dom
// IV-W1: the web-only release scope. IronVane ships as one universal browser web app, so no
// native-only control may be visible in a browser: nothing a browser user can tap that only the
// Capacitor shells could act on. This renders the Settings surface the way a signed-in browser
// user sees it (the richest state: the most pages exist) and checks the native-only pages and
// rows stay away, while the same assertions on a phone ctx show the rows do exist there, so the
// checks are about the MOBILE gates and not about titles that never render anywhere.
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { PAGES, pageVisible } from './settings-pages.js'
import { cardState } from '../lib/integrations.js'

globalThis.IS_REACT_ACT_ENVIRONMENT = true

const mocks = vi.hoisted(() => {
  const state = { S: null, user: null, sync: null, config: null, MOBILE: false, push: true, sheets: [], navs: [], toast: null }
  state.snapshot = () => ({
    S: state.S, user: state.user, coachLocal: null, sync: state.sync, config: state.config,
    update: mut => { const next = structuredClone(state.S); mut(next); state.S = next },
    replaceState: vi.fn(), setUser: vi.fn(), pullState: vi.fn(), pushState: vi.fn(), setUnit: vi.fn(),
    resetEverything: vi.fn(), resetDemo: vi.fn(), importBackup: vi.fn(), importConflict: vi.fn(),
  })
  return state
})
vi.mock('../store/useStore.js', () => {
  const useStore = selector => selector ? selector(mocks.snapshot()) : mocks.snapshot()
  useStore.getState = mocks.snapshot
  return { useStore, DEF: { reminder: { time: '17:30' } }, hasData: () => false }
})
vi.mock('../store/useUI.js', () => {
  const snap = () => ({ toast: mocks.toast, openSheet: render => { mocks.sheets.push(render); return { close: vi.fn() } } })
  const useUI = selector => selector ? selector(snap()) : snap()
  useUI.getState = snap
  return { useUI }
})
vi.mock('react-router-dom', () => ({ useNavigate: () => (...a) => mocks.navs.push(a), useLocation: () => ({ pathname: '/settings', search: '' }) }))
vi.mock('../lib/api.js', () => ({ api: vi.fn(path => Promise.resolve(path === '/api/account/passkeys' ? { passkeys: [] } : {})), webauthnOK: () => false, passkeyLogin: vi.fn(), passkeyRegister: vi.fn(), IS_ANDROID: false }))
vi.mock('../lib/push.js', () => ({ pushSupported: () => mocks.push, enablePush: vi.fn(), disablePush: vi.fn(), sendTestPush: vi.fn(), syncPushSubscription: vi.fn(() => Promise.resolve(false)) }))
vi.mock('../lib/wakelock.js', () => ({ wakeLockSupported: () => true }))
vi.mock('../lib/mobile.js', () => ({ get MOBILE() { return mocks.MOBILE }, isAndroid: () => Promise.resolve(false), shareExport: vi.fn(), shareExportBlob: vi.fn(), syncReminder: vi.fn() }))
vi.mock('./MobileOnboarding.jsx', () => ({ ConnectSheet: () => null }))
vi.mock('../sheets.jsx', () => ({
  starterPlanSheet: vi.fn(), confirmSheet: vi.fn(), importFromApp: vi.fn(), importFromHevy: vi.fn(),
  equipmentProfileSheet: vi.fn(), plateInventorySheet: vi.fn(), menuSheet: vi.fn(),
}))

import Settings from './Settings.jsx'

globalThis.__APP_VERSION__ ??= 'test'

let host, root
beforeEach(() => {
  mocks.S = {
    unit: 'kg', restSec: 90, restPauseSec: 15, sound: true, vibrate: true, effort: 'none', gifSize: 'full', lang: 'en',
    workouts: [], routines: [], exWeights: {}, equipProfiles: [{ id: 'p1', name: 'Home', equipment: [] }], activeEquipId: 'p1',
    reminder: { on: true, time: '17:30' },
  }
  // Signed in, so every page a browser can have exists (Reminders, Zepp) and the check is at its widest.
  mocks.user = { id: 'u1', name: 'Dana' }
  mocks.sync = { status: 'ok' }
  mocks.config = null
  mocks.MOBILE = false
  mocks.toast = vi.fn()
  mocks.sheets = []
  mocks.navs = []
  Object.defineProperty(navigator, 'vibrate', { value: () => true, configurable: true, writable: true })
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
})
afterEach(() => {
  act(() => root.unmount())
  host.remove()
  delete navigator.vibrate
})

const mount = (page = null) => act(() => root.render(<Settings page={page} />))
const titles = () => [...host.querySelectorAll('.lrow .lrow-t')].map(e => e.textContent)

// The pages that exist only inside the Capacitor shells (settings-pages.js pageVisible):
// every screen whose whole job is a native bridge, with nothing a browser could run.
const NATIVE_ONLY_PAGES = ['watches', 'watch', 'wear', 'garmin', 'apple-health', 'health-connect', 'gym', 'gym-find', 'gym-edit', 'network', 'coach']

describe('the web-only release scope', () => {
  it('hides every native-only settings page from a browser, and shows it on its phone', () => {
    // The ctx SettingsRoute builds for a signed-in browser user (views/Settings.jsx).
    const web = { user: mocks.user, mobile: false, offline: false, demo: false, trainers: true, apiTokens: true }
    for (const id of NATIVE_ONLY_PAGES) expect(pageVisible(id, web), id).toBe(false)
    // The same pages on the phones they belong to (iOS for watch and Apple Health, Android for
    // the rest), so the assertions above are about the browser, not about pages that never exist.
    expect(pageVisible('watches', { ...web, mobile: true, ios: true, android: false })).toBe(true)
    expect(pageVisible('watch', { ...web, mobile: true, ios: true, android: false })).toBe(true)
    expect(pageVisible('apple-health', { ...web, mobile: true, ios: true, android: false })).toBe(true)
    expect(pageVisible('wear', { ...web, mobile: true, ios: false, android: true })).toBe(true)
    expect(pageVisible('health-connect', { ...web, mobile: true, ios: false, android: true })).toBe(true)
    expect(pageVisible('garmin', { ...web, mobile: true, ios: true })).toBe(true)
    expect(pageVisible('network', { ...web, mobile: true })).toBe(true)
    expect(pageVisible('coach', { ...web, mobile: true })).toBe(true)
    expect(pageVisible('gym', { ...web, mobile: true })).toBe(true)
  })

  it('gives the Settings root no native-only rows in a browser', () => {
    mount()
    const seen = titles()
    // Watches groups the phone-only watch pages; here it must not exist at all.
    for (const row of ['Watches', 'Apple Watch', 'Wear OS watch', 'Garmin', 'Apple Health', 'Health Connect', 'Gym reminder', 'Network log', 'AI Coach'])
      expect(seen, row).not.toContain(row)
    // The watch link a browser really has: Zepp OS reaches the server from any device.
    expect(seen).toContain('Zepp OS watch')
    expect(seen).toContain('Reminders')
  })

  it('offers the browser About page the APK download, never the in-app updater or the network log', () => {
    mount('about')
    expect(titles()).toContain('Get the Android app')
    for (const row of ['Check for updates', 'Network log', 'Rate openGym on the App Store'])
      expect(titles(), row).not.toContain(row)
  })

  it('keeps the native-only rows off the Workout page a browser sees', () => {
    mount('workout')
    // Animation quality downloads animation packs into the store apps; Screen orientation is
    // the Android shell's; the forgotten-workout questions are asked by the phone (its own
    // question, its own notification). Live widget stays: its page previews and configures what
    // the phone shows, from the browser too.
    for (const row of ['Animation quality', 'Screen orientation', 'Ask “Still training?”', 'Time to answer'])
      expect(titles(), row).not.toContain(row)
    expect(titles()).toContain('Live widget')
    expect(titles()).toContain('Exercise animations')
  })

  it('keeps the phone-only reminders off the Reminders page a browser sees', () => {
    mount('reminders')
    // The gym reminder needs background location; the reminder sounds are the Android shell's.
    for (const row of ['Gym reminder'])
      expect(titles(), row).not.toContain(row)
    // Web push is the browser's own reminder channel, so the page itself stays.
    expect(titles().length).toBeGreaterThan(0)
  })

  it('keeps auto-backup (the phone file copies) off the Data page a browser sees', () => {
    mount('data')
    for (const row of ['Auto-backup on changes', 'Backup folder'])
      expect(titles(), row).not.toContain(row)
    expect(titles()).toContain('Export backup (JSON)')
  })

  it('marks the phone health stores on Integrations as not for this device, with nothing to tap', () => {
    // lib/integrations.js cardState: in a browser the health-store cards inform (the feature
    // exists, on a phone) and offer no connect action. No fake buttons.
    const web = { mobile: false, platform: null, user: mocks.user, demo: false, admin: false, health: null, server: null, offered: [], coach: false, coachMode: null, webdav: null, tokens: false, calendar: null, nutrition: null }
    expect(cardState('apple-health', web)).toEqual({ status: 'device', action: null })
    expect(cardState('health-connect', web)).toEqual({ status: 'device', action: null })
  })
})
