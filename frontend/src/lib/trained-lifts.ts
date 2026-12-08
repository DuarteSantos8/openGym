// The exercises someone may keep off the leaderboard (components/LeaderboardSettings.jsx): the ones
// they trained most, read back from their log, plus any already hidden.
import type { State } from '../types/model.ts'

export const HIDE_LIST_MAX = 40

/** Exercise ids from a profile's log, the most trained first, the hidden ones ahead of them. */
export function trainedLifts(S: Pick<State, 'workouts'> | null | undefined, hidden: readonly string[] = [], max = HIDE_LIST_MAX): string[] {
  const n = new Map<string, number>()
  for (const w of Array.isArray(S?.workouts) ? S.workouts : []) {
    for (const e of Array.isArray(w?.entries) ? w.entries : []) {
      if (e?.id) n.set(String(e.id), (n.get(String(e.id)) || 0) + 1)
    }
  }
  const top = [...n.entries()].sort((a, b) => b[1] - a[1]).slice(0, max).map(([id]) => id)
  return [...new Set([...hidden, ...top])]
}
