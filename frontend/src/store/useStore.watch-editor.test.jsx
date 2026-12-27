// @vitest-environment happy-dom

/* A set logged on the watch that arrives while its workout, saved already, is open in the phone's
   editor. It was acknowledged and dropped. It waits in the queue instead, and goes into the saved
   workout once the editor closes, whichever way it closes, once. Real store, sync and editor; the
   native queue is a list that only an ack empties. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('../lib/api.js', () => ({ api: vi.fn(async () => ({})), setRemoteAuth: vi.fn() }))
vi.mock('./useUI.js', () => ({ useUI: { getState: () => ({ toast: vi.fn(), timer: null }), subscribe: () => () => {} } }))
vi.mock('../sheets.jsx', () => ({ askAddDeviceData: async () => false }))

import { DEF, useStore } from './useStore.js'
import { useUI } from './useUI.js'
import { stampWorkout } from '../lib/sync-merge.ts'
import { deleteEditedWorkout, editCompletedSession, saveWorkoutEdit } from '../lib/session-edit.js'
import { bindWatchActions, bindWatchAppActions, patchSetIn, startWatchSync, _resetWatchSync, _setWatchPluginForTest } from '../lib/watch-sync.ts'

const clone = v => JSON.parse(JSON.stringify(v))
const S = () => useStore.getState().S
const row = (sid, done) => ({ w: 60, r: 8, done, sid, ...(done ? { at: 1000 } : {}) })
const workout = () => ({ id: 'w-1', d: '2026-11-10', start: 1, end: 9000, entries: [{ id: '0025', target: { sets: 3, reps: 8 }, sets: [row('s1', true), row('s2', false)] }] })
const tick = (id, over = {}) => ({ id, type: 'setDone', wid: 'w-1', exId: '0025', entryIdx: 0, setIdx: 1, sid: 's2', w: 62.5, r: 6, at: 5000, ...over })
const doneRows = () => S().workouts[0].entries[0].sets.filter(s => s.done)
const settle = () => new Promise(r => setTimeout(r, 30))

let queue, listeners, stop, setDone, finish, discard
const send = async (...evs) => { queue.push(...evs); listeners.watchEvent?.(); await settle() }

beforeEach(async () => {
  localStorage.clear()
  _resetWatchSync()
  queue = []; listeners = {}
  const plugin = {
    drain: async () => ({ events: clone(queue) }),
    ack: async ({ ids }) => { queue = queue.filter(e => !ids.includes(e.id)) },
    addListener: async (name, fn) => { listeners[name] = fn; return { remove () {} } },
    status: async () => ({ supported: true, paired: true, installed: true }), send: async () => ({}), sendSnapshot: async () => ({}), openOnWatch: async () => ({}),
  }
  useStore.setState({ S: { ...clone(DEF), unit: 'kg', workouts: [workout()] }, user: null, ready: true })
  _setWatchPluginForTest(plugin, () => useStore.getState())
  stop = await startWatchSync({ useStore, useUI })
  bindWatchAppActions({ start: vi.fn(), openWorkout: vi.fn(), patchSet: (where, fields, opts = {}) => useStore.getState().update(s => { patchSetIn(s, where, fields, stampWorkout, opts) }),
    edit: fn => { let ok = false; useStore.getState().update(s => { ok = !!fn(s) }); return ok } })
  setDone = vi.fn(); finish = vi.fn(); discard = vi.fn()
  bindWatchActions({ setDone, finish, discard, idleKept: vi.fn() })
  await settle()
})
afterEach(() => { stop?.(); _resetWatchSync(); localStorage.clear(); useStore.setState({ S: clone(DEF), user: null, ready: false }) })

describe('a late set from the watch while its saved workout is open in the editor', () => {
  const open = () => useStore.getState().update(s => { editCompletedSession(s, 'w-1') })

  it('waits, unacknowledged, and is not written into the draft', async () => {
    open()
    await send(tick('e1'), { id: 'h1', type: 'setHr', wid: 'w-1', exId: '0025', entryIdx: 0, setIdx: 1, sid: 's2', hr: { avg: 120, max: 131 } })
    expect(queue.map(e => e.id)).toEqual(['e1', 'h1'])
    expect(setDone).not.toHaveBeenCalled()
    expect(S().active.entries[0].sets[1].done).toBe(false)
  })

  it('closed without Save: it reaches the saved workout, once', async () => {
    open()
    await send(tick('e1'))
    useStore.getState().update(s => { s.active = null })
    await settle()
    expect(queue).toEqual([])
    expect(doneRows()).toHaveLength(2)
    expect(doneRows()[1]).toMatchObject({ w: 62.5, r: 6, at: 5000 })
    // the watch sends it again, not having heard yet
    await send(tick('e1'))
    expect(doneRows()).toHaveLength(2)
  })

  it('closed with Save: beside the edit, once, whether the draft kept its row or took it out', async () => {
    for (const cut of [false, true]) {
      useStore.setState({ S: { ...S(), active: null, workouts: [workout()] } })
      open()
      await send(tick('e' + cut))
      useStore.getState().update(s => { s.active.entries[0].sets[0].w = 70; if (cut) s.active.entries[0].sets.pop() })
      useStore.getState().update(s => { saveWorkoutEdit(s) })
      await settle()
      expect(queue).toEqual([])
      expect(doneRows().map(s => s.w)).toEqual([70, 62.5])
    }
  })

  it('the same set ticked in the editor meanwhile: one set, the later change', async () => {
    open()
    await send(tick('e1'))
    useStore.getState().update(s => { Object.assign(s.active.entries[0].sets[1], { done: true, w: 65, at: 6000 }) })
    useStore.getState().update(s => { saveWorkoutEdit(s) })
    await settle()
    expect(queue).toEqual([])
    expect(doneRows().map(s => s.w)).toEqual([60, 65])
  })

  it('the workout deleted from the editor: the set goes with it and does not wait for ever', async () => {
    open()
    await send(tick('e1'))
    useStore.getState().update(s => { deleteEditedWorkout(s) })
    await settle()
    expect(queue).toEqual([])
    expect(S().workouts).toEqual([])
  })

  it('a set for another workout does not wait behind it, and a late Finish ends nothing', async () => {
    useStore.setState({ S: { ...S(), workouts: [workout(), { ...workout(), id: 'w-2' }] } })
    open()
    await send(tick('e1'), tick('e2', { wid: 'w-2' }), { id: 'f1', type: 'finish', wid: 'w-1', at: 8000 }, { id: 'd1', type: 'discard', wid: 'w-1', at: 8000 })
    expect(queue.map(e => e.id)).toEqual(['e1'])
    expect(S().workouts[1].entries[0].sets[1]).toMatchObject({ w: 62.5, done: true })
    expect(finish).not.toHaveBeenCalled()
    expect(discard).not.toHaveBeenCalled()
  })
})

describe('a note from the watch while its saved workout is open in the editor', () => {
  const open = () => useStore.getState().update(s => { editCompletedSession(s, 'w-1') })
  const note = (id, text, was = '', over = {}) => ({ id, type: 'workoutNote', wid: 'w-1', note: text, was, at: 5000, ...over })
  const close = () => useStore.getState().update(s => { s.active = null })
  const save = () => useStore.getState().update(s => { saveWorkoutEdit(s) })
  const withNote = text => useStore.setState({ S: { ...S(), workouts: [{ ...workout(), note: text }] } })

  it('waits, unacknowledged, and is not written into the draft', async () => {
    open()
    await send(note('n1', 'tight'))
    expect(queue.map(e => e.id)).toEqual(['n1'])
    expect(S().active.note).toBeUndefined()
  })

  it('reaches the saved workout once, however the editor closes, stamped for the sync', async () => {
    for (const [i, shut] of [close, () => { useStore.getState().update(s => { s.active.entries[0].sets[0].w = 70 }); save() }].entries()) {
      useStore.setState({ S: { ...S(), active: null, workouts: [workout()] } })
      open()
      await send(note('a' + i, 'tight'), note('b' + i, 'tight, left', 'tight'))
      shut()
      await settle()
      expect(queue).toEqual([])
      expect(S().workouts[0].note).toBe('tight, left')
      expect(S().workouts[0]._ts).toBeGreaterThan(0)
      // changed on the phone since, and the watch sends its notes again
      useStore.getState().update(s => { delete s.workouts[0].note })
      await send(note('a' + i, 'tight'), note('b' + i, 'tight, left', 'tight'))
      expect(queue).toEqual([])
      expect(S().workouts[0].note).toBeUndefined()
    }
  })

  it('a note typed in the editor and saved stays', async () => {
    open()
    await send(note('n1', 'tight'))
    useStore.getState().update(s => { s.active.note = 'typed here' })
    save()
    await settle()
    expect(queue).toEqual([])
    expect(S().workouts[0].note).toBe('typed here')
  })

  it('a note the workout already had is only replaced when the watch had seen it', async () => {
    withNote('from the phone')
    open()
    await send(note('n1', 'blind'), note('n2', 'from the phone, and more', 'from the phone'))
    close()
    await settle()
    expect(S().workouts[0].note).toBe('from the phone, and more')
  })

  it('the workout deleted from the editor: nothing waits for ever', async () => {
    open()
    await send(note('n1', 'tight'))
    useStore.getState().update(s => { deleteEditedWorkout(s) })
    await settle()
    expect(queue).toEqual([])
    expect(S().workouts).toEqual([])
  })

  it('a note that comes after the workout was saved, with no editor open, goes into it too', async () => {
    await send(note('n1', 'tight'))
    expect(queue).toEqual([])
    expect(S().workouts[0].note).toBe('tight')
  })
})
