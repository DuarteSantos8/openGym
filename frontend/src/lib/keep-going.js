// "You often add": the exercises a lifter most often does on top of a routine. Read from saved
// sessions that were started from one or more routines, never from freestyle sessions, and only
// exercises that were not in those routines at the time they are read now. The finish sheet uses
// this as a one-tap "keep going" suggestion; nothing is stored for it.
import { hasCompletedWork, isWarmupRow } from './workout-model.js'
import { EXIDX } from './exercises.js'

const idsOf = w => [...new Set([].concat(w?.routineIds ?? (w?.routineId ? [w.routineId] : [])))]
const atOf = w => Number(w?.start) || Date.parse(w?.d || '') || 0

/**
 * Up to `limit` exercises not in the routines of the session, ranked by how many saved sessions
 * added them, then by the newest such session. `exclude` leaves out what today's session has
 * already. Sessions whose routine no longer exists are skipped: there is no plan to compare with.
 */
export function extrasFor(S, { exclude = [], limit = 3 } = {}) {
  const routines = new Map((S?.routines || []).map(r => [r.id, r]))
  const custom = new Set((S?.customEx || []).map(e => e.id))
  const skip = new Set(exclude)
  const found = new Map()
  for (const w of S?.workouts || []) {
    const rids = idsOf(w)
    if (!rids.length) continue
    const plans = rids.map(id => routines.get(id))
    // A combined session with one deleted routine has lost part of the plan it was measured
    // against. Counting what remains would report the missing routine's exercises as extras.
    if (!plans.length || plans.some(r => !r)) continue
    const seen = new Set()
    for (const e of w.entries || []) {
      const id = e?.id
      if (!id || seen.has(id) || skip.has(id)) continue
      // A finished warm-up is still warming up, not an extra exercise the lifter chose to add.
      if (!(e.sets || []).some(x => !isWarmupRow(x) && hasCompletedWork(x))) continue
      if (!EXIDX[id] && !custom.has(id)) continue
      if (e.extra !== true && plans.some(r => (r.ex || []).some(x => x?.id === id))) continue
      seen.add(id)
      const hit = found.get(id) || { id, n: 0, last: 0 }
      hit.n += 1
      hit.last = Math.max(hit.last, atOf(w))
      found.set(id, hit)
    }
  }
  return [...found.values()]
    .sort((a, b) => b.n - a.n || b.last - a.last || String(a.id).localeCompare(String(b.id)))
    .slice(0, Math.max(0, limit))
}
