// @vitest-environment happy-dom
import React, { act, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { HashRouter, Navigate, useLocation } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import MissedMove from './MissedMove.jsx'

globalThis.IS_REACT_ACT_ENVIRONMENT = true

let host, root
beforeEach(() => { window.location.hash = '#/home'; host = document.createElement('div'); root = createRoot(host) })
afterEach(() => { act(() => root.unmount()); window.location.hash = '' })

const Where = () => <p>{useLocation().pathname}</p>
// Stands for anything that changes the address while the first screen is still being rendered.
function Meanwhile({ to }) {
  useState(() => { if (to) window.location.hash = to })
  return null
}
// The app sends / to Home in the same commit (App.jsx).
const Landing = () => (useLocation().pathname === '/' ? <Navigate to="/home" replace /> : null)
function Harness({ to }) {
  const [seen] = useState(() => window.location.hash)
  return <HashRouter><Meanwhile to={to} /><Landing /><Where /><MissedMove seen={seen} /></HashRouter>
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
})
