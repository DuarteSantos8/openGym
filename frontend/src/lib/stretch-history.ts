import { workoutAt } from './history/lookups.ts'
import { isWarmupRow, modeForSet } from './workout-model.ts'
import { sameDepth, stretchPlan } from './stretch.ts'
import type { Workout } from '../types/model.ts'
import type { StretchPlan, StretchRatings } from './stretch.ts'

export type StretchMetric = 'sec' | keyof StretchRatings
export type StretchSide = 'both' | 'L' | 'R'
interface Point {
  id: string
  t: number
  d: string
  n: number
  values: Partial<Record<StretchSide, number>>
}
interface Group { plan: StretchPlan; points: Point[] }

export function stretchHistory(workouts: Workout[], exId: string, metric: StretchMetric) {
  const sets = new Set<number>()
  const groups: Group[] = []
  for (const w of workouts) {
    const t = workoutAt(w)
    if (!Number.isFinite(t)) continue
    const counts = { both: 0, L: 0, R: 0 }
    // Repeated entries may supply different sides of the same plotted hold.
    const readings = new Map<Group, Map<number, Point>>()
    for (const entry of w.entries || []) {
      if (entry.id !== exId) continue
      const plan = stretchPlan(entry)
      if (!plan) continue
      for (const row of entry.sets || []) {
        if (isWarmupRow(row) || modeForSet(row, entry.target) !== 'time') continue
        // Count before filtering: skipping the first right hold must not relabel the second.
        const side = row.side === 'L' || row.side === 'R' ? row.side : 'both'
        const n = ++counts[side]
        if (!row.done) continue
        // Keep the hold selector stable across metrics, including unanswered ratings.
        sets.add(n)
        if (metric === 'depth' && plan.depth === 'off') continue
        const y = metric === 'sec' ? row.sec : row.stretch?.[metric]
        if (y == null || !Number.isFinite(y)) continue
        // Only depth depends on the units and reference labels.
        let group = groups.find(g => metric !== 'depth' || sameDepth(g.plan, plan))
        if (!group) {
          group = { plan, points: [] }
          groups.push(group)
        }
        const points = readings.get(group) ?? new Map<number, Point>()
        readings.set(group, points)
        let point = points.get(n)
        if (!point) {
          point = { id: w.id, t, d: w.d, n, values: {} }
          points.set(n, point)
          group.points.push(point)
        }
        point.values[side] = y
      }
    }
  }
  for (const group of groups) group.points.sort((a, b) => a.t - b.t)
  groups.sort((a, b) => b.points.at(-1)!.t - a.points.at(-1)!.t)
  return { groups, sets: [...sets].sort((a, b) => a - b) }
}
