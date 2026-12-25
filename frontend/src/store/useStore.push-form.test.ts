// @vitest-environment happy-dom

/* #1947 again: 1.4.7 sent the push plain when a firewall refused gzip, and CrowdSec refused that too
   ("protocol error: too_many_args"): it flattens a JSON body into one argument per value. And in the
   phone app the refusal cannot even be read (the firewall's page has no CORS header), so the first
   fallback never ran there and the app said the server could not be reached. Here `api` plays such a
   firewall. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('../lib/api.js', () => ({ api: vi.fn(), setRemoteAuth: vi.fn() }))
vi.mock('./useUI.js', () => ({ useUI: { getState: () => ({ toast: vi.fn() }) } }))

import { api as realApi } from '../lib/api.js'
import { PUSH_FORM_KEY } from '../lib/push-form.ts'
import { DEF, useStore } from './useStore.js'

const api = vi.mocked(realApi)
const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v))
type Opts = { method?: string; body: string; gzip?: boolean; headers?: Record<string, string> }
const formOf = (o: Opts) => (o.gzip ? 'gzip' : o.headers?.['Content-Type'] === 'application/octet-stream' ? 'raw' : 'json')
let puts: string[] = []
const caps = { gzip_body: true, raw_body: true }
/** `lets`: the forms that reach the server; `refuse`: how the others fail; `up`: whether it answers at all. */
const server = ({ lets, refuse, up = true, config = caps }: { lets: string[]; refuse: () => Error; up?: boolean; config?: object }) => {
  api.mockImplementation((async (path: string, o?: Opts) => {
    if (o?.method === 'PUT') {
      puts.push(formOf(o))
      if (!up || !lets.includes(formOf(o))) throw Object.assign(refuse(), { req: 'PUT /api/data' })
      return { ok: true, rev: 4 }
    }
    if (!up) throw new TypeError('Load failed')
    if (path === '/api/config') return config
    return { state: { ...clone(DEF), _ts: 1 }, rev: 3 }
  }) as never)
}
const page403 = () => Object.assign(new Error('x'), { status: 403, code: 'bad-response', data: {} })
const silence = () => new TypeError('Load failed')
let host = 0
const signedIn = (config: object = caps, rev: number | null = 3) => {
  // Another server each time: what got through is remembered per server, for the run too.
  window.history.replaceState(null, '', '/')
  Object.defineProperty(window, 'location', { configurable: true, value: { ...window.location, origin: 'https://s' + (++host) + '.test', pathname: '/', href: 'https://s' + host + '.test/' } })
  const S = { ...clone(DEF), _ts: 100, workouts: [{ id: 'w1', d: '2026-12-01', entries: [] }] }
  if (rev != null) localStorage.setItem('gym_sync', JSON.stringify({ rev, ts: 100 }))
  useStore.setState({ S, config, user: { id: 'u1' }, ready: true, sync: { offline: false, pending: false, lastSynced: 0 } } as never)
}
const sync = () => useStore.getState().sync as { status: string; lastError: { code: string; push?: boolean; req?: string } | null }

beforeEach(() => { localStorage.clear(); api.mockReset(); puts = [] })
afterEach(() => { localStorage.clear(); useStore.setState({ S: clone(DEF), user: null, ready: false, config: null } as never) })

describe('a firewall in front of the server', () => {
  it('that refuses gzip and JSON with its own page gets the push as raw text, and keeps getting it', async () => {
    signedIn(); server({ lets: ['raw'], refuse: page403 })
    await useStore.getState().pushState()
    expect(puts).toEqual(['gzip', 'json', 'raw'])
    expect(sync().status).toBe('ok')
    await useStore.getState().pushState()
    expect(puts).toEqual(['gzip', 'json', 'raw', 'raw'])
    expect(JSON.parse(localStorage.getItem(PUSH_FORM_KEY)!).form).toBe('raw')
  })

  it('whose refusal the phone cannot read is told from no network by asking the server something small', async () => {
    signedIn(); server({ lets: ['raw'], refuse: silence })
    await useStore.getState().pushState()
    expect(puts).toEqual(['gzip', 'json', 'raw'])
    expect(sync().status).toBe('ok')
  })

  it('no network: one try, nothing sent again, and it is offline', async () => {
    signedIn(); server({ lets: [], refuse: silence, up: false })
    await useStore.getState().pushState()
    expect(puts).toEqual(['gzip'])
    expect(sync().status).toBe('offline')
  })

  it('a push without a base (a deliberate replace) that got no answer is one try', async () => {
    signedIn(caps, null); server({ lets: ['raw'], refuse: silence })
    await useStore.getState().pushState()
    expect(puts).toEqual(['gzip'])
  })

  it('an older server without raw: said as a blocked upload, and a read that works does not hide it', async () => {
    const old = { gzip_body: true }
    signedIn(old); server({ lets: [], refuse: silence, config: old })
    await useStore.getState().pushState()
    expect(puts).toEqual(['gzip', 'json'])
    expect(sync()).toMatchObject({ status: 'error', offline: false, pending: true, lastError: { code: 'push-blocked', push: true, req: 'PUT /api/data' } })
    // The pull reads fine, pushes what is owed once more, and the reason is still there.
    await useStore.getState().pullState()
    expect(sync()).toMatchObject({ status: 'error', lastError: { code: 'push-blocked' } })
    // The firewall is told to let it through: gone with the next push.
    server({ lets: ['json'], refuse: silence, config: old })
    await useStore.getState().pushState()
    expect(sync()).toMatchObject({ status: 'ok', lastError: null })
  })

  it('that starts refusing the form it used to let through: the others are tried again', async () => {
    signedIn(); server({ lets: ['raw'], refuse: page403 })
    await useStore.getState().pushState()
    // Two hours on, its rules are the other way round.
    vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 2 * 3600000)
    try {
      server({ lets: ['json'], refuse: page403 }); puts = []
      await useStore.getState().pushState()
      expect(puts).toEqual(['raw'])
      expect(localStorage.getItem(PUSH_FORM_KEY)).toBe(null)
      await useStore.getState().pushState()
      expect(puts).toEqual(['raw', 'gzip', 'json'])
      expect(sync().status).toBe('ok')
    } finally { vi.mocked(Date.now).mockRestore() }
  })

  it('that refuses every form gets one try per retry, not all of them again', async () => {
    signedIn(); server({ lets: [], refuse: page403 })
    await useStore.getState().pushState()
    await useStore.getState().pushState()
    await useStore.getState().pushState()
    expect(puts).toEqual(['gzip', 'json', 'raw', 'raw', 'raw'])
  })
})
