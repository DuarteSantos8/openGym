// @vitest-environment happy-dom
// /api/config is what tells a client what the server offers (guest mode, integrations, ...).
// loadConfig() caches it for a boot; refreshConfig() always asks: a setup screen on a paired
// phone relies on that, because the admin may have switched something on since boot.
// The bug this pins: the phone never fetched it at all, and said the server offered nothing
// to a server whose admin had just switched it on.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('../lib/api.js', () => ({ api: vi.fn() }))

import { api } from '../lib/api.js'
import { useStore } from './useStore.js'

beforeEach(() => { api.mockReset(); useStore.setState({ config: null }) })
afterEach(() => { useStore.setState({ config: null }) })

describe('server config', () => {
  it('loadConfig fetches once and then answers from the cache', async () => {
    api.mockResolvedValue({ invite_only: true, allow_guest: false, integrations: { providers: ['webhook'] } })
    expect(await useStore.getState().loadConfig()).toEqual({ invite_only: true, allow_guest: false, integrations: { providers: ['webhook'] } })
    expect(await useStore.getState().loadConfig()).toMatchObject({ integrations: { providers: ['webhook'] } })
    expect(api).toHaveBeenCalledTimes(1)
    expect(api).toHaveBeenCalledWith('/api/config')
  })

  it('refreshConfig always asks the server, so something switched on after boot is seen', async () => {
    api.mockResolvedValueOnce({ invite_only: true, allow_guest: false })
    await useStore.getState().loadConfig()
    expect(useStore.getState().config.integrations).toBeUndefined()

    api.mockResolvedValueOnce({ invite_only: true, allow_guest: false, integrations: { providers: ['webhook'] } })
    await useStore.getState().refreshConfig()
    expect(useStore.getState().config.integrations.providers).toEqual(['webhook'])
    expect(api).toHaveBeenCalledTimes(2)
  })

  it('a sign-in re-asks only when the held copy was fetched without a session', async () => {
    // GET /api/config says `signed_in: true` only to a session, and only then carries the
    // session's blocks (api/server.js: integrations, the library, API tokens, trainers). So a
    // copy without it came back unauthenticated, and those blocks are missing from it.
    localStorage.clear()
    api.mockResolvedValueOnce({ invite_only: false, allow_guest: true, signed_in: false })
    await useStore.getState().loadConfig()
    expect(useStore.getState().config.integrations).toBeUndefined()

    api.mockResolvedValueOnce({ invite_only: false, allow_guest: true, signed_in: true, integrations: { providers: ['webhook'] } })
    useStore.getState().setUser({ id: 'u1', name: 'A' })
    await vi.waitFor(() => expect(useStore.getState().config.integrations.providers).toEqual(['webhook']))
    expect(api).toHaveBeenCalledTimes(2)

    // A copy made for a session is already the right answer.
    useStore.getState().setUser({ id: 'u1', name: 'A' })
    expect(api).toHaveBeenCalledTimes(2)

    // Including on an instance that offers no session blocks at all: the flag alone decides,
    // so a signed-in browser does not re-ask on every sign-in and every boot.
    useStore.setState({ config: { invite_only: false, allow_guest: true, signed_in: true } })
    useStore.getState().setUser({ id: 'u1', name: 'A' })
    expect(api).toHaveBeenCalledTimes(2)

    // A leftover AI Coach block from an older server is not the session flag.
    useStore.setState({ config: { invite_only: false, allow_guest: true, coach: null } })
    api.mockResolvedValueOnce({ invite_only: false, allow_guest: true, signed_in: true })
    useStore.getState().setUser({ id: 'u1', name: 'A' })
    await vi.waitFor(() => expect(useStore.getState().config.signed_in).toBe(true))
    expect(api).toHaveBeenCalledTimes(3)
    useStore.setState({ user: null })
    localStorage.clear()
  })

  it('two callers asking at once make one request', async () => {
    // Signing in re-asks and the pairing flow awaits a refresh of its own right after it, so
    // both used to go out. It is one answer.
    api.mockResolvedValue({ invite_only: false, allow_guest: true, signed_in: true })
    const [a, b] = await Promise.all([useStore.getState().refreshConfig(), useStore.getState().refreshConfig()])
    expect(api).toHaveBeenCalledTimes(1)
    expect(a).toEqual(b)

    // Not a cache, though: the next caller gets a fresh answer, which is the whole point of
    // refreshConfig: an admin can switch something on while a phone sits on a setup screen.
    await useStore.getState().refreshConfig()
    expect(api).toHaveBeenCalledTimes(2)
  })

  it('an unreachable server leaves the cached config alone', async () => {
    useStore.setState({ config: { integrations: { providers: ['webhook'] } } })
    api.mockRejectedValueOnce(new Error('offline'))
    expect(await useStore.getState().refreshConfig()).toBeNull()
    expect(useStore.getState().config.integrations.providers).toEqual(['webhook'])
  })
})
