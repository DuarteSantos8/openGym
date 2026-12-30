// Android-only bridge for hands-free workout voice commands plus the device-local preference
// and online-recognition consent record.
//
// The plugin (android/.../VoiceCommandsPlugin.java) wraps Android's SpeechRecognizer. This module
// is the only place that talks to it, registers its `state` / finalized `result` listeners and
// owns the JS session epoch so a stop, unmount, voice-off or second tap cancels any flow whose
// awaits are still in flight. Nothing here stores or logs transcripts, alternatives or audio:
// a finalized result is handed to subscribers immediately and forgotten.
//
// Preferences live in the app's private data directory (opengym-voice.json) through
// lib/mobile.js readJsonFile/writeJsonFile, never in S/sync/exports. Only explicit user toggles
// and an accepted online-recognition notice are written. On the web, or in tests without an
// Android shell, no Capacitor module is imported and every entry point is inert.
import { MOBILE, isAndroid, readJsonFile, writeJsonFile } from './mobile.js'

export const VOICE_PREFS_FILE = 'opengym-voice.json'
export const VOICE_DEFAULT_PREFS = { enabled: false, onlineConsent: false }

export const VOICE_ERROR_CODES = [
  'permission-denied', 'consent-required', 'consent-declined', 'on-device-unavailable',
  'unavailable', 'busy', 'timeout', 'network', 'failed', 'cancelled',
]

// Error codes shared with VoiceCommandsPlugin.java. These are routing keys, not UI
// copy: views/Workout.jsx maps them to localized t() strings.
export const VOICE_ERROR_KEYS = {
  'permission-denied': 'voice.error.permissionDenied',
  'consent-required': 'voice.notice.online',
  'consent-declined': null,
  'on-device-unavailable': 'voice.error.onDeviceUnavailable',
  'unavailable': 'voice.error.unavailable',
  'busy': 'voice.error.busy',
  'timeout': 'voice.error.timeout',
  'network': 'voice.error.network',
  'failed': 'voice.error.failed',
  'cancelled': null,
}
export const voiceErrorKey = code => (code && Object.hasOwn(VOICE_ERROR_KEYS, code) ? VOICE_ERROR_KEYS[code] : null)
export const voiceErrorMessageKey = voiceErrorKey

let prefsCache = null
let prefsLoading = null
let epoch = 0
let activeEpoch = 0
let pending = false
let sessionActive = false
let listening = false
let starting = false
let restarting = false
let mode = null
let error = null
let lastStatus = null
let appActive = true
// Remembered for this app process only (never written to opengym-voice.json): once the phone's
// on-device recognizer reports on-device-unavailable, later taps go straight online when consent
// is recorded.
let onDeviceUnavailable = false
let autoRetryUsed = false
let attemptForcedOnline = false
let currentIsMounted = () => true

const stateListeners = new Set()
const enabledListeners = new Set()
const resultListeners = new Set()
const errorListeners = new Set()

let plugin = null
let pluginPromise = null
let pluginListenersRegistered = false
let docLifecycleHandler = null
let appListenerAdded = false
let appHandle = null

const safeCall = fn => { try { fn() } catch (e) { /* a listener's own problem */ } }

function snapshot() {
  return {
    enabled: !!(prefsCache && prefsCache.enabled),
    onlineConsent: !!(prefsCache && prefsCache.onlineConsent),
    pending,
    sessionActive,
    listening,
    starting,
    restarting,
    mode,
    error,
    onlineAvailable: !!(lastStatus && lastStatus.available === true),
    appActive,
  }
}

export function getVoiceState() { return snapshot() }

export function subscribeVoice(fn) {
  if (typeof fn !== 'function') return () => {}
  stateListeners.add(fn)
  return () => { stateListeners.delete(fn) }
}
export const onVoiceChange = subscribeVoice

export function subscribeVoiceEnabled(fn) {
  if (typeof fn !== 'function') return () => {}
  enabledListeners.add(fn)
  return () => { enabledListeners.delete(fn) }
}
export const onVoiceEnabledChange = subscribeVoiceEnabled

export function onVoiceResult(fn) {
  if (typeof fn !== 'function') return () => {}
  resultListeners.add(fn)
  return () => { resultListeners.delete(fn) }
}
export const subscribeVoiceResult = onVoiceResult

export function onVoiceError(fn) {
  if (typeof fn !== 'function') return () => {}
  errorListeners.add(fn)
  return () => { errorListeners.delete(fn) }
}

function notifyState() {
  const snap = snapshot()
  for (const fn of [...stateListeners]) safeCall(() => fn(snap))
}
function notifyEnabled() {
  const on = !!(prefsCache && prefsCache.enabled)
  for (const fn of [...enabledListeners]) safeCall(() => fn(on))
}
function notifyError(err) {
  if (!err) return
  for (const fn of [...errorListeners]) safeCall(() => fn(err))
}

export function getVoicePrefsSync() {
  return prefsCache ? { enabled: !!prefsCache.enabled, onlineConsent: !!prefsCache.onlineConsent } : { ...VOICE_DEFAULT_PREFS }
}

/** Read the device-local preferences once, lazily; missing/malformed falls back to off/no consent. */
export async function loadVoicePrefs() {
  if (prefsCache) return { ...prefsCache }
  if (!prefsLoading) {
    prefsLoading = (async () => {
      let saved = null
      if (typeof readJsonFile === 'function') {
        try { saved = await readJsonFile(VOICE_PREFS_FILE) } catch { saved = null }
      }
      const valid = saved && typeof saved === 'object' && !Array.isArray(saved) ? saved : null
      prefsCache = {
        enabled: valid?.enabled === true,
        onlineConsent: valid?.onlineConsent === true,
      }
      return prefsCache
    })()
  }
  const cache = await prefsLoading
  prefsLoading = null
  notifyEnabled()
  notifyState()
  return { ...cache }
}
export const getVoicePrefs = loadVoicePrefs

async function writePrefs(next) {
  const clean = { enabled: !!next.enabled, onlineConsent: !!next.onlineConsent }
  prefsCache = clean
  if (typeof writeJsonFile === 'function') {
    try { await writeJsonFile(VOICE_PREFS_FILE, clean) } catch { /* caller's in-memory copy stands */ }
  }
  return { ...clean }
}

/** Turn voice commands on/off for this device; turning off stops any active listening at once. */
export async function setVoiceEnabled(enabled) {
  await loadVoicePrefs()
  const next = { enabled: !!enabled, onlineConsent: !!(prefsCache && prefsCache.onlineConsent) }
  prefsCache = next
  if (!next.enabled) await stopListening()
  await writePrefs(next)
  notifyEnabled()
  notifyState()
  return { ...next }
}

/** Persist consent only after the user accepts the online-recognition notice. Decay writes nothing. */
export async function setOnlineConsent(allowed) {
  if (allowed !== true) return getVoicePrefsSync()
  await loadVoicePrefs()
  const next = { enabled: !!(prefsCache && prefsCache.enabled), onlineConsent: true }
  await writePrefs(next)
  notifyState()
  return { ...next }
}

/* ---------------- lifecycle + plugin bridge ---------------- */

function ensureDocumentLifecycle() {
  if (docLifecycleHandler || typeof document === 'undefined') return
  docLifecycleHandler = () => {
    if (document.visibilityState === 'hidden' || document.hidden) {
      appActive = false
      stopListening().catch(() => {})
    } else {
      appActive = true
    }
  }
  document.addEventListener('visibilitychange', docLifecycleHandler)
}

async function ensureAppLifecycle() {
  if (appListenerAdded || !MOBILE) return
  appListenerAdded = true
  try {
    const { App } = await import('@capacitor/app')
    if (!App || typeof App.addListener !== 'function') return
    const h = App.addListener('appStateChange', ev => {
      const active = !!(ev && ev.isActive)
      appActive = active
      if (!active) stopListening().catch(() => {})
    })
    if (h && typeof h.then === 'function') {
      appHandle = await h.catch(() => null)
    } else {
      appHandle = h || null
    }
  } catch { /* no native App listener: visibilitychange still covers the WebView */ }
}

function attachListener(p, event, cb) {
  try {
    const h = p.addListener(event, cb)
    if (h && typeof h.then === 'function') h.catch(() => {})
  } catch { /* a bridge without listeners fails safe */ }
}

function registerPluginListeners(p) {
  if (pluginListenersRegistered) return
  pluginListenersRegistered = true
  attachListener(p, 'state', handlePluginState)
  attachListener(p, 'result', handlePluginResult)
}

async function getPlugin() {
  if (!MOBILE) return null
  let android = false
  try { android = await isAndroid() } catch { android = false }
  if (!android) return null
  if (plugin) return plugin
  if (!pluginPromise) {
    pluginPromise = (async () => {
      try {
        const { registerPlugin } = await import('@capacitor/core')
        // A Capacitor plugin proxy answers every property, `then` included, so resolving a
        // promise with the proxy itself never settles (#42/#58). Keep it inside a plain object.
        const wrapped = { VoiceCommands: registerPlugin('VoiceCommands') }
        registerPluginListeners(wrapped.VoiceCommands)
        plugin = wrapped
        return wrapped
      } catch {
        return null
      }
    })().finally(() => { pluginPromise = null })
  }
  return pluginPromise
}

function normalizeErrorCode(err) {
  const raw = err && typeof err === 'object' ? (err.code || err.message) : String(err || '')
  return VOICE_ERROR_CODES.includes(raw) ? raw : 'failed'
}

function handlePluginState(ev) {
  if (!sessionActive || activeEpoch === 0 || activeEpoch !== epoch) return
  if (!ev || typeof ev !== 'object') return
  // A late state event from an on-device attempt must not end or relabel an active
  // forced-online retry/session; genuine online events still flow through.
  if (ev.mode === 'on-device' && (attemptForcedOnline || mode === 'online')) return
  const rawCode = ev.code == null ? null : String(ev.code)
  const code = rawCode == null ? null : (VOICE_ERROR_CODES.includes(rawCode) ? rawCode : 'failed')
  // The listening indicator is driven only by the plugin's actual listening state.
  const evListening = ev.listening === true
  const evStarting = ev.starting === true
  const evRestarting = ev.restarting === true
  // Activity pause / lifecycle stop emits all-false with code null once the native session
  // has ended. Treat that as the end of the JS session so the next mic tap starts fresh.
  if (!evListening && !evStarting && !evRestarting && code === null) {
    epoch++
    pending = false
    sessionActive = false
    activeEpoch = 0
    listening = false
    starting = false
    restarting = false
    mode = null
    notifyState()
    return
  }
  listening = evListening
  starting = evStarting
  restarting = evRestarting
  if (ev.mode === 'on-device' || ev.mode === 'online') mode = ev.mode
  if (code === 'on-device-unavailable') {
    onDeviceUnavailable = true
    if (prefsCache && prefsCache.onlineConsent && !autoRetryUsed && !attemptForcedOnline) {
      // Consent is already recorded: retry once online automatically with no notice or sheet.
      autoRetryUsed = true
      pending = false
      sessionActive = false
      activeEpoch = 0
      listening = false
      starting = false
      restarting = false
      mode = null
      notifyState()
      const retryEpoch = epoch
      Promise.resolve()
        .then(() => startListening({ forceOnline: true, isMounted: currentIsMounted, _autoRetry: true, _retryEpoch: retryEpoch }))
        .catch(() => {})
      return
    }
  }
  if (code) {
    pending = false
    sessionActive = false
    activeEpoch = 0
    listening = false
    starting = false
    restarting = false
    const err = { code, key: voiceErrorKey(code), onlineAvailable: !!lastStatus?.available }
    error = err
    notifyState()
    notifyError(err)
    return
  }
  notifyState()
}

function handlePluginResult(ev) {
  if (!sessionActive || activeEpoch === 0 || activeEpoch !== epoch) return
  if (!ev || typeof ev !== 'object') return
  if (ev.partial === true || ev.isFinal === false) return
  let alternatives = ev.alternatives
  if (!Array.isArray(alternatives)) alternatives = typeof ev.transcript === 'string' ? [ev.transcript] : []
  const clean = []
  for (const alt of alternatives) {
    if (typeof alt !== 'string' || !alt.trim()) continue
    clean.push(alt)
    if (clean.length === 5) break
  }
  if (!clean.length) return
  // Hand off immediately and discard; never store or log the transcript/alternatives.
  for (const fn of [...resultListeners]) safeCall(() => fn({ alternatives: clean }))
}

/**
 * Stop listening now: bump the session epoch so any pending permission/consent/start await is
 * stale, clear in-memory state and ask the native plugin to release the recognizer. Idempotent
 * and must never touch workout/timer state.
 */
export async function stopListening() {
  epoch++
  const had = pending || sessionActive || listening || starting || restarting || mode !== null || error !== null
  pending = false
  sessionActive = false
  activeEpoch = 0
  listening = false
  starting = false
  restarting = false
  mode = null
  error = null
  if (plugin) {
    try { await plugin.VoiceCommands.stop() } catch { /* no active plugin session */ }
  }
  if (had) notifyState()
  return { ok: true }
}
export const stopVoice = stopListening
export const stop = stopListening

/**
 * One mic tap. If a session/pending flow is active, stop it (second tap) and bump the epoch;
 * otherwise run the permission -> status -> (on-device | consent notice) -> start flow.
 * `options`: { askOnlineConsent: async () => boolean, isMounted?: () => boolean, forceOnline?: boolean }
 */
export async function startListening(options = {}) {
  const ask = typeof options.askOnlineConsent === 'function' ? options.askOnlineConsent : null
  const isMounted = typeof options.isMounted === 'function' ? options.isMounted : () => true
  const forceOnlineOpt = options.forceOnline === true
  const isAutoRetry = options._autoRetry === true
  const retryEpoch = typeof options._retryEpoch === 'number' ? options._retryEpoch : null
  const retryStale = () => retryEpoch !== null && retryEpoch !== epoch
  currentIsMounted = isMounted
  if (!isAutoRetry) autoRetryUsed = false
  ensureDocumentLifecycle()

  if (retryStale()) return { ok: false, code: 'cancelled' }
  const prefs = await loadVoicePrefs()
  if (retryStale()) return { ok: false, code: 'cancelled' }
  if (!MOBILE) return { ok: false, code: 'disabled' }
  let android = false
  try { android = await isAndroid() } catch { android = false }
  if (retryStale()) return { ok: false, code: 'cancelled' }
  if (!android || !prefs.enabled) return { ok: false, code: 'disabled' }

  const myEpoch = ++epoch
  pending = true
  sessionActive = false
  activeEpoch = 0
  listening = false
  starting = false
  restarting = false
  mode = null
  error = null
  notifyState()

  const cancelStale = () => ({ ok: false, code: 'cancelled' })
  const setError = (code, extra = {}) => {
    const err = code && code !== 'cancelled' && code !== 'consent-declined' && code !== 'disabled'
      ? { code, key: voiceErrorKey(code), onlineAvailable: extra.onlineAvailable ?? !!(lastStatus && lastStatus.available === true) }
      : null
    error = err
    if (err) notifyError(err)
    return err
  }
  const fail = (code, extra = {}) => {
    pending = false
    sessionActive = false
    activeEpoch = 0
    listening = false
    starting = false
    restarting = false
    const onlineAvailable = extra.onlineAvailable ?? !!(lastStatus && lastStatus.available === true)
    setError(code, { ...extra, onlineAvailable })
    notifyState()
    return { ok: false, code, onlineAvailable, ...extra }
  }

  const bridge = await getPlugin()
  if (myEpoch !== epoch) return cancelStale()
  const p = bridge && bridge.VoiceCommands
  if (!p) return fail('unavailable')
  await ensureAppLifecycle()
  if (myEpoch !== epoch) return cancelStale()

  let perm
  try { perm = await p.checkPermissions() } catch { return fail('failed') }
  if (myEpoch !== epoch) return cancelStale()
  if (!perm || perm.microphone !== 'granted') {
    try { perm = await p.requestPermissions() } catch { return fail('failed') }
    if (myEpoch !== epoch) return cancelStale()
  }
  if (!perm || perm.microphone !== 'granted') return fail('permission-denied')

  let status
  try { status = await p.status() } catch { return fail('unavailable') }
  if (myEpoch !== epoch) return cancelStale()
  lastStatus = status && typeof status === 'object' ? status : null
  if (lastStatus && lastStatus.onDeviceAvailable !== true && lastStatus.available === false) {
    return fail('unavailable')
  }

  // A remembered on-device failure on this phone skips the on-device attempt only when online
  // consent is already recorded; without consent the notice/consent flow is unchanged.
  const rememberOnline = !forceOnlineOpt && onDeviceUnavailable && prefs.onlineConsent === true
  const forceOnline = forceOnlineOpt || rememberOnline
  let allowOnline = false
  let needConsent = false
  if (forceOnline) {
    allowOnline = !!prefsCache?.onlineConsent
    needConsent = !allowOnline
  } else if (lastStatus && lastStatus.onDeviceAvailable === true) {
    allowOnline = false
  } else if (prefsCache && prefsCache.onlineConsent) {
    allowOnline = true
  } else {
    needConsent = true
  }

  if (needConsent) {
    if (!ask) {
      pending = false
      notifyState()
      return { ok: false, code: 'consent-required', notice: true, onlineAvailable: !!lastStatus?.available }
    }
    let allowed = false
    try { allowed = await ask() } catch { allowed = false }
    if (myEpoch !== epoch) return cancelStale()
    if (allowed !== true) {
      pending = false
      notifyState()
      return { ok: false, code: 'consent-declined' }
    }
    if (myEpoch !== epoch || !isMounted() || !appActive || !(prefsCache && prefsCache.enabled)) {
      if (myEpoch !== epoch) return cancelStale()
      pending = false
      notifyState()
      return { ok: false, code: 'cancelled' }
    }
    await setOnlineConsent(true)
    if (myEpoch !== epoch) return cancelStale()
    allowOnline = true
  }

  // Gate the actual start on still mounted, app active, voice still on and same epoch.
  if (myEpoch !== epoch || !isMounted() || !appActive || !(prefsCache && prefsCache.enabled)) {
    if (myEpoch !== epoch) return cancelStale()
    pending = false
    notifyState()
    return { ok: false, code: 'cancelled' }
  }

  activeEpoch = myEpoch
  sessionActive = true
  attemptForcedOnline = forceOnline
  // Pass the explicit online-request flag only for the post-consent online retry; default starts
  // omit it so the plugin keeps preferring on-device recognition.
  const startArgs = online => (forceOnline ? { allowOnline: online, forceOnline: true } : { allowOnline: online })
  let startRes
  try {
    startRes = await p.start(startArgs(allowOnline))
  } catch (err) {
    if (myEpoch !== epoch) return cancelStale()
    let code = normalizeErrorCode(err)
    if (code === 'on-device-unavailable') {
      onDeviceUnavailable = true
      if (forceOnline === false && !attemptForcedOnline && prefsCache && prefsCache.onlineConsent && !autoRetryUsed) {
        // Consent is already recorded: one automatic online retry, no notice/sheet, no loop.
        autoRetryUsed = true
        pending = false
        sessionActive = false
        activeEpoch = 0
        listening = false
        starting = false
        restarting = false
        mode = null
        return await startListening({ forceOnline: true, isMounted, _autoRetry: true, _retryEpoch: epoch })
      }
      if (autoRetryUsed && !attemptForcedOnline && prefsCache && prefsCache.onlineConsent) {
        // A state event already started the single automatic online retry; this stale rejection
        // must not surface the first on-device error.
        pending = false
        sessionActive = false
        activeEpoch = 0
        listening = false
        starting = false
        restarting = false
        return { ok: false, code: 'cancelled' }
      }
    }
    if (activeEpoch !== myEpoch || !sessionActive) {
      // A fatal plugin state event already ended this attempt (for example the on-device model
      // emitted on-device-unavailable just before start() rejected). Keep that canonical code.
      if (error && error.code) return { ok: false, code: error.code, onlineAvailable: !!error.onlineAvailable }
    }
    if (code === 'consent-required') {
      // Defense in depth: the plugin asks for explicit consent on its online path.
      sessionActive = false
      activeEpoch = 0
      if (!ask) return fail('consent-required', { notice: true })
      let allowed = false
      try { allowed = await ask() } catch { allowed = false }
      if (myEpoch !== epoch) return cancelStale()
      if (allowed !== true) return fail('consent-declined')
      await setOnlineConsent(true)
      if (myEpoch !== epoch) return cancelStale()
      if (!isMounted() || !appActive || !(prefsCache && prefsCache.enabled)) return fail('cancelled')
      activeEpoch = myEpoch
      sessionActive = true
      attemptForcedOnline = forceOnline
      try {
        startRes = await p.start(startArgs(true))
      } catch (err2) {
        if (myEpoch !== epoch) return cancelStale()
        if ((activeEpoch !== myEpoch || !sessionActive) && error && error.code) {
          return { ok: false, code: error.code, onlineAvailable: !!error.onlineAvailable }
        }
        return fail(normalizeErrorCode(err2))
      }
    } else {
      return fail(code)
    }
  }
  if (myEpoch !== epoch) return cancelStale()
  if (activeEpoch !== myEpoch || !sessionActive) {
    if (error && error.code) return { ok: false, code: error.code, onlineAvailable: !!error.onlineAvailable }
    return cancelStale()
  }
  pending = false
  if (startRes && (startRes.mode === 'on-device' || startRes.mode === 'online')) mode = startRes.mode
  notifyState()
  return { ok: true, mode }
}

/** Toggle from a mic tap: active/pending flow stops, otherwise run the start flow. */
export async function toggleVoice(options = {}) {
  if (pending || sessionActive || listening) {
    await stopListening()
    return { ok: false, code: 'stopped' }
  }
  return startListening(options)
}
export const tapVoice = toggleVoice

// Test seam: a fresh launch, no cached prefs or listeners.
export function _resetVoice() {
  if (docLifecycleHandler && typeof document !== 'undefined') document.removeEventListener('visibilitychange', docLifecycleHandler)
  docLifecycleHandler = null
  try { if (appHandle && typeof appHandle.remove === 'function') appHandle.remove() } catch { /* */ }
  appHandle = null
  appListenerAdded = false
  epoch++
  activeEpoch = 0
  pending = false
  sessionActive = false
  listening = false
  starting = false
  restarting = false
  mode = null
  error = null
  lastStatus = null
  appActive = true
  onDeviceUnavailable = false
  autoRetryUsed = false
  attemptForcedOnline = false
  currentIsMounted = () => true
  prefsCache = null
  prefsLoading = null
  plugin = null
  pluginPromise = null
  pluginListenersRegistered = false
  stateListeners.clear()
  enabledListeners.clear()
  resultListeners.clear()
  errorListeners.clear()
}
