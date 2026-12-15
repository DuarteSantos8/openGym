// Health Connect on the Android app (#200): turning it on, and keeping it in step with the log.
// What gets written is worked out in lib/health-connect.js; this file owns the native plugin
// (HealthConnectPlugin.java) and the phone's own record of what it wrote.
//
// It is a fact about this phone, not about the training log: kept in its own file in the app's
// data directory, never in S, so it does not sync to a server, ride in a backup, or switch on a
// second phone. Off until the user turns it on; nothing is asked of Health Connect before that.
//
// The iPhone app does the same with Apple Health (AppleHealthPlugin.swift): the same calls, the
// same records, the same file. There it also asks to read the heart rate and the body weight, for
// the Apple Watch app (its workout session shows the heart rate per set), and tells the watch
// whether it is on (setEnabled: the App Group's "healthEnabled", which the watch link passes on).
//
// Since v1.4.3 it can also read two things back (#544, #127), each behind a switch of its own and
// off by default: the heart rate during a finished workout (for any watch that saves to the hub,
// not just the Apple Watch), and weigh-ins other apps saved there. Only while the app is open, only
// the workouts of the last day and the weigh-ins since the last read (30 days the first time), so
// no background or history permission is asked for. What it decides is in lib/health-read.js.
//
// The web build never gets here (MOBILE is a build-time flag).
import { mergeHeartRate, mergeWeighIns, lacksHeartRate, mergeBodyComp } from './health-read.js'
import { bucketHrSamples, cleanSamples } from './heart-rate.js'
import { mergeVitals } from './vitals.js'
import { mergeHealthActivities } from './activities.js'
import { isoOf } from './format.ts'
import { MOBILE, nativePlatform, readJsonFile, writeJsonFile } from './mobile.js'
import { healthRecords, planSync, writtenIds, goneIds, recordKey, withoutHr } from './health-connect.js'
import { isOn } from './modules.js'
import { exerciseNameFor } from './i18n-core.ts'
import { EXIDX } from './exercises.ts'
import { speedUnitOf } from './speed.js'
import { BODY_READS, VITAL_READS, ALL_CAPS, capsOf, canRead, readsFor, vitalsReadable } from './health-caps.ts'

export const HEALTH_FILE = 'opengym-health.json'
// How many ids of records the store refused are remembered (syncOnce, `refused`).
export const REFUSED_MAX = 50
const OFF = { on: false, removing: false, kcalAsked: false, totalKcalAsked: false, hrAsked: false, segments: true, written: {}, hrSamples: {}, at: 0, error: null, readHr: false, readWeight: false, wHistory: false, wCursor: 0, seen: {}, hrTried: {}, readError: null, readBody: false, body: {}, bCursor: 0, readVitals: false, vitals: {}, readSport: false, sCursor: 0 }

// Wrapped in an object, as in rest-alert.js: a Capacitor plugin proxy answers `then`, so a
// promise resolved with the bare proxy never settles.
let pluginP = null
const plugin = () => pluginP || (pluginP = (async () => {
  const platform = await nativePlatform()
  if (!platform) return null
  const { registerPlugin } = await import('@capacitor/core')
  return { HC: registerPlugin(platform === 'ios' ? 'AppleHealth' : 'HealthConnect'), platform }
})().catch(() => null))

// iPhone: the switch as the watch reads it. Android has no watch to tell.
async function mirrorOn(on) {
  const p = await plugin().catch(() => null)
  if (p?.platform === 'ios') await p.HC.setEnabled({ on: !!on }).catch(() => {})
}

// The file's content, read once and then kept here: a save while it is off (the usual case) must
// not cost a file read, and every change to it goes through saveHealth anyway.
// Only what was read is kept: no file (never switched on), or one that could not be read this
// time, answers "off" without sticking, so the next look reads the file again. A read that failed
// once at launch after an app update used to leave it off for good (#1694).
let cached = null
let durable = null
let loading = null
let saving = Promise.resolve()
export async function loadHealth() {
  if (cached) return cached
  // Overlapping cold calls share one read; a write made while the read is pending keeps its newer
  // state. Missing or unreadable files answer "off" without sticking in `cached` (#1694).
  loading ||= readJsonFile(HEALTH_FILE).then(f => {
    if (cached) return cached
    if (!f || typeof f !== 'object') return { ...OFF }
    const map = v => (v && typeof v === 'object' && !Array.isArray(v) ? v : {})
    cached = { ...OFF, ...f, written: map(f.written), hrSamples: map(f.hrSamples), seen: map(f.seen), hrTried: map(f.hrTried), body: map(f.body), vitals: map(f.vitals) }
    durable = cached
    return cached
  }).finally(() => { loading = null })
  return loading
}
const saveHealth = (h, { strict = false } = {}) => {
  cached = h
  const run = saving.catch(() => {}).then(async () => {
    const ok = await writeJsonFile(HEALTH_FILE, h, { strict })
    if (ok !== false) durable = h
  })
  saving = run.catch(() => {})
  return strict ? run : saving
}
// Merges onto the newest in-memory copy so concurrent write and read passes do not clobber each other.
const patchHealth = (patch, opts) => saveHealth({ ...(cached || OFF), ...patch }, opts)

/** { status: 'available' | 'update' | 'missing' | 'unsupported', granted, platform } */
export async function healthStatus() {
  if (!MOBILE) return { status: 'unsupported', granted: false, platform: null }
  try {
    const p = await plugin()
    if (!p) return { status: 'unsupported', granted: false, platform: null }
    return { ...(await p.HC.status()), platform: p.platform }
  } catch { return { status: 'unsupported', granted: false, platform: null } }
}

// What this build may read (lib/health-caps.ts): the package's declared permissions, which do not
// change while it runs, so asked once. A failed answer is not kept and counts as "everything".
let capsP = null
/** { reads: [names] | null } from the native status (`available`); null reads = all of them. */
export function healthCaps() {
  if (!MOBILE) return Promise.resolve(ALL_CAPS)
  if (capsP) return capsP
  const ask = (async () => {
    const p = await plugin()
    if (!p) return ALL_CAPS
    return capsOf(await p.HC.status())
  })()
  capsP = ask.catch(() => { capsP = null; return ALL_CAPS })
  return capsP
}

/** iPhone: asks Apple Health for the birth date the watch's Zones page needs (or opens Health once answered). */
export async function allowBirthDate() {
  const p = await plugin()
  if (p?.platform === 'ios') await p.HC.allowBirthDate()
}

/** Health Connect's own screen for what apps wrote, or its store page where it is missing. */
export async function openHealthConnect() {
  const p = await plugin()
  if (p) await p.HC.openSettings()
}

const nameOf = e => (EXIDX[e.id] ? exerciseNameFor(EXIDX[e.id]) : (e.n || e.id))

// One sync at a time. A change that comes in while one runs is not lost: the running one is
// followed by a single further pass with the newest state.
let running = null
let again = null
let disconnecting = 0
const listeners = new Set()
/** Called with the file's new content after every sync, for the Settings row. */
export function onHealthChange(cb) { listeners.add(cb); return () => listeners.delete(cb) }
const told = h => { listeners.forEach(cb => { try { cb(h) } catch { /* a closed screen */ } }) }

/**
 * Writes what changed since the last sync and removes what was deleted from openGym. A no-op
 * while it is off. Resolves with the file's content afterwards; `error` is 'permission' when
 * Health Connect refused (the user took the permission back), 'unavailable' when it is gone.
 */
export function syncHealth(S) {
  if (!MOBILE) return Promise.resolve(null)
  // Not read yet: initHealthSync reads it at launch and syncs then, which covers a save made
  // before that; the save path itself never waits on the file.
  if (!cached || !cached.on || cached.removing) return Promise.resolve(cached)
  if (disconnecting) return Promise.resolve(cached)
  // Settings → Modules: Health off pauses the sync. Nothing is disconnected; switched back on, the
  // next save writes everything that changed meanwhile (planSync compares with what was written).
  if (S && !isOn(S, 'health')) return Promise.resolve(cached)
  if (running) { again = S; return running }
  again = null
  running = (async () => {
    let h = await loadHealth()
    let next = S
    while (next) {
      if (disconnecting) { again = null; break }
      h = await loadHealth()
      if (!disconnecting && h.on && !h.removing) h = await syncOnce(next, h)
      // A state that came in meanwhile, taken only now: cleared before a pass, it would lose a
      // change made while the pass was starting.
      next = disconnecting ? null : again
      again = null
    }
    return h
  })().finally(() => { running = null })
  return running
}

// Keep at most this many workouts' cached 5-second HR samples in the local health file (~1–2 MB max).
export const HR_SAMPLES_MAX = 150
function trimHrSamples(map) {
  const entries = Object.entries(map || {})
  if (entries.length <= HR_SAMPLES_MAX) return map
  entries.sort((a, b) => (Number(a[1]?.at) || 0) - (Number(b[1]?.at) || 0))
  return Object.fromEntries(entries.slice(-HR_SAMPLES_MAX))
}
function pruneHrSamples(map, gone) {
  if (!map || !gone?.size) return null
  let changed = false
  const out = {}
  for (const [wid, v] of Object.entries(map)) {
    if (gone.has('opengym-w-' + wid)) changed = true
    else out[wid] = v
  }
  return changed ? out : null
}

/**
 * Remembers 5-second averaged [ms, bpm] heart rate samples measured for workout `wid` (e.g. from
 * the Wear OS watch) in this phone's health file, so Health Connect gets the real series beside the
 * workout (#1370). A watch recording always beats one read back from Health Connect. Triggers a
 * Health Connect sync when writing is on and state is given.
 */
export async function recordWorkoutHrSamples(wid, samples, { src = 'watch', n = 0, S = null, now = Date.now(), accept = null } = {}) {
  if (!MOBILE || typeof wid !== 'string' || !wid) return false
  const readState = () => (typeof S === 'function' ? S() : S)
  const isDeleted = st => Boolean(st && goneIds(st).has('opengym-w-' + wid))
  if (isDeleted(readState())) return false
  if (accept && !accept()) return false
  const clean = cleanSamples(samples)
  if (!clean.length) return false
  const list = bucketHrSamples(clean, clean[0][0], Math.max(clean[clean.length - 1][0], clean[0][0] + 1))
  if (!list.length) return false
  const h = await loadHealth()
  const state = readState()
  if (isDeleted(state)) return false
  if (accept && !accept()) return false
  const cur = (cached || h).hrSamples?.[wid]
  const dur = durable?.hrSamples?.[wid]
  const count = Math.max(Number(n) || 0, list.length)
  if ((dur?.src === 'watch' || cur?.src === 'watch') && src !== 'watch') return false
  const covered = e => e && e.src === src && Array.isArray(e.samples) && e.samples.length >= list.length && (Number(e.n) || 0) >= count
  if (covered(dur)) return false
  const entry = covered(cur) ? cur : { src, n: count, samples: list, at: now }
  const baseMap = { ...(cached?.hrSamples || h.hrSamples || {}) }
  if (state) {
    const gone = goneIds(state)
    for (const id of Object.keys(baseMap)) if (gone.has('opengym-w-' + id)) delete baseMap[id]
  }
  const next = trimHrSamples({ ...baseMap, [wid]: entry })
  await patchHealth({ hrSamples: next }, { strict: true })
  const afterState = readState()
  if (!disconnecting && cached?.on && !cached?.removing && afterState) syncHealth(afterState).catch(() => {})
  return true
}

// Sessions that had a companion HeartRateRecord exported (or whose stale -hr needs removal) go
// along as `hr`, so Android Health Connect can report them in `left` if WRITE_HEART_RATE was later
// revoked (#1370).
const removeArgs = (ids, written) => {
  const set = new Set(ids.sessions.filter(id => written?.[id]?.hr))
  for (const id of ids.hr || []) set.add(id)
  const base = { sessions: ids.sessions, weights: ids.weights }
  return set.size ? { ...base, hr: [...set] } : base
}

function keepPendingHr(target, ids, prevWritten) {
  for (const id of ids || []) {
    const prev = prevWritten?.[id]
    if (!prev) continue
    target[id] = target[id]
      ? { ...target[id], hr: true, ...(prev.hrReal ? { hrReal: true, b: target[id].h } : {}), ...(prev.span ? { span: prev.span } : {}) }
      : prev
  }
}

// Optional write permissions asked once for phones that turned Health on before they existed:
// active energy (#724) on both platforms, total energy and heart rate (#1370) on Android Health Connect.
async function writeAllowed(p, h) {
  const st = await p.HC.status().catch(() => null)
  const onScreen = typeof document === 'undefined' || document.visibilityState !== 'hidden'
  const askKcal = st?.calories === false && st.granted && !h.kcalAsked && onScreen
  const askTotalKcal = p.platform !== 'ios' && st?.totalCalories === false && st.granted && !h.totalKcalAsked && onScreen
  const askHr = p.platform !== 'ios' && st?.heartRate === false && st.granted && !h.hrAsked && onScreen
  if (!askKcal && !askTotalKcal && !askHr) {
    return {
      kcal: st?.calories === true,
      totalKcal: p.platform !== 'ios' && st?.totalCalories === true,
      hr: p.platform !== 'ios' && st?.heartRate === true,
      h,
    }
  }
  const write = [...(askKcal ? ['calories'] : []), ...(askTotalKcal ? ['totalCalories'] : []), ...(askHr ? ['heartRate'] : [])]
  const res = await p.HC.requestPermissions({ read: [], write }).catch(() => null)
  // Persist the one-time asked flags only after a completed permission response (including denial),
  // not when the request itself rejected, so later syncs can retry.
  if (res) {
    await patchHealth({
      ...(askKcal ? { kcalAsked: true } : {}),
      ...(askTotalKcal ? { totalKcalAsked: true } : {}),
      ...(askHr ? { hrAsked: true } : {}),
    })
  }
  return {
    kcal: askKcal ? res?.calories === true : st?.calories === true,
    totalKcal: p.platform !== 'ios' && (askTotalKcal ? res?.totalCalories === true : st?.totalCalories === true),
    hr: p.platform !== 'ios' && (askHr ? res?.heartRate === true : st?.heartRate === true),
    h: cached || h,
  }
}

async function syncOnce(S, h) {
  const p = await plugin()
  if (!p) return h
  const allowed = await writeAllowed(p, h)
  if (disconnecting || !cached?.on || cached?.removing) return cached || h
  h = allowed.h
  const gone = goneIds(S)
  // Segments (the sets, #816), total calories and 5-second averaged heart rate (#1370) only for Health Connect.
  const plan = planSync(healthRecords(S, {
    nameOf, speedUnit: speedUnitOf(S),
    kcal: allowed.kcal, totalKcal: allowed.totalKcal,
    segments: p.platform === 'android' && h.segments !== false,
    heartRate: allowed.hr, hrSamples: h.hrSamples,
  }), h.written, gone)
  const removeHr = plan.remove.hr || []
  const nothing = !plan.sessions.length && !plan.weights.length && !plan.remove.sessions.length && !plan.remove.weights.length && !removeHr.length
  if (nothing) {
    const prunedHr = pruneHrSamples(cached?.hrSamples, gone)
    if (prunedHr) await patchHealth({ hrSamples: prunedHr })
    if (!h.error) return cached || h
    // Nothing to write, but the last attempt failed: clear it once Health Connect says yes again.
    const st = await p.HC.status().catch(() => null)
    if (!(st?.status === 'available' && st.granted)) return cached || h
    await patchHealth({ error: null })
    told(cached)
    return cached
  }
  const patch = {}
  try {
    let written = plan.written
    if (plan.sessions.length || plan.weights.length) {
      const res = await p.HC.write({ sessions: plan.sessions, weights: plan.weights })
      // Each record is written on its own (v1.4.5): one the store refused (`failed`) or the native
      // side found invalid (`skipped`) never fails the rest, and is kept as written like them, so
      // it is not tried again at every sync and every launch; it is once it changes in the log
      // (a new fingerprint). Remembered, the last few, for a bug report.
      const sessionSkipped = (Array.isArray(res?.skipped) ? res.skipped : []).filter(id => typeof id === 'string' && id)
      const sessionFailed = (Array.isArray(res?.failed) ? res.failed : []).filter(id => typeof id === 'string' && id)
      const hrSkipped = (Array.isArray(res?.hrSkipped) ? res.hrSkipped : []).filter(id => typeof id === 'string' && id)
      const hrFailed = (Array.isArray(res?.hrFailed) ? res.hrFailed : []).filter(id => typeof id === 'string' && id)
      const refused = [...sessionSkipped, ...sessionFailed, ...hrSkipped.map(id => id + '-hr'), ...hrFailed.map(id => id + '-hr')]
      if (refused.length) patch.refused = [...new Set([...(Array.isArray(cached?.refused) ? cached.refused : []), ...refused])].slice(-REFUSED_MAX)
      // iPhone allows workouts without bodyMass: leave unwritten weights out of written so turning
      // Body Weight on later still syncs them.
      if (res?.weightsDenied) {
        written = { ...written }
        for (const w of plan.weights) {
          if (h.written[w.id]) written[w.id] = h.written[w.id]
          else delete written[w.id]
        }
      }
      // Companion HeartRateRecords can fail independently or be skipped without WRITE_HEART_RATE:
      // preserve prior confirmed HR state, avoid marking unwritten companions as exported, and
      // remember explicitly rejected HR payloads in `hrRefused` so they do not spin unchanged.
      const hrWrittenSet = Array.isArray(res?.hrWritten) ? new Set(res.hrWritten) : null
      const hrRejectedSet = new Set([...hrSkipped, ...hrFailed])
      const sessionRefusedSet = new Set([...sessionSkipped, ...sessionFailed])
      if (res?.hrDenied || hrWrittenSet || hrRejectedSet.size || sessionRefusedSet.size) {
        for (const s of plan.sessions) {
          if (!s.hr?.length) continue
          const hrOk = hrWrittenSet
            ? hrWrittenSet.has(s.id)
            : (!res?.hrDenied && !hrRejectedSet.has(s.id) && !sessionRefusedSet.has(s.id))
          if (hrOk) continue
          if (written === plan.written) written = { ...written }
          const prev = h.written[s.id]
          const base = recordKey(withoutHr(s))
          const fullHash = plan.written[s.id]?.h
          const keepPrevHr = prev?.hr
            ? { hr: true, ...(prev.hrReal ? { hrReal: true, b: base } : {}), ...(prev.span ? { span: prev.span } : {}) }
            : {}
          if (sessionRefusedSet.has(s.id)) {
            written[s.id] = { k: 'session', h: fullHash || base, ...keepPrevHr, ...(prev?.hr && fullHash ? { hrRefused: fullHash } : {}) }
          } else if (hrRejectedSet.has(s.id)) {
            written[s.id] = { k: 'session', h: base, ...keepPrevHr, ...(fullHash ? { hrRefused: fullHash } : {}) }
          } else {
            written[s.id] = { k: 'session', h: base, ...keepPrevHr }
          }
        }
      }
      // Written but not yet removed (including pending -hr cleanups): kept, so a failed remove is tried again.
      const kept = Object.fromEntries(Object.entries(h.written).filter(([id]) => !plan.written[id]))
      patch.written = { ...kept, ...written }
      keepPendingHr(patch.written, removeHr, h.written)
    }
    let permissionBlocked = false
    if (plan.remove.sessions.length || plan.remove.weights.length || removeHr.length) {
      // Apple Health answers what it could not take out (`left`: one the watch saved that the
      // phone may not delete); Android Health Connect answers sessions whose companion HR record
      // could not be removed without WRITE_HEART_RATE: kept as written, so the next sync tries again.
      const args = removeArgs(plan.remove, h.written)
      const res = await p.HC.remove(args)
      const left = Array.isArray(res?.left) ? res.left : []
      if (left.length) {
        const pendingHr = new Set(args.hr || [])
        if (p.platform === 'android' && left.some(id => pendingHr.has(id))) permissionBlocked = true
        written = { ...written }
        keepPendingHr(written, left, h.written)
      }
    }
    patch.written = written
    patch.at = Date.now()
    patch.error = permissionBlocked ? 'permission' : null
  } catch (e) {
    patch.error = e?.code === 'permission' ? 'permission' : e?.code === 'unavailable' ? 'unavailable' : 'failed'
    if (!patch.written && e?.code === 'permission' && (Array.isArray(e?.data?.written) || Array.isArray(e?.data?.hrWritten))) {
      const partialWritten = new Set((Array.isArray(e.data.written) ? e.data.written : []).filter(id => typeof id === 'string' && id))
      const partialHr = new Set((Array.isArray(e.data.hrWritten) ? e.data.hrWritten : []).filter(id => typeof id === 'string' && id))
      if (partialWritten.size || partialHr.size) {
        const nextWritten = { ...h.written }
        const sessionById = new Map(plan.sessions.map(s => [s.id, s]))
        for (const id of new Set([...partialWritten, ...partialHr])) {
          const entry = plan.written[id]
          if (!entry) continue
          const s = sessionById.get(id)
          if (s && s.hr?.length && !partialHr.has(id)) {
            const prev = h.written[id]
            const base = recordKey(withoutHr(s))
            nextWritten[id] = prev?.hr
              ? { k: 'session', h: base, hr: true, ...(prev.hrReal ? { hrReal: true, b: base } : {}), ...(prev.span ? { span: prev.span } : {}) }
              : { k: 'session', h: base }
          } else if (s && partialHr.has(id) && !partialWritten.has(id)) {
            const prev = h.written[id]
            nextWritten[id] = prev
              ? { ...prev, hr: true, ...(entry.hrReal ? { hrReal: true, b: prev.h } : {}), ...(entry.span ? { span: entry.span } : {}) }
              : entry
          } else {
            nextWritten[id] = entry
          }
        }
        patch.written = nextWritten
      }
    }
  }
  const prunedHr = pruneHrSamples(cached?.hrSamples, gone)
  if (prunedHr) patch.hrSamples = prunedHr
  await patchHealth(patch)
  told(cached)
  return cached
}

/**
 * Turning it on: asks for the two write permissions, then writes the whole log once. Resolves
 * with { ok, reason } — reason 'denied' when the user did not grant both, or the status when
 * Health Connect is not there to ask.
 */
export async function enableHealth(S) {
  const p = await plugin()
  if (!p) return { ok: false, reason: 'unsupported' }
  const h0 = await loadHealth()
  const st = await p.HC.status().catch(() => ({ status: 'unsupported' }))
  if (st.status !== 'available') return { ok: false, reason: st.status }
  const asked = !st.granted
  const granted = st.granted || (await p.HC.requestPermissions().catch(() => ({ granted: false }))).granted
  if (!granted) return { ok: false, reason: 'denied' }
  let hrGranted = st.heartRate === true
  if (p.platform !== 'ios' && st.granted && st.heartRate === false && h0.error === 'permission') {
    const hrRes = await p.HC.requestPermissions({ read: [], write: ['heartRate'] }).catch(() => null)
    if (hrRes) hrGranted = hrRes.heartRate === true
  }
  await loadHealth()
  // The default ask includes active energy and (on Android) total energy and heart rate, all optional.
  await patchHealth({
    on: true, error: null, removing: false,
    ...(asked || st.calories === true ? { kcalAsked: true } : {}),
    ...(asked || st.totalCalories === true ? { totalKcalAsked: true } : {}),
    ...(asked || hrGranted ? { hrAsked: true } : {}),
  })
  await mirrorOn(true)
  const after = await syncHealth(S)
  return { ok: !after?.error, reason: after?.error || null, health: after }
}

/**
 * Turning it off stops the writing. With `removeWritten`, what openGym wrote is taken out of
 * Health Connect too; without it, it stays there as the user's own data. Rejects when the
 * removal fails, and then stays on, so nothing is left behind that the phone forgot it wrote.
 */
export async function disableHealth({ removeWritten = false } = {}) {
  disconnecting++
  try {
    while (running) await running.catch(() => {})
    const h = await loadHealth()
    if (removeWritten) {
      const ids = writtenIds(h.written)
      if (ids.sessions.length || ids.weights.length) {
        const p = await plugin()
        if (!p) throw new Error('unavailable')
        const args = removeArgs(ids, h.written)
        const res = await p.HC.remove(args)
        const left = Array.isArray(res?.left) ? res.left.filter(id => h.written[id]) : []
        if (left.length) {
          const pendingHr = new Set(args.hr || [])
          const hrBlocked = p.platform === 'android' && left.some(id => pendingHr.has(id))
          await patchHealth({
            written: Object.fromEntries(left.map(id => [id, h.written[id]])),
            removing: true,
            ...(hrBlocked ? { error: 'permission' } : {}),
          })
          told(cached)
          throw Object.assign(new Error('incomplete'), { code: 'permission', left })
        }
      }
    }
    await patchHealth({ on: false, error: null, removing: false, ...(removeWritten ? { written: {} } : {}) })
    await mirrorOn(false)
    told(cached)
    return cached
  } finally {
    disconnecting--
  }
}

/**
 * Toggles writing per-set ExerciseSegments on Android Health Connect. Off leaves segments out
 * so apps that skip sessions carrying them (Samsung Health) still import the workout.
 */
export async function setHealthSegments(on, S = null) {
  await loadHealth()
  await patchHealth({ segments: !!on })
  told(cached)
  const state = typeof S === 'function' ? S() : S
  if (!disconnecting && cached?.on && !cached?.removing && state) await syncHealth(state).catch(() => {})
  return cached
}

// Back in the foreground: a change synced from another device while the phone was away, or a
// permission the user granted again in Health Connect's own settings, is picked up then.
let started = false
export function initHealthSync(getState, apply = null) {
  if (!MOBILE || started) return
  started = true
  applyRef = apply
  import('@capacitor/app').then(({ App }) => {
    App.addListener('appStateChange', ({ isActive }) => {
      if (!isActive) return
      // not read yet (or not readable at launch): read it now, then sync
      ;(cached ? Promise.resolve() : loadHealth()).then(() => {
        syncHealth(getState()).catch(() => {})
        readHealth(getState, { force: true }).catch(() => {})
      }).catch(() => {})
    })
  }).catch(() => {})
  // Once at launch, for a workout finished just before the app was closed. Reading the file here
  // also settles whether it is on, which the saves wait for (syncHealth).
  setTimeout(() => loadHealth().then(h => {
    if (cached) mirrorOn(h.on)
    readHealth(getState, { force: true }).catch(() => {})
    return syncHealth(getState())
  }).catch(() => {}), 3000)
}

/* ------------------------------------------------------------------ reading back (v1.4.3) -- */

// How long after a workout its heart rate is still looked for: Garmin and Fitbit hand theirs to
// the hub when the watch next syncs, which can be hours later.
export const HR_WINDOW_MS = 24 * 3600e3
// Between two reads of the same thing, at most this often while the app is in use, and this often
// when it comes back to the foreground.
const READ_EVERY_MS = 10 * 60e3
const RESUME_EVERY_MS = 2 * 60e3
// The first read of weigh-ins goes this far back (what Health Connect gives without the history
// permission); later ones from the newest seen, minus a margin for a scale that syncs late.
export const WEIGHT_FIRST_MS = 30 * 24 * 3600e3
// With Health Connect's history permission (Android, idea from #801) the first read goes back a
// year instead, so a scale's weigh-ins from before openGym arrive too. Asked for with the weight;
// refused, the read simply stays at 30 days.
export const WEIGHT_HISTORY_MS = 365 * 24 * 3600e3
const WEIGHT_MARGIN_MS = 2 * 24 * 3600e3
const SEEN_KEEP_MS = 60 * 24 * 3600e3

const srcOf = platform => (platform === 'ios' ? 'ah' : 'hc')

// The store's update, given at launch (initHealthSync): a read result goes into the log the way any
// other change does, so it is saved, stamped and synced.
let applyRef = null
let readRunning = null
let lastWeightRead = 0
let lastBodyRead = 0
let lastVitalsRead = 0
let lastSportRead = 0

// The hub's names for what the body-composition switch reads (Apple Health has the first two) and
// for the vitals switch (lib/vitals.js), now in lib/health-caps.ts with what this build may read.
export { BODY_READS, VITAL_READS }
// Sport (v1.4.5, gm-hooks, lib/activities.js): other apps' workouts (a run from Strava or the watch,
// a padel match) as activities. One permission: the store's exercise sessions / workouts.
export const SPORT_READS = ['exercise']
const readKey = kind => (kind === 'hr' ? 'readHr' : kind === 'body' ? 'readBody' : kind === 'vitals' ? 'readVitals' : kind === 'sport' ? 'readSport' : 'readWeight')
const anyRead = h => !!(h && (h.readHr || h.readWeight || h.readBody || h.readVitals || h.readSport))

/**
 * Turns one of the reads on (`kind`: 'hr' | 'weight' | 'body' | 'vitals' | 'sport'): asks for that read permission
 * only, then reads once. Resolves with { ok, reason }; reason 'denied' when it was not granted.
 */
export async function enableRead(kind, getState, { apply = null } = {}) {
  const p = await plugin()
  if (!p) return { ok: false, reason: 'unsupported' }
  const st = await p.HC.status().catch(() => ({ status: 'unsupported' }))
  if (st.status !== 'available') return { ok: false, reason: st.status }
  const perm = kind === 'hr' ? 'heartRate' : kind === 'body' ? 'body' : kind === 'vitals' ? 'vitals' : kind === 'sport' ? 'exercise' : 'weight'
  // Only what this build declares (the Play build leaves some out, lib/health-caps.ts).
  const caps = capsOf(st)
  // The history permission only where Health Connect has it (status says so); Apple Health has none.
  const history = kind === 'weight' && p.platform !== 'ios' && st.history === true && canRead(caps, 'history')
  const read = readsFor(kind === 'body' ? BODY_READS : kind === 'vitals' ? VITAL_READS : kind === 'sport' ? SPORT_READS : history ? [perm, 'history'] : [perm], caps)
  if (!read.length) return { ok: false, reason: 'unsupported' }
  const res = await p.HC.requestPermissions({ read, write: [] }).catch(() => null)
  // Apple Health never says whether reading was allowed (that it was refused is itself private):
  // `read` is then missing, and a refusal just reads nothing. Body composition: any one of them.
  const ok = res && (res.read ? res.read[perm] !== false : true)
  if (!ok) return { ok: false, reason: 'denied' }
  await loadHealth()
  const patch = { [readKey(kind)]: true, readError: null }
  if (kind === 'weight') patch.wHistory = history && res.read?.history === true
  await patchHealth(patch)
  told(cached)
  if (getState) await readHealth(getState, { force: true, apply }).catch(() => {})
  return { ok: true, reason: null, health: cached }
}

/** Turns a read off. What it already brought in stays in the log, as the user's data. */
export async function disableRead(kind) {
  if (readRunning) await readRunning.catch(() => {})
  const h = await loadHealth()
  const patch = kind === 'hr' ? { readHr: false, hrTried: {} } : { [readKey(kind)]: false }
  if (!anyRead({ ...h, ...patch })) patch.readError = null
  await patchHealth(patch)
  told(cached)
  return cached
}

/**
 * One read pass: the heart rate of every workout finished in the last day that still lacks some,
 * and the weigh-ins since the last read. A no-op while both switches are off; never runs twice at
 * once; reads the same thing at most every ten minutes (two after coming back to the foreground,
 * `force`). The log changes only when something new came in.
 */
export function readHealth(getState, { force = false, now = Date.now(), apply = null } = {}) {
  if (!MOBILE || !cached || !anyRead(cached)) return Promise.resolve(cached)
  if (!isOn(getState?.(), 'health')) return Promise.resolve(cached)   // paused with the Health module
  if (readRunning) return readRunning
  readRunning = readOnce(getState, force, now, apply || applyRef).finally(() => { readRunning = null })
  return readRunning
}

async function readOnce(getState, force, now, applyFn) {
  const p = await plugin()
  if (!p) return cached
  const src = srcOf(p.platform)
  const every = force ? RESUME_EVERY_MS : READ_EVERY_MS
  const was = await loadHealth()
  const h = { ...was }
  const readPatch = {}
  const addedHr = {}
  let hrUpdated = false
  let error = null
  // `decide` runs on a copy first: an update that changes nothing would still stamp and push.
  const apply = (decide, fn = decide) => {
    const probe = JSON.parse(JSON.stringify(getState() || {}))
    if (!decide(probe)) return false
    if (applyFn) applyFn(s => { fn(s) })
    return true
  }
  const fail = e => { error = e?.code === 'permission' ? 'permission' : e?.code === 'unavailable' ? 'unavailable' : 'failed' }

  if (h.readHr) {
    const S = getState()
    const tried = {}
    for (const [wid, at] of Object.entries(h.hrTried || {})) if (now - Number(at) < HR_WINDOW_MS * 2) tried[wid] = at
    for (const w of S?.workouts || []) {
      const end = Number(w?.end), start = Number(w?.start)
      if (!w?.id || !(start > 0) || !(end > start) || now - end > HR_WINDOW_MS || end > now) continue
      if (!lacksHeartRate(w) && w.hr?.src !== src) continue
      if (tried[w.id] && now - Number(tried[w.id]) < every) continue
      try {
        const res = await p.HC.readHeartRate({ from: start, to: end + 5 * 60e3 })
        tried[w.id] = now
        const samples = Array.isArray(res?.samples) ? res.samples : []
        if (samples.length) {
          apply(s => mergeHeartRate(s, w.id, samples, src, now))
          // Android Health Connect (#1370): keep the 5-second averaged samples for this workout so
          // HealthWrite writes a HeartRateRecord over the exact session window beside the workout.
          if (p.platform !== 'ios') {
            const series = bucketHrSamples(samples, start, end)
            if (series.length) {
              const inSession = cleanSamples(samples).filter(([t]) => t >= start && t <= end).length
              const cur = addedHr[w.id] || cached?.hrSamples?.[w.id] || h.hrSamples?.[w.id]
              if (cur?.src !== 'watch' && (!cur || !Array.isArray(cur.samples) || series.length > cur.samples.length || inSession > (Number(cur.n) || 0))) {
                addedHr[w.id] = { src, n: Math.max(inSession, series.length), samples: series, at: now }
                hrUpdated = true
              }
            }
          }
        }
      } catch (e) { fail(e); break }
    }
    readPatch.hrTried = tried
  }

  if (h.readWeight && (force ? now - lastWeightRead >= RESUME_EVERY_MS : now - lastWeightRead >= READ_EVERY_MS)) {
    const sinceFor = back => (h.wCursor > 0 ? Math.max(h.wCursor - WEIGHT_MARGIN_MS, now - back) : now - back)
    try {
      let res
      try {
        res = await p.HC.readWeights({ since: sinceFor(h.wHistory ? WEIGHT_HISTORY_MS : WEIGHT_FIRST_MS) })
      } catch (e) {
        // The history permission taken back in Health Connect's settings: the 30 days still read.
        if (!(h.wHistory && e?.code === 'permission')) throw e
        h.wHistory = false
        readPatch.wHistory = false
        res = await p.HC.readWeights({ since: sinceFor(WEIGHT_FIRST_MS) })
      }
      lastWeightRead = now
      const records = Array.isArray(res?.records) ? res.records : []
      // The memo is filled in on the copy that decides; the store's update replays the same merge.
      const seen = { ...(h.seen || {}) }
      const before = { ...seen }
      if (records.length) apply(probe => mergeWeighIns(probe, records, { src, seen }).length > 0,
        s => { mergeWeighIns(s, records, { src, seen: { ...before } }) })
      for (const [d, v] of Object.entries(seen)) if (now - Number(v?.t) > SEEN_KEEP_MS) delete seen[d]
      readPatch.seen = seen
      const newest = records.reduce((m, r) => Math.max(m, Number(r?.t) || 0), 0)
      if (newest > h.wCursor) { h.wCursor = newest; readPatch.wCursor = newest }
    } catch (e) { fail(e) }
  }

  // Body composition: as the hub has it, into this phone's file only (lib/health-read.js). From the
  // newest reading seen, with the same margin as weigh-ins; the first read as far back as they go.
  if (h.readBody && (force ? now - lastBodyRead >= RESUME_EVERY_MS : now - lastBodyRead >= READ_EVERY_MS)) {
    try {
      const since = h.bCursor > 0 ? Math.max(h.bCursor - WEIGHT_MARGIN_MS, now - WEIGHT_HISTORY_MS) : now - (h.wHistory ? WEIGHT_HISTORY_MS : WEIGHT_FIRST_MS)
      const res = await p.HC.readBody({ since })
      lastBodyRead = now
      const records = Array.isArray(res?.records) ? res.records : []
      const body = mergeBodyComp(h.body, records)
      if (body) readPatch.body = body
      const newest = records.reduce((m, r) => Math.max(m, Number(r?.t) || 0), 0)
      if (newest > h.bCursor) { h.bCursor = newest; readPatch.bCursor = newest }
    } catch (e) { if (!error) fail(e) }
  }

  // Vitals: the last two days again (today's steps are still growing, last night's sleep may have
  // synced late from a watch), the month before the first time. Into this phone's file only.
  if (h.readVitals && vitalsReadable(await healthCaps()) && (force ? now - lastVitalsRead >= RESUME_EVERY_MS : now - lastVitalsRead >= READ_EVERY_MS)) {
    try {
      const known = Object.keys(h.vitals?.days || {}).length > 0
      const from = isoOf(new Date(now - (known ? 2 : 30) * 24 * 3600e3))
      const res = await p.HC.readVitals({ from })
      lastVitalsRead = now
      readPatch.vitals = mergeVitals(h.vitals, res || {}, { from, today: isoOf(new Date(now)) })
    } catch (e) { if (!error) fail(e) }
  }

  // Sport: other apps' workouts since the newest seen (minus a margin for a watch that syncs late),
  // the last 30 days the first time. Into the log as activities (lib/activities.js), so they sync,
  // count for the streak when asked and show in the calendar; openGym's own are skipped there.
  if (h.readSport && (force ? now - lastSportRead >= RESUME_EVERY_MS : now - lastSportRead >= READ_EVERY_MS)) {
    try {
      const since = h.sCursor > 0 ? Math.max(h.sCursor - WEIGHT_MARGIN_MS, now - WEIGHT_FIRST_MS) : now - WEIGHT_FIRST_MS
      const res = await p.HC.readWorkouts({ since })
      lastSportRead = now
      const records = Array.isArray(res?.records) ? res.records : []
      if (records.length) apply(probe => mergeHealthActivities(probe, records, { src, now }).length > 0,
        s => { mergeHealthActivities(s, records, { src, now }) })
      const newest = records.reduce((m, r) => Math.max(m, Number(r?.start) || 0), 0)
      if (newest > h.sCursor) { h.sCursor = newest; readPatch.sCursor = newest }
    } catch (e) { if (!error) fail(e) }
  }

  if (hrUpdated) {
    const gone = goneIds(getState())
    const merged = { ...(cached?.hrSamples || {}) }
    let pruned = false
    for (const wid of Object.keys(merged)) {
      if (gone.has('opengym-w-' + wid)) { delete merged[wid]; pruned = true }
    }
    let added = false
    for (const [wid, entry] of Object.entries(addedHr)) {
      if (gone.has('opengym-w-' + wid)) continue
      if (merged[wid]?.src !== 'watch') { merged[wid] = entry; added = true }
    }
    if (added) readPatch.hrSamples = trimHrSamples(merged)
    else {
      if (pruned) readPatch.hrSamples = merged
      hrUpdated = false
    }
  }
  readPatch.readError = error
  // A pass runs on every save, a set tick included: one that found nothing new writes no file.
  const cur = cached || was
  if (Object.keys(readPatch).some(k => readPatch[k] !== cur[k] && JSON.stringify(readPatch[k]) !== JSON.stringify(cur[k]))) {
    await patchHealth(readPatch)
    told(cached)
  }
  if (!disconnecting && hrUpdated && cached?.on) await syncHealth(getState()).catch(() => {})
  return cached || cur
}
