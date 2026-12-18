// @vitest-environment happy-dom
// P1 (1.4.5 UX round): the first-run question waits for an idle app. It used to open 1.2 s after
// the first screen whatever was going on, and a tap on "Load starter plan" in that moment put
// the sheet underneath it.
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { useStore } from '../store/useStore.js'
import { useUI } from '../store/useUI.js'
import { tourState, closeTour, readTour, markOffered, noteStep } from './tour.js'
import { useTourOffer, watchTourOffer, offerDue, offerBlocked, OFFER_SETTLE_MS, OFFER_QUIET_MS } from './tour-offer.js'

let stop = null
let S0
const fresh = () => useStore.setState(st => ({ user: null, S: { ...st.S, active: null, workouts: [] } }))
const tick = async ms => { await vi.advanceTimersByTimeAsync(ms) }
const fire = type => window.dispatchEvent(new Event(type))
const route = hash => {
  globalThis.location.hash = hash
  fire('hashchange')
}

beforeEach(() => {
  vi.useFakeTimers()
  // Drive navigation events explicitly so Happy DOM cannot deliver one in the next test.
  vi.stubGlobal('location', new URL('http://localhost/#/home'))
  localStorage.clear()
  S0 = useStore.getState().S
  fresh()
})
afterEach(() => {
  stop?.(); stop = null
  closeTour()
  useUI.getState().closeAll()
  useStore.setState({ S: S0 })
  document.body.innerHTML = ''
  vi.clearAllTimers()
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('the first-run question waits for an idle app', () => {
  it('someone who just sits on Home gets it after the settle wait, exactly once', async () => {
    const asked = vi.fn()
    stop = watchTourOffer({ onAsked: asked })
    await tick(OFFER_SETTLE_MS - 10)
    expect(tourState()).toBe(null)
    await tick(20)
    expect(tourState()).toEqual({ kind: 'offer' })
    expect(asked).toHaveBeenCalledTimes(1)
    // answered (the card marks it), closed: a second watch has nothing left to ask
    markOffered(); closeTour()
    expect(offerDue()).toBe(null)
    stop()
    stop = watchTourOffer({ onAsked: asked })
    await tick(10000)
    expect(tourState()).toBe(null)
    expect(asked).toHaveBeenCalledTimes(1)
  })

  it('a sheet opened in that moment keeps it away, and it comes once the sheet is closed and things are quiet', async () => {
    stop = watchTourOffer()
    await tick(OFFER_SETTLE_MS - 100)
    fire('pointerdown'); fire('pointerup')
    const sheet = useUI.getState().openSheet(() => null)
    await tick(5000)
    expect(tourState()).toBe(null)
    sheet.close()
    await tick(OFFER_QUIET_MS - 100)
    expect(tourState()).toBe(null)       // just closed: not yet
    await tick(OFFER_QUIET_MS)
    expect(tourState()).toEqual({ kind: 'offer' })
  })

  it('a tap, a key or a scroll just before pushes it back by the quiet time', async () => {
    stop = watchTourOffer()
    await tick(OFFER_SETTLE_MS - 50)
    fire('pointerdown'); fire('pointerup')
    await tick(OFFER_QUIET_MS - 100)
    expect(tourState()).toBe(null)
    fire('scroll')
    await tick(OFFER_QUIET_MS - 100)
    expect(tourState()).toBe(null)
    fire('keydown')
    await tick(OFFER_QUIET_MS - 100)
    expect(tourState()).toBe(null)
    await tick(300)
    expect(tourState()).toEqual({ kind: 'offer' })
  })

  it('waits while a finger is down, a field has the keyboard, or a viewer is open', async () => {
    expect(offerBlocked({ at: Date.now() - 2000, down: 1 })).toBe('finger')
    expect(offerBlocked({ at: Date.now() - 60000, down: 1 })).toBe('')       // a release we never heard of
    const input = document.body.appendChild(document.createElement('input'))
    input.focus()
    expect(offerBlocked(null)).toBe('field')
    input.blur()
    const viewer = document.body.appendChild(document.createElement('div'))
    viewer.setAttribute('aria-modal', 'true')
    expect(offerBlocked(null)).toBe('dialog')
    viewer.remove()
    expect(offerBlocked(null)).toBe('')
    expect(offerBlocked({ at: Date.now() - 100, down: 0 })).toBe('busy')
  })

  it('never during a workout, and a logged workout ends the question for good', async () => {
    stop = watchTourOffer()
    useStore.setState(st => ({ S: { ...st.S, active: { id: 'w', entries: [] } } }))
    await tick(20000)
    expect(tourState()).toBe(null)
    expect(offerDue()).toBe(null)
    expect(offerBlocked(null)).toBe('workout')
    useStore.setState(st => ({ S: { ...st.S, active: null, workouts: [{ id: 'w1', date: '2026-11-01', entries: [] }] } }))
    stop(); stop = watchTourOffer()
    await tick(20000)
    expect(tourState()).toBe(null)
    // on the workout screen without a session (it redirects): still not there
    fresh(); route('#/workout')
    expect(offerBlocked(null)).toBe('workout')
  })

  it('leaves the camera controls accessible until Rep Buddy closes', async () => {
    route('#/tools?repbuddy=addons')
    stop = watchTourOffer()
    await tick(20000)
    expect(tourState()).toBe(null)
    route('#/tools')
    expect(offerBlocked(null)).toBe('')
  })

  // EP22: Find my plan is the person saying what they want. The question waits until Home.
  it('never over Find my plan, and it comes once they are back on Home', async () => {
    route('#/start')
    stop = watchTourOffer()
    expect(offerBlocked(null)).toBe('quiz')
    await tick(20000)
    expect(tourState()).toBe(null)
    route('#/home')
    expect(offerBlocked(null)).toBe('')
    await tick(OFFER_QUIET_MS + OFFER_SETTLE_MS + 500)
    expect(tourState()).not.toBe(null)
  })

  it('a screen that only starts like the quiz is not the quiz', () => {
    route('#/starters')
    expect(offerBlocked(null)).toBe('')
    route('#/start?x=1')
    expect(offerBlocked(null)).toBe('quiz')
  })

  it('the chunk is fetched first, and a tap during the fetch sends it back to waiting', async () => {
    let done
    const preload = vi.fn(() => new Promise(r => { done = r }))
    stop = watchTourOffer({ preload })
    await tick(OFFER_SETTLE_MS + 10)
    expect(preload).toHaveBeenCalledTimes(1)
    expect(tourState()).toBe(null)
    const sheet = useUI.getState().openSheet(() => null)
    done(); await tick(10)
    expect(tourState()).toBe(null)
    sheet.close()
    done = null
    await tick(OFFER_QUIET_MS * 2 + 100)
    done?.(); await tick(10)
    expect(tourState()).toEqual({ kind: 'offer' })
  })

  it('does not open or mark the optional question asked when its chunk fails offline', async () => {
    const asked = vi.fn()
    const preload = vi.fn().mockRejectedValue(new Error('Importing a module script failed.'))
    stop = watchTourOffer({ preload, onAsked: asked })
    await tick(OFFER_SETTLE_MS + 10)
    expect(preload).toHaveBeenCalledTimes(1)
    expect(tourState()).toBe(null)
    expect(asked).not.toHaveBeenCalled()
    expect(offerDue()).toEqual({ kind: 'offer' })
    await tick(OFFER_QUIET_MS * 2)
    expect(preload).toHaveBeenCalledTimes(1)
    stop()
    // A later start may load the optional chunk successfully; no offer was consumed.
    stop = watchTourOffer({ preload: vi.fn().mockResolvedValue({}), onAsked: asked })
    await tick(OFFER_SETTLE_MS + 10)
    expect(tourState()).toEqual({ kind: 'offer' })
    expect(asked).toHaveBeenCalledTimes(1)
  })

  it('a tour closed halfway is offered to finish the same way', async () => {
    noteStep('lib-search')
    expect(offerDue()).toEqual({ kind: 'resume', at: 'lib-search' })
    stop = watchTourOffer()
    const sheet = useUI.getState().openSheet(() => null)
    await tick(4000)
    expect(tourState()).toBe(null)
    sheet.close()
    await tick(OFFER_QUIET_MS * 2 + 100)
    expect(tourState()).toEqual({ kind: 'resume', at: 'lib-search' })
    expect(readTour().at).toBe('lib-search')
  })
})

describe('web route warming priority', () => {
  function mountOffer(preload) {
    const host = document.body.appendChild(document.createElement('div'))
    const root = createRoot(host)
    const result = { current: null }
    const previous = globalThis.IS_REACT_ACT_ENVIRONMENT
    globalThis.IS_REACT_ACT_ENVIRONMENT = true
    function Probe() {
      result.current = useTourOffer(true, preload)
      return null
    }
    act(() => root.render(createElement(Probe)))
    return { result, unmount: () => {
      act(() => root.unmount())
      globalThis.IS_REACT_ACT_ENVIRONMENT = previous
      host.remove()
    } }
  }

  it('releases warming after a failed optional import without consuming the offer', async () => {
    const preload = vi.fn().mockRejectedValue(new Error('optional chunk unavailable'))
    const { result, unmount } = mountOffer(preload)
    try {
      expect(result.current).toBe(true)
      await act(() => tick(OFFER_SETTLE_MS + 10))
      expect(result.current).toBe(false)
      expect(tourState()).toBeNull()
      expect(offerDue()).toEqual({ kind: 'offer' })
      await act(() => tick(2 * OFFER_QUIET_MS))
      expect(preload).toHaveBeenCalledTimes(1)
    } finally { unmount() }
  })

  it('holds warming for a possibly first-run account until the account copy is confirmed', async () => {
    const { user, sync } = useStore.getState()
    useStore.setState({ user: { id: 'qa-tour-account' }, sync: { ...sync, status: 'offline', lastSynced: 0 } })
    const preload = vi.fn().mockResolvedValue({})
    const { result, unmount } = mountOffer(preload)
    try {
      expect(result.current).toBe(true)
      await act(() => tick(2 * OFFER_SETTLE_MS))
      expect(preload).not.toHaveBeenCalled()
      expect(tourState()).toBeNull()
      act(() => useStore.setState({ sync: { ...sync, status: 'ok', lastSynced: 1 } }))
      expect(result.current).toBe(true)
      await act(() => tick(OFFER_SETTLE_MS + 10))
      expect(tourState()).toEqual({ kind: 'offer' })
    } finally {
      unmount()
      useStore.setState({ user, sync })
    }
  })
})
