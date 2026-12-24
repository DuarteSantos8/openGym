// @vitest-environment happy-dom
// A screen in its own chunk that cannot be fetched: the error with its way out, not an empty page
// asking the server again and again (1.4.8).
import React, { act, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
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

// QA 1.4.7 #6: after a reload or a deep link into a screen in its own chunk, the first keystroke
// remounted the screen (a routine note saved as "S", a name edit lost).
let mounts = 0
function Screen({ tick }) {
  const [text, setText] = useState('')
  React.useEffect(() => { mounts++ }, [])
  return <input data-tick={tick} value={text} onChange={e => setText(e.target.value)} />
}

describe('lazyView', () => {
  it('keeps the screen mounted, and what was typed, once its chunk is in', async () => {
    mounts = 0
    const prefetch = []
    const View = lazyView(() => Promise.resolve({ default: Screen }), prefetch)
    let bump
    function Parent() {
      const [tick, setTick] = useState(0)
      bump = () => setTick(n => n + 1)
      return <View tick={tick} />
    }
    await act(async () => { root.render(<Parent />) })
    const input = host.querySelector('input')
    expect(input).not.toBeNull()
    // The first keystroke changes the store, and the app renders the screen again around it.
    const setValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set
    await act(async () => { setValue.call(input, 'S'); input.dispatchEvent(new Event('input', { bubbles: true })) })
    await act(async () => { bump() })
    await act(async () => { setValue.call(input, 'Sq'); input.dispatchEvent(new Event('input', { bubbles: true })) })
    await act(async () => { bump() })
    expect(host.querySelector('input')).toBe(input)
    expect(input.value).toBe('Sq')
    expect(mounts).toBe(1)
    expect(prefetch).toHaveLength(1)
  })

  it('renders at once when the chunk was fetched ahead', async () => {
    // What the idle prefetch did.
    const prefetch = []
    const Again = lazyView(() => Promise.resolve({ default: () => <p>ready</p> }), prefetch)
    await prefetch[0]()
    act(() => { root.render(<Again />) })
    expect(host.textContent).toBe('ready')
  })
})
