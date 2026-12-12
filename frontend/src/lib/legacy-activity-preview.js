// TEST ONLY. The Addons activity preview as it was before N23: sports-lib (AGPL) reading the file.
// The app reads GPX, TCX and FIT with lib/track-files.js and lib/fit-health.js now; this copy
// stays so lib/track-files.test.js and lib/fit-health.test.js can check the new readers give the
// same id and numbers on the same files (D16). Nothing in the app imports it.
import { fileProblem, sportOf } from './addon-activity.js'

const metric = value => {
  const n = Number(value)
  return Number.isFinite(n) && n >= 0 ? n : null
}
const amount = (activity, method) => {
  try { return metric(activity?.[method]?.()?.getValue?.()) } catch { return null }
}
const round = (v, places) => v == null ? null : +v.toFixed(places)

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
export const fingerprint = data => {
  let h = 0x811c9dc5
  if (typeof data === 'string') for (let i = 0; i < data.length; i++) { h ^= data.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0 }
  else for (const b of new Uint8Array(data)) { h ^= b; h = Math.imul(h, 0x01000193) >>> 0 }
  return h.toString(36) + ':' + (typeof data === 'string' ? data.length : data.byteLength)
}

export async function legacyPreviewActivityFile(file, {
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

