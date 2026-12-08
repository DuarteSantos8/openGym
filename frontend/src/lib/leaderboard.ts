// The friends' leaderboard (docs/LEADERBOARD.md): its side of the API and the pure ranking the
// screen renders with. Rows are other people's numbers, held in component state only, never in
// the store or localStorage.
import { api } from './api.js'
import { todayISO } from './format.js'
import { LB_PER_KG } from './calculators.js'

export type Period = 'week' | 'month' | 'year' | 'all'
export type Metric = 'workouts' | 'volumeKg' | 'progress' | 'streak' | 'prs' | 'minutes' | 'ratio'
export type ChartKind = 'workouts' | 'volume' | 'lift' | 'weight'
export type PushKind = 'passed' | 'weekly' | 'kudos'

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
  /** Best e1RM per exercise in kg, now and before the period (null for a lift new in it). */
  lifts?: Lift[]
  /** The latest records in the period, newest first. */
  prList?: Record_[]
  /** Custom exercise names by id. */
  names?: Record<string, string>
  /** Body weight change in kg; only for someone who shares it (null: not enough weigh-ins). */
  weight?: { delta: number; since: string; d: string } | null
  /** Big-three total over body weight; only for someone who shares it. */
  ratio?: number | null
}

/** A record on the board, with its claps: how many, and whether one is mine. */
export interface Record_ { d: string; id: string; kudos?: number; mine?: boolean }

export interface Prefs { weight: boolean; ratio: boolean; hide: string[]; push: Record<PushKind, boolean> }

export interface Lift { id: string; sessions: number; now: number; before: number | null; pct: number | null }

export type Board =
  | { joined: false; people: number }
  | ({ joined: true; admin: boolean; period: Period; from: string | null; to: string; rows: BoardRow[] } & Prefs)

export interface Series { id: string; name: string; points: { d: string; y: number }[] }
export interface SeriesData { period: Period; kind: ChartKind; ex: string | null; buckets: string[]; series: Series[] }

export type ChallengeMetric = 'workouts' | 'activeDays' | 'volumeKg' | 'minutes' | 'prs' | 'progress' | 'lift'
export interface Standing { id: string; name: string; value: number | null; rank: number }
export interface Challenge {
  id: string; title: string; metric: ChallengeMetric; ex: string | null; start: string; end: string
  status: 'upcoming' | 'live' | 'done'; by: string; mine: boolean; joined: boolean; canDelete: boolean
  members: number; standings: Standing[]; winners?: string[]
}

export interface Ranked { row: BoardRow; rank: number; value: number | null }

export const METRICS: readonly Metric[] = ['workouts', 'progress', 'volumeKg', 'streak', 'prs', 'minutes', 'ratio']
export const CHART_KINDS: readonly ChartKind[] = ['workouts', 'volume', 'lift', 'weight']
export const CHALLENGE_METRICS: readonly ChallengeMetric[] = ['workouts', 'activeDays', 'volumeKg', 'minutes', 'prs', 'progress', 'lift']
export const PERIODS: readonly Period[] = ['week', 'month', 'year', 'all']

/** Whether this session sees the leaderboard at all. */
export const leaderboardOn = (config: unknown): boolean =>
  !!(config as { leaderboard?: { on?: boolean } } | null)?.leaderboard?.on

export const getBoard = (period: Period): Promise<Board> =>
  api(`/api/leaderboard?period=${period}&today=${todayISO()}`) as Promise<Board>

export const joinBoard = (join: boolean, weight?: boolean): Promise<{ joined: boolean; weight: boolean }> =>
  api('/api/leaderboard/join', { method: 'POST', body: JSON.stringify(weight === undefined ? { join } : { join, weight }) }) as Promise<{ joined: boolean; weight: boolean }>

const post = <T>(path: string, body: unknown): Promise<T> =>
  api(path, { method: 'POST', body: JSON.stringify(body) }) as Promise<T>

export const saveSettings = (patch: Partial<Prefs>): Promise<Prefs> => post('/api/leaderboard/settings', patch)

export const getSeries = (period: Period, kind: ChartKind, ex?: string | null): Promise<SeriesData> =>
  api(`/api/leaderboard/series?period=${period}&kind=${kind}${ex ? '&ex=' + encodeURIComponent(ex) : ''}&today=${todayISO()}`) as Promise<SeriesData>

export const giveKudos = (to: string, d: string, id: string, on: boolean): Promise<{ kudos: number; mine: boolean }> =>
  post('/api/leaderboard/kudos', { to, d, id, on })

export const removeFromBoard = (id: string): Promise<{ removed: boolean }> => post('/api/leaderboard/remove', { id })

export const getChallenges = (): Promise<{ challenges: Challenge[] }> =>
  api(`/api/leaderboard/challenges?today=${todayISO()}`) as Promise<{ challenges: Challenge[] }>

export const createChallenge = (c: { title: string; metric: ChallengeMetric; ex?: string | null; start: string; end: string }): Promise<{ challenge: Challenge }> =>
  post('/api/leaderboard/challenges', { ...c, today: todayISO() })

export const joinChallenge = (id: string, join: boolean): Promise<{ challenge: Challenge }> =>
  post('/api/leaderboard/challenges/join', { id, join, today: todayISO() })

export const deleteChallenge = (id: string): Promise<{ deleted: boolean }> => post('/api/leaderboard/challenges/delete', { id })

/** Highest first; equal values share a rank (1, 2, 2, 4); no value (progress null) last, unranked. */
export function rankRows(rows: readonly BoardRow[], metric: Metric): Ranked[] {
  const withValue = rows.map(row => ({ row, value: row[metric] ?? null }))
  const sorted = [...withValue].sort((a, b) => {
    if (a.value == null || b.value == null) return a.value == null ? (b.value == null ? 0 : 1) : -1
    return b.value - a.value || a.row.name.localeCompare(b.row.name)
  })
  return sorted.map((x, i) => {
    const firstEqual = sorted.findIndex(y => y.value === x.value)
    return { row: x.row, value: x.value, rank: x.value == null ? 0 : (firstEqual < 0 ? i : firstEqual) + 1 }
  })
}

type Translate = (key: string, ...args: unknown[]) => string
type Fmt = (n: number) => string

/** "+5.2%", "-1%", "0%". */
export const signedPct = (v: number | null, fmt: Fmt): string => (v == null ? '–' : (v > 0 ? '+' : '') + fmt(v) + '%')

/** A weight held in kg, in the profile's unit: "105 kg", "231.5 lb", signed for a change. */
export function kgText(kg: number | null, unit: 'kg' | 'lb', fmt: Fmt, signed = false): string {
  if (kg == null) return '–'
  const v = Math.round((unit === 'lb' ? kg * LB_PER_KG : kg) * 10) / 10
  return (signed && v > 0 ? '+' : '') + fmt(v) + ' ' + unit
}

/** One metric's value as the board shows it. */
export function metricText(metric: Metric, value: number | null, unit: 'kg' | 'lb', t: Translate, fmt: Fmt): string {
  if (value == null) return '–'
  switch (metric) {
    case 'progress': return signedPct(value, fmt)
    case 'volumeKg': return fmt(Math.round(unit === 'lb' ? value * LB_PER_KG : value)) + ' ' + unit
    case 'streak': return t('{0} wk streak', value)
    case 'minutes': return t('{0} min', fmt(value))
    case 'ratio': return fmt(value) + '×'
    default: return fmt(value)
  }
}

/** The lift changes worth a line on a card: compared ones only, biggest move first. */
export const highlights = (row: BoardRow, n: number): (Lift & { pct: number; before: number })[] =>
  (row.lifts || []).filter((l): l is Lift & { pct: number; before: number } => l.pct != null && l.before != null)
    .sort((a, b) => Math.abs(b.pct) - Math.abs(a.pct) || b.sessions - a.sessions).slice(0, n)

/** Everyone's records in one list, newest first. */
export function latestRecords(rows: readonly BoardRow[], limit: number): ({ row: BoardRow } & Record_)[] {
  return rows.flatMap(row => (row.prList || []).map(p => ({ row, ...p })))
    .sort((a, b) => (a.d < b.d ? 1 : a.d > b.d ? -1 : 0)).slice(0, limit)
}

/** Every lift anyone on the board trained in the period, the most trained first: what a lift chart
 *  or a lift challenge can be about. */
export function boardLifts(rows: readonly BoardRow[]): { id: string; row: BoardRow; people: number }[] {
  const seen = new Map<string, { id: string; row: BoardRow; people: number; sessions: number }>()
  for (const row of rows) for (const l of row.lifts || []) {
    const cur = seen.get(l.id)
    if (cur) seen.set(l.id, { ...cur, people: cur.people + 1, sessions: cur.sessions + l.sessions })
    else seen.set(l.id, { id: l.id, row, people: 1, sessions: l.sessions })
  }
  return [...seen.values()].sort((a, b) => b.people - a.people || b.sessions - a.sessions).map(({ id, row, people }) => ({ id, row, people }))
}

export type Side = 'a' | 'b' | null
const sideOf = (a: number | null | undefined, b: number | null | undefined): Side =>
  a == null || b == null || a === b ? null : a > b ? 'a' : 'b'

/** Two people side by side: each number with who leads, and the lifts both trained. */
export function headToHead(a: BoardRow, b: BoardRow) {
  const metrics = (['workouts', 'activeDays', 'volumeKg', 'progress', 'prs', 'streak', 'minutes'] as const)
    .map(m => ({ metric: m, a: a[m], b: b[m], lead: sideOf(a[m], b[m]) }))
  const theirs = new Map((b.lifts || []).map(l => [l.id, l]))
  const lifts = (a.lifts || []).filter(l => theirs.has(l.id)).map(l => {
    const o = theirs.get(l.id) as Lift
    return { id: l.id, a: l, b: o, lead: sideOf(l.now, o.now) }
  })
  const score = { a: metrics.filter(x => x.lead === 'a').length + lifts.filter(x => x.lead === 'a').length,
    b: metrics.filter(x => x.lead === 'b').length + lifts.filter(x => x.lead === 'b').length }
  return { metrics, lifts, score }
}

/** Home's line: my place in the period by workouts, and who is just ahead (or behind) and by how much. */
export function standingOf(rows: readonly BoardRow[]): { rank: number; of: number; ahead: { name: string; by: number } | null; behind: { name: string; by: number } | null } | null {
  const ranked = rankRows(rows, 'workouts')
  const i = ranked.findIndex(r => r.row.me)
  if (i < 0) return null
  const me = ranked[i] as Ranked
  const above = ranked.slice(0, i).reverse().find(r => (r.value ?? 0) > (me.value ?? 0))
  const below = ranked.slice(i + 1).find(r => (r.value ?? 0) < (me.value ?? 0))
  return {
    rank: me.rank, of: ranked.length,
    ahead: above ? { name: above.row.name, by: (above.value ?? 0) - (me.value ?? 0) } : null,
    behind: below ? { name: below.row.name, by: (me.value ?? 0) - (below.value ?? 0) } : null,
  }
}
