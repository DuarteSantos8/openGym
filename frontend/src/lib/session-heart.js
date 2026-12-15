// The heart rate of the workout in progress, for the band under the workout screen's progress bar
// (components/HeartBand.jsx), from whichever live source measures it: the Apple Watch, which sends
// each new reading the moment Apple Health gives it one (about every five seconds) with its own time,
// or the iPhone's own workout session (lib/phone-workout.js: AirPods, Powerbeats). The page can sleep
// or start again in the middle: what it missed is read back from Apple Health when the band shows
// (lib/health-sync.js), so the curve still starts at the start. Nothing of it is saved: it stays in
// Apple Health.

import { isOn } from './modules.js'

// The range lib/heart-rate.js keeps too: outside it, a sensor glitch.
const BPM_MIN = 25
const BPM_MAX = 250
/** Readings closer than this are one: the same one from two ways in (live and read back). */
const SAME_MS = 1000

let cur = { wid: null, samples: [], watch: false, source: null }
const listeners = new Set()

/**
 * `state` with `readings` ([ms, bpm]) added for workout `wid`: in time order, one per moment,
 * nonsense left out. Another workout starts from nothing. `watch`: the readings came live, which is
 * what the band waits for (a read back from Apple Health alone never starts it); `source` which live
 * source sent them, 'watch' (the default) or 'phone' (the iPhone's own session: AirPods, Powerbeats),
 * kept as `state.source`, the last one that did.
 */
export function addHeart(state, wid, readings, { watch = false, source = 'watch' } = {}) {
  const same = state && state.wid === wid
  const samples = same ? [...state.samples] : []
  const seen = (same && state.watch) || watch
  const live = watch ? (source === 'phone' ? 'phone' : 'watch') : (same ? state.source || null : null)
  let changed = !same || seen !== !!state?.watch || live !== (state?.source || null)
  for (const r of Array.isArray(readings) ? readings : []) {
    const at = Number(r?.[0])
    const bpm = Math.round(Number(r?.[1]))
    if (!(at > 0) || !(bpm >= BPM_MIN && bpm <= BPM_MAX)) continue
    let lo = 0, hi = samples.length
    while (lo < hi) { const mid = (lo + hi) >> 1; if (samples[mid][0] < at) lo = mid + 1; else hi = mid }
    if (samples[lo] && samples[lo][0] - at < SAME_MS) continue
    if (samples[lo - 1] && at - samples[lo - 1][0] < SAME_MS) continue
    samples.splice(lo, 0, [at, bpm])
    changed = true
  }
  return changed ? { wid, samples, watch: seen, source: live } : state
}

/** The last reading when it is recent enough to show as now: { bpm, at } or null. */
export function lastHeart(state, now = Date.now()) {
  const last = state?.samples?.[state.samples.length - 1]
  return last && now - last[0] < 60e3 ? { bpm: last[1], at: last[0] } : null
}

/** Whether the band has a curve to show for workout `wid`: a live source has sent it readings. */
export const watchCurve = (state, wid) => !!state && state.wid === wid && state.watch && state.samples.length > 0

/** Where the curve starts: the workout's start on the clock. A resume moves A.start on by the pause
 *  (lib/workout-pause.js), so the time paused is taken back off: the curve keeps the whole session. */
export const heartOrigin = A => (Number(A?.start) || 0) - (Number(A?.pausedMs) || 0)

/** Whether the workout screen shows the heart band (components/HeartBand.jsx), and so whether the
 *  header's ♥ follows it (components/LiveHeartRate.jsx): one condition for both. A live session (not
 *  one logged afterwards or being edited) in the iPhone app (`ios`), with Health on and the curve not
 *  switched off (Settings → Workout). No watch needed: AirPods through the iPhone's own session draw
 *  it too, and the band itself waits for a live source's first reading (watchCurve). */
export const heartBandShown = (S, A, { editing = false, ios = false } = {}) =>
  !!A && !(A.backfill || editing) && ios && isOn(S, 'health') && S?.heartCurve !== false

/** The workout a batch from the watch goes to: the one running here, and only when the batch names
 *  it. A batch without its workout (the watch not yet on one) goes nowhere: read back from Apple
 *  Health later, its readings still fill the curve. */
export const heartBatchFor = (batch, activeId) => (activeId && batch?.wid === activeId ? activeId : null)

/** The watch's readings on this phone's clock: `off` is the watch's clock minus the phone's
 *  (lib/watch-sync.js phoneClock), the same gap its events carry. */
export function onPhoneClock(readings, off) {
  const o = Number(off)
  if (!o || Math.abs(o) > 12 * 3600e3 || !Array.isArray(readings)) return readings
  return readings.map(r => (Array.isArray(r) ? [Number(r[0]) - o, r[1]] : r))
}

export const sessionHeart = () => cur
let watchOff = 0, offWid = null
/** The watch's clock minus the phone's, as its last live batch gave it (0 before any). */
export const watchClockOff = () => watchOff
/** Whether a live batch of the watch's has given the clock gap for workout `wid` yet. */
export const watchClockKnown = wid => wid != null && offWid === wid
/** Tests only: the curve and the watch's clock gap back to how a fresh page starts. */
export function _resetSessionHeart() { cur = { wid: null, samples: [], watch: false, source: null }; watchOff = 0; offWid = null }
export function onSessionHeart(fn) { listeners.add(fn); return () => listeners.delete(fn) }

/** Readings for workout `wid`, live (`watch: true`, from `source` 'watch' or 'phone') or read back
 *  from Apple Health. */
export function feedHeart(wid, readings, opts) {
  if (wid == null) return
  // The watch's clock gap its live batch came with (`off`, lib/watch-sync.js phoneClock): its
  // readings read back from Apple Health carry the watch's own times, so they are moved by the same
  // gap (HeartBand), or one reading would land twice, a few seconds apart.
  // A live batch of the watch's without one (an older watch app) is on the phone's clock: no gap.
  if (opts?.watch && opts.source !== 'phone') {
    watchOff = opts.off != null && Number.isFinite(Number(opts.off)) ? Number(opts.off) : 0
    offWid = wid
  }
  const next = addHeart(cur, wid, readings, opts)
  if (next === cur) return
  cur = next
  for (const fn of listeners) { try { fn(cur) } catch { /* a closed screen */ } }
}

/* How big the band is: 'line' (one line), 'big' (the whole curve) or 'pill' (only the ♥ in the
   header). Kept on this device, the way the user left it. */
const VIEW_KEY = 'gym_heart_band'
export const HEART_VIEWS = ['line', 'big', 'pill']
export function heartView() {
  try { const v = localStorage.getItem(VIEW_KEY); return HEART_VIEWS.includes(v) ? v : 'line' } catch { return 'line' }
}
export function setHeartView(v) {
  try { localStorage.setItem(VIEW_KEY, v) } catch { /* private mode: this session only */ }
}
