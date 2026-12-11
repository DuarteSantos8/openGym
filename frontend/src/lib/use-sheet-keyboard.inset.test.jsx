// @vitest-environment happy-dom
import React, { act, useRef } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { revealAboveKeyboard } from './native-keyboard.js'
import { useSheetKeyboard } from './use-sheet-keyboard.js'

vi.mock('./native-keyboard.js', async orig => ({ ...(await orig()), revealAboveKeyboard: vi.fn(() => 0) }))
globalThis.IS_REACT_ACT_ENVIRONMENT = true

let host, root
afterEach(() => { act(() => root.unmount()); host.remove() })

describe('useSheetKeyboard inset', () => {
  it('passes the height of a sticky foot on to the reveal', async () => {
    Object.defineProperty(window, 'visualViewport', { configurable: true, value: { height: 500, offsetTop: 0, addEventListener () {}, removeEventListener () {} } })
    window.requestAnimationFrame = f => { f(); return 1 }
    let sync
    function C () {
      const ref = useRef(null)
      sync = useSheetKeyboard(ref, true, { reveal: true, inset: () => 54 })
      return <div className="sheet"><textarea ref={ref} /></div>
    }
    host = document.createElement('div'); document.body.append(host); root = createRoot(host)
    act(() => root.render(<C />))
    const ta = host.querySelector('textarea')
    ta.focus()
    act(() => { sync() })
    expect(revealAboveKeyboard).toHaveBeenCalledWith(ta, window, 54)
  })
})
