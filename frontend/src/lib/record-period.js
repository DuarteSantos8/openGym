import { gymSplitView } from './gym-split.js'

// Compare the calendar days stored with the workouts, independent of the viewing device's zone.
export const inRecordPeriod = (S, workout) =>
  !S?.recordSince || (typeof workout?.d === 'string' && workout.d >= S.recordSince)

// The workouts of the records period, one array per (workouts list, recordSince): gymSplitView
// caches on that array, so the same S must hand it the same array or every call misses.
const periodCache = new WeakMap()
function workoutsInPeriod(S) {
  const ws = S.workouts
  let byDate = periodCache.get(ws)
  if (!byDate) { byDate = new Map(); periodCache.set(ws, byDate) }
  let out = byDate.get(S.recordSince)
  if (!out) { out = ws.filter(w => inRecordPeriod(S, w)); byDate.set(S.recordSince, out) }
  return out
}

/**
 * The history the records are read from (trophies, PRs, 1RM, the PR table). Without `exId`: the
 * records period (recordSince) only. With `exId` (#68): also the gym split of that exercise, as
 * seen from `place` (`{ gym, brand }`, default: where it is done now). An exercise that is not
 * split reads the same as without it.
 */
export function recordHistory(S, exId, place) {
  if (!S?.recordSince || !Array.isArray(S.workouts)) return exId == null ? S : gymSplitView(S, exId, place)
  const view = { ...S, workouts: workoutsInPeriod(S) }
  return exId == null ? view : gymSplitView(view, exId, place)
}
