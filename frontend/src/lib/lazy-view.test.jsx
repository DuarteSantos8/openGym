// @vitest-environment happy-dom
import { act, useState } from 'react'
import { flushSync } from 'react-dom'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { lazyView } from './lazy-view.jsx'

let container, root
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  container = document.createElement('div')
  document.body.appendChild(container)
  root = createRoot(container)
})
afterEach(async () => {
  await act(async () => { root.unmount() })
  container.remove()
  vi.unstubAllGlobals()
})

function deferredView() {
  let resolve
  const pending = new Promise(done => { resolve = done })
  function View({ label }) {
    const [count, setCount] = useState(0)
    return <button onClick={() => setCount(n => n + 1)}>{label}: {count}</button>
  }
  const preloads = []
  return { LazyView: lazyView(() => pending, preloads), preloads, resolve: () => resolve({ default: View }) }
}

test('a cold lazy view keeps its DOM and state through a parent re-render', async () => {
  const { LazyView, resolve } = deferredView()
  function Parent({ label }) { return <LazyView label={label} /> }
  await act(async () => { root.render(<Parent label="Draft" />) })
  expect(container.childElementCount).toBe(0)

  await act(async () => { resolve() })
  const button = container.querySelector('button')
  expect(button?.textContent).toBe('Draft: 0')
  act(() => { button.click() })
  expect(button.textContent).toBe('Draft: 1')

  act(() => { root.render(<Parent label="Edited" />) })
  expect(container.querySelector('button') === button).toBe(true)
  expect(button.textContent).toBe('Edited: 1')
})

test('a prefetched view is present in the first synchronous commit', async () => {
  const { LazyView, preloads, resolve } = deferredView()
  const loading = preloads[0]()
  resolve()
  await loading

  await act(async () => {
    flushSync(() => root.render(<LazyView label="Ready" />))
    // Check before React can retry in a microtask, not after act has drained its work.
    expect(container.textContent).toBe('Ready: 0')
  })
})
