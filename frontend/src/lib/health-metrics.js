// Shared health-store session metric parsing, validation and formatting used by both
// recovery sessions (lib/recovery-sessions.js) and activities (lib/activities.js).
import { t } from './i18n.js'
import { fmtNum } from './format.js'

export const HEALTH_SOURCES = ['hc', 'ah']
export const SRC_ID_MAX = 120
export const TITLE_MAX = 80
export const APP_MAX = 60
export const BPM_MIN = 25
export const BPM_MAX = 250
export const PACK_KG_MAX = 200
export const LB_KG = 0.45359237

const MI = 1.609344
const FT_PER_M = 3.28084
const roundKm = v => Math.round(v * 100) / 100
const round1 = v => Math.round(v * 10) / 10
const round3 = v => Math.round(v * 1000) / 1000
const isMap = v => !!v && typeof v === 'object' && !Array.isArray(v)

// Known Health Connect package names and Apple Health bundle IDs to clean brand names.
// Falls back to the OS-reported app name (`sourceName`) for anything else.
const ORIGIN_APP = [
  [/^com\.garmin\./i, 'Garmin Connect'],
  [/^com\.strava(\.|$)/i, 'Strava'],
  [/^com\.fitbit\./i, 'Fitbit'],
  [/^com\.sec\.android\.app\.shealth$/i, 'Samsung Health'],
  [/^com\.google\.android\.apps\.fitness$/i, 'Google Fit'],
  [/^fi\.polar\./i, 'Polar Flow'],
  [/^com\.coros\./i, 'COROS'],
  [/^com\.suunto\./i, 'Suunto'],
  [/^com\.whoop\./i, 'WHOOP'],
  [/^com\.ouraring\./i, 'Oura'],
  [/^com\.withings\./i, 'Withings'],
  [/^com\.peloton\./i, 'Peloton'],
  [/^com\.nike\.(plusgps|omega)/i, 'Nike Run Club'],
  [/^com\.alltrails\./i, 'AllTrails'],
  [/^com\.runtastic\./i, 'adidas Running'],
  [/^com\.wahoofitness\./i, 'Wahoo'],
  [/^com\.runna\./i, 'Runna'],
]

/** Human-readable source app name from a Health Connect package or Apple Health bundle id + label. */
export function appNameForOrigin(origin, sourceName = '') {
  const pkg = String(origin || '').trim()
  for (const [re, name] of ORIGIN_APP) if (re.test(pkg)) return name
  const fallback = typeof sourceName === 'string' ? sourceName.trim().slice(0, APP_MAX) : ''
  if (fallback) return fallback
  if (/^com\.apple\.health(\.|$)/i.test(pkg)) return 'Apple Watch'
  return ''
}

export function readSessionHr(raw) {
  if (!isMap(raw)) return null
  const avg = Math.round(Number(raw.avg))
  if (!Number.isFinite(avg) || avg < BPM_MIN || avg > BPM_MAX) return null
  const min = Math.round(Number(raw.min))
  const max = Math.round(Number(raw.max))
  const validMin = Number.isFinite(min) && min >= BPM_MIN && min <= avg
  const validMax = Number.isFinite(max) && max >= avg && max <= BPM_MAX
  return { avg, ...(validMin ? { min } : {}), ...(validMax ? { max } : {}) }
}

export function readSessionSpeed(raw) {
  if (!isMap(raw)) return null
  const avg = Number(raw.avg)
  if (!Number.isFinite(avg) || avg < 0.1 || avg > 120) return null
  const max = Number(raw.max)
  const validMax = Number.isFinite(max) && max >= avg && max <= 120
  return { avg: round1(avg), ...(validMax ? { max: round1(max) } : {}) }
}

export function readSessionLaps(raw) {
  if (!Array.isArray(raw) || !raw.length) return null
  const out = []
  for (const lap of raw.slice(0, 50)) {
    if (!isMap(lap)) continue
    const sec = Math.round(Number(lap.sec))
    if (!Number.isFinite(sec) || sec < 1 || sec > 86400) continue
    const km = Number(lap.km)
    out.push({ sec, ...(Number.isFinite(km) && km > 0 && km < 1000 ? { km: roundKm(km) } : {}) })
  }
  return out.length ? out : null
}

/** Validate and normalize recorded session metrics from a stored entry or raw native workout record. */
export function readSessionMetrics(raw) {
  if (!isMap(raw)) return {}
  const km = Number(raw.km)
  const kcal = Math.round(Number(raw.kcal))
  const steps = Math.round(Number(raw.steps))
  const hr = readSessionHr(isMap(raw.hr) ? raw.hr : { avg: raw.hrAvg, min: raw.hrMin, max: raw.hrMax })
  const elev = Math.round(Number(raw.elev))
  const speed = readSessionSpeed(isMap(raw.speed) ? raw.speed : { avg: raw.speedAvg, max: raw.speedMax })
  const cadence = Math.round(Number(raw.cadence))
  const floors = Number(raw.floors)
  const laps = readSessionLaps(raw.laps)
  return {
    ...(Number.isFinite(km) && km > 0 && km < 1000 ? { km: roundKm(km) } : {}),
    ...(Number.isFinite(kcal) && kcal >= 1 && kcal <= 20000 ? { kcal } : {}),
    ...(Number.isFinite(steps) && steps >= 1 && steps <= 500000 ? { steps } : {}),
    ...(hr ? { hr } : {}),
    ...(Number.isFinite(elev) && elev >= 1 && elev <= 20000 ? { elev } : {}),
    ...(speed ? { speed } : {}),
    ...(Number.isFinite(cadence) && cadence >= 20 && cadence <= 260 ? { cadence } : {}),
    ...(Number.isFinite(floors) && floors >= 0.5 && floors <= 2000 ? { floors: round1(floors) } : {}),
    ...(laps ? { laps } : {}),
  }
}

/** Pace string from minutes and km ("10:15 /km" or "16:30 /mi"), or null when unavailable/implausible. */
export function sessionPace(min, km, unit = 'kg') {
  const m = Number(min), dKm = Number(km)
  if (!(m > 0) || !(dKm > 0)) return null
  const dist = unit === 'lb' ? dKm / MI : dKm
  const paceMin = m / dist
  if (!Number.isFinite(paceMin) || paceMin < 1 || paceMin >= 120) return null
  const totalSec = Math.round(paceMin * 60)
  const clock = `${Math.floor(totalSec / 60)}:${String(totalSec % 60).padStart(2, '0')}`
  return unit === 'lb' ? t('{0} /mi', clock) : t('{0} /km', clock)
}

/** Speed string from km/h ("4.8 km/h" or "3 mph"), or null when unavailable. */
export function sessionSpeedText(kmh, unit = 'kg') {
  const v = Number(kmh)
  if (!Number.isFinite(v) || v < 0.1 || v > 120) return null
  return unit === 'lb' ? t('{0} mph', fmtNum(round1(v / MI))) : t('{0} km/h', fmtNum(round1(v)))
}

/** Average speed in km/h from recorded speed or derived from km and minutes. */
export function sessionAvgSpeedKmh(spec, min) {
  if (spec?.speed?.avg > 0) return spec.speed.avg
  const m = Number(min), dKm = Number(spec?.km)
  if (!(m > 0) || !(dKm > 0)) return null
  const kmh = dKm / (m / 60)
  return Number.isFinite(kmh) && kmh >= 0.1 && kmh <= 120 ? round1(kmh) : null
}

/** Elevation string from meters ("42 m" or "138 ft"), or null. */
export function sessionElevText(meters, unit = 'kg') {
  const m = Number(meters)
  if (!Number.isFinite(m) || m < 1) return null
  return unit === 'lb' ? t('{0} ft', fmtNum(Math.round(m * FT_PER_M))) : t('{0} m', fmtNum(Math.round(m)))
}

/** Cadence (steps/min) from recorded cadence or derived from steps and minutes. */
export function sessionCadenceVal(spec, min) {
  if (spec?.cadence >= 20 && spec.cadence <= 260) return spec.cadence
  const m = Number(min), st = Number(spec?.steps)
  if (!(m > 0) || !(st > 0)) return null
  const c = Math.round(st / m)
  return c >= 20 && c <= 260 ? c : null
}

/** Format a split duration in seconds as "m:ss" or "h:mm:ss". */
export function formatLapSec(sec) {
  const s = Math.max(0, Math.round(Number(sec) || 0))
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), r = s % 60
  return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${String(r).padStart(2, '0')}` : `${m}:${String(r).padStart(2, '0')}`
}

/** Whether a session carries recorded health metrics or source metadata worth displaying. */
export const hasSessionSpecs = r => !!(r && (
  r.km > 0 || r.steps > 0 || r.hr?.avg > 0 || r.kcal > 0 || r.elev > 0 ||
  r.speed?.avg > 0 || r.cadence > 0 || r.floors > 0 || (Array.isArray(r.laps) && r.laps.length > 0) ||
  r.app || (r.at > 0 && r.src)
))

/** Validate canonical pack weight in kg (0.001 kg precision so lb values round-trip cleanly). */
export function readPackKg(raw) {
  const v = Number(raw)
  if (!Number.isFinite(v) || !(v > 0) || v > PACK_KG_MAX) return 0
  return round3(v)
}

/** Convert a displayed pack weight (in kg or lb) to canonical kg for storage. */
export function packKgFromDisplay(value, unit = 'kg') {
  const v = Number(value)
  if (!Number.isFinite(v) || !(v > 0)) return 0
  const kg = unit === 'lb' ? v * LB_KG : v
  return readPackKg(kg)
}

/** Convert a stored canonical packKg to display units (rounded to 0.1). */
export function packDisplayFromKg(packKg, unit = 'kg') {
  const kg = readPackKg(packKg)
  if (!(kg > 0)) return 0
  return round1(unit === 'lb' ? kg / LB_KG : kg)
}

/** Formatted pack weight ("20 lb pack" or "10 kg pack"), or null when unset. */
export function packText(S, packKg) {
  const unit = S?.unit === 'lb' ? 'lb' : 'kg'
  const val = packDisplayFromKg(packKg, unit)
  return val > 0 ? t('{0} {1} pack', fmtNum(val), unit) : null
}
