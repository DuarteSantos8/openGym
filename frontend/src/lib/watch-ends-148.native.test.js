// The Swift side of how a workout ends (docs/WATCH_SYNC.md, "End of a workout"), read as text: the
// app itself only compiles in CI. The rules run in watch-sync.sim3.test.js and WorkoutEndTests.swift.
import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'

const swift = f => readFileSync(new URL(`../../ios/App/${f}`, import.meta.url), 'utf8')
const body = (src, head) => { const a = src.indexOf(head); expect(a, head).toBeGreaterThan(-1); return src.slice(a, src.indexOf('\n    }\n', a)) }

describe('the end of a workout on the Apple Watch', () => {
  const store = swift('Watch/SessionStore.swift')

  it('the application context the system kept never goes past the newest snapshot applied before', () => {
    expect(body(store, 'func receiveStored(')).toContain('SnapshotOrder.acceptStored')
    // and this run goes on from that stamp, for a context that arrives after the launch
    expect(body(store, 'func receiveStored(')).toContain('if self.snapshotAt == nil { self.snapshotAt = saved }')
    // every reader of the kept context goes through it
    expect(store.match(/receivedApplicationContext\)/g)).toHaveLength(2)
    expect(store.match(/receiveStored\((WCSession\.default|session)\.receivedApplicationContext\)/g)).toHaveLength(2)
  })

  it('Finish and Discard also go with the system, after they are in the outbox', () => {
    for (const head of ['func finish(at end', 'func discard()']) {
      const b = body(store, head)
      expect(b.indexOf('handOver()')).toBeGreaterThan(b.indexOf('send(event: ev)'))
    }
  })

  it('a refused application context does not take the message with it', () => {
    const b = body(swift('App/WatchBridgePlugin.swift'), 'func sendSnapshot(')
    expect(b.indexOf('s.sendMessage(payload')).toBeGreaterThan(b.indexOf('updateApplicationContext(payload)'))
    expect(b.slice(b.indexOf('updateApplicationContext(payload)'), b.indexOf('s.sendMessage(payload'))).not.toMatch(/\breturn\b/)
  })
})
