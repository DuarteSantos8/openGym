// The exercise owns the layout. Each logged set keeps a snapshot, including the names at
// the time. A rename keeps the id; removing and later recreating a point starts a new series.
import { isBw, isPerSide, modeOf } from './history/modes.ts'
import type { Entry, State, SetRow, LoadingPoint, PointWeight } from '../types/model.ts'
import { isWarmupRow, isSideSet, WEIGHT_ORIGIN_MANUAL } from './workout-model.ts'

export function layoutOf(state: Pick<State, 'loadKind'>, id: string): LoadingPoint[] {
  const config = state.loadKind?.[id]
  const points = config && typeof config === 'object' ? config.points : undefined
  return Array.isArray(points) && points.length >= 2 ? points : []
}

export function workLayout(state: Pick<State, 'loadKind'>, entry: Pick<Entry, 'id' | 'target'>): LoadingPoint[] {
  const cfg = { ...entry.target, id: entry.id }
  return modeOf(cfg) === 'reps' && !isBw(cfg) && !isPerSide(cfg) ? layoutOf(state, entry.id) : []
}

export function validLayout(points: LoadingPoint[]): boolean {
  if (!points.length) return true
  const names = points.map(p => p.label.trim().toLowerCase())
  return names.length >= 2 && !names.includes('') && new Set(names).size === names.length
}

export function withPoints(row: SetRow, points: PointWeight[]): SetRow {
  const w = points.reduce((sum, p) => sum + p.w, 0)
  return { ...row, points, w: Math.round(w * 1e6) / 1e6 }
}

// A watch edit or an explicit session target supplies just a total. Add to
// the first point or unload in order, preserving the remaining split.
export function withPointTotal(row: SetRow, w: number): SetRow {
  if (!row.points?.length) return { ...row, w }
  let delta = Math.max(0, w) - row.points.reduce((sum, p) => sum + p.w, 0)
  return withPoints(row, row.points.map(p => {
    const change = Math.max(-p.w, delta)
    delta -= change
    return { ...p, w: Math.round((p.w + change) * 1e6) / 1e6 }
  }))
}

export function seedPointRow(row: SetRow, layout: LoadingPoint[], previous?: SetRow): SetRow {
  if (!layout.length) return row
  // A scalar target can't tell us where to put the plates. Keep it as the starting
  // total on the first input until the lifter distributes it.
  const prior = previous?.points
  const matched = prior?.some(old => layout.some(p => p.id === old.id))
  return withPoints(row, layout.map(({ id, label }, i) => ({
    id, label, w: prior?.find(p => p.id === id)?.w ?? (!matched && i === 0 ? row.w || 0 : 0),
  })))
}

// Keep the same work-set indexing as lastEntryFor, even when warm-ups are present.
// Never spread an automatic increase across different lever arms.
export function seedPoints(sets: SetRow[], layout: LoadingPoint[], last?: { sets: SetRow[] } | null, policy: 'restore' | 'ceiling' | 'exact' = 'restore'): SetRow[] {
  if (!layout.length) return sets
  let i = 0
  return sets.map(row => {
    if (isWarmupRow(row) || isSideSet(row)) return row
    const previous = last?.sets[i] ?? last?.sets.at(-1)
    i++
    const seeded = seedPointRow(row, layout, previous)
    // Keep increases manual unless a planner explicitly set this row.
    if (row.w != null && (policy === 'exact' || (policy === 'ceiling' && row.w < (seeded.w ?? 0)))) {
      return withPointTotal(seeded, row.w)
    }
    return seeded
  })
}

export function saveLayout(state: State, id: string, draft: LoadingPoint[]): void {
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
export function changePoint(rows: SetRow[], index: number, id: string, value: number): SetRow[] {
  const source = rows[index]
  const before = source?.points?.find(p => p.id === id)?.w
  if (!source || before == null || !Number.isFinite(Number(value))) return rows
  const w = Math.max(0, Number(value))
  return rows.map((row, i) => {
    if (i < index || !row.points) return row
    if (i !== index && (source.done || isWarmupRow(source) || row.done || isWarmupRow(row) || row.weightOrigin === WEIGHT_ORIGIN_MANUAL ||
      row.points.find(p => p.id === id)?.w !== before)) return row
    const next = withPoints(row, row.points.map(p => p.id === id ? { ...p, w } : p))
    return i === index ? { ...next, weightOrigin: WEIGHT_ORIGIN_MANUAL } : next
  })
}

// Highest completed weight at each point for each session, including explicit zeroes.
interface PointSeries extends LoadingPoint {
  points: { t: number; d: string; y: number }[]
}

export function pointHistory(sessions: { sets: SetRow[]; t: number; d: string }[]): PointSeries[] {
  const series = new Map<string, PointSeries>()
  for (const { sets, t, d } of sessions) {
    const best = new Map<string, number>()
    for (const row of sets) {
      for (const { id, label, w } of row.points || []) {
        const existing = series.get(id)
        if (existing) existing.label = label
        else series.set(id, { id, label, points: [] })
        best.set(id, Math.max(best.get(id) ?? 0, w))
      }
    }
    for (const [id, y] of best) series.get(id)!.points.push({ t, d, y })
  }
  return [...series.values()]
}
