// @vitest-environment happy-dom
import React, { act, useEffect, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { HashRouter, Navigate, useLocation } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import MissedMove from './MissedMove.jsx'

globalThis.IS_REACT_ACT_ENVIRONMENT = true

let host, root
beforeEach(() => { window.location.hash = '#/home'; host = document.createElement('div'); root = createRoot(host) })
afterEach(() => { act(() => root.unmount()); window.location.hash = '' })

const Where = () => { const l = useLocation(); return <p data-tab={l.state?.tab}>{l.pathname}</p> }
// The browser moving to another entry: the address and that entry's state, then the event.
const move = (hash, usr = null) => {
  window.history.replaceState({ usr, key: 'k', idx: 0 }, '', hash)
  window.dispatchEvent(new PopStateEvent('popstate', { state: window.history.state }))
}
// Stands for anything that changes the address while the first screen is still being rendered.
function Meanwhile({ to }) {
  useState(() => { if (typeof to === 'function') to(); else if (to) window.location.hash = to })
  return null
}
// And for anything that changes it once more after the router listens, before the first is followed.
function Later({ then }) {
  useEffect(() => { then?.() }, [then])
  return null
}
// The app sends / to Home in the same commit (App.jsx).
const Landing = () => (useLocation().pathname === '/' ? <Navigate to="/home" replace /> : null)
function Harness({ to, then }) {
  const [seen] = useState(() => window.location.hash)
  return <HashRouter><Meanwhile to={to} /><Later then={then} /><Landing /><Where /><MissedMove seen={seen} /></HashRouter>
}

describe('an address that changes while the app is starting', () => {
  it('is followed once the router listens', async () => {
    await act(async () => { root.render(<Harness to="#/account?from=mail" />) })
    expect(host.textContent).toBe('/account')
    expect(window.location.hash).toBe('#/account?from=mail')
  })

  it('wins over the start page the app would open by itself', async () => {
    window.location.hash = ''
    await act(async () => { root.render(<Harness to="#/account" />) })
    expect(host.textContent).toBe('/account')
    expect(window.location.hash).toBe('#/account')
  })

  it('adds no history entry of its own', async () => {
    const before = window.history.length
    await act(async () => { root.render(<Harness />) })
    expect(host.textContent).toBe('/home')
    expect(window.history.length).toBe(before)
  })

  it('gives way to an address newer than the one it missed', async () => {
    const newer = () => move('#/library')
    await act(async () => { root.render(<Harness to="#/account" then={newer} />) })
    expect(host.textContent).toBe('/library')
    expect(window.location.hash).toBe('#/library')
  })

  it('still wins over the start page when the browser tells of the change late', async () => {
    window.location.hash = ''
    const late = () => window.dispatchEvent(new PopStateEvent('popstate'))
    await act(async () => { root.render(<Harness to="#/account" then={late} />) })
    expect(host.textContent).toBe('/account')
  })

  it('keeps what the page had stored with its entry, after a missed Back', async () => {
    const back = () => move('#/plan', { tab: 'week' })
    await act(async () => { root.render(<Harness to={back} />) })
    expect(host.textContent).toBe('/plan')
    expect(host.querySelector('p').dataset.tab).toBe('week')
  })
})
