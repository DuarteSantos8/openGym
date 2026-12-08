// The friends' leaderboard (docs/LEADERBOARD.md): its side of the API and the pure ranking the
// screen renders with. Rows are other people's numbers, held in component state only, never in
// the store or localStorage.
import { api } from './api.js'
import { todayISO } from './format.js'

export type Period = 'week' | 'month' | 'year' | 'all'
export type Metric = 'workouts' | 'volumeKg' | 'progress' | 'streak' | 'prs' | 'minutes'

export interface BoardRow {
  id: string
  name: string
  me: boolean
  workouts: number
  activeDays: number
  minutes: number
  volumeKg: number
  sets: number
  prs: number
  streak: number
  /** Median e1RM gain per exercise against before the period, in percent; null with nothing to compare. */
  progress: number | null
}

export type Board =
  | { joined: false; people: number }
  | { joined: true; period: Period; from: string | null; to: string; rows: BoardRow[] }

export interface Ranked { row: BoardRow; rank: number; value: number | null }

export const METRICS: readonly Metric[] = ['workouts', 'progress', 'volumeKg', 'streak', 'prs', 'minutes']
export const PERIODS: readonly Period[] = ['week', 'month', 'year', 'all']

/** Whether this session sees the leaderboard at all. */
export const leaderboardOn = (config: unknown): boolean =>
  !!(config as { leaderboard?: { on?: boolean } } | null)?.leaderboard?.on

export const getBoard = (period: Period): Promise<Board> =>
  api(`/api/leaderboard?period=${period}&today=${todayISO()}`) as Promise<Board>

export const joinBoard = (join: boolean): Promise<{ joined: boolean }> =>
  api('/api/leaderboard/join', { method: 'POST', body: JSON.stringify({ join }) }) as Promise<{ joined: boolean }>

/** Highest first; equal values share a rank (1, 2, 2, 4); no value (progress null) last, unranked. */
export function rankRows(rows: readonly BoardRow[], metric: Metric): Ranked[] {
  const withValue = rows.map(row => ({ row, value: row[metric] }))
  const sorted = [...withValue].sort((a, b) => {
    if (a.value == null || b.value == null) return a.value == null ? (b.value == null ? 0 : 1) : -1
    return b.value - a.value || a.row.name.localeCompare(b.row.name)
  })
  return sorted.map((x, i) => {
    const firstEqual = sorted.findIndex(y => y.value === x.value)
    return { row: x.row, value: x.value, rank: x.value == null ? 0 : (firstEqual < 0 ? i : firstEqual) + 1 }
  })
}
