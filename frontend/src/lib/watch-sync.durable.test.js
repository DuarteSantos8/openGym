// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  files: new Map(),
  failRead: new Set(),
  failWrite: new Set(),
  onWrite: null,
}))

vi.mock('./mobile.js', () => ({
  MOBILE: true,
  nativePlatform: async () => 'android',
  readJsonFileResult: async (name) => {
    if (mocks.failRead.has(name)) return { status: 'error', data: null, error: new Error('read failed') }
    if (!mocks.files.has(name)) return { status: 'missing', data: null }
    try {
      return { status: 'ok', data: JSON.parse(mocks.files.get(name)) }
    } catch (e) {
      return { status: 'error', data: null, error: e }
    }
  },
  writeJsonFile: async (name, data) => {
    if (mocks.onWrite) await mocks.onWrite(name, data)
    if (mocks.failWrite.has(name)) return false
    mocks.files.set(name, JSON.stringify(data))
    return true
  },
}))

import {
  ackedIds,
  applyEventsAsync,
  bindWatchActions,
  bindWatchAppActions,
  buildSnapshot,
  drainWatchEvents,
  notePhoneEdit,
  phoneWorkedAt,
  watchClaimed,
  _resetWatchSync,
  _setWatchPluginForTest,
} from './watch-sync.ts'
import { addWeighIn, dayOf, readingsOf, timeOf } from './weigh-ins.js'
import { writeWatchPrefs } from './watch-settings.js'

beforeEach(() => {
  localStorage.clear()
  mocks.files.clear()
  mocks.failRead.clear()
  mocks.failWrite.clear()
  mocks.onWrite = null
  _resetWatchSync()
})

afterEach(() => {
  _resetWatchSync()
  vi.useRealTimers()
})

describe('watch-sync mobile durability and verified provenance', () => {
  it('confirms accepted finish via opengym-watch-finishes.json when localStorage refuses writes and authorizes delayed HR after restart', async () => {
    const T = 1_700_000_000_000
    const origSetItem = localStorage.setItem.bind(localStorage)
    const setItemSpy = vi.spyOn(localStorage, 'setItem').mockImplementation((k, v) => {
      if (k === 'gym_watch_accepted_finishes') throw new Error('quota exceeded')
      return origSetItem(k, v)
    })
    try {
      let S = {
        unit: 'kg',
        active: { id: 'w-file', start: T, entries: [{ id: '0025', sets: [{ done: true, at: T + 30e3 }] }] },
        workouts: [],
      }
      const finishSpy = vi.fn(() => {
        S = { ...S, active: null, workouts: [{ id: 'w-file', start: T, end: T + 60e3, entries: [] }] }
        return true
      })
      const workoutHr = vi.fn()
      const edit = fn => {
        const next = JSON.parse(JSON.stringify(S))
        const ok = !!fn(next)
        if (ok) S = next
        return ok
      }
      bindWatchAppActions({ start: vi.fn(), patchSet: vi.fn(), workoutHr, edit })
      bindWatchActions({ setDone: vi.fn(), finish: finishSpy })

      const finEv = { id: 'fin-file', type: 'finish', wid: 'w-file', at: T + 60e3 }
      expect(await applyEventsAsync([finEv], () => ({ S }), T + 60e3)).toEqual(['fin-file'])
      expect(finishSpy).toHaveBeenCalledTimes(1)
      expect(JSON.parse(mocks.files.get('opengym-watch-finishes.json')).accepted).toEqual([['fin-file', 'w-file']])

      // Restart: clear in-memory caches and localStorage, keeping only the durable decision file.
      // Also strip watchFinishIds from S to prove authorization comes from opengym-watch-finishes.json.
      _resetWatchSync()
      localStorage.clear()
      S = { unit: 'kg', active: null, workouts: [{ id: 'w-file', start: T, end: T + 60e3, entries: [] }] }
      const workoutHrLate = vi.fn()
      bindWatchAppActions({ start: vi.fn(), patchSet: vi.fn(), workoutHr: workoutHrLate, edit })
      const hrEv = { id: 'whr-file-late', type: 'workoutHr', _src: 'wear', wid: 'w-file', finishId: 'fin-file', at: T + 60e3, hr: { avg: 142, max: 162, n: 1 }, samples: [[T + 15e3, 142]] }
      expect(await applyEventsAsync([hrEv], () => ({ S }), T + 120e3)).toEqual(['whr-file-late'])
      expect(workoutHrLate).toHaveBeenCalledTimes(1)
    } finally {
      setItemSpy.mockRestore()
    }
  })

  it('keeps finish unacknowledged when both localStorage and opengym-watch-finishes.json fail even if edit updates RAM', async () => {
    const T = 1_700_000_000_000
    const origSetItem = localStorage.setItem.bind(localStorage)
    const setItemSpy = vi.spyOn(localStorage, 'setItem').mockImplementation((k, v) => {
      if (k === 'gym_watch_accepted_finishes') throw new Error('quota exceeded')
      return origSetItem(k, v)
    })
    mocks.failWrite.add('opengym-watch-finishes.json')
    try {
      let S = {
        unit: 'kg',
        active: { id: 'w-both-fail', start: T, entries: [{ id: '0025', sets: [{ done: true, at: T + 30e3 }] }] },
        workouts: [],
      }
      const finishSpy = vi.fn(() => {
        S = { ...S, active: null, workouts: [{ id: 'w-both-fail', start: T, end: T + 60e3, entries: [] }] }
        return true
      })
      const workoutHr = vi.fn()
      const edit = fn => {
        const next = JSON.parse(JSON.stringify(S))
        const ok = !!fn(next)
        if (ok) S = next
        return ok
      }
      bindWatchAppActions({ start: vi.fn(), patchSet: vi.fn(), workoutHr, edit })
      bindWatchActions({ setDone: vi.fn(), finish: finishSpy })

      const finEv = { id: 'fin-both', type: 'finish', wid: 'w-both-fail', at: T + 60e3 }
      const hrEv = { id: 'whr-both', type: 'workoutHr', _src: 'wear', wid: 'w-both-fail', finishId: 'fin-both', at: T + 60e3, samples: [[T + 10e3, 140]] }
      expect(await applyEventsAsync([hrEv, finEv], () => ({ S }), T + 60e3)).toEqual([])
      expect(finishSpy).toHaveBeenCalledTimes(1)
      expect(workoutHr).not.toHaveBeenCalled()
      expect(S.workouts[0].watchFinishIds).toEqual(['fin-both'])
    } finally {
      setItemSpy.mockRestore()
    }
  })

  it('keeps >48h finish-linked HR pending with backoff when opengym-watch-finishes.json cannot be read, without blocking unrelated events', async () => {
    const T = 1_700_000_000_000
    vi.useFakeTimers({ now: T + 60e3 + 49 * 3600e3 })
    mocks.files.set('opengym-watch-finishes.json', JSON.stringify({ accepted: [['fin-unreadable', 'w-unread']], rejected: [] }))
    mocks.failRead.add('opengym-watch-finishes.json')
    const S = {
      unit: 'kg',
      active: null,
      workouts: [{ id: 'w-unread', start: T, end: T + 60e3, entries: [] }],
    }
    const workoutHr = vi.fn()
    const weighIn = vi.fn()
    bindWatchAppActions({ start: vi.fn(), patchSet: vi.fn(), workoutHr, weighIn })

    const hrEv = { id: 'whr-unread', type: 'workoutHr', _src: 'wear', wid: 'w-unread', finishId: 'fin-unreadable', at: T + 60e3, hr: { avg: 140, max: 160, n: 1 }, samples: [[T + 10e3, 140]] }
    const bwEv = { id: 'bw-unread-ok', type: 'weighIn', w: 80, at: T + 61e3 }
    expect(await applyEventsAsync([hrEv, bwEv], () => ({ S }), Date.now())).toEqual(['bw-unread-ok'])
    expect(weighIn).toHaveBeenCalledTimes(1)
    expect(workoutHr).not.toHaveBeenCalled()
    expect(ackedIds()).toEqual(['bw-unread-ok'])

    // Recover decision file readability and advance past retry backoff: HR loads and saves.
    mocks.failRead.delete('opengym-watch-finishes.json')
    await vi.advanceTimersByTimeAsync(2000)
    expect(await applyEventsAsync([hrEv], () => ({ S }), Date.now())).toEqual(['whr-unread'])
    expect(workoutHr).toHaveBeenCalledTimes(1)
    expect(workoutHr).toHaveBeenCalledWith(expect.objectContaining({ wid: 'w-unread' }))
  })

  it('clears applyingWatch during async finish persistence waits so phone edits still record notePhoneEdit', async () => {
    const T = 1_700_000_000_000
    const editAt = T + 120e3

    // 1. Delayed finish for saved workout A while workout B is active (!saveWorkout).
    let S = {
      unit: 'kg',
      active: { id: 'w-B', start: T + 90e3, entries: [{ id: '0025', sets: [{ done: true, at: T + 100e3 }] }] },
      workouts: [{ id: 'w-A', start: T, end: T + 60e3, entries: [] }],
    }
    let release1
    const wait1 = new Promise(res => { release1 = res })
    mocks.onWrite = async () => {
      notePhoneEdit('w-B', editAt)
      await wait1
    }
    bindWatchAppActions({ start: vi.fn(), patchSet: vi.fn(), workoutHr: vi.fn(), edit: fn => { const n = JSON.parse(JSON.stringify(S)); const ok = !!fn(n); if (ok) S = n; return ok } })
    const p1 = applyEventsAsync([{ id: 'fin-saved-A', type: 'finish', wid: 'w-A', at: T + 60e3 }], () => ({ S }), editAt)
    release1()
    expect(await p1).toEqual(['fin-saved-A'])
    expect(phoneWorkedAt(S.active)).toBe(editAt)

    // 2. Active finish returning true (saveWorkout: true, accepted branch).
    _resetWatchSync()
    let S2 = {
      unit: 'kg',
      active: { id: 'w-acc', start: T, entries: [{ id: '0025', sets: [{ done: true, at: T + 30e3 }] }] },
      workouts: [],
    }
    const editAt2 = T + 150e3
    mocks.onWrite = async () => {
      notePhoneEdit('w-new', editAt2)
    }
    bindWatchAppActions({ start: vi.fn(), patchSet: vi.fn(), workoutHr: vi.fn(), edit: fn => { const n = JSON.parse(JSON.stringify(S2)); const ok = !!fn(n); if (ok) S2 = n; return ok } })
    bindWatchActions({
      setDone: vi.fn(),
      finish: () => {
        S2 = { unit: 'kg', active: { id: 'w-new', start: T + 130e3, entries: [] }, workouts: [{ id: 'w-acc', start: T, end: T + 60e3, entries: [] }] }
        return true
      },
    })
    expect(await applyEventsAsync([{ id: 'fin-acc', type: 'finish', wid: 'w-acc', at: T + 60e3 }], () => ({ S: S2 }), editAt2)).toEqual(['fin-acc'])
    expect(phoneWorkedAt(S2.active)).toBe(editAt2)

    // 3. Active finish returning false (saveWorkout: true, rejected branch).
    _resetWatchSync()
    const S3 = {
      unit: 'kg',
      active: { id: 'w-rej', start: T, entries: [{ id: '0025', sets: [{ done: true, at: T + 30e3 }] }] },
      workouts: [],
    }
    const editAt3 = T + 180e3
    mocks.onWrite = async () => {
      notePhoneEdit('w-rej', editAt3)
    }
    bindWatchAppActions({ start: vi.fn(), patchSet: vi.fn(), workoutHr: vi.fn() })
    bindWatchActions({ setDone: vi.fn(), finish: () => false })
    expect(await applyEventsAsync([{ id: 'fin-rej', type: 'finish', wid: 'w-rej', at: T + 60e3 }], () => ({ S: S3 }), editAt3)).toEqual(['fin-rej'])
    expect(phoneWorkedAt(S3.active)).toBe(editAt3)
  })

  it('requires verified wear provenance for workoutHr on mobile without claiming from untrusted sources', async () => {
    const T = 1_700_000_000_000
    const S = {
      unit: 'kg',
      active: null,
      workouts: [{ id: 'w-src', start: T, end: T + 60e3, entries: [] }],
    }
    const workoutHr = vi.fn()
    bindWatchAppActions({ start: vi.fn(), patchSet: vi.fn(), workoutHr })

    for (const badSrc of ['garmin', 'zepp', 'watch', 'notification', 'relay']) {
      const ev = {
        id: `whr-bad-${badSrc}`,
        type: 'workoutHr',
        _src: badSrc,
        wid: 'w-src',
        at: T + 60e3,
        hr: { avg: 150, max: 170, n: 1 },
        samples: [[T + 10e3, 150]],
      }
      expect(await applyEventsAsync([ev], () => ({ S }), T + 60e3)).toEqual([ev.id])
      expect(watchClaimed('w-src')).toBe(false)
      expect(workoutHr).not.toHaveBeenCalled()
    }

    // Legacy pre-upgrade queued workoutHr without _src stays unacknowledged so a verified Wear OS
    // resend with the same id can supply provenance instead of being discarded.
    const legacyEv = {
      id: 'whr-legacy',
      type: 'workoutHr',
      wid: 'w-src',
      at: T + 60e3,
      hr: { avg: 148, max: 168, n: 1 },
      samples: [[T + 10e3, 148]],
    }
    expect(await applyEventsAsync([legacyEv], () => ({ S }), T + 60e3)).toEqual([])
    expect(ackedIds()).not.toContain('whr-legacy')
    expect(watchClaimed('w-src')).toBe(false)
    expect(workoutHr).not.toHaveBeenCalled()

    const repairedEv = { ...legacyEv, _src: 'wear' }
    expect(await applyEventsAsync([repairedEv], () => ({ S }), T + 61e3)).toEqual(['whr-legacy'])
    expect(workoutHr).toHaveBeenCalledTimes(1)
    expect(workoutHr).toHaveBeenCalledWith(expect.objectContaining({ wid: 'w-src' }))

    // Verified Wear OS event succeeds for a phone-ended workout without finishId.
    const goodEv = {
      id: 'whr-good-wear',
      type: 'workoutHr',
      _src: 'wear',
      wid: 'w-src',
      at: T + 60e3,
      hr: { avg: 145, max: 165, n: 1 },
      samples: [[T + 10e3, 145]],
    }
    expect(await applyEventsAsync([goodEv], () => ({ S }), T + 60e3)).toEqual(['whr-good-wear'])
    expect(workoutHr).toHaveBeenCalledTimes(2)
    expect(workoutHr).toHaveBeenLastCalledWith(expect.objectContaining({ wid: 'w-src' }))
  })

  it('skips WatchBridge.ack and leaves ackedIds/snapshot acked uncommitted when saveNow returns false', async () => {
    const T = 1_700_000_000_000
    const S = {
      unit: 'kg',
      active: null,
      routines: [],
      workouts: [{ id: 'w-ack', start: T, end: T + 60e3, entries: [] }],
    }
    let allowSave = false
    const ack = vi.fn(async () => {})
    const plugin = {
      status: async () => ({ paired: true, installed: true }),
      sendSnapshot: async () => ({ sent: true }),
      sendClips: async () => {},
      drain: async () => ({ events: [{ id: 'bw-ack', type: 'weighIn', w: 80, at: T + 60e3 }] }),
      ack,
      openOnWatch: async () => {},
      addListener: () => ({ remove: () => {} }),
    }
    const weighIn = vi.fn()
    _setWatchPluginForTest(plugin, () => ({ S, ready: true, saveNow: async () => allowSave }))
    bindWatchAppActions({ start: vi.fn(), patchSet: vi.fn(), weighIn })

    await drainWatchEvents()
    expect(weighIn).toHaveBeenCalledTimes(1)
    expect(ack).not.toHaveBeenCalled()
    expect(ackedIds()).not.toContain('bw-ack')
    const snapBefore = { ...buildSnapshot(S), acked: ackedIds() }
    expect(snapBefore.acked).not.toContain('bw-ack')

    // Once saveNow succeeds, the next drain commits applied IDs and acknowledges the bridge.
    allowSave = true
    await drainWatchEvents()
    expect(ack).toHaveBeenCalledWith({ ids: ['bw-ack'] })
    expect(ackedIds()).toContain('bw-ack')
  })

  it('retries failed saveNow without replaying completed weighIn handler so phone corrections survive', async () => {
    const T = 1_700_000_000_000
    const at = T + 60e3
    const d = dayOf(at)
    const tm = timeOf(at)
    const S = {
      unit: 'kg',
      active: null,
      routines: [],
      workouts: [],
      bodyweight: [],
    }
    let allowSave = false
    let persistedWeight = null
    let queue = [{ id: 'bw-ack', type: 'weighIn', w: 80, at }]
    const ack = vi.fn(async ({ ids }) => {
      queue = queue.filter(ev => !ids.includes(ev.id))
    })
    const plugin = {
      status: async () => ({ paired: true, installed: true }),
      sendSnapshot: async () => ({ sent: true }),
      sendClips: async () => {},
      drain: async () => ({ events: [...queue] }),
      ack,
      openOnWatch: async () => {},
      addListener: () => ({ remove: () => {} }),
    }
    const weighIn = vi.fn(({ w, at: evAt }) => {
      addWeighIn(S, { d: dayOf(evAt), at: timeOf(evAt), w, t: evAt })
    })
    _setWatchPluginForTest(plugin, () => ({
      S,
      ready: true,
      saveNow: async () => {
        if (!allowSave) return false
        const entry = S.bodyweight.find(e => e.d === d)
        persistedWeight = readingsOf(entry).find(r => r.at === tm)?.w ?? null
        return true
      },
    }))
    bindWatchAppActions({ start: vi.fn(), patchSet: vi.fn(), weighIn })

    await drainWatchEvents()
    expect(weighIn).toHaveBeenCalledTimes(1)
    expect(ack).not.toHaveBeenCalled()
    expect(ackedIds()).not.toContain('bw-ack')

    // User corrects the same-time weigh-in on the phone before persistence recovers.
    addWeighIn(S, { d, at: tm, w: 81.5, t: at + 5e3 })
    queue.push({ id: 'bw-next', type: 'weighIn', w: 82, at: at + 120e3 })

    // While saveNow is still failing, the completed handler is NOT replayed and phone edit survives.
    await drainWatchEvents()
    expect(weighIn).toHaveBeenCalledTimes(1)
    expect(ack).not.toHaveBeenCalled()
    expect(readingsOf(S.bodyweight.find(e => e.d === d)).find(r => r.at === tm)?.w).toBe(81.5)

    // Once saveNow recovers, it persists the phone correction (81.5), acks bw-ack without replay,
    // and continues draining newly arrived bw-next in the same pass.
    allowSave = true
    await drainWatchEvents()
    expect(weighIn).toHaveBeenCalledTimes(2)
    expect(weighIn).toHaveBeenLastCalledWith({ w: 82, at: at + 120e3 })
    expect(readingsOf(S.bodyweight.find(e => e.d === d)).find(r => r.at === tm)?.w).toBe(81.5)
    expect(persistedWeight).toBe(81.5)
    expect(ack).toHaveBeenNthCalledWith(1, { ids: ['bw-ack'] })
    expect(ack).toHaveBeenNthCalledWith(2, { ids: ['bw-next'] })
    expect(ackedIds()).toContain('bw-ack')
    expect(ackedIds()).toContain('bw-next')
  })

  it('holds finish-linked workoutHr when acceptance survived crash but workout reloaded as active', async () => {
    const T = 1_700_000_000_000
    mocks.files.set('opengym-watch-finishes.json', JSON.stringify({ accepted: [['fin-reloaded-active', 'w-reloaded']], rejected: [] }))
    let S = {
      unit: 'kg',
      active: { id: 'w-reloaded', start: T, entries: [{ id: '0025', sets: [{ done: true, at: T + 30e3 }] }] },
      workouts: [],
    }
    const workoutHr = vi.fn()
    bindWatchAppActions({ start: vi.fn(), patchSet: vi.fn(), workoutHr })

    const hrEv = {
      id: 'whr-reloaded-active',
      type: 'workoutHr',
      _src: 'wear',
      wid: 'w-reloaded',
      finishId: 'fin-reloaded-active',
      at: T + 60e3,
      hr: { avg: 142, max: 162, n: 1 },
      samples: [[T + 15e3, 142]],
    }
    expect(await applyEventsAsync([hrEv], () => ({ S }), T + 120e3)).toEqual([])
    expect(workoutHr).not.toHaveBeenCalled()

    // Once the workout is saved in S.workouts, paired HR releases and applies cleanly.
    S = {
      unit: 'kg',
      active: null,
      workouts: [{ id: 'w-reloaded', start: T, end: T + 60e3, entries: [] }],
    }
    expect(await applyEventsAsync([hrEv], () => ({ S }), T + 125e3)).toEqual(['whr-reloaded-active'])
    expect(workoutHr).toHaveBeenCalledTimes(1)
    expect(workoutHr).toHaveBeenCalledWith(expect.objectContaining({ wid: 'w-reloaded' }))
  })

  it('confirms saveNow for the finished workout before publishing finish-linked workoutHr in drainWatchEvents', async () => {
    const T = 1_700_000_000_000
    let S = {
      unit: 'kg',
      active: { id: 'w-commit-first', start: T, entries: [{ id: '0025', sets: [{ done: true, at: T + 30e3 }] }] },
      workouts: [],
    }
    let allowSave = false
    let queue = [
      { id: 'whr-commit-first', type: 'workoutHr', _src: 'wear', wid: 'w-commit-first', finishId: 'fin-commit-first', at: T + 60e3, hr: { avg: 144, max: 164, n: 1 }, samples: [[T + 15e3, 144]] },
      { id: 'fin-commit-first', type: 'finish', wid: 'w-commit-first', at: T + 60e3 },
    ]
    const ack = vi.fn(async ({ ids }) => {
      queue = queue.filter(ev => !ids.includes(ev.id))
    })
    const plugin = {
      status: async () => ({ paired: true, installed: true }),
      sendSnapshot: async () => ({ sent: true }),
      sendClips: async () => {},
      drain: async () => ({ events: [...queue] }),
      ack,
      openOnWatch: async () => {},
      addListener: () => ({ remove: () => {} }),
    }
    const finishSpy = vi.fn(() => {
      S = { ...S, active: null, workouts: [{ id: 'w-commit-first', start: T, end: T + 60e3, entries: [] }] }
      return true
    })
    const workoutHr = vi.fn()
    const edit = fn => {
      const next = JSON.parse(JSON.stringify(S))
      const ok = !!fn(next)
      if (ok) S = next
      return ok
    }
    _setWatchPluginForTest(plugin, () => ({ S, ready: true, saveNow: async () => allowSave }))
    bindWatchAppActions({ start: vi.fn(), patchSet: vi.fn(), workoutHr, edit })
    bindWatchActions({ setDone: vi.fn(), finish: finishSpy })

    await drainWatchEvents()
    expect(finishSpy).toHaveBeenCalledTimes(1)
    expect(workoutHr).not.toHaveBeenCalled()
    expect(ack).not.toHaveBeenCalled()

    // Once saveNow confirms the finished workout mirror, finish acks and paired HR publishes cleanly.
    allowSave = true
    await drainWatchEvents()
    expect(finishSpy).toHaveBeenCalledTimes(1)
    expect(workoutHr).toHaveBeenCalledTimes(1)
    expect(ack).toHaveBeenCalledWith({ ids: ['fin-commit-first'] })
    expect(ack).toHaveBeenCalledWith({ ids: ['whr-commit-first'] })
  })

  it('confirms saveNow before publishing standalone workoutHr after a phone-initiated finish', async () => {
    const T = 1_700_000_000_000
    const S = {
      unit: 'kg',
      active: null,
      workouts: [{ id: 'w-phone-fin', start: T, end: T + 60e3, entries: [] }],
    }
    let allowSave = false
    const order = []
    let queue = [
      { id: 'whr-phone-fin', type: 'workoutHr', _src: 'wear', wid: 'w-phone-fin', at: T + 60e3, hr: { avg: 141, max: 161, n: 1 }, samples: [[T + 15e3, 141]] },
    ]
    const ack = vi.fn(async ({ ids }) => {
      order.push(['ack', ...ids])
      queue = queue.filter(ev => !ids.includes(ev.id))
    })
    const plugin = {
      status: async () => ({ paired: true, installed: true }),
      sendSnapshot: async () => ({ sent: true }),
      sendClips: async () => {},
      drain: async () => ({ events: [...queue] }),
      ack,
      openOnWatch: async () => {},
      addListener: () => ({ remove: () => {} }),
    }
    const workoutHr = vi.fn(() => {
      order.push('workoutHr')
    })
    _setWatchPluginForTest(plugin, () => ({
      S,
      ready: true,
      saveNow: async () => {
        order.push('saveNow')
        return allowSave
      },
    }))
    bindWatchAppActions({ start: vi.fn(), patchSet: vi.fn(), workoutHr })

    await drainWatchEvents()
    expect(workoutHr).not.toHaveBeenCalled()
    expect(ack).not.toHaveBeenCalled()

    allowSave = true
    await drainWatchEvents()
    expect(workoutHr).toHaveBeenCalledTimes(1)
    expect(order.indexOf('saveNow')).toBeGreaterThanOrEqual(0)
    expect(order.indexOf('saveNow')).toBeLessThan(order.indexOf('workoutHr'))
    expect(ack).toHaveBeenCalledWith({ ids: ['whr-phone-fin'] })
  })

  it('drops in-flight workoutHr for an active workout when Watch sync is disabled', async () => {
    const T = 1_700_000_000_000
    const S = {
      unit: 'kg',
      active: { id: 'w-paused', start: T, entries: [{ id: '0025', sets: [{ done: true, at: T + 30e3 }] }] },
      workouts: [],
    }
    const workoutHr = vi.fn()
    bindWatchAppActions({ start: vi.fn(), patchSet: vi.fn(), workoutHr })

    const hrEv = {
      id: 'whr-paused-pref',
      type: 'workoutHr',
      _src: 'wear',
      wid: 'w-paused',
      at: T + 60e3,
      hr: { avg: 140, max: 160, n: 1 },
      samples: [[T + 15e3, 140]],
    }
    writeWatchPrefs({ enabled: false })
    expect(await applyEventsAsync([hrEv], () => ({ S }), T + 60e3)).toEqual(['whr-paused-pref'])
    expect(watchClaimed('w-paused')).toBe(false)
    expect(workoutHr).not.toHaveBeenCalled()

    writeWatchPrefs({ enabled: true })
    const sModOff = { ...S, modules: { watch: false } }
    const hrModEv = { ...hrEv, id: 'whr-paused-mod' }
    expect(await applyEventsAsync([hrModEv], () => ({ S: sModOff }), T + 65e3)).toEqual(['whr-paused-mod'])
    expect(watchClaimed('w-paused')).toBe(false)
    expect(workoutHr).not.toHaveBeenCalled()

    // Saved workouts keep accepting delayed workoutHr even while outbound Watch sync is disabled.
    const sSavedOff = {
      unit: 'kg',
      active: null,
      workouts: [{ id: 'w-saved-off', start: T, end: T + 60e3, entries: [] }],
      modules: { watch: false },
    }
    writeWatchPrefs({ enabled: false })
    const savedHrEv = { ...hrEv, id: 'whr-saved-off', wid: 'w-saved-off' }
    expect(await applyEventsAsync([savedHrEv], () => ({ S: sSavedOff }), T + 70e3)).toEqual(['whr-saved-off'])
    expect(workoutHr).toHaveBeenCalledTimes(1)
    expect(workoutHr).toHaveBeenCalledWith(expect.objectContaining({ wid: 'w-saved-off' }))
  })

  it('keeps finish-linked workoutHr pending when its workout is reopened during saveNow wait', async () => {
    const T = 1_700_000_000_000
    mocks.files.set('opengym-watch-finishes.json', JSON.stringify({ accepted: [['fin-reopen', 'w-reopen']], rejected: [] }))
    let S = {
      unit: 'kg',
      active: null,
      workouts: [{ id: 'w-reopen', start: T, end: T + 60e3, entries: [] }],
    }
    let queue = [
      { id: 'whr-reopen', type: 'workoutHr', _src: 'wear', wid: 'w-reopen', finishId: 'fin-reopen', at: T + 60e3, hr: { avg: 143, max: 163, n: 1 }, samples: [[T + 15e3, 143]] },
    ]
    const ack = vi.fn(async ({ ids }) => {
      queue = queue.filter(ev => !ids.includes(ev.id))
    })
    const plugin = {
      status: async () => ({ paired: true, installed: true }),
      sendSnapshot: async () => ({ sent: true }),
      sendClips: async () => {},
      drain: async () => ({ events: [...queue] }),
      ack,
      openOnWatch: async () => {},
      addListener: () => ({ remove: () => {} }),
    }
    const workoutHr = vi.fn()
    let reopenOnce = true
    _setWatchPluginForTest(plugin, () => ({
      S,
      ready: true,
      saveNow: async () => {
        if (reopenOnce) {
          reopenOnce = false
          S = {
            unit: 'kg',
            active: { id: 'w-reopen', start: T, entries: [{ id: '0025', sets: [{ done: true, at: T + 30e3 }] }] },
            workouts: [],
          }
        }
        return true
      },
    }))
    bindWatchAppActions({ start: vi.fn(), patchSet: vi.fn(), workoutHr })

    await drainWatchEvents()
    expect(workoutHr).not.toHaveBeenCalled()
    expect(ack).not.toHaveBeenCalled()
    expect(ackedIds()).not.toContain('whr-reopen')

    // Once the reopened workout is saved again, the pending HR releases and saves cleanly.
    S = {
      unit: 'kg',
      active: null,
      workouts: [{ id: 'w-reopen', start: T, end: T + 90e3, entries: [] }],
    }
    await drainWatchEvents()
    expect(workoutHr).toHaveBeenCalledTimes(1)
    expect(ack).toHaveBeenCalledWith({ ids: ['whr-reopen'] })
  })

  it('keeps non-finish saved workoutHr pending across reopen with Watch sync disabled', async () => {
    const T = 1_700_000_000_000
    let S = {
      unit: 'kg',
      active: null,
      workouts: [{ id: 'w-saved-reopen', start: T, end: T + 60e3, entries: [] }],
      modules: { watch: false },
    }
    let queue = [
      { id: 'whr-saved-reopen', type: 'workoutHr', _src: 'wear', wid: 'w-saved-reopen', at: T + 60e3, hr: { avg: 143, max: 163, n: 1 }, samples: [[T + 15e3, 143]] },
    ]
    const ack = vi.fn(async ({ ids }) => {
      queue = queue.filter(ev => !ids.includes(ev.id))
    })
    const plugin = {
      status: async () => ({ paired: true, installed: true }),
      sendSnapshot: async () => ({ sent: true }),
      sendClips: async () => {},
      drain: async () => ({ events: [...queue] }),
      ack,
      openOnWatch: async () => {},
      addListener: () => ({ remove: () => {} }),
    }
    const workoutHr = vi.fn()
    let reopenOnce = true
    writeWatchPrefs({ enabled: false })
    _setWatchPluginForTest(plugin, () => ({
      S,
      ready: true,
      saveNow: async () => {
        if (reopenOnce) {
          reopenOnce = false
          S = {
            unit: 'kg',
            active: { id: 'w-saved-reopen', start: T, entries: [{ id: '0025', sets: [{ done: true, at: T + 30e3 }] }] },
            workouts: [],
            modules: { watch: false },
          }
        }
        return true
      },
    }))
    bindWatchAppActions({ start: vi.fn(), patchSet: vi.fn(), workoutHr })

    await drainWatchEvents()
    expect(workoutHr).not.toHaveBeenCalled()
    expect(ack).not.toHaveBeenCalled()
    expect(ackedIds()).not.toContain('whr-saved-reopen')

    await drainWatchEvents()
    expect(workoutHr).not.toHaveBeenCalled()
    expect(ack).not.toHaveBeenCalled()
    expect(ackedIds()).not.toContain('whr-saved-reopen')

    S = {
      unit: 'kg',
      active: null,
      workouts: [{ id: 'w-saved-reopen', start: T, end: T + 90e3, entries: [] }],
      modules: { watch: false },
    }
    await drainWatchEvents()
    expect(workoutHr).toHaveBeenCalledTimes(1)
    expect(ack).toHaveBeenCalledTimes(1)
    expect(ack).toHaveBeenCalledWith({ ids: ['whr-saved-reopen'] })
  })

  it('keeps batched finish workoutHr pending when its workout reopens during decision persistence', async () => {
    const T = 1_700_000_000_000
    let S = {
      unit: 'kg',
      active: { id: 'w-batch-reopen', start: T, entries: [{ id: '0025', sets: [{ done: true, at: T + 30e3 }] }] },
      workouts: [],
    }
    let queue = [
      { id: 'whr-batch-reopen', type: 'workoutHr', _src: 'wear', wid: 'w-batch-reopen', finishId: 'fin-batch-reopen', at: T + 60e3, hr: { avg: 144, max: 164, n: 1 }, samples: [[T + 15e3, 144]] },
      { id: 'fin-batch-reopen', type: 'finish', wid: 'w-batch-reopen', at: T + 60e3 },
    ]
    const ack = vi.fn(async ({ ids }) => {
      queue = queue.filter(ev => !ids.includes(ev.id))
    })
    const plugin = {
      status: async () => ({ paired: true, installed: true }),
      sendSnapshot: async () => ({ sent: true }),
      sendClips: async () => {},
      drain: async () => ({ events: [...queue] }),
      ack,
      openOnWatch: async () => {},
      addListener: () => ({ remove: () => {} }),
    }
    const workoutHr = vi.fn()
    const finish = vi.fn(() => {
      S = { unit: 'kg', active: null, workouts: [{ id: 'w-batch-reopen', start: T, end: T + 60e3, entries: [] }] }
      return true
    })
    const edit = fn => {
      const next = JSON.parse(JSON.stringify(S))
      const ok = !!fn(next)
      if (ok) S = next
      return ok
    }
    let reopenOnce = true
    mocks.onWrite = async name => {
      if (name === 'opengym-watch-finishes.json' && reopenOnce) {
        reopenOnce = false
        S = {
          unit: 'kg',
          active: { id: 'w-batch-reopen', start: T, entries: [{ id: '0025', sets: [{ done: true, at: T + 30e3 }] }] },
          workouts: [],
          modules: { watch: false },
        }
        writeWatchPrefs({ enabled: false })
      }
    }
    _setWatchPluginForTest(plugin, () => ({ S, ready: true, saveNow: async () => true }))
    bindWatchAppActions({ start: vi.fn(), patchSet: vi.fn(), workoutHr, edit })
    bindWatchActions({ setDone: vi.fn(), finish })

    await drainWatchEvents()
    expect(finish).toHaveBeenCalledTimes(1)
    expect(workoutHr).not.toHaveBeenCalled()
    expect(ack).toHaveBeenCalledTimes(1)
    expect(ack).toHaveBeenCalledWith({ ids: ['fin-batch-reopen'] })
    expect(ackedIds()).not.toContain('whr-batch-reopen')

    await drainWatchEvents()
    expect(workoutHr).not.toHaveBeenCalled()
    expect(ack).toHaveBeenCalledTimes(1)
    expect(ackedIds()).not.toContain('whr-batch-reopen')

    S = {
      unit: 'kg',
      active: null,
      workouts: [{ id: 'w-batch-reopen', start: T, end: T + 90e3, entries: [] }],
      modules: { watch: false },
    }
    await drainWatchEvents()
    expect(workoutHr).toHaveBeenCalledTimes(1)
    expect(ack).toHaveBeenCalledTimes(2)
    expect(ack).toHaveBeenLastCalledWith({ ids: ['whr-batch-reopen'] })
  })

  it('holds snapshot workoutHr when its workout reopened before the drain', async () => {
    const T = 1_700_000_000_000
    let S = {
      unit: 'kg',
      active: { id: 'w-snapshot-reopen', start: T, reopenedAt: T + 120e3, entries: [{ id: '0025', sets: [{ done: true, at: T + 30e3 }] }] },
      workouts: [],
    }
    const workoutHr = vi.fn()
    bindWatchAppActions({ start: vi.fn(), patchSet: vi.fn(), workoutHr })
    const ev = { id: 'whr-snapshot-reopen', type: 'workoutHr', _src: 'wear', wid: 'w-snapshot-reopen', at: T + 60e3, hr: { avg: 142, max: 162, n: 1 }, samples: [[T + 15e3, 142]] }

    expect(await applyEventsAsync([ev], () => ({ S }), T + 120e3)).toEqual([])
    expect(workoutHr).not.toHaveBeenCalled()
    expect(ackedIds()).not.toContain(ev.id)

    S = {
      unit: 'kg',
      active: null,
      workouts: [{ id: 'w-snapshot-reopen', start: T, end: T + 90e3, entries: [] }],
    }
    expect(await applyEventsAsync([ev], () => ({ S }), T + 125e3)).toEqual([ev.id])
    expect(workoutHr).toHaveBeenCalledTimes(1)
    expect(workoutHr).toHaveBeenCalledWith(expect.objectContaining({ wid: ev.wid }))
  })
})
