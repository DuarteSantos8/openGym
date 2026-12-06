// @vitest-environment happy-dom
// The browser kills the tab mid-rest (low memory, a closed tab): sessionStorage dies with it. The
// rest is kept in localStorage, and coming back the page picks it up again at the same end; a
// paused rest comes back held at the seconds it had.
import { describe, expect, it, beforeEach, afterEach, vi } from 'vitest'

vi.mock('../lib/sound.js', () => ({ beep: vi.fn(), chime: vi.fn(), vibrate: vi.fn(), alertBuzz: vi.fn() }))
vi.mock('../lib/api.js', () => ({ api: vi.fn(() => Promise.resolve({ ok: true })) }))

import { useUI, restoreRest, REST_KEY } from './useUI.js'
import { useStore } from './useStore.js'

let original
beforeEach(() => {
  vi.useFakeTimers()
  original = useStore.getState().S
  useStore.setState({ S: { ...original, active: { id: 'a', entries: [] } } })
  useUI.setState({ timer: null, work: null })
  localStorage.clear(); sessionStorage.clear()
})
afterEach(() => {
  useUI.getState().stopRest()
  useStore.setState({ S: original })
  vi.useRealTimers()
})

describe('the rest timer after the app process was killed', () => {
  it('is kept where a new process can read it', () => {
    useUI.getState().startRest(90, 0)
    expect(JSON.parse(localStorage.getItem(REST_KEY))).toMatchObject({ total: 90, forIdx: 0 })
    expect(sessionStorage.getItem(REST_KEY)).toBeNull()
  })

  it('comes back ending at the same moment', () => {
    const endsAt = Date.now() + 60_000
    localStorage.setItem(REST_KEY, JSON.stringify({ endsAt, total: 90, forIdx: 1, kind: null, paused: false, left: 60 }))
    expect(restoreRest()).toBe(true)
    expect(useUI.getState().timer).toMatchObject({ left: 60, total: 90, endsAt })
  })

  it('a paused one comes back held at the seconds it had', () => {
    localStorage.setItem(REST_KEY, JSON.stringify({ endsAt: 0, total: 90, forIdx: 0, kind: null, paused: true, left: 33 }))
    expect(restoreRest()).toBe(true)
    expect(useUI.getState().timer).toMatchObject({ left: 33, total: 90, paused: true })
  })
})
