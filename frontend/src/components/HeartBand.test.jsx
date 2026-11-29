// @vitest-environment happy-dom
// What the band reads back from Apple Health for the minutes the page missed: the watch's readings
// while the watch measures the workout (or nothing has yet), every reading once the iPhone's own
// session does (AirPods), read again when the live source changes.
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, describe, expect, it, vi } from 'vitest'

vi.mock('../lib/mobile.js', async (orig) => ({ ...(await orig()), MOBILE: true }))
const read = vi.fn(() => Promise.resolve([]))
vi.mock('../lib/health-sync.js', async (orig) => ({ ...(await orig()), readWorkoutHeart: (...a) => read(...a) }))

const { default: HeartBand } = await import('./HeartBand.jsx')
const { feedHeart } = await import('../lib/session-heart.js')
const { useStore } = await import('../store/useStore.js')

globalThis.IS_REACT_ACT_ENVIRONMENT = true
let root, el
afterEach(() => { act(() => root.unmount()); el.remove(); read.mockClear() })

describe('the band’s read-back', () => {
  it('reads the watch’s readings, then every reading once AirPods measure through the phone', async () => {
    const A = { id: 'hb1', start: Date.now() - 60e3, entries: [] }
    useStore.setState(s => ({ S: { ...s.S, active: A } }))
    el = document.createElement('div'); document.body.appendChild(el); root = createRoot(el)
    await act(async () => root.render(<HeartBand A={A} />))
    expect(read).toHaveBeenCalledTimes(1)
    expect(read.mock.calls[0][2]).toEqual({ watch: true })
    await act(async () => feedHeart('hb1', [[Date.now(), 120]], { watch: true, source: 'phone' }))
    expect(read).toHaveBeenCalledTimes(2)
    expect(read.mock.calls[1][2]).toEqual({ watch: false })
    // the band shows: the phone's session is a live source
    expect(el.querySelector('.hband')).toBeTruthy()
  })
})
