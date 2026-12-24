// @vitest-environment happy-dom
// A screen in its own chunk that cannot be fetched: the error with its way out, not an empty page
// asking the server again and again (1.4.8).
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import ErrorBoundary from './ErrorBoundary.jsx'
import { lazyView } from './LazyView.jsx'

const build = vi.hoisted(() => ({ reloads: false }))
vi.mock('../lib/build-check.js', () => ({ reloadIfUpdated: async () => build.reloads }))

let host, root
beforeEach(() => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true
  build.reloads = false
  vi.spyOn(console, 'error').mockImplementation(() => {})
  host = document.createElement('div'); document.body.appendChild(host); root = createRoot(host)
})
afterEach(() => { act(() => root.unmount()); host.remove(); vi.restoreAllMocks() })
const open = async (View, props) => { await act(async () => { root.render(<ErrorBoundary key={Math.random()}><View {...props} /></ErrorBoundary>) }); await act(async () => { await new Promise(r => setTimeout(r, 20)) }) }

it('says so after one failed fetch, and fetches again when it is opened again', async () => {
  const load = vi.fn(async () => { throw new TypeError('Failed to fetch dynamically imported module') })
  const View = lazyView(load)
  await open(View)
  expect(host.textContent).toContain('Something went wrong')
  expect(load).toHaveBeenCalledTimes(1)
  load.mockImplementation(async () => ({ default: ({ name }) => <p>Hello {name}</p> }))
  await open(View, { name: 'Stats' })
  expect(host.textContent).toBe('Hello Stats')
  expect(load).toHaveBeenCalledTimes(2)
  await open(View, { name: 'Plan' })
  expect(load).toHaveBeenCalledTimes(2)
})

it('shows no error while the page loads the new build', async () => {
  build.reloads = true
  await open(lazyView(async () => { throw new TypeError('404') }))
  expect(host.textContent).toBe('')
})
