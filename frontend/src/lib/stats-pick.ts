// What the Exercise progress card on Stats is showing: the exercise, how it is charted and the
// period. Kept here, not in the screen, so leaving Stats and coming back (the tab bar, or a page
// opened from Stats) finds the same choices. Remembered while the app runs; not persisted, not
// synced and not in the URL, so a restart opens on the default, like the Journal filters.
import { create } from 'zustand'

export interface StatsPick {
  /** The exercise id, null until one is picked (the card then shows its default). */
  id: string | null
  /** The chart mode: 'top', 'e1rm', 'sets', 'effort', 'max' or 'bodyweight'. */
  metric: string
  /** What the Body weight view measures the lift by. */
  basis: 'e1rm' | 'top'
  /** Days back for the chart, 0 for All. */
  range: number
}

const RANGES = [0, 30, 90, 365]
const DEFAULTS: StatsPick = { id: null, metric: 'top', basis: 'e1rm', range: 0 }

export const useStatsPick = create<StatsPick & {
  pick: (patch: Partial<StatsPick>) => void
  reset: () => void
}>(set => ({
  ...DEFAULTS,
  pick: patch => set(s => ({
    id: patch.id === null || typeof patch.id === 'string' ? patch.id : s.id,
    metric: typeof patch.metric === 'string' && patch.metric ? patch.metric : s.metric,
    basis: patch.basis === 'e1rm' || patch.basis === 'top' ? patch.basis : s.basis,
    range: typeof patch.range === 'number' && RANGES.includes(patch.range) ? patch.range : s.range,
  })),
  reset: () => set({ ...DEFAULTS }),
}))
