// @vitest-environment happy-dom
// A segment row wider than its box says to which side there is more (index.css fades that end) and
// brings the chosen segment into view.
import React, { act } from 'react'
import { afterEach, expect, it, vi } from 'vitest'
import { createRoot } from 'react-dom/client'
import { Segmented } from './ui.jsx'

let root, size = [0, 0]
Object.defineProperty(HTMLElement.prototype, 'scrollWidth', { configurable: true, get: () => size[0] })
Object.defineProperty(HTMLElement.prototype, 'clientWidth', { configurable: true, get: () => size[1] })
afterEach(() => { act(() => root.unmount()); vi.unstubAllGlobals(); document.body.innerHTML = '' })
const opts = ['a', 'b', 'c', 'd'].map(v => ({ value: v, label: v }))
function mount(props, sizes) {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true
  size = sizes
  vi.stubGlobal('ResizeObserver', undefined)
  const host = document.body.appendChild(document.createElement('div'))
  root = createRoot(host)
  act(() => root.render(<Segmented options={opts} value="a" onChange={() => {}} {...props} />))
  return host.querySelector('.seg')
}

it('marks the side that goes on, and follows the scroll', () => {
  const row = mount({ className: 'seg-scroll' }, [400, 200])
  expect(row.dataset.more).toBe('right')
  const to = x => act(() => { row.scrollLeft = x; row.dispatchEvent(new Event('scroll')) })
  to(100)
  expect(row.dataset.more).toBe('left right')
  to(200)
  expect(row.dataset.more).toBe('left')
})
it('marks nothing where it all fits', () => {
  expect(mount({ className: 'seg-scroll' }, [200, 200]).dataset.more).toBeUndefined()
})
it('marks nothing on a plain segment row', () => {
  expect(mount({}, [400, 200]).dataset.more).toBeUndefined()
})
