import { afterEach, describe, expect, it, vi } from 'vitest'
import { armRestAlert, buildRestAlert, disarmRestAlert, REST_ALERT_ID, REST_CHANNEL_ID, REST_QUIET_CHANNEL_ID } from './rest-alert.js'

describe('buildRestAlert', () => {
  const now = 1_700_000_000_000

  it('carries the chain of a hold that runs itself, and can leave the countdown card out', () => {
    const alert = buildRestAlert({ at: now + 1000, cues: [{ dt: 3000.4, title: 'Go! Plank' }, { dt: -1, title: 'bad' }, { dt: 33_000, title: 'Hold done: Plank' }], countdown: false, now })
    expect(alert.cues).toEqual([{ dt: 3000, title: 'Go! Plank' }, { dt: 33_000, title: 'Hold done: Plank' }])
    expect(alert.countdown).toBe(false)
    expect(buildRestAlert({ at: now + 1000, now })).toMatchObject({ cues: [], countdown: true })
    expect(buildRestAlert({ at: now + 1000, cues: Array.from({ length: 40 }, (_, i) => ({ dt: i, title: 'x' })), now }).cues).toHaveLength(16)
  })

  it('carries the rest-over line and optional warn cue as given, or null', () => {
    const line = { text: 'Rest is over', lang: 'en-GB', rate: 1, pitch: 1, volume: 0.8, voice: '' }
    const warn = { at: now + 80_000, text: '10 seconds' }
    const built = buildRestAlert({ at: now + 90_000, line, warn, now })
    expect(built.line).toBe(line)
    expect(built.warn).toBe(warn)
    expect(buildRestAlert({ at: now + 1000, now }).line).toBe(null)
    expect(buildRestAlert({ at: now + 1000, now }).warn).toBeUndefined()
  })

  it('schedules a public notification', () => {
    const alert = buildRestAlert({ at: now + 90_000, title: 'Rest’s over. Next set!', sound: true, now })
    expect(alert).toMatchObject({
      id: REST_ALERT_ID,
      channelId: REST_CHANNEL_ID,
      title: 'Rest’s over. Next set!',
      at: now + 90_000,
      allowWhileIdle: true,
      countdownTitle: 'Rest',
      totalMs: 90_000,
      sound: true,
      localOnly: false,
      visibility: 'public',
      importance: 'high',
    })
  })

  it('paints the notification with the chosen accent, not the default green', () => {
    const alert = buildRestAlert({ at: now + 1000, accent: 'red', now })
    expect(alert.accent).toBe((0xff000000 | 0xff453a) >>> 0)
    expect(alert.ink).toBe((0xff000000 | 0xffffff) >>> 0)
  })

  it('still schedules when sound is off', () => {
    expect(buildRestAlert({ at: now + 1000, sound: false, now }).sound).toBe(false)
  })

  // Discord "Rest Timer Sound Notification too Quiet": the locked phone played the old beeps
  // whatever Settings → Sound said. The chime is the default; only `true` picks the classic beeps.
  it('carries Settings → Sound to the native tone, chime by default', () => {
    expect(buildRestAlert({ at: now + 1000, now }).classic).toBe(false)
    expect(buildRestAlert({ at: now + 1000, classic: true, now }).classic).toBe(true)
    expect(buildRestAlert({ at: now + 1000, classic: 'kind', now }).classic).toBe(false)
  })

  // #306: more sounds to pick from. `tone` names the one; `classic` stays for an older app shell.
  it('names the picked sound for the native side, with classic set for the classic beeps only', () => {
    expect(buildRestAlert({ at: now + 1000, now })).toMatchObject({ tone: 'chime', classic: false })
    expect(buildRestAlert({ at: now + 1000, tone: 'bell', now })).toMatchObject({ tone: 'bell', classic: false })
    expect(buildRestAlert({ at: now + 1000, tone: 'classic', now })).toMatchObject({ tone: 'classic', classic: true })
    expect(buildRestAlert({ at: now + 1000, classic: true, now })).toMatchObject({ tone: 'classic', classic: true })
    for (const junk of ['kazoo', 'constructor', 7]) expect(buildRestAlert({ at: now + 1000, tone: junk, now }).tone).toBe('chime')
  })

  // A channel keeps the vibration it was created with, so Vibrate off cannot switch 'rest-over'
  // off: that end goes out on a channel that never buzzes.
  it('buzzes on the rest channel by default, and uses the quiet one when Vibrate is off', () => {
    expect(buildRestAlert({ at: now + 1000, now })).toMatchObject({ vibrate: true, channelId: REST_CHANNEL_ID })
    expect(buildRestAlert({ at: now + 1000, vibrate: false, now })).toMatchObject({ vibrate: false, channelId: REST_QUIET_CHANNEL_ID })
    expect(REST_QUIET_CHANNEL_ID).not.toBe(REST_CHANNEL_ID)
  })

  it('refuses a deadline that has already passed', () => {
    expect(buildRestAlert({ at: now, now })).toBe(null)
    expect(buildRestAlert({ at: now - 1, now })).toBe(null)
  })
})

describe('rest alert outside the mobile build', () => {
  it('does not schedule an alarm, so the caller keeps the server push', async () => {
    await expect(armRestAlert(Date.now() + 90_000, { title: 'Rest over', sound: true })).resolves.toBe(false)
    disarmRestAlert()
  })
})

describe('setLockedAudioNative & native warn forwarding', () => {
  afterEach(() => { vi.doUnmock('./mobile.js'); vi.doUnmock('@capacitor/core'); vi.resetModules() })

  it('calls RestAlert.setLockedAudio on mobile and deduplicates identical state updates, and forwards warn to schedule', async () => {
    vi.resetModules()
    const setLockedAudio = vi.fn(() => Promise.resolve({ ok: true }))
    const schedule = vi.fn(() => Promise.resolve())
    vi.doMock('./mobile.js', () => ({ MOBILE: true, nativePlatform: () => Promise.resolve('ios'), onAppActive: vi.fn() }))
    vi.doMock('@capacitor/core', () => ({ registerPlugin: () => ({ setLockedAudio, schedule }) }))
    const mod = await import('./rest-alert.js')
    await mod.setLockedAudioNative(true)
    await mod.setLockedAudioNative(true)
    await mod.setLockedAudioNative(false)
    expect(setLockedAudio.mock.calls).toEqual([[{ active: true }], [{ active: false }]])

    const now = Date.now()
    const warn = { at: now + 80_000, text: '10 seconds' }
    await mod.armRestAlert(now + 90_000, { title: 'Rest over', warn, muted: true, line: { text: 'Rest is over', volume: 0.7 } })
    expect(schedule).toHaveBeenCalledWith(expect.objectContaining({ warn, muted: true, line: { text: 'Rest is over', volume: 0.7 } }))
  })

  it('does not cache failed setLockedAudio, shares identical in-flight calls, and serializes opposing requests', async () => {
    vi.resetModules()
    const deferred = () => { let resolve; const p = new Promise(r => { resolve = r }); return { p, resolve } }
    const tick = () => new Promise(r => setTimeout(r, 0))
    const calls = []
    const gates = []
    const setLockedAudio = vi.fn(arg => {
      calls.push(arg.active)
      const g = deferred()
      gates.push(g)
      return g.p
    })
    vi.doMock('./mobile.js', () => ({ MOBILE: true, nativePlatform: () => Promise.resolve('ios'), onAppActive: vi.fn() }))
    vi.doMock('@capacitor/core', () => ({ registerPlugin: () => ({ setLockedAudio }) }))
    const mod = await import('./rest-alert.js')

    // Identical concurrent calls share one native invocation; failure is not cached.
    const a = mod.setLockedAudioNative(true)
    const b = mod.setLockedAudioNative(true)
    await tick()
    expect(calls).toEqual([true])
    gates[0].resolve({ ok: false })
    await expect(Promise.all([a, b])).resolves.toEqual([false, false])

    // A later enable retries native since the first failed.
    const c = mod.setLockedAudioNative(true)
    await tick()
    expect(calls).toEqual([true, true])
    gates[1].resolve({ ok: true })
    await expect(c).resolves.toBe(true)

    // Opposing concurrent requests run strictly in order, and an earlier completion cannot skip or confirm the newer one.
    const d = mod.setLockedAudioNative(false)
    const e = mod.setLockedAudioNative(true)
    await tick()
    expect(calls).toEqual([true, true, false])
    gates[2].resolve({ ok: true })
    await tick()
    expect(calls).toEqual([true, true, false, true])
    gates[3].resolve({ ok: true })
    await expect(Promise.all([d, e])).resolves.toEqual([true, true])

    // Confirmed true now deduplicates.
    await expect(mod.setLockedAudioNative(true)).resolves.toBe(true)
    expect(calls).toEqual([true, true, false, true])
  })
})
