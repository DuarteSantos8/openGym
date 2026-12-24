// @vitest-environment happy-dom
// The December notification: the workout that brings the year to READY_MIN plans it right away.
import React, { act } from 'react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { createRoot } from 'react-dom/client'
import { DEF, useStore } from '../store/useStore.js'
import { NOW_KEY } from '../lib/wrapped.js'
import { WrappedLayer } from './WrappedEntry.jsx'

const sync = vi.hoisted(() => vi.fn(() => Promise.resolve('none')))
vi.mock('../lib/wrapped-notify.js', () => ({ syncWrappedNotification: sync, onWrappedNotificationOpen: () => () => {} }))
vi.mock('react-router-dom', () => ({ useNavigate: () => vi.fn(), useLocation: () => ({ pathname: '/home', search: '' }) }))

const W = i => ({ id: 'w' + i, d: `2026-11-${10 + i}`, entries: [] })
const workouts = n => Array.from({ length: n }, (_, i) => W(i))
const have = n => act(() => { useStore.setState({ S: { ...JSON.parse(JSON.stringify(DEF)), workouts: workouts(n) } }) })
let host, root
beforeEach(() => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true
  localStorage.setItem(NOW_KEY, '2026-11-30')
  sync.mockClear()
  host = document.createElement('div'); document.body.appendChild(host); root = createRoot(host)
})
afterEach(() => { act(() => root.unmount()); host.remove(); localStorage.clear() })

it('looks again at the tenth workout, and only then', () => {
  have(8)
  act(() => root.render(<WrappedLayer ready />))
  expect(sync).toHaveBeenCalledTimes(1)
  have(9)
  expect(sync).toHaveBeenCalledTimes(1)
  have(10)
  expect(sync).toHaveBeenCalledTimes(2)
  expect(sync.mock.calls[1][0].workouts).toHaveLength(10)
  have(11)
  expect(sync).toHaveBeenCalledTimes(2)
})
