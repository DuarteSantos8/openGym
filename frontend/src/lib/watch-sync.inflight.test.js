// @vitest-environment happy-dom
// A change that is taken back while the snapshot carrying it is still on its way to the watch.
import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('./health-sync.js', () => ({ loadHealth: async () => ({ on: false }), onHealthChange: () => () => {} }))

import { startWatchSync, _setWatchPluginForTest, _resetWatchSync } from './watch-sync.ts'

beforeEach(() => { localStorage.clear(); _resetWatchSync() })

describe('a snapshot in flight', () => {
  it('does not swallow the change back to what went before it', async () => {
    vi.useFakeTimers()
    try {
      const sent = []
      let hold = null
      _setWatchPluginForTest({
        status: async () => ({ paired: true, installed: true }),
        sendSnapshot: async ({ json }) => { sent.push(JSON.parse(json).unit); if (hold) await hold; return { sent: true } },
        sendClips: async () => ({}), dropClips: async () => ({}),
        drain: async () => ({ events: [] }), ack: async () => ({}),
        addListener: async () => ({ remove () {} }),
      })
      let st = { ready: true, S: { unit: 'kg', workouts: [], routines: [], active: null } }
      const subs = []
      const useStore = { getState: () => st, subscribe: fn => { subs.push(fn); return () => {} } }
      const useUI = { getState: () => ({ timer: null }), subscribe: () => () => {} }
      const unit = u => { const prev = st; st = { ...st, S: { ...st.S, unit: u } }; subs.forEach(fn => fn(st, prev)) }
      const stop = await startWatchSync({ useStore, useUI })
      await vi.advanceTimersByTimeAsync(2000)
      expect(sent.at(-1)).toBe('kg')
      let release
      hold = new Promise(r => { release = r })
      unit('lb')
      await vi.advanceTimersByTimeAsync(2000)
      expect(sent.at(-1)).toBe('lb')
      unit('kg')
      await vi.advanceTimersByTimeAsync(2000)
      hold = null
      release()
      await vi.advanceTimersByTimeAsync(2000)
      expect(sent.at(-1)).toBe('kg')
      const n = sent.length
      await vi.advanceTimersByTimeAsync(5000)
      expect(sent).toHaveLength(n)
      stop()
    } finally { vi.useRealTimers() }
  })
})
