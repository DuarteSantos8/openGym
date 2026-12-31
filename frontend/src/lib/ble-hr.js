// Live Bluetooth Low Energy Heart Rate Monitor (0x180D / 0x2A37) lifecycle, local config,
// and workout heart-rate attribution.
//
// Device-local only: the chosen sensor UUID (`opengym-ble-hr.json`) is a hardware fact about
// this phone and NEVER goes into the synced profile `S`, backups, or server sync.
//
// Priority & Apple Health deduplication:
//   - Apple Watch / Wear OS (`watchClaimed`) always wins over BLE HRM.
//   - When BLE HRM is enabled with a saved sensor, PhoneWorkout (iOS 26+ AirPods HKWorkoutSession)
//     yields so no competing HealthKit session runs.
//   - BLE HR samples are NEVER written to Apple Health; AppleHealthPlugin continues to save only
//     the HKWorkout (+ kcal), eliminating duplicate HR samples alongside companion apps (Fitbit, etc.).
//   - Finished workouts receive per-set `set.hr` / `set.restHr` (via liveHrPatches) and session
//     summary `w.hr = { avg, max, src: 'ble', n }`, which post-workout Apple Health read-back will
//     never overwrite.
import { MOBILE, readJsonFile, writeJsonFile } from './mobile.js'
import { sanitizeHr, cleanSamples } from './heart-rate.js'
import { isLiveWorkout, liveHrPatches, noteRest } from './phone-workout.js'
import { publishLiveHr, clearLiveHr } from './live-hr.js'
import { getBleHrPlugin, isBleMockActive } from './ble-hr-plugin.js'

export const BLE_HR_FILE = 'opengym-ble-hr.json'
const LOCAL_FALLBACK_KEY = 'gym_ble_hr_config'
const RESTS_KEY = 'gym_ble_rests'
const SETTLE_MS = 3000

const DEFAULT_CONFIG = { enabled: false, device: null }

let cachedConfig = null
const configListeners = new Set()
const emitConfig = cfg => { for (const fn of configListeners) { try { fn(cfg) } catch { /* ignore */ } } }

const cleanDevice = d => {
  if (!d || typeof d !== 'object') return null
  const id = typeof d.id === 'string' ? d.id.trim() : ''
  if (!id) return null
  const name = typeof d.name === 'string' && d.name.trim() ? d.name.trim().slice(0, 80) : 'Heart rate sensor'
  return { id, name }
}

const cleanConfig = raw => {
  if (!raw || typeof raw !== 'object') return { ...DEFAULT_CONFIG }
  const device = cleanDevice(raw.device)
  return { enabled: !!raw.enabled && !!device, device }
}

function readLocalFallback () {
  try {
    return JSON.parse(localStorage.getItem(LOCAL_FALLBACK_KEY) || 'null')
  } catch { return null }
}

function writeLocalFallback (cfg) {
  try {
    localStorage.setItem(LOCAL_FALLBACK_KEY, JSON.stringify(cfg))
  } catch { /* ignore */ }
}

/** Load device-local BLE HRM config (`{ enabled, device }`). Never touches synced profile `S`. */
export async function loadBleHrConfig () {
  if (cachedConfig) return cachedConfig
  let raw = null
  if (MOBILE) {
    raw = await readJsonFile(BLE_HR_FILE).catch(() => null)
  }
  if (!raw) raw = readLocalFallback()
  cachedConfig = cleanConfig(raw)
  return cachedConfig
}

/** Save a patch to device-local BLE HRM config and notify listeners. */
export async function saveBleHrConfig (patch) {
  const cur = await loadBleHrConfig()
  const next = cleanConfig({ ...cur, ...patch })
  cachedConfig = next
  writeLocalFallback(next)
  if (MOBILE) {
    await writeJsonFile(BLE_HR_FILE, next).catch(() => {})
  }
  emitConfig(next)
  return next
}

export function onBleHrConfigChange (fn) {
  configListeners.add(fn)
  return () => configListeners.delete(fn)
}

/** Fast synchronous check used by PhoneWorkout coordination and DeviceLink status. */
export function isBleHrConfigured () {
  const cfg = cachedConfig || cleanConfig(readLocalFallback())
  return !!(cfg.enabled && cfg.device?.id)
}

/** Fast synchronous lookup for the saved sensor on this phone, if enabled. */
export function bleConfiguredDevice () {
  const cfg = cachedConfig || cleanConfig(readLocalFallback())
  return cfg.enabled && cfg.device?.id ? cfg.device : null
}

/** Pure planner: whether BLE HRM should record for the current state. */
export function bleSessionPlan ({ supported = false, enabled = false, hasDevice = false, S = null, tourSandbox = false, watchClaimed = false, running = false } = {}) {
  const off = reason => ({ run: false, reason })
  if (!supported) return off('unsupported')
  if (!enabled) return off('disabled')
  if (!hasDevice) return off('no-device')
  const A = S && S.active
  if (!isLiveWorkout(A, { tourSandbox })) return off('none')
  if (watchClaimed) return off('watch')
  return { run: true, reason: running ? 'run' : 'start' }
}

/**
 * Compute the session-level `w.hr = { avg, max, src: 'ble', n }` summary from recorded
 * `[ms, bpm]` samples within `[start, end]`. Returns null when fewer than 2 valid samples exist.
 */
export function sessionHrFromSamples (samples, start, end) {
  const s = Number(start), e = Number(end)
  const clean = cleanSamples(samples).filter(([t]) => {
    if (Number.isFinite(s) && s > 0 && t < s) return false
    if (Number.isFinite(e) && e > 0 && t > e) return false
    return true
  })
  if (clean.length < 2) return null
  let sum = 0, max = 0
  for (const [, bpm] of clean) {
    sum += bpm
    if (bpm > max) max = bpm
  }
  const hr = sanitizeHr({ avg: sum / clean.length, max })
  return hr ? { ...hr, src: 'ble', n: clean.length } : null
}

// Live connection snapshot for DevicesSheet / BleHrSettings.
let connSnapshot = { state: 'idle', bluetooth: 'unknown', permission: 'unknown', device: null, recordingWid: null, lastHeard: null, contact: true, error: null }
const stateListeners = new Set()
const emitState = () => { for (const fn of stateListeners) { try { fn(connSnapshot) } catch { /* ignore */ } } }

export const bleConnectionState = () => connSnapshot
export function onBleStateChange (fn) {
  stateListeners.add(fn)
  return () => stateListeners.delete(fn)
}

function updateConnSnapshot (patch) {
  connSnapshot = { ...connSnapshot, ...patch }
  emitState()
}

/* ---------- Settings / UI plugin helpers ---------- */

export async function bleHrStatus () {
  const p = await getBleHrPlugin()
  if (!p) return { supported: false, permission: 'unsupported', bluetooth: 'unknown', state: 'idle', device: null, recordingWid: null, mock: false }
  try {
    const st = await p.BLE.status()
    const out = { ...st, mock: !!p.mock }
    updateConnSnapshot({
      state: st?.state || 'idle',
      bluetooth: st?.bluetooth || 'unknown',
      permission: st?.permission || 'unknown',
      device: st?.device || null,
      recordingWid: st?.recordingWid || null,
      error: st?.error || null,
    })
    return out
  } catch {
    return { supported: false, permission: 'unknown', bluetooth: 'unknown', state: 'idle', device: null, recordingWid: null, mock: !!p.mock }
  }
}

export async function bleHrStartScan ({ includeConnected = true, timeoutMs = 12_000 } = {}) {
  const p = await getBleHrPlugin()
  if (!p) return { ok: false, reason: 'unsupported' }
  return p.BLE.startScan({ includeConnected, timeoutMs }).catch(() => ({ ok: false, reason: 'failed' }))
}

export async function bleHrStopScan () {
  const p = await getBleHrPlugin()
  if (!p) return { ok: false }
  return p.BLE.stopScan().catch(() => ({ ok: false }))
}

export async function bleHrConnect (device, { autoReconnect = true } = {}) {
  const clean = cleanDevice(device)
  if (!clean) return { ok: false, reason: 'invalid_device' }
  const p = await getBleHrPlugin()
  if (!p) return { ok: false, reason: 'unsupported' }
  const res = await p.BLE.connect({ deviceId: clean.id, name: clean.name, autoReconnect }).catch(() => ({ ok: false, reason: 'failed' }))
  if (res?.ok) {
    const savedDevice = cleanDevice(res.device) || clean
    await saveBleHrConfig({ enabled: true, device: savedDevice })
    if (connSnapshot.state === 'idle' || connSnapshot.state === 'scanning') {
      updateConnSnapshot({ state: 'connecting', device: savedDevice, error: null })
    }
  }
  return res
}

export async function bleHrDisconnect ({ forget = false } = {}) {
  const p = await getBleHrPlugin()
  if (p) await p.BLE.disconnect({ forget }).catch(() => {})
  clearLiveHr('ble')
  if (forget) {
    await saveBleHrConfig({ enabled: false, device: null })
  }
  updateConnSnapshot({ state: 'idle', ...(forget ? { device: null } : {}), error: null })
  return { ok: true }
}

export async function bleHrSetEnabled (enabled) {
  const cfg = await loadBleHrConfig()
  if (!enabled) {
    const p = await getBleHrPlugin()
    if (p && !connSnapshot.recordingWid) await p.BLE.disconnect({ forget: false }).catch(() => {})
    clearLiveHr('ble')
  }
  return saveBleHrConfig({ enabled: !!enabled, device: cfg.device })
}

export async function onBleDeviceFound (fn) {
  const p = await getBleHrPlugin()
  if (!p) return () => {}
  const sub = await Promise.resolve(p.BLE.addListener('deviceFound', fn)).catch(() => null)
  return () => { sub?.remove?.() }
}

/* ---------- Workout lifecycle coordinator ---------- */

const readRests = () => {
  try {
    const v = JSON.parse(localStorage.getItem(RESTS_KEY) || 'null')
    return v && typeof v === 'object' ? v : null
  } catch { return null }
}
const writeRests = v => {
  try {
    if (v) localStorage.setItem(RESTS_KEY, JSON.stringify(v))
    else localStorage.removeItem(RESTS_KEY)
  } catch { /* ignore */ }
}

/**
 * Started once by App.jsx on mobile (or dev mock mode).
 * Coordinates BLE recording with active workouts, set ticks, rest timers, and Apple Watch claims.
 */
export async function startBleHeartRate ({ useStore, useUI, apply, applySessionHr, watch }) {
  const p = await getBleHrPlugin()
  if (!p) return () => {}

  let supported = false
  let initialStatus = null
  try {
    initialStatus = await p.BLE.status()
    supported = !!initialStatus?.supported
    if (initialStatus && typeof initialStatus === 'object') {
      updateConnSnapshot({
        state: initialStatus.state || 'idle',
        bluetooth: initialStatus.bluetooth || 'unknown',
        permission: initialStatus.permission || 'unknown',
        device: initialStatus.device || null,
        recordingWid: initialStatus.recordingWid || null,
        error: initialStatus.error || null,
      })
    }
  } catch { supported = false }
  if (!supported && !p.mock) return () => {}

  let cfg = await loadBleHrConfig()
  let running = null // { wid, start }
  let rests = {}
  const savedRests = readRests()
  const keepRests = () => { if (running) writeRests({ wid: running.wid, rests }) }

  let settleTm = null
  let busy = Promise.resolve()
  let recovered = false

  const getS = () => useStore.getState().S
  const ready = () => useStore.getState().ready !== false

  const measure = async (run, w, endedAt = null, explicitSamples = null) => {
    if (!run || !w) return
    let samples = explicitSamples
    if (!Array.isArray(samples)) {
      try { samples = (await p.BLE.samples({ wid: run.wid, since: run.start }))?.samples || [] } catch { samples = [] }
    }
    const patches = liveHrPatches(w, samples, { rests, from: run.start, endedAt })
    if (patches.length) apply(patches)
    if (endedAt != null && typeof applySessionHr === 'function') {
      const wStart = Number(w.start) > 0 ? Number(w.start) : run.start
      const sessionHr = sessionHrFromSamples(samples, wStart, endedAt)
      if (sessionHr) applySessionHr(w.id, sessionHr)
    }
  }

  const stop = async finalize => {
    const r = running
    if (!r) return
    running = null
    clearLiveHr('ble')
    clearTimeout(settleTm)
    const w = finalize ? (getS()?.workouts || []).find(x => x && x.id === r.wid) : null
    let samples = []
    try {
      const res = await p.BLE.stopRecording({ wid: r.wid, keepSamples: false })
      samples = Array.isArray(res?.samples) ? res.samples : []
    } catch { samples = [] }
    if (w) await measure(r, w, Number(w.end) || Date.now(), samples)
    writeRests(null)
    rests = {}
    updateConnSnapshot({ recordingWid: null, state: 'idle' })
  }

  const evaluate = () => { busy = busy.then(evaluateNow).catch(() => {}); return busy }
  const evaluateNow = async () => {
    if (!ready() || useStore.getState().tourSandbox) return
    const S = getS()
    const A = S?.active

    // Recover a recording session that survived an app reload / background restoration.
    if (!recovered) {
      recovered = true
      try {
        const st = initialStatus || (await p.BLE.status())
        initialStatus = null
        if (st?.recordingWid) {
          running = { wid: st.recordingWid, start: Number(st.recordingStart) || Date.now() }
          rests = savedRests && savedRests.wid === running.wid && savedRests.rests ? savedRests.rests : {}
        }
      } catch { /* ignore */ }
    }

    if (running && A?.id !== running.wid) {
      await stop(true)
      return evaluateNow()
    }

    const plan = bleSessionPlan({
      supported: supported || !!p.mock,
      enabled: cfg.enabled,
      hasDevice: !!cfg.device?.id,
      S,
      watchClaimed: !!(A?.id && watch?.claimed?.(A.id)),
      running: !!running,
    })

    if (!plan.run) {
      if (running) await stop(false)
      return
    }

    if (!running) {
      try {
        // Ensure the native layer knows which saved peripheral to connect to (e.g. after a fresh install restore).
        const startAt = Number(A.start) > 0 ? Number(A.start) : Date.now()
        const res = await p.BLE.startRecording({ wid: A.id, startedAt: startAt })
        if (!res?.ok) return
        running = { wid: A.id, start: Number(res.startedAt) || startAt }
        rests = {}
        keepRests()
        updateConnSnapshot({ recordingWid: A.id })
      } catch { return }
    }
  }

  const settle = () => {
    clearTimeout(settleTm)
    settleTm = setTimeout(() => {
      const A = getS()?.active
      if (running && A?.id === running.wid) measure(running, A).catch(() => {})
    }, SETTLE_MS)
  }

  let doneCount = -1
  const countDone = A => {
    let n = 0
    for (const e of A?.entries || []) {
      for (const s of e?.sets || []) {
        if (s?.done || (s?.sides && (s.sides.L?.done || s.sides.R?.done))) n++
      }
    }
    return n
  }

  const offStore = useStore.subscribe((s, prev) => {
    if (s.ready && !prev.ready) { evaluate(); return }
    if (s.S === prev.S && s.tourSandbox === prev.tourSandbox) return
    const A = s.S?.active, B = prev.S?.active
    if (A?.id !== B?.id || !!A?.backfill !== !!B?.backfill || s.tourSandbox !== prev.tourSandbox) {
      doneCount = -1
      evaluate()
    }
    if (running && A?.id === running.wid) {
      const n = countDone(A)
      if (n !== doneCount) { doneCount = n; settle() }
    }
  })

  const offUI = useUI.subscribe((s, prev) => {
    if (s.timer === prev.timer || !running) return
    noteRest(rests, prev.timer, s.timer)
    keepRests()
    settle()
  })

  const offCfg = onBleHrConfigChange(next => {
    cfg = next
    evaluate()
  })

  const offClaim = watch?.onClaim?.(() => evaluate()) || (() => {})

  const subHr = await Promise.resolve(p.BLE.addListener('heartRate', e => {
    const at = Number(e?.at) || Date.now()
    const device = typeof e?.device === 'string' && e.device.trim() ? e.device.trim().slice(0, 60) : (cfg.device?.name || 'Heart rate sensor')
    if (e?.contact === false) {
      updateConnSnapshot({ contact: false })
      return
    }
    const bpm = Math.round(Number(e?.bpm))
    if (!(bpm >= 25 && bpm <= 250)) return
    updateConnSnapshot({ lastHeard: at, contact: true, state: 'connected' })
    // Publish live BPM whenever a workout is recording OR user is actively connected in Settings.
    if (running || connSnapshot.state === 'connected') {
      publishLiveHr('ble', { bpm, at, device, source: 'ble' })
    }
  })).catch(() => null)

  const subState = await Promise.resolve(p.BLE.addListener('stateChange', e => {
    if (!e || typeof e !== 'object') return
    updateConnSnapshot({
      state: e.state || connSnapshot.state,
      bluetooth: e.bluetooth ?? connSnapshot.bluetooth,
      permission: e.permission ?? connSnapshot.permission,
      device: e.device !== undefined ? e.device : connSnapshot.device,
      recordingWid: e.recordingWid !== undefined ? e.recordingWid : connSnapshot.recordingWid,
      error: e.error || null,
    })
    if (e.state === 'idle') clearLiveHr('ble')
  })).catch(() => null)

  const onVisible = () => {
    if (document.visibilityState === 'visible') {
      evaluate()
      settle()
    }
  }
  document.addEventListener('visibilitychange', onVisible)

  evaluate()

  return () => {
    offStore()
    offUI()
    offCfg()
    offClaim()
    subHr?.remove?.()
    subState?.remove?.()
    document.removeEventListener('visibilitychange', onVisible)
    clearTimeout(settleTm)
  }
}

export function _resetBleHrForTest () {
  cachedConfig = null
  configListeners.clear()
  stateListeners.clear()
  connSnapshot = { state: 'idle', bluetooth: 'unknown', permission: 'unknown', device: null, recordingWid: null, lastHeard: null, contact: true, error: null }
  clearLiveHr('ble')
  try { localStorage.removeItem(LOCAL_FALLBACK_KEY); localStorage.removeItem(RESTS_KEY) } catch { /* ignore */ }
}

export { isBleMockActive }
