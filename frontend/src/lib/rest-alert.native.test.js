// The Capacitor side of the rest alert (#296). Both phone apps have a RestAlert plugin
// (RestAlertPlugin.java, RestAlertPlugin.swift); anywhere else nothing may be registered, and the
// listener this file adds at startup must not reject with nothing to catch it. On Android
// the plugin is a Capacitor proxy that answers `then` with a native call that never settles, so
// it must never become the value of a promise (the Coach hang, #42): here that would hang every
// rest alert call.
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { readFileSync } from 'node:fs'

const h = vi.hoisted(() => {
  vi.stubEnv('VITE_MOBILE', '1')   // lib/mobile.js: MOBILE = import.meta.env.VITE_MOBILE === '1'
  const store = new Map()
  vi.stubGlobal('localStorage', { getItem: k => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, String(v)), clear: () => store.clear() })
  return { platform: 'android', calls: [], registerPlugin: null, perm: 'granted', request: null, speakResult: undefined, args: {} }
})

// Shaped like the proxy registerPlugin() returns: every property is a native method, `then`
// included, and that one never calls back. Off the phone every method rejects, as Capacitor's do
// for a plugin the platform does not have.
const pluginProxy = () => new Proxy({}, {
  get: (_, prop) => {
    if (prop === 'then') return () => new Promise(() => {})
    return (...args) => {
      h.calls.push(String(prop))
      h.args[String(prop)] = args[0]
      if (prop === 'speak' && h.speakResult !== undefined) return Promise.resolve(h.speakResult)
      if (h.platform !== 'android' && h.platform !== 'ios') return Promise.reject(new Error(`"RestAlert.${String(prop)}()" is not implemented on ${h.platform}`))
      return Promise.resolve(prop === 'addListener' ? { remove: async () => {} } : undefined)
    }
  },
})

vi.mock('@capacitor/core', () => ({
  Capacitor: { getPlatform: () => h.platform },
  registerPlugin: (...args) => h.registerPlugin(...args),
}))
vi.mock('@capacitor/local-notifications', () => ({
  LocalNotifications: {
    checkPermissions: async () => ({ display: h.perm }),
    requestPermissions: (...args) => (h.request ? h.request(...args) : Promise.resolve({ display: 'granted' })),
  },
}))

// Transforming what rest-alert.js pulls in (mobile.js → history.js → exercises.js and its 1 MB
// table) takes seconds on a cold worker, and a busy machine pushed that past the first test's
// timeout. Done here, while the file is collected, no test is billed for it; vi.resetModules()
// below runs the modules again but keeps their transform, so every import stays a fresh start.
await Promise.all([import('./mobile.js'), import('./accent.js'), import('./rest-sounds.js')])

const settle = async () => { for (let i = 0; i < 10; i++) await new Promise(r => setTimeout(r, 0)) }

const unhandled = []
const onUnhandled = reason => unhandled.push(reason)

beforeEach(() => {
  vi.resetModules()
  h.calls = []
  h.registerPlugin = vi.fn(() => pluginProxy())
  h.perm = 'granted'
  h.request = null
  h.speakResult = undefined
  h.args = {}
  localStorage.clear()
  unhandled.length = 0
  process.on('unhandledRejection', onUnhandled)
})
// One listener per test, taken off after it: added in every beforeEach and only removed in
// afterAll, twenty of them tripped Node's MaxListeners warning in a full run.
afterEach(() => { process.off('unhandledRejection', onUnhandled) })
afterAll(() => { vi.unstubAllEnvs() })

describe('the rest alert in the iOS app', () => {
  it('schedules the end on the phone, like Android, and rejects nothing', async () => {
    h.platform = 'ios'
    const alert = await import('./rest-alert.js')
    await expect(alert.armRestAlert(Date.now() + 90_000, { totalSec: 90 })).resolves.toBe(true)
    alert.holdRestAlert(60, 90)
    alert.disarmRestAlert()
    await settle()
    expect(h.registerPlugin).toHaveBeenCalledTimes(1)
    expect(h.calls).toEqual(expect.arrayContaining(['schedule', 'hold', 'cancel']))
    expect(unhandled).toEqual([])
  })
})

describe('the rest alert in a browser shell', () => {
  it('registers nothing, rejects nothing and leaves the end to the server push', async () => {
    h.platform = 'web'
    const alert = await import('./rest-alert.js')
    await expect(alert.armRestAlert(Date.now() + 90_000, { totalSec: 90 })).resolves.toBe(false)
    alert.holdRestAlert(60, 90)
    alert.setRestAccent('red')
    alert.disarmRestAlert()
    await settle()
    expect(h.registerPlugin).not.toHaveBeenCalled()
    expect(h.calls).toEqual([])
    expect(unhandled).toEqual([])
  })
})

describe('the rest alert in the Android app', () => {
  it('reaches the plugin without ever waiting on the proxy, and registers it once', async () => {
    h.platform = 'android'
    const alert = await import('./rest-alert.js')
    await expect(alert.armRestAlert(Date.now() + 90_000, { totalSec: 90 })).resolves.toBe(true)
    alert.holdRestAlert(60, 90)
    alert.setRestAccent('red')
    alert.disarmRestAlert()
    await settle()
    expect(h.registerPlugin).toHaveBeenCalledTimes(1)
    expect(h.calls).toContain('addListener')
    expect(h.calls.filter(c => c !== 'addListener')).toEqual(['schedule', 'hold', 'setAccent', 'cancel'])
    expect(unhandled).toEqual([])
  })

  it('passes what the notification needs: the end, the whole rest, the labels and the accent', async () => {
    h.platform = 'android'
    const schedule = vi.fn(async () => {})
    h.registerPlugin = vi.fn(() => new Proxy({}, {
      get: (_, prop) => prop === 'then' ? () => new Promise(() => {}) : prop === 'schedule' ? schedule : async () => ({ remove: async () => {} }),
    }))
    const alert = await import('./rest-alert.js')
    const at = Date.now() + 90_000
    await alert.armRestAlert(at, { totalSec: 90, accent: 'red', sound: false })
    expect(schedule).toHaveBeenCalledWith(expect.objectContaining({
      at, totalMs: 90_000, sound: false, title: 'Rest’s over. Next set!', pause: 'Pause', resume: 'Resume', skip: 'Skip',
      accent: (0xff000000 | 0xff453a) >>> 0, ink: 0xffffffff,
    }))
  })

  // Settings → Vibrate off, with the phone locked: the notification still buzzed the whole
  // pattern, and so did the stand-in buzz where notifications are off, because neither was told.
  it('tells the plugin whether the end may buzz, on a channel that matches', async () => {
    h.platform = 'android'
    const schedule = vi.fn(async () => {})
    h.registerPlugin = vi.fn(() => new Proxy({}, {
      get: (_, prop) => prop === 'then' ? () => new Promise(() => {}) : prop === 'schedule' ? schedule : async () => ({ remove: async () => {} }),
    }))
    const alert = await import('./rest-alert.js')
    await alert.armRestAlert(Date.now() + 90_000, { totalSec: 90 })
    expect(schedule).toHaveBeenLastCalledWith(expect.objectContaining({ vibrate: true, channelId: 'rest-over' }))
    await alert.armRestAlert(Date.now() + 90_000, { totalSec: 90, vibrate: false })
    expect(schedule).toHaveBeenLastCalledWith(expect.objectContaining({ vibrate: false, channelId: 'rest-over-quiet' }))
  })
})

// #375: "Vibrate when the phone is on silent".
describe('the alarm buzz in the Android app', () => {
  const capture = () => {
    const calls = {}
    h.registerPlugin = vi.fn(() => new Proxy({}, {
      get: (_, prop) => {
        if (prop === 'then') return () => new Promise(() => {})
        return async (...args) => { (calls[prop] = calls[prop] || []).push(args[0]); return prop === 'addListener' ? { remove: async () => {} } : undefined }
      },
    }))
    return calls
  }

  it('tells the alarm to buzz as an alarm only with Vibrate on', async () => {
    h.platform = 'android'
    const calls = capture()
    const alert = await import('./rest-alert.js')
    await alert.armRestAlert(Date.now() + 90_000, { totalSec: 90, alarmBuzz: true })
    expect(calls.schedule.at(-1)).toMatchObject({ vibrate: true, alarmBuzz: true })
    await alert.armRestAlert(Date.now() + 90_000, { totalSec: 90, vibrate: false, alarmBuzz: true })
    expect(calls.schedule.at(-1)).toMatchObject({ vibrate: false, alarmBuzz: false })
    await alert.armRestAlert(Date.now() + 90_000, { totalSec: 90 })
    expect(calls.schedule.at(-1)).toMatchObject({ alarmBuzz: false })
  })

  it('lights the screen at the end unless Settings says off (#1475)', async () => {
    h.platform = 'android'
    const calls = capture()
    const alert = await import('./rest-alert.js')
    await alert.armRestAlert(Date.now() + 90_000, { totalSec: 90 })
    expect(calls.schedule.at(-1)).toMatchObject({ lightScreen: true })
    await alert.armRestAlert(Date.now() + 90_000, { totalSec: 90, lightScreen: false })
    expect(calls.schedule.at(-1)).toMatchObject({ lightScreen: false })
  })

  it('hands the plugin the end tone Settings → Sound picked', async () => {
    h.platform = 'android'
    const calls = capture()
    const alert = await import('./rest-alert.js')
    await alert.armRestAlert(Date.now() + 90_000, { totalSec: 90, sound: true })
    expect(calls.schedule.at(-1)).toMatchObject({ sound: true, classic: false })
    await alert.armRestAlert(Date.now() + 90_000, { totalSec: 90, sound: true, classic: true })
    expect(calls.schedule.at(-1)).toMatchObject({ sound: true, classic: true, tone: 'classic' })
    await alert.armRestAlert(Date.now() + 90_000, { totalSec: 90, sound: true, tone: 'whistle' })
    expect(calls.schedule.at(-1)).toMatchObject({ sound: true, classic: false, tone: 'whistle' })
  })

  it('buzzAsAlarm reaches the plugin with the pattern and answers true', async () => {
    h.platform = 'android'
    const calls = capture()
    const alert = await import('./rest-alert.js')
    await expect(alert.buzzAsAlarm([200, 100, 200])).resolves.toBe(true)
    expect(calls.buzz).toEqual([{ pattern: [200, 100, 200] }])
    await expect(alert.buzzAsAlarm([])).resolves.toBe(false)
    expect(calls.buzz).toHaveLength(1)
  })

  // #1007: the end's own time goes with the tone, so Android rings a rest once when the alarm
  // already did and a thawed page catches up a moment later.
  it('toneNative names the end it is for, and leaves it out without one', async () => {
    h.platform = 'android'
    const calls = capture()
    const alert = await import('./rest-alert.js')
    await expect(alert.toneNative('bell', { at: 1_700_000_000_000.4 })).resolves.toBe(true)
    await expect(alert.toneNative('chime')).resolves.toBe(true)
    expect(calls.tone).toEqual([{ kind: 'bell', onSilent: false, at: 1_700_000_000_000 }, { kind: 'chime', onSilent: false }])
  })

  it('answers false in a browser shell without touching any plugin', async () => {
    h.platform = 'web'
    const alert = await import('./rest-alert.js')
    await expect(alert.buzzAsAlarm([200, 100, 200])).resolves.toBe(false)
    expect(h.registerPlugin).not.toHaveBeenCalled()
    expect(unhandled).toEqual([])
  })
})

// The native half cannot run here; what it must do with the flag is read off its source.
describe('the Android side of Vibrate off', () => {
  const src = name => readFileSync(new URL(`../../android/app/src/main/java/ch/duartesantos/opengym/${name}.java`, import.meta.url), 'utf8')
  const alert = src('RestAlert')

  it('reads the flag from the page, defaulting to on for an older page', () => {
    expect(src('RestAlertPlugin')).toMatch(/call\.getBoolean\("vibrate", Boolean\.TRUE\)/)
  })

  it('posts on a channel created without vibration, and only buzzes by hand when allowed to', () => {
    expect(alert).toMatch(/QUIET_CHANNEL_ID = "rest-over-quiet"/)
    expect(alert).toMatch(/if \(!vibrate\) return QUIET_CHANNEL_ID;/)
    expect(alert).toMatch(/channel\.enableVibration\(false\)/)
    expect(alert).toMatch(/if \(!shown && vibrate\) vibrateFallback\(ctx\);/)
    expect(alert).toMatch(/if \(vibrate\) b\.setVibrate\(VIBRATE\);/)
    expect(alert.match(/\.setVibrate\(/g)).toHaveLength(1)
  })

  it('keeps the flag for an end the countdown or a moved alarm fires', () => {
    // fireFromCountdown and updateAlarm build their own intents from the last schedule.
    expect(alert.match(/intent\.putExtra\("vibrate", lastVibrate\);/g)).toHaveLength(2)
    expect(alert).toMatch(/intent\.putExtra\("vibrate", vibrate\);/)
  })
})

describe('the Android side of the alarm buzz (#375)', () => {
  const src = name => readFileSync(new URL(`../../android/app/src/main/java/ch/duartesantos/opengym/${name}.java`, import.meta.url), 'utf8')
  const alert = src('RestAlert')
  const plugin = src('RestAlertPlugin')

  it('reads the flag from the page, off for an older page, and offers buzz()', () => {
    expect(plugin).toMatch(/call\.getBoolean\("alarmBuzz", Boolean\.FALSE\)/)
    expect(plugin).toMatch(/@PluginMethod\s+public void buzz\(PluginCall call\)/)
  })

  it('buzzes with the alarm usage, on every API level the app runs on', () => {
    expect(alert).toMatch(/VibrationAttributes\.createForUsage\(VibrationAttributes\.USAGE_ALARM\)/)
    expect(alert).toMatch(/setUsage\(AudioAttributes\.USAGE_ALARM\)/)
  })

  it('posts the notification on the quiet channel then, so the ringer-on phone buzzes once', () => {
    expect(alert).toMatch(/boolean vibrate = intent\.getBooleanExtra\("vibrate", true\) && !alarmBuzz;/)
    expect(alert).toMatch(/if \(alarmBuzz\) buzz\(ctx, VIBRATE\);/)
    expect(alert.match(/intent\.putExtra\("alarmBuzz", lastAlarmBuzz\);/g)).toHaveLength(2)
  })
})

// Fresh install, notifications not decided yet: the first rest pops the permission dialog. The
// QA left the app with the dialog open; the alarm waited behind the answer, so nothing rang, and
// once answered the schedule was refused ("at must be in the future") and blocked what followed.
describe('the notification permission never holds the rest alarm back', () => {
  const capture = () => {
    const calls = {}
    h.registerPlugin = vi.fn(() => new Proxy({}, {
      get: (_, prop) => {
        if (prop === 'then') return () => new Promise(() => {})
        return async (...args) => { (calls[prop] = calls[prop] || []).push(args[0]); return prop === 'addListener' ? { remove: async () => {} } : undefined }
      },
    }))
    return calls
  }

  it('schedules the alarm while the permission dialog is still open', async () => {
    h.platform = 'android'
    h.perm = 'prompt'
    h.request = vi.fn(() => new Promise(() => {}))   // the dialog nobody answers
    const calls = capture()
    const alert = await import('./rest-alert.js')
    await expect(alert.armRestAlert(Date.now() + 60_000, { totalSec: 60, alarmBuzz: true })).resolves.toBe(true)
    expect(calls.schedule).toHaveLength(1)
    expect(calls.schedule[0]).toMatchObject({ alarmBuzz: true })
    alert.disarmRestAlert()
    await expect(alert.armRestAlert(Date.now() + 60_000, { totalSec: 60 })).resolves.toBe(true)
    await settle()
    expect(calls.cancel).toHaveLength(1)
    expect(calls.schedule).toHaveLength(2)
    expect(h.request).toHaveBeenCalledTimes(1)
  })

  it('skips an end that passed before its turn instead of failing and blocking the next one', async () => {
    h.platform = 'android'
    const schedule = vi.fn(async a => { if (!(a.at > Date.now())) throw new Error('at must be in the future') })
    let release
    const gate = new Promise(r => { release = r })
    h.registerPlugin = vi.fn(() => new Proxy({}, {
      get: (_, prop) => prop === 'then' ? () => new Promise(() => {})
        : prop === 'schedule' ? schedule
        : prop === 'hold' ? () => gate
        : async () => ({ remove: async () => {} }),
    }))
    const alert = await import('./rest-alert.js')
    // Only the clock is faked: the chain runs on real promises. Moving it past the end is what
    // a slow bridge call does, without sleeping for it.
    vi.useFakeTimers({ toFake: ['Date'] })
    try {
      alert.holdRestAlert(30, 60)                     // a slow bridge call ahead in the chain
      const late = alert.armRestAlert(Date.now() + 30, { totalSec: 1 })
      vi.setSystemTime(Date.now() + 60)
      release()
      await expect(late).resolves.toBe(false)
      expect(schedule).not.toHaveBeenCalled()
      await expect(alert.armRestAlert(Date.now() + 60_000, { totalSec: 60 })).resolves.toBe(true)
      expect(schedule).toHaveBeenCalledTimes(1)
    } finally { vi.useRealTimers() }
  })

  it('asks once, and after a "Don\'t allow" never again, not even after a restart', async () => {
    h.platform = 'android'
    h.perm = 'prompt'
    h.request = vi.fn(async () => { h.perm = 'prompt-with-rationale'; return { display: 'denied' } })
    capture()
    let alert = await import('./rest-alert.js')
    for (let i = 0; i < 3; i++) await expect(alert.armRestAlert(Date.now() + 60_000, { totalSec: 60, alarmBuzz: true })).resolves.toBe(true)
    await settle()
    expect(h.request).toHaveBeenCalledTimes(1)
    vi.resetModules()                                 // the app is started again
    alert = await import('./rest-alert.js')
    await expect(alert.armRestAlert(Date.now() + 60_000, { totalSec: 60 })).resolves.toBe(true)
    await settle()
    expect(h.request).toHaveBeenCalledTimes(1)
  })

  // On the emulator: Home pressed with the dialog open closes it, requestPermissions answers
  // "denied", and the permission still reads 'prompt'. Nobody said no; the next launch asks.
  it('a dialog closed by leaving the app is not a "Don\'t allow": asked again next launch, not this session', async () => {
    h.platform = 'android'
    h.perm = 'prompt'
    h.request = vi.fn(async () => ({ display: 'denied' }))
    capture()
    let alert = await import('./rest-alert.js')
    await alert.armRestAlert(Date.now() + 60_000, { totalSec: 60 })
    await alert.armRestAlert(Date.now() + 60_000, { totalSec: 60 })
    await settle()
    expect(h.request).toHaveBeenCalledTimes(1)
    expect(localStorage.getItem('gym_rest_notif_asked')).toBeNull()
    vi.resetModules()
    alert = await import('./rest-alert.js')
    await alert.armRestAlert(Date.now() + 60_000, { totalSec: 60 })
    await settle()
    expect(h.request).toHaveBeenCalledTimes(2)
  })

  it('does not ask when notifications are already allowed or turned off', async () => {
    h.platform = 'android'
    h.request = vi.fn(async () => ({ display: 'granted' }))
    capture()
    for (const perm of ['granted', 'denied']) {
      vi.resetModules()
      h.perm = perm
      const alert = await import('./rest-alert.js')
      await alert.armRestAlert(Date.now() + 60_000, { totalSec: 60 })
      await settle()
    }
    expect(h.request).not.toHaveBeenCalled()
  })
})

// Discord (baodor): the iPhone app paused the music when the rest sound played. The app's session
// must always be a mixing one: .ambient at rest, and .playback (for "Play even on silent") only
// with .mixWithOthers and .duckOthers, back to .ambient after the tone.
describe('iPhone: the rest tone never stops the music', () => {
  const swift = readFileSync(new URL('../../ios/App/App/RestAlertPlugin.swift', import.meta.url), 'utf8')

  it('sets the mixing .ambient session at load and whenever it lets go', () => {
    expect(swift).toMatch(/static func mixWithMusic\(\)\s*\{\s*try\? AVAudioSession\.sharedInstance\(\)\.setCategory\(\.ambient/)
    // at load, in letGo after the last sound of ours ended (Reddit, v1.4.5), when a sounding shape
    // is refused, before any sound while the session is .soloAmbient (which stops the music),
    // and when the locked-audio background carrier stops.
    expect(swift.match(/RestAlertPlugin\.mixWithMusic\(\)/g)).toHaveLength(5)
    expect(swift).toMatch(/category == \.soloAmbient \{\s*if let shape = ledger\.activeShape, shape\.category == \.playback \{ apply\(\.activate\(shape\)\) \} else \{ RestAlertPlugin\.mixWithMusic\(\) \}/)
    // a refused activation: the category that took stays (onSilent keeps .playback) and is not
    // recorded as active, so the next cue tries again; a refused category gets the mixing kind
    expect(swift).toMatch(/\} catch \{[^}]*?if session\.category != shape\.avCategory \{ RestAlertPlugin\.mixWithMusic\(\) \}\s*ledger\.didFailActivation\(\)/)
    expect(swift).toMatch(/private func letGo\(attempt: Int\) \{\s*guard ledger\.isIdle, ledger\.holdsSession else/)
    // The catch of apply's activation, cut out whole: it records the failure, never an activation.
    const activate = swift.slice(swift.indexOf('case .activate(let shape):'), swift.indexOf('case .deactivate('))
    const refused = activate.slice(activate.indexOf('} catch {'))
    expect(refused).toMatch(/ledger\.didFailActivation\(\)/)
    expect(refused).not.toMatch(/didActivate\(/)
    expect(swift).toMatch(/private func letGo\(attempt: Int\)[\s\S]*?setActive\(false, options: \[\.notifyOthersOnDeactivation\]\)[\s\S]*?mixWithMusic/)
  })

  it('every session change goes through the ledger, whose shapes all mix', () => {
    // Resting .ambient, apply's shape.avCategory, plus the locked-audio keep-alive unducking/carrier (.playback + .mixWithOthers).
    expect(swift.match(/setCategory\(/g)).toHaveLength(4)
    expect(swift).toMatch(/let activeMode: AVAudioSession\.Mode = lockedAudioWanted \? \.default : shape\.avMode/)
    expect(swift).toMatch(/setCategory\(shape\.avCategory, mode: activeMode, options: shape\.avOptions\)/)
    expect(swift).toMatch(/let effectiveSilent = onSilent \|\| lockedAudioWanted/)
    expect(swift).not.toMatch(/setCategory\(\.soloAmbient/)
    for (const m of swift.matchAll(/setCategory\(\.playback[^\n]*/g)) {
      expect(m[0]).toMatch(/options: \[\.mixWithOthers\]/)
    }
    const bridge = readFileSync(new URL('../../ios/App/App/WatchBridgePlugin.swift', import.meta.url), 'utf8')
    expect(bridge).not.toMatch(/LockedCueSpike|interruptSpokenAudioAndMixWithOthers/)
    expect(swift).toMatch(/call\.getBool\("onSilent"\) \?\? false/)
    expect(swift).toMatch(/usesApplicationAudioSession = true/)
    // Nothing deactivates outside letGo and endKeepAlive, so nothing lets go while another sound of ours plays.
    expect(swift.match(/setActive\(false/g)).toHaveLength(2)
    const core = readFileSync(new URL('../../ios/App/CueAudioCore/Sources/CueAudioCore/CueAudioLedger.swift', import.meta.url), 'utf8')
    expect(core).toMatch(/category: \.playback, mode: speechOnly \? \.voicePrompt : \.standard, mixWithOthers: true, duckOthers: true/)
    expect(core).not.toMatch(/import (UIKit|AVFoundation)/)
  })

  it('the app project compiles the ledger in and CI tests it', () => {
    const pbx = readFileSync(new URL('../../ios/App/App.xcodeproj/project.pbxproj', import.meta.url), 'utf8')
    expect(pbx).toMatch(/CueAudioLedger\.swift in Sources/)
    const ci = readFileSync(new URL('../../../.github/workflows/ios.yml', import.meta.url), 'utf8')
    expect(ci).toMatch(/working-directory: frontend\/ios\/App\/CueAudioCore/)
  })
})

// A set logged on the Lock Screen during a timed hold books the next rest's alarm under "opengym.rest"
// (tick), then RestAlertPlugin's queued autoStopped block runs. It may only take the chain's own alerts
// back: removing the rest's id wiped that fresh alarm, and post() then rang the old hold's end or nothing.
describe('iPhone: Stop auto and a set logged in a hold keep the rest alarm the Lock Screen booked', () => {
  const swift = readFileSync(new URL('../../ios/App/App/RestAlertPlugin.swift', import.meta.url), 'utf8')
  const body = swift.slice(swift.indexOf('@objc private func autoStopped()'), swift.indexOf('@objc private func watchRest'))

  it('takes back the chain\'s alert ids only, and does not post again', () => {
    expect(body).toMatch(/self\.withdraw\(RestAlertPlugin\.cueIds\)/)
    expect(body).not.toMatch(/self\.withdraw\(\)|self\.post\(\)/)
  })
})

// Spoken cues (v1.4.5, lib/spoken-cues.js): the phone's own voice, ducking the music like the tone.
describe('spoken cues through the phone', () => {
  it('hands the line to the plugin and answers true, false in a browser shell', async () => {
    h.platform = 'android'
    let alert = await import('./rest-alert.js')
    await expect(alert.speakNative('Set 2, 80 kilos, 8 reps', { lang: 'en-GB', rate: 1.25, flush: true })).resolves.toBe(true)
    await expect(alert.hushNative()).resolves.toBe(true)
    expect(h.calls).toEqual(expect.arrayContaining(['speak', 'hush']))
    vi.resetModules()
    h.platform = 'web'
    alert = await import('./rest-alert.js')
    await expect(alert.speakNative('Rest is over')).resolves.toBe(false)
    expect(unhandled).toEqual([])
  })

  it('answers "muted" when the phone says the volume is off, true otherwise', async () => {
    h.platform = 'ios'
    const alert = await import('./rest-alert.js')
    h.speakResult = { muted: true }
    await expect(alert.speakNative('Go', { voice: 'natural:af_heart', fallback: 'com.apple.voice.x' })).resolves.toBe('muted')
    expect(h.args.speak).toMatchObject({ voice: 'natural:af_heart', fallback: 'com.apple.voice.x', patient: false })
    h.speakResult = { muted: false }
    await expect(alert.speakNative('Go', { voice: 'natural:af_heart', patient: true })).resolves.toBe(true)
    expect(h.args.speak.patient).toBe(true) // a Settings sample waits for the Natural voice instead of the 2 s cover
    await expect(alert.speakNative('Go')).resolves.toBe(true)
    h.speakResult = {}
    await expect(alert.speakNative('Go')).resolves.toBe(true)
  })

  it('prepareNative hands the lines to the plugin, and does nothing in a browser shell', async () => {
    h.platform = 'ios'
    let alert = await import('./rest-alert.js')
    await alert.prepareNative(['1', '2'], { voice: 'natural:af_heart', rate: 1.2 })
    expect(h.calls).toContain('prepare')
    expect(h.args.prepare).toEqual({ texts: ['1', '2'], voice: 'natural:af_heart', rate: 1.2 })
    vi.resetModules()
    h.platform = 'web'
    h.calls = []
    alert = await import('./rest-alert.js')
    await alert.prepareNative(['1'], {})
    expect(h.calls).not.toContain('prepare')
  })

  it('onVoiceLine listens on the phone and tickNative taps, falling back to navigator.vibrate', async () => {
    h.platform = 'ios'
    let alert = await import('./rest-alert.js')
    const off = alert.onVoiceLine(() => {})
    expect(typeof off).toBe('function')
    alert.tickNative()
    await new Promise(r => setTimeout(r, 0))
    expect(h.calls).toContain('tick')
    vi.resetModules()
    h.platform = 'web'
    h.calls = []
    const vibrate = vi.fn()
    vi.stubGlobal('navigator', { vibrate })
    alert = await import('./rest-alert.js')
    expect(typeof alert.onVoiceLine(() => {})).toBe('function')
    alert.tickNative()
    await new Promise(r => setTimeout(r, 0))
    expect(vibrate).toHaveBeenCalledWith(8)
    expect(h.calls).not.toContain('tick')
    vi.stubGlobal('navigator', {})
    expect(() => alert.tickNative()).not.toThrow()
    await new Promise(r => setTimeout(r, 0))
  })

  it('onVoiceLoading listens for voiceLoading on the phone and is inert elsewhere', async () => {
    h.platform = 'ios'
    h.calls = []
    let alert = await import('./rest-alert.js')
    const off = alert.onVoiceLoading(() => {})
    await new Promise(r => setTimeout(r, 0))
    expect(h.calls).toContain('addListener')
    expect(h.args.addListener).toBe('voiceLoading')
    expect(() => off()).not.toThrow()
    vi.resetModules()
    h.platform = 'web'
    h.calls = []
    alert = await import('./rest-alert.js')
    expect(typeof alert.onVoiceLoading(() => {})).toBe('function')
    await new Promise(r => setTimeout(r, 0))
    expect(h.calls).not.toContain('addListener')
  })

  it('Android ducks for a line and lets go when nothing is left to say', () => {
    const java = readFileSync(new URL('../../android/app/src/main/java/ch/duartesantos/opengym/SpeechCue.java', import.meta.url), 'utf8')
    expect(java).toMatch(/AUDIOFOCUS_GAIN_TRANSIENT_MAY_DUCK|RestAlert\.duck\(/)
    expect(java).toMatch(/RestAlert\.unduck\(/)
    expect(java).not.toMatch(/AUDIOFOCUS_GAIN\b(?!_TRANSIENT)/)
    const manifest = readFileSync(new URL('../../android/app/src/main/AndroidManifest.xml', import.meta.url), 'utf8')
    expect(manifest).toMatch(/android\.intent\.action\.TTS_SERVICE/)
  })

  it('the iPhone speaks in the mixing, ducking session and offers speak and hush', () => {
    const swift = readFileSync(new URL('../../ios/App/App/RestAlertPlugin.swift', import.meta.url), 'utf8')
    expect(swift).toMatch(/CAPPluginMethod\(name: "speak"/)
    expect(swift).toMatch(/CAPPluginMethod\(name: "hush"/)
    expect(swift).toMatch(/AVSpeechSynthesizer/)
  })
})

// A process started by the countdown or a notification button never got the page's settings:
// its defaults rang the chime with Sound off (#1709). Both paths read the saved ones first.
describe('the Android rest end in a process the page never reached', () => {
  it('reads the saved sound, tone and buzz before ringing from the countdown or a moved end', () => {
    const java = readFileSync(new URL('../../android/app/src/main/java/ch/duartesantos/opengym/RestAlert.java', import.meta.url), 'utf8')
    const body = name => java.slice(java.indexOf(`static void ${name}(`), java.indexOf('\n    }\n', java.indexOf(`static void ${name}(`)))
    for (const name of ['fireFromCountdown', 'updateAlarm']) {
      const b = body(name)
      expect(b.indexOf('loadLast(ctx)'), name).toBeGreaterThan(-1)
      expect(b.indexOf('loadLast(ctx)'), name).toBeLessThan(b.indexOf('putExtra("sound", lastSound)'))
    }
    expect(java).toMatch(/private static void loadLast\(Context ctx\) \{\s+if \(haveLast\) return;/)
    expect(java).toMatch(/lastSound = o\.optBoolean\("sound", lastSound\)/)
  })
})
