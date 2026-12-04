// Productive hypertrophy sets: mechanical tension / stimulating-reps credit per working set.
//
// Proximity to failure drives hypertrophy stimulus:
//   0–2 RIR (RPE 8–10, or taken to failure) → 1.0  (Peak stimulus: 3–5 stimulating reps)
//   3 RIR   (RPE 7)                         → 0.75 (Partial stimulus)
//   4 RIR   (RPE 6)                         → 0.5  (Partial stimulus)
//   5+ RIR  (RPE <= 5) or warm-up           → 0.0  (Sub-threshold / warm-up)
//
// Between 2 and 5 RIR the curve ramps linearly so fractional or Epley-estimated RIR values
// never hit artificial cliffs. Unrated working sets fall back to recovery.js:resolveSetRir
// (logged effort first, Epley-inverse estimate against the 90-day 1RM anchor second). When
// intensity is genuinely unknowable (no anchor yet, bodyweight-only, >12 reps, timed holds),
// a working set is assumed productive (1.0), matching recovery.js:rirWeightFor(null) so the
// hypertrophy view and the fatigue map never contradict each other.
import { EXIDX } from './exercises.js'
import { musclesOf } from './muscles.js'
import { isWarmupRow, dropsOf } from './workout-model.js'
import { rirOf } from './effort.js'
import { resolveSetRir } from './recovery.js'

/**
 * Hypertrophy stimulus credit in [0, 1] for a working set at a given RIR.
 * @param {number|null} rir Reps in reserve, or null when intensity is unknowable.
 * @returns {number}
 */
export function hypertrophyCredit(rir) {
  if (rir == null || !Number.isFinite(rir)) return 1
  if (rir <= 2) return 1
  if (rir <= 4) return Math.round((1 - 0.25 * (rir - 2)) * 1000) / 1000
  if (rir < 5) return Math.round((0.5 * (5 - rir)) * 1000) / 1000
  return 0
}

/**
 * Stimulus zone for UI grouping: 'peak' (0–2 RIR), 'partial' (3–4 RIR),
 * 'low' (5+ RIR), or 'assumed' (intensity unknowable).
 * @param {number|null} rir
 * @returns {'peak'|'partial'|'low'|'assumed'}
 */
export function hypertrophyZone(rir) {
  if (rir == null || !Number.isFinite(rir)) return 'assumed'
  if (rir <= 2.25) return 'peak'
  if (rir <= 4.25) return 'partial'
  return 'low'
}

/**
 * Resolve one completed working set (or drop) to its hypertrophy credit, zone and provenance.
 */
export function resolveHypertrophySet(row, set, entry, workout, anchors, opts = {}) {
  const workoutAnchors = anchors && typeof anchors.get === 'function' ? anchors.get(workout) : anchors
  const resolved = resolveSetRir(row, set, entry, workout, workoutAnchors, opts)
  if (resolved && resolved.rir != null) {
    const rir = resolved.rir
    return {
      credit: hypertrophyCredit(rir),
      zone: hypertrophyZone(rir),
      rir,
      source: resolved.source === 'logged' ? 'logged' : 'estimated',
    }
  }
  return { credit: 1, zone: 'assumed', rir: null, source: 'assumed' }
}

/**
 * Per-muscle productive hypertrophy sets across a list of completed workouts.
 * Uses the same muscle weights as muscles.js (1.0 primary, 0.4 secondary).
 */
export function hypertrophyLoadOfWorkouts(workouts, anchors, opts = {}) {
  const load = {}
  for (const w of workouts || []) {
    for (const e of w?.entries || []) {
      const historical = e.exercise || e
      const source = historical?.muscleWeights ? historical : (EXIDX[e.id] || historical)
      const m = musclesOf(source)
      const slugs = Object.keys(m)
      if (!slugs.length) continue
      let entryCredit = 0
      for (const s of e.sets || []) {
        if (!s?.done || isWarmupRow(s)) continue
        entryCredit += resolveHypertrophySet(s, s, e, w, anchors, opts).credit
        for (const drop of dropsOf(s)) {
          entryCredit += resolveHypertrophySet(drop, s, e, w, anchors, opts).credit
        }
      }
      if (!entryCredit) continue
      for (const slug of slugs) load[slug] = (load[slug] || 0) + m[slug] * entryCredit
    }
  }
  return load
}

/**
 * Aggregate productive sets, stimulus yield and zone counts across workouts.
 */
export function hypertrophySummary(workouts, anchors, opts = {}) {
  let totalSets = 0, productiveSets = 0
  let peak = 0, partial = 0, low = 0, assumed = 0
  let rated = 0, estimated = 0
  const tally = res => {
    totalSets++
    productiveSets += res.credit
    if (res.zone === 'peak') peak++
    else if (res.zone === 'partial') partial++
    else if (res.zone === 'low') low++
    else assumed++
    if (res.source === 'logged') rated++
    else if (res.source === 'estimated') estimated++
  }
  for (const w of workouts || []) {
    for (const e of w?.entries || []) {
      for (const s of e.sets || []) {
        if (!s?.done || isWarmupRow(s)) continue
        tally(resolveHypertrophySet(s, s, e, w, anchors, opts))
        for (const drop of dropsOf(s)) {
          tally(resolveHypertrophySet(drop, s, e, w, anchors, opts))
        }
      }
    }
  }
  const rounded = Math.round(productiveSets * 10) / 10
  return {
    totalSets,
    productiveSets: rounded,
    yieldPct: totalSets > 0 ? productiveSets / totalSets : null,
    peak,
    partial,
    low,
    assumed,
    rated,
    estimated,
  }
}

/** Convenience wrapper for a single finished workout. */
export function workoutHypertrophy(workout, anchors, opts = {}) {
  return hypertrophySummary(workout ? [workout] : [], anchors, opts)
}

/**
 * Live in-session hypertrophy summary from logged RIR/RPE/failure marks.
 */
export function sessionHypertrophy(entries) {
  let totalSets = 0, productiveSets = 0
  let peak = 0, partial = 0, low = 0, assumed = 0, rated = 0
  for (const e of entries || []) {
    for (const s of e.sets || []) {
      if (!s?.done || isWarmupRow(s)) continue
      totalSets++
      const rir = rirOf(s)
      if (rir != null) {
        rated++
        const c = hypertrophyCredit(rir)
        productiveSets += c
        const z = hypertrophyZone(rir)
        if (z === 'peak') peak++
        else if (z === 'partial') partial++
        else low++
      } else {
        assumed++
        productiveSets += 1
      }
    }
  }
  return {
    totalSets,
    productiveSets: Math.round(productiveSets * 10) / 10,
    yieldPct: totalSets > 0 ? productiveSets / totalSets : null,
    peak,
    partial,
    low,
    assumed,
    rated,
  }
}
