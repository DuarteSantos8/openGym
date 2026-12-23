// @vitest-environment happy-dom
// The watch link end to end, the third round (1.4.8): how a workout ends. The watch app relaunched
// with an application context from before the end, a Finish at the wrist the phone did not follow or
// that was taken back with Reopen, the watch app suspended the moment it sent its Finish, and a long
// workout done without the phone. The real page against lib/watch-sim.js.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { makeWorld } from './watch-sim.js'
import { _resetWatchSync, buildSnapshot, clipsFor } from './watch-sync.ts'
import { editCompletedSession } from './session-edit.js'

const T0 = 1_800_000_000_000
const sets = (n, w, r) => Array.from({ length: n }, () => ({ w, r, done: false }))
const routines = {
  r1: { name: 'Push', entries: [{ id: '0025', target: null, sets: sets(3, 60, 8) }, { id: '0001', target: null, sets: sets(2, 20, 10) }] },
  long: { name: 'Long', entries: [{ id: '0025', target: null, sets: sets(45, 60, 8) }, { id: '0001', target: null, sets: sets(45, 20, 10) }] },
}

let W
beforeEach(async () => {
  vi.useFakeTimers({ now: T0 })
  localStorage.clear()
  _resetWatchSync()
  W = makeWorld({ routines, vi, restSec: 0 })
  await W.phone.launch()
  W.watch.launch()
  await W.run(1000)
})
afterEach(async () => { await W.phone.kill(); W = null; vi.useRealTimers() })
const saved = id => W.phone.S.workouts.filter(w => w.id === id)

describe('the end of a workout', () => {
  it('finished on the phone, the watch app relaunched before the new context is there: the old one does not bring it back', async () => {
    const wid = W.phone.start('r1')
    await W.run(1000)
    expect(JSON.parse(W.link.received.snapshot).active.id).toBe(wid)
    // From here the context is slow; the end comes as a message.
    W.contextDelay = () => 120_000
    W.phone.finish()
    await W.run(1000)
    expect(W.watch.workout).toBeNull()
    // The phone stays behind (or its app sleeps): nothing puts the old context right.
    W.setNear(false)
    W.watch.kill()
    W.watch.launch()
    await W.run(1000)
    expect(W.watch.workout).toBeNull()
    W.setNear(true)
    await W.run(130_000)
    expect(W.watch.workout).toBeNull()
  })

  it('…and the phone\'s later snapshots still get through after that relaunch', async () => {
    W.phone.start('r1')
    await W.run(1000)
    W.contextDelay = () => 120_000
    W.phone.finish()
    await W.run(1000)
    W.watch.kill()
    W.watch.launch()
    await W.run(1000)
    const next = W.phone.start('r1')
    await W.run(1000)
    expect(W.watch.workout.id).toBe(next)
  })

  it('a watch that took it for forgotten while it was logged on the phone gets it back', async () => {
    const wid = W.phone.start('r1')
    await W.run(1000)
    W.setNear(false)
    await W.run(60 * 60_000)
    W.phone.tick(0, 0, {})
    W.watch.finish({ idle: true })
    expect(W.watch.workout).toBeNull()
    W.setNear(true)
    await W.run(5000)
    expect(W.log).toContain('idleKept')
    expect(W.phone.S.active.id).toBe(wid)
    expect(W.watch.workout?.id).toBe(wid)
    expect(W.watch.workout.entries[0].sets[0].done).toBe(true)
    // It goes on there, and its Finish is one the phone follows.
    W.watch.tick(0, 1)
    await W.run(1000)
    W.watch.finish()
    await W.run(3000)
    expect(W.watch.workout).toBeNull()
    expect(W.phone.S.active).toBeNull()
    expect(saved(wid)).toHaveLength(1)
    expect(saved(wid)[0].entries[0].sets.filter(s => s.done)).toHaveLength(2)
  })

  it('finished at the wrist, reopened on the phone: back on the watch, and its second Finish ends it for good', async () => {
    const wid = W.watch.start('r1')
    W.watch.tick(0, 0)
    await W.run(1000)
    W.watch.finish()
    await W.run(3000)
    const w = saved(wid)[0]
    expect(w).toBeTruthy()
    // lib/forgotten-workout.js applyReopen: the same workout, the same id, running again
    W.phone.useStore.getState().update(S => {
      S.workouts = S.workouts.filter(x => x.id !== wid)
      S.active = { id: wid, start: w.start, d: 'day', name: 'Push', cur: 0, routineIds: ['r1'], entries: w.entries, reopenedAt: Date.now() }
    })
    await W.run(1000)
    expect(W.watch.workout?.id).toBe(wid)
    // Finished again: a snapshot made before the phone heard of it still shows it running.
    const stale = W.link.received
    W.messageFate = () => 'lost'
    W.watch.finish()
    W.watch.receive(stale)
    expect(W.watch.workout).toBeNull()
    W.messageFate = () => 'ok'
    await W.settle()
    expect(W.watch.workout).toBeNull()
    expect(W.phone.S.active).toBeNull()
    expect(saved(wid)).toHaveLength(1)
  })

  it('the watch app suspended the moment it sent its Finish: the system carries it, with the sets that were still on their way', async () => {
    const wid = W.phone.start('r1')
    await W.run(1000)
    W.messageFate = () => 'lost'
    W.watch.tick(0, 0)
    W.watch.finish()
    W.watch.kill()   // no answer and no error ever reaches it
    await W.run(5000)
    expect(W.phone.S.active).toBeNull()
    expect(saved(wid)).toHaveLength(1)
    expect(saved(wid)[0].entries[0].sets[0].done).toBe(true)
  })

  it('a workout of ninety sets without the phone, finished on the phone before the watch hears back: it ends on the watch too', async () => {
    W.setNear(false)
    const wid = W.watch.start('long')
    for (let i = 0; i < 90; i++) { W.watch.tick(i < 45 ? 0 : 1, i % 45); await W.run(100) }
    // The transfers get through while nothing comes back, then the phone finishes it.
    W.contextDelay = () => 60_000
    W.snapshotMessage = () => false
    W.setNear(true)
    await W.run(2000)
    expect(W.phone.S.active?.id).toBe(wid)
    W.phone.finish()
    await W.run(1000)
    W.contextDelay = () => 0
    W.snapshotMessage = () => true
    // The next snapshot, whatever it is about, not the resend ten minutes later.
    W.phone.useStore.getState().update(S => { S.restSec = 95 })
    await W.run(1000)
    expect(W.watch.workout).toBeNull()
    await W.settle()
    expect(saved(wid)).toHaveLength(1)
    expect(saved(wid)[0].entries.flatMap(e => e.sets).filter(s => s.done)).toHaveLength(90)
  })

  it('a workout finished at the wrist, opened again in the editor from History: no workout runs on the watch', async () => {
    const wid = W.watch.start('r1')
    W.watch.tick(0, 0)
    await W.run(1000)
    W.watch.finish()
    await W.run(3000)
    expect(saved(wid)).toHaveLength(1)
    W.phone.useStore.getState().update(S => { editCompletedSession(S, wid) })
    expect(W.phone.S.active.id).toBe(wid)
    await W.run(1000)
    expect(W.watch.workout).toBeNull()
    expect(JSON.parse(W.link.received.snapshot).active).toBeNull()
  })

  it('nor while a workout is logged into the past: no workout and no animations for the watch', () => {
    const S = { unit: 'kg', workouts: [], active: { id: 'p', start: T0 - 864e5, cur: 0, entries: [{ id: '0025', target: null, sets: sets(1, 60, 8) }] } }
    expect(buildSnapshot(S).active.id).toBe('p')
    S.active.backfill = { durationMin: 60 }
    expect(buildSnapshot(S).active).toBeNull()
    expect(clipsFor(S)).toEqual([])
  })

  it('a context that was still on its way when the watch app was closed does not bring a finished workout back', async () => {
    W.contextDelay = () => 120_000
    const wid = W.phone.start('r1')
    await W.run(1000)
    expect(W.watch.workout.id).toBe(wid)
    // The end gets there as a message; its own context is refused, so the one before stays queued.
    W.refuseContext = () => true
    W.phone.finish()
    await W.run(1000)
    expect(W.watch.workout).toBeNull()
    // The phone app is gone too: no newer snapshot comes to put it right.
    await W.phone.kill()
    W.watch.kill()
    W.watch.launch()
    await W.run(130_000)
    expect(W.link.context).toBeNull()
    expect(W.watch.workout).toBeNull()
  })
})
