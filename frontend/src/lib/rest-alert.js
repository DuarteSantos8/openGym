// Rest-over alert for the Capacitor app.
//
// The in-page countdown is a setInterval in the WebView. Android freezes that as soon as the
// screen locks, so the beep never runs and nothing is posted. Scheduling a real alarm at
// startRest() is what still fires with the screen off: the receiver posts the notification
// and plays the end tone. The card in the notification shade is the in-app shape: clock plus
// a shrinking bar. The lock screen shows it only when notifications are allowed and the
// system is set to show them there.
//
// iOS stops the page the moment the app leaves the screen. RestAlertPlugin.swift answers the same
// calls with a local notification for the end of the rest, in the tone Settings → Sound picked;
// there is no countdown card and no buttons there, so hold() just calls the notification off.
//
// The web build keeps Web Push (useUI). This file no-ops there; MOBILE is a build-time flag.
import { t } from './i18n-core.ts'
import { argb } from './format.ts'
import { accentPair } from './accent.js'
import { MOBILE, nativePlatform } from './mobile.js'
import { REST_SOUNDS } from './rest-sounds.js'

export const REST_ALERT_ID = 42
export const REST_CHANNEL_ID = 'rest-over'
// Settings → Vibrate off. A notification channel's vibration is the system's to keep once the
// channel exists, so the app cannot switch it off on 'rest-over': an end that must not buzz is
// posted on a second channel that never vibrates (RestAlert.java).
export const REST_QUIET_CHANNEL_ID = 'rest-over-quiet'

// One object the native side schedules. Public + high is what the notification shade can show.
// The lock screen follows the user's notification settings.
// `key` is a preset's key or the user's own colour as '#rrggbb' (lib/accent.js accentValue).
export function accentColors(key) {
  const { accent, ink } = accentPair(key)
  return { accent: argb(accent), ink: argb(ink) }
}

// `cues`: alerts that follow this one by themselves, `[{ dt, title }]` with `dt` in ms after `at`
// (timed holds that run themselves, lib/auto-holds.js chainCues): the count-in, the go and the end
// of each hold, rung by the phone while the page sleeps. The native side books each one when the
// one before it rang, so a skip or a paused rest moves them all (RestAlert.java, RestAlertPlugin.swift).
// `countdown: false` books the alert without the rest's countdown card (a count-in or a hold has
// none: the card's buttons are the rest's).
const MAX_CUES = 16
export function buildCues(cues) {
  if (!Array.isArray(cues)) return []
  return cues
    .filter(c => c && Number.isFinite(c.dt) && c.dt >= 0 && typeof c.title === 'string')
    .slice(0, MAX_CUES)
    .map(c => ({ dt: Math.round(c.dt), title: c.title }))
}

export function buildRestAlert({ at, title, countdownTitle, totalSec, accent, sound = true, classic = false, tone = null, vibrate = true, alarmBuzz = false, lightScreen = true, cues = null, countdown = true, line = null, warn = null, muted = false, now = Date.now() } = {}) {
  if (typeof at !== 'number' || !(at > now)) return null
  // Settings → Sound (#306): one of lib/sound.js REST_SOUNDS; without one, `classic` decides, as before.
  // 'u:<hash>': a sound of one's own (lib/user-sounds.js), which the native side plays from its file.
  const kind = Object.hasOwn(REST_SOUNDS, tone) || /^u:[0-9a-f]{64}$/.test(tone || '') ? tone : classic === true ? 'classic' : 'chime'
  const totalMs = Math.max(1000, Math.round((totalSec > 0 ? totalSec : (at - now) / 1000) * 1000))
  const colors = accentColors(accent)
  return {
    id: REST_ALERT_ID,
    channelId: vibrate ? REST_CHANNEL_ID : REST_QUIET_CHANNEL_ID,
    title: title || t('Rest’s over. Next set!'),
    countdownTitle: countdownTitle || t('Rest'),
    pause: t('Pause'),
    resume: t('Resume'),
    minus: '− 15s',
    plus: '+ 15s',
    skip: t('Skip'),
    accent: colors.accent,
    ink: colors.ink,
    totalMs,
    at,
    allowWhileIdle: true,
    sound: !!sound,
    // Settings → Sound: the native side plays the same end tone the page does (RestTone.java).
    // `tone` names it; `classic` stays for an app shell from before #306, which reads only that
    // and plays the chime for every other pick.
    tone: kind,
    classic: kind === 'classic',
    vibrate: !!vibrate,
    // Settings → "Vibrate when the phone is on silent" (#375): the end buzzes as an alarm, which
    // silent mode lets through, instead of through the notification channel, which it mutes.
    alarmBuzz: !!vibrate && !!alarmBuzz,
    // Settings → Light up the screen at rest end (#1475, Android): off leaves a locked phone dark.
    lightScreen: lightScreen !== false,
    localOnly: false,
    visibility: 'public',
    importance: 'high',
    cues: buildCues(cues),
    countdown: countdown !== false,
    // The rest-over line for a locked iPhone (spoken-cues.js restOverCue), or null.
    line,
    ...(warn ? { warn } : {}),
    ...(muted ? { muted: true } : {}),
  }
}

// Serialises schedule/cancel. startRest() disarms the previous alarm and arms the next in
// the same turn; if those two bridge calls raced, a cancel finishing last would swallow the
// new alarm. `token` stops a slow schedule from adopting the beep after a later disarm.
let chain = Promise.resolve()
let token = 0

const enqueue = fn => {
  const run = chain.then(fn, fn)
  chain = run.then(() => {}, () => {})
  return run
}

// The native plugin, registered once: registerPlugin() warns on every call after the first. It
// travels inside an object because a Capacitor plugin proxy answers `then` with a native call that
// never settles, so a promise resolved with the bare proxy hangs for good (the Coach hang, #42).
// Anything but the phone app gets null and registers nothing.
let pluginP = null
const restPlugin = () => pluginP || (pluginP = (async () => {
  if (!(await nativePlatform())) return null
  const { registerPlugin } = await import('@capacitor/core')
  return { RestAlert: registerPlugin('RestAlert') }
})().catch(() => null))

// Resolves true only when the phone scheduled the end itself. Callers use false as
// "fall back to the server push": the web, and a failed schedule.
export function armRestAlert(at, opts = {}) {
  if (!MOBILE) return Promise.resolve(false)
  const mine = ++token
  const alert = buildRestAlert({ at, title: opts.title, countdownTitle: opts.countdownTitle, totalSec: opts.totalSec, accent: opts.accent, sound: opts.sound, classic: opts.classic === true, tone: opts.tone, vibrate: opts.vibrate !== false, alarmBuzz: !!opts.alarmBuzz, lightScreen: opts.lightScreen !== false, cues: opts.cues, countdown: opts.countdown !== false, line: opts.line, warn: opts.warn, muted: opts.muted === true })
  if (!alert) return Promise.resolve(false)
  // Outside the chain and never awaited: the alarm, its tone and the alarm buzz do not need the
  // notification permission, and a dialog left open while the phone is put away must not hold
  // the alarm back until the rest is long over.
  askNotifPermissionOnce()
  return enqueue(async () => {
    // A locked-audio change queued before this schedule lands first, so its native reset cannot wipe this rest's lines.
    await lockedAudioChain
    let kind = 'failed'
    try { kind = await deliver(alert) } catch { kind = 'failed' }
    if (mine !== token) return false
    return kind === 'native'
  })
}

export function disarmRestAlert() {
  token++
  if (!MOBILE) return
  enqueue(async () => {
    try { await cancelDelivered() } catch { /* the next arm replaces this alarm */ }
  })
}

// The rest was paused in the app (#193): the notification stops its clock at the time held and
// offers Resume, and the alarm for the old end is called off. Resuming arms it again for the new
// end like any other rest; time added or taken while paused holds it again at the new figure.
export function holdRestAlert(leftSec, totalSec) {
  token++
  if (!MOBILE) return
  enqueue(async () => {
    const p = await restPlugin()
    if (p) await p.RestAlert.hold({ id: REST_ALERT_ID, leftMs: Math.max(1, leftSec) * 1000, totalMs: Math.max(1, totalSec) * 1000 })
  })
}

// What the notification's own buttons did (pause, ±15s, skip), for useUI to mirror in the bar.
let onNativeRest = null
export function bindNativeRest(cb) { onNativeRest = cb }

// Caught: in the iOS app before it had the plugin this listener rejected at startup with nobody
// to catch it. The iPhone's notification has no buttons, so it never fires there.
if (MOBILE) {
  restPlugin()
    .then(p => p && p.RestAlert.addListener('rest', ev => { if (onNativeRest) onNativeRest(ev) }))
    .catch(() => {})
}

// A buzz that silent mode lets through (#375): the native side vibrates as an alarm. Resolves true
// once it did, false anywhere it cannot (the web, a failed call) for the caller to buzz the
// ordinary way instead. iOS has no patterns: the phone buzzes once. Never resolves with the plugin
// itself — see restPlugin.
export function buzzAsAlarm(pattern) {
  if (!MOBILE) return Promise.resolve(false)
  const p = Array.isArray(pattern) ? pattern.filter(n => Number.isFinite(n) && n >= 0).map(Math.round) : (Number.isFinite(pattern) && pattern > 0 ? [Math.round(pattern)] : [])
  if (!p.length) return Promise.resolve(false)
  return restPlugin()
    .then(plugin => (plugin ? plugin.RestAlert.buzz({ pattern: p }).then(() => true) : false))
    .catch(() => false)
}

// The end tone through the native side, which ducks music for it (a page cannot). Resolves true
// once it was handed over, false anywhere it cannot (the web, a failed call) for the caller
// to play the page's own chime instead. Never resolves with the plugin itself — see restPlugin.
// `onSilent` is Settings → "Play even on silent": the iPhone then plays the tone through the
// ring/silent switch, still mixing with the music and only turning it down (RestAlertPlugin.swift).
// `at`: the end this tone is for (a rest's or a hold's endsAt). The Android side rings each end
// once, so a page that thawed late after the alarm already rang it stays quiet (#1007); it then
// still resolves true, since the end was heard and the page's own chime must not stand in.
export function toneNative(kind, { onSilent = false, at = 0 } = {}) {
  if (!MOBILE) return Promise.resolve(false)
  const args = { kind: String(kind || 'chime'), onSilent: onSilent === true }
  if (Number.isFinite(at) && at > 0) args.at = Math.round(at)
  return restPlugin()
    .then(plugin => (plugin ? plugin.RestAlert.tone(args).then(() => true) : false))
    .catch(() => false)
}

// A spoken cue through the phone's own voice (Settings → Timer alerts → Spoken cues): Android's
// TextToSpeech and the iPhone's AVSpeechSynthesizer, both asking other audio to turn down for it
// and never to stop, like the end tone above. Resolves true once the phone took it, false
// anywhere it cannot (the web, an app from before v1.4.5, a failed call), for lib/speech.js to
// use the page's own speechSynthesis instead. Never resolves with the plugin itself.
// `flush`: cut off what is still being said first (a countdown number).
// `voice`: a voice's id from voicesNative (Settings → Timer alerts → Voice), '' for the default;
// `pitch` 0.5 to 2; `fallback`: the Apple voice's id when `voice` is a natural one that is not ready in time. Resolves true, false, or 'muted' (the phone's volume is 0). An app from before v1.4.5's voice picker ignores both.
// `patient`: a Settings sample waits for the natural voice (the model may still be loading) instead of the cue's 2 s cover.
export function speakNative(text, { lang = '', rate = 1, pitch = 1, volume = 1, voice = '', fallback = '', onSilent = false, flush = false, patient = false } = {}) {
  if (!MOBILE || !text) return Promise.resolve(false)
  const vol = Number.isFinite(volume) ? Math.min(1, Math.max(0.1, volume)) : 1
  return restPlugin()
    .then(plugin => (plugin ? plugin.RestAlert.speak({ text: String(text), lang: String(lang || ''), rate: Number(rate) || 1, pitch: Number(pitch) || 1, volume: vol, voice: String(voice || ''), fallback: String(fallback || ''), onSilent: onSilent === true, flush: flush === true, patient: patient === true }).then(res => (res && res.muted === true ? 'muted' : true)) : false))
    .catch(() => false)
}

/** Has the phone make these lines ahead in the Natural voice (iPhone only; an older app lacks the call). */
export function prepareNative(texts, { voice = '', rate = 1 } = {}) {
  if (!MOBILE || !Array.isArray(texts) || !texts.length) return Promise.resolve(false)
  return restPlugin()
    .then(plugin => (plugin ? plugin.RestAlert.prepare({ texts: texts.map(String), voice: String(voice || ''), rate: Number(rate) || 1 }).then(() => true) : false))
    .catch(() => false)
}

/**
 * The phone's own voices: [{ id, name, lang, online }] (Android TextToSpeech.getVoices, the
 * iPhone's AVSpeechSynthesisVoice.speechVoices). null where there is no such call (the web, an
 * app from before v1.4.5): lib/speech.js then asks the page's speechSynthesis.
 */
export function voicesNative() {
  if (!MOBILE) return Promise.resolve(null)
  return restPlugin()
    .then(plugin => (plugin ? plugin.RestAlert.voices() : null))
    .then(res => (res && Array.isArray(res.voices) ? res.voices.filter(v => v && typeof v.id === 'string') : null))
    .catch(() => null)
}

/** The loudness of the Natural line that just started ({ text, levels, ms }). Returns the way to stop listening; nothing off the phones. */
export function onVoiceLine(cb) {
  if (!MOBILE) return () => {}
  let off = false
  let handle = null
  restPlugin()
    .then(p => p && p.RestAlert.addListener('voiceLine', ev => { if (!off) cb(ev) }))
    .then(h => { handle = h; if (off && h) h.remove() })
    .catch(() => {})
  return () => { off = true; if (handle) handle.remove() }
}

/** The Natural model starts ({ on: true }) or finishes ({ on: false }) loading. Returns the way to stop listening; nothing off the phones. */
export function onVoiceLoading(cb) {
  if (!MOBILE) return () => {}
  let off = false
  let handle = null
  restPlugin()
    .then(p => p && p.RestAlert.addListener('voiceLoading', ev => { if (!off) cb(ev) }))
    .then(h => { handle = h; if (off && h) h.remove() })
    .catch(() => {})
  return () => { off = true; if (handle) handle.remove() }
}

/** A light tap: the phone's own where there is one, else a short buzz. Never throws. */
export function tickNative() {
  const buzz = () => { try { navigator.vibrate?.(8) } catch { /* no haptics here */ } }
  if (!MOBILE) return buzz()
  restPlugin().then(p => (p ? p.RestAlert.tick() : buzz())).catch(buzz)
}

/** Stops whatever the phone is saying. */
export function hushNative() {
  if (!MOBILE) return Promise.resolve(false)
  return restPlugin()
    .then(plugin => (plugin ? plugin.RestAlert.hush().then(() => true) : false))
    .catch(() => false)
}

let lastLockedAudio = null
let lockedAudioSeq = 0
let lockedAudioPending = null
let lockedAudioChain = Promise.resolve()
/** Keeps the native audio session alive while a workout runs with locked-screen voice enabled. */
export function setLockedAudioNative(active) {
  const on = !!active
  if (!MOBILE) return Promise.resolve(false)
  if (!lockedAudioPending && lastLockedAudio === on) return Promise.resolve(true)
  if (lockedAudioPending && lockedAudioPending.on === on) return lockedAudioPending.promise
  const seq = ++lockedAudioSeq
  const run = lockedAudioChain.then(async () => {
    try {
      const plugin = await restPlugin()
      const ok = !!plugin?.RestAlert?.setLockedAudio && (await plugin.RestAlert.setLockedAudio({ active: on }))?.ok !== false
      lastLockedAudio = ok ? on : null
      return ok
    } catch {
      return false
    } finally {
      if (seq === lockedAudioSeq) lockedAudioPending = null
    }
  })
  lockedAudioChain = run.then(() => {}, () => {})
  lockedAudioPending = { on, promise: run }
  return run
}

// The running countdown repaints with this swatch. No-op when no rest is on screen.
export function setRestAccent(key) {
  if (!MOBILE) return
  const { accent, ink } = accentColors(key)
  enqueue(async () => {
    const p = await restPlugin()
    if (p) await p.RestAlert.setAccent({ accent, ink })
  })
}

// The notification permission is asked once, the first time a rest starts. The answer is kept:
// Android lets an app ask again after a "Don't allow", and asking on every rest would pop the
// dialog between every set. Settings → Notifications in the system is where it changes later.
export const NOTIF_ASKED_KEY = 'gym_rest_notif_asked'
let askP = null
const readAsked = () => { try { return localStorage.getItem(NOTIF_ASKED_KEY) } catch { return null } }
const writeAsked = v => { try { localStorage.setItem(NOTIF_ASKED_KEY, v) } catch { /* asked again next launch */ } }

export function askNotifPermissionOnce() {
  if (askP) return askP
  askP = (async () => {
    try {
      if (!(await nativePlatform())) return false
      const { LocalNotifications } = await import('@capacitor/local-notifications')
      const perm = await LocalNotifications.checkPermissions()
      if (perm.display === 'granted') return true
      if (perm.display === 'denied' || readAsked()) return false
      const got = await LocalNotifications.requestPermissions()
      // Kept only once really answered. Leaving the app closes the dialog and reports "denied",
      // but the permission still reads 'prompt' then: nobody chose, so the next launch asks again
      // (this one does not: askP holds the answer for the rest of the session).
      const after = got.display === 'granted' ? got : await LocalNotifications.checkPermissions().catch(() => got)
      if (after.display !== 'prompt') writeAsked(got.display === 'granted' ? 'granted' : 'denied')
      return got.display === 'granted'
    } catch {
      return false
    }
  })()
  return askP
}

// Test seam: a fresh launch.
export function _resetNotifAsk() { askP = null }

async function deliver(alert) {
  // The end passed while the call waited its turn (a slow bridge, a frozen WebView): nothing to
  // ring any more, and the plugin would refuse it ("at must be in the future").
  if (!(alert.at > Date.now())) return 'expired'
  const p = await restPlugin()
  if (!p) return 'skipped'
  const { RestAlert } = p
  if (!(alert.at > Date.now())) return 'expired'
  // Sound, the alarm buzz and the alarm itself need no notification permission; only the
  // countdown card does, and askNotifPermissionOnce() asks for it on the side.
  await RestAlert.schedule({
    id: alert.id,
    at: alert.at,
    title: alert.title,
    sound: alert.sound,
    classic: alert.classic,
    tone: alert.tone,
    // The end of a rest the app is not in front for: the notification, or the buzz standing in
    // for it where notifications are off. With the app in front the page buzzes (lib/sound.js).
    vibrate: alert.vibrate,
    alarmBuzz: alert.alarmBuzz,
    lightScreen: alert.lightScreen,
    channelId: alert.channelId,
    visibility: alert.visibility,
    importance: alert.importance,
    localOnly: alert.localOnly,
    countdownTitle: alert.countdownTitle,
    totalMs: alert.totalMs,
    pause: alert.pause,
    resume: alert.resume,
    minus: alert.minus,
    plus: alert.plus,
    skip: alert.skip,
    accent: alert.accent,
    ink: alert.ink,
    cues: alert.cues,
    countdown: alert.countdown,
    line: alert.line,
    ...(alert.warn ? { warn: alert.warn } : {}),
    ...(alert.muted ? { muted: true } : {}),
  })
  return 'native'
}

async function cancelDelivered() {
  const p = await restPlugin()
  if (p) await p.RestAlert.cancel({ id: REST_ALERT_ID })
}
