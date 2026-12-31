// Sprints on a rowing machine (or any cardio exercise), logged the way the monitor shows them:
// each set row is one sprint, its distance in metres and the time it took to a tenth of a second
// ("250 m · 0:41.3"), and under it the split per 500 m that rowers read. The number of rows is the
// number of sprints.
//
// Nothing new is stored: the distance is the set's `km` and the time its `min`, as a set logged by
// distance keeps them (lib/distance.js), and the speed follows from the two (settleSpeed). So the
// stats, the CSV, the FIT file, Apple Health and the Coach read a sprint like any distance set.
// Which way an exercise is logged is S.cardioBy[exId]: 'sprint' here.

const num = v => Number(v)
const r1 = v => Math.round(v * 10) / 10

/** Seconds from "1:32.4", "0:41", or plain seconds ("41.3", "41,3"); null when it does not read. */
export function parseSprintTime(text) {
  const s = String(text ?? '').trim().replace(',', '.')
  if (!s) return null
  const m = s.match(/^(?:(\d+):)?(\d+(?:\.\d*)?)$/)
  if (!m) return null
  const min = m[1] != null ? num(m[1]) : 0
  const sec = num(m[2])
  if (m[1] != null && sec >= 60) return null
  const total = r1(min * 60 + sec)
  return total > 0 ? total : null
}

/** "m:ss.t" for a number of seconds, the tenth left out when it is 0 ("1:32", "0:41.3"); '' for none. */
export function fmtSprintTime(sec) {
  const v = num(sec)
  if (!(v > 0) || !Number.isFinite(v)) return ''
  const tenths = Math.round(v * 10)
  const m = Math.floor(tenths / 600), rest = tenths - m * 600
  const s = Math.floor(rest / 10), t = rest % 10
  return `${m}:${String(s).padStart(2, '0')}${t ? '.' + t : ''}`
}

/** The set's time in seconds, from its stored minutes. */
export const sprintSecOf = s => (num(s?.min) > 0 ? r1(num(s.min) * 60) : null)
/** Minutes to store for a time in seconds. */
export const sprintMin = sec => (num(sec) > 0 ? num(sec) / 60 : null)

/** The time per 500 m, in seconds, from a distance in km and a time in minutes; null without both. */
export function split500(km, min) {
  const k = num(km), m = num(min)
  return k > 0 && m > 0 ? r1(m * 60 * 0.5 / k) : null
}

/**
 * Whether a running stopwatch still has its row: `{ session, entry, idx, i, n, at }` names the
 * session, the exercise (its id and place) and the row, with how many rows the exercise had when it
 * started. Rows carry no id of their own, so a row added, copied or removed, or the exercise moved
 * or taken out, leaves it with no row: it stops rather than write a time onto another sprint.
 */
export function sprintClockValid(clock, active) {
  if (!clock || !active || clock.session !== active.id) return false
  const e = active.entries?.[clock.idx]
  return !!e && e.id === clock.entry && Array.isArray(e.sets) && e.sets.length === clock.n && !!e.sets[clock.i]
}
