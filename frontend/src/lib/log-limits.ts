// Bounds shared by the past-workout parser (lib/log-workout.ts) and the extra-set editor, so a
// value accepted in one is accepted, and rejected, the same way in the other.
export const LOG_LIMITS = { maxKg: 2000, maxReps: 1000, maxSec: 6 * 3600, maxSets: 50, maxExercises: 40, maxDurationMin: 24 * 60, maxCardioMin: 360, maxKmh: 60, maxIncline: 40 }
