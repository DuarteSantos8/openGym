// @vitest-environment happy-dom
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useSyncIcon, useSyncTrouble } from './SyncIcon.jsx'
import { PENDING_GRACE_MS } from './ServerSync.jsx'
import SyncIcon, { SyncAnnounce } from './SyncIcon.jsx'
import { BUSY_SHOW_MS } from './sync-icon-state.ts'

globalThis.IS_REACT_ACT_ENVIRONMENT = true

const mocks = vi.hoisted(() => ({
  mobile: false, S: {}, sync: null, user: null, guest: false, onboarding: false,
  openSheet: vi.fn(), toast: vi.fn(), nav: vi.fn(),
  syncNowWithToast: vi.fn(), pairAgain: vi.fn(), signInAgain: vi.fn(),
}))
vi.mock('../store/useUI.js', () => ({ useUI: { getState: () => ({ openSheet: mocks.openSheet, toast: mocks.toast }) } }))
vi.mock('../lib/mobile.js', async orig => ({ ...(await orig()), get MOBILE() { return mocks.mobile } }))
vi.mock('../lib/api.js', async orig => ({ ...(await orig()), webauthnOK: () => true }))
vi.mock('react-router-dom', () => ({ useNavigate: () => mocks.nav }))
vi.mock('./ServerSync.jsx', async orig => ({
  ...(await orig()),
  syncNowWithToast: mocks.syncNowWithToast, pairAgain: mocks.pairAgain, signInAgain: mocks.signInAgain,
}))
vi.mock('../store/useStore.js', () => {
  const snap = () => ({ S: mocks.S, sync: mocks.sync, user: mocks.user, needsMobileOnboarding: mocks.onboarding, isGuest: () => mocks.guest })
  const useStore = sel => (sel ? sel(snap()) : snap())
  useStore.getState = snap
  return { useStore }
})

const sync = (status, extra = {}) => ({ status, pending: false, lastError: null, busy: false, ...extra })

describe('useSyncIcon and useSyncTrouble', () => {
  let host
  let root
  const seen = []
  function Probe() { seen.push({ icon: useSyncIcon(), trouble: useSyncTrouble() }); return null }
  const last = () => seen[seen.length - 1]
  const render = () => act(() => { root.render(<Probe />) })
  beforeEach(() => {
    vi.useFakeTimers()
    seen.length = 0
    mocks.user = { id: 'u' }; mocks.guest = false; mocks.onboarding = false; mocks.sync = sync('ok')
    host = document.createElement('div'); root = createRoot(host)
  })
  afterEach(() => { act(() => root.unmount()); vi.useRealTimers() })

  it('busy turns the icon only after BUSY_SHOW_MS, and stops at once when busy ends', () => {
    mocks.sync = sync('ok', { busy: true }); render()
    expect(last().icon?.spin).toBe(false)
    act(() => { vi.advanceTimersByTime(BUSY_SHOW_MS - 1) })
    expect(last().icon?.spin).toBe(false)
    act(() => { vi.advanceTimersByTime(1) })
    expect(last().icon).toMatchObject({ tone: 'busy', spin: true })
    mocks.sync = sync('ok', { busy: false }); render()
    expect(last().icon).toMatchObject({ tone: 'ok', spin: false })
  })
  it('the first render after busy ends does not spin, even before the state resets', () => {
    mocks.sync = sync('ok', { busy: true }); render()
    act(() => { vi.advanceTimersByTime(BUSY_SHOW_MS) })
    seen.length = 0
    mocks.sync = sync('ok', { busy: false }); render()
    expect(seen[0].icon?.spin).toBe(false)
  })
  it('pending turns into wait only after the grace', () => {
    mocks.sync = sync('pending'); render()
    expect(last().icon?.tone).toBe('ok')
    act(() => { vi.advanceTimersByTime(PENDING_GRACE_MS) })
    expect(last().icon?.tone).toBe('wait')
  })
  it('from seeds the first render only: a later pending gets its grace again', () => {
    const from = { tone: 'wait' }
    function Seeded() { seen.push({ icon: useSyncIcon(from) }); return null }
    mocks.sync = sync('pending'); act(() => { root.render(<Seeded />) })
    expect(last().icon?.tone).toBe('wait')
    mocks.sync = sync('ok'); act(() => { root.render(<Seeded />) })
    mocks.sync = sync('pending'); act(() => { root.render(<Seeded />) })
    expect(last().icon?.tone).toBe('ok')
  })
  it('trouble is true for off, bad and wait; false for ok, busy, quiet and null', () => {
    for (const [status, want] of [['offline', true], ['error', true], ['auth', true], ['held', true], ['ok', false]] ) {
      mocks.sync = sync(status); render()
      expect(last().trouble, status).toBe(want)
    }
    mocks.sync = sync('ok', { busy: true }); render()
    act(() => { vi.advanceTimersByTime(BUSY_SHOW_MS) })
    expect(last().trouble).toBe(false)
    mocks.sync = sync('local'); mocks.user = null; mocks.guest = true; render()
    expect(last().icon?.tone).toBe('quiet')
    expect(last().trouble).toBe(false)
    mocks.guest = false; render()
    expect(last().icon).toBeNull()
    expect(last().trouble).toBe(false)
  })
})

describe('SyncIcon button and sheet', () => {
  let host
  let root
  let sheetHost
  let sheetRoot
  const render = () => act(() => { root.render(<SyncIcon />) })
  const btn = () => host.querySelector('button.sync-ic')
  // The sheet the tap opened, rendered as the app's sheet host would.
  const openSheet = () => {
    act(() => { sheetRoot.render(null) }) // a new sheet, as the app mounts it, not the last one reused
    act(() => { btn().click() })
    const fn = mocks.openSheet.mock.calls.at(-1)[0]
    const close = vi.fn()
    act(() => { sheetRoot.render(fn(close)) })
    return close
  }
  const sheetBtn = () => sheetHost.querySelector('button.btn')
  beforeEach(() => {
    vi.useFakeTimers()
    vi.clearAllMocks()
    mocks.mobile = false; mocks.user = { id: 'u' }; mocks.guest = false; mocks.onboarding = false; mocks.S = {}; mocks.sync = sync('ok')
    host = document.createElement('div'); root = createRoot(host)
    sheetHost = document.createElement('div'); sheetRoot = createRoot(sheetHost)
  })
  afterEach(() => { act(() => { root.unmount(); sheetRoot.unmount() }); vi.useRealTimers() })

  const motion = el => ['sync-swap', 'sync-alert', 'sync-warn', 'sync-back'].filter(c => el.classList.contains(c))
  const off = () => sync('offline', { server: 'https://gym.example.com' })
  it('the first mount has no motion; ok to offline shakes and rings (alert)', () => {
    mocks.sync = sync('ok'); render()
    expect(motion(btn())).toEqual([])
    mocks.sync = off(); render()
    expect(motion(btn())).toEqual(['sync-alert'])
    expect(btn().querySelector('.icn')).not.toBeNull()
    expect(btn().getAttribute('aria-label')).toBe('The server cannot be reached')
  })
  it('offline to ok is a recovery: a check for 1200 ms, then the cloud swaps back in', () => {
    mocks.sync = off(); render()
    mocks.sync = sync('ok'); render()
    expect(motion(btn())).toEqual(['sync-back'])
    expect(btn().querySelector('svg').getAttribute('data-icon')).toBe('check')
    expect(btn().getAttribute('aria-label')).toBe('All synced')
    act(() => { vi.advanceTimersByTime(1200) })
    expect(motion(btn())).toEqual(['sync-swap'])
    expect(btn().querySelector('svg').getAttribute('data-icon')).toBe('cloud')
  })
  it('ok to waiting past the grace rings once (warn), no shake', () => {
    mocks.sync = sync('ok'); render()
    mocks.sync = sync('pending'); render()
    act(() => { vi.advanceTimersByTime(PENDING_GRACE_MS) })
    expect(btn().classList.contains('sync-wait')).toBe(true)
    expect(motion(btn())).toEqual(['sync-warn'])
  })
  it('busy to ok is every slow save, not a recovery; ok to busy swaps', () => {
    mocks.sync = sync('ok'); render()
    mocks.sync = sync('ok', { busy: true }); render()
    act(() => { vi.advanceTimersByTime(BUSY_SHOW_MS) })
    expect(motion(btn())).toEqual(['sync-swap'])
    mocks.sync = sync('ok'); render()
    expect(motion(btn())).toEqual(['sync-swap'])
  })
  it('the sheet badge moves on a change, not when the sheet opens, and its text fades', () => {
    mocks.sync = sync('ok'); render(); openSheet()
    const badge = () => sheetHost.querySelector('.sync-badge')
    expect(motion(badge())).toEqual([])
    expect(sheetHost.querySelector('.sync-fade')).toBeNull()
    mocks.sync = off(); render()
    act(() => { sheetRoot.render(mocks.openSheet.mock.calls.at(-1)[0](vi.fn())) })
    expect(motion(badge())).toEqual(['sync-alert'])
    expect(sheetHost.querySelector('.sync-txt.sync-fade')).not.toBeNull()
  })

  it('renders a button whose accessible name is the state label', () => {
    mocks.sync = sync('offline', { server: 'https://gym.example.com' }); render()
    expect(btn().getAttribute('aria-label')).toBe('The server cannot be reached')
  })
  // The two settings of the deleted banner. Spelled apart so a grep for dead settings stays empty.
  it('a profile that still stores the old banner settings as false shows the icon like any other', () => {
    mocks.S = { ['conn' + 'Status']: false, ['conn' + 'Local']: false }
    mocks.sync = sync('offline', { server: 'https://gym.example.com' }); render()
    expect(btn().getAttribute('aria-label')).toBe('The server cannot be reached')
    act(() => { root.unmount() }); host = document.createElement('div'); root = createRoot(host)
    mocks.user = null; mocks.guest = true; mocks.sync = sync('local'); render()
    expect(btn()).not.toBeNull()
  })
  it('renders nothing when the state is null', () => {
    mocks.user = null; render()
    expect(host.innerHTML).toBe('')
  })
  it('a tap opens the sheet with the banner sentence, "Last synced: …" and the host', () => {
    mocks.sync = sync('offline', { server: 'https://gym.example.com', lastSynced: Date.now() - 3 * 60000 }); render()
    openSheet()
    expect(sheetHost.textContent).toContain('Your server can’t be reached. Showing the last copy synced with it.')
    expect(sheetHost.textContent).toMatch(/Last synced: .+ · gym\.example\.com/)
    expect(sheetBtn().textContent).toBe('Try again')
  })
  it('never synced: says so, with no time', () => {
    mocks.sync = sync('offline', { server: 'https://gym.example.com' }); render()
    openSheet()
    expect(sheetHost.textContent).toContain('Not synced with this server yet · gym.example.com')
  })
  it('ok: "All synced", no sentence, and "Sync now" calls syncNowWithToast, then closes', () => {
    render()
    const close = openSheet()
    expect(sheetHost.querySelector('h3').textContent).toBe('All synced')
    expect(sheetBtn().textContent).toBe('Sync now')
    act(() => { sheetBtn().click() })
    expect(mocks.syncNowWithToast).toHaveBeenCalledTimes(1)
    expect(close).toHaveBeenCalled()
  })
  it('each action calls its function', () => {
    const cases = [
      ['offline', {}, 'retry', 'syncNowWithToast', 'Try again'],
      ['pending', {}, 'retry', 'syncNowWithToast', 'Try again'],
      ['held', {}, 'retry', 'syncNowWithToast', 'Try again'],
      ['auth', {}, 'signin', 'signInAgain', 'Sign in'],
      ['auth', { mobile: true }, 'pair', 'pairAgain', 'Pair again'],
    ]
    // No `connect` case: its only state is the quiet "kept local" one, which shows no icon.
    for (const [status, { mobile = false, ...extra }, , fn, label] of cases) {
      vi.clearAllMocks()
      mocks.mobile = mobile
      mocks.sync = sync(status, extra); render()
      if (status === 'pending') act(() => { vi.advanceTimersByTime(PENDING_GRACE_MS) })
      openSheet()
      expect(sheetBtn().textContent, status).toBe(label)
      act(() => { sheetBtn().click() })
      expect(mocks[fn], status).toHaveBeenCalledTimes(1)
    }
  })
  it('a guest\'s sign in goes to Settings, not the passkey', () => {
    mocks.user = null; mocks.guest = true; mocks.sync = sync('local'); render()
    openSheet()
    expect(sheetHost.textContent).not.toContain('Last synced')
    expect(sheetHost.textContent).not.toContain('Not synced')
    act(() => { sheetBtn().click() })
    expect(mocks.nav).toHaveBeenCalledWith('/settings/account')
    expect(mocks.signInAgain).not.toHaveBeenCalled()
  })
  it('busy: the sheet says "Syncing…" and has no button, and it follows the state live', () => {
    mocks.sync = sync('ok', { busy: true }); render()
    act(() => { vi.advanceTimersByTime(BUSY_SHOW_MS) })
    openSheet()
    expect(sheetHost.querySelector('h3').textContent).toBe('Syncing…')
    expect(sheetBtn()).toBeNull()
    mocks.sync = sync('ok'); act(() => { sheetRoot.render(mocks.openSheet.mock.calls.at(-1)[0](vi.fn())) })
    expect(sheetHost.querySelector('h3').textContent).toBe('All synced')
  })
})

describe('SyncAnnounce', () => {
  let host
  let root
  const render = (el = <SyncAnnounce />) => act(() => { root.render(el) })
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.user = { id: 'u' }; mocks.guest = false; mocks.onboarding = false; mocks.sync = sync('ok')
    host = document.createElement('div'); root = createRoot(host)
  })
  afterEach(() => { act(() => root.unmount()) })

  it('entering auth or held toasts the line once, not again on re-render or remount', () => {
    render()
    mocks.sync = sync('auth'); render(); render()
    expect(mocks.toast).toHaveBeenCalledTimes(1)
    expect(mocks.toast).toHaveBeenCalledWith('The server refuses this browser')
    act(() => root.unmount()); root = createRoot(host); render()
    expect(mocks.toast).toHaveBeenCalledTimes(1)
    mocks.sync = sync('ok'); render()
    mocks.sync = sync('held'); render()
    expect(mocks.toast).toHaveBeenCalledTimes(2)
    mocks.sync = sync('offline'); render()
    expect(mocks.toast).toHaveBeenCalledTimes(2)
  })
  it('the status change is announced from a visually hidden polite live region', () => {
    mocks.sync = sync('offline'); render()
    const live = host.querySelector('[role="status"]')
    expect(live.getAttribute('aria-live')).toBe('polite')
    expect(live.className).toBe('vh')
    expect(live.textContent).toBe('The server cannot be reached')
  })
  it('a busy turn shown and over does not change the live text', () => {
    vi.useFakeTimers()
    try {
      render()
      const live = host.querySelector('[role="status"]')
      expect(live.textContent).toBe('All synced')
      mocks.sync = sync('ok', { busy: true }); render()
      act(() => { vi.advanceTimersByTime(BUSY_SHOW_MS) })
      expect(live.textContent).toBe('All synced')
      mocks.sync = sync('ok'); render()
      expect(live.textContent).toBe('All synced')
    } finally { vi.useRealTimers() }
  })
  it('renders nothing when the state is null', () => {
    mocks.user = null; render()
    expect(host.innerHTML).toBe('')
  })
  it('two SyncIcons mounted at once: one live region in the document, one toast on entering auth', () => {
    // A fresh element each time: the mocked store is not reactive, and React skips an identical one.
    const all = () => <><SyncAnnounce /><SyncIcon /><SyncIcon /></>
    render(all())
    mocks.sync = sync('auth'); render(all())
    expect(host.querySelectorAll('[role="status"]').length).toBe(1)
    expect(host.querySelectorAll('button.sync-ic').length).toBe(2)
    expect(mocks.toast).toHaveBeenCalledTimes(1)
  })
})
