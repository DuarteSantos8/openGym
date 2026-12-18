import { jointAngle } from './pose-core.js'
import { resumeWorkout } from './workout-pause.js'
import { isoOf, uid } from './format.js'

// Lock to the selected arm. Switching sides midway could manufacture a rep.
export function armFrame(points, width, height, side) {
  const arm = [11,13,15].map(i => points?.[i + side])
  if (!width || !height || arm.some(p => !p || p.x < 0 || p.x > 1 || p.y < 0 || p.y > 1)) return null
  const angle = jointAngle(...arm.map(p => ({ ...p, x:p.x * width, y:p.y * height })))
  return angle == null ? null : { angle, arm }
}

// Times in monotonic milliseconds. Require extension, flexion and return.
export function liveCounter(mode) {
  const closed = { curl:80, row:100, lat:105 }[mode]
  let start, bottom, previous
  return (angle, time) => {
    if (time - previous > 500) start = bottom = null
    previous = time
    if (angle >= 150) {
      const hit = bottom && time - bottom.time >= 120 && bottom.time - start.time >= 120 &&
        {
          range: Math.round(Math.max(angle,start.angle) - bottom.angle),
          pull: bottom.time - start.time, lower: time - bottom.time
        }
      start = { angle, time }
      bottom = null
      return hit || null
    }
    if (start && angle <= closed && (!bottom || angle < bottom.angle)) bottom = { angle, time }
    return null
  }
}

// Append a completed row without overwriting any prescribed sets or targets.
export function appendLiveSet(s, id, r, w, group, expected, at = Date.now(), start = at) {
  const a = s.active
  if (a?.id !== expected || a?.editingWorkoutId || a?.backfill || a?.learnSession ||
      !Number.isInteger(r) || r < 1 || r > 999 || !Number.isFinite(w) || w < 0 || w > 9999) return false
  if (!Number.isFinite(start) || !Number.isFinite(at) || start > at) return false
  // A pause requested while the set was underway belongs to the other tab. Leave it
  // intact and let the user review the set before making another change.
  if (a?.pausedAt > start && a.pausedAt < at) return false
  if (!a) s.active = { id:uid(), d:isoOf(new Date(start)), start, routineIds:[], name:'Rep Buddy',
    bw:null, cur:0, entries:[], workoutView:s.workoutView || 'cards' }
  const entries = s.active.entries
  let entry = entries.find(e => e.id === id)
  if (!entry) {
    entry = { id, liveGroup:group, target:{ id, mode:'reps', sets:1, reps:r }, sets:[] }
    entries.push(entry)
  }
  if (entry.sets.some(set => set.liveSetId === group)) return false
  if (a?.pausedAt && a.pausedAt <= start) resumeWorkout(a, start)
  entry.sets.push({ r, w, at, liveSetId:group, done:true })
  if (entry.liveGroup) entry.target.sets = entry.sets.length
  entry.topW = Math.max(entry.topW || 0, w) || null
  return true
}
