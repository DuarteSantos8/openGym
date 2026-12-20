// @vitest-environment happy-dom
// The Forge's Coach station leads to /coach, and that screen has a gate of its own
// (lib/use-coach-gate.js). The station is offered only where the Coach is really there: a guest,
// an instance without a Coach and a 13 to 15 profile must not find a station whose action sends
// them back Home. The predicate is the one Plan uses (views/Plan.jsx).
import React, { act } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createRoot } from 'react-dom/client'
import { DEF, useStore } from '../store/useStore.js'

vi.mock('react-router-dom', () => ({ useNavigate: () => vi.fn() }))
vi.mock('../components/StartSheets.jsx', () => ({ startPickerSheet: vi.fn() }))

import Forge from './Forge.jsx'

let host, root
beforeEach(() => {
  useStore.setState({ S: structuredClone(DEF), user: null, config: null })
  globalThis.IS_REACT_ACT_ENVIRONMENT = true
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
})
afterEach(() => { act(() => root.unmount()); host.remove() })

const mount = () => act(() => root.render(<Forge />))
const stationNames = () => [...host.querySelectorAll('nav button')].map(b => b.textContent)

/** The store as a profile with the Coach module on (it is on by default) and a signed-in user. */
const signedIn = (config, band = null) => {
  useStore.setState({
    S: { ...structuredClone(DEF), ageBand: band },
    user: { id: 'u' },
    config,
  })
  mount()
}

describe('the Forge offers the Coach station only where the Coach is', () => {
  it('has no Coach station for a guest', () => {
    useStore.setState({ S: structuredClone(DEF), user: null, config: { coach: { enabled: true } } })
    mount()
    expect(stationNames()).not.toContain('Coach')
    // The other stations are still there: only the Coach one is gated.
    expect(stationNames()).toContain('Gym floor')
  })

  it('has no Coach station on an instance without a Coach', () => {
    signedIn({})
    expect(stationNames()).not.toContain('Coach')
  })

  it('has no Coach station for a 13 to 15 profile', () => {
    signedIn({ coach: { enabled: true } }, 'young')
    expect(stationNames()).not.toContain('Coach')
  })

  it('has the Coach station where the Coach is really there', () => {
    signedIn({ coach: { enabled: true } })
    expect(stationNames()).toContain('Coach')
    // And the station leads to the Coach, not to somewhere else.
    act(() => [...host.querySelectorAll('nav button')].find(b => b.textContent === 'Coach').click())
    expect([...host.querySelectorAll('[data-destination]')].map(b => b.dataset.destination)).toContain('/coach')
  })

  it('has no Coach station when the Coach module is off', () => {
    useStore.setState({
      S: { ...structuredClone(DEF), modules: { coach: false } },
      user: { id: 'u' },
      config: { coach: { enabled: true } },
    })
    mount()
    expect(stationNames()).not.toContain('Coach')
  })
})
