// @vitest-environment happy-dom
// Settings → Workout → "Unticking a set stops its rest" (#2325): a set ticked by accident takes
// the rest it started with it, and ticking it again rests as the first time. Off by default.
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import Workout, { editFromWatch } from './Workout.jsx'
import { DEF, useStore } from '../store/useStore.js'
import { useUI } from '../store/useUI.js'
import { api } from '../lib/api.js'
import { applyEvents, bindWatchAppActions, ensureWatchSet, startWatchSync, _resetWatchSync, _setWatchPluginForTest } from '../lib/watch-sync.ts'

vi.mock('../lib/sound.js', () => ({ prepareAudio: vi.fn(), beep: vi.fn(), vibrate: vi.fn(), alertBuzz: vi.fn(), unlock: vi.fn(), chime: vi.fn() }))
vi.mock('../lib/api.js', () => ({ api: vi.fn(() => Promise.resolve({})) }))
// What the watch does to this screen, without a watch: the actions the screen hands to it.
let watch
vi.mock('../lib/watch-sync.ts', async importOriginal => {
  const real = await importOriginal()
  return { ...real, bindWatchActions: a => { watch = a; return real.bindWatchActions(a) } }
})

globalThis.IS_REACT_ACT_ENVIRONMENT = true
const T0 = new Date('2026-12-28T10:00:00Z').getTime()
const reps = (n, target = {}, extra = {}) => ({
  target: { sets: n, reps: 5, ...target }, sets: Array.from({ length: n }, () => ({ w: 20, r: 5, done: false })), ...extra,
})
let root, host

function mount(entries, set = {}) {
  const S = structuredClone(DEF)
  Object.assign(S, { restSec: 90, workoutView: 'list', untickStopsRest: true }, set)
  S.active = { id: 'w1', d: '2026-12-28', start: T0, routineId: null, name: 'Test', bw: null, cur: 0, entries }
  useStore.setState({ S, user: null })
  host = document.body.appendChild(document.createElement('div'))
  root = createRoot(host)
  act(() => root.render(<MemoryRouter><Workout /></MemoryRouter>))
}
const tick = n => act(() => host.querySelectorAll('[role="checkbox"]')[n].click())
const later = sec => act(() => { vi.advanceTimersByTime(sec * 1000) })
const timer = () => useUI.getState().timer
const doneOf = idx => useStore.getState().S.active.entries[idx].sets.map(s => !!s.done)

beforeEach(() => {
  vi.useFakeTimers()
  vi.setSystemTime(T0)
  localStorage.clear()
  useUI.getState().stopRest()
  useUI.setState({ sheets: [], toastMsg: '', timer: null, work: null })
})
afterEach(() => {
  act(() => root.unmount())
  host.remove()
  useUI.getState().stopRest()
  vi.clearAllTimers()
  vi.useRealTimers()
})

it('is off by default: the rest keeps counting', () => {
  expect(DEF.untickStopsRest).toBe(false)
  mount([{ id: '0025', ...reps(3) }], { untickStopsRest: DEF.untickStopsRest })
  tick(0)
  later(10)
  tick(0)
  expect(doneOf(0)).toEqual([false, false, false])
  expect(timer()).toMatchObject({ left: 80, forIdx: 0, forSet: 0 })
})

it('stops the rest of the set that is unticked, and ticking it again starts a fresh one', () => {
  mount([{ id: '0025', ...reps(3) }])
  tick(0)
  later(10)
  expect(timer()).toMatchObject({ left: 80, forSet: 0 })
  tick(0)
  expect(timer()).toBeNull()
  later(5)
  tick(0)
  expect(timer()).toMatchObject({ left: 90, total: 90, forIdx: 0, forSet: 0 })
})

it('calls off the notification booked for its end', () => {
  mount([{ id: '0025', ...reps(3) }])
  act(() => useStore.setState({ user: { id: 'u1' } }))
  tick(0)
  api.mockClear()
  tick(0)
  expect(api.mock.calls.some(([path]) => /cancel/.test(path))).toBe(true)
})

it('leaves the rest alone when another set is unticked, in this exercise or the next', () => {
  mount([{ id: '0025', ...reps(3) }, { id: '0043', ...reps(2) }])
  tick(0)
  tick(3)
  tick(1)
  later(10)
  expect(timer()).toMatchObject({ left: 80, forIdx: 0, forSet: 1 })
  tick(0)
  tick(3)
  expect(doneOf(0)).toEqual([false, true, false])
  expect(doneOf(1)).toEqual([false, false])
  expect(timer()).toMatchObject({ left: 80, forIdx: 0, forSet: 1 })
})

it('stops a paused rest and one that only shows Ready too', () => {
  mount([{ id: '0025', ...reps(3) }])
  tick(0)
  act(() => useUI.getState().pauseRest())
  tick(0)
  expect(timer()).toBeNull()
  tick(0)
  later(95)
  expect(timer()?.ready).toBe(true)
  tick(0)
  expect(timer()).toBeNull()
})

it('gives a superset member its short gap again, not nothing', () => {
  mount([{ id: '0025', ...reps(2, { sgGap: 20 }), sg: 'a' }, { id: '0043', ...reps(2, { sgGap: 20 }), sg: 'a' }])
  tick(0)
  expect(timer()).toMatchObject({ total: 20 })
  tick(0)
  expect(timer()).toBeNull()
  tick(0)
  expect(timer()).toMatchObject({ total: 20, forIdx: 0, forSet: 0 })
})

it('stops the break between sides when that side is unticked', () => {
  const side = () => ({ w: 20, r: 5, done: false })
  mount([{ id: '0410', target: { sets: 2, reps: 10, side: true, sideRestSec: 20 }, sets: [0, 1].map(() => ({ w: 20, r: 10, done: false, sides: { L: side(), R: side() } })) }])
  tick(0)
  expect(timer()).toMatchObject({ total: 20, kind: 'switch', forSet: 0 })
  tick(0)
  expect(timer()).toBeNull()
  tick(0)
  expect(timer()).toMatchObject({ total: 20, kind: 'switch' })
})

it('counts a timed left and right pair as one set', () => {
  mount([{ id: '0025', target: { sets: 2, mode: 'time', sec: 30, side: true }, sets: ['L', 'R', 'L', 'R'].map(s => ({ sec: 30, done: false, side: s })) }])
  tick(0)
  tick(1)
  expect(timer()).toMatchObject({ total: 90, forSet: 1 })
  tick(0)
  expect(timer()).toBeNull()
})

it('keeps the rest with its set when a warm-up is added above it', () => {
  mount([{ id: '0025', ...reps(3) }], { wc: { ...DEF.wc, setShortcuts: true } })
  tick(0)
  tick(1)
  expect(timer()).toMatchObject({ forSet: 1 })
  act(() => [...host.querySelectorAll('button')].find(b => b.textContent.trim() === 'Add warm-up set').click())
  expect(doneOf(0)).toEqual([false, true, true, false])
  expect(timer()).toMatchObject({ forIdx: 0, forSet: 2 })
  tick(1)
  expect(timer()).toMatchObject({ forSet: 2 })
  tick(2)
  expect(timer()).toBeNull()
})

it('gives the gap again after an earlier set was unticked too', () => {
  mount([{ id: '0025', ...reps(3, { sgGap: 20 }), sg: 'a' }, { id: '0043', ...reps(3, { sgGap: 20 }), sg: 'a' }])
  tick(0)
  tick(1)
  expect(timer()).toMatchObject({ total: 20, forIdx: 0, forSet: 1 })
  tick(1)
  expect(timer()).toBeNull()
  tick(0)
  expect(doneOf(0)).toEqual([false, false, false])
  tick(1)
  expect(timer()).toMatchObject({ total: 20, forIdx: 0, forSet: 1 })
})

it('keeps the rest with its set when a set becomes a warm-up, and back', () => {
  mount([{ id: '0025', ...reps(3) }])
  const pick = (row, label) => {
    act(() => host.querySelectorAll('button.n')[row].click())
    const { sections } = useUI.getState().sheets.at(-1).render(() => {}).props
    const items = sections.flatMap(x => [...(x.items || []), ...(x.more || []).flatMap(m => m.items)])
    act(() => items.find(it => it && it.label === label).onClick())
    act(() => useUI.setState({ sheets: [] }))
  }
  tick(0)
  tick(1)
  expect(timer()).toMatchObject({ forSet: 1 })
  // The set that is resting goes to the top, and its rest with it.
  pick(1, 'Make it a warm-up set')
  expect(timer()).toMatchObject({ forIdx: 0, forSet: 0 })
  // Another set goes up past it, then back: each time the rest stays with the set that started it.
  pick(2, 'Make it a warm-up set')
  expect(doneOf(0)).toEqual([true, false, true])
  expect(timer()).toMatchObject({ forSet: 0 })
  pick(0, 'Count it as a working set')
  expect(doneOf(0)).toEqual([false, true, true])
  expect(timer()).toMatchObject({ forSet: 1 })
  tick(2)
  expect(timer()).toMatchObject({ forSet: 1 })
  tick(1)
  expect(timer()).toBeNull()
})

it('knows the set of a rest the watch started for a set already ticked here', () => {
  mount([{ id: '0025', ...reps(3) }, { id: '0043', ...reps(2) }])
  tick(3)
  act(() => useUI.getState().stopRest())
  later(5)
  act(() => watch.setDone(1, 0, { at: Date.now(), restEnd: Date.now() + 60_000 }))
  expect(timer()).toMatchObject({ left: 60, forIdx: 1, forSet: 0 })
  tick(3)
  expect(timer()).toBeNull()
})

it('gives a rest that only shows Ready to the set the watch ticks next', () => {
  mount([{ id: '0025', ...reps(3) }])
  tick(0)
  tick(1)
  later(95)
  expect(timer()).toMatchObject({ ready: true, forSet: 1 })
  act(() => watch.setDone(0, 0, { at: Date.now(), restEnd: Date.now() + 60_000 }))
  expect(timer()).toMatchObject({ left: 60, forIdx: 0, forSet: 0 })
  tick(1)
  expect(timer()).toMatchObject({ forSet: 0 })
  tick(0)
  expect(timer()).toBeNull()
})

// A linked watch: its events reach the workout as in the app (App.jsx).
async function withWatch(run) {
  // The tests before this one leave the time of their last rest, which is later than this one's tick.
  _resetWatchSync()
  _setWatchPluginForTest({
    status: async () => ({ paired: true, installed: true }), sendSnapshot: async () => ({ sent: true }), sendClips: async () => ({}),
    drain: async () => ({ events: [] }), ack: async () => ({}), addListener: async () => ({ remove() {} }),
  })
  let stop
  await act(async () => { stop = await startWatchSync({ useStore, useUI }) })
  const unbind = bindWatchAppActions({
    ensureSet: (where, fields) => useStore.getState().update(s => { ensureWatchSet(s, where, () => null, fields) }),
    edit: editFromWatch,
  })
  try { run(ev => act(() => { applyEvents([{ wid: 'w1', at: Date.now(), ...ev }], useStore.getState) })) } finally {
    unbind()
    stop?.()
    _resetWatchSync()
    _setWatchPluginForTest(null)
  }
}
const withIds = (e, ids) => ({ ...e, sets: e.sets.map((s, i) => ({ ...s, sid: ids[i] })) })

it('knows the set of a rest the watch started for a row taken out here', () => withWatch(send => {
  mount([{ id: '0025', ...reps(3) }, { id: '0043', ...reps(2) }])
  later(5)
  send({ id: 'e1', type: 'setDone', exId: '0043', entryIdx: 1, setIdx: 2, sid: 'gone', w: 20, r: 5, restEnd: Date.now() + 60_000 })
  expect(doneOf(1)).toEqual([false, false, true])
  expect(timer()).toMatchObject({ left: 60, forIdx: 1, forSet: 2 })
  tick(5)
  expect(doneOf(1)).toEqual([false, false, false])
  expect(timer()).toBeNull()
}))

it('gives a rest that is running to the set the watch started a new one for', () => {
  mount([{ id: '0025', ...reps(3) }, { id: '0043', ...reps(2) }])
  tick(3)
  later(5)
  tick(0)
  later(5)
  act(() => watch.setDone(1, 0, { at: Date.now(), restEnd: Date.now() + 60_000 }))
  expect(timer()).toMatchObject({ left: 60, forIdx: 1, forSet: 0 })
  tick(0)
  expect(timer()).toMatchObject({ left: 60, forIdx: 1, forSet: 0 })
  tick(3)
  expect(timer()).toBeNull()
})

it('keeps the rest with its set when the watch takes out or adds a set above it', () => withWatch(send => {
  mount([{ id: '0025', ...withIds(reps(4), ['a', 'b', 'c', 'd']) }])
  tick(1)
  tick(2)
  later(5)
  send({ id: 'e1', type: 'removeSet', sid: 'a' })
  expect(doneOf(0)).toEqual([true, true, false])
  expect(timer()).toMatchObject({ forIdx: 0, forSet: 1 })
  send({ id: 'e2', type: 'addSet', sid: 'n', exId: '0025', entryIdx: 0, after: 'b' })
  expect(doneOf(0)).toEqual([true, false, true, false])
  expect(timer()).toMatchObject({ forIdx: 0, forSet: 2 })
  tick(0)
  expect(timer()).toMatchObject({ forSet: 2 })
  tick(2)
  expect(timer()).toBeNull()
}))

it('stops the hold of a set the watch takes out, and leaves the next set alone', () => withWatch(send => {
  mount([{ id: '0025', target: { sets: 3, mode: 'time', sec: 30 }, sets: ['a', 'b', 'c'].map(sid => ({ sec: 30, done: false, sid })) }])
  act(() => host.querySelectorAll('.setgo')[0].click())
  expect(useUI.getState().work).toMatchObject({ owner: { idx: 0, i: 0 } })
  later(5)
  send({ id: 'e1', type: 'removeSet', sid: 'a' })
  expect(useUI.getState().work).toBeNull()
  later(60)
  expect(useStore.getState().S.active.entries[0].sets).toMatchObject([{ sid: 'b', sec: 30, done: false }, { sid: 'c', sec: 30, done: false }])
  expect(timer()).toBeNull()
}))

it('keeps the hold with its set when the watch takes out a set above it', () => withWatch(send => {
  mount([{ id: '0025', target: { sets: 3, mode: 'time', sec: 30 }, sets: ['a', 'b', 'c'].map(sid => ({ sec: 30, done: false, sid })) }])
  act(() => host.querySelectorAll('.setgo')[1].click())
  expect(useUI.getState().work).toMatchObject({ owner: { idx: 0, i: 1 } })
  later(5)
  send({ id: 'e1', type: 'removeSet', sid: 'a' })
  expect(useUI.getState().work).toMatchObject({ owner: { idx: 0, i: 0 } })
  later(30)
  expect(doneOf(0)).toEqual([true, false])
  expect(timer()).toMatchObject({ forIdx: 0, forSet: 0 })
}))

it('stops the rest of a set the watch takes out', () => withWatch(send => {
  // With the setting off the rest outlives the untick, and an open set can go from the wrist.
  mount([{ id: '0025', ...withIds(reps(3), ['a', 'b', 'c']) }], { untickStopsRest: false })
  tick(0)
  later(5)
  tick(0)
  expect(timer()).toMatchObject({ forIdx: 0, forSet: 0 })
  send({ id: 'e1', type: 'removeSet', sid: 'a' })
  expect(doneOf(0)).toEqual([false, false])
  expect(timer()).toBeNull()
}))

it('keeps a stopped rest stopped when an older change of it arrives after the set was taken out', () => withWatch(send => {
  mount([{ id: '0025', ...withIds(reps(3), ['a', 'b', 'c']) }], { untickStopsRest: false })
  tick(0)
  later(5)
  tick(0)
  later(5)
  const before = Date.now()
  later(5)
  send({ id: 'e1', type: 'removeSet', sid: 'a' })
  expect(timer()).toBeNull()
  send({ id: 'e2', type: 'rest', at: before, endsAt: Date.now() + 60_000 })
  expect(timer()).toBeNull()
  // A newer one is a rest of its own.
  later(1)
  send({ id: 'e3', type: 'rest', endsAt: Date.now() + 60_000 })
  expect(timer()).toMatchObject({ left: 60 })
}))

it('keeps the rest with its set when the rows have no id yet', () => {
  mount([{ id: '0025', ...withIds(reps(4), ['a']) }])
  tick(1)
  tick(2)
  act(() => { editFromWatch(s => { s.active.entries[0].sets.splice(0, 1); return true }) })
  expect(doneOf(0)).toEqual([true, true, false])
  expect(timer()).toMatchObject({ forIdx: 0, forSet: 1 })
  tick(0)
  expect(timer()).toMatchObject({ forSet: 1 })
  tick(1)
  expect(timer()).toBeNull()
})

const removeLast = () => act(() => [...host.querySelectorAll('button')].find(b => b.textContent.trim() === 'Remove set').click())

it('stops the rest of the last set when Remove set takes it out, and no other', () => {
  mount([{ id: '0025', ...reps(4) }], { wc: { ...DEF.wc, setShortcuts: true } })
  tick(0)
  removeLast()
  expect(doneOf(0)).toEqual([true, false, false])
  expect(timer()).toMatchObject({ forIdx: 0, forSet: 0 })
  tick(2)
  expect(timer()).toMatchObject({ forIdx: 0, forSet: 2 })
  removeLast()
  expect(doneOf(0)).toEqual([true, false])
  expect(timer()).toBeNull()
})

it('stops the hold of the last set when Remove set takes it out', () => {
  mount([{ id: '0025', target: { sets: 2, mode: 'time', sec: 30 }, sets: [0, 1].map(() => ({ sec: 30, done: false })) }], { wc: { ...DEF.wc, setShortcuts: true } })
  act(() => host.querySelectorAll('.setgo')[1].click())
  expect(useUI.getState().work).toMatchObject({ owner: { idx: 0, i: 1 } })
  later(5)
  removeLast()
  expect(useUI.getState().work).toBeNull()
  later(60)
  expect(useStore.getState().S.active.entries[0].sets).toMatchObject([{ sec: 30, done: false }])
})
