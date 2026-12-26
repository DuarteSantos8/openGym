// @vitest-environment happy-dom

/* The December notification is account-owned. Signing out of the account, or deleting it, must
   take the phone's alarm and claim back, push that claim while the session can still send it, and
   do so without letting a failed cleanup block the account flow. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const state = vi.hoisted(() => ({ calls: [], release: null, sync: null, userAtRelease: null }))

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
    await update(s => { s.wrapped = { ...s.wrapped, phone: null } })
    return true
  }),
  syncWrappedNotification: vi.fn(async () => { state.calls.push('sync'); return 'schedule' }),
}))
vi.mock('./useUI.js', () => ({ useUI: { getState: () => ({ toast: vi.fn(), stopRest: vi.fn(), abandonWork: vi.fn() }) } }))
vi.mock('../sheets.jsx', () => ({ askAddDeviceData: async () => true }))

import { DEF, useStore } from './useStore.js'
import { api } from '../lib/api.js'
import { releaseWrappedNotification, syncWrappedNotification } from '../lib/wrapped-notify.js'

const clone = v => JSON.parse(JSON.stringify(v))
const before = (first, second) => {
  const a = state.calls.indexOf(first)
  const b = state.calls.indexOf(second, a + 1)
  expect(a).toBeGreaterThanOrEqual(0)
  expect(b).toBeGreaterThan(a)
}

beforeEach(() => {
  state.calls.length = 0
  state.userAtRelease = null
  api.mockImplementation(async path => { state.calls.push(path); return { ok: true } })
  releaseWrappedNotification.mockImplementation(async update => {
    state.calls.push('release')
    state.userAtRelease = useStore.getState().user?.id ?? null
    await update(s => { s.wrapped = { ...s.wrapped, phone: null } })
    return true
  })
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
    before('release', '/api/data')
    before('/api/data', '/api/logout')
    expect(state.userAtRelease).toBe('u1')
    expect(releaseWrappedNotification).toHaveBeenCalledTimes(1)
  })

  it('sign out everywhere: releases and pushes the claim before the server ends the sessions', async () => {
    expect(await useStore.getState().signOutAll({ force: true })).toEqual({ owed: false })
    before('release', '/api/data')
    before('/api/data', '/api/logout/all')
    expect(state.userAtRelease).toBe('u1')
  })

  it('sign out everywhere that fails puts the alarm back for the account that is still signed in', async () => {
    api.mockImplementation(async path => {
      state.calls.push(path)
      if (path === '/api/logout/all') throw new Error('offline')
      return { ok: true }
    })
    await expect(useStore.getState().signOutAll({ force: true })).rejects.toThrow('offline')
    before('release', '/api/logout/all')
    before('/api/logout/all', 'sync')
    expect(syncWrappedNotification).toHaveBeenCalledTimes(1)
  })

  it('deleting the account releases the alarm before the local session is cleared', async () => {
    await useStore.getState().deleteAccount('Olga', { password: 'x' })
    before('/api/account/delete', 'release')
    expect(state.userAtRelease).toBe('u1')
    expect(useStore.getState().user).toBeNull()
    expect(syncWrappedNotification).not.toHaveBeenCalled()
  })

  it('a cleanup that throws does not stop the sign-out', async () => {
    releaseWrappedNotification.mockRejectedValueOnce(new Error('native bridge missing'))
    expect(await useStore.getState().signOut({ force: true })).toEqual({ owed: false })
    expect(state.calls).toContain('/api/logout')
    expect(releaseWrappedNotification).toHaveBeenCalledTimes(1)
  })
})
