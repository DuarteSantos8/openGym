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
import { mergeHeartRate, mergeWeighIns, lacksHeartRate, mergeBodyComp, keepHeartCurve, stillSpans } from './health-read.js'
import { curveCovers, curveReadings, mergeCurves, packCurve, unpackCurve } from './heart-history.js'
import { mergeVitals } from './vitals.js'
import { mergeHealthActivities } from './activities.js'
import { isoOf } from './format.ts'
import { MOBILE, nativePlatform, readJsonFile, writeJsonFile } from './mobile.js'
import { healthRecords, planSync, writtenIds, goneIds } from './health-connect.js'
import { isOn } from './modules.js'
import { exerciseNameFor } from './i18n-core.ts'
import { EXIDX } from './exercises.ts'
import { speedUnitOf } from './speed.js'
import { BODY_READS, VITAL_READS, ALL_CAPS, capsOf, canRead, readsFor, vitalsReadable } from './health-caps.ts'
import { syncKeyOf } from './workout-date.ts'

export const HEALTH_FILE = 'opengym-health.json'
// How many ids of records the store refused are remembered (syncOnce, `refused`).
export const REFUSED_MAX = 50
const OFF = { on: false, kcalAsked: false, written: {}, at: 0, error: null, readHr: false, readWeight: false, wHistory: false, wCursor: 0, seen: {}, hrTried: {}, readError: null, readBody: false, body: {}, bCursor: 0, readVitals: false, vitals: {}, readSport: false, sCursor: 0 }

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
export async function loadHealth() {
  if (cached) return cached
  const f = await readJsonFile(HEALTH_FILE)
  const map = v => (v && typeof v === 'object' && !Array.isArray(v) ? v : {})
  if (!f || typeof f !== 'object') return { ...OFF }
  cached = { ...OFF, ...f, written: map(f.written), seen: map(f.seen), hrTried: map(f.hrTried), body: map(f.body), vitals: map(f.vitals) }
  return cached
}
const saveHealth = h => { cached = h; return writeJsonFile(HEALTH_FILE, h) }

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
  if (!cached || !cached.on) return Promise.resolve(cached)
  // Settings → Modules: Health off pauses the sync. Nothing is disconnected; switched back on, the
  // next save writes everything that changed meanwhile (planSync compares with what was written).
  if (S && !isOn(S, 'health')) return Promise.resolve(cached)
  if (running) { again = S; return running }
  again = null
  running = (async () => {
    let h = await loadHealth()
    let next = S
    while (next) {
      if (h.on) h = await syncOnce(next, h)
      // A state that came in meanwhile, taken only now: cleared before a pass, it would lose a
      // change made while the pass was starting.
      next = again
      again = null
    }
    return h
  })().finally(() => { running = null })
  return running
}

// Whether the hub lets openGym write active energy (#724). Someone who turned Health on before
// v1.4.5 never saw that permission: asked once, while the app is on screen, then never again.
async function kcalAllowed(p, h) {
  const st = await p.HC.status().catch(() => null)
  if (st?.calories === true) return { kcal: true, h }
  const onScreen = typeof document === 'undefined' || document.visibilityState !== 'hidden'
  if (st?.calories !== false || !st.granted || h.kcalAsked || !onScreen) return { kcal: false, h }
  const res = await p.HC.requestPermissions({ read: [], write: ['calories'] }).catch(() => null)
  const out = { ...h, kcalAsked: true }
  await saveHealth(out)
  return { kcal: res?.calories === true, h: out }
}

async function syncOnce(S, h) {
  const p = await plugin()
  if (!p) return h
  const allowed = await kcalAllowed(p, h)
  h = allowed.h
  // Segments (the sets, #816) only for Health Connect. Adding them rewrites each workout once.
  const plan = planSync(healthRecords(S, { nameOf, speedUnit: speedUnitOf(S), kcal: allowed.kcal, segments: p.platform === 'android' }), h.written, goneIds(S))
  const nothing = !plan.sessions.length && !plan.weights.length && !plan.remove.sessions.length && !plan.remove.weights.length
  if (nothing) {
    if (!h.error) return h
    // Nothing to write, but the last attempt failed: clear it once Health Connect says yes again.
    const st = await p.HC.status().catch(() => null)
    if (!(st?.status === 'available' && st.granted)) return h
    const out = { ...h, error: null }
    await saveHealth(out)
    told(out)
    return out
  }
  let out = { ...h }
  try {
    let written = plan.written
    if (plan.sessions.length || plan.weights.length) {
      const res = await p.HC.write({ sessions: plan.sessions, weights: plan.weights })
      // Each record is written on its own (v1.4.5): one the store refused (`failed`) or the native
      // side found invalid (`skipped`) never fails the rest, and is kept as written like them, so
      // it is not tried again at every sync and every launch; it is once it changes in the log
      // (a new fingerprint). Remembered, the last few, for a bug report.
      const refused = [...(Array.isArray(res?.skipped) ? res.skipped : []), ...(Array.isArray(res?.failed) ? res.failed : [])]
        .filter(id => typeof id === 'string' && id)
      if (refused.length) out.refused = [...new Set([...(Array.isArray(h.refused) ? h.refused : []), ...refused])].slice(-REFUSED_MAX)
      // iPhone allows workouts without bodyMass: leave unwritten weights out of written so turning
      // Body Weight on later still syncs them.
      if (res?.weightsDenied) {
        written = { ...written }
        for (const w of plan.weights) {
          if (h.written[w.id]) written[w.id] = h.written[w.id]
          else delete written[w.id]
        }
      }
      // Written but not yet removed: kept as written, so a failed remove is tried again.
      const kept = Object.fromEntries(Object.entries(h.written).filter(([id]) => !plan.written[id]))
      out.written = { ...kept, ...written }
    }
    if (plan.remove.sessions.length || plan.remove.weights.length) {
      // Apple Health answers what it could not take out (`left`: one the watch saved that the
      // phone may not delete): kept as written, so the next sync tries again.
      const res = await p.HC.remove(plan.remove)
      const left = Array.isArray(res?.left) ? res.left : []
      if (left.length) written = { ...written, ...Object.fromEntries(left.filter(id => h.written[id]).map(id => [id, h.written[id]])) }
    }
    out = { ...out, written, at: Date.now(), error: null }
  } catch (e) {
    out.error = e?.code === 'permission' ? 'permission' : e?.code === 'unavailable' ? 'unavailable' : 'failed'
  }
  await saveHealth(out)
  told(out)
  return out
}

/**
 * Turning it on: asks for the two write permissions, then writes the whole log once. Resolves
 * with { ok, reason } — reason 'denied' when the user did not grant both, or the status when
 * Health Connect is not there to ask.
 */
export async function enableHealth(S) {
  const p = await plugin()
  if (!p) return { ok: false, reason: 'unsupported' }
  const st = await p.HC.status().catch(() => ({ status: 'unsupported' }))
  if (st.status !== 'available') return { ok: false, reason: st.status }
  const granted = st.granted || (await p.HC.requestPermissions().catch(() => ({ granted: false }))).granted
  if (!granted) return { ok: false, reason: 'denied' }
  const h = await loadHealth()
  // The default ask includes active energy (optional: refusing it keeps the rest on).
  await saveHealth({ ...h, on: true, error: null, kcalAsked: true })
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
  if (running) await running.catch(() => {})
  const h = await loadHealth()
  if (removeWritten) {
    const ids = writtenIds(h.written)
    if (ids.sessions.length || ids.weights.length) {
      const p = await plugin()
      if (!p) throw new Error('unavailable')
      await p.HC.remove(ids)
    }
  }
  const out = { ...h, on: false, error: null, written: removeWritten ? {} : h.written }
  await saveHealth(out)
  await mirrorOn(false)
  told(out)
  return out
}

// Back in the foreground: a change synced from another device while the phone was away, or a
// permission the user granted again in Health Connect's own settings, is picked up then.
let started = false
export function initHealthSync(getState, apply = null) {
  if (!MOBILE || started) return
  started = true
  applyRef = apply
  stateRef = getState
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
// And the store's state, so a write that would change nothing is not made (rememberCurve).
let stateRef = null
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
  const h = await loadHealth()
  const out = { ...h, [readKey(kind)]: true, readError: null }
  if (kind === 'weight') out.wHistory = history && res.read?.history === true
  await saveHealth(out)
  told(out)
  if (getState) await readHealth(getState, { force: true, apply }).catch(() => {})
  return { ok: true, reason: null, health: cached }
}

/**
 * A finished workout's readings ([ms, bpm]) for the views that draw them: the curve kept with it
 * when it covers the session (any device, the web app too), else the hub's on the phone, kept for
 * next time when it is fuller; the kept part when the hub has nothing more.
 */
export async function workoutSamples(w, S = null) {
  const kept = unpackCurve(w?.hrc, Number(w?.end))
  if (!MOBILE || (kept.length && curveCovers(w?.hrc, w))) return kept
  // `S`, the profile: with Health switched off there, nothing is read nor kept.
  const got = await readWorkoutHeart(w, S).catch(() => [])
  rememberCurve(w, got)
  // The hub's readings and the kept curve together, slot by slot (5 s), so two partial reads that
  // cover different parts of the session both count.
  const both = mergeCurves(w?.hrc, packCurve(got, Number(w?.start), Number(w?.end)))
  return curveReadings(both) > curveReadings(w?.hrc) ? unpackCurve(both, Number(w?.end)) : kept
}

/**
 * Keeps the curve of workout `w` read from the hub (`samples`) with it, when it has none or a
 * thinner one, and gives its sets without a heart rate theirs (lib/health-read.js mergeHeartRate):
 * the history views call it after a read, so older sessions (and ones brought in from another
 * app) get theirs too, past the day the background read covers.
 */
export function rememberCurve(w, samples, now = Date.now()) {
  if (!applyRef || !w || !Array.isArray(samples) || !samples.length) return false
  // A workout from before ids is found by its day and start, as the sync finds it.
  const key = syncKeyOf(w)
  // Kept when it adds slots to the curve the workout has (merged, as keepHeartCurve does).
  const c = mergeCurves(w.hrc, packCurve(samples, Number(w.start), Number(w.end)))
  const curve = !!c && curveReadings(c) > curveReadings(w.hrc)
  const lacks = lacksHeartRate(w)
  if (!curve && !lacks) return false
  const apply = applyRef
  const readFor = { start: w.start, end: w.end }
  nativePlatform().then(platform => {
    // Tried on a copy first: a set the readings cannot fill (one outside them, a warm-up) must not
    // rewrite the log. Every write is a new list of workouts, which a history view can read as a
    // reason to read its sessions again, and so on.
    const sets = lacks && mergeHeartRate({ workouts: [JSON.parse(JSON.stringify(w))] }, key, samples, srcOf(platform), now)
    if (!curve && !sets) return
    const write = s => {
      // Not into a workout moved meanwhile: its readings are for the old times.
      if (!stillSpans(s, key, readFor)) return false
      const a = sets ? mergeHeartRate(s, key, samples, srcOf(platform), now) : false
      const b = curve ? keepHeartCurve(s, key, samples, now, readFor) : false
      return !!(a || b)
    }
    // Against the log as it is now, on a copy: `w` is the caller's, and another read of the same
    // workout (the card and an export at once) may have written the same already. Every write
    // saves and syncs, so one that changes nothing is not made.
    const live = stateRef?.()
    // Health switched off meanwhile (or another profile, with it off): nothing is kept.
    if (live && !isOn(live, 'health')) return
    const mine = (live?.workouts || []).find(x => x && syncKeyOf(x) === key)
    if (live && (!mine || !write({ workouts: [JSON.parse(JSON.stringify(mine))] }))) return
    apply(s => { write(s) })
  }).catch(() => {})
  return true
}

/**
 * The heart rate of a workout (finished or still running) as the hub has it, [[ms, bpm]], to draw and not to keep.
 * Empty without a hub, with the read switched off, or when it fails: the graph just does not show.
 * `watch`: only what an Apple Watch measured (Apple Health; Health Connect reads every source).
 */
export async function readWorkoutHeart(w, S = null, { watch = false } = {}) {
  if (S && !isOn(S, 'health')) return []
  const p = await plugin()
  if (!p || !(await loadHealth()).readHr) return []
  const res = await p.HC.readHeartRate({ from: w.start, to: w.end, ...(watch ? { device: 'watch' } : {}) }).catch(() => null)
  return Array.isArray(res?.samples) ? res.samples : []
}

/** Turns a read off. What it already brought in stays in the log, as the user's data. */
export async function disableRead(kind) {
  if (readRunning) await readRunning.catch(() => {})
  const h = await loadHealth()
  const out = kind === 'hr' ? { ...h, readHr: false, hrTried: {} } : { ...h, [readKey(kind)]: false }
  if (!anyRead(out)) out.readError = null
  await saveHealth(out)
  told(out)
  return out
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
  let h = { ...was }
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
      // Done when the sets have their readings and the kept curve covers the session; a partial
      // curve (a hub that synced late) is read again while the workout is recent.
      if (!lacksHeartRate(w) && w.hr?.src !== src && curveCovers(w.hrc, w)) continue
      if (tried[w.id] && now - Number(tried[w.id]) < every) continue
      try {
        const res = await p.HC.readHeartRate({ from: start, to: end + 5 * 60e3 })
        tried[w.id] = now
        const samples = Array.isArray(res?.samples) ? res.samples : []
        // Not into a workout moved while the read ran (stillSpans): its readings are for the old times.
        const readFor = { start, end }
        if (samples.length) apply(s => stillSpans(s, w.id, readFor) && mergeHeartRate(s, w.id, samples, src, now))
        // The curve too, so the web app and the other devices can draw it (lib/heart-history.js).
        if (samples.length) apply(s => keepHeartCurve(s, w.id, samples, now, readFor))
      } catch (e) { fail(e); break }
    }
    h.hrTried = tried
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
      h.seen = seen
      const newest = records.reduce((m, r) => Math.max(m, Number(r?.t) || 0), 0)
      if (newest > h.wCursor) h.wCursor = newest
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
      if (body) h.body = body
      const newest = records.reduce((m, r) => Math.max(m, Number(r?.t) || 0), 0)
      if (newest > h.bCursor) h.bCursor = newest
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
      h.vitals = mergeVitals(h.vitals, res || {}, { from, today: isoOf(new Date(now)) })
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
      if (newest > h.sCursor) h.sCursor = newest
    } catch (e) { if (!error) fail(e) }
  }

  h.readError = error
  // A pass runs on every save, a set tick included: one that found nothing new writes no file.
  if (Object.keys(h).some(k => h[k] !== was[k] && JSON.stringify(h[k]) !== JSON.stringify(was[k]))) {
    await saveHealth(h)
    told(h)
  }
  return h
}
