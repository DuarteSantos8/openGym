// @vitest-environment happy-dom

/* A firewall in front of the server (ModSecurity or CrowdSec with the OWASP core rules, rule 920450)
   can refuse any request with a Content-Encoding header: a 403 with its own page, not openGym's
   JSON (#1947). The gzipped sync push then never got through and the app said the server could not
   be reached. Such a 403 gets the push plain at once, and plain for the rest of the run. openGym's
   own 403 (its JSON `error`) is a real refusal and is not retried. Own file: the plain switch lasts
   the whole run, so it cannot share a store with the gzip tests in useStore.gzip-push.test.jsx. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('../lib/api.js', () => ({ api: vi.fn(), setRemoteAuth: vi.fn() }))
vi.mock('./useUI.js', () => ({ useUI: { getState: () => ({ toast: vi.fn() }) } }))

import { api as realApi } from '../lib/api.js'
import { DEF, useStore } from './useStore.js'

const api = vi.mocked(realApi)
const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v))
const puts = () => api.mock.calls.filter(([, o]) => (o as any)?.method === 'PUT').map(([, o]) => o as any)
const signedIn = () => {
  const S = { ...clone(DEF), _ts: 100 }
  localStorage.setItem('gym_sync', JSON.stringify({ rev: 3, ts: S._ts }))
  useStore.setState({ S, config: { gzip_body: true }, user: { id: 'u1' }, ready: true, sync: { offline: false, pending: false, lastSynced: 0 } })
}
const forbidden = (data: unknown) => Object.assign(new Error('Forbidden'), { status: 403, data })

beforeEach(() => { localStorage.clear(); api.mockReset() })
afterEach(() => { localStorage.clear(); useStore.setState({ S: clone(DEF), user: null, ready: false, config: null }) })

describe('sync push behind a firewall that refuses Content-Encoding', () => {
  // One test: the store remembers a refusal for the run, so two tests would depend on their order.
  it("openGym's own 403 is not retried plain; one that is not gets it plain, and plain after that", async () => {
    signedIn()
    api.mockRejectedValueOnce(forbidden({ error: 'forbidden' }))
    await useStore.getState().pushState()
    expect(puts().map((o: any) => !!o.gzip)).toEqual([true])

    api.mockReset()
    signedIn()
    api.mockRejectedValueOnce(forbidden({}))
    api.mockResolvedValueOnce({ ok: true, rev: 4 })
    await useStore.getState().pushState()
    expect(puts().map((o: any) => !!o.gzip)).toEqual([true, false])
    expect(JSON.parse(puts()[1].body).baseRev).toBe(3)

    api.mockReset()
    signedIn()
    api.mockResolvedValueOnce({ ok: true, rev: 5 })
    await useStore.getState().pushState()
    expect(puts().map((o: any) => !!o.gzip)).toEqual([false])
  })
})
