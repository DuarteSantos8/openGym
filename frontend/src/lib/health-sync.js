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
// The vitals read (lib/vitals.js) stays in this file too, unless its second switch (keepVitals,
// off by default, setKeepVitals) asks for a per-day copy in the log, which then syncs to the server.
//
// The web build never gets here (MOBILE is a build-time flag).
import { mergeHeartRate, mergeWeighIns, lacksHeartRate, mergeBodyComp } from './health-read.js'
import { mergeVitals, vitalsForServer, vitalsClearAgain } from './vitals.js'
import { highestStamp } from './sync-merge.ts'
import { mergeHealthActivities } from './activities.js'
import { isoOf } from './format.ts'
import { MOBILE, nativePlatform, readJsonFile, writeJsonFile } from './mobile.js'
import { healthRecords, planSync, writtenIds, goneIds } from './health-connect.js'
import { isOn } from './modules.js'
import { exerciseNameFor } from './i18n-core.ts'
import { EXIDX } from './exercises.ts'
import { speedUnitOf } from './speed.js'
import { BODY_READS, VITAL_READS, ALL_CAPS, capsOf, canRead, readsFor, vitalsReadable } from './health-caps.ts'

export const HEALTH_FILE = 'opengym-health.json'
// How many ids of records the store refused are remembered (syncOnce, `refused`).
export const REFUSED_MAX = 50
const OFF = { on: false, kcalAsked: false, written: {}, at: 0, error: null, readHr: false, readWeight: false, wHistory: false, wCursor: 0, seen: {}, hrTried: {}, readError: null, readBody: false, body: {}, bCursor: 0, readVitals: false, vitals: {}, keepVitals: false, vOwner: null, vSent: null, vClear: null, readSport: false, sCursor: 0 }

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
  cached = { ...OFF, ...f, written: map(f.written), seen: map(f.seen), hrTried: map(f.hrTried), body: map(f.body), vitals: map(f.vitals), vSent: f.vSent && typeof f.vSent === 'object' && !Array.isArray(f.vSent) ? f.vSent : null, vOwner: typeof f.vOwner === 'string' ? f.vOwner : null, vClear: clearsOf(f.vClear).length ? clearsOf(f.vClear) : null }
  return cached
}
const saveHealth = h => { cached = h; return writeJsonFile(HEALTH_FILE, h) }

// What the user chose in Settings, as opposed to what a pass keeps track of. A sync or read pass
// starts from the file as it was and saves it back when done; a switch flipped meanwhile (a read or
// the server copy of the vitals turned off) is the newer word, so a pass takes these from the
// latest copy instead of writing its own stale ones back. `vSent` (what this phone last put in
// S.vitals, lib/vitals.js) goes with the server copy's switch: off clears it. `vOwner` is the profile
// that switch was turned on for, `vClear` a removal of that copy not yet in the log on disk.
const CHOICES = ['on', 'readHr', 'readWeight', 'readBody', 'readVitals', 'keepVitals', 'readSport', 'vSent', 'vOwner', 'vClear']
async function savePass(h, own = []) {
  const latest = cached
  const out = { ...h }
  if (latest && latest !== h) for (const k of CHOICES) if (!own.includes(k)) out[k] = latest[k]
  await saveHealth(out)
  return out
}
// A choice to stop (the vitals read, their server copy) must reach the file: left only in memory, it
// would come back on at the next launch. Tried twice; when it still did not go through, the copy in
// memory goes back to what the file holds and the caller is told, so the switch stays as it was.
async function saveChoice(out) {
  const prev = cached
  cached = out
  for (let i = 0; i < 2; i++) if ((await writeJsonFile(HEALTH_FILE, out)) !== false) return out
  if (prev) cached = { ...cached, ...Object.fromEntries(CHOICES.map(k => [k, prev[k]])) }
  else cached = null
  throw Object.assign(new Error('The health file could not be saved'), { code: 'save' })
}

// Whose profile the server copy of the vitals is for (initHealthSync's `owner`: the server and the
// account signed in, null when signed out). The file is the phone's and outlives a sign-out, so the
// switch, what was sent (vSent) and a removal still owed (vClear) count only for the profile they
// were set for: another one, or none, sees the copy off and has to turn it on itself. Used without
// the store (this file's own tests) the key is '' and the copy is that one profile's.
let ownerRef = null
const profileKey = () => (ownerRef ? ownerRef() ?? null : '')
// Whether the server signed in to keeps the vitals as their own token category (`vitals` in its
// GET /api/config, initHealthSync's `serverKeeps`). A server from before the copy takes the field
// too, but as a setting every token with any read reads: nothing is sent there, a first copy
// included. Used without the store (this file's own tests) it is yes.
let serverKeepsRef = null
const serverKeeps = () => (serverKeepsRef ? !!serverKeepsRef() : true)
const kept = h => !!(h && h.keepVitals && h.vOwner != null && h.vOwner === profileKey())
// The removals still owed (vClear), one per profile at most: [{ at, owner }]. One profile's removal
// never takes the place of another's that has not reached that profile's log yet.
function clearsOf(v) {
  const all = Array.isArray(v) ? v : v ? [v] : []
  return all.filter(c => c && typeof c === 'object' && Number(c.at) > 0 && typeof c.owner === 'string')
}
const clearFor = (h, owner) => clearsOf(h?.vClear).find(c => c.owner === owner) || null
/** Whether the vitals' server copy is on for the profile signed in now (Settings' switch). */
export const vitalsKept = h => kept(h)
/** Whether a removal of that copy, chosen for this profile, is still on its way into the log. */
export const vitalsClearing = h => !!clearFor(h, profileKey())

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
  const out = await savePass({ ...h, kcalAsked: true })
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
    const out = await savePass({ ...h, error: null })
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
  out = await savePass(out)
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
export function initHealthSync(getState, apply = null, saveNow = null, paused = null, owner = null, serverKeepsVitals = null) {
  if (!MOBILE || started) return
  started = true
  getStateRef = getState
  applyRef = apply
  saveNowRef = saveNow
  pausedRef = paused
  ownerRef = owner
  serverKeepsRef = serverKeepsVitals
  import('@capacitor/app').then(({ App }) => {
    App.addListener('appStateChange', ({ isActive }) => {
      if (!isActive) return
      // not read yet (or not readable at launch): read it now, then sync
      ;(cached ? Promise.resolve() : loadHealth()).then(() => {
        syncHealth(getState()).catch(() => {})
        readHealth(getState, { force: true }).catch(() => {})
        clearVitalsAgain().catch(() => {})
      }).catch(() => {})
    })
  }).catch(() => {})
  // Once at launch, for a workout finished just before the app was closed. Reading the file here
  // also settles whether it is on, which the saves wait for (syncHealth).
  setTimeout(() => loadHealth().then(h => {
    if (cached) mirrorOn(h.on)
    readHealth(getState, { force: true }).catch(() => {})
    clearVitalsAgain().catch(() => {})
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
// other change does, so it is saved, stamped and synced. `saveNowRef` (the store's saveNow) resolves
// true once that change is on disk: what this phone put in S.vitals is recorded (vSent) only then.
// A failed write (false, or a rejection) records nothing, so the next read puts the same in again.
let applyRef = null
let saveNowRef = null
let getStateRef = null
// True while the store shows the tour's practice copy (useStore's sandbox): a change put in then is
// thrown away with that copy, and saveNow saves the real one. Nothing is read in meanwhile, a pass
// already waiting on the hub when it began is dropped, so no cursor moves and nothing is recorded as
// sent; the next pass after the tour reads it all.
let pausedRef = null
// The store's save says whose copy it wrote ({ ok, of }, useStore saveNow): with `owner`, only a write
// of that profile's copy counts. A plain true (a caller's own save) says nothing of whose.
const durable = (saveNow, owner) => Promise.resolve((saveNow || saveNowRef)?.()).then(r => {
  if (r === true) return true
  return !!(r && typeof r === 'object' && r.ok === true && (owner === undefined || r.of === owner))
}, () => false)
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

/** Turns a read off. What it already brought in stays in the log, as the user's data. The vitals
 *  read takes the server copy's switch with it (keepVitals); the days already there stay. */
export async function disableRead(kind) {
  if (readRunning) await readRunning.catch(() => {})
  const h = await loadHealth()
  const out = kind === 'hr' ? { ...h, readHr: false, hrTried: {} } : { ...h, [readKey(kind)]: false }
  if (kind === 'vitals') { out.keepVitals = false; out.vSent = null }
  if (!anyRead(out)) out.readError = null
  // The vitals read takes the server copy with it: that off must hold (saveChoice), and rejects when
  // it could not be saved. The other reads keep their old way.
  if (kind === 'vitals') await saveChoice(out)
  else await saveHealth(out)
  told(out)
  return out
}

/**
 * The second vitals switch: keep the per-day summary on the profile's server as well (S.vitals,
 * lib/vitals.js), off by default, for the profile signed in now only (vOwner). On puts the days this
 * phone has into the log at once; off stops that, and with `clear` also takes what was written off
 * the server, every phone's days included (a stamped removal marker, so the removal syncs). The
 * choice is saved to the file before anything else happens, a removal with it (vClear), so one the
 * app is stopped in the middle of is put in again at the next launch; when that save fails it
 * rejects and nothing changed. Resolves with the file's new content.
 */
export async function setKeepVitals(on, { clear = false, getState = null, apply = null, saveNow = null, now = Date.now() } = {}) {
  // The profile the choice was made in, taken before anything is waited for: another one signed in
  // meanwhile is not given this one's choice, nor its copy. So is the latest stamp its log holds,
  // which a removal's cutoff has to pass even when another profile has signed in by the time it is.
  const owner = profileKey()
  const topThen = owner !== null ? highestStamp(getState?.()) : 0
  if (readRunning) await readRunning.catch(() => {})
  const h = await loadHealth()
  const keep = !!on && !!h.readVitals && owner !== null && serverKeeps()
  const S = profileKey() === owner ? getState?.() : null
  const fn = apply || applyRef
  const opts = { now, today: isoOf(new Date(now)) }
  // On: the first copy takes every day this phone has (no `sent` yet), and what went in is recorded,
  // but only once the log holds it on disk: stopped in between, the file still has no `sent` and the
  // next read makes the first copy again. Without a store to put them in, or during the tour, the
  // next read makes it.
  const first = keep && fn && S && !pausedRef?.() ? vitalsForServer(S.vitals, h.vitals, opts) : null
  // Off and removed: the marker's stamp, later than any the log holds (what the store's update would
  // give it, sync-merge.ts stampChange, which keeps a marker's own stamp), kept with the choice until
  // the log holds it on disk. Another profile's removal still owed stays beside it.
  const removal = !keep && clear && fn && owner !== null
    ? { at: Math.max(Number(now) || 0, topThen + 1, highestStamp(S) + 1), owner } : null
  const out = { ...h, keepVitals: keep, vOwner: keep ? owner : null, vSent: null, ...(removal ? { vClear: [...clearsOf(h.vClear).filter(c => c.owner !== owner), removal] } : {}) }
  await saveChoice(out)
  told(out)
  if (removal) return clearVitalsAgain({ getState, apply: fn, saveNow, now })
  // The tour may have begun while the choice was saved: the copy would go with its practice copy.
  // Another profile signed in meanwhile: the copy was not turned on for that one.
  if (first && !pausedRef?.() && profileKey() === owner) {
    if (first.map) fn(s => { const next = vitalsForServer(s.vitals, out.vitals, opts).map; if (next) s.vitals = next })
    // Not on disk: `sent` stays empty, and the next read makes the first copy again. Saved also when
    // no day moved: the log may hold them in memory only, from an earlier copy whose save failed.
    if (!(await durable(saveNow, owner))) return cached || out
    // Turned off again meanwhile, or another profile signed in: `sent` stays empty.
    if (!kept(cached)) return cached || out
    const done = await savePass({ ...cached, vSent: first.sent }, ['vSent'])
    told(done)
    return done
  }
  return out
}

// A removal chosen in Settings (vClear) goes into the log, and is taken off the file once the log
// holds it on disk. Until then it is put in again at every launch and return to the foreground,
// with the stamp it was chosen at (lib/vitals.js vitalsClearAgain, a no-op once it is in). Only for
// the profile it was chosen for, and not during the tour (it would go with the practice copy).
async function clearVitalsAgain({ getState = null, apply = null, saveNow = null, now = Date.now() } = {}) {
  const c = clearFor(cached, profileKey())
  const fn = apply || applyRef
  if (!c || !fn || pausedRef?.()) return cached
  const today = isoOf(new Date(now))
  const cur = (getState || getStateRef)?.()
  if (!cur || vitalsClearAgain(cur.vitals, c.at, today)) {
    fn(s => { const next = vitalsClearAgain(s.vitals, c.at, today); if (next) s.vitals = next })
  }
  if (!(await durable(saveNow, c.owner))) return cached
  // The save is of the profile signed in when its turn came: another one's (the save says), or
  // another one signed in by now, and this one's log may not hold the removal yet, so it stays owed.
  if (profileKey() !== c.owner) return cached
  const left = clearsOf(cached?.vClear)
  if (!left.some(x => x.at === c.at && x.owner === c.owner)) return cached
  const rest = left.filter(x => x.owner !== c.owner)
  const done = await savePass({ ...cached, vClear: rest.length ? rest : null }, ['vClear'])
  told(done)
  return done
}

/**
 * One read pass: the heart rate of every workout finished in the last day that still lacks some,
 * and the weigh-ins since the last read. A no-op while both switches are off; never runs twice at
 * once; reads the same thing at most every ten minutes (two after coming back to the foreground,
 * `force`). The log changes only when something new came in.
 */
export function readHealth(getState, { force = false, now = Date.now(), apply = null, saveNow = null } = {}) {
  if (!MOBILE || !cached || !anyRead(cached)) return Promise.resolve(cached)
  if (!isOn(getState?.(), 'health')) return Promise.resolve(cached)   // paused with the Health module
  if (pausedRef?.()) return Promise.resolve(cached)                    // the tour's practice copy
  if (readRunning) return readRunning
  readRunning = readOnce(getState, force, now, apply || applyRef, saveNow).finally(() => { readRunning = null })
  return readRunning
}

async function readOnce(getState, force, now, applyFn, saveNow) {
  const p = await plugin()
  if (!p) return cached
  const src = srcOf(p.platform)
  const every = force ? RESUME_EVERY_MS : READ_EVERY_MS
  const was = await loadHealth()
  let h = { ...was }
  let error = null
  // The tour may begin while a read waits on the hub: from then on nothing goes into the store (it
  // would go with the practice copy) and the pass is dropped whole, its cursors, memos and `sent`
  // with it, so the next pass after the tour reads the same again into the real log.
  const readAt = [lastWeightRead, lastBodyRead, lastVitalsRead, lastSportRead]
  let stopped = false
  const halted = () => stopped || (stopped = !!pausedRef?.())
  // `decide` runs on a copy first: an update that changes nothing would still stamp and push.
  const apply = (decide, fn = decide) => {
    if (halted()) return false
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
      if (halted()) break
      try {
        const res = await p.HC.readHeartRate({ from: start, to: end + 5 * 60e3 })
        tried[w.id] = now
        const samples = Array.isArray(res?.samples) ? res.samples : []
        if (samples.length) apply(s => mergeHeartRate(s, w.id, samples, src, now))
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
  // The opt-in copy on the server (keepVitals, lib/vitals.js vitalsForServer): what moved since this
  // phone last put it in goes into the log, so it syncs like any other change. Nothing moved, nothing
  // is written: an unchanged read never goes back over another phone's day or over a removal. The
  // switch is taken from the latest copy, which a turn-off made while this pass ran has already set.
  // Bound to the profile signed in now (kept): checked after the wait, right before the change goes in.
  // Never to a server that does not say it keeps them (serverKeeps).
  if (h.readVitals && vitalsReadable(await healthCaps()) && kept(cached || h) && serverKeeps()) {
    const opts = { now, today: isoOf(new Date(now)), sent: h.vSent }
    let sent = null
    const put = apply(probe => { const r = vitalsForServer(probe.vitals, h.vitals, opts); sent = r.sent; return !!r.map },
      s => { const next = vitalsForServer(s.vitals, h.vitals, opts).map; if (next) s.vitals = next })
    // Recorded only once the log holds it on disk (see setKeepVitals), also when an earlier pass put
    // it in and that save failed: the log already holds it then, and `put` is false.
    if (sent && !halted() && (JSON.stringify(sent) === JSON.stringify(h.vSent) || await durable(saveNow, h.vOwner)) && kept(cached || h)) h.vSent = sent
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

  if (halted()) {
    [lastWeightRead, lastBodyRead, lastVitalsRead, lastSportRead] = readAt
    return cached
  }
  h.readError = error
  // A pass runs on every save, a set tick included: one that found nothing new writes no file.
  if (Object.keys(h).some(k => h[k] !== was[k] && JSON.stringify(h[k]) !== JSON.stringify(was[k]))) {
    h = await savePass(h, kept(cached || h) ? ['vSent'] : [])
    told(h)
  }
  return h
}
