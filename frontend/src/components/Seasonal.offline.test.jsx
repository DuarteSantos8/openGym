// @vitest-environment happy-dom
// A theme is decoration. When its module cannot be fetched (offline before the chunk was cached,
// or WebKit giving up on the theme's stylesheet: "Unable to preload CSS"), the app carries on
// without it. SeasonalLayer sits at the App root outside any error boundary (App.jsx), so a
// rejection there used to be an uncaught render error that unmounted the whole app; a SeasonDeco
// in a view showed the route's "Something went wrong". Now nothing is drawn, nothing is thrown,
// and Settings' Advent calendar link reports that it opened nothing.
import React, { Component, act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

globalThis.IS_REACT_ACT_ENVIRONMENT = true

const st = vi.hoisted(() => ({ S: {}, tries: 0 }))
vi.mock('../store/useStore.js', () => ({ useStore: Object.assign(sel => sel({ S: st.S }), { getState: () => ({ S: st.S }) }) }))
vi.mock('../lib/tour.js', () => ({ useTourRunning: () => false }))
vi.mock('../seasonal/christmas.jsx', () => {
  st.tries++
  throw new Error('Unable to preload CSS for /assets/christmas.css')
})

class Boundary extends Component {
  state = { error: null }
  static getDerivedStateFromError(error) { return { error } }
  render() { return this.state.error ? <b className="crashed">{String(this.state.error.message)}</b> : this.props.children }
}

let host, root
beforeEach(() => {
  host = document.createElement('div'); document.body.appendChild(host); root = createRoot(host)
  st.S = {}
})
afterEach(() => { act(() => root.unmount()); host.remove(); vi.useRealTimers(); delete document.documentElement.dataset.season })

it('a theme module that fails to load draws nothing and breaks nothing', async () => {
  vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(new Date(2026, 11, 4, 12))   // 4 December: Christmas on Auto
  const { SeasonalLayer, SeasonDeco } = await import('./Seasonal.jsx')
  const reported = []
  const onError = e => { reported.push(e.error || e.message); e.preventDefault() }
  window.addEventListener('error', onError)
  try {
    // As in App.jsx: the layer beside the app with no boundary, a deco inside a route's boundary.
    await act(async () => root.render(
      <><p className="app">app</p><SeasonalLayer /><Boundary><SeasonDeco spot="home-hero" /></Boundary></>,
    ))
    await act(async () => { await new Promise(r => setTimeout(r, 0)) })
  } finally { window.removeEventListener('error', onError) }
  expect(st.tries).toBeGreaterThan(0)
  expect(reported).toEqual([])
  expect(host.querySelector('.crashed')).toBeNull()
  expect(host.innerHTML).toBe('<p class="app">app</p>')
})

it('opening a theme\'s calendar when its module fails to load says it opened nothing', async () => {
  vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(new Date(2026, 11, 4, 12))
  const { openSeasonal } = await import('./Seasonal.jsx')
  await expect(openSeasonal('christmas', 'advent')).resolves.toBe(false)
})
