// MET values and the body weight a workout is worked out with, for the calories the workout's
// live strip shows (lib/live-tiles.js). Active energy leaves out what the body burns at rest
// anyway, so each MET counts minus the 1 MET of sitting still.
import { bodyweightAt } from './relative-strength.js'

const LB_PER_KG = 2.2046226218

// Compendium of Physical Activities, rounded. Strength sits between "general" (3.5) and
// "vigorous" (6.0): a session with its rests in it, not one long set.
export const MET = {
  strength_training: 5, walking: 3.5, running: 9, biking_stationary: 7, biking: 7.5, elliptical: 5,
  stair_climbing_machine: 9, rowing: 7, jump_rope: 11, hiit: 8, mixed_cardio: 6, yoga: 2.5,
  flexibility: 2.3, other_workout: 4.5,
}

// No weigh-in at all: a grown-up of average weight, so the workout still gets something sane.
export const FALLBACK_KG = 75
// Body weights outside this are typos, not people (bodyKgFor).
export const MIN_BODY_KG = 20
export const MAX_BODY_KG = 400
/**
 * The body weight (kg) a workout is worked out with: the one the workout logged, else the weigh-in
 * nearest its day (any distance, an old one beats a guess), else FALLBACK_KG.
 */
export function bodyKgFor(S, w) {
  const toKg = v => (S?.unit === 'lb' ? v / LB_PER_KG : v)
  // A typo (800 instead of 80, a weight in grams) is no body weight: the next best is taken.
  const sane = v => Number.isFinite(v) && v >= MIN_BODY_KG && v <= MAX_BODY_KG
  const own = toKg(Number(w?.bw))
  if (sane(own)) return own
  const near = toKg(bodyweightAt(S?.bodyweight, Number(w?.start), Infinity))
  return sane(near) ? near : FALLBACK_KG
}
