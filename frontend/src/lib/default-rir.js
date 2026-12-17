import { effortOf } from './history.ts'
import { isWarmupRow, modeForSet } from './workout-model.ts'

// The default is a UI proposal, not a stored rating until the user ticks the row.
export function proposedRir(state, entry, row, set = row) {
  if (state?.defaultRir === false || effortOf(state) !== 'rir' || set?.done ||
      isWarmupRow(row) || modeForSet(row, entry?.target) !== 'reps' || set.rir != null || set.rpe != null) return null
  return 0
}
