// @vitest-environment happy-dom
// The session half of lib/coach-api.js: a failed lookup is not "there is no session", and the
// phone's BYOK conversation is the old synced chat until the local session takes over.
import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({ state: null, api: null }))
vi.mock('./demo.js', () => ({ DEMO: false }))
vi.mock('./mobile.js', () => ({ MOBILE: true }))
vi.mock('./api.js', () => ({ api: (...a) => mocks.api(...a) }))
vi.mock('../store/useStore.js', () => ({ useStore: { getState: () => mocks.state } }))
vi.mock('../store/useUI.js', () => ({ useUI: { getState: () => ({ toast: () => {} }) } }))

const { appendSessionUiMessage, coachSessionMessages } = await import('./coach-api.js')

const serverState = () => ({
  S: { coach: { chat: [] } },
  coachLocal: { mode: 'server' }
})

beforeEach(() => {
  localStorage.clear()
  mocks.state = serverState()
  mocks.api = async () => ({})
})

describe('the Coach session API', () => {
  it('a failed lookup does not create a second session', async () => {
    const calls = []
    mocks.api = async (url, opts) => {
      calls.push([url, (opts && opts.method) || 'GET'])
      if (url === '/api/agent/sessions') throw new Error('offline')
      return {}
    }
    expect(await appendSessionUiMessage({ role: 'coach', kind: 'applied', text: 'Applied' })).toBe(null)
    expect(calls.filter(c => c[1] === 'POST')).toEqual([])
  })

  it('creates the Coach session only after a successful empty list, then posts the line', async () => {
    const calls = []
    mocks.api = async (url, opts) => {
      calls.push([url, (opts && opts.method) || 'GET'])
      if (url === '/api/agent/sessions' && !(opts && opts.method)) return { sessions: [] }
      if (url === '/api/agent/sessions' && opts.method === 'POST') return { session: { id: 'ses_1', kind: 'coach' } }
      if (url === '/api/agent/sessions/ses_1/messages') return { ok: true }
      return {}
    }
    expect(await appendSessionUiMessage({ role: 'coach', kind: 'applied', text: 'Applied' })).toEqual({ ok: true })
    expect(calls.map(c => c.join(' '))).toEqual([
      '/api/agent/sessions GET',
      '/api/agent/sessions POST',
      '/api/agent/sessions/ses_1/messages POST'
    ])
  })

  it('reading the thread rejects when the lookup fails, so an error is not taken for an empty session', async () => {
    mocks.api = async () => { throw new Error('offline') }
    await expect(coachSessionMessages()).rejects.toThrow('offline')
  })

  it('BYOK: the old state chat is imported into the local session before a UI line', async () => {
    mocks.state = {
      S: { coach: { chat: [
        { id: 'u1c', at: 1, role: 'user', kind: 'text', text: 'old q' },
        { id: 'c1c', at: 2, role: 'coach', kind: 'text', text: 'old a' }
      ] } },
      coachLocal: { mode: 'byok' }
    }
    await appendSessionUiMessage({ role: 'coach', kind: 'applied', text: 'Applied' })
    const m = await import('./coach-local-session.js')
    expect(m.localSessionModel().map(x => x.text)).toEqual(['old q', 'old a'])
    expect(m.localSessionUi().some(x => x.kind === 'applied')).toBe(true)
  })
})
