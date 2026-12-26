// @vitest-environment happy-dom
// WrappedEntry opens the stories from a link, the Home card or the December notification. Only a
// year with a completed strength workout has a Wrapped; anything else leaves the store closed.
import React, { act } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createRoot } from 'react-dom/client'
import { DEF, useStore } from '../store/useStore.js'
import { useWrappedUI, openWrapped } from '../lib/wrapped-ui.js'
import { NOW_KEY } from '../lib/wrapped.js'
import { WrappedLayer } from './WrappedEntry.jsx'

const loc = vi.hoisted(() => ({
  pathname: '/stats',
  search: '',
  navigate: vi.fn(),
}))
vi.mock('react-router-dom', () => ({
  useLocation: () => ({ pathname: loc.pathname, search: loc.search }),
  useNavigate: () => loc.navigate,
}))
vi.mock('./Wrapped.jsx', () => ({ default: () => null }))
const notify = vi.hoisted(() => ({ open: null, sync: vi.fn(async () => 'none') }))
vi.mock('../lib/wrapped-notify.js', () => ({
  syncWrappedNotification: (...args) => notify.sync(...args),
  onWrappedNotificationOpen: cb => {
    notify.open = cb
    return () => { if (notify.open === cb) notify.open = null }
  },
}))

const clone = v => JSON.parse(JSON.stringify(v))
const strength = { id: 'strength', d: '2026-03-10', start: 1, end: 2, entries: [{ id: '0025', sets: [{ w: 60, r: 5, done: true }] }] }
const walk = { id: 'walk', d: '2026-03-11', start: 1, end: 2, entries: [{ id: '3531', sets: [{ min: 20, done: true }] }] }
let host, root
function seed(workouts = [strength], user = null) {
  const st = clone(DEF)
  st.workouts = workouts
  useStore.setState({ S: st, user })
}
const mount = async () => {
  await act(async () => {
    root.render(<WrappedLayer ready />)
    await Promise.resolve()
  })
}

beforeEach(() => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true
  localStorage.clear()
  localStorage.setItem(NOW_KEY, '2026-12-10')
  loc.pathname = '/stats'
  loc.search = ''
  loc.navigate.mockClear()
  notify.open = null
  notify.sync.mockReset()
  notify.sync.mockResolvedValue('none')
  useWrappedUI.setState({ year: null, month: null, opens: 0 })
  // No adoption in flight unless a test says so (store/useStore.js, sync.held/adopting).
  useStore.setState({ sync: { ...useStore.getState().sync, held: false, adopting: false } })
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
  seed()
})
afterEach(() => { act(() => root.unmount()); host.remove(); document.body.innerHTML = '' })

describe('Wrapped entry points', () => {
  it('opens a valid ?wrapped= link and strips the query', async () => {
    loc.search = '?wrapped=2026'
    await mount()
    expect(useWrappedUI.getState().year).toBe(2026)
    expect(loc.navigate).toHaveBeenCalledWith('/stats', { replace: true })
  })
  it('ignores a ?wrapped= link for a year with no Wrapped workout and still strips the query', async () => {
    loc.search = '?wrapped=2025'
    await mount()
    expect(useWrappedUI.getState().year).toBeNull()
    expect(loc.navigate).toHaveBeenCalledWith('/stats', { replace: true })
  })
  it('opens only an eligible year from a tapped notification', async () => {
    await mount()
    expect(notify.open).toBeTypeOf('function')
    act(() => notify.open(2025))
    expect(useWrappedUI.getState().year).toBeNull()
    await act(async () => {
      notify.open(2026)
      await Promise.resolve()
    })
    expect(useWrappedUI.getState().year).toBe(2026)
  })
  it('keeps a tapped notification year a pending adoption may still bring', async () => {
    seed([walk])
    useStore.setState({ sync: { ...useStore.getState().sync, held: true } })
    await mount()
    await act(async () => { notify.open(2026) })
    expect(useWrappedUI.getState().year).toBeNull()
    // The adoption lands and the restored copy has the year: the tap opens it now.
    await act(async () => {
      seed([strength])
      useStore.setState({ sync: { ...useStore.getState().sync, held: false } })
    })
    expect(useWrappedUI.getState().year).toBe(2026)
  })
  it('does not replace a story opened after a tapped year was deferred', async () => {
    const oldLift = { ...strength, id: 'old-lift', d: '2025-03-10' }
    seed([walk, oldLift])
    useStore.setState({ sync: { ...useStore.getState().sync, held: true } })
    await mount()
    await act(async () => { notify.open(2026) })
    // Another entry point (Home card, Stats, a monthly story) opens a story while adoption lands.
    await act(async () => { openWrapped(2025) })
    expect(useWrappedUI.getState().year).toBe(2025)
    await act(async () => {
      seed([walk, oldLift, strength])
      useStore.setState({ sync: { ...useStore.getState().sync, held: false } })
    })
    // The deferred tap does not replace the story the user opened after it.
    expect(useWrappedUI.getState().year).toBe(2025)
  })
  it('gives up a tapped notification year once the adoption settles without it', async () => {
    seed([walk])
    useStore.setState({ sync: { ...useStore.getState().sync, held: true, adopting: true } })
    await mount()
    await act(async () => { notify.open(2026) })
    expect(useWrappedUI.getState().year).toBeNull()
    await act(async () => { useStore.setState({ sync: { ...useStore.getState().sync, held: false, adopting: false } }) })
    // Later history never revives a tap the restored copy already refused.
    await act(async () => { seed([walk, strength]) })
    expect(useWrappedUI.getState().year).toBeNull()
  })
  it('drops a tapped notification year when another account takes over', async () => {
    seed([walk], { id: 'first' })
    useStore.setState({ sync: { ...useStore.getState().sync, held: true } })
    await mount()
    await act(async () => { notify.open(2026) })
    // The second account already has a 2026 of its own; the tap belongs to the first one.
    await act(async () => { seed([strength], { id: 'second' }) })
    expect(useWrappedUI.getState().year).toBeNull()
    await act(async () => { useStore.setState({ sync: { ...useStore.getState().sync, held: false } }) })
    expect(useWrappedUI.getState().year).toBeNull()
  })
  it('does not turn a yearless notification into a Wrapped over a cardio-only year', async () => {
    seed([walk])
    await mount()
    await act(async () => {
      notify.open(null)
      await Promise.resolve()
    })
    expect(useWrappedUI.getState().year).toBeNull()
  })
  it('keeps a ?wrapped= year a pending adoption may still bring', async () => {
    seed([walk])
    useStore.setState({ sync: { ...useStore.getState().sync, held: true } })
    loc.search = '?wrapped=2026'
    await mount()
    expect(useWrappedUI.getState().year).toBeNull()
    expect(loc.navigate).toHaveBeenCalledWith('/stats', { replace: true })
    // The sign-in's adoption lands: the server's copy has the year, and the hold goes.
    await act(async () => {
      seed([strength])
      useStore.setState({ sync: { ...useStore.getState().sync, held: false } })
    })
    expect(useWrappedUI.getState().year).toBe(2026)
  })
  it('gives up a pending ?wrapped= year the restored copy does not have', async () => {
    seed([walk])
    useStore.setState({ sync: { ...useStore.getState().sync, held: true } })
    loc.search = '?wrapped=2026'
    await mount()
    // The hold goes before the copy does, then the restored copy arrives without that year.
    await act(async () => { useStore.setState({ sync: { ...useStore.getState().sync, held: false } }) })
    await act(async () => { seed([walk]) })
    expect(useWrappedUI.getState().year).toBeNull()
    // Later history never revives a link that the restored copy already refused.
    await act(async () => { seed([walk, strength]) })
    expect(useWrappedUI.getState().year).toBeNull()
  })
  it('keeps a pending ?wrapped= year while the adoption that closed the hold is still landing', async () => {
    const oldLift = { ...strength, id: 'old-lift', d: '2025-03-10' }
    seed([walk])
    useStore.setState({ sync: { ...useStore.getState().sync, held: true, adopting: true } })
    loc.search = '?wrapped=2026'
    await mount()
    // A workout logged during the hold moves S without bringing the year.
    await act(async () => { seed([walk, oldLift]) })
    // The adoption closes the question before it applies the server copy (releaseAdopt in
    // runAdopt): S has changed, but the request is still in flight, so the link is not refused.
    await act(async () => { useStore.setState({ sync: { ...useStore.getState().sync, held: false } }) })
    expect(useWrappedUI.getState().year).toBeNull()
    // The restored copy brings the year the link asked for.
    await act(async () => { seed([strength]) })
    expect(useWrappedUI.getState().year).toBe(2026)
  })
  it('gives up a pending ?wrapped= year only once the adoption settles without it', async () => {
    const oldLift = { ...strength, id: 'old-lift', d: '2025-03-10' }
    seed([walk])
    useStore.setState({ sync: { ...useStore.getState().sync, held: true, adopting: true } })
    loc.search = '?wrapped=2026'
    await mount()
    await act(async () => { seed([walk, oldLift]) })
    await act(async () => { useStore.setState({ sync: { ...useStore.getState().sync, held: false } }) })
    // The restored copy arrives without the year, while the adoption has not settled yet.
    await act(async () => { seed([walk]) })
    expect(useWrappedUI.getState().year).toBeNull()
    await act(async () => { useStore.setState({ sync: { ...useStore.getState().sync, adopting: false } }) })
    // Settled without the year: the link is given up for good.
    await act(async () => { seed([walk, strength]) })
    expect(useWrappedUI.getState().year).toBeNull()
  })
  it('drops a pending ?wrapped= year when adoption settles without replacing the copy', async () => {
    seed([walk])
    useStore.setState({ sync: { ...useStore.getState().sync, held: true, adopting: true } })
    loc.search = '?wrapped=2026'
    await mount()
    // The no-state adoption path leaves S with the same identity.
    await act(async () => { useStore.setState({ sync: { ...useStore.getState().sync, held: false, adopting: false } }) })
    // A later workout that makes the year eligible must not revive the link.
    await act(async () => { seed([walk, strength]) })
    expect(useWrappedUI.getState().year).toBeNull()
  })
  it('drops a pending ?wrapped= year when another account takes over', async () => {
    seed([walk], { id: 'first' })
    useStore.setState({ sync: { ...useStore.getState().sync, held: true } })
    loc.search = '?wrapped=2026'
    await mount()
    // The second account already has a 2026 of its own; the link belongs to the first one.
    await act(async () => { seed([strength], { id: 'second' }) })
    expect(useWrappedUI.getState().year).toBeNull()
    await act(async () => { useStore.setState({ sync: { ...useStore.getState().sync, held: false } }) })
    expect(useWrappedUI.getState().year).toBeNull()
  })
  it('keeps a ?wrapped= year while the adoption is landing after the hold closed', async () => {
    seed([walk])
    useStore.setState({ sync: { ...useStore.getState().sync, held: false, adopting: true } })
    loc.search = '?wrapped=2026'
    await mount()
    expect(useWrappedUI.getState().year).toBeNull()
    await act(async () => { seed([strength]) })
    expect(useWrappedUI.getState().year).toBe(2026)
  })
  it('drops a pending ?wrapped= year when the Motivation module goes off', async () => {
    seed([walk])
    useStore.setState({ sync: { ...useStore.getState().sync, held: true, adopting: true } })
    loc.search = '?wrapped=2026'
    await mount()
    await act(async () => { useStore.setState({ S: { ...useStore.getState().S, modules: { motivation: false } } }) })
    // The URL was cleaned once the module went off; switching it back on must not resurrect the link.
    loc.search = ''
    await act(async () => {
      seed([strength])
      useStore.setState({ S: { ...useStore.getState().S, modules: { motivation: true } } })
    })
    expect(useWrappedUI.getState().year).toBeNull()
  })
  it('syncs again for a profile created while the first plan is still with the system', async () => {
    let release
    let entered
    const reached = new Promise(resolve => { entered = resolve })
    notify.sync.mockImplementationOnce(async () => {
      entered()
      await new Promise(resolve => { release = resolve })
      return 'none'
    })
    await mount()
    await reached
    expect(notify.sync).toHaveBeenCalledTimes(1)
    // A guest profile is created (or a profile signs in) while the first plan is still pending.
    await act(async () => { useStore.setState({ user: { id: 'new' } }) })
    expect(notify.sync).toHaveBeenCalledTimes(2)
    await act(async () => { release(); await Promise.resolve() })
  })
  it('stays mounted with the Motivation module off, so a plan made while it was on is taken back', async () => {
    // Nothing to show, but the sync still runs: with the module off notifyOn is false and the plan
    // is cancelled. Unmounting instead would leave the December alarm armed forever.
    seed()
    useStore.setState({ S: { ...useStore.getState().S, modules: { motivation: false } } })
    loc.search = '?wrapped=2026'
    await mount()
    expect(notify.sync).toHaveBeenCalledTimes(1)
    expect(host.textContent).toBe('')
    expect(useWrappedUI.getState().year).toBeNull()
  })
})
