// Imports a user's activity file entirely in this browser. Preview first; an explicit confirm
// saves a cardio activity into S.activities through the existing mergeImportedActivities path
// (ADR 0001/0002: activity imports write upstream S.activities, never a parallel store, never
// S.workouts). It never uploads the file. Strength sets/reps are not converted here.
import { readActivity, SPORTS, ACTIVITY_MIN_MAX, ACTIVITY_KM_MAX } from './activities.js'
import { hashId } from './weigh-ins.js'
import { localDay } from './nutrition/entry.js'

const LIMIT = 15 * 1024 * 1024
const KINDS = new Set(['gpx', 'tcx', 'fit'])

export function fileProblem(file) {
  const name = String(file?.name || '')
  const extension = name.split('.').pop().toLowerCase()
  if (!KINDS.has(extension)) return 'Choose a GPX, TCX or FIT activity file'
  if (!Number.isFinite(file?.size) || file.size === 0) return 'The activity file is empty'
  if (file.size > LIMIT) return 'Choose a file no larger than 15 MB'
  return null
}

const metric = value => {
  const n = Number(value)
  return Number.isFinite(n) && n >= 0 ? n : null
}
const amount = (activity, method) => {
  try { return metric(activity?.[method]?.()?.getValue?.()) } catch { return null }
}
const round = (v, places) => v == null ? null : +v.toFixed(places)

// sports-lib sport names → the app's sport vocabulary (lib/activities.js SPORTS). Unknown is
// 'other', shown honestly in the preview; never a silent guess at a specific sport.
const SPORT_MAP = {
  running: 'run', run: 'run', jogging: 'run', trail_running: 'run',
  cycling: 'ride', ride: 'ride', bike: 'ride', biking: 'ride', mountain_biking: 'ride', gravel_cycling: 'ride',
  swimming: 'swim', swim: 'swim', open_water_swimming: 'swim',
  hiking: 'hike', hike: 'hike',   // walking maps to 'other': the health import path drops walks, so we do not guess it into hike
  rowing: 'row', row: 'row', indoor_rowing: 'row',
  skiing: 'ski', ski: 'ski', alpine_skiing: 'ski', cross_country_skiing: 'ski', snowboarding: 'ski',
  football: 'football', soccer: 'football', american_football: 'football',
  tennis: 'racket', racket: 'racket', badminton: 'racket', squash: 'racket', table_tennis: 'racket',
  basketball: 'ball', ball: 'ball', volleyball: 'ball', handball: 'ball', cricket: 'ball', baseball: 'ball',
  climbing: 'climb', climb: 'climb', rock_climbing: 'climb',
  boxing: 'fight', fight: 'fight', martial_arts: 'fight',
  yoga: 'yoga', pilates: 'yoga',
  dancing: 'dance', dance: 'dance',
  // sports-lib's canonical ActivityTypes values (activity.type), normalized the same way.
  road_running: 'run', track_running: 'run', indoor_running: 'run', indoor_track_running: 'run', virtual_running: 'run',
  ultra_running: 'run', crosscountry_running: 'run', treadmill: 'run',
  road_cycling: 'ride', indoor_cycling: 'ride', virtual_cycling: 'ride', track_cycling: 'ride', cyclocross: 'ride',
  downhill_cycling: 'ride', recumbent_cycling: 'ride', e_biking: 'ride', e_mountain_biking: 'ride',
  virtual_rowing: 'row',
  crosscountry_skiing: 'ski', classic_crosscountry_skiing: 'ski', nordic_skiing: 'ski', backcountry_skiing: 'ski',
  skate_skiing: 'ski', ski_touring: 'ski', telemark_skiing: 'ski', backcountry_snowboarding: 'ski',
  trekking: 'hike', mountaineering: 'hike',
  padel: 'racket', pickleball: 'racket', racket_sport: 'racket', racquet_ball: 'racket', beach_tennis: 'racket',
  beach_volleyball: 'ball', indoor_climbing: 'climb', bouldering: 'climb',
  kickboxing: 'fight', mixed_martial_arts: 'fight', judo: 'fight', taekwondo: 'fight',
}
const sportOf = raw => {
  const k = String(raw || '').toLowerCase().replace(/[\s-]+/g, '_').trim()
  return SPORT_MAP[k] || (SPORTS.includes(k) ? k : 'other')
}
// sports-lib exposes the recorded start as the `startDate` property (a Date) and the sport as the
// `type` property (an ActivityTypes string, e.g. "Running"); there are no getters for either.
const startDateOf = activity => {
  try {
    const sd = activity?.startDate
    const ms = sd instanceof Date ? sd.getTime() : sd == null ? NaN : new Date(sd).getTime()
    return Number.isFinite(ms) && ms > 0 ? ms : null
  } catch { return null }
}
// A fallback only, for an XML file whose parsed activity carries no startDate: the first
// <time>/<Time> in the text (GPX, TCX), as the earliest timestamp the file records.
const firstXmlTime = text => {
  const m = String(text).match(/<(?:time|Time)>\s*([^<]+?)\s*<\/(?:time|Time)>/)
  if (!m) return null
  const ms = new Date(m[1].trim()).getTime()
  return Number.isFinite(ms) && ms > 0 ? ms : null
}
const sportRawOf = activity => {
  try { return typeof activity?.type === 'string' ? activity.type : '' } catch { return '' }
}
// FNV-1a over the file's own bytes (or text). The fingerprint survives a file rename and
// stays the same even when a parser reads an offset-free timestamp in the device's time zone.
const fingerprint = data => {
  let h = 0x811c9dc5
  if (typeof data === 'string') for (let i = 0; i < data.length; i++) { h ^= data.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0 }
  else for (const b of new Uint8Array(data)) { h ^= b; h = Math.imul(h, 0x01000193) >>> 0 }
  return h.toString(36) + ':' + (typeof data === 'string' ? data.length : data.byteLength)
}

export async function previewActivityFile(file, {
  loadLibrary = () => import('@sports-alliance/sports-lib'),
  DOMParserCtor = globalThis.DOMParser
} = {}) {
  const problem = fileProblem(file)
  if (problem) throw new Error(problem)
  if (!DOMParserCtor) throw new Error('XML parser unavailable on this device')
  const { SportsLib } = await loadLibrary()
  const kind = file.name.split('.').pop().toUpperCase()
  let event, source
  if (kind === 'GPX') { source = await file.text(); event = await SportsLib.importFromGPX(source, DOMParserCtor) }
  else if (kind === 'TCX') {
    source = await file.text()
    const doc = new DOMParserCtor().parseFromString(source, 'application/xml')
    if (doc.querySelector?.('parsererror')) throw new Error('Invalid activity XML')
    event = await SportsLib.importFromTCX(doc)
  } else { source = await file.arrayBuffer(); event = await SportsLib.importFromFit(source) }
  const activity = event?.getFirstActivity?.()
  if (!activity) throw new Error('No completed activity found in this file')
  let activityCount = 1
  try { const all = event.getActivities?.(); if (Array.isArray(all) && all.length > 1) activityCount = all.length } catch { /* one */ }
  const distanceM = amount(activity, 'getDistance')
  const seconds = amount(activity, 'getDuration')
  if (distanceM == null && seconds == null) throw new Error('No usable distance or duration in this activity')
  return {
    kind, filename: String(file.name).slice(0, 120),
    distanceKm: round(distanceM == null ? null : distanceM / 1000, 2),
    durationMinutes: round(seconds == null ? null : seconds / 60, 1),
    distanceM, durationS: seconds, startedAt: startDateOf(activity) ?? (typeof source === 'string' ? firstXmlTime(source) : null), sport: sportOf(sportRawOf(activity)),
    fileKey: fingerprint(source), activityCount,
    localOnly: true
  }
}

// A previewed activity as a stored S.activities candidate, or null if history cannot represent it.
// Prefer the file fingerprint so re-imports and removals use one id even if the recorded start
// was interpreted differently by two devices. A preview without a fingerprint needs a start and
// duration to be recognisable. readActivity validates the record.
export function activityFromPreview(result, { now = new Date(), timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone } = {}) {
  if (!result || !(result.durationS > 0) || result.durationS > ACTIVITY_MIN_MAX * 60) return null
  const at = result.startedAt > 0 ? result.startedAt : null
  const d = localDay(at ? new Date(at) : now, timeZone)
  const min = Math.round(result.durationS / 60)
  const sport = SPORTS.includes(result.sport) ? result.sport : 'other'
  const candidate = {
    d, sport, min,
    ...(result.distanceM > 0 ? { km: result.distanceM / 1000 } : {}),
    ...(at ? { at } : {}),
    title: String(result.filename || '').replace(/\.(gpx|tcx|fit)$/i, '').slice(0, 80),
    src: 'import',
  }
  const clean = readActivity(candidate)
  // A reported distance must survive the normal history rounding and subsequent read back.
  if (!clean || (candidate.km > 0 && !(clean.km > 0 && clean.km < ACTIVITY_KM_MAX))) return null
  const identity = result.fileKey ? `f|${result.fileKey}` : at ? `t|${at}|${Math.round(result.durationS)}` : null
  if (!identity) return null   // neither a start nor a file to know it by: it could not be recognised again
  return { id: 'i' + hashId(identity), ...clean }
}
