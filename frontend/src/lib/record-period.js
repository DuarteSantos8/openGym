import { gymSplitView } from './gym-split.js'

// A stored `recordSince` (the retired records cutoff, #50) may still sit in older profiles. It is
// ignored: records are read from the whole history, split per gym (#68), nothing else.

/**
 * The history the records are read from (trophies, PRs, 1RM, the PR table). Without `exId`: the
 * state as it is. With `exId` (#68): the gym split of that exercise, as seen from `place`
 * (`{ gym, brand }`, default: where it is done now). An exercise that is not split reads the
 * same as without it.
 */
export function recordHistory(S, exId, place) {
  return exId == null ? S : gymSplitView(S, exId, place)
}
