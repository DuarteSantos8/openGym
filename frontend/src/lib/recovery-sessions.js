// Recovery sessions (#313): a sauna, an ice bath, a massage, a stretch or a walk, logged in two
// taps with how long it took. They are not workouts: no sets, no volume, no PRs, and they stay out
// of everything that reads S.workouts. They show in History and the month calendar beside the
// workouts, in the journal when they carry a note, and they count for the week streak only when
// the profile asks for it (`S.recoveryStreak`, Settings → Look & Home; the walk is
// api/coach/core/streak.js, shared with the server so a trainer sees the same number).
//
// Stored one entry per session, keyed by its id, the way day photos are (lib/day-photos.js):
//
//   S.recoverySessions = { '<id>': { d: '2026-11-06', kind: 'sauna', min: 20, note: '…', _ts }, … }
//
// Two devices that each logged one keep both, an edit keeps its later version (lib/sync-merge.js
// mergeStampedMap, STAMPED_MAPS), and a removal is a stamped empty entry (`{ _ts }`), never a
// deleted key, which the other device's copy would bring straight back.
import { NOTE_MAX } from './history.js'
import { isOwnRecord, overlapsWorkout, isRuckName, activitiesOf } from './activities.js'
import {
  HEALTH_SOURCES, SRC_ID_MAX, TITLE_MAX, APP_MAX,
  appNameForOrigin, readSessionMetrics,
  sessionPace, sessionSpeedText, sessionAvgSpeedKmh, sessionElevText, sessionCadenceVal,
  formatLapSec, hasSessionSpecs,
} from './health-metrics.js'
export { appNameForOrigin, formatLapSec }

export const RECOVERY_KINDS = ['sauna', 'cold', 'massage', 'stretch', 'walk', 'other']
export const RECOVERY_LABEL = { sauna: 'Sauna', cold: 'Ice bath', massage: 'Massage', stretch: 'Mobility', walk: 'Easy walk', other: 'Other recovery' }
export const RECOVERY_ICON = { sauna: 'flame', cold: 'snowflake', massage: 'heart', stretch: 'stretch', walk: 'steps', other: 'sparkles' }
// The durations the sheet offers in one tap, in minutes, per kind (a typed one is fine too).
export const RECOVERY_PRESETS = { sauna: [10, 15, 20], cold: [2, 3, 5], massage: [30, 45, 60], stretch: [10, 20, 30], walk: [20, 30, 45], other: [10, 20, 30] }
export const RECOVERY_MIN_MAX = 600
// Kinds that may match sessions recorded in Health Connect or Apple Health on the same day.
export const HEALTH_RECOVERY_KINDS = new Set(['walk', 'stretch'])
// All recorded session metrics shown by default; users can disable individual metrics in S.recoveryMetrics.
export const RECOVERY_METRIC_KEYS = ['km', 'pace', 'speed', 'steps', 'cadence', 'hr', 'kcal', 'elev', 'floors', 'laps']
export const RECOVERY_METRIC_LABEL = {
  km: 'Distance',
  pace: 'Pace',
  speed: 'Avg speed',
  steps: 'Steps',
  cadence: 'Cadence',
  hr: 'Heart rate',
  kcal: 'Calories',
  elev: 'Elevation',
  floors: 'Floors',
  laps: 'Splits',
}

/** Whether a recovery session metric is enabled for display (all on by default). */
export const isRecoveryMetricOn = (S, key) => S?.recoveryMetrics?.[key] !== false

/** Update S.recoveryMetrics for one metric key; stores `false` only when disabled. */
export function withRecoveryMetric(map, key, on) {
  const next = isMap(map) ? { ...map } : {}
  if (on) delete next[key]
  else next[key] = false
  return next
}

const isMap = v => !!v && typeof v === 'object' && !Array.isArray(v)
const ISO = /^\d{4}-\d{2}-\d{2}$/
const isoLocal = t => { const d = new Date(t); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}` }

/** One stored entry read back: { d, kind, min, note?, at?, src?, srcId?, app?, title?, km?, kcal?, steps?, hr?, elev?, speed?, cadence?, floors?, laps? } or null. */
export function readRecovery(entry) {
  if (!isMap(entry) || !ISO.test(String(entry.d || ''))) return null
  const kind = RECOVERY_KINDS.includes(entry.kind) ? entry.kind : 'other'
  const min = Math.round(Number(entry.min))
  if (!Number.isFinite(min) || min < 1) return null
  const note = typeof entry.note === 'string' ? entry.note.trim().slice(0, NOTE_MAX) : ''
  const at = Number(entry.at)
  const src = HEALTH_SOURCES.includes(entry.src) ? entry.src : ''
  const srcId = typeof entry.srcId === 'string' ? entry.srcId.trim().slice(0, SRC_ID_MAX) : ''
  const app = typeof entry.app === 'string' ? entry.app.trim().slice(0, APP_MAX) : ''
  const title = typeof entry.title === 'string' ? entry.title.trim().slice(0, TITLE_MAX) : ''
  return {
    d: entry.d, kind, min: Math.min(RECOVERY_MIN_MAX, min),
    ...(note ? { note } : {}),
    ...(Number.isFinite(at) && at > 0 ? { at } : {}),
    ...(src ? { src } : {}),
    ...(srcId ? { srcId } : {}),
    ...(app ? { app } : {}),
    ...(title ? { title } : {}),
    ...readSessionMetrics(entry),
  }
}

export const recoveryPace = sessionPace
export const recoverySpeedText = sessionSpeedText
export const recoveryAvgSpeedKmh = sessionAvgSpeedKmh
export const recoveryElevText = sessionElevText
export const recoveryCadenceVal = sessionCadenceVal
export const hasRecoverySpecs = hasSessionSpecs

/** Every recovery session, newest day first, as { id, d, kind, min, note? }. */
export function recoverySessionsOf(S) {
  const map = isMap(S?.recoverySessions) ? S.recoverySessions : {}
  const out = []
  for (const [id, e] of Object.entries(map)) {
    const r = readRecovery(e)
    if (r) out.push({ id, ...r, _ts: Number(e._ts) || 0 })
  }
  return out.sort((a, b) => (a.d < b.d ? 1 : a.d > b.d ? -1 : b._ts - a._ts))
}

/** The sessions on `iso`. */
export const recoveryOn = (S, iso) => recoverySessionsOf(S).filter(r => r.d === iso)

/** The days that hold one, as a Set of ISO dates. */
export const recoveryDays = S => new Set(recoverySessionsOf(S).map(r => r.d))

/** Whether the week streak counts these days too (off unless asked for). */
export const recoveryCountsStreak = S => S?.recoveryStreak === true

/**
 * S.recoverySessions with `id` set to `session`, stamped `now`. Null (or an unusable session) clears
 * it with a stamped empty entry, so the removal syncs.
 */
export function withRecovery(map, id, session, now = Date.now()) {
  const clean = session ? readRecovery(session) : null
  return { ...(isMap(map) ? map : {}), [id]: clean ? { ...clean, _ts: now } : { _ts: now } }
}

/** "Sauna · 20 min" (no note). */
export function recoveryLine(r, tr = s => s) {
  if (!r) return ''
  return `${tr(RECOVERY_LABEL[r.kind] || RECOVERY_LABEL.other)} · ${tr('{0} min', r.min)}`
}

/** Minutes per kind in the days [from, to], for a week or a month line. */
export function recoveryTotals(S, from, to) {
  const out = {}
  for (const r of recoverySessionsOf(S)) if (r.d >= from && r.d <= to) out[r.kind] = (out[r.kind] || 0) + r.min
  return out
}

function alreadyLoggedRecovery(existing, activitySrcIds, { d, kind, start, srcId }) {
  if (srcId && activitySrcIds.has(srcId)) return true
  for (const r of existing) {
    if (srcId && r.srcId && r.srcId === srcId) return true
    if (r.d === d && r.kind === kind && r.at > 0 && Math.abs(r.at - start) < 60e3) return true
  }
  return false
}

/**
 * One health-store workout record (`{ id, sport, start, end, title?, origin?, clientId? }`) as a
 * selectable recovery candidate for date `d` and recovery `kind` ('walk' or 'stretch'), or null
 * when it does not match: openGym's own, wrong sport/date, under 5 minutes, in the future,
 * overlapping an openGym workout, or already logged as recovery.
 */
export function recoveryFromHealth(rec, S, { d, kind, src = null, now = Date.now() } = {}, existing = null, activitySrcIds = null) {
  if (!rec || isOwnRecord(rec)) return null
  if (!HEALTH_RECOVERY_KINDS.has(kind) || !ISO.test(String(d || ''))) return null
  if (String(rec.sport || '') !== kind) return null
  if (kind === 'walk' && isRuckName(rec.title, rec.notes)) return null
  const start = Number(rec.start), end = Number(rec.end)
  if (!(start > 0) || !(end > start) || end > now + 60e3) return null
  if (isoLocal(start) !== d) return null
  const min = Math.round((end - start) / 60e3)
  if (!Number.isFinite(min) || min < 5) return null
  if (overlapsWorkout(S, start, end)) return null
  const srcId = typeof rec.id === 'string' ? rec.id.trim().slice(0, SRC_ID_MAX) : ''
  const logged = existing || recoverySessionsOf(S)
  const actIds = activitySrcIds || new Set(activitiesOf(S).map(a => a.srcId).filter(Boolean))
  if (alreadyLoggedRecovery(logged, actIds, { d, kind, start, srcId })) return null
  const cleanSrc = HEALTH_SOURCES.includes(src) ? src : ''
  const app = appNameForOrigin(rec.origin, rec.sourceName)
  const title = typeof rec.title === 'string' ? rec.title.trim().slice(0, TITLE_MAX) : ''
  const notes = typeof rec.notes === 'string' ? rec.notes.trim().slice(0, NOTE_MAX) : ''
  return {
    id: srcId || `${cleanSrc || 'h'}:${start}:${end}`,
    ...(srcId ? { srcId } : {}),
    ...(cleanSrc ? { src: cleanSrc } : {}),
    ...(app ? { app } : {}),
    d, kind, start, end,
    min: Math.min(RECOVERY_MIN_MAX, min),
    ...(title ? { title } : {}),
    ...(notes ? { notes } : {}),
    ...readSessionMetrics(rec),
  }
}

/**
 * Matching health-store sessions for date `d` and recovery `kind` ('walk' | 'stretch'), deduped
 * and sorted newest start first.
 */
export function matchingRecoverySessions(records, S, opts = {}) {
  if (!Array.isArray(records) || !records.length) return []
  if (!HEALTH_RECOVERY_KINDS.has(opts.kind) || !ISO.test(String(opts.d || ''))) return []
  const existing = recoverySessionsOf(S)
  const actIds = new Set(activitiesOf(S).map(a => a.srcId).filter(Boolean))
  const seenIds = new Set()
  const seenSpans = new Set()
  const out = []
  for (const rec of records) {
    const item = recoveryFromHealth(rec, S, opts, existing, actIds)
    if (!item) continue
    const span = `${item.start}|${item.end}`
    if (seenIds.has(item.id) || seenSpans.has(span)) continue
    seenIds.add(item.id)
    seenSpans.add(span)
    out.push(item)
  }
  return out.sort((a, b) => b.start - a.start)
}
