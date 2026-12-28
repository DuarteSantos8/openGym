// @vitest-environment happy-dom

/* The December notification is account-owned. Signing out of the account, or deleting it, must
   take the phone's alarm and claim back, push that claim while the session can still send it, and
   do so without letting a failed cleanup block the account flow. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const state = vi.hoisted(() => ({ calls: [], release: null, sync: null, userAtRelease: null, afterRelease: false }))

vi.mock('../lib/mobile.js', async importOriginal => ({ ...(await importOriginal()), MOBILE: true }))
vi.mock('../lib/api.js', async importOriginal => ({
  ...(await importOriginal()),
  api: vi.fn(async path => { state.calls.push(path); return { ok: true } }),
  setRemoteAuth: vi.fn(),
}))
vi.mock('../lib/wrapped-notify.js', () => ({
  releaseWrappedNotification: vi.fn(async update => {
    state.calls.push('release')
    state.userAtRelease = useStore.getState().user?.id ?? null
    state.afterRelease = true
    await update(s => { s.wrapped = { ...s.wrapped, phone: null } })
    return true
  }),
  ackWrappedNotificationRelease: vi.fn(() => { state.calls.push('ack') }),
  restoreWrappedNotification: vi.fn(async () => { state.calls.push('restore'); return true }),
  syncWrappedNotification: vi.fn(async () => { state.calls.push('sync'); return 'schedule' }),
}))
vi.mock('./useUI.js', () => ({ useUI: { getState: () => ({ toast: vi.fn(), stopRest: vi.fn(), abandonWork: vi.fn() }) } }))
vi.mock('../sheets.jsx', () => ({ askAddDeviceData: async () => true }))

import { DEF, useStore } from './useStore.js'
import { api } from '../lib/api.js'
import { ackWrappedNotificationRelease, releaseWrappedNotification, restoreWrappedNotification, syncWrappedNotification } from '../lib/wrapped-notify.js'

const clone = v => JSON.parse(JSON.stringify(v))
const before = (first, second) => {
  const a = state.calls.indexOf(first)
  const b = state.calls.indexOf(second, a + 1)
  expect(a).toBeGreaterThanOrEqual(0)
  expect(b).toBeGreaterThan(a)
}
// The claim must travel in the push that follows the release, and that same push must precede the
// logout. Looking for the first push after release and then locating logout after it prevents the
// two assertions from accepting different profile pushes.
const pushAfterRelease = () => {
  const release = state.calls.indexOf('release')
  expect(release).toBeGreaterThanOrEqual(0)
  const at = state.calls.findIndex((c, i) => i > release && c === '/api/data')
  expect(at).toBeGreaterThan(release)
  return at
}
const logoutAfterPush = (path, push) => {
  const at = state.calls.indexOf(path, push + 1)
  expect(at).toBeGreaterThan(push)
}

beforeEach(() => {
  state.calls.length = 0
  state.userAtRelease = null
  state.afterRelease = false
  api.mockImplementation(async path => { state.calls.push(path); return { ok: true } })
  releaseWrappedNotification.mockImplementation(async update => {
    state.calls.push('release')
    state.userAtRelease = useStore.getState().user?.id ?? null
    state.afterRelease = true
    await update(s => { s.wrapped = { ...s.wrapped, phone: null } })
    return true
  })
  ackWrappedNotificationRelease.mockImplementation(() => { state.calls.push('ack') })
  restoreWrappedNotification.mockImplementation(async () => { state.calls.push('restore'); return true })
  syncWrappedNotification.mockImplementation(async () => { state.calls.push('sync'); return 'schedule' })
  vi.stubGlobal('Notification', { permission: 'granted' })
  localStorage.clear()
  useStore.setState({ S: { ...clone(DEF), _ts: 1 }, user: null, ready: true })
  useStore.getState().setUser({ id: 'u1', name: 'Olga' })
})

afterEach(() => {
  vi.unstubAllGlobals()
  vi.clearAllMocks()
  localStorage.clear()
  useStore.setState({ S: clone(DEF), user: null, ready: false })
})

describe('signing out on a phone releases the Wrapped notification', () => {
  it('sign out: releases the alarm and pushes the claim before the logout request', async () => {
    expect(await useStore.getState().signOut({ force: true })).toEqual({ owed: false })
    const push = pushAfterRelease()
    logoutAfterPush('/api/logout', push)
    expect(state.userAtRelease).toBe('u1')
    expect(releaseWrappedNotification).toHaveBeenCalledTimes(1)
    expect(ackWrappedNotificationRelease).toHaveBeenCalledTimes(1)
  })

  it('sign out everywhere: releases and pushes the claim before the server ends the sessions', async () => {
    expect(await useStore.getState().signOutAll({ force: true })).toEqual({ owed: false })
    const push = pushAfterRelease()
    logoutAfterPush('/api/logout/all', push)
    expect(state.userAtRelease).toBe('u1')
    before('/api/logout/all', 'ack')
    expect(ackWrappedNotificationRelease).toHaveBeenCalledTimes(1)
  })

  it('sign out everywhere that fails puts the alarm back for the account that is still signed in', async () => {
    api.mockImplementation(async path => {
      state.calls.push(path)
      if (path === '/api/logout/all') throw new Error('offline')
      return { ok: true }
    })
    await expect(useStore.getState().signOutAll({ force: true })).rejects.toThrow('offline')
    before('release', '/api/logout/all')
    before('/api/logout/all', 'restore')
    expect(restoreWrappedNotification).toHaveBeenCalledTimes(1)
    expect(syncWrappedNotification).not.toHaveBeenCalled()
    expect(ackWrappedNotificationRelease).not.toHaveBeenCalled()
  })

  it('deleting the account releases the alarm before the local session is cleared', async () => {
    await useStore.getState().deleteAccount('Olga', { password: 'x' })
    before('/api/account/delete', 'release')
    expect(state.userAtRelease).toBe('u1')
    expect(useStore.getState().user).toBeNull()
    expect(ackWrappedNotificationRelease).toHaveBeenCalledTimes(1)
    expect(syncWrappedNotification).not.toHaveBeenCalled()
  })

  it('a cleanup that throws does not stop the sign-out', async () => {
    releaseWrappedNotification.mockRejectedValueOnce(new Error('native bridge missing'))
    expect(await useStore.getState().signOut({ force: true })).toEqual({ owed: false })
    expect(state.calls).toContain('/api/logout')
    expect(releaseWrappedNotification).toHaveBeenCalledTimes(1)
    expect(ackWrappedNotificationRelease).not.toHaveBeenCalled()
  })

  it('sign out: keeps the release work when the claim push fails', async () => {
    api.mockImplementation(async path => {
      state.calls.push(path)
      if (path === '/api/data' && state.afterRelease) throw new Error('offline')
      return { ok: true }
    })
    expect(await useStore.getState().signOut({ force: true })).toEqual({ owed: false })
    expect(state.calls).toContain('/api/logout')
    expect(releaseWrappedNotification).toHaveBeenCalledTimes(1)
    expect(ackWrappedNotificationRelease).not.toHaveBeenCalled()
  })

  it('sign out everywhere: no acknowledgement when the claim push failed', async () => {
    api.mockImplementation(async path => {
      state.calls.push(path)
      if (path === '/api/data' && state.afterRelease) throw new Error('offline')
      return { ok: true }
    })
    expect(await useStore.getState().signOutAll({ force: true })).toEqual({ owed: false })
    expect(state.calls).toContain('/api/logout/all')
    expect(restoreWrappedNotification).not.toHaveBeenCalled()
    expect(ackWrappedNotificationRelease).not.toHaveBeenCalled()
  })

  it('sign out everywhere: a failed rollback does not fall through to ordinary sync', async () => {
    api.mockImplementation(async path => {
      state.calls.push(path)
      if (path === '/api/logout/all') throw new Error('offline')
      return { ok: true }
    })
    restoreWrappedNotification.mockImplementationOnce(async () => { state.calls.push('restore'); return false })
    await expect(useStore.getState().signOutAll({ force: true })).rejects.toThrow('offline')
    before('/api/logout/all', 'restore')
    expect(syncWrappedNotification).not.toHaveBeenCalled()
    expect(ackWrappedNotificationRelease).not.toHaveBeenCalled()
  })

  it('sign out: a profile push already running finishes before logout and acknowledgement', async () => {
    let unlock
    const gate = new Promise(resolve => { unlock = resolve })
    let started
    const firstStarted = new Promise(resolve => { started = resolve })
    let puts = 0
    api.mockImplementation(async path => {
      state.calls.push(path)
      if (path !== '/api/data') return { ok: true }
      puts += 1
      if (puts === 1) {
        started()
        await gate
      }
      return { ok: true, rev: puts }
    })
    const first = useStore.getState().pushState()
    await firstStarted
    const signing = useStore.getState().signOut({ force: true })
    await new Promise(resolve => setTimeout(resolve, 0))
    // The in-flight profile push holds the sign-out before it touches the alarm or the session.
    expect(state.calls).not.toContain('release')
    expect(state.calls).not.toContain('/api/logout')
    expect(state.calls).not.toContain('ack')
    unlock()
    expect(await first).toBe(true)
    expect(await signing).toEqual({ owed: false })
    expect(puts).toBeGreaterThanOrEqual(2)
    const lastPush = state.calls.lastIndexOf('/api/data')
    expect(state.calls.indexOf('/api/logout')).toBeGreaterThan(lastPush)
    expect(state.calls.lastIndexOf('ack')).toBeGreaterThan(lastPush)
    expect(ackWrappedNotificationRelease).toHaveBeenCalledTimes(1)
  })
})
