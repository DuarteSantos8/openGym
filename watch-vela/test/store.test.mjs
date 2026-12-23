import test from 'node:test'
import assert from 'node:assert/strict'
import * as S from '../src/common/core/store.js'
import * as C from '../src/common/core/session.js'

function memStorage () {
  const map = new Map()
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : ''),
    setItem: (k, v) => { map.set(k, String(v)) }
  }
}

test('store persists outbox, auth, prefs, and monotonic seq', () => {
  const mem = memStorage()
  const store = S.createStore(mem)
  assert.equal(store.isPaired, false)
  store.setAuth({ server: 'https://gym.example.com', token: 'ogw_123' })
  store.setPrefs({ keepScreenOn: true })
  assert.equal(store.nextSeq(), 1)
  assert.equal(store.nextSeq(), 2)
  store.commit(C.emptyState(), { id: 'ev-1', type: 'finish', wid: 'w-1', at: 100 })

  const reloaded = S.createStore(mem)
  assert.equal(reloaded.isPaired, true)
  assert.equal(reloaded.prefs.keepScreenOn, true)
  assert.equal(reloaded.outbox.length, 1)
  assert.equal(reloaded.nextSeq(), 3)
})

test('syncOnce settles accepted events, applies snapshot, and clears token on 401', async () => {
  const mem = memStorage()
  const store = S.createStore(mem)
  store.setAuth({ server: 'https://gym.example.com', token: 'ogw_123' })
  store.commit(C.emptyState(), { id: 'ev-1', type: 'finish', wid: 'w-1', at: 100 })

  const status = await S.syncOnce(store, async () => ({
    status: 200,
    data: JSON.stringify({
      accepted: ['ev-1'],
      json: JSON.stringify({ v: 1, now: 5000, unit: 'kg', restSec: 90, active: null, ready: null }),
      at: 5000
    })
  }), { now: 5200 })

  assert.equal(status, 'ok')
  assert.equal(store.outbox.length, 0)
  assert.equal(store.clockOff, 200)

  const revoked = await S.syncOnce(store, async () => ({ status: 401, data: '' }), { now: 6000 })
  assert.equal(revoked, 'unpaired')
  assert.equal(store.isPaired, false)
})
