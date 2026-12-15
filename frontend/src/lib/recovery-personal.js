// Personal muscle recovery (#1857). The fatigue model gives every muscle a default half-life
// (recovery.js fatigueHalfLifeOf). In Stats → Lifts → Muscles → Fatigue a person can correct a
// muscle, by dragging its fatigue bar or by tapping Ready / Recovering / Fatigued, and the app
// learns a recovery time of their own for that muscle: the plain average of their newest entries.
//
// An entry is stored as T, the hours until the muscle is ready again after one hard session (a full
// raw unit of stimulus, FATIGUE_SETS_PER_UNIT sets, on a fresh muscle). With f = 1 - exp(-v) and the
// ready threshold at 0.25, the ready time from v = 1 is T = H · log2(1 / -ln(0.75)) = READY_FACTOR · H,
// so a half-life is H = T / READY_FACTOR. T is frozen when it is saved, so editing the history later
// never rewrites an old entry. Docs: docs/dev/FATIGUE_SETS_MODEL.md, "Personal recovery time".
//
// Stored one entry per visit in S.recoveryFeel, stamped per entry (sync-merge.js STAMPED_MAPS):
//
//   S.recoveryFeel = {
//     '<id>': { m: 'quadriceps', at: 1765267200000, kind: 'feel', felt: 'ready', model: 0.58, T: 61.4, _ts },
//     '<id>': { m: 'chest', at: 1765270800000, kind: 'feel', pct: 20, model: 0.59, T: 14.2, _ts },
//     'reset-quadriceps': { m: 'quadriceps', reset: 1765353600000, _ts },
//   }
//
// "Use the default" is the stamped `reset-<slug>` entry: entries older than it are ignored.
import { MUSCLES } from './muscles.ts'
import { fatigueHalfLifeOf, fatigueVolume, FATIGUE_STATES } from './recovery.ts'
import { FATIGUE_READY_BELOW, fatigueStateOf } from './recovery-view.js'

const HOUR = 3600000
const isMap = v => !!v && typeof v === 'object' && !Array.isArray(v)
const SLUGS = new Set(MUSCLES)

/** Hours until ready after a hard session, per hour of half-life: log2(1 / -ln(1 - 0.25)). */
export const READY_FACTOR = Math.log2(1 / -Math.log(1 - FATIGUE_READY_BELOW))
/** How many of the newest entries make the average. */
export const KEEP = 8
/** A recovery time an entry may hold, in hours: 2 h to 7 days. */
export const ENTRY_MIN_H = 2
export const ENTRY_MAX_H = 168
/** One Ready / Recovering / Fatigued tap may move the half-life this far from the default. */
export const FEEL_MIN_X = 0.5
export const FEEL_MAX_X = 3
// The bands fatigueStateOf draws, shrunk by 0.03 so the answer lands clearly inside its word.
export const FEEL_BANDS = Object.freeze({
  [FATIGUE_STATES.READY]: [0, 0.22],
  [FATIGUE_STATES.RECOVERING]: [0.28, 0.47],
  [FATIGUE_STATES.FATIGUED]: [0.53, 0.97],
})
export const FEEL_WORDS = Object.freeze(Object.keys(FEEL_BANDS))
/** The shown value a bar drag may name. */
const BAR_MIN = 0.01
const BAR_MAX = 0.97
// The least a word tap has to be able to move the bar before the check-in is offered.
const INFORMATIVE_SPAN = 0.05

const clamp = (x, lo, hi) => Math.min(hi, Math.max(lo, x))

/** The app's own ready time after a hard session for `slug`, in hours (24 h half-life → 43 h). */
export function defaultReadyHours(slug) {
  return READY_FACTOR * fatigueHalfLifeOf(slug) / HOUR
}

// Accumulated stimulus v(H) at `at` for one muscle's events, half-life in ms: fatigueOf's own sum,
// so a workout dated after `at` counts here as it does on the map.
function volumeAt(events, at, halfLifeMs) {
  return events?.length ? fatigueVolume(events, at, halfLifeMs) : 0
}

/** The fatigue value shown at `at` for these events with this half-life (ms). Same curve as fatigueOf. */
export function modelValueAt(events, at, halfLifeMs) {
  return 1 - Math.exp(-volumeAt(events, at, halfLifeMs))
}

/**
 * Whether a check-in can teach anything: a word tap has to be able to move the bar, so the value must
 * differ by at least 0.05 between the fastest and the slowest half-life a tap may pick. A muscle with
 * no recent sets (or sets so old they are gone) is not informative.
 */
export function isInformative(events, at, defaultHalfLifeMs) {
  const lo = modelValueAt(events, at, FEEL_MIN_X * defaultHalfLifeMs)
  const hi = modelValueAt(events, at, FEEL_MAX_X * defaultHalfLifeMs)
  return hi - lo >= INFORMATIVE_SPAN
}

// The half-life in [loMs, hiMs] whose value at `at` is `target`, by bisection on ln H (v rises with H
// whenever a stimulus is older than `at`). Outside the range the nearer bound.
function solveHalfLife(events, at, target, loMs, hiMs) {
  const want = -Math.log(1 - target)
  if (volumeAt(events, at, loMs) >= want) return loMs
  if (volumeAt(events, at, hiMs) <= want) return hiMs
  let lo = Math.log(loMs)
  let hi = Math.log(hiMs)
  for (let i = 0; i < 80; i += 1) {
    const mid = (lo + hi) / 2
    if (volumeAt(events, at, Math.exp(mid)) < want) lo = mid
    else hi = mid
  }
  return Math.exp((lo + hi) / 2)
}

/**
 * The recovery time (hours until ready after a hard session) one answer implies, or null when there
 * is nothing to learn from (no usable stimulus, or a word tap on an uninformative muscle).
 *
 * `answer` is `{ felt: 'ready'|'recovering'|'fatigued' }` for a word tap or `{ pct }` (0 to 100) for a
 * bar drag. A word tap moves the app by the smallest change that makes it agree with the word, within
 * 0.5x to 3x of the default; a drag is exact, within 2 h to 7 d.
 *
 * @param {Array<{timestamp: number, stimulus: number}>} events One muscle's stimuli (fatigueEventsOf).
 * @param {number} at Time of the answer, ms.
 * @param {{felt?: string, pct?: number}} answer
 * @param {number} inUseHl Half-life shown right now, ms (personal or default).
 * @param {number} defaultHl The default half-life, ms.
 */
export function feelEntryHours(events, at, answer, inUseHl, defaultHl) {
  if (!(inUseHl > 0) || !(defaultHl > 0)) return null
  if (volumeAt(events, at, inUseHl) <= 0) return null
  if (answer && answer.pct != null) {
    const pct = Number(answer.pct)
    if (!Number.isFinite(pct)) return null
    const target = clamp(pct / 100, BAR_MIN, BAR_MAX)
    const hl = solveHalfLife(events, at, target, ENTRY_MIN_H * HOUR / READY_FACTOR, ENTRY_MAX_H * HOUR / READY_FACTOR)
    return READY_FACTOR * hl / HOUR
  }
  const band = FEEL_BANDS[answer?.felt]
  if (!band || !isInformative(events, at, defaultHl)) return null
  const shown = modelValueAt(events, at, inUseHl)
  // The word already says what the bar says: the entry repeats the half-life in use.
  if (fatigueStateOf(shown) === answer.felt) return READY_FACTOR * inUseHl / HOUR
  const target = clamp(shown, band[0], band[1])
  // 0.5x to 3x of the default, but never outside the times an entry may hold (2 h to 7 d), or the
  // saved answer would be read back as broken and count for nothing.
  const lo = Math.max(FEEL_MIN_X * defaultHl, ENTRY_MIN_H * HOUR / READY_FACTOR)
  const hi = Math.min(FEEL_MAX_X * defaultHl, ENTRY_MAX_H * HOUR / READY_FACTOR)
  const hl = solveHalfLife(events, at, target, lo, Math.max(lo, hi))
  return READY_FACTOR * hl / HOUR
}

/** One stored entry read back as `{ m, at, T, felt?, pct?, model? }`, or null for a broken one. */
export function readEntry(entry) {
  if (!isMap(entry) || !SLUGS.has(entry.m) || entry.kind !== 'feel') return null
  const at = Number(entry.at)
  const T = Number(entry.T)
  if (!Number.isFinite(at) || at <= 0 || !Number.isFinite(T) || T < ENTRY_MIN_H || T > ENTRY_MAX_H) return null
  const out = { m: entry.m, at, T }
  if (entry.felt != null) {
    if (!FEEL_WORDS.includes(entry.felt)) return null
    out.felt = entry.felt
  } else {
    const pct = Number(entry.pct)
    if (entry.pct == null || !Number.isFinite(pct) || pct < 0 || pct > 100) return null
    out.pct = pct
  }
  const model = Number(entry.model)
  if (entry.model != null && Number.isFinite(model)) out.model = model
  return out
}

/** The time of the latest "Use the default" for a muscle, or 0. */
export function resetAtOf(map, slug) {
  if (!isMap(map)) return 0
  const r = map[`reset-${slug}`]
  const t = isMap(r) && r.m === slug ? Number(r.reset) : 0
  return Number.isFinite(t) ? t : 0
}

/** A muscle's counting entries, newest first, at most KEEP, after its latest reset: `{ id, m, at, T, ... }`. */
export function entriesOf(S, slug) {
  const map = isMap(S?.recoveryFeel) ? S.recoveryFeel : {}
  const reset = resetAtOf(map, slug)
  const out = []
  for (const [id, e] of Object.entries(map)) {
    const r = readEntry(e)
    if (r && r.m === slug && r.at > reset) out.push({ id, ...r })
  }
  return out.sort((a, b) => b.at - a.at || (a.id < b.id ? -1 : 1)).slice(0, KEEP)
}

/** The half-life in ms for hours-until-ready `avgHours`. */
export const halfLifeOfHours = avgHours => avgHours / READY_FACTOR * HOUR

/** `{ avgHours, entries }` for a muscle with entries, else null. avgHours is the plain mean of the newest KEEP. */
export function personalInfo(S, slug) {
  const entries = entriesOf(S, slug)
  if (!entries.length) return null
  return { avgHours: entries.reduce((a, e) => a + e.T, 0) / entries.length, entries }
}

/** `{ [slug]: halfLifeMs }` for the muscles that have entries; every other muscle keeps its default. */
export function personalHalfLives(S) {
  const out = {}
  if (!isMap(S?.recoveryFeel)) return out
  for (const slug of MUSCLES) {
    const info = personalInfo(S, slug)
    if (info) out[slug] = halfLifeOfHours(info.avgHours)
  }
  return out
}

/** S.recoveryFeel with entry `id` set (a new id adds, the same id overwrites), stamped `now`. */
export function withEntry(map, id, entry, now = Date.now()) {
  return { ...(isMap(map) ? map : {}), [id]: { ...entry, _ts: now } }
}

/**
 * S.recoveryFeel with the muscle reset at `at`: its earlier entries stop counting. A later reset
 * already in the map (from another device) is kept as it is, so an older draft never brings back
 * the entries between the two.
 */
export function withReset(map, slug, at, now = Date.now()) {
  if (resetAtOf(map, slug) >= at) return isMap(map) ? { ...map } : {}
  return { ...(isMap(map) ? map : {}), [`reset-${slug}`]: { m: slug, reset: at, _ts: now } }
}
