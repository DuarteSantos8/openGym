// @vitest-environment happy-dom
// The tab bar is fixed on screen and re-renders on every store write — once a second for the
// whole of a rest. Its buttons must survive that: a component declared inside the render body is
// a new function each time, which React reads as a different type and rebuilds from scratch.
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import TabBar, { START_HOLD_MS } from './TabBar.jsx'
import { applyDisplay } from '../lib/display-prefs.js'
import { DEF, useStore } from '../store/useStore.js'

const where = vi.hoisted(() => ({ loc: { pathname: '/home' } }))
vi.mock('react-router-dom', () => ({
  useNavigate: () => () => {},
  useLocation: () => where.loc,
}))

globalThis.IS_REACT_ACT_ENVIRONMENT = true

let host, root, originalS, originalUser

beforeEach(() => {
  const store = useStore.getState()
  originalS = store.S
  originalUser = store.user
  useStore.setState({ S: JSON.parse(JSON.stringify(DEF)), user: { id: 1, name: 'test' } })
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
})

afterEach(() => {
  act(() => root.unmount())
  host.remove()
  useStore.setState({ S: originalS, user: originalUser })
  where.loc = { pathname: '/home' }
})

const tabs = () => [...host.querySelectorAll('#tabbar button')]

describe('the tab bar across a store write', () => {
  it('keeps the very same buttons instead of rebuilding them every tick', () => {
    act(() => { root.render(<TabBar onStart={() => {}} />) })
    const before = tabs()
    expect(before).toHaveLength(5)

    // What a rest does once a second: S is replaced, so everything reading it re-renders.
    act(() => { useStore.getState().update(s => { s.restSec = 91 }, false) })

    const after = tabs()
    expect(after).toHaveLength(before.length)
    after.forEach((el, i) => expect(el).toBe(before[i]))
  })

  it('still lights the tab for the route it is on, and follows a change of state', () => {
    act(() => { root.render(<TabBar onStart={() => {}} />) })
    expect(tabs()[0].className).toBe('on')
    expect(tabs()[1].className).toBe('')
    expect(tabs()[2].className).toBe('start')

    act(() => { useStore.getState().update(s => { s.active = { id: 'a', entries: [], cur: 0 } }, false) })
    expect(tabs()[2].className).toBe('start rec')
    expect(tabs()[0].className).toBe('on')
  })
})

// Settings → "Show connection status" off (#369, #330): a stuck sync shows as a dot on Home, the
// tab Settings opens from, and the tab's name says it.
describe('the connection dot on Home', () => {
  const home = () => tabs()[0]
  it('is there for a sync problem only while the banner is switched off', () => {
    const original = useStore.getState().sync
    try {
      useStore.setState({ sync: { status: 'error', lastError: { status: 502 }, pending: true } })
      act(() => { root.render(<TabBar onStart={() => {}} />) })
      expect(home().querySelector('.tab-dot')).toBeNull()
      act(() => { useStore.getState().update(s => { s.connStatus = false }, false) })
      expect(home().querySelector('.tab-dot')).not.toBeNull()
      expect(home().getAttribute('aria-label')).toBe('Home, Connection problem')
      act(() => { useStore.setState({ sync: { status: 'ok', lastError: null, pending: false } }) })
      expect(home().querySelector('.tab-dot')).toBeNull()
      expect(home().getAttribute('aria-label')).toBeNull()
    } finally { useStore.setState({ sync: original }) }
  })
})

// v1.3.11 icon sweep: one icon per concept. Every tab carries its name under the icon, Start is a
// play button whether or not a session runs, and Exercises is the dumbbell (no more generic list).
describe('the tab icons and labels', () => {
  const icon = el => el.querySelector('svg')?.getAttribute('data-icon')
  const label = el => el.querySelector('span:last-child').textContent
  it('labels every tab and uses one icon per concept', () => {
    act(() => { root.render(<TabBar onStart={() => {}} />) })
    expect(tabs().map(icon)).toEqual(['house', 'calendar', 'play', 'chart', 'dumbbell'])
    expect(tabs().map(label)).toEqual(['Home', 'Plan', 'Start', 'Stats', 'Exercises'])

    act(() => { useStore.getState().update(s => { s.active = { id: 'a', entries: [], cur: 0 } }, false) })
    expect(icon(tabs()[2])).toBe('play')
    expect(label(tabs()[2])).toBe('Resume')
  })

  it('shows a minimized session’s running time, still named Resume', () => {
    vi.useFakeTimers()
    try {
      vi.setSystemTime(new Date(2026, 9, 5, 18, 0, 0))
      act(() => { useStore.getState().update(s => { s.active = { id: 'a', entries: [], cur: 0, start: Date.now() - 754_000 } }, false) })
      act(() => { root.render(<TabBar onStart={() => {}} />) })
      const start = tabs()[2]
      expect(label(start)).toBe('12:34')
      expect(start.getAttribute('aria-label')).toBe('Resume')
      act(() => { vi.advanceTimersByTime(2000) })
      expect(label(start)).toBe('12:36')
      expect(tabs()[2]).toBe(start)   // the same button, only its text ticks

      // a past workout being edited has no clock running
      act(() => { useStore.getState().update(s => { s.active.editingWorkoutId = 'w1' }, false) })
      expect(label(tabs()[2])).toBe('Edit workout')
    } finally { vi.useRealTimers() }
  })
})

// A screen without a tab of its own keeps the tab it was opened from lit. Check-in, Progress photos
// and Body measurements lit none: Measurements moved under Stats (75a3b750) and the bar never heard.
describe('the tab a screen without its own lights', () => {
  const lit = () => tabs().filter(b => b.classList.contains('on')).map(b => b.textContent)
  it.each([
    ['/history', 'Stats'], ['/structural-balance', 'Stats'], ['/progress-photos', 'Stats'], ['/measurements', 'Stats'],
    ['/settings', 'Home'], ['/settings/units', 'Home'], ['/checkin', 'Home'], ['/muscles', 'Exercises'],
  ])('%s lights %s', (pathname, tab) => {
    where.loc = { pathname }
    act(() => { root.render(<TabBar onStart={() => {}} />) })
    expect(lit()).toEqual([tab])
  })

  it('Muscles opened from Stats lights Stats, the way its back button goes', () => {
    where.loc = { pathname: '/muscles', state: { from: '/stats' } }
    act(() => { root.render(<TabBar onStart={() => {}} />) })
    expect(lit()).toEqual(['Stats'])
  })
})

// Start after today's session (Discord, 12-2026): the tap began the same routine again. With the
// day's plan done it asks what to train instead, like a long press.
describe('Start once today’s plan is done', () => {
  const plan = done => act(() => {
    useStore.getState().update(s => {
      const today = new Date(); const iso = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`
      s.routines = [{ id: 'r1', name: 'Push', ex: [{ id: 'bench', sets: 3, reps: 8 }] }]
      s.dayPlan = { [iso]: 'r1' }
      s.workouts = done ? [{ id: 'w1', d: iso, routineIds: ['r1'], routineId: 'r1', entries: [] }] : []
    }, false)
  })
  const start = () => tabs()[2]

  it('starts today’s routine while it is still to do', () => {
    const onStart = vi.fn(), onPick = vi.fn()
    plan(false)
    act(() => { root.render(<TabBar onStart={onStart} onPick={onPick} />) })
    act(() => start().click())
    expect(onStart).toHaveBeenCalledWith(['r1'])
    expect(onPick).not.toHaveBeenCalled()
  })

  it('opens the picker instead of the same routine once it is logged today', () => {
    const onStart = vi.fn(), onPick = vi.fn()
    plan(true)
    act(() => { root.render(<TabBar onStart={onStart} onPick={onPick} />) })
    act(() => start().click())
    expect(onStart).not.toHaveBeenCalled()
    expect(onPick).toHaveBeenCalledTimes(1)
  })
})

describe('floating navigation bar mode', () => {
  afterEach(() => {
    act(() => { applyDisplay({ motion: 'system', text: 'default', nav: 'classic' }, { save: true }) })
    localStorage.clear()
  })

  it('renders 4 icon-only nav tabs inside the pill plus a detached Start button with shared behavior', () => {
    vi.useFakeTimers()
    try {
      const onStart = vi.fn(), onPick = vi.fn()
      act(() => {
        applyDisplay({ motion: 'system', text: 'default', nav: 'floating' }, { save: true })
        root.render(<TabBar onStart={onStart} onPick={onPick} />)
      })

      const dock = host.querySelector('.tabdock')
      const pill = host.querySelector('#tabbar.tabbar-floating')
      const navBtns = [...pill.querySelectorAll('button')]
      const fab = dock.querySelector('[data-tour="start"]')

      expect(dock).not.toBeNull()
      expect(pill).not.toBeNull()
      expect(navBtns).toHaveLength(4)
      expect(pill.contains(fab)).toBe(false)
      expect(fab.className).toBe('start start-fab')
      expect(fab.getAttribute('aria-label')).toBe('Start')

      // Icon-only tabs keep accessible names via aria-label and omit visible text labels.
      expect(navBtns.map(b => b.getAttribute('aria-label'))).toEqual(['Home', 'Plan', 'Stats', 'Exercises'])
      expect(navBtns.every(b => b.textContent === '')).toBe(true)
      expect(navBtns[0].classList.contains('on')).toBe(true)
      expect(navBtns[0].getAttribute('aria-current')).toBe('page')

      // DOM identity survives 1-second rest ticks.
      act(() => { useStore.getState().update(s => { s.restSec = 91 }, false) })
      const afterBtns = [...host.querySelectorAll('#tabbar.tabbar-floating button')]
      afterBtns.forEach((el, i) => expect(el).toBe(navBtns[i]))

      // Connection dot updates Home aria-label.
      const origSync = useStore.getState().sync
      try {
        act(() => {
          useStore.setState({ sync: { status: 'error', lastError: { status: 502 }, pending: true } })
          useStore.getState().update(s => { s.connStatus = false }, false)
        })
        expect(navBtns[0].querySelector('.tab-dot')).not.toBeNull()
        expect(navBtns[0].getAttribute('aria-label')).toBe('Home, Connection problem')
      } finally { useStore.setState({ sync: origSync }) }

      // Keyboard shortcut opens picker without firing startWorkout.
      act(() => { fab.dispatchEvent(new KeyboardEvent('keydown', { key: 'F10', shiftKey: true, bubbles: true })) })
      expect(onPick).toHaveBeenCalledTimes(1)
      expect(onStart).not.toHaveBeenCalled()

      // Long-press still opens picker and suppresses the release click.
      act(() => { fab.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true })) })
      act(() => { vi.advanceTimersByTime(START_HOLD_MS + 10) })
      expect(onPick).toHaveBeenCalledTimes(2)
      act(() => { fab.dispatchEvent(new PointerEvent('pointerup', { bubbles: true })) })
      act(() => { fab.click() })
      expect(onStart).not.toHaveBeenCalled()

      // Active running workout switches FAB to rec + elapsed clock with aria-label Resume.
      vi.setSystemTime(new Date(2026, 9, 5, 18, 0, 0))
      act(() => { useStore.getState().update(s => { s.active = { id: 'a', entries: [], cur: 0, start: Date.now() - 65_000 } }, false) })
      expect(fab.classList.contains('rec')).toBe(true)
      expect(fab.classList.contains('has-time')).toBe(true)
      expect(fab.getAttribute('aria-label')).toBe('Resume')
      expect(fab.querySelector('.tab-time').textContent).toBe('1:05')
    } finally { vi.useRealTimers() }
  })

  it('switches live between Classic and Floating on NAV_CHANGE_EVENT without reload', () => {
    act(() => { root.render(<TabBar onStart={() => {}} />) })
    expect(host.querySelectorAll('#tabbar button')).toHaveLength(5)
    expect(host.querySelector('.tabdock')).toBeNull()

    act(() => { applyDisplay({ motion: 'system', text: 'default', nav: 'floating' }, { save: true }) })
    expect(host.querySelector('.tabdock')).not.toBeNull()
    expect(host.querySelectorAll('#tabbar button')).toHaveLength(4)

    act(() => { applyDisplay({ motion: 'system', text: 'default', nav: 'classic' }, { save: true }) })
    expect(host.querySelector('.tabdock')).toBeNull()
    expect(host.querySelectorAll('#tabbar button')).toHaveLength(5)
  })
})
