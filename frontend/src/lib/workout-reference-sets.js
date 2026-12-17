import { isWarmupRow } from './workout-model.ts'
import { setSpanAt } from './history.ts'

// Work-set ordinals are independent of warm-ups and timed left/right row pairs.
export function workSetGroups(rows = []) {
  const groups = []
  for (let i = 0; i < rows.length; i++) {
    if (isWarmupRow(rows[i])) continue
    const [start, count] = setSpanAt(rows, i)
    if (start !== i) continue
    groups.push({ index: i, rows: rows.slice(i, i + count) })
  }
  return groups
}

export function referenceGroups(rows, previous, best = false) {
  const current = workSetGroups(rows)
  const history = workSetGroups(previous)
  return {
    byIndex: new Map(current.map((group, i) => [group.index, history[best ? 0 : i]?.rows || []])),
    extra: best ? [] : history.slice(current.length).flatMap(group => group.rows),
  }
}
