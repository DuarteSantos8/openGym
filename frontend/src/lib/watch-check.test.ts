import { describe, expect, it } from 'vitest'
import { watchDetails, watchNext, watchSteps } from './watch-check.ts'
import type { CheckLink, CheckInput } from './watch-check.ts'

const NOW = Date.UTC(2026, 11, 23, 12)
const states = (i: CheckInput) => Object.fromEntries(watchSteps(i).map(s => [s.id, s.state]))

describe('what the phone knows about a watch', () => {
  it('nothing while it has not answered, and nothing certain while the link still starts', () => {
    expect(watchSteps({ kind: 'apple', link: null })).toEqual([])
    expect(states({ kind: 'apple', link: { supported: true, activated: false, paired: false, installed: false } }))
      .toEqual({ paired: 'unknown', app: 'unknown', reach: 'unknown', heard: 'unknown', sent: 'unknown' })
  })

  it('an Apple Watch in step', () => {
    const link = { supported: true, activated: true, paired: true, installed: true, reachable: true, sentAt: NOW, heardAt: NOW - 1000 }
    const steps = watchSteps({ kind: 'apple', link, ping: { ok: true, ms: 41.6 } })
    expect(steps.every(s => s.state === 'ok')).toBe(true)
    expect(steps.find(s => s.id === 'reach')!.ms).toBe(42)
    expect(watchNext(steps)).toBe('fine')
    expect(watchNext(steps, { enabled: false })).toBe('enable')
  })

  it('in reach without an answer to the test message is not a yes', () => {
    const steps = watchSteps({ kind: 'wear', link: { supported: true, paired: true, installed: true, reachable: true, sentAt: NOW, heardAt: NOW }, ping: { ok: false } })
    expect(steps.find(s => s.id === 'reach')).toEqual({ id: 'reach', state: 'unknown', failed: true })
    expect(watchNext(steps)).toBe(null)
  })

  it('an older phone app keeps no times: unknown, but the watch’s own check-in counts', () => {
    const link: CheckLink = { supported: true, paired: true, installed: true, reachable: false }
    expect(states({ kind: 'wear', link })).toMatchObject({ heard: 'unknown', sent: 'unknown' })
    expect(watchSteps({ kind: 'wear', link, status: { at: 5 } }).find(s => s.id === 'heard')).toEqual({ id: 'heard', state: 'ok', at: 5 })
    expect(watchNext(watchSteps({ kind: 'wear', link: { ...link, heardAt: 0 } }))).toBe('open')
  })

  it('no Play services: not a word about the watch itself', () => {
    expect(states({ kind: 'wear', link: { supported: false, paired: false, installed: false, reachable: false } })).toMatchObject({ companion: 'no', paired: 'unknown', app: 'unknown', reach: 'unknown' })
  })

  it('a Garmin: only one in reach can say openGym is missing, and a failed send is not delivered', () => {
    const away: CheckLink = { state: 'ready', devices: [{ connected: false }], heardAt: 0, deliveredAt: 0 }
    expect(states({ kind: 'garmin', link: away })).toEqual({ companion: 'ok', paired: 'ok', app: 'unknown', reach: 'no', heard: 'no', sent: 'no' })
    expect(states({ kind: 'garmin', link: { state: 'ready', devices: [{ connected: true, installed: false }] } })).toMatchObject({ app: 'no', reach: 'ok', heard: 'unknown', sent: 'unknown' })
    const failed = watchSteps({ kind: 'garmin', link: { ...away, installed: true, deliveredAt: 9, lastSend: 'FAILURE_DURING_TRANSFER' } })
    expect(failed.at(-1)).toEqual({ id: 'sent', state: 'no', at: 9, failed: true })
    // Delivered, on either phone (Android's word, the iPhone's code).
    for (const lastSend of ['SUCCESS', '0', '']) expect(states({ kind: 'garmin', link: { ...away, deliveredAt: 9, lastSend } }).sent).toBe('ok')
    expect(states({ kind: 'garmin', link: { state: 'no-gcm', devices: [] } })).toMatchObject({ companion: 'no', paired: 'unknown' })
    // The iPhone's link is up before a watch was picked: that says nothing about Garmin Connect.
    expect(states({ kind: 'garmin', link: { state: 'idle', picker: true, devices: [] } })).toMatchObject({ companion: 'unknown', paired: 'no' })
  })

  it('a Zepp watch: a server that does not answer leaves the rest unknown', () => {
    expect(states({ kind: 'zepp', link: { supported: false } })).toEqual({ companion: 'no', paired: 'unknown', reach: 'unknown', heard: 'unknown', sent: 'unknown' })
  })
})

describe('the details for a bug report', () => {
  const base = { version: '1.4.8', environment: 'openGym app on Android 16', enabled: true, now: NOW }
  it('hold versions, states and times, and no watch name', () => {
    const link = { state: 'ready', installed: true, deliveredAt: NOW - 60000, heardAt: 0, lastSend: 'SUCCESS', devices: [{ id: '1', name: 'Anna’s Fenix', connected: true, installed: true }] }
    const text = watchDetails({ kind: 'garmin', link }, { ...base, channel: 'play' })
    expect(text).toContain('openGym watch check: Garmin\nApp: 1.4.8, openGym app on Android 16, play')
    expect(text).toContain('Last workout state delivered to the watch: 2026-12-23T11:59:00Z')
    expect(text).toContain('Last message from the watch: never')
    expect(text).toContain('Garmin link: ready, watches: 1, last send: SUCCESS')
    expect(text).not.toMatch(/Anna|Fenix/)
  })
  it('say unknown where nobody knows', () => {
    const text = watchDetails({ kind: 'apple', link: { supported: true, activated: false }, status: { at: 0, version: null } }, base)
    expect(text).toContain('Watch app: unknown')
    expect(text).toContain('Watch paired: unknown')
    expect(text).toContain('Last workout state handed to iOS for the watch: unknown')
    expect(text).toContain('still starting')
  })
})
