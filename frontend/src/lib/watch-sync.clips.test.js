// @vitest-environment happy-dom
// The workout's animations go to the watch only while its Animation switch is on: with it off the
// phone converted and sent them, and the watch decoded every frame, for nothing on screen.
import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('./health-sync.js', () => ({ loadHealth: async () => ({ on: false }), onHealthChange: () => () => {} }))

import { applyEvents, bindWatchActions, startWatchSync, _setWatchPluginForTest, _resetWatchSync } from './watch-sync.ts'
import { writeWatchPrefs } from './watch-settings.js'

beforeEach(() => { localStorage.clear(); _resetWatchSync() })

const store = initial => {
  let st = initial
  return { getState: () => st, setState: patch => { st = { ...st, ...patch } }, subscribe: () => () => {} }
}

describe('animations for the watch', () => {
  it('are not built or sent with the Animation switch off, and go when it is turned on', async () => {
    vi.useFakeTimers()
    try {
      const b = {
        status: vi.fn(async () => ({ paired: true, installed: true })),
        sendSnapshot: vi.fn(async () => ({ sent: true })),
        sendClips: vi.fn(async () => ({})),
        dropClips: vi.fn(async () => ({})),
        drain: vi.fn(async () => ({ events: [] })),
        ack: vi.fn(async () => ({})),
        listeners: {},
        addListener: vi.fn(async function (name, fn) { this.listeners[name] = fn; return { remove: () => {} } }),
      }
      _setWatchPluginForTest(b)
      writeWatchPrefs({ show: { clip: false } })
      const S = { unit: 'kg', workouts: [], routines: [], active: { id: 'w-1', start: Date.now() - 60e3, entries: [{ id: '0025', sets: [{ w: 60, r: 8, done: false }] }] } }
      const stop = await startWatchSync({ useStore: store({ ready: true, S }), useUI: store({ timer: null }) })
      await vi.runAllTimersAsync()
      expect(b.sendSnapshot).toHaveBeenCalled()
      expect(b.sendClips).not.toHaveBeenCalled()
      writeWatchPrefs({ show: { clip: true } })
      await vi.runAllTimersAsync()
      expect(b.sendClips).toHaveBeenCalledTimes(1)
      stop()
    } finally { vi.useRealTimers() }
  })

  it('go again when the watch finished a workout that runs on here: it deleted its own', async () => {
    vi.useFakeTimers()
    try {
      const order = [], listeners = {}
      _setWatchPluginForTest({
        status: async () => ({ paired: true, installed: true }), sendSnapshot: async () => ({ sent: true }),
        sendClips: async ({ wid }) => { order.push('send ' + wid) }, dropClips: async () => { order.push('drop') },
        drain: async () => ({ events: [] }), ack: async () => ({}),
        addListener: async (name, fn) => { listeners[name] = fn; return { remove: () => {} } },
      })
      const S = { unit: 'kg', workouts: [], routines: [], active: { id: 'w-1', start: Date.now() - 60e3, entries: [{ id: '0025', sets: [{ w: 60, r: 8, done: false }] }] } }
      const useStore = store({ ready: true, S })
      const stop = await startWatchSync({ useStore, useUI: store({ timer: null }) })
      const send = async () => { listeners.watchState(); await vi.runAllTimersAsync() }
      await vi.runAllTimersAsync()
      expect(order).toEqual(['send w-1'])
      // Finished on the watch, and still running here: reopened before the phone told the watch it
      // was over, or a Finish the phone did not follow.
      bindWatchActions({ setDone: vi.fn(), finish: vi.fn() })
      applyEvents([{ id: 'f1', type: 'finish', wid: 'w-1', at: Date.now() }], () => useStore.getState())
      await send()
      expect(order).toEqual(['send w-1', 'drop', 'send w-1'])
      await send()
      expect(order).toHaveLength(3)
      stop()
    } finally { vi.useRealTimers() }
  })
})
