// Coming back after a break (per exercise, `cfg.layoff`). Three weeks away and the old working
// weight is a bad first number: the next session starts lighter, by how long it has been, and
// the policy takes it from there. Off unless the exercise asks for it: absent means off,
// `{ gapDays: 10 }` means on, reducing once more than ten days have passed.
//
//   up to gapDays          100%
//   gapDays to 2 × gap      95%
//   2 × gap to 4 × gap      90%
//   more than 4 × gap       80%
//
// Written fresh for openGym; the idea (a reduction after a set number of days) is the one GymLog
// (MIT) uses. Nothing is stored: the day comes from the last logged session.

export const LAYOFF_GAP_DEFAULT = 10
export const LAYOFF_GAP_MIN = 5
export const LAYOFF_GAP_MAX = 60

/** The gap in days for this exercise, or null when the option is off. */
export function layoffGapOf(cfg) {
  const o = cfg && cfg.layoff
  if (!o || typeof o !== 'object') return null
  const n = Math.round(Number(o.gapDays))
  if (!Number.isFinite(n) || n <= 0) return LAYOFF_GAP_DEFAULT
  return Math.min(LAYOFF_GAP_MAX, Math.max(LAYOFF_GAP_MIN, n))
}

const ISO = /^(\d{4})-(\d{2})-(\d{2})/
const dayNumber = iso => {
  const m = ISO.exec(String(iso || ''))
  return m ? Date.UTC(+m[1], +m[2] - 1, +m[3]) / 86400000 : null
}

/** Whole calendar days from one YYYY-MM-DD to another, or null if either cannot be read. */
export function daysBetween(from, to) {
  const a = dayNumber(from)
  const b = dayNumber(to)
  return a == null || b == null ? null : Math.round(b - a)
}

/** The share of the last weight to start from after `days` away. */
export function layoffFactor(days, gapDays) {
  if (!(days > gapDays) || !(gapDays > 0)) return 1
  if (days <= 2 * gapDays) return 0.95
  if (days <= 4 * gapDays) return 0.9
  return 0.8
}

/** Today as YYYY-MM-DD in local time (format.js todayISO, without its i18n imports). */
export function localToday() {
  const d = new Date()
  return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0')
}
