// printHtmlInFrame: a picture that never answers neither keeps the hidden frame forever nor blocks
// the print; the print starts once, even when the picture turns up after the wait ran out.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { printHtmlInFrame } from './plan-share.js'

let frame
beforeEach(() => {
  vi.useFakeTimers()
  const img = { complete: false }
  frame = {
    img, removed: false, style: {},
    setAttribute() {}, remove() { frame.removed = true },
    contentWindow: {
      print: vi.fn(), focus() {},
      document: { open() {}, write() {}, close() {}, readyState: 'complete', images: [img] },
    },
  }
  globalThis.document = { createElement: () => frame, body: { appendChild() {} } }
})
afterEach(() => { vi.useRealTimers(); delete globalThis.document })

describe('printHtmlInFrame', () => {
  it('prints without a picture that never loads, once, and the frame goes away', async () => {
    printHtmlInFrame('<img src="x">')
    const print = frame.contentWindow.print

    await vi.advanceTimersByTimeAsync(9000)
    expect(print).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(1200)
    expect(print).toHaveBeenCalledTimes(1)

    frame.img.onload()   // the picture turns up late: no second print
    await vi.advanceTimersByTimeAsync(1000)
    expect(print).toHaveBeenCalledTimes(1)

    expect(frame.removed).toBe(false)
    await vi.advanceTimersByTimeAsync(60000)
    expect(frame.removed).toBe(true)
  })

  it('waits for a picture that does load, then prints', async () => {
    printHtmlInFrame('<img src="x">')
    await vi.advanceTimersByTimeAsync(500)
    expect(frame.contentWindow.print).not.toHaveBeenCalled()
    frame.img.onload()
    await vi.advanceTimersByTimeAsync(200)
    expect(frame.contentWindow.print).toHaveBeenCalledTimes(1)
  })
})
