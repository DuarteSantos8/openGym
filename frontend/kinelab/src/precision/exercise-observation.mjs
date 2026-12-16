/** Retain completed work while requiring a newly observed start after source loss.
 * No transient pose, start-side, depth baseline or armed repetition is carried on.
 */
export function restartObservedMovement(exercise, previous) {
  const fresh = exercise.createState();
  for (const key of ['reps', 'bestHoldSec', 'totalHoldSec', 'maxElevationDeg']) {
    if (Object.hasOwn(fresh, key) && Number.isFinite(previous?.[key]) && previous[key] >= 0) fresh[key] = previous[key];
  }
  return fresh;
}
