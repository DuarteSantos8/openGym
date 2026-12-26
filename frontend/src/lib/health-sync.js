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
import { bucketHrSamples, cleanSamples, mergeHrSamples, sanitizeHr } from './heart-rate.js'
import { mergeVitals } from './vitals.js'
import { mergeHealthActivities } from './activities.js'
import { isoOf } from './format.ts'
import { MOBILE, nativePlatform, readJsonFileResult, writeJsonFile } from './mobile.js'
import { healthRecords, planSync, writtenIds, goneIds, recordKey, withoutHr, withoutTotalKcal } from './health-connect.js'
import { isOn } from './modules.js'
import { exerciseNameFor } from './i18n-core.ts'
import { EXIDX } from './exercises.ts'
import { speedUnitOf } from './speed.js'
import { BODY_READS, VITAL_READS, ALL_CAPS, capsOf, canRead, readsFor, vitalsReadable } from './health-caps.ts'

export const HEALTH_FILE = 'opengym-health.json'
// How many ids of records the store refused are remembered (syncOnce, `refused`).
export const REFUSED_MAX = 50
const OFF = { on: false, removing: false, removingReads: false, kcalAsked: false, totalKcalAsked: false, hrAsked: false, segments: true, written: {}, pendingCompanions: {}, hrSamples: {}, at: 0, error: null, readHr: false, readWeight: false, wHistory: false, wCursor: 0, seen: {}, hrTried: {}, readError: null, readBody: false, body: {}, bCursor: 0, readVitals: false, vitals: {}, readSport: false, sCursor: 0 }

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
let ledgerDirty = false
let pendingCompanionsFlush = null
let loading = null
let saving = Promise.resolve()
async function probeHealthFile() {
  if (cached) return { status: 'ok', health: cached }
  // Overlapping cold calls share one read; a write made while the read is pending keeps its newer
  // state. Missing or unreadable files answer "off" without sticking in `cached` (#1694).
  loading ||= readJsonFileResult(HEALTH_FILE).then(r => {
    if (cached) return { status: 'ok', health: cached }
    if (r.status === 'missing') return { status: 'missing', health: { ...OFF } }
    if (r.status !== 'ok' || !r.data || typeof r.data !== 'object' || Array.isArray(r.data)) {
      return { status: 'error', health: { ...OFF }, error: r.error || new Error('unreadable health file') }
    }
    const f = r.data
    const map = v => (v && typeof v === 'object' && !Array.isArray(v) ? v : {})
    cached = { ...OFF, ...f, written: map(f.written), pendingCompanions: map(f.pendingCompanions), hrSamples: map(f.hrSamples), seen: map(f.seen), hrTried: map(f.hrTried), body: map(f.body), vitals: map(f.vitals) }
    durable = cached
    return { status: 'ok', health: cached }
  }).finally(() => { loading = null })
  return loading
}
export async function loadHealth() {
  return (await probeHealthFile()).health
}
const saveHealth = (hOrPatch, { strict = false, patch = false, commitOnSuccess = false, retainPendingOnFail = false } = {}) => {
  const run = saving.catch(() => {}).then(async () => {
    let base = cached
    if (!base) {
      const probed = await probeHealthFile()
      if (probed.status === 'error') throw probed.error || new Error('unreadable health file')
      base = cached || OFF
    }
    const raw = typeof hOrPatch === 'function' ? hOrPatch(base) : hOrPatch
    if (patch && !raw) return base
    const next = patch ? { ...base, ...raw } : raw
    if (!commitOnSuccess) cached = next
    const ok = await writeJsonFile(HEALTH_FILE, next, { strict: strict || commitOnSuccess })
    if (commitOnSuccess && ok === false) throw new Error('save failed')
    if (commitOnSuccess) cached = next
    if (ok !== false) {
      durable = next
      if (retainPendingOnFail) {
        ledgerDirty = false
        pendingCompanionsFlush = null
      }
    } else if (retainPendingOnFail) {
      ledgerDirty = true
      if (raw && Object.prototype.hasOwnProperty.call(raw, 'pendingCompanions')) {
        pendingCompanionsFlush = raw.pendingCompanions
        cached = { ...next, pendingCompanions: base.pendingCompanions }
      }
    }
    return cached
  })
  saving = run.catch(() => {})
  return (strict || commitOnSuccess) ? run : saving
}
// Merges onto the newest in-memory copy inside the saving chain so concurrent passes do not clobber each other.
const patchHealth = (p, opts) => saveHealth(p, { ...opts, patch: true })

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
let stoppingReads = 0
let stoppingHrReads = 0
let stateRef = null
let stateReadyRef = () => true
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
  const dropsP = hasPendingHrDrops() && stateReadyRef() ? retryHrDrops(S ? () => S : stateRef).catch(() => {}) : null
  const retCached = () => (dropsP ? dropsP.then(() => cached) : Promise.resolve(cached))
  // Not read yet: initHealthSync reads it at launch and syncs then, which covers a save made
  // before that; the save path itself never waits on the file.
  if (!cached || !cached.on || cached.removing) return retCached()
  if (disconnecting) return retCached()
  // Settings → Modules: Health off pauses the sync. Nothing is disconnected; switched back on, the
  // next save writes everything that changed meanwhile (planSync compares with what was written).
  if (S && !isOn(S, 'health')) return retCached()
  if (running) { again = S; return running }
  again = null
  running = (async () => {
    if (dropsP) await dropsP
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
const DISCARDED_KEY = 'gym_watch_discarded'
const DISCARDED_FOR_MS = 12 * 3600e3
const isLiveOrSavedWorkout = (S, wid) => Boolean(S && wid && ((S.active && S.active.editingWorkoutId == null && S.active.id === wid) || (Array.isArray(S.workouts) && S.workouts.some(w => w && w.id === wid))))
function discardedWorkoutIds(S, now = Date.now()) {
  let list = []
  try {
    const raw = typeof localStorage !== 'undefined' ? JSON.parse(localStorage.getItem(DISCARDED_KEY)) : null
    if (Array.isArray(raw)) list = raw.filter(x => x && typeof x.id === 'string' && Number(x.at) > 0)
  } catch { /* test / non-DOM env */ }
  return list.filter(x => now - Number(x.at) < DISCARDED_FOR_MS && !isLiveOrSavedWorkout(S, x.id)).map(x => x.id)
}
function sampleGoneIds(S, now = Date.now()) {
  const out = goneIds(S)
  for (const id of discardedWorkoutIds(S, now)) out.add('opengym-w-' + id)
  return out
}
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

const pendingHrWrites = new Map()
const pendingHrDrops = new Map()
const PENDING_HR_DROPS_KEY = 'gym_health_pending_hr_drops'
let retryingDrops = null
const readPendingHrDrops = () => {
  try {
    const raw = typeof localStorage !== 'undefined' ? JSON.parse(localStorage.getItem(PENDING_HR_DROPS_KEY)) : null
    return Array.isArray(raw) ? raw.filter(x => typeof x === 'string' && x) : []
  } catch { return [] }
}
const writePendingHrDrops = ids => {
  try {
    if (typeof localStorage === 'undefined') return
    if (ids.length) localStorage.setItem(PENDING_HR_DROPS_KEY, JSON.stringify([...new Set(ids)]))
    else localStorage.removeItem(PENDING_HR_DROPS_KEY)
  } catch { /* best-effort mirror across restarts */ }
}
const addPendingHrDrop = (wid, S) => {
  pendingHrDrops.set(wid, { S })
  const cur = readPendingHrDrops()
  if (!cur.includes(wid)) writePendingHrDrops([...cur, wid])
}
const clearPendingHrDrop = wid => {
  pendingHrDrops.delete(wid)
  const cur = readPendingHrDrops()
  if (cur.includes(wid)) writePendingHrDrops(cur.filter(id => id !== wid))
}
const allPendingHrDropIds = () => [...new Set([...pendingHrDrops.keys(), ...readPendingHrDrops()])]
const hasPendingHrDrops = () => pendingHrDrops.size > 0 || readPendingHrDrops().length > 0

/**
 * Remembers 5-second averaged [ms, bpm] heart rate samples measured for workout `wid` (e.g. from
 * the Wear OS watch) in this phone's health file, so Health Connect gets the real series beside the
 * workout (#1370). A watch recording always beats one read back from Health Connect. Triggers a
 * Health Connect sync when writing is on and state is given.
 */
const hrSummaryFrom = v => {
  if (!v || typeof v !== 'object') return { avg: null, max: null }
  const rawAvg = Number(v.avg), rawMax = Number(v.max)
  const avg = Number.isFinite(rawAvg) ? (sanitizeHr({ avg: rawAvg, max: rawAvg })?.avg ?? null) : null
  const max = Number.isFinite(rawMax) ? (sanitizeHr({ avg: rawMax, max: rawMax })?.max ?? null) : null
  return { avg, max }
}

const samePairs = (a, b) => a.length === b.length && a.every((p, i) => p[0] === b[i][0] && p[1] === b[i][1])

function mergeHrEntrySummary(prev, prevSamples, nextSamples, merged, incN, cleanHr, src, canBackfill = false) {
  if (!prev || prev.src !== src) return cleanHr ? { avg: cleanHr.avg, max: cleanHr.max } : {}
  const { avg: prevAvg, max: prevMax } = hrSummaryFrom(prev)
  const prevN = Math.max(Math.round(Number(prev.n) || 0), prevSamples.length)
  const disjoint = !prevSamples.length || !nextSamples.length
    || prevSamples[prevSamples.length - 1][0] < nextSamples[0][0]
    || nextSamples[nextSamples.length - 1][0] < prevSamples[0][0]
  if (merged.combined) {
    const peak = Math.max(prevMax || 0, cleanHr?.max || 0) || null
    if (disjoint && prevAvg != null && cleanHr != null && prevN > 0 && incN > 0 && merged.n > 0) {
      const weighted = sanitizeHr({ avg: (prevAvg * prevN + cleanHr.avg * incN) / merged.n, max: peak || cleanHr.max })
      if (weighted) return { avg: weighted.avg, max: weighted.max }
    } else if (!merged.changed && prevAvg != null) {
      return { avg: prevAvg, ...(peak ? { max: peak } : prevMax != null ? { max: prevMax } : {}) }
    }
    return peak ? { max: peak } : {}
  }
  if (merged.changed) {
    if (cleanHr) return { avg: cleanHr.avg, max: cleanHr.max }
    if ((prevAvg != null || prevMax != null) && samePairs(merged.samples, prevSamples)) {
      return { ...(prevAvg != null ? { avg: prevAvg } : {}), ...(prevMax != null ? { max: prevMax } : {}) }
    }
    return {}
  }
  const avg = prevAvg ?? (canBackfill ? cleanHr?.avg ?? null : null)
  const max = prevMax ?? (canBackfill ? cleanHr?.max ?? null : null)
  return { ...(avg != null ? { avg } : {}), ...(max != null ? { max } : {}) }
}

export function recordWorkoutHrSamples(wid, samples, { src = 'watch', n = 0, hr = null, S = null, now = Date.now(), accept = null } = {}) {
  if (!MOBILE || typeof wid !== 'string' || !wid) return Promise.resolve(false)
  const p = (async () => {
    const readState = () => (typeof S === 'function' ? S() : S)
    const isDeleted = st => Boolean(st && sampleGoneIds(st, now).has('opengym-w-' + wid))
    if (isDeleted(readState())) return false
    if (accept && !accept()) return false
    const clean = cleanSamples(samples)
    if (!clean.length) return false
    const list = bucketHrSamples(clean, clean[0][0], Math.max(clean[clean.length - 1][0], clean[0][0] + 1))
    if (!list.length) return false
    const cleanHr = sanitizeHr(hr)
    const probed = await probeHealthFile()
    if (probed.status === 'error') throw probed.error || new Error('unreadable health file')
    const h = probed.health
    const state = readState()
    if (isDeleted(state)) return false
    if (accept && !accept()) return false
    const count = Math.max(Number(n) || 0, list.length)
    let wrote = false
    await patchHealth(base => {
      const curState = readState()
      if (isDeleted(curState) || (accept && !accept())) return null
      const source = cached ? base : h
      const cur = source.hrSamples?.[wid]
      const dur = durable?.hrSamples?.[wid]
      if ((dur?.src === 'watch' || cur?.src === 'watch') && src !== 'watch') return null
      if (dur?.src === src && Array.isArray(dur.samples)) {
        const durSamples = cleanSamples(dur.samples)
        const durM = mergeHrSamples(dur.samples, list, dur.n, count)
        const durN = Math.max(Math.round(Number(dur.n) || 0), durSamples.length)
        const needsSummary = Boolean(!durM.combined && cleanHr && (dur.avg == null || dur.max == null) && samePairs(durSamples, list) && count === durN)
        if (!durM.changed && !needsSummary) return null
      }
      let entry
      if (cur?.src === src && Array.isArray(cur.samples)) {
        const prevSamples = cleanSamples(cur.samples)
        const curM = mergeHrSamples(cur.samples, list, cur.n, count)
        const prevN = Math.max(Math.round(Number(cur.n) || 0), prevSamples.length)
        const canBackfill = Boolean(!curM.combined && cleanHr && samePairs(prevSamples, list) && count === prevN)
        const summary = mergeHrEntrySummary(cur, prevSamples, list, curM, count, cleanHr, src, canBackfill)
        const needsSummary = Boolean(canBackfill && (cur.avg == null || cur.max == null))
        entry = (curM.changed || needsSummary) ? { src, n: curM.n, samples: curM.samples, ...summary, at: now } : cur
      } else {
        entry = { src, n: count, samples: list, ...(cleanHr ? { avg: cleanHr.avg, max: cleanHr.max } : {}), at: now }
      }
      const baseMap = { ...(source.hrSamples || {}) }
      const gone = sampleGoneIds(curState, now)
      for (const id of Object.keys(baseMap)) if (gone.has('opengym-w-' + id)) delete baseMap[id]
      wrote = true
      return { hrSamples: trimHrSamples({ ...baseMap, [wid]: entry }) }
    }, { strict: true, commitOnSuccess: true })
    if (!wrote) return false
    const afterState = readState()
    if (!disconnecting && cached?.on && !cached?.removing && afterState && !isDeleted(afterState) && (!accept || accept())) {
      syncHealth(afterState).catch(() => {})
    }
    return true
  })()
  let set = pendingHrWrites.get(wid)
  if (!set) { set = new Set(); pendingHrWrites.set(wid, set) }
  set.add(p)
  p.catch(() => {}).finally(() => {
    set.delete(p)
    if (!set.size) pendingHrWrites.delete(wid)
  })
  return p
}

/**
 * Drops cached HR samples for a discarded workout after any pending sample write for it settles.
 * Preserves samples if the workout is still live or was saved to `S.workouts`.
 * @param {string} wid
 * @param {{ S?: unknown }} [opts]
 */
export async function dropWorkoutHrSamples(wid, { S = null } = {}) {
  if (!MOBILE || typeof wid !== 'string' || !wid) return false
  while (pendingHrWrites.get(wid)?.size) {
    await Promise.allSettled([...pendingHrWrites.get(wid)])
  }
  await saving.catch(() => {})
  const readState = () => (typeof S === 'function' ? S() : S)
  if (isLiveOrSavedWorkout(readState(), wid)) { clearPendingHrDrop(wid); return false }
  const h = await loadHealth()
  const inDurNow = () => Boolean(durable?.hrSamples && Object.prototype.hasOwnProperty.call(durable.hrSamples, wid))
  let dropped = false
  let savedNow = false
  try {
    await patchHealth(base => {
      if (isLiveOrSavedWorkout(readState(), wid)) { savedNow = true; return null }
      const map = (cached ? base : h).hrSamples || {}
      const inMem = Object.prototype.hasOwnProperty.call(map, wid)
      const inDur = inDurNow()
      if (!inMem && !inDur) return null
      const next = { ...map }
      delete next[wid]
      dropped = true
      return { hrSamples: next }
    }, { strict: true, commitOnSuccess: true })
  } catch {
    // The delete did not persist: keep the cleanup so the next attempt retries it.
    addPendingHrDrop(wid, S)
    return false
  }
  if (savedNow || isLiveOrSavedWorkout(readState(), wid)) {
    clearPendingHrDrop(wid)
  } else if (durable !== null && !inDurNow()) {
    clearPendingHrDrop(wid)
  }
  return dropped
}

/** Retries discard cleanups whose delete write failed earlier. */
const retryHrDrops = (fallbackS = stateRef) => {
  if (!MOBILE || !hasPendingHrDrops() || !stateReadyRef()) return Promise.resolve()
  if (retryingDrops) return retryingDrops
  retryingDrops = (async () => {
    for (const wid of allPendingHrDropIds()) {
      if (!stateReadyRef()) break
      const entry = pendingHrDrops.get(wid)
      const combinedS = () => {
        const live = typeof fallbackS === 'function' ? fallbackS() : fallbackS
        const saved = typeof entry?.S === 'function' ? entry.S() : entry?.S
        if (live && saved && live !== saved) return isLiveOrSavedWorkout(live, wid) ? live : saved
        return live || saved || null
      }
      if (!combinedS()) continue
      await dropWorkoutHrSamples(wid, { S: combinedS }).catch(() => {})
    }
  })().finally(() => { retryingDrops = null })
  return retryingDrops
}

/** Triggers any pending local HR discard cleanups once the store finishes booting/restoring. */
export const retryPendingHrDrops = () => retryHrDrops(stateRef)

// Sessions that had companion HeartRateRecord or TotalCaloriesBurnedRecord exported (or whose stale
// -hr needs removal) go along so Android Health Connect can report them in `left` if permission
// was later revoked (#1370). Also consults `pendingCompanions` in case a prior write was interrupted
// before the ledger could be updated.
const removeArgs = (ids, written, pendingCompanions = null) => {
  const hrSet = new Set(ids.sessions.filter(id => written?.[id]?.hr || pendingCompanions?.[id]?.hr))
  for (const id of ids.hr || []) hrSet.add(id)
  const totalKcalSet = new Set(ids.sessions.filter(id => written?.[id]?.totalKcal || pendingCompanions?.[id]?.totalKcal))
  for (const id of ids.totalKcal || []) totalKcalSet.add(id)
  const base = { sessions: ids.sessions, weights: ids.weights }
  return {
    ...base,
    ...(hrSet.size ? { hr: [...hrSet] } : {}),
    ...(totalKcalSet.size ? { totalKcal: [...totalKcalSet] } : {}),
  }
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

function keepPendingTotalKcal(target, ids, prevWritten) {
  for (const id of ids || []) {
    const prev = prevWritten?.[id]
    if (!prev?.totalKcal) continue
    target[id] = target[id]
      ? { ...target[id], totalKcal: true, ...(prev.tkSpan ? { tkSpan: prev.tkSpan } : {}) }
      : prev
  }
}

function keepPendingCompanions(target, prevWritten, { left = [], hrLeft = null, totalKcalLeft = null, pendingHr = null, pendingTotalKcal = null, pendingCompanions = null } = {}) {
  for (const id of left || []) {
    const prev = prevWritten?.[id]
    const pend = pendingCompanions?.[id]
    if (!prev && !pend) continue
    const hadHr = Boolean(prev?.hr || pend?.hr)
    const hadTotalKcal = Boolean(prev?.totalKcal || pend?.totalKcal)
    const keepHr = Array.isArray(hrLeft) ? hrLeft.includes(id) : Boolean(hadHr && (!pendingHr || pendingHr.has(id)))
    const keepTotalKcal = Array.isArray(totalKcalLeft) ? totalKcalLeft.includes(id) : Boolean(hadTotalKcal && (!pendingTotalKcal || pendingTotalKcal.has(id)))
    const hrFromPrev = Boolean(prev?.hr)
    const hrSpan = hrFromPrev ? prev?.span : pend?.span
    const hrReal = Boolean(hrFromPrev ? prev?.hrReal : pend?.hrReal)
    const tkFromPrev = Boolean(prev?.totalKcal)
    const tkSpan = tkFromPrev ? prev?.tkSpan : pend?.tkSpan
    if (target[id]) {
      target[id] = {
        ...target[id],
        ...(keepHr ? { hr: true, ...(hrReal ? { hrReal: true, b: target[id].h } : {}), ...(hrSpan ? { span: hrSpan } : {}) } : {}),
        ...(keepTotalKcal ? { totalKcal: true, ...(tkSpan ? { tkSpan } : {}) } : {}),
      }
    } else if (keepHr || keepTotalKcal) {
      target[id] = {
        k: prev?.k || 'session',
        h: prev?.h || '',
        ...(keepHr ? { hr: true, ...(hrReal ? { hrReal: true, b: hrFromPrev ? (prev?.b ?? '') : '' } : {}), ...(hrSpan ? { span: hrSpan } : {}) } : {}),
        ...(keepTotalKcal ? { totalKcal: true, ...(tkSpan ? { tkSpan } : {}) } : {}),
      }
    } else if (prev) {
      target[id] = prev
    }
  }
}

function clonePendingCompanions(pending) {
  const out = {}
  for (const [id, v] of Object.entries(pending || {})) {
    if (!v || (!v.hr && !v.totalKcal)) continue
    out[id] = {
      ...(v.hr ? { hr: true, ...(v.hrReal ? { hrReal: true } : {}), ...(v.span ? { span: v.span } : {}) } : {}),
      ...(v.totalKcal ? { totalKcal: true, ...(v.tkSpan ? { tkSpan: v.tkSpan } : {}) } : {}),
    }
  }
  return out
}

function clearPendingCompanion(pending, id, field) {
  const cur = pending?.[id]
  if (!cur) return
  if (field === 'hr') { delete cur.hr; delete cur.hrReal; delete cur.span }
  else if (field === 'totalKcal') { delete cur.totalKcal; delete cur.tkSpan }
  if (!cur.hr && !cur.totalKcal) delete pending[id]
}

function reconcileRemovedPending(pending, args, { left = [], hrLeft = null, totalKcalLeft = null } = {}) {
  const leftSet = new Set(left)
  const hrLeftSet = Array.isArray(hrLeft) ? new Set(hrLeft) : null
  const totalKcalLeftSet = Array.isArray(totalKcalLeft) ? new Set(totalKcalLeft) : null
  for (const id of args?.hr || []) {
    if (!(hrLeftSet ? hrLeftSet.has(id) : leftSet.has(id))) clearPendingCompanion(pending, id, 'hr')
  }
  for (const id of args?.totalKcal || []) {
    if (!(totalKcalLeftSet ? totalKcalLeftSet.has(id) : leftSet.has(id))) clearPendingCompanion(pending, id, 'totalKcal')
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
  const sampleGone = sampleGoneIds(S)
  // Segments (the sets, #816), total calories and 5-second averaged heart rate (#1370) only for Health Connect.
  const plan = planSync(healthRecords(S, {
    nameOf, speedUnit: speedUnitOf(S),
    kcal: allowed.kcal, totalKcal: allowed.totalKcal,
    segments: p.platform === 'android' && h.segments !== false,
    heartRate: allowed.hr, hrSamples: h.hrSamples,
  }), h.written, gone, h.pendingCompanions)
  const removeHr = plan.remove.hr || []
  const removeTotalKcal = plan.remove.totalKcal || []
  const nothing = !plan.sessions.length && !plan.weights.length && !plan.remove.sessions.length && !plan.remove.weights.length && !removeHr.length && !removeTotalKcal.length
  if (nothing) {
    const needFlush = ledgerDirty
    await patchHealth(base => {
      const prunedHr = pruneHrSamples(base?.hrSamples, sampleGoneIds(S))
      if (!needFlush && !prunedHr) return null
      return {
        ...(pendingCompanionsFlush !== null ? { pendingCompanions: pendingCompanionsFlush } : {}),
        ...(prunedHr ? { hrSamples: prunedHr } : {}),
      }
    }, { retainPendingOnFail: needFlush }).catch(() => {})
    await retryHrDrops(() => S).catch(() => {})
    if (needFlush && !ledgerDirty) told(cached)
    if (!h.error) return cached || h
    // Nothing to write, but the last attempt failed: clear it once Health Connect says yes again.
    const st = await p.HC.status().catch(() => null)
    if (!(st?.status === 'available' && st.granted)) return cached || h
    await patchHealth({ error: null })
    told(cached)
    return cached
  }
  const patch = {}
  const priorPending = clonePendingCompanions(h.pendingCompanions)
  const nextPending = clonePendingCompanions(priorPending)
  try {
    let written = plan.written
    if (plan.sessions.length || plan.weights.length) {
      const prePending = clonePendingCompanions(priorPending)
      let hasNewPending = false
      for (const s of plan.sessions) {
        const hasHr = Boolean(s.hr?.length)
        const hasTotalKcal = Number(s.totalKcal) > 0
        if (!hasHr && !hasTotalKcal) continue
        const prevP = prePending[s.id] || {}
        const nextP = {
          ...prevP,
          ...(hasHr ? { hr: true, span: `${s.start}-${s.end}` } : {}),
          ...(hasTotalKcal ? { totalKcal: true, tkSpan: `${s.start}-${s.end}` } : {}),
        }
        if (hasHr) {
          if (plan.written[s.id]?.hrReal) nextP.hrReal = true
          else delete nextP.hrReal
        }
        prePending[s.id] = nextP
        hasNewPending = true
      }
      if (hasNewPending) {
        await patchHealth({ pendingCompanions: prePending }, { strict: true, commitOnSuccess: true })
        h = cached || h
      }
      const res = await p.HC.write({ sessions: plan.sessions, weights: plan.weights })
      // Each record is written on its own (v1.4.5): one the store refused (`failed`) or the native
      // side found invalid (`skipped`) never fails the rest, and is kept as written like them, so
      // it is not tried again at every sync and every launch; it is once it changes in the log
      // (a new fingerprint). Remembered, the last few, for a bug report.
      const sessionSkipped = (Array.isArray(res?.skipped) ? res.skipped : []).filter(id => typeof id === 'string' && id)
      const sessionFailed = (Array.isArray(res?.failed) ? res.failed : []).filter(id => typeof id === 'string' && id)
      const hrSkipped = (Array.isArray(res?.hrSkipped) ? res.hrSkipped : []).filter(id => typeof id === 'string' && id)
      const hrFailed = (Array.isArray(res?.hrFailed) ? res.hrFailed : []).filter(id => typeof id === 'string' && id)
      const totalKcalSkipped = (Array.isArray(res?.totalKcalSkipped) ? res.totalKcalSkipped : []).filter(id => typeof id === 'string' && id)
      const totalKcalFailed = (Array.isArray(res?.totalKcalFailed) ? res.totalKcalFailed : []).filter(id => typeof id === 'string' && id)
      const refused = [...sessionSkipped, ...sessionFailed, ...hrSkipped.map(id => id + '-hr')]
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
      // Companion HeartRateRecords and TotalCaloriesBurnedRecords report outcomes separately:
      // preserve prior confirmed companion state, leave unwritten/temporarily failed companions
      // pending retry, and reserve `hrRefused` strictly for confirmed invalid HR payloads.
      const hrWrittenSet = Array.isArray(res?.hrWritten) ? new Set(res.hrWritten) : null
      const hrSkippedSet = new Set(hrSkipped)
      const hrFailedSet = new Set(hrFailed)
      const totalKcalWrittenSet = Array.isArray(res?.totalKcalWritten) ? new Set(res.totalKcalWritten) : null
      const totalKcalSkippedSet = new Set(totalKcalSkipped)
      const totalKcalFailedSet = new Set(totalKcalFailed)
      const sessionSkippedSet = new Set(sessionSkipped)
      const sessionFailedSet = new Set(sessionFailed)
      const sessionRefusedSet = new Set([...sessionSkipped, ...sessionFailed])
      for (const s of plan.sessions) {
        const hasHr = Boolean(s.hr?.length)
        const hasTotalKcal = Number(s.totalKcal) > 0
        if (!hasHr && !hasTotalKcal) continue
        const sessionSkippedOne = sessionSkippedSet.has(s.id)
        const sessionFailedOne = sessionFailedSet.has(s.id)
        const sessionRefused = sessionRefusedSet.has(s.id)
        const hrOk = !hasHr || (hrWrittenSet
          ? hrWrittenSet.has(s.id)
          : (!res?.hrDenied && !hrSkippedSet.has(s.id) && !hrFailedSet.has(s.id) && !sessionRefused))
        const totalKcalOk = !hasTotalKcal || (totalKcalWrittenSet
          ? totalKcalWrittenSet.has(s.id)
          : (!res?.totalKcalDenied && !totalKcalSkippedSet.has(s.id) && !totalKcalFailedSet.has(s.id) && !sessionRefused))
        if (hasHr && hrOk) clearPendingCompanion(nextPending, s.id, 'hr')
        if (hasTotalKcal && totalKcalOk) clearPendingCompanion(nextPending, s.id, 'totalKcal')
        if (hrOk && totalKcalOk) continue
        if (written === plan.written) written = { ...written }
        const prev = h.written[s.id]
        const fullHash = plan.written[s.id]?.h
        let eff = s
        if (!hrOk) eff = withoutHr(eff)
        if (!totalKcalOk) eff = withoutTotalKcal(eff)
        const effHash = recordKey(eff)
        const effBase = eff.hr ? recordKey(withoutHr(eff)) : effHash
        const hrMeta = hasHr && hrOk
          ? { hr: true, ...(plan.written[s.id]?.hrReal ? { hrReal: true, b: effBase } : {}), span: `${s.start}-${s.end}` }
          : prev?.hr
            ? { hr: true, ...(prev.hrReal ? { hrReal: true, b: sessionRefused ? (prev.b ?? effBase) : effBase } : {}), ...(prev.span ? { span: prev.span } : {}) }
            : {}
        const totalKcalMeta = hasTotalKcal && totalKcalOk
          ? { totalKcal: true, tkSpan: `${s.start}-${s.end}` }
          : (prev?.totalKcal && plan.written[s.id]?.totalKcal)
            ? { totalKcal: true, ...(prev.tkSpan ? { tkSpan: prev.tkSpan } : {}) }
            : {}
        const hrRefusedMeta = !hrOk && hrSkippedSet.has(s.id) && totalKcalOk && fullHash
          ? { hrRefused: fullHash }
          : (sessionFailedOne && prev?.hrRefused && prev.hrRefused !== fullHash ? { hrRefused: prev.hrRefused } : {})
        if (sessionFailedOne) {
          written[s.id] = {
            k: 'session',
            h: prev?.h || effHash,
            ...hrMeta,
            ...totalKcalMeta,
            ...hrRefusedMeta,
          }
        } else if (sessionSkippedOne) {
          written[s.id] = {
            k: 'session',
            h: fullHash || effHash,
            ...hrMeta,
            ...totalKcalMeta,
            ...hrRefusedMeta,
          }
        } else {
          written[s.id] = {
            k: 'session',
            h: effHash,
            ...hrMeta,
            ...totalKcalMeta,
            ...hrRefusedMeta,
          }
        }
      }
      // Written but not yet removed (including pending -hr and -total-kcal cleanups): kept, so a failed remove is tried again.
      const kept = Object.fromEntries(Object.entries(h.written).filter(([id]) => !plan.written[id]))
      patch.written = { ...kept, ...written }
      keepPendingHr(patch.written, removeHr, h.written)
      keepPendingTotalKcal(patch.written, removeTotalKcal, h.written)
      patch.pendingCompanions = clonePendingCompanions(nextPending)
    }
    let permissionBlocked = false
    if (plan.remove.sessions.length || plan.remove.weights.length || removeHr.length || removeTotalKcal.length) {
      // Apple Health answers what it could not take out (`left`: one the watch saved that the
      // phone may not delete); Android Health Connect answers sessions whose companion records
      // could not be removed without write permission: kept as written, so the next sync tries again.
      const args = removeArgs(plan.remove, h.written, nextPending)
      const res = await p.HC.remove(args)
      const hrLeft = Array.isArray(res?.hrLeft) ? res.hrLeft : null
      const totalKcalLeft = Array.isArray(res?.totalKcalLeft) ? res.totalKcalLeft : null
      const left = [...new Set([...(Array.isArray(res?.left) ? res.left : []), ...(hrLeft || []), ...(totalKcalLeft || [])])]
      reconcileRemovedPending(nextPending, args, { left, hrLeft, totalKcalLeft })
      if (left.length) {
        const pendingHr = new Set(args.hr || [])
        const pendingTotalKcal = new Set(args.totalKcal || [])
        if (p.platform === 'android' && left.some(id => pendingHr.has(id) || pendingTotalKcal.has(id))) {
          permissionBlocked = true
        }
        written = { ...written }
        keepPendingCompanions(written, h.written, { left, hrLeft, totalKcalLeft, pendingHr, pendingTotalKcal, pendingCompanions: nextPending })
      }
    }
    patch.written = written
    patch.pendingCompanions = nextPending
    patch.at = Date.now()
    patch.error = permissionBlocked ? 'permission' : null
  } catch (e) {
    patch.error = e?.code === 'permission' ? 'permission' : e?.code === 'unavailable' ? 'unavailable' : 'failed'
    // Native rejects `unavailable` before it writes any record, so restore the pre-write state.
    if (!patch.written && e?.code === 'unavailable') patch.pendingCompanions = priorPending
    if (!patch.written && e?.code === 'permission' && (Array.isArray(e?.data?.written) || Array.isArray(e?.data?.totalKcalWritten) || Array.isArray(e?.data?.hrWritten))) {
      const partialWritten = new Set((Array.isArray(e.data.written) ? e.data.written : []).filter(id => typeof id === 'string' && id))
      const partialTotalKcal = new Set((Array.isArray(e.data.totalKcalWritten) ? e.data.totalKcalWritten : []).filter(id => typeof id === 'string' && id))
      const partialHr = new Set((Array.isArray(e.data.hrWritten) ? e.data.hrWritten : []).filter(id => typeof id === 'string' && id))
      if (partialWritten.size || partialTotalKcal.size || partialHr.size) {
        const nextWritten = { ...h.written }
        const catchPending = clonePendingCompanions(h.pendingCompanions)
        const sessionById = new Map(plan.sessions.map(s => [s.id, s]))
        for (const id of new Set([...partialWritten, ...partialTotalKcal, ...partialHr])) {
          const entry = plan.written[id]
          if (!entry) continue
          const s = sessionById.get(id)
          if (s) {
            const prev = h.written[id]
            const hasHr = Boolean(s.hr?.length)
            const hasTotalKcal = Number(s.totalKcal) > 0
            const hrOk = hasHr && partialHr.has(id)
            const totalKcalOk = hasTotalKcal && partialTotalKcal.has(id)
            if (partialWritten.has(id) || (prev && (hrOk || totalKcalOk))) {
              let eff = s
              if (hasHr && !hrOk) eff = withoutHr(eff)
              if (hasTotalKcal && !totalKcalOk) eff = withoutTotalKcal(eff)
              const effHash = recordKey(eff)
              const effBase = eff.hr ? recordKey(withoutHr(eff)) : effHash
              nextWritten[id] = {
                k: 'session',
                h: partialWritten.has(id) ? effHash : (prev?.h || effHash),
                ...(hrOk ? { hr: true, ...(entry.hrReal ? { hrReal: true, b: effBase } : {}), span: `${s.start}-${s.end}` }
                  : prev?.hr ? { hr: true, ...(prev.hrReal ? { hrReal: true, b: partialWritten.has(id) ? effBase : prev.b } : {}), ...(prev.span ? { span: prev.span } : {}) } : {}),
                ...(totalKcalOk ? { totalKcal: true, tkSpan: `${s.start}-${s.end}` } : prev?.totalKcal ? { totalKcal: true, ...(prev.tkSpan ? { tkSpan: prev.tkSpan } : {}) } : {}),
              }
              if (hrOk && nextWritten[id]?.hr) clearPendingCompanion(catchPending, id, 'hr')
              if (totalKcalOk && nextWritten[id]?.totalKcal) clearPendingCompanion(catchPending, id, 'totalKcal')
            }
          } else if (partialWritten.has(id)) {
            nextWritten[id] = entry
          }
        }
        patch.written = nextWritten
        patch.pendingCompanions = catchPending
      }
    }
  }
  await patchHealth(base => {
    const prunedHr = pruneHrSamples(base?.hrSamples, sampleGoneIds(S))
    return prunedHr ? { ...patch, hrSamples: prunedHr } : patch
  }, { retainPendingOnFail: true })
  told(cached)
  return cached
}

/**
 * Turning it on: asks for the two write permissions, then writes the whole log once. Resolves
 * with { ok, reason } — reason 'denied' when the user did not grant both, or the status when
 * Health Connect is not there to ask. When `removing` is in progress (incomplete companion cleanup
 * after permission withdrawal), retries the cleanup instead of resuming foreground export.
 */
export async function enableHealth(S) {
  const p = await plugin()
  if (!p) return { ok: false, reason: 'unsupported' }
  const probed0 = await probeHealthFile()
  if (probed0.status === 'error') return { ok: false, reason: 'failed' }
  const h0 = probed0.health
  const st = await p.HC.status().catch(() => ({ status: 'unsupported' }))
  if (st.status !== 'available') return { ok: false, reason: st.status }
  const asked = !st.granted
  const permRes = st.granted ? st : await p.HC.requestPermissions().catch(() => ({ granted: false }))
  const granted = permRes?.granted === true
  if (!granted) return { ok: false, reason: 'denied', ...(h0.removing ? { health: cached || h0 } : {}) }
  const pendingEntries = [...Object.values(h0.written || {}), ...Object.values(h0.pendingCompanions || {})]
  const needHr = p.platform !== 'ios' && (h0.removing
    ? pendingEntries.some(v => v?.hr) && (st.heartRate === false || permRes?.heartRate === false)
    : h0.error === 'permission' && st.heartRate === false)
  const needTotalKcal = p.platform !== 'ios' && (h0.removing
    ? pendingEntries.some(v => v?.totalKcal) && (st.totalCalories === false || permRes?.totalCalories === false)
    : h0.error === 'permission' && st.totalCalories === false && pendingEntries.some(v => v?.totalKcal))
  let hrGranted = st.heartRate === true || permRes?.heartRate === true
  let totalKcalGranted = st.totalCalories === true || permRes?.totalCalories === true
  if (p.platform !== 'ios' && st.granted && ((needHr && !hrGranted) || (needTotalKcal && !totalKcalGranted))) {
    const write = [
      ...(needTotalKcal && !totalKcalGranted ? ['totalCalories'] : []),
      ...(needHr && !hrGranted ? ['heartRate'] : []),
    ]
    const extraRes = await p.HC.requestPermissions({ read: [], write }).catch(() => null)
    if (extraRes) {
      if (write.includes('totalCalories')) totalKcalGranted = extraRes.totalCalories === true
      if (write.includes('heartRate')) hrGranted = extraRes.heartRate === true
    }
  }
  if (!cached) {
    const probed1 = await probeHealthFile()
    if (probed1.status === 'error') return { ok: false, reason: 'failed', ...(h0.removing ? { health: h0 } : {}) }
  }
  const askedPatch = {
    ...(asked || st.calories === true ? { kcalAsked: true } : {}),
    ...(asked || st.totalCalories === true || totalKcalGranted ? { totalKcalAsked: true } : {}),
    ...(asked || hrGranted ? { hrAsked: true } : {}),
  }
  if (h0.removing) {
    const hrStillDenied = needHr && !hrGranted
    const totalKcalStillDenied = needTotalKcal && !totalKcalGranted
    if (hrStillDenied || totalKcalStillDenied) {
      if (Object.keys(askedPatch).length || cached?.on || !cached?.removing || cached?.error !== 'permission') {
        try {
          await patchHealth({ ...askedPatch, on: false, removing: true, error: 'permission' }, { strict: true, commitOnSuccess: true })
        } catch {
          return { ok: false, reason: 'failed', health: cached || h0 }
        }
      }
      told(cached)
      return { ok: false, reason: 'denied', health: cached || h0 }
    }
    if (Object.keys(askedPatch).length) {
      try {
        await patchHealth(askedPatch, { strict: true, commitOnSuccess: true })
      } catch {
        return { ok: false, reason: 'failed', health: cached || h0 }
      }
    }
    try {
      const after = await disableHealth({ removeWritten: true })
      return { ok: true, reason: null, health: after }
    } catch (e) {
      return { ok: false, reason: e?.code === 'permission' ? 'denied' : 'failed', health: cached || h0 }
    }
  }
  // The default ask includes active energy and (on Android) total energy and heart rate, all optional.
  try {
    await patchHealth({
      on: true, error: null, removing: false, removingReads: false,
      ...askedPatch,
    }, { strict: true, commitOnSuccess: true })
  } catch {
    return { ok: false, reason: 'failed' }
  }
  await mirrorOn(true)
  const after = await syncHealth(S)
  return { ok: !after?.error, reason: after?.error || null, health: after }
}

let readRunning = null

/**
 * Turning it off stops the writing. With `removeWritten`, what openGym wrote is taken out of
 * Health Connect too; without it, it stays there as the user's own data. Rejects when the
 * removal fails, persisting `on: false` and `removing: true` so export stays off (including on
 * rollback to older builds) while removal remains retryable.
 */
export async function disableHealth({ removeWritten = false, stopReads = false } = {}) {
  disconnecting++
  let heldStopReads = false
  try {
    if (stopReads) {
      stoppingReads++
      heldStopReads = true
    }
    while (running) await running.catch(() => {})
    const probed = await probeHealthFile()
    if (probed.status === 'error') throw probed.error || new Error('unreadable health file')
    const h = probed.health
    const persistRemovingReads = Boolean(stopReads || h.removingReads)
    const wantStopReads = Boolean(stopReads || (removeWritten && h.removingReads))
    if (wantStopReads && !heldStopReads) {
      stoppingReads++
      heldStopReads = true
    }
    if (wantStopReads && readRunning) await readRunning.catch(() => {})
    const readsOffPatch = { readHr: false, hrTried: {}, readWeight: false, readBody: false, readVitals: false, readSport: false, readError: null }
    if (removeWritten) {
      const ids = writtenIds(h.written)
      for (const id of Object.keys(h.pendingCompanions || {})) if (!ids.sessions.includes(id)) ids.sessions.push(id)
      if (ids.sessions.length || ids.weights.length) {
        const p = await plugin()
        if (!p) {
          if (h.removing || stopReads) {
            await patchHealth({
              ...(h.removing ? { on: false, removing: true } : {}),
              ...(persistRemovingReads ? { removingReads: true } : {}),
              ...(stopReads ? readsOffPatch : {}),
              error: 'unavailable',
            })
            told(cached)
          }
          throw new Error('unavailable')
        }
        const args = removeArgs(ids, h.written, h.pendingCompanions)
        // Persist the stopped + removal intent (and immediate stop-reading state when requested)
        // first so a crash, native failure, or rollback to an older build cannot resume export
        // against workouts being removed.
        if (h.on || !h.removing || (persistRemovingReads && !h.removingReads) || (stopReads && anyRead(h))) {
          await patchHealth({
            on: false,
            removing: true,
            ...(persistRemovingReads ? { removingReads: true } : {}),
            ...(stopReads ? readsOffPatch : {}),
          }, { strict: true, commitOnSuccess: true })
          await mirrorOn(false)
        }
        let res
        try {
          res = await p.HC.remove(args)
        } catch (e) {
          const errCode = e?.code === 'permission' ? 'permission' : e?.code === 'unavailable' ? 'unavailable' : 'failed'
          await patchHealth({
            on: false,
            removing: true,
            ...(persistRemovingReads ? { removingReads: true } : {}),
            ...(stopReads ? readsOffPatch : {}),
            error: errCode,
          })
          told(cached)
          throw e
        }
        const hrLeft = Array.isArray(res?.hrLeft) ? res.hrLeft : null
        const totalKcalLeft = Array.isArray(res?.totalKcalLeft) ? res.totalKcalLeft : null
        const left = [...new Set([...(Array.isArray(res?.left) ? res.left : []), ...(hrLeft || []), ...(totalKcalLeft || [])])]
          .filter(id => h.written[id] || h.pendingCompanions?.[id])
        if (left.length) {
          const nextPending = clonePendingCompanions(h.pendingCompanions)
          reconcileRemovedPending(nextPending, args, { left, hrLeft, totalKcalLeft })
          const pendingHr = new Set(args.hr || [])
          const pendingTotalKcal = new Set(args.totalKcal || [])
          const companionBlocked = p.platform === 'android' && left.some(id => pendingHr.has(id) || pendingTotalKcal.has(id))
          const keptWritten = {}
          keepPendingCompanions(keptWritten, h.written, { left, hrLeft, totalKcalLeft, pendingHr, pendingTotalKcal, pendingCompanions: nextPending })
          await patchHealth({
            written: keptWritten,
            pendingCompanions: nextPending,
            on: false,
            removing: true,
            ...(persistRemovingReads ? { removingReads: true } : {}),
            ...(stopReads ? readsOffPatch : {}),
            error: companionBlocked ? 'permission' : 'failed',
          })
          told(cached)
          throw Object.assign(new Error('incomplete'), { code: 'permission', left })
        }
      }
    }
    try {
      await patchHealth({
        on: false,
        error: null,
        removing: false,
        removingReads: false,
        ...(wantStopReads ? readsOffPatch : {}),
        ...(removeWritten ? { written: {}, pendingCompanions: {} } : {}),
      }, { strict: true, commitOnSuccess: true })
    } catch (e) {
      if (cached?.removing) {
        if (!cached.error || cached.error === 'permission') cached = { ...cached, error: 'failed' }
        told(cached)
      }
      throw e
    }
    if (removeWritten) {
      ledgerDirty = false
      pendingCompanionsFlush = null
    }
    await mirrorOn(false)
    told(cached)
    return cached
  } finally {
    if (heldStopReads) stoppingReads--
    disconnecting--
  }
}

/**
 * Toggles writing per-set ExerciseSegments on Android Health Connect. Off leaves segments out
 * so apps that skip sessions carrying them (Samsung Health) still import the workout.
 */
export async function setHealthSegments(on, S = null) {
  await loadHealth()
  await patchHealth({ segments: !!on }, { strict: true, commitOnSuccess: true })
  told(cached)
  const state = typeof S === 'function' ? S() : S
  if (!disconnecting && cached?.on && !cached?.removing && state) await syncHealth(state).catch(() => {})
  return cached
}

// Back in the foreground: a change synced from another device while the phone was away, or a
// permission the user granted again in Health Connect's own settings, is picked up then.
let started = false
export function initHealthSync(getState, apply = null, isReady = null) {
  if (!MOBILE) return
  stateRef = getState
  if (apply) applyRef = apply
  if (typeof isReady === 'function') stateReadyRef = isReady
  if (started) return
  started = true
  import('@capacitor/app').then(({ App }) => {
    App.addListener('appStateChange', ({ isActive }) => {
      if (!isActive) return
      // not read yet (or not readable at launch): read it now, then sync
      ;(cached ? Promise.resolve() : loadHealth()).then(() => {
        retryHrDrops(getState).catch(() => {})
        syncHealth(getState()).catch(() => {})
        readHealth(getState, { force: true }).catch(() => {})
      }).catch(() => {})
    })
  }).catch(() => {})
  // Once at launch, for a workout finished just before the app was closed. Reading the file here
  // also settles whether it is on, which the saves wait for (syncHealth).
  setTimeout(() => loadHealth().then(h => {
    if (cached) mirrorOn(h.on)
    retryHrDrops(getState).catch(() => {})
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
  const probed = await probeHealthFile()
  if (probed.status === 'error') return { ok: false, reason: 'failed' }
  const patch = { [readKey(kind)]: true, readError: null }
  if (kind === 'weight') patch.wHistory = history && res.read?.history === true
  try {
    await patchHealth(patch, { strict: true, commitOnSuccess: true })
  } catch {
    return { ok: false, reason: 'failed' }
  }
  told(cached)
  if (getState) await readHealth(getState, { force: true, apply }).catch(() => {})
  return { ok: true, reason: null, health: cached }
}

/** Turns a read off. What it already brought in stays in the log, as the user's data. */
export async function disableRead(kind) {
  if (kind === 'hr') stoppingHrReads++
  try {
    if (readRunning) await readRunning.catch(() => {})
    const probed = await probeHealthFile()
    if (probed.status === 'error') throw probed.error || new Error('unreadable health file')
    const h = probed.health
    const patch = kind === 'hr' ? { readHr: false, hrTried: {} } : { [readKey(kind)]: false }
    if (!anyRead({ ...h, ...patch })) patch.readError = null
    await patchHealth(patch, { strict: true, commitOnSuccess: true })
    told(cached)
    return cached
  } finally {
    if (kind === 'hr') stoppingHrReads--
  }
}

/**
 * One read pass: the heart rate of every workout finished in the last day that still lacks some,
 * and the weigh-ins since the last read. A no-op while both switches are off; never runs twice at
 * once; reads the same thing at most every ten minutes (two after coming back to the foreground,
 * `force`). The log changes only when something new came in.
 */
export function readHealth(getState, { force = false, now = Date.now(), apply = null } = {}) {
  if (!MOBILE) return Promise.resolve(cached)
  if (hasPendingHrDrops() && stateReadyRef()) retryHrDrops(getState || stateRef).catch(() => {})
  if (stoppingReads || !cached || !anyRead(cached)) return Promise.resolve(cached)
  if (!isOn(getState?.(), 'health')) return Promise.resolve(cached)   // paused with the Health module
  if (readRunning) return readRunning
  readRunning = readOnce(getState, force, now, apply || applyRef).finally(() => { readRunning = null })
  return readRunning
}

async function readOnce(getState, force, now, applyFn) {
  const p = await plugin()
  if (!p || stoppingReads) return cached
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
    if (stoppingReads) return false
    const probe = JSON.parse(JSON.stringify(getState() || {}))
    if (!decide(probe)) return false
    if (applyFn) applyFn(s => { fn(s) })
    return true
  }
  const fail = e => { error = e?.code === 'permission' ? 'permission' : e?.code === 'unavailable' ? 'unavailable' : 'failed' }

  if (!stoppingReads && !stoppingHrReads && h.readHr) {
    const S = getState()
    const triedAt = v => (v && typeof v === 'object' ? Number(v.at) : Number(v))
    const triedSpan = v => (v && typeof v === 'object' && typeof v.span === 'string' ? v.span : null)
    const tried = {}
    for (const [wid, v] of Object.entries(h.hrTried || {})) {
      const at = triedAt(v)
      if (at > 0 && now - at < HR_WINDOW_MS * 2) tried[wid] = v
    }
    for (const w of S?.workouts || []) {
      if (stoppingReads || stoppingHrReads) break
      const end = Number(w?.end), start = Number(w?.start)
      if (!w?.id || !(start > 0) || !(end > start) || now - end > HR_WINDOW_MS || end > now) continue
      if (!lacksHeartRate(w) && w.hr?.src !== src) continue
      const span = `${start}-${end}`
      if (tried[w.id] && triedSpan(tried[w.id]) === span && now - triedAt(tried[w.id]) < every) continue
      try {
        const res = await p.HC.readHeartRate({ from: start, to: end + 5 * 60e3 })
        if (stoppingReads || stoppingHrReads) break
        const liveW = (getState()?.workouts || []).find(x => x && x.id === w.id)
        const liveStart = Number(liveW?.start), liveEnd = Number(liveW?.end)
        const liveSpan = liveW && liveStart > 0 && liveEnd > liveStart ? `${liveStart}-${liveEnd}` : null
        if (liveSpan !== span) continue
        tried[w.id] = { at: now, span }
        const samples = Array.isArray(res?.samples) ? res.samples : []
        if (samples.length) {
          apply(s => mergeHeartRate(s, w.id, samples, src, now))
          // Android Health Connect (#1370): keep the 5-second averaged samples and queried bounds so
          // HealthWrite writes a HeartRateRecord over the exact session window and edited bounds invalidate stale cache.
          if (p.platform !== 'ios') {
            const series = bucketHrSamples(samples, start, end)
            if (series.length) {
              const inSession = cleanSamples(samples).filter(([t]) => t >= start && t <= end).length
              const cur = addedHr[w.id] || cached?.hrSamples?.[w.id] || h.hrSamples?.[w.id]
              const sameBounds = cur?.span === span
              if (cur?.src !== 'watch' && (!cur || !Array.isArray(cur.samples) || !sameBounds || series.length > cur.samples.length || inSession > (Number(cur.n) || 0))) {
                addedHr[w.id] = { src, n: Math.max(inSession, series.length), samples: series, at: now, span }
                hrUpdated = true
              }
            }
          }
        }
      } catch (e) { fail(e); break }
    }
    if (!stoppingReads && !stoppingHrReads) readPatch.hrTried = tried
  }

  if (!stoppingReads && h.readWeight && (force ? now - lastWeightRead >= RESUME_EVERY_MS : now - lastWeightRead >= READ_EVERY_MS)) {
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
        if (!stoppingReads) res = await p.HC.readWeights({ since: sinceFor(WEIGHT_FIRST_MS) })
      }
      if (!stoppingReads) {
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
      }
    } catch (e) { fail(e) }
  }

  // Body composition: as the hub has it, into this phone's file only (lib/health-read.js). From the
  // newest reading seen, with the same margin as weigh-ins; the first read as far back as they go.
  if (!stoppingReads && h.readBody && (force ? now - lastBodyRead >= RESUME_EVERY_MS : now - lastBodyRead >= READ_EVERY_MS)) {
    try {
      const since = h.bCursor > 0 ? Math.max(h.bCursor - WEIGHT_MARGIN_MS, now - WEIGHT_HISTORY_MS) : now - (h.wHistory ? WEIGHT_HISTORY_MS : WEIGHT_FIRST_MS)
      const res = await p.HC.readBody({ since })
      if (!stoppingReads) {
        lastBodyRead = now
        const records = Array.isArray(res?.records) ? res.records : []
        const body = mergeBodyComp(h.body, records)
        if (body) readPatch.body = body
        const newest = records.reduce((m, r) => Math.max(m, Number(r?.t) || 0), 0)
        if (newest > h.bCursor) { h.bCursor = newest; readPatch.bCursor = newest }
      }
    } catch (e) { if (!error) fail(e) }
  }

  // Vitals: the last two days again (today's steps are still growing, last night's sleep may have
  // synced late from a watch), the month before the first time. Into this phone's file only.
  if (!stoppingReads && h.readVitals && vitalsReadable(await healthCaps()) && (force ? now - lastVitalsRead >= RESUME_EVERY_MS : now - lastVitalsRead >= READ_EVERY_MS)) {
    try {
      const known = Object.keys(h.vitals?.days || {}).length > 0
      const from = isoOf(new Date(now - (known ? 2 : 30) * 24 * 3600e3))
      const res = await p.HC.readVitals({ from })
      if (!stoppingReads) {
        lastVitalsRead = now
        readPatch.vitals = mergeVitals(h.vitals, res || {}, { from, today: isoOf(new Date(now)) })
      }
    } catch (e) { if (!error) fail(e) }
  }

  // Sport: other apps' workouts since the newest seen (minus a margin for a watch that syncs late),
  // the last 30 days the first time. Into the log as activities (lib/activities.js), so they sync,
  // count for the streak when asked and show in the calendar; openGym's own are skipped there.
  if (!stoppingReads && h.readSport && (force ? now - lastSportRead >= RESUME_EVERY_MS : now - lastSportRead >= READ_EVERY_MS)) {
    try {
      const since = h.sCursor > 0 ? Math.max(h.sCursor - WEIGHT_MARGIN_MS, now - WEIGHT_FIRST_MS) : now - WEIGHT_FIRST_MS
      const res = await p.HC.readWorkouts({ since })
      if (!stoppingReads) {
        lastSportRead = now
        const records = Array.isArray(res?.records) ? res.records : []
        if (records.length) apply(probe => mergeHealthActivities(probe, records, { src, now }).length > 0,
          s => { mergeHealthActivities(s, records, { src, now }) })
        const newest = records.reduce((m, r) => Math.max(m, Number(r?.start) || 0), 0)
        if (newest > h.sCursor) { h.sCursor = newest; readPatch.sCursor = newest }
      }
    } catch (e) { if (!error) fail(e) }
  }

  // Built when the queued patch runs, from that moment's base, bounds and deletions, so confirmed
  // watch samples that landed meanwhile win over this read.
  let hrChanged = false
  const mergeHr = base => {
    if (stoppingReads || stoppingHrReads || !base?.readHr) return null
    const commitS = getState()
    const gone = sampleGoneIds(commitS, now)
    const currentSpans = new Map()
    for (const cw of commitS?.workouts || []) {
      const cs = Number(cw?.start), ce = Number(cw?.end)
      if (cw?.id && cs > 0 && ce > cs) currentSpans.set(cw.id, `${cs}-${ce}`)
    }
    const merged = { ...(base?.hrSamples || {}) }
    let pruned = false
    for (const wid of Object.keys(merged)) {
      if (gone.has('opengym-w-' + wid)) { delete merged[wid]; pruned = true }
    }
    let added = false
    for (const [wid, entry] of Object.entries(addedHr)) {
      if (gone.has('opengym-w-' + wid)) continue
      if (entry.span && currentSpans.get(wid) !== entry.span) {
        if (readPatch.hrTried) delete readPatch.hrTried[wid]
        continue
      }
      if (merged[wid]?.src !== 'watch') { merged[wid] = entry; added = true }
    }
    if (added) { hrChanged = true; return trimHrSamples(merged) }
    return pruned ? merged : null
  }
  readPatch.readError = error
  // A pass runs on every save, a set tick included: one that found nothing new writes no file.
  const cur = cached || was
  if (stoppingReads) return cur
  if (hrUpdated || Object.keys(readPatch).some(k => readPatch[k] !== cur[k] && JSON.stringify(readPatch[k]) !== JSON.stringify(cur[k]))) {
    await patchHealth(base => {
      if (stoppingReads) return null
      const m = hrUpdated ? mergeHr(base) : null
      const nextPatch = stoppingHrReads ? (() => { const { hrTried: _ht, ...rest } = readPatch; return rest })() : readPatch
      return { ...nextPatch, ...(m ? { hrSamples: m } : {}) }
    })
    told(cached)
  }
  if (!disconnecting && !stoppingReads && hrChanged && cached?.on) await syncHealth(getState()).catch(() => {})
  return cached || cur
}
