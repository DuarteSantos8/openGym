// The exercise owns the layout. Each logged set keeps a snapshot, including the names at
// the time. A rename keeps the id; removing and later recreating a point starts a new series.
import { isWarmupRow, isSideSet, WEIGHT_ORIGIN_MANUAL } from './workout-model.ts'

export function layoutOf(state, id) {
  const points = state.loadKind?.[id]?.points
  return Array.isArray(points) && points.length >= 2 ? points : []
}

export function validLayout(points) {
  if (!points.length) return true
  const names = points.map(p => p.label.trim().toLowerCase())
  return names.length >= 2 && !names.includes('') && new Set(names).size === names.length
}

export function withPoints(row, points) {
  const w = points.reduce((sum, p) => sum + p.w, 0)
  return { ...row, points, w: Math.round(w * 1e6) / 1e6 }
}

export function seedPointRow(row, layout, previous) {
  if (!layout.length) return row
  // A scalar target can't tell us where to put the plates. Keep it as the starting
  // total on the first input until the lifter distributes it.
  const prior = previous?.points
  return withPoints(row, layout.map(({ id, label }, i) => ({
    id, label, w: prior?.find(p => p.id === id)?.w ?? (!prior && i === 0 ? row.w || 0 : 0),
  })))
}

// Keep the same work-set indexing as lastEntryFor, even when warm-ups are present.
// Never spread an automatic increase across different lever arms.
export function seedPoints(sets, layout, last) {
  if (!layout.length) return sets
  let i = 0
  return sets.map(row => {
    if (isWarmupRow(row) || isSideSet(row)) return row
    const previous = last?.sets[i] ?? last?.sets.at(-1)
    i++
    return seedPointRow(row, layout, previous)
  })
}

export function saveLayout(state, id, draft) {
  if (!validLayout(draft)) return
  const points = draft.map(({ id, label }) => ({ id, label: label.trim() }))
  const prior = state.loadKind?.[id]
  const kind = typeof prior === 'string' ? prior : prior?.kind ?? null
  state.loadKind = { ...state.loadKind, [id]: { kind, points, _ts: Date.now() } }
  for (const entry of state.active?.entries || []) {
    if (entry.id !== id || entry.target?.bodyweight || entry.target?.side) continue
    entry.sets = entry.sets.map(row => {
      if (row.done || isWarmupRow(row) || isSideSet(row) || row.r == null) return row
      if (points.length) return seedPointRow(row, points, row)
      const { points: removed, ...plain } = row
      return plain
    })
  }
}

// Carry just this point down matching open rows, without overwriting manual exceptions.
export function changePoint(rows, index, id, value) {
  const source = rows[index]
  const before = source?.points?.find(p => p.id === id)?.w
  if (before == null || !Number.isFinite(Number(value))) return rows
  const w = Math.max(0, Number(value))
  return rows.map((row, i) => {
    if (i < index || !row.points) return row
    if (i !== index && (source.done || row.done || isWarmupRow(row) || row.weightOrigin === WEIGHT_ORIGIN_MANUAL ||
      row.points.find(p => p.id === id)?.w !== before)) return row
    const next = withPoints(row, row.points.map(p => p.id === id ? { ...p, w } : p))
    return i === index ? { ...next, weightOrigin: WEIGHT_ORIGIN_MANUAL } : next
  })
}

// Highest completed weight at each point for each session, including explicit zeroes.
export function pointHistory(sessions) {
  const series = new Map()
  for (const { sets, t, d } of sessions) {
    const best = new Map()
    for (const row of sets) {
      for (const { id, label, w } of row.points || []) {
        if (!series.has(id)) series.set(id, { id, points: [] })
        series.get(id).label = label
        best.set(id, Math.max(best.get(id) ?? 0, w))
      }
    }
    for (const [id, y] of best) series.get(id).points.push({ t, d, y })
  }
  return [...series.values()]
}
