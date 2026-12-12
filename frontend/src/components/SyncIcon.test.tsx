// @vitest-environment happy-dom
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { BUSY_SHOW_MS, syncIconState, useSyncIcon, useSyncTrouble } from './SyncIcon.tsx'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const mocks = vi.hoisted(() => ({ sync: null as unknown, user: null as unknown, guest: false, onboarding: false }))
vi.mock('../store/useStore.js', () => {
  const snap = () => ({ sync: mocks.sync, user: mocks.user, needsMobileOnboarding: mocks.onboarding, isGuest: () => mocks.guest })
  const useStore = (sel?: (s: ReturnType<typeof snap>) => unknown) => (sel ? sel(snap()) : snap())
  useStore.getState = snap
  return { useStore }
})

const base = { online: true, waited: false, busyShown: false, user: { id: 'u' }, guest: false, demo: false, onboarding: false, mobile: false }
const sync = (status: string, extra = {}) => ({ status, pending: false, lastError: null, busy: false, ...extra })
const st = (status: string, o = {}, extra = {}) => syncIconState(sync(status, extra), { ...base, ...o })

describe('syncIconState', () => {
  it('ok: cloud, ok tone, no spin, label is the view line', () => {
    const s = st('ok')
    expect(s).toMatchObject({ icon: 'cloud', tone: 'ok', spin: false, label: 'All synced' })
    expect(s?.label).toBe(s?.view?.line)
  })
  it('pending past the grace: reset, wait', () => {
    expect(st('pending', { waited: true })).toMatchObject({ icon: 'reset', tone: 'wait', spin: false })
  })
  it('held: reset, wait, no grace needed', () => {
    expect(st('held')).toMatchObject({ icon: 'reset', tone: 'wait' })
  })
  it('offline (server): cloudSlash, off', () => {
    expect(st('offline')).toMatchObject({ icon: 'cloudSlash', tone: 'off' })
  })
  it('error: warning, bad', () => {
    expect(st('error', {}, { lastError: { status: 500 } })).toMatchObject({ icon: 'warning', tone: 'bad' })
  })
  it('auth: lock, bad', () => {
    expect(st('auth')).toMatchObject({ icon: 'lock', tone: 'bad' })
  })
  it('auth shows with no user: the session ended', () => {
    expect(st('auth', { user: null })).toMatchObject({ icon: 'lock', tone: 'bad' })
  })
  it('a guest in a browser: lock, tone quiet', () => {
    expect(st('local', { user: null, guest: true })).toMatchObject({ icon: 'lock', tone: 'quiet' })
  })
  it('returns null for a phone kept local, the demo, onboarding, and nobody signed in', () => {
    expect(st('local', { mobile: true, user: null, guest: true })).toBeNull()
    expect(st('ok', { demo: true })).toBeNull()
    expect(st('ok', { onboarding: true })).toBeNull()
    expect(st('local', { user: null })).toBeNull()
    expect(syncIconState(null, base)).toBeNull()
  })
  it('status pending before the grace reads as ok: cloud, grey', () => {
    expect(st('pending')).toMatchObject({ icon: 'cloud', tone: 'ok', label: 'All synced' })
  })
  it('busy under 400 ms does not change the icon', () => {
    expect(st('ok', { busyShown: false }, { busy: true })).toMatchObject({ icon: 'cloud', tone: 'ok', spin: false })
    expect(st('pending', { busyShown: false }, { busy: true })).toMatchObject({ icon: 'cloud', tone: 'ok', spin: false })
  })
  it('busy shown while ok or pending: reset, tone busy, spin true, label "Syncing…"', () => {
    for (const status of ['ok', 'pending']) {
      expect(st(status, { busyShown: true }, { busy: true })).toMatchObject({ icon: 'reset', tone: 'busy', spin: true, label: 'Syncing…' })
    }
    expect(st('pending', { busyShown: true, waited: true })).toMatchObject({ tone: 'busy', spin: true })
  })
  it("busy shown while offline, error or auth keeps that state's icon, spin false", () => {
    expect(st('offline', { busyShown: true })).toMatchObject({ icon: 'cloudSlash', spin: false })
    expect(st('error', { busyShown: true })).toMatchObject({ icon: 'warning', spin: false })
    expect(st('auth', { busyShown: true })).toMatchObject({ icon: 'lock', spin: false })
    expect(st('held', { busyShown: true })).toMatchObject({ tone: 'wait', spin: false })
  })
  it('device offline wins over a stale ok, and over busy', () => {
    expect(st('ok', { online: false })).toMatchObject({ icon: 'cloudSlash', tone: 'off' })
    expect(st('ok', { online: false, busyShown: true })).toMatchObject({ icon: 'cloudSlash', spin: false })
    expect(st('pending', { online: false })).toMatchObject({ icon: 'cloudSlash', tone: 'off' })
  })
})

describe('useSyncIcon and useSyncTrouble', () => {
  let host: HTMLDivElement
  let root: ReturnType<typeof createRoot>
  const seen: { icon: ReturnType<typeof useSyncIcon>, trouble: boolean }[] = []
  function Probe() { seen.push({ icon: useSyncIcon(), trouble: useSyncTrouble() }); return null }
  const last = () => seen[seen.length - 1]!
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
  it('pending turns into wait only after the grace', () => {
    mocks.sync = sync('pending'); render()
    expect(last().icon?.tone).toBe('ok')
    act(() => { vi.advanceTimersByTime(5000) })
    expect(last().icon?.tone).toBe('wait')
  })
  it('trouble is true for off, bad and wait; false for ok, busy, quiet and null', () => {
    for (const [status, want] of [['offline', true], ['error', true], ['auth', true], ['held', true], ['ok', false]] as const) {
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
