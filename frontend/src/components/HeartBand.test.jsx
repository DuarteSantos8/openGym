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
  it('puts the watch\u2019s read-back on the phone\u2019s clock, as its live readings are, so one reading lands once', async () => {
    const t0 = Date.now() - 30e3
    const A = { id: 'hb2', start: t0 - 60e3, entries: [] }
    useStore.setState(s => ({ S: { ...s.S, active: A } }))
    // live: the watch's clock 4 s ahead, its reading at t0 + 4 s on its clock is t0 here
    feedHeart('hb2', [[t0, 120]], { watch: true, off: 4000 })
    read.mockImplementationOnce(() => Promise.resolve([[t0 + 4000, 120], [t0 + 9000, 125]]))
    el = document.createElement('div'); document.body.appendChild(el); root = createRoot(el)
    await act(async () => root.render(<HeartBand A={A} />))
    await act(async () => {})
    const { sessionHeart } = await import('../lib/session-heart.js')
    expect(sessionHeart().samples).toEqual([[t0, 120], [t0 + 5000, 125]])
  })
  // CodeRabbit, #1355: a read-back that comes before this workout's first live batch would go on
  // the last workout's clock gap (or none), and the read the batch sets off would add the same
  // readings again a few seconds away. It waits for the batch: that read brings them, once.
  it('keeps the watch’s read-back out until this workout’s clock gap is known', async () => {
    const t0 = Date.now() - 30e3
    feedHeart('earlier', [[t0 - 600e3, 100]], { watch: true, off: 9000 })
    const A = { id: 'hb4', start: t0 - 60e3, entries: [] }
    useStore.setState(s => ({ S: { ...s.S, active: A } }))
    read.mockImplementation(() => Promise.resolve([[t0 + 4000, 120], [t0 + 9000, 125]]))
    el = document.createElement('div'); document.body.appendChild(el); root = createRoot(el)
    await act(async () => root.render(<HeartBand A={A} />))
    await act(async () => {})
    const { sessionHeart } = await import('../lib/session-heart.js')
    expect(sessionHeart().wid === 'hb4' ? sessionHeart().samples : []).toEqual([])
    // the first live batch: the watch's clock 4 s ahead
    await act(async () => feedHeart('hb4', [[t0, 120]], { watch: true, off: 4000 }))
    await act(async () => {})
    expect(sessionHeart().samples).toEqual([[t0, 120], [t0 + 5000, 125]])
    read.mockReset(); read.mockImplementation(() => Promise.resolve([]))
  })
  it('drops a read asked for the last source when the watch takes over before it answers', async () => {
    const t0 = Date.now() - 30e3
    const A = { id: 'hb3', start: t0 - 60e3, entries: [] }
    useStore.setState(s => ({ S: { ...s.S, active: A } }))
    feedHeart('hb3', [[t0, 110]], { watch: true, source: 'phone' })
    // the read for the phone's session (every reading in the window) is slow to answer
    let answer
    read.mockImplementationOnce(() => new Promise(r => { answer = r }))
    el = document.createElement('div'); document.body.appendChild(el); root = createRoot(el)
    await act(async () => root.render(<HeartBand A={A} />))
    expect(read.mock.calls[0][2]).toEqual({ watch: false })
    // the watch takes over; then the old read answers with another app's reading
    await act(async () => feedHeart('hb3', [[t0 + 10e3, 130]], { watch: true }))
    await act(async () => answer([[t0 + 5000, 90]]))
    const { sessionHeart } = await import('../lib/session-heart.js')
    expect(sessionHeart().samples).not.toContainEqual([t0 + 5000, 90])
  })
})
