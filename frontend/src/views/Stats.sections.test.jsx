// @vitest-environment happy-dom
// Stats in four parts with a sticky index (redesign 1.4.5, P5): one page, each part with its
// heading, an index that jumps there and writes the part into the address.
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, describe, expect, it, vi } from 'vitest'
import Stats from './Stats.jsx'

const mocks = vi.hoisted(() => ({ S: null }))
vi.mock('../store/useStore.js', () => ({ useStore: selector => selector({ S: mocks.S }) }))
vi.mock('react-router-dom', () => ({ useNavigate: () => () => {} }))
vi.mock('../sheets.jsx', () => ({
  bwSheet: () => {}, goalSheet: () => {}, calendarSheet: () => {}, workoutDetailSheet: () => {}, exerciseHistorySheet: () => {},
  WorkoutRow: () => null, bwDeltaColor: () => 'inherit',
}))
vi.mock('../components/LineChart.jsx', () => ({ default: () => null }))
vi.mock('../components/Heatmap.jsx', () => ({ default: () => null }))
vi.mock('../components/BodyMap.jsx', () => ({ default: () => null, BodyMapLegend: () => null }))

globalThis.IS_REACT_ACT_ENVIRONMENT = true
const start = Date.now() - 2 * 86400000
const workout = { id: 'w1', d: new Date(start).toISOString().slice(0, 10), start, end: start + 3600000, name: 'Push',
  entries: [{ id: '0025', target: { id: '0025', sets: 1, reps: 5 }, sets: [{ w: 60, r: 5, done: true }] }] }
let root, host
afterEach(() => { act(() => root.unmount()); host.remove(); window.history.replaceState(null, '', '#/'); vi.restoreAllMocks() })
function mount() {
  mocks.S = { body: 'male', effort: 'none', unit: 'kg', targetW: null, bodyweight: [], routines: [], exWeights: {}, workouts: [workout] }
  host = document.createElement('div'); document.body.appendChild(host)
  root = createRoot(host)
  act(() => root.render(<Stats />))
}
const index = () => [...host.querySelectorAll('.stats-index .seg button')]

describe('Stats sections (P5)', () => {
  it('groups the cards into parts with headings, the tour anchors inside them', () => {
    mount()
    const parts = index().map(b => b.textContent)
    expect(parts.slice(0, 3)).toEqual(['Overview', 'Body', 'Lifts'])
    // Body weight and Lifts are available before opening More.
    const headings = [...host.querySelectorAll('.stats-sect-h')].map(h => h.textContent)
    expect(headings).toHaveLength(parts.length - 1)
    expect(headings).toEqual(expect.arrayContaining(['Body weight', ...parts.slice(2)]))
    expect(host.querySelector('#stats-body').closest('details')).toBeNull()
    expect(host.querySelector('[data-tour="stats-history"]')).toBeTruthy()
    expect(!!host.querySelector('#stats-effort')).toBe(parts.includes('Effort'))
    expect(host.querySelector('#stats-overview [data-tour="stats-tiles"]')).toBeTruthy()
    expect(host.querySelector('#stats-lifts [data-tour="stats-records"]')).toBeTruthy()
    expect(host.querySelector('nav[aria-label="Records & history"] [data-tour="stats-measure"]')).toBeTruthy()
  })
  it('Records jumps straight to the existing Lifts section and writes its address', () => {
    window.history.replaceState(null, '', '#/stats')
    mount()
    const into = vi.fn()
    host.querySelector('#stats-lifts').scrollIntoView = into
    const records = host.querySelector('.iv-stats-primary [data-station="trophy"]')
    expect(records).toBeTruthy()
    act(() => records.click())
    expect(into).toHaveBeenCalledWith({ block: 'start', behavior: 'auto' })
    expect(window.location.hash).toBe('#/stats?section=lifts')
  })
  it('a tap marks the part, scrolls to it and puts it in the address', () => {
    window.history.replaceState(null, '', '#/stats')
    mount()
    const into = vi.fn()
    host.querySelector('#stats-lifts').scrollIntoView = into
    act(() => index()[2].click())
    expect(index()[2].getAttribute('aria-pressed')).toBe('true')
    expect(into).toHaveBeenCalled()
    expect(window.location.hash).toBe('#/stats?section=lifts')
    const overviewInto = vi.fn()
    host.querySelector('#stats-overview').scrollIntoView = overviewInto
    act(() => index()[0].click())
    expect(overviewInto).toHaveBeenCalledWith({ block: 'start', behavior: 'smooth' })
    expect(window.location.hash).toBe('#/stats')
  })
  it('responds to a repeated Body shortcut on the same route', async () => {
    window.history.replaceState(null, '', '#/stats')
    mount()
    const into = vi.fn()
    host.querySelector('#stats-body').scrollIntoView = into
    for (const entryKey of ['one', 'two']) {
      into.mockClear()
      window.history.replaceState({ usr: { section: 'body' } }, '', '#/stats?section=body')
      act(() => root.render(<Stats entryKey={entryKey} />))
      await vi.waitFor(async () => {
        await act(async () => { await new Promise(resolve => setTimeout(resolve, 25)) })
        expect(into).toHaveBeenCalledWith({ block: 'start', behavior: 'auto' })
      })
      expect(window.location.hash).toBe('#/stats?section=body')
    }
  })
  it('clears only the stale Body request when a reader chooses a different section', () => {
    window.history.replaceState({ idx: 2, usr: { section: 'body', from: '/home' } }, '', '#/stats?section=body')
    mount()
    act(() => index()[2].click())
    expect(window.location.hash).toBe('#/stats?section=lifts')
    expect(window.history.state).toEqual({ idx: 2, usr: { from: '/home' } })
  })
  it('keeps the chosen section across a remount despite an earlier Body request', async () => {
    window.history.replaceState({ usr: { section: 'body' } }, '', '#/stats?section=body')
    mount()
    act(() => index()[2].click())
    act(() => root.render(null))
    act(() => root.render(<Stats entryKey="original-entry" />))
    expect(index()[2].getAttribute('aria-pressed')).toBe('true')
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 30)) })
    expect(window.location.hash).toBe('#/stats?section=lifts')
  })
  it('lets keyboard scrolling cancel the delayed shortcut adjustment', async () => {
    window.history.replaceState(null, '', '#/stats?section=body')
    mount()
    const into = vi.fn()
    host.querySelector('#stats-body').scrollIntoView = into
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'PageDown' }))
    await vi.waitFor(() => expect(into).toHaveBeenCalledWith({ block: 'start', behavior: 'auto' }))
    into.mockClear()
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 500)) })
    expect(into).not.toHaveBeenCalled()
  })
  it('opens on the part the address names', () => {
    window.history.replaceState(null, '', '#/stats?section=body')
    mount()
    expect(index()[1].getAttribute('aria-pressed')).toBe('true')
  })
  it('uses document order, not display order, when several sections precede the spy line', async () => {
    window.history.replaceState(null, '', '#/stats')
    mount()
    vi.spyOn(window, 'innerHeight', 'get').mockReturnValue(800)
    vi.spyOn(window, 'scrollY', 'get').mockReturnValue(100)
    vi.spyOn(document.documentElement, 'scrollHeight', 'get').mockReturnValue(5000)
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function () {
      if (this.classList?.contains('stats-index')) return { bottom: 0, top: 0 }
      const tops = { 'stats-body': -500, 'stats-lifts': -400, 'stats-overview': -300, 'stats-effort': 500 }
      const top = tops[this.id] ?? 1000
      return { top, bottom: top + 100 }
    })
    await act(async () => { window.dispatchEvent(new Event('scroll')); await new Promise(r => setTimeout(r, 60)) })
    expect(index()[0].textContent).toBe('Overview')
    expect(index()[0].getAttribute('aria-pressed')).toBe('true')
  })

  it('leaves the highlight alone while a sheet pins the page (it jumped to the last part)', async () => {
    window.history.replaceState(null, '', '#/stats')
    mount()
    document.body.style.position = 'fixed'
    await act(async () => { window.dispatchEvent(new Event('scroll')); await new Promise(r => setTimeout(r, 60)) })
    expect(index()[0].getAttribute('aria-pressed')).toBe('true')
    document.body.style.position = ''
    await act(async () => { window.dispatchEvent(new Event('scroll')); await new Promise(r => setTimeout(r, 60)) })
    // unpinned, the spy reads the page again (here every part sits at the top, so the last wins)
    const last = [...host.querySelectorAll('[data-stats-sect]')].at(-1).dataset.statsSect
    expect(index().find(b => b.textContent.toLowerCase() === last).getAttribute('aria-pressed')).toBe('true')
  })
})
