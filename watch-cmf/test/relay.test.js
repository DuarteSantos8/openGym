import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { cleanServer, redeemPairingCode, syncRelayBox } from '../lib/relay.js'
import { SimWatch, CmfWatchClient, CmfRelayRunner } from '../lib/sim.js'

describe('openGym Watch Relay HTTP client', () => {
  it('normalizes server URLs and rejects invalid values', () => {
    assert.equal(cleanServer('gym.example.com/'), 'https://gym.example.com')
    assert.equal(cleanServer('http://192.168.1.5:8080/'), 'http://192.168.1.5:8080')
    assert.equal(cleanServer('not a url'), '')
    assert.equal(cleanServer(''), '')
  })

  it('redeems a 12-char pairing code with CMF Watch 3 Pro name', async () => {
    const calls = []
    const fakeFetch = async (url, init) => {
      calls.push({ url, init })
      return {
        status: 200,
        async json() { return { token: 'ogw_test_token', name: 'CMF Watch 3 Pro' } },
      }
    }
    const res = await redeemPairingCode('https://gym.test', 'ABCD-EFGH-2345', { fetchImpl: fakeFetch })
    assert.equal(res.ok, true)
    assert.equal(res.token, 'ogw_test_token')
    assert.equal(calls[0].url, 'https://gym.test/api/watch/redeem')
    assert.match(calls[0].init.body, /CMF Watch 3 Pro/)
  })

  it('posts queued events and handles 401 unpaired cleanly', async () => {
    const unauthFetch = async () => ({ status: 401, async json() { return {} } })
    const r = await syncRelayBox('https://gym.test', 'ogw_dead', [], { fetchImpl: unauthFetch })
    assert.equal(r.unpaired, true)
  })
})

describe('end-to-end encrypted SimWatch + CmfRelayRunner', () => {
  it('pairs over AT GETSECRET, renders workout onto watch, logs set via button, and syncs to relay', async () => {
    const watch = new SimWatch()
    const client = new CmfWatchClient(watch)
    const authkey = await client.pair()
    assert.equal(authkey.length, 16)
    assert.equal(watch.authenticated, true)

    const snapshot = {
      v: 2,
      now: Date.now(),
      unit: 'kg',
      restSec: 60,
      settings: { restHaptics: true },
      active: {
        id: 'w-sim',
        name: 'Upper',
        unit: 'kg',
        cur: 0,
        restSec: 60,
        rest: null,
        entries: [
          { id: '0025', name: 'Bench Press', mode: 'reps', restSec: 60, step: 2.5, sets: [{ w: 70, r: 8, done: false, sid: 's1' }] },
        ],
      },
    }

    const receivedEvents = []
    const fakeFetch = async (url, init) => {
      const body = JSON.parse(init.body)
      for (const ev of body.events || []) receivedEvents.push(ev)
      return {
        status: 200,
        async json() {
          return {
            accepted: (body.events || []).map(e => e.id),
            json: JSON.stringify({ ...snapshot, acked: receivedEvents.map(e => e.id) }),
            at: Date.now(),
          }
        },
      }
    }

    const runner = new CmfRelayRunner({
      client,
      server: 'https://gym.test',
      token: 'ogw_live',
      fetchImpl: fakeFetch,
    })

    await runner.syncOnce()
    assert.match(watch.state.music.track, /Bench Press/)
    assert.equal(watch.state.contacts.length, 1)

    // Watch streams live heart rate and user presses Play to complete the set
    await watch.emitHeartRate(142)
    await watch.pressButton('play')
    await runner.syncOnce()

    assert.equal(receivedEvents.length, 1)
    assert.equal(receivedEvents[0].type, 'setDone')
    assert.equal(receivedEvents[0].w, 70)
    assert.equal(receivedEvents[0].r, 8)
    assert.deepEqual(receivedEvents[0].hr, { avg: 142, max: 142 })
  })
})
