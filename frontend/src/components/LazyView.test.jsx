// @vitest-environment happy-dom
// QA 1.4.7 #6: after a reload or a deep link into a screen in its own chunk, the first keystroke
// remounted the screen (a routine note saved as "S", a name edit lost): the first render was a
// Suspense around React.lazy, every later one the bare screen, a different element type.
import React, { act, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, describe, expect, it } from 'vitest'
import { lazyView } from './LazyView.jsx'

globalThis.IS_REACT_ACT_ENVIRONMENT = true

let host, root
afterEach(() => { act(() => root.unmount()); host.remove() })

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
    host = document.createElement('div')
    document.body.appendChild(host)
    root = createRoot(host)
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
    host = document.createElement('div')
    document.body.appendChild(host)
    root = createRoot(host)
    act(() => { root.render(<Again />) })
    expect(host.textContent).toBe('ready')
  })
})
