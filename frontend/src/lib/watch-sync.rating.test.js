// @vitest-environment happy-dom
// #1603: a logged set's RIR or RPE goes to the watch, so stepping back to it shows the rating instead
// of a grey "–". Additive: an older watch app ignores the keys, a set nobody rated has none.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { buildSnapshot, _resetWatchSync } from './watch-sync.ts'
import { garminSnapshot } from './garmin-snapshot.ts'
import { makeWorld } from './watch-sim.js'

const setsOf = sets => buildSnapshot({ unit: 'kg', active: { id: 'w', cur: 0, entries: [{ id: '0025', sets }] } }).active.entries[0].sets

describe('the rating in the snapshot', () => {
  it('a done set carries what it was rated, 0 included, in the scale it was rated on', () => {
    const [a, b, c] = setsOf([{ w: 60, r: 8, done: true, rir: 0 }, { w: 60, r: 8, done: true, rpe: 8.5 }, { w: 60, r: 8, done: true }])
    expect(a.rir).toBe(0)
    expect(a).not.toHaveProperty('rpe')
    expect(b.rpe).toBe(8.5)
    expect(b).not.toHaveProperty('rir')
    expect(c).not.toHaveProperty('rpe')
    expect(c).not.toHaveProperty('rir')
  })

  it('a set still to do has none, and nothing that is no number goes out', () => {
    const [open, bad] = setsOf([{ w: 60, r: 8, done: false, rir: 2 }, { w: 60, r: 8, done: true, rir: '2', rpe: NaN }])
    expect(Object.keys(open)).not.toContain('rir')
    expect(Object.keys(bad)).not.toContain('rir')
    expect(Object.keys(bad)).not.toContain('rpe')
  })

  it('each side of a per-side set has its own, the open side none', () => {
    const [s] = setsOf([{ w: 20, r: 8, done: false, sides: { L: { w: 20, r: 8, done: true, rir: 1 }, R: { w: 20, r: 8, done: false, rir: 3 } } }])
    expect(s.sides.L).toEqual({ w: 20, r: 8, done: true, rir: 1 })
    expect(s.sides.R).toEqual({ w: 20, r: 8, done: false })
  })

  it('stays out of the Garmin message, which has no room for what its app does not show', () => {
    const S = { unit: 'kg', active: { id: 'w', cur: 0, entries: [{ id: '0025', sets: [
      { w: 60, r: 8, done: true, rir: 1 },
      { w: 20, r: 8, done: true, sides: { L: { w: 20, r: 8, done: true, rpe: 9 }, R: { w: 20, r: 8, done: true, rpe: 9 } } },
    ] }] } }
    const g = garminSnapshot(buildSnapshot(S))
    expect(g.active.entries[0].sets[1].sides.L).toEqual({ w: 20, r: 8, done: true })
    expect(JSON.stringify(g)).not.toMatch(/"r(pe|ir)"/)
  })
})

describe('the rating between the phone and a watch', () => {
  let W
  beforeEach(async () => {
    vi.useFakeTimers({ now: 1_800_000_000_000 })
    localStorage.clear()
    _resetWatchSync()
    W = makeWorld({ vi, restSec: 90, routines: { r1: { name: 'Push', entries: [{ id: '0025', target: null, sets: [{ w: 60, r: 8, done: false }, { w: 60, r: 8, done: false }] }] } } })
    await W.phone.launch()
    W.watch.launch()
    await W.run(1000)
    W.phone.start('r1')
    await W.run(1000)
  })
  afterEach(async () => { await W.phone.kill(); vi.useRealTimers() })
  const wrist = i => W.watch.workout.entries[0].sets[i]
  const phone = i => W.phone.S.active.entries[0].sets[i]

  it('rated on the wrist: there at once, and still there once the phone has it', async () => {
    W.watch.tick(0, 0, {})
    W.watch.tick(0, 0, { rir: 2 })
    expect(wrist(0).rir).toBe(2)
    await W.run(3000)
    expect(W.watch.state.pending).toEqual({})
    expect(phone(0).rir).toBe(2)
    expect(wrist(0).rir).toBe(2)
  })

  it('a weight fixed on the wrist leaves the rating alone on both sides', async () => {
    W.watch.tick(0, 0, {})
    W.watch.tick(0, 0, { rir: 2 })
    W.watch.tick(0, 0, { w: 62.5 })
    expect(wrist(0)).toMatchObject({ w: 62.5, rir: 2 })
    await W.run(3000)
    expect(phone(0)).toMatchObject({ w: 62.5, rir: 2 })
    expect(wrist(0)).toMatchObject({ w: 62.5, rir: 2 })
  })

  it('rated on the phone: the watch has it with the tick, and a later change too', async () => {
    W.phone.tick(0, 0)
    W.phone.edit(A => { A.entries[0].sets[0].rpe = 10 })
    await W.run(2000)
    expect(wrist(0)).toMatchObject({ done: true, rpe: 10 })
    W.phone.edit(A => { A.entries[0].sets[0].rpe = 8 })
    await W.run(2000)
    expect(wrist(0).rpe).toBe(8)
  })
})
