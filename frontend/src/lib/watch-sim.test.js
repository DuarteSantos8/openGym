// @vitest-environment happy-dom
// The simulated world's clock (lib/watch-sim.js). W.run lets time pass in 100 ms steps, and at
// each step the links deliver what is due and the phone's rest runs out. A stretch where nothing
// can happen goes by in one leap, so a case that waits hours costs what a case that waits seconds
// does, and a test does not time out on a loaded machine.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { makeWorld } from './watch-sim.js'
import { _resetWatchSync } from './watch-sync.ts'

const T0 = 1_800_000_000_000
const routines = {
  r1: { name: 'Push', entries: [
    { id: '0025', target: { sets: 3, reps: 8 }, sets: [{ w: 60, r: 8, done: false }, { w: 60, r: 8, done: false }, { w: 60, r: 8, done: false }] },
  ] },
}

let W, steps
// The real vi, counting how often the world moves the fake clock.
const countingVi = () => {
  const counted = Object.create(vi)
  counted.advanceTimersByTimeAsync = ms => { steps++; return vi.advanceTimersByTimeAsync(ms) }
  return counted
}
beforeEach(async () => {
  vi.useFakeTimers({ now: T0 })
  localStorage.clear()
  _resetWatchSync()
  W = makeWorld({ routines, vi: countingVi() })
  await W.phone.launch()
  W.watch.launch()
  await W.run(1000)
  steps = 0
})
afterEach(async () => { await W.phone.kill(); vi.useRealTimers() })

/** The times at which the watch's link handed a transfer to the phone. */
const transferArrivals = () => {
  const at = []
  const { link } = W.watch
  const pump = link.pump
  link.pump = () => { const before = link.transfers.length; pump(); if (link.transfers.length < before) at.push(Date.now()) }
  return at
}

describe('time passing in W.run', () => {
  it('five quiet hours go by in a few steps, and the clock lands where it was asked to', async () => {
    W.setNear(false)
    W.watch.start('r1')
    W.watch.tick(0, null, {})
    const from = Date.now()
    await W.run(5 * 3600e3)
    expect(Date.now()).toBe(from + 5 * 3600e3)
    expect(steps).toBeLessThan(10)
  })

  it('a transfer due in the middle of a long run arrives at the first 100 ms step on or after it', async () => {
    W.transferDelay = () => 3600e3 + 250
    W.messageFate = () => 'lost'
    const arrivals = transferArrivals()
    W.watch.start('r1')
    const from = Date.now()
    await W.run(2 * 3600e3)
    // The lost message's answer comes back after 30 ms and hands the event to transferUserInfo.
    expect(arrivals).toEqual([from + 3600e3 + 300])
  })

  it('the phone\'s rest runs out at the first 100 ms step on or after its end, in the middle of a long run', async () => {
    W.phone.ui.startRest(90)
    const ends = W.phone.timer.endsAt
    await W.run(50)
    const from = Date.now()
    const readyAt = []
    W.phone.useUI.subscribe((s, prev) => { if (s.timer?.ready && !prev.timer?.ready) readyAt.push(Date.now()) })
    await W.run(3600e3)
    expect(readyAt).toEqual([from + Math.ceil((ends - from) / 100) * 100])
  })
})
