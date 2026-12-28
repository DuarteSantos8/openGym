// @vitest-environment happy-dom
// What is drawn over the app (the tour, the seasonal layer, Your year) loads on demand, outside the
// screen's error boundary: a file of theirs that cannot be fetched must not take the app with it.
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { DEF, useStore } from '../store/useStore.js'
import { useUI } from '../store/useUI.js'
import { openWrapped, useWrappedUI } from '../lib/wrapped-ui.js'
import { WrappedLayer } from './WrappedEntry.jsx'
import { SeasonDeco, SeasonalLayer } from './Seasonal.jsx'

vi.mock('../lib/build-check.js', () => ({ reloadIfUpdated: async () => false }))
vi.mock('../lib/seasonal.js', async orig => ({ ...await orig(), activeSeason: () => 'christmas' }))
vi.mock('./Wrapped.jsx', () => { throw new TypeError('Failed to fetch dynamically imported module') })
vi.mock('../seasonal/christmas.jsx', () => { throw new TypeError('Failed to fetch dynamically imported module') })

let host, root
beforeEach(() => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true
  vi.spyOn(console, 'error').mockImplementation(() => {})
  useStore.setState({ S: JSON.parse(JSON.stringify(DEF)), user: null })
  host = document.createElement('div'); document.body.appendChild(host); root = createRoot(host)
})
afterEach(() => { act(() => root.unmount()); host.remove(); vi.restoreAllMocks() })
const draw = async el => { await act(async () => { root.render(<MemoryRouter><p>The app</p>{el}</MemoryRouter>) }); await act(async () => { await new Promise(r => setTimeout(r, 60)) }) }

it('Your year closes again when its file cannot be fetched, and says so', async () => {
  const toast = vi.spyOn(useUI.getState(), 'toast')
  await act(async () => { openWrapped(2026) })
  await draw(<WrappedLayer ready={false} />)
  expect(host.textContent).toBe('The app')
  expect(useWrappedUI.getState().year).toBe(null)
  expect(toast).toHaveBeenCalledWith('Could not load')
})

it('a seasonal theme that cannot be fetched is not drawn, and nothing else goes', async () => {
  await draw(<><SeasonalLayer /><SeasonDeco spot="home-hero" /></>)
  expect(host.textContent).toBe('The app')
})
