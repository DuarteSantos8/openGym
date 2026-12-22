// @vitest-environment happy-dom

/* Regression: rapid consecutive set logs during a pending save must never lose a set.

   The claim under test: "logging while a previous save is pending can drop/overwrite a queued
   save, losing data." The save path has two halves, and each is already designed not to lose a
   logged set:

   - Device (`persist`): every `update` reads the *current* state, mutates a draft and writes the
     whole document back with `localStorage.setItem(KEY, stateJson(S))` — synchronously, with no
     await between the read and the write. So two rapid logs are serialised by the single thread:
     the second's starting state already contains the first's tick. There is no queued/partial
     device write to overwrite.
   - Server (`persist`'s debounce + `doPush`): the push is a coalescing debounce that sends the
     full current state at fire time (not a queued delta), so coalescing drops nothing. A log made
     while a PUT is in flight re-arms the debounce, and `doPush` marks the copy owed when the
     state moved under the request (`markOwed(get().S !== S)`), so it is pushed next.

   This file pins that invariant for the Workout `toggle()` shape (ticking sets in an active
   workout) so a future change to the save path cannot silently reintroduce the loss. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('../lib/api.js', () => ({ api: vi.fn() }))
const { toast } = vi.hoisted(() => ({ toast: vi.fn() }))
vi.mock('./useUI.js', () => ({ useUI: { getState: () => ({ toast }) } }))

import { api } from '../lib/api.js'
let DEF, useStore

const clone = v => JSON.parse(JSON.stringify(v))
const puts = () => api.mock.calls.filter(([, o]) => o?.method === 'PUT').map(([, o]) => JSON.parse(o.body))
const savedSets = () => (JSON.parse(localStorage.getItem('gym_state_v1') || '{}').active?.entries?.[0]?.sets || [])
const doneFlags = () => savedSets().map(s => !!s.done)
const signedIn = (S, extra = {}) => useStore.setState({ S, user: { id: 'user-1' }, ready: true, ...extra })

// An active workout with n unticked sets — the state Workout.toggle() logs into.
const activeWithSets = n => {
  const S = clone(DEF)
  S.active = {
    id: 'a1', d: '2026-12-21', start: 1, name: 'Rapid', cur: 0, workoutView: 'list',
    entries: [{
      id: 'e1', target: { mode: 'reps', sets: n, reps: 8 },
      sets: Array.from({ length: n }, (_, i) => ({ w: 50 + i, r: 8, done: false }))
    }]
  }
  return S
}
// What Workout.toggle() does on a tick: flip that set's done on the active workout.
const logSet = i => useStore.getState().update(s => { s.active.entries[0].sets[i].done = true })

beforeEach(async () => {
  localStorage.clear()
  vi.useFakeTimers()
  vi.resetModules()
  const store = await import('./useStore.js')
  DEF = store.DEF
  useStore = store.useStore
  api.mockReset()
  api.mockResolvedValue({ ok: true, rev: 1 })
  useStore.setState({ S: clone(DEF), user: null, ready: false })
})
afterEach(() => {
  vi.clearAllTimers()
  vi.useRealTimers()
  localStorage.clear()
})

describe('rapid consecutive set logs during a pending save lose no set', () => {
  it('keeps every set on the device when several sets are logged back to back', () => {
    signedIn(activeWithSets(3))

    logSet(0)
    logSet(1)
    logSet(2)

    // Synchronous full-document writes: the last write already contains all three ticks.
    expect(doneFlags()).toEqual([true, true, true])
    expect(savedSets()).toHaveLength(3)
  })

  it('keeps every set on the device when the logs race a PUT already in flight', async () => {
    signedIn(activeWithSets(3))
    let release
    api.mockImplementationOnce(() => new Promise(r => { release = () => r({ ok: true, rev: 1 }) }))

    logSet(0)
    await vi.advanceTimersByTimeAsync(1500)   // the debounce fires -> first PUT goes out and is held
    expect(puts()).toHaveLength(1)

    // Two more logs land while that save is still pending.
    logSet(1)
    logSet(2)
    expect(doneFlags()).toEqual([true, true, true])

    release()
    await vi.advanceTimersByTimeAsync(1500)   // the re-armed debounce pushes the newer copy
    expect(doneFlags()).toEqual([true, true, true])
    expect(savedSets()).toHaveLength(3)
  })

  it('carries every set of a rapid burst in the coalesced push (debounce drops none)', async () => {
    signedIn(activeWithSets(3))

    logSet(0)
    logSet(1)
    logSet(2)
    await vi.advanceTimersByTimeAsync(1500)   // one coalesced push for the whole burst

    expect(puts()).toHaveLength(1)
    expect(puts()[0].state.active.entries[0].sets.map(s => !!s.done)).toEqual([true, true, true])
    expect(puts()[0].state.active.entries[0].sets).toHaveLength(3)
  })

  it('pushes every set logged during an in-flight save, not just the one it started with', async () => {
    signedIn(activeWithSets(3))
    let release
    api.mockImplementationOnce(() => new Promise(r => { release = () => r({ ok: true, rev: 1 }) }))

    logSet(0)
    await vi.advanceTimersByTimeAsync(1500)   // PUT #1 (held) carries set 0
    expect(puts()[0].state.active.entries[0].sets.map(s => !!s.done)).toEqual([true, false, false])

    logSet(1)
    logSet(2)                                  // logged while the save is pending
    release()
    await vi.advanceTimersByTimeAsync(1500)   // follow-up push

    expect(puts().length).toBeGreaterThanOrEqual(2)
    const last = puts()[puts().length - 1]
    expect(last.state.active.entries[0].sets.map(s => !!s.done)).toEqual([true, true, true])
  })

  it('does not drop a set row when a log lands between the debounce re-arm and its fire', async () => {
    signedIn(activeWithSets(3))

    logSet(0)
    await vi.advanceTimersByTimeAsync(700)    // debounce pending, not yet fired
    logSet(1)                                  // re-arms the debounce (clearTimeout + setTimeout)
    await vi.advanceTimersByTimeAsync(700)    // the first timer was cleared: still not fired
    expect(puts()).toHaveLength(0)
    logSet(2)
    await vi.advanceTimersByTimeAsync(1500)   // exactly one push with all three

    expect(puts()).toHaveLength(1)
    expect(doneFlags()).toEqual([true, true, true])
    expect(puts()[0].state.active.entries[0].sets).toHaveLength(3)
  })
})
