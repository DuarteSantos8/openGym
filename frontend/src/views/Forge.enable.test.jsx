// @vitest-environment happy-dom
// The public tour page (public/forge/index.html) is a static file outside the app: it cannot
// reach the store, so it cannot switch a module on by itself. Its "Enter Forge" link hands the
// intent to the app instead, and the route that receives it writes the switch through the module
// rule and opens the explorer. The tour must not end in a redirect to Home for a profile that
// never turned the Forge on, and the module must stay off for every other profile.
import React, { act } from 'react'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createRoot } from 'react-dom/client'
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom'
import { DEF, useStore } from '../store/useStore.js'
import { isOn } from '../lib/modules.js'

import ForgeEnable from './ForgeEnable.jsx'
import page from '../../public/forge/index.html?raw'

let host, root, where
const Where = () => { where = useLocation().pathname; return null }

beforeEach(() => {
  useStore.setState({ S: structuredClone(DEF), user: null, config: null })
  globalThis.IS_REACT_ACT_ENVIRONMENT = true
  where = null
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
})
afterEach(() => { act(() => root.unmount()); host.remove() })

const mount = () => act(() => root.render(
  <MemoryRouter initialEntries={['/forge/enable']}>
    <Routes>
      <Route path="/forge/enable" element={<ForgeEnable />} />
      <Route path="/forge" element={<Where />} />
      <Route path="/settings/modules" element={<Where />} />
    </Routes>
  </MemoryRouter>
))

describe('the public tour opens the Forge instead of a dead end', () => {
  it('sends the reader to the enable route, not to a route that falls through to Home', () => {
    expect(page).toContain('href="../#/forge/enable"')
    // The bare /forge is the screen a profile without the module does not have.
    expect(page).not.toContain('href="../#/forge"')
  })

  it('turns the module on and opens the explorer', () => {
    // The module is off by default: this profile never chose it.
    expect(isOn(useStore.getState().S, 'forge')).toBe(false)
    mount()
    expect(isOn(useStore.getState().S, 'forge')).toBe(true)
    expect(where).toBe('/forge')
  })
})
