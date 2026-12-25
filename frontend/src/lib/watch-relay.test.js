// @vitest-environment happy-dom
// The watch relay (lib/watch-relay.js, docs/ZEPP_OS.md): a WatchBridge over the user's own server,
// so lib/watch-sync.js runs its one sync over it. The snapshot goes up as the native link sends it,
// the watch's events come down and go through the same actions, acknowledged once applied.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { relayBridge, relayChanged, relayPairCode, relayUnlink, relayLinks } from './watch-relay.js'
import { SNAPSHOT_MAX_BYTES, startLinkSync, bindWatchActions, _resetWatchSync } from './watch-sync.ts'

beforeEach(() => { localStorage.clear(); _resetWatchSync() })
afterEach(() => { _resetWatchSync(); vi.useRealTimers() })

function store(initial) {
  let st = initial
  const subs = new Set()
  return {
    getState: () => st,
    setState: patch => { const prev = st; st = { ...st, ...patch }; subs.forEach(fn => fn(st, prev)) },
    subscribe: fn => { subs.add(fn); return () => subs.delete(fn) },
  }
}

// The server, as lib/api.js api() answers for it.
function server({ paired = 1, events = [], routinesFailures = [] } = {}) {
  const box = { snapshot: null, routines: null, routinesHash: null, events: [...events], paired, seen: 0 }
  const calls = []
  const uploads = []
  const call = vi.fn(async (path, opts = {}) => {
    const method = opts.method || 'GET'
    const body = opts.body ? JSON.parse(opts.body) : null
    calls.push(method + ' ' + path)
    if (path === '/api/watch/events') return { events: box.events, paired: box.paired, seen: box.seen, routinesHash: box.routinesHash }
    if (path === '/api/watch/snapshot') { box.snapshot = body.json; return { ok: true, routinesHash: box.routinesHash } }
    if (path === '/api/watch/routines') {
      uploads.push({ ...body, at: Date.now() })
      const status = routinesFailures.shift()
      if (status) throw Object.assign(new Error('upload failed'), { status })
      box.routines = body.json
      box.routinesHash = body.hash
      return { ok: true }
    }
    if (path === '/api/watch/ack') { box.events = box.events.filter(e => !body.ids.includes(e.id)); return { ok: true } }
    throw Object.assign(new Error('404'), { status: 404 })
  })
  return { box, calls, call, uploads }
}

const workout = () => ({
  unit: 'kg', restSec: 90, workouts: [], routines: [],
  active: { id: 'w-1', name: 'Push day', start: Date.now() - 60e3, entries: [{ id: '0025', target: { sets: 2, reps: 8, weight: 60 }, sets: [{ w: 60, r: 8, done: false }, { w: 60, r: 8, done: false }] }] },
})

describe('the relay bridge', () => {
  it('says there is a watch only when the server has one paired', async () => {
    const s = server({ paired: 0 })
    expect(await relayBridge({ call: s.call }).status()).toMatchObject({ paired: false, installed: false })
    s.box.paired = 2
    s.box.seen = Date.now()
    expect(await relayBridge({ call: s.call }).status()).toMatchObject({ paired: true, installed: true, reachable: true })
  })

  it('asks nobody while signed out, and takes a server that cannot answer for no watch', async () => {
    const s = server()
    expect(await relayBridge({ call: s.call, signedIn: () => false }).status()).toMatchObject({ paired: false })
    expect(s.call).not.toHaveBeenCalled()
    const down = vi.fn(async () => { throw new Error('offline') })
    expect(await relayBridge({ call: down }).status()).toMatchObject({ paired: false })
  })

  it('sends nothing before it knows of a watch', async () => {
    const s = server()
    const b = relayBridge({ call: s.call })
    expect(await b.sendSnapshot({ json: '{"v":1}' })).toEqual({ sent: false })
    expect(await b.sendRoutines({ json: '{"h":"v1","others":[]}', hash: 'v1' })).toEqual({ sent: false })
    expect(await b.drain()).toEqual({ events: [] })
    expect(s.call).not.toHaveBeenCalled()
  })

  it('uploads the routines file and its hash for a paired watch', async () => {
    const s = server()
    const b = relayBridge({ call: s.call })
    await b.status()
    const file = { json: '{"h":"v1","others":[]}', hash: 'v1' }
    expect(await b.sendRoutines(file)).toEqual({ sent: true })
    expect(s.call).toHaveBeenLastCalledWith('/api/watch/routines', { method: 'PUT', body: JSON.stringify(file) })
  })

  it('looks for events while the page is in front, not while it is hidden', async () => {
    vi.useFakeTimers()
    const s = server()
    const doc = { visibilityState: 'visible' }
    const b = relayBridge({ call: s.call, doc, pollMs: 1000 })
    await b.status()
    const fn = vi.fn()
    const sub = b.addListener('watchEvent', fn)
    vi.advanceTimersByTime(3000)
    expect(fn).toHaveBeenCalledTimes(3)
    doc.visibilityState = 'hidden'
    vi.advanceTimersByTime(3000)
    expect(fn).toHaveBeenCalledTimes(3)
    sub.remove()
    const st = vi.fn()
    b.addListener('watchState', st)
    relayChanged()
    expect(st).toHaveBeenCalledTimes(1)
  })

  it('pairs, lists and unpairs through the server', async () => {
    const call = vi.fn(async path => (path === '/api/watch/pair' ? { code: 'AAAA-BBBB-CCCC', exp: 5 } : { links: [{ id: 'x' }] }))
    expect(await relayPairCode(call)).toEqual({ code: 'AAAA-BBBB-CCCC', exp: 5 })
    expect(await relayLinks(call)).toEqual([{ id: 'x' }])
    expect(await relayUnlink('x', call)).toEqual([{ id: 'x' }])
    expect(call).toHaveBeenLastCalledWith('/api/watch/unlink', { method: 'POST', body: '{"id":"x"}' })
  })
})

describe('the sync over the relay', () => {
  const plan = () => ({ ...workout(), routines: [{ id: 'push', name: 'Push', ex: [{ id: '0025', sets: 3, reps: 8 }] }] })
  const startRelay = (s, st) => startLinkSync(
    relayBridge({ call: s.call, doc: { visibilityState: 'visible' }, pollMs: 1000 }),
    { useStore: st, useUI: store({ timer: null }) }, { health: false, clips: false },
  )

  it('retries failed uploads from drain with doubling delays capped at five minutes', async () => {
    vi.useFakeTimers()
    const s = server({ routinesFailures: [503, 409, 503, 503, 503, 503, 503] })
    const stop = await startRelay(s, store({ S: plan(), ready: true }))
    try {
      await vi.advanceTimersByTimeAsync(100)
      expect(s.uploads).toHaveLength(1)
      for (const delay of [15_000, 30_000, 60_000, 120_000, 240_000, 300_000, 300_000]) {
        const count = s.uploads.length
        const last = s.uploads.at(-1).at
        await vi.advanceTimersByTimeAsync(last + delay - Date.now() - 1)
        expect(s.uploads).toHaveLength(count)
        s.calls.length = 0
        await vi.advanceTimersByTimeAsync(1001)
        expect(s.calls.filter(c => c.startsWith('PUT'))).toEqual(['PUT /api/watch/snapshot', 'PUT /api/watch/routines'])
        expect(s.uploads).toHaveLength(count + 1)
        expect(s.uploads.at(-1).at - last).toBeGreaterThanOrEqual(delay)
      }
      expect(s.box.routinesHash).toBe(s.uploads[0].hash)
      await vi.advanceTimersByTimeAsync(5000)
      expect(s.uploads).toHaveLength(8)
    } finally { stop() }
  })

  it('invalidates the snapshot on conflict and gives a changed file its own retry budget', async () => {
    vi.useFakeTimers()
    const s = server({ routinesFailures: [409] })
    const S = plan()
    const st = store({ S, ready: true })
    const stop = await startRelay(s, st)
    try {
      await vi.advanceTimersByTimeAsync(100)
      expect(s.uploads).toHaveLength(1)
      s.calls.length = 0
      st.setState({ S: { ...S } })
      await vi.advanceTimersByTimeAsync(500)
      expect(s.calls).toEqual(['PUT /api/watch/snapshot'])
      st.setState({ S: { ...S, routines: [{ ...S.routines[0], name: 'New file' }] } })
      await vi.advanceTimersByTimeAsync(500)
      expect(s.uploads).toHaveLength(2)
      expect(s.box.routinesHash).toBe(s.uploads[1].hash)
      expect(s.box.routinesHash).not.toBe(s.uploads[0].hash)
    } finally { stop() }
  })

  it.each([400, 413, 422])('blocks a rejected hash (%i) until the routines change', async status => {
    vi.useFakeTimers()
    const s = server({ routinesFailures: [status] })
    const S = plan()
    const st = store({ S, ready: true })
    const stop = await startRelay(s, st)
    try {
      await vi.advanceTimersByTimeAsync(100)
      expect(s.uploads).toHaveLength(1)
      await vi.advanceTimersByTimeAsync(600_000)
      st.setState({ S: { ...S, restSec: 120 } })
      await vi.advanceTimersByTimeAsync(1000)
      expect(s.uploads).toHaveLength(1)
      st.setState({ S: { ...S, routines: [{ ...S.routines[0], name: 'Edited' }] } })
      await vi.advanceTimersByTimeAsync(500)
      expect(s.uploads).toHaveLength(2)
      expect(s.box.routinesHash).not.toBe(s.uploads[0].hash)
      expect(s.box.routinesHash).toBe(s.uploads[1].hash)
    } finally { stop() }
  })

  it.each(['poll after re-pairing', 'snapshot response with a different hash'])('repairs the routines file after %s', async trigger => {
    vi.useFakeTimers()
    const s = server()
    const S = { ...workout(), routines: [{ id: 'push', name: 'Push', ex: [{ id: '0025', sets: 3, reps: 8 }] }] }
    const st = store({ S, ready: true })
    const bridge = relayBridge({ call: s.call, doc: { visibilityState: 'visible' }, pollMs: 1000 })
    const stop = await startLinkSync(bridge, { useStore: st, useUI: store({ timer: null }) }, { health: false, clips: false })
    try {
      await vi.advanceTimersByTimeAsync(100)
      const hash = s.box.routinesHash
      expect(hash).toBeTruthy()
      s.calls.length = 0
      if (trigger === 'poll after re-pairing') {
        Object.assign(s.box, { routines: null, routinesHash: null, snapshot: null })
        await vi.advanceTimersByTimeAsync(1500)
        expect(s.calls[0]).toBe('GET /api/watch/events')
      } else {
        s.box.routinesHash = 'another-page'
        st.setState({ S: { ...S, restSec: 120 } })
        await vi.advanceTimersByTimeAsync(500)
        expect(s.calls).not.toContain('GET /api/watch/events')
      }
      expect(s.calls.filter(c => c.startsWith('PUT'))).toEqual(['PUT /api/watch/snapshot', 'PUT /api/watch/routines'])
      expect(s.box.routinesHash).toBe(hash)
      expect(JSON.parse(s.box.snapshot).routinesHash).toBe(hash)
    } finally { stop() }
  })

  it('sends all four routines in the file even when the snapshot only fits three', async () => {
    vi.useFakeTimers()
    const s = server()
    const names = ['A', 'B', 'C', 'D']
    const routines = names.map(name => ({
      id: name, name, ex: Array.from({ length: 25 }, () => ({ id: '0025', sets: 8, reps: 8, weight: 60 })),
    }))
    const st = store({ S: { ...workout(), active: null, routines }, ready: true })
    const stop = await startLinkSync(relayBridge({ call: s.call }), { useStore: st, useUI: store({ timer: null }) }, { health: false, clips: false })
    try {
      await vi.runOnlyPendingTimersAsync()
      const snap = JSON.parse(s.box.snapshot)
      const file = JSON.parse(s.box.routines)
      expect(Buffer.byteLength(s.box.snapshot)).toBeLessThanOrEqual(SNAPSHOT_MAX_BYTES)
      expect(Buffer.byteLength(s.box.routines)).toBeGreaterThan(SNAPSHOT_MAX_BYTES)
      expect(snap.ready.others.map(r => r.name)).toEqual(names.slice(0, 3))
      expect(file.others.map(r => r.name)).toEqual(names)
      expect(snap.routinesHash).toBe(file.h)
      expect(s.box.routinesHash).toBe(file.h)
      expect(s.calls.filter(c => c === 'PUT /api/watch/routines')).toHaveLength(1)
    } finally { stop() }
  })

  it('puts the snapshot on the server and applies what the watch left there, once', async () => {
    vi.useFakeTimers()
    const ev = { id: 'z-1', type: 'setDone', wid: 'w-1', exId: '0025', entryIdx: 0, setIdx: 0, w: 62.5, r: 8, at: 1761743100000, hr: { avg: 128, max: 141 } }
    const s = server({ events: [ev] })
    const st = store({ S: workout(), ready: true, saveNow: vi.fn(async () => {}) })
    const setDone = vi.fn()
    bindWatchActions({ setDone })
    const stop = await startLinkSync(relayBridge({ call: s.call }), { useStore: st, useUI: store({ timer: null }) }, { health: false, clips: false })
    await vi.runOnlyPendingTimersAsync()
    const snap = JSON.parse(s.box.snapshot)
    expect(snap.active).toMatchObject({ id: 'w-1', name: 'Push day' })
    expect(snap.active.entries[0]).toMatchObject({ id: '0025', name: 'Barbell Bench Press' })
    // no Apple Health on a Zepp watch: nothing to measure there
    expect(snap.settings.health).toBe(false)
    expect(setDone).toHaveBeenCalledTimes(1)
    expect(setDone).toHaveBeenCalledWith(0, 0, { w: 62.5, r: 8, at: 1761743100000, hr: { avg: 128, max: 141 } })
    expect(s.box.events).toEqual([])
    expect(st.getState().saveNow).toHaveBeenCalled()
    stop()
  })

  it('without a paired watch, puts nothing on the server', async () => {
    vi.useFakeTimers()
    const s = server({ paired: 0 })
    const st = store({ S: workout(), ready: true })
    const stop = await startLinkSync(relayBridge({ call: s.call }), { useStore: st, useUI: store({ timer: null }) }, { health: false, clips: false })
    await vi.runOnlyPendingTimersAsync()
    st.setState({ S: { ...workout(), restSec: 120 } })
    await vi.runOnlyPendingTimersAsync()
    expect(s.calls.filter(c => c.startsWith('PUT'))).toEqual([])
    stop()
  })
})
