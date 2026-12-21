// @vitest-environment happy-dom
// The edge swipe back shows the page it returns to underneath while the finger moves (TestFlight
// 1.4.2 (27): only a dark backdrop, then the app "teleported"). App renders that page from the
// route table, inert and hidden from assistive tech, at the scroll position it was left at; when
// the swipe lands it IS the page (the same element, not a second mount), and the window is back
// at that position in the same pass. A cancelled swipe takes it away again.
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import App from './App.jsx'
import { DEF, useStore } from './store/useStore.js'
import { BACK_PREVIEW_EVENT } from './lib/edge-swipe-back.js'
import { useUI } from './store/useUI.js'
import { CONSENT_VERSION } from './lib/coach.js'

vi.mock('./lib/sound.js', async importOriginal => ({ ...(await importOriginal()), setPlayOnSilent: vi.fn(), setVibrate: vi.fn(), setAlarmBuzzer: vi.fn(), setNativeBuzzer: vi.fn() }))
vi.mock('./lib/api.js', async importOriginal => {
  const actual = await importOriginal()
  return { ...actual, api: vi.fn(() => Promise.resolve({})), beacon: vi.fn() }
})

globalThis.IS_REACT_ACT_ENVIRONMENT = true

let host, root, originalS, scrolls
const pages = () => [...document.querySelectorAll('#app > .page')]
const under = () => document.querySelector('#app > .page.under')
const send = detail => act(() => { window.dispatchEvent(new CustomEvent(BACK_PREVIEW_EVENT, { detail })) })
const go = async hash => { await act(async () => { window.location.hash = hash; window.dispatchEvent(new HashChangeEvent('hashchange')); window.dispatchEvent(new PopStateEvent('popstate')) }) }
const scrolledTo = async y => {
  Object.defineProperty(window, 'scrollY', { configurable: true, value: y })
  await act(async () => { window.dispatchEvent(new Event('scroll')) })
}

beforeEach(async () => {
  originalS = useStore.getState().S
  useStore.setState({ S: JSON.parse(JSON.stringify(DEF)) })
  localStorage.setItem('gym_guest', '1')   // a guest: the app itself, no sign-in screen
  window.location.hash = '#/settings'
  host = document.createElement('div'); document.body.appendChild(host); root = createRoot(host)
  scrolls = []
  window.scrollTo = vi.fn((x, y) => { scrolls.push([x, y]); Object.defineProperty(window, 'scrollY', { configurable: true, value: y }) })
  await act(async () => { root.render(<App />) })
  // Settings is its own chunk (App.jsx lazyView); the app fetches it right after the start. On a
  // busy machine the first import of that chunk outlasts waitFor's default second.
  await vi.waitFor(() => expect(document.querySelector('#app [data-back], #app .page-in > *')).not.toBeNull(), { timeout: 8000 })
  await act(async () => {})
})
afterEach(() => {
  act(() => root.unmount())
  host.remove()
  useStore.setState({ S: originalS })
  localStorage.removeItem('gym_guest')
})

describe('the page underneath an edge swipe back', () => {
  it('is the page the back button goes to, at its scroll position, inert and hidden', async () => {
    await scrolledTo(420)
    await go('#/settings/units')
    expect(pages().map(p => p.dataset.path)).toEqual(['/settings/units'])
    const back = document.querySelector('#app [data-back]')
    expect(back.getAttribute('data-back')).toBe('/settings')

    send({ path: '/settings' })
    expect(pages().map(p => p.dataset.path)).toEqual(['/settings/units', '/settings'])
    const u = under()
    expect(u.getAttribute('aria-hidden')).toBe('true')
    expect(u.hasAttribute('inert')).toBe(true)
    expect(u.querySelector('.page-in').style.transform).toBe('translateY(-420px)')
    // The page on top is still the one whose back button the gesture presses.
    expect(document.querySelector('#app > .page:not(.under) [data-back]')).toBe(back)
  })

  it('becomes the page when the swipe lands: the same element, no second mount, back where it was scrolled', async () => {
    await scrolledTo(420)
    await go('#/settings/units')
    send({ path: '/settings' })
    const u = under()
    const marker = u.querySelector('.page-in > *')
    send({ commit: '/settings' })
    await act(async () => { document.querySelector('#app > .page:not(.under) [data-back]').click() })
    expect(pages()).toEqual([u])                         // kept, not mounted again
    expect(u.querySelector('.page-in > *')).toBe(marker)  // its content too
    expect(u.classList.contains('under')).toBe(false)
    expect(u.classList.contains('vfade')).toBe(false)     // no fade-in on a page already shown
    expect(u.hasAttribute('inert')).toBe(false)
    expect(u.getAttribute('aria-hidden')).toBeNull()
    expect(u.querySelector('.page-in').style.transform).toBe('')
    expect(u.id).toBe('')
    expect(scrolls.at(-1)).toEqual([0, 420])
  })

  it('a cancelled swipe takes it away and leaves the page as it was', async () => {
    await go('#/settings/units')
    const top = pages()[0]
    send({ path: '/settings' })
    expect(under()).not.toBeNull()
    send({ path: null })
    expect(pages()).toEqual([top])
    expect(window.location.hash).toBe('#/settings/units')
  })

  it('a back that lands somewhere else drops it, and that page mounts as usual', async () => {
    await go('#/settings/units')
    send({ path: '/stats' })
    await go('#/settings')
    expect(pages().map(p => p.dataset.path)).toEqual(['/settings'])
    expect(under()).toBeNull()
  })
})

// The page underneath only shows: a swipe that is cancelled must leave no trace of it, and one
// that lands makes it the page, which then does what a page does.
describe('the Coach around an edge swipe back', () => {
  const coachUp = async (extra = {}) => {
    const S = JSON.parse(JSON.stringify(DEF))
    S.autoHolds = true
    S.coach = { chat: [], log: [], snapshots: [], profile: { goal: 'muscle' }, consent: { agreedAt: 1, version: CONSENT_VERSION } }
    Object.assign(S, extra)
    await act(async () => { useStore.setState({ S, ready: true, user: { id: 'u' }, config: { coach: { enabled: true } } }) })
  }
  const swipeAway = () => send({ path: null })
  const land = async path => {
    send({ commit: path })
    await act(async () => { document.querySelector('#app > .page:not(.under) [data-back]').click() })
  }
  const later = () => act(async () => { await vi.advanceTimersByTimeAsync(5000) })
  afterEach(() => {
    vi.useRealTimers()
    act(() => { useUI.getState().stopCountIn(); useUI.getState().stopWork(); useUI.setState({ coachEntry: null }) })
    useStore.setState({ user: null, config: null })
  })

  it('a hold counting in starts only once the workout is in front, not under a cancelled swipe', async () => {
    await coachUp({ active: {
      id: 'a1', d: '2026-09-28', start: Date.now(), name: 'Core', bw: null, cur: 0,
      entries: [{ id: '0464', target: { sets: 2, mode: 'time', sec: 60 }, sets: [{ sec: 60, done: false }, { sec: 60, done: false }] }],
    } })
    // counting in on the workout screen, which then goes away
    const unbind = useUI.getState().bindAuto({ startHold: vi.fn(), focus: vi.fn() })
    act(() => useUI.getState().startCountIn({ idx: 0, i: 0, id: '0464', plan: 60, label: 'Plank' }))
    act(() => unbind())
    act(() => useUI.getState().noteCoachEntry('/workout'))
    await go('#/coach')
    await vi.waitFor(() => expect(document.querySelector('#app .chat [data-back="/workout"]')).not.toBeNull())
    vi.useFakeTimers()

    send({ path: '/workout' })
    expect(under()?.querySelector('.whdr')).not.toBeNull()
    await later()
    expect(useUI.getState().countIn).toMatchObject({ away: true })
    expect(useUI.getState().work).toBeNull()
    swipeAway()
    await later()
    expect(useUI.getState().countIn).toMatchObject({ away: true })
    expect(useUI.getState().work).toBeNull()

    send({ path: '/workout' })
    await land('/workout')
    expect(under()).toBeNull()
    expect(useUI.getState().countIn?.away).toBeUndefined()
    await later()
    expect(useUI.getState().work).not.toBeNull()
  })

  it('the unsent question survives a cancelled swipe from the intake, and is there when one lands', async () => {
    await coachUp()
    await go('#/coach/intake?edit=1')
    await vi.waitFor(() => expect(document.querySelector('#app [data-back="/coach"]')).not.toBeNull())
    act(() => useUI.getState().noteCoachEntry('/plan', 'half a question'))

    send({ path: '/coach' })
    await vi.waitFor(() => expect(under()?.querySelector('textarea')).not.toBeNull())
    expect(useUI.getState().coachEntry).toEqual({ from: '/plan', draft: 'half a question' })
    swipeAway()
    expect(useUI.getState().coachEntry).toEqual({ from: '/plan', draft: 'half a question' })

    send({ path: '/coach' })
    await vi.waitFor(() => expect(under()?.querySelector('textarea')).not.toBeNull())
    const box = under().querySelector('textarea')
    await land('/coach')
    expect(document.querySelector('#app > .page textarea')).toBe(box)
    expect(box.value).toBe('half a question')
    expect(useUI.getState().coachEntry).toEqual({ from: '/plan', draft: '' })
  })
})
