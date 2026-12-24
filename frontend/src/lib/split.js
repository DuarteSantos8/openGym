// Which kind of day a set of routines is, for the week strip of the Blocks look
// (kinetic/WeekStrip.jsx): push, pull or legs when more than half of its muscle load sits there,
// otherwise mixed. Read from the muscles the exercises train, never from the routine's name.
import { loadOfRoutine } from './muscles.js'

const SPLIT = {
  push: ['chest', 'front-delts', 'side-delts', 'triceps', 'serratus'],
  pull: ['lats', 'upper-back', 'trapezius', 'rear-delts', 'biceps', 'forearm'],
  legs: ['gluteal', 'quadriceps', 'hamstring', 'adductors', 'hip-flexors', 'calves', 'tibialis'],
}

/** 'push' | 'pull' | 'legs' | 'mixed' for a muscle load (`{ muscle: amount }`). */
export function splitOfLoad(load) {
  const total = Object.values(load || {}).reduce((a, b) => a + (b > 0 ? b : 0), 0)
  if (!(total > 0)) return 'mixed'
  for (const [kind, muscles] of Object.entries(SPLIT))
    if (muscles.reduce((a, m) => a + (load[m] > 0 ? load[m] : 0), 0) > total / 2) return kind
  return 'mixed'
}

export const splitOf = routines => splitOfLoad(loadOfRoutine({ ex: (routines || []).flatMap(r => r?.ex || []) }))
