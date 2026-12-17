import { isBw, isPerSide, modeOf } from './history.ts'
import { isAssisted } from './exercises.ts'
import { isSideSet, isWarmupRow, setType, WEIGHT_ORIGIN_MANUAL } from './workout-model.ts'
import { rirOf } from './effort.ts'
import { normalizeRepRange } from './rep-range.js'
import { isPyramid } from './pyramid.js'
import { ownedDown, ownedWeightsFor } from './dumbbells.ts'

export function progressionRepRange(policy, cfg, stride = 1) {
  if (policy === 'forecast' && !(cfg.repsMin > 0) && !(cfg.reps > 12)) {
    return normalizeRepRange(12, 10, stride)
  }
  return normalizeRepRange(cfg.reps, cfg.repsMin, stride)
}

export function forecastRirOf(cfg) {
  const rir = Number(cfg?.forecastRir)
  return Number.isFinite(rir) ? Math.max(0, Math.min(5, Math.round(rir))) : 0
}

export function usesAdaptiveProgression(entry) {
  const cfg = { ...entry?.target, id: entry?.id }
  return entry?.plan?.policy === 'forecast' && ['first', 'hold', 'up'].includes(entry.plan.kind) &&
    (entry.planned?.sets ?? cfg.sets ?? entry.sets?.length) > 1 &&
    !entry.noProg && !entry.sessionTarget && !entry.deload && modeOf(cfg) === 'reps' &&
    !isBw(cfg) && !isAssisted(cfg) && !isPerSide(cfg) && !cfg.backoff && !cfg.backoffStep && !isPyramid(cfg) &&
    (!cfg.intensifier?.type || cfg.intensifier.type === 'straight')
}

// Only the next planned work set gets a recommendation. Derive it from the current rows so
// fixing an effort rating or undoing a tick also fixes the recommendation.
export function nextAdaptiveSet(S, entry, { stepWeight, maxLoadJumpPct }) {
  if (!usesAdaptiveProgression(entry)) return null
  const cfg = { ...entry.target, id: entry.id }
  const work = entry.sets.map((row, index) => ({ row, index }))
    .filter(({ row }) => !isWarmupRow(row)).slice(0, entry.planned?.sets ?? cfg.sets ?? entry.sets.length)
  const next = work.findIndex(({ row }) => !row.done)
  if (next <= 0 || work.slice(next + 1).some(({ row }) => row.done)) return null
  const { row, index } = work[next]
  const prior = work[next - 1].row
  const earlier = work[next - 2]?.row
  const usable = s => !isSideSet(s) && setType(s) === 'straight' && !s.max && s.w > 0
  if (!usable(row) || !usable(prior) || !(prior.r > 0)) return null
  const rir = rirOf(prior)
  if (!Number.isFinite(rir) || rir < 0) return null

  const { reps: top, repsMin: bottom } = progressionRepRange('forecast', entry.planned || cfg)
  const target = forecastRirOf(cfg)
  const previousRir = earlier && usable(earlier) && earlier.w === prior.w ? rirOf(earlier) : null
  const fading = Number.isFinite(previousRir) && earlier.r > 0 &&
    earlier.r + previousRir > prior.r + rir && rir <= target
  // When same-load performance is slipping, leave one rep of room. This is a conservative
  // adjustment for the next attempt, not an estimate of how much fatigue is left.
  const reps = Math.max(1, Math.min(top, Math.floor(prior.r + rir - target - Number(fading))))
  const weight = prior.weightOrigin === WEIGHT_ORIGIN_MANUAL ? Math.min(row.w, prior.w) : row.w
  const suggestion = { index, weight, reps: row.r, rir }
  if (weight !== prior.w) return suggestion
  if (reps >= bottom) return { ...suggestion, reps }

  const owned = ownedWeightsFor(S, cfg)
  const lighter = owned ? ownedDown(owned, weight) : cfg.inc > 0 ? stepWeight(weight, cfg.inc, -1) : null
  if (lighter > 0 && lighter < weight && (weight - lighter) / weight * 100 <= maxLoadJumpPct) {
    return { ...suggestion, weight: lighter, reps: bottom }
  }
  return { ...suggestion, reps }
}
