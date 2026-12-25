// What the watch keeps between launches (lib/store.js), and one exchange with the server through
// the phone (syncOnce), against a stand-in for the Side Service.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createStore, syncOnce } from '../lib/store.js'
import * as C from '../lib/session.js'

const mem = () => { const m = new Map(); return { getItem: k => m.get(k), setItem: (k, v) => m.set(k, v), m } }
const snapshot = { v: 1, unit: 'kg', active: { id: 'w-1', name: 'Push', entries: [{ id: 'sq', name: 'Squat', sets: [{ w: 100, r: 5, done: false }] }] }, ready: null, settings: { lang: 'de' }, streak: { weeks: 3, thisWeekDone: true } }

test('the session and the outbox survive the app being closed', () => {
  const storage = mem()
  const s1 = createStore(storage)
  const s0 = C.applySnapshot(s1.state, C.parseSnapshot(snapshot))
  const [next, ev] = C.tick(s0, { ei: 0, si: 0, w: 100, r: 5, at: 1, id: 'e1' })
  s1.commit(next, ev)
  const s2 = createStore(storage)
  assert.equal(s2.state.workout.entries[0].sets[0].done, true)
  assert.deepEqual(s2.outbox.map(e => e.id), ['e1'])
  s2.settle(['e1'])
  assert.deepEqual(createStore(storage).outbox, [])
  // a broken copy is a fresh start, not a crash
  storage.setItem('og_state', '{nope')
  assert.deepEqual(createStore(storage).state, C.emptyState())
})

test('a sync sends the outbox and takes the snapshot', async () => {
  const store = createStore(mem())
  store.commit(store.state, { id: 'e1', type: 'finish', wid: 'w-0', at: 1 })
  const request = async ({ method, params }) => {
    assert.equal(method, 'sync')
    assert.deepEqual(params.events.map(e => e.id), ['e1'])
    return { accepted: ['e1'], json: JSON.stringify(snapshot), at: 5 }
  }
  assert.equal(await syncOnce(store, request, { now: 10 }), 'ok')
  assert.deepEqual(store.outbox, [])
  assert.equal(store.state.workout.id, 'w-1')
  assert.equal(store.state.streak.weeks, 3)
  assert.equal(store.state.settings.lang, 'de')
  assert.deepEqual(store.link, { paired: true, at: 10, away: false })
})

test('an unpaired watch, and a phone out of reach, keep the outbox', async () => {
  const store = createStore(mem())
  store.commit(store.state, { id: 'e1', type: 'finish', wid: 'w-0', at: 1 })
  assert.equal(await syncOnce(store, async () => ({ unpaired: true })), 'unpaired')
  assert.equal(store.link.paired, false)
  assert.equal(await syncOnce(store, async () => { throw new Error('timeout') }), 'away')
  assert.equal(store.link.away, true)
  assert.equal(await syncOnce(store, async () => ({ error: 'offline' })), 'away')
  assert.equal(store.outbox.length, 1)
})

test('a corrupt cached file is fetched again, survives restart, and merges only with its snapshot', async () => {
  const storage = mem()
  storage.setItem('og_routines', '{"h":"invalid","others":{}}')
  const store = createStore(storage)
  assert.equal(store.routines, null)
  const others = ['A', 'B', 'C', 'D'].map(name => ({ name, entries: [{ id: 'sq' }] }))
  const remote = { ...snapshot, ready: { today: null, others: others.slice(0, 3) }, routinesHash: 'v1' }
  const file = JSON.stringify({ h: 'v1', others })
  await syncOnce(store, async ({ params }) => {
    assert.equal(params.routinesHash, '')
    return { json: JSON.stringify(remote), routines: file }
  })
  const restored = createStore(storage)
  assert.equal(restored.routinesHash, 'v1')
  assert.equal(restored.state.ready.others.length, 3)
  assert.deepEqual(restored.ready.others.map(r => r.name), ['A', 'B', 'C', 'D'])
  await syncOnce(restored, async ({ params }) => {
    assert.equal(params.routinesHash, 'v1')
    return { json: JSON.stringify({ ...remote, routinesHash: 'v2' }), routines: 'broken' }
  })
  assert.equal(restored.routinesHash, 'v1')
  assert.equal(restored.ready, restored.state.ready)
})

test('the full file stays usable in memory when storage is full', async () => {
  const store = createStore({ getItem: () => null, setItem: () => { throw new Error('full') } })
  await syncOnce(store, async () => ({
    json: JSON.stringify({ ...snapshot, routinesHash: 'v1', ready: { others: [] } }),
    routines: '{"h":"v1","others":[{"name":"Push"}]}',
  }))
  assert.equal(store.routinesHash, 'v1')
  assert.equal(store.ready.others[0].name, 'Push')
})

test('a different pairing with an empty mailbox clears cached state and routines across restart', async () => {
  const storage = mem()
  const store = createStore(storage)
  const json = JSON.stringify({ ...snapshot, active: null, routinesHash: 'v1', ready: { others: [{ name: 'Previous profile' }] } })
  await syncOnce(store, async () => ({ linkId: 'old', profileId: 'old-profile', json, routines: '{"h":"v1","others":[{"name":"Previous profile"}]}' }))
  await syncOnce(store, async () => ({ linkId: 'old', profileId: 'old-profile', json: null }))
  assert.equal(store.ready.others[0].name, 'Previous profile')
  store.commit(store.state, { id: 'queued', type: 'finish', wid: 'w-0', at: 1 })
  await syncOnce(store, async () => ({ linkId: 'new', profileId: 'new-profile', json: null }))
  const restored = createStore(storage)
  assert.equal(restored.link.id, 'new')
  assert.equal(restored.link.profileId, 'new-profile')
  assert.deepEqual(restored.state, C.emptyState())
  assert.equal(restored.routines, null)
  assert.equal(restored.ready, null)
  assert.deepEqual(restored.outbox.map(e => e.id), ['queued'])
})

test('re-pairing the same profile preserves reconciliation and queued events across a stale snapshot', async () => {
  const storage = mem()
  const store = createStore(storage)
  const profileId = 'server|profile'
  await syncOnce(store, async () => ({ linkId: 'old', profileId, json: null }))
  const [started, start] = C.start(store.state, { ...snapshot.active, routineIds: ['squat'] }, { wid: 'local', at: 10, id: 'start' })
  store.commit({ ...started, finishedHere: ['w-1'] }, start)
  const [ticked, tick] = C.tick(store.state, { ei: 0, si: 0, w: 110, r: 6, at: 20, id: 'tick' })
  store.commit(ticked, tick)
  await syncOnce(store, async () => ({ unpaired: true }))
  const reopened = createStore(storage)
  await syncOnce(reopened, async () => ({ linkId: 'new', profileId, json: JSON.stringify(snapshot) }))
  assert.equal(reopened.link.id, 'new')
  assert.equal(reopened.state.startedHere, 'local')
  assert.deepEqual(reopened.state.finishedHere, ['w-1'])
  assert.deepEqual(reopened.state.pending, ticked.pending)
  assert.equal(reopened.state.workout.entries[0].sets[0].done, true)
  assert.equal(reopened.state.workout.entries[0].sets[0].w, 110)
  assert.deepEqual(reopened.outbox.map(e => e.id), ['start', 'tick'])
})

for (const profileId of ['server|profile', undefined]) {
  test(`a saved link gains ${profileId ? 'the profile ID' : 'a fallback profile ID'} without resetting reconciliation`, async () => {
    const storage = mem()
    storage.setItem('og_link', JSON.stringify({ paired: true, id: 'L' }))
    const entry = snapshot.active.entries[0]
    const session = { ...snapshot.active, routineIds: ['squat'], entries: [{ ...entry, sets: [entry.sets[0], { ...entry.sets[0] }] }] }
    const [started] = C.start(C.emptyState(), session, { wid: 'local', at: 10, id: 'start' })
    const [ticked, event] = C.tick(started, { ei: 0, si: 0, w: 110, r: 6, at: 20, id: 'tick' })
    const saved = C.skip(ticked, 0, 1)
    const store = createStore(storage)
    store.commit(saved, event)
    const reply = { linkId: 'L', json: JSON.stringify(snapshot), ...(profileId ? { profileId } : {}) }
    assert.equal(await syncOnce(store, async () => reply), 'ok')
    const restored = createStore(storage)
    assert.equal(restored.link.profileId, profileId || 'L')
    assert.equal(restored.link.id, 'L')
    assert.equal(restored.state.startedHere, 'local')
    assert.deepEqual(restored.state.pending, saved.pending)
    assert.deepEqual(restored.state.skipped, saved.skipped)
    assert.equal(restored.state.workout.entries[0].sets[0].done, true)
    assert.deepEqual(restored.outbox.map(e => e.id), ['tick'])
  })
}
