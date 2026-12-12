// @vitest-environment happy-dom
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useSyncIcon, useSyncTrouble } from './SyncIcon.jsx'
import { PENDING_GRACE_MS } from './ServerSync.jsx'
import { BUSY_SHOW_MS } from './sync-icon-state.ts'

globalThis.IS_REACT_ACT_ENVIRONMENT = true

const mocks = vi.hoisted(() => ({ sync: null, user: null, guest: false, onboarding: false }))
vi.mock('../store/useStore.js', () => {
  const snap = () => ({ sync: mocks.sync, user: mocks.user, needsMobileOnboarding: mocks.onboarding, isGuest: () => mocks.guest })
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
