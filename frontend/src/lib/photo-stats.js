// What a progress photo shows beside it (#2015): the body weight and the body fat recorded on the
// photo's own day, so a photo can be read without leaving it for the weight and measurement
// histories. Only that day counts: a value from another day would pass for this one's. Body
// weight is the day's value in S.bodyweight (lib/weigh-ins.js, in the profile's unit); body fat is
// the day's check-in in S.measurements (lib/measurements.js, percent). Body fat read from a health
// app stays on the phone that read it and is not in S, so it is not here either.
import { measurementValue } from './measurements.js'

/** { weight, fat } for the photo's day `d`: a number or null each. Older photos get them too. */
export function photoStats(S, d) {
  if (!d) return { weight: null, fat: null }
  const day = (S?.bodyweight || []).find(e => e && e.d === d)
  const w = Number(day?.w)
  const check = (S?.measurements || []).find(e => e && e.d === d)
  const fat = measurementValue(check, 'bodyFat')
  // 0% is a field left at zero, not a reading anyone has.
  return { weight: Number.isFinite(w) && w > 0 ? w : null, fat: Number.isFinite(fat) && fat > 0 ? fat : null }
}

/**
 * The values as the badge's parts, weight first; an empty list when the day has neither. The
 * weight needs no name (its unit says it); a bare percentage could be anything, so the body fat
 * comes with its own, `fatLabel` (the measurement's translated name).
 */
export function photoStatParts(stats, unit, fmtNum, fatLabel = 'Body fat') {
  const out = []
  if (stats?.weight != null) out.push(`${fmtNum(stats.weight)} ${unit === 'lb' ? 'lb' : 'kg'}`)
  if (stats?.fat != null) out.push(`${fatLabel} ${fmtNum(Math.round(stats.fat * 10) / 10)}%`)
  return out
}
