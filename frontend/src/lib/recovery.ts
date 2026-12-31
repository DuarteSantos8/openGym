import { EXIDX, isAssisted } from './exercises.ts'
import { modeOf, workoutAt } from './history.ts'
import { MUSCLES, musclesOf } from './muscles.ts'
import { isWarmupRow, dropsOf, isSideSet } from './workout-model.ts'
import { estimate1RM, REP_CAP } from './onerm.ts'
import { rirOf, HARD_RIR } from './effort.ts'
import { historyKey } from './gym-split.js'
import type { Entry, Millis, SetRow, Workout } from '../types/model.ts'
import type { Exercise, FatigueEvent, FatigueOpts, MuscleWeights, SetRir } from '../types/library.ts'

// Fatigue stimulus in effective hard sets, not tonnage: hypertrophy dose-response
// tracks sets near failure (~5-30 reps), while tonnage overweights heavy compounds
// (a 250x7 leg press counts ~50x a 5x12 fly for a comparable growth stimulus).
// One full session on a muscle (~8 hard sets, the per-session growth plateau)
// scores 1.0 raw unit; secondary movers count 0.4 via musclesOf weights.
export const FATIGUE_SETS_PER_UNIT = 8
// Cardio is continuous work, not one set per imported row. Keep a 30-minute row at the
// former one-row stimulus as a continuity anchor; duration then scales it linearly. This is
// an estimate for the fatigue map, not a claim that cardio minutes equal lifting sets.
export const CARDIO_MINUTES_PER_SET = 30
// Per-session cap per muscle: beyond ~10-12 sets the growth response plateaus,
// so extra junk volume must not extend the red tail linearly.
export const FATIGUE_MAX_SETS_PER_SESSION = 12
// Computational bound for the stimulus scan, not a semantic cliff: after 30 days
// even a 24h half-life muscle retains below 1e-9 of the stimulus.
export const FATIGUE_SCAN_MS = 30 * 24 * 60 * 60 * 1000
// Capacity anchors and chronic exposure look further back than the stimulus scan:
// a 90-day rolling best still knows the lifter's recent strength, and 28 days of
// exposure is the chronic side of the acute:chronic pair. Sessions older than the
// stimulus scan never emit stimulus themselves - they only inform these two.
export const FATIGUE_RIR_WINDOW_MS = 90 * 24 * 60 * 60 * 1000
export const FATIGUE_ACUTE_WINDOW_MS = 7 * 24 * 60 * 60 * 1000
export const FATIGUE_CHRONIC_WINDOW_MS = 28 * 24 * 60 * 60 * 1000
// A far-from-failure set still moves blood and practices the lift: it costs no less
// than this fraction of a hard set.
export const FATIGUE_RIR_FLOOR_WEIGHT = 0.3
// The acute:chronic gain is clamped: doubling volume at most doubles the scored
// stimulus, halving at most halves it. Maintenance (~1.0) reproduces phase-1 values.
export const FATIGUE_RATIO_MIN = 0.5
export const FATIGUE_RATIO_MAX = 2
// Prior weekly exposure for a muscle never trained in the chronic window: the novice
// anchor. A first session therefore scores amplified (unadapted), a maintained
// veteran scores ~1.0 (adapted) - the repeated-bout effect as arithmetic.
export const FATIGUE_NOVICE_WEEKLY_SETS = 4
// kg assumed for a bodyweight exercise's body mass when neither the workout nor the profile
// carries a bodyweight. Only the RIR estimate reads it (a load against the anchor), so a wrong
// guess shifts loaded and unloaded bodyweight sets together.
export const BODYWEIGHT_REF_LOAD = 75

// Exponential half-life for fatigue stimulus, per muscle. Lower body (heavier
// absolute loads, more damage) recovers slower than upper body: 10RM
// reproducibility data shows squat still down -6.6% at 36h while bench is -3.0%,
// both fully back by 48-72h. Small/core muscles share the fast 24h lane.
const FATIGUE_HL_24H = 24 * 60 * 60 * 1000
const FATIGUE_HL_30H = 30 * 60 * 60 * 1000
const FATIGUE_HL_48H = 48 * 60 * 60 * 1000
const FATIGUE_HL_BY_MUSCLE: Record<string, number> = {
  trapezius: FATIGUE_HL_30H, deltoids: FATIGUE_HL_24H, 'front-delts': FATIGUE_HL_24H, 'side-delts': FATIGUE_HL_24H, 'rear-delts': FATIGUE_HL_24H,
  chest: FATIGUE_HL_30H, lats: FATIGUE_HL_30H, 'upper-back': FATIGUE_HL_30H, serratus: FATIGUE_HL_24H,
  biceps: FATIGUE_HL_24H, triceps: FATIGUE_HL_24H, forearm: FATIGUE_HL_24H,
  abs: FATIGUE_HL_24H, obliques: FATIGUE_HL_24H, 'lower-back': FATIGUE_HL_48H,
  gluteal: FATIGUE_HL_48H, quadriceps: FATIGUE_HL_48H, hamstring: FATIGUE_HL_48H,
  adductors: FATIGUE_HL_48H, 'hip-flexors': FATIGUE_HL_24H,
  calves: FATIGUE_HL_48H, tibialis: FATIGUE_HL_24H,
}

/** Exponential half-life for fatigue stimulus of one muscle. */
export function fatigueHalfLifeOf(slug: string): number {
  return FATIGUE_HL_BY_MUSCLE[slug] || FATIGUE_HL_30H
}

/** Period after training during which retained strength remains at full value. */
export const STRENGTH_FULL_MS = 1209600000

/** Exponential half-life for retained strength after the full-retention period. */
export const STRENGTH_HALF_LIFE_MS = 2419200000

/** Minimum retained-strength value for an untrained or fully detrained muscle. */
export const STRENGTH_FLOOR = 0.5

/**
 * Stable labels for consumer fatigue buckets: values below 0.25 are ready, values from 0.25
 * through 0.5 are recovering, and values above 0.5 are fatigued.
 */
export const FATIGUE_STATES = Object.freeze({
  READY: 'ready',
  RECOVERING: 'recovering',
  FATIGUED: 'fatigued',
})

/**
 * Return exponential decay expressed as a fraction of one half-life.
 *
 * @param {number} ageMs Elapsed age of the stimulus in milliseconds.
 * @param {number} halfLifeMs Duration of one half-life in milliseconds.
 * @returns {number} Remaining fraction, using the exact `0.5 ** (age / halfLife)` formula.
 */
export function halfLifeDecay(ageMs: number, halfLifeMs: number): number {
  return 0.5 ** (ageMs / halfLifeMs)
}

// The v2 data contract has one timestamp per workout, not per set. history.js owns the rule
// (workoutAt) so fatigue, strength, effort.js and Stats all read the same stimulus time: a
// start of 0 is a real timestamp, and a date-only workout is local noon rather than UTC
// midnight, which is the previous day west of Greenwich.
const workoutTimestamp = workoutAt

function emptyMuscleMap(value: number): MuscleWeights {
  return Object.fromEntries(MUSCLES.map(slug => [slug, value]))
}

// Current catalogue metadata stays authoritative. Finished entries retain a nested muscle
// snapshot specifically so deleted custom exercises can still contribute to recovery maps.
function exerciseFor(entry: Entry | null | undefined): Exercise | Entry | null | undefined {
  return EXIDX[entry?.id!] || entry
}

export const LB_TO_KG = 0.45359237

function numeric(value: unknown): number | null {
  if (value === null || value === undefined || value === '' || typeof value === 'boolean') return null
  const n = Number(value)
  return Number.isFinite(n) ? n : null
}

// Unit stamps live on the set, the target, the entry, or the workout; profile unit
// comes through opts. The anchor compares loads across sessions (and mixed-unit
// imports alternate kg/lb rows), so every load is canonicalised to kg first -
// 176 lb must anchor like 80 kg, not like 176 kg.
// Stats reads every set of the whole history through these (estimated effort), so they stay
// plain loops over a fixed key list.
const UNIT_KEYS = ['unit', 'u', 'weightUnit', 'weight_unit', 'loadUnit']
const stamped = (value: unknown) => value !== undefined && value !== null && String(value).trim() !== ''

function unitOf(...records: unknown[]): unknown {
  for (let i = 0; i < records.length; i += 1) {
    const record = records[i]
    if (!record || typeof record !== 'object') continue
    for (let k = 0; k < UNIT_KEYS.length; k += 1) {
      if (stamped((record as Record<string, unknown>)[UNIT_KEYS[k]!])) return (record as Record<string, unknown>)[UNIT_KEYS[k]!]
    }
  }
  return 'kg'
}

function isPounds(unit: unknown): boolean {
  if (unit === 'kg' || unit === undefined || unit === null) return false
  if (unit === 'lb') return true
  return /^(?:lb|lbs|pound|pounds)$/i.test(String(unit).trim())
}

function kgOf(value: unknown, unit: unknown): number {
  const n = numeric(value)
  if (n === null) return 0
  return Math.max(0, n) * (isPounds(unit) ? LB_TO_KG : 1)
}

// A bodyweight value stamped on a workout is the best historical value. When old records do not
// carry one, use the current profile's canonical bodyweight supplied by Stats, then the stable
// fallback. `bodyweightKg` is already canonical; `bodyweight` is accepted for callers that
// provide a display-unit value explicitly.
function bodyweightKgFor(workout: Workout | null | undefined, opts: FatigueOpts = {}, stampedLoadUnit?: unknown): number {
  const stamped = numeric(workout?.bw) ?? numeric(workout?.bodyweight)
  if (stamped !== null) {
    return kgOf(stamped, unitOf(
      { unit: workout?.bwUnit },
      { unit: workout?.bodyweightUnit },
      workout,
      stampedLoadUnit && { unit: stampedLoadUnit },
      opts,
    ))
  }
  const canonical = numeric(opts.bodyweightKg)
  if (canonical !== null) return Math.max(0, canonical)
  const display = numeric(opts.bodyweight)
  if (display !== null) return kgOf(display, opts.bodyweightUnit || opts.unit || opts.profileUnit)
  return BODYWEIGHT_REF_LOAD
}

function bodyweightTarget(entry: Entry | null | undefined): boolean | null {
  const target = entry?.target
  if (target && Object.prototype.hasOwnProperty.call(target, 'bodyweight')) return !!target.bodyweight
  if (entry && Object.prototype.hasOwnProperty.call(entry, 'bodyweight')) return !!entry.bodyweight
  return null
}

function hasUnitStamp(...records: unknown[]): boolean {
  return records.some(record => record && typeof record === 'object'
    && UNIT_KEYS.some(key => Object.prototype.hasOwnProperty.call(record, key) && stamped((record as Record<string, unknown>)[key])))
}

function bodyweightConfigured(ex: Exercise | Entry | null | undefined, entry: Entry | null | undefined, set: SetRow | null | undefined, workout: Workout | null | undefined, opts: FatigueOpts = {}): boolean {
  const configured = bodyweightTarget(entry)
  if (configured !== null) return configured
  // Only a catalogue bodyweight exercise can count body mass by default; nothing below matters
  // for the rest, and Stats asks this for every set in the history.
  if (ex?.eq !== 'body weight') return false
  // Before target.bodyweight was persisted, a positive `w` on a catalogue bodyweight exercise
  // already meant an explicitly entered load. Keep those rows compatible when no body-mass
  // context is available; a stamped workout or a profile bodyweight makes the intended total-load
  // semantics unambiguous even for old entries.
  const added = kgOf(set?.w, unitOf(set, entry?.target, entry, workout, opts))
  const hasBodyweightContext = numeric(workout?.bw) !== null
    || numeric(workout?.bodyweight) !== null
    || numeric(opts.bodyweightKg) !== null
    || numeric(opts.bodyweight) !== null
    || hasUnitStamp(set, entry?.target, entry, workout)
  return ex?.eq === 'body weight' && (added === 0 || hasBodyweightContext)
}

// The load a row actually moved, in kg: its own `w` canonicalised from whatever unit is stamped
// nearest, plus the body mass when the exercise is configured as bodyweight. `row` is the set
// itself, one side of a side set, or a drop; whether the exercise counts body mass is decided by
// the parent set so a drop never flips the semantics of its own row. Without the body mass a
// weighted dip's back-off (+10 kg after +20 kg) would read as RIR 10 against a 20 kg "max".
function loadKgFor(ex: Exercise | Entry | null | undefined, entry: Entry | null | undefined, set: SetRow | null | undefined, workout: Workout | null | undefined, opts: FatigueOpts = {}, row: SetRow | null | undefined = set): number {
  const rowUnit = unitOf(row, set, entry?.target, entry, workout, opts)
  const addedKg = kgOf(row?.w, rowUnit)
  if (!bodyweightConfigured(ex, entry, set, workout, opts)) return addedKg
  const loadUnit = hasUnitStamp(row, set, entry?.target, entry) ? rowUnit : undefined
  return bodyweightKgFor(workout, opts, loadUnit) + addedKg
}

/**
 * How much of a hard set a proximity-to-failure reading is worth. Logged effort
 * (`rir`/`rpe` via effort.js) always wins; otherwise the RIR is estimated against
 * the exercise's 90-day rolling best (see `estimateSetRir`). At or near failure a
 * set counts full, far from it no less than the floor: easy work still moves blood.
 *
 * @param {number|null} rir Reps in reserve, or null when intensity is unknown.
 * @returns {number} Set weight in [0.3, 1].
 */
export function rirWeightFor(rir: number | null | undefined): number {
  if (rir == null) return 1
  if (rir <= HARD_RIR) return 1
  if (rir >= 6) return FATIGUE_RIR_FLOOR_WEIGHT
  return 1 - (1 - FATIGUE_RIR_FLOOR_WEIGHT) * (rir - HARD_RIR) / (6 - HARD_RIR)
}

/**
 * Estimate a set's reps in reserve from a capacity anchor (Epley inverse, both in
 * kg so mixed-unit histories anchor correctly). The anchor is the exercise's recent
 * best 1RM estimate, so `80x8` against a 110 max reads ~RIR 3 while the same set
 * against a 100 max reads failure. Returns null wherever an honest answer is
 * impossible: no anchor, no load, no reps, or above the rep cap (where estimators
 * diverge past 10%).
 *
 * @param {{w?: number, r?: number}} set A completed set with load and reps.
 * @param {number|null} anchorKg Recent best 1RM estimate for the exercise, in kg.
 * @returns {{rir: number, source: 'estimated'}|null} Clamped RIR in [0, 10].
 */
export function estimateSetRir(set: { w?: unknown; r?: unknown; unit?: unknown } | null | undefined, anchorKg: number | null | undefined, unit?: unknown): { rir: number; source: 'estimated' } | null {
  const w = numeric(set?.w)
  const r = numeric(set?.r)
  if (!(anchorKg! > 0) || !(w! > 0) || !(r! >= 1) || r! > REP_CAP) return null
  const wKg = kgOf(w, unit ?? set?.unit)
  if (!(wKg > 0)) return null
  const maxReps = 30 * (anchorKg! / wKg - 1)
  const rir = Math.min(10, Math.max(0, maxReps - r!))
  return { rir, source: 'estimated' }
}

// One session's per-muscle stimulus in quality-weighted effective sets. Every
// completed set counts (warm-ups included: mechanical work is mechanical work, but a
// row flagged as warm-up without a logged effort is far from failure by definition and
// costs the floor weight even when no anchor exists yet to estimate it from);
// drop-set drops count as extra sets; rest-pause `clusters` are NOT extra because
// the row's own set already totals every burst (see applyIntensifierPlan/history.js).
// Cardio rows scale by duration; timed holds still count as one set. Each set is
// scaled by its RIR weight: logged effort first, estimated RIR second, full credit
// when intensity is unknowable (rings, load-less imports). Anchors come
// from the 90-day window ending at this session, never from its future.
function sideFallbackRir(set: SetRow | null | undefined): number | null {
  if (!isSideSet(set)) return null
  if (rirOf(set.sides!.L) != null || rirOf(set.sides!.R) != null) return null
  return rirOf(set)
}

function sessionEffSets(workout: Workout, anchors: Map<string, number> | undefined, opts: FatigueOpts = {}): MuscleWeights {
  const sums = emptyMuscleMap(0)
  const score = (row: SetRow, set: SetRow, entry: Entry, weights: MuscleWeights, requireDone = true, share = 1) => {
    if (requireDone && row?.done !== true) return
    const resolved = resolveSetRir(row, set, entry, workout, anchors, opts)
    const count = resolved?.source !== 'logged' && isWarmupRow(set)
      ? FATIGUE_RIR_FLOOR_WEIGHT
      : rirWeightFor(resolved?.rir)
    const mode = modeOf({ ...(entry?.target || {}), id: entry?.id })
    const minutes = Number(row?.min)
    const durationScale = mode === 'cardio' && Number.isFinite(minutes)
      ? Math.max(0, minutes) / CARDIO_MINUTES_PER_SET
      : 1
    for (const [slug, weight] of Object.entries(weights)) {
      if (Object.prototype.hasOwnProperty.call(MUSCLES_BY_SLUG, slug)) sums[slug]! += share * count * durationScale * weight
    }
  }
  for (const entry of workout?.entries || []) {
    const ex = exerciseFor(entry)
    const weights = musclesOf(ex)
    for (const set of entry.sets || []) {
      if (isSideSet(set)) {
        const fallback = sideFallbackRir(set)
        for (const side of [set.sides!.L, set.sides!.R]) {
          if (side?.done !== true) continue
          const row = fallback != null && rirOf(side) == null ? { ...side, rir: fallback } : side
          score(row as SetRow, set, entry, weights, false, 0.5)
          for (const drop of dropsOf(side)) score(drop as SetRow, set, entry, weights, false, 0.5)
        }
      } else {
        score(set, set, entry, weights)
        // Drop-set drops carry their own load against the same anchor - extra work at
        // a discount, never double-counted. Drops carry no done flag of their own;
        // performed as part of a done set, they count unconditionally.
        if (set?.done === true) for (const drop of dropsOf(set)) score(drop as SetRow, set, entry, weights, false)
      }
    }
  }
  for (const slug of MUSCLES) sums[slug] = Math.min(sums[slug]!, FATIGUE_MAX_SETS_PER_SESSION)
  return sums
}

// Best Epley estimate per exercise inside one session, in kg (body mass included for
// bodyweight work, see loadKgFor). Epley on purpose, not onerm's weighted blend: the RIR
// estimate inverts this same formula, so the set that set the anchor reads RIR 0. Session-local, so a
// 90-day-old import can never reweight today's anchor - only sessions inside the
// anchor window ending at the scored session contribute. Assistance work has no
// 1RM (the load is help received) and stays out, matching onerm.js.
//
// A logged rating calibrates the anchor: done plus left is the set's true rep
// capacity, so the estimate runs on effective reps (a set taken to failure adds
// nothing; an unrated set keeps its raw reps, exactly as before). The inversion
// stays consistent, so the set that set the anchor reads its logged RIR back -
// and an unrated twin of a rated set reads the same RIR. Past the rep cap an
// easy rated set anchors nothing, which is the honest answer (work capacity,
// not strength), matching estimate1RM.
function sessionBests(workout: Workout, opts: FatigueOpts = {}): Map<string, number> {
  const best = new Map<string, number>()
  const consider = (ex: Exercise | Entry | null | undefined, set: SetRow, entry: Entry, exId: string) => {
    const sides = isSideSet(set)
      ? [set.sides!.L, set.sides!.R].filter(s => s?.done === true)
      : (set?.done === true ? [set] : [])
    const fallback = sideFallbackRir(set)
    for (const side of sides) {
      const reps = numeric(side?.r)
      const logged = rirOf(side) ?? fallback
      const effective = reps != null && logged != null ? reps + logged : reps
      const est = estimate1RM(loadKgFor(ex, entry, set, workout, opts, side), effective)
      if (est !== null && (!best.has(exId) || est > best.get(exId)!)) best.set(exId, est)
    }
  }
  for (const entry of workout?.entries || []) {
    if (isAssisted(entry?.id ? { id: entry.id } : entry)) continue
    const ex = exerciseFor(entry)
    for (const set of entry.sets || []) consider(ex, set, entry, entry.id)
  }
  return best
}

/**
 * Capacity anchors per workout: the 90-day rolling best 1RM estimate per exercise,
 * in kg, keyed by the workout object. One chronological pass - later sessions never
 * leak into earlier anchors. Powers both fatigue scoring and estimated-effort stats;
 * unrated histories without any estimable set simply get empty maps (full credit).
 *
 * @param {Array<object>} workouts Workout history.
 * @param {{unit?: string, bodyweightKg?: number}} opts Profile unit for unstamped loads and the
 * profile bodyweight for bodyweight exercises (the same options fatigueOf takes).
 * @returns {Map<object, Map<string, number>>} Workout -> exercise id -> anchor.
 */
export function anchorsByWorkout(workouts: Workout[] | null | undefined, opts: FatigueOpts = {}): Map<Workout, Map<string, number>> {
  const ordered = (workouts || [])
    .map((workout, index) => ({ workout, index, timestamp: workoutTimestamp(workout) }))
    .filter(item => Number.isFinite(item.timestamp))
    .sort((a, b) => a.timestamp - b.timestamp || a.index - b.index)
  const bests = ordered.map(item => sessionBests(item.workout, opts))
  const out = new Map<Workout, Map<string, number>>()
  // Per exercise, the bests of the last 90 days that nothing later has beaten: heaviest first, so
  // the front is the anchor. A best goes in once and out once, where every workout used to add up
  // all the bests of its own 90 days. A workout's map holds the exercises it logged: nobody asks
  // for another one, and a session is scored from its own sets.
  const standing = new Map<string, { at: number; est: number }[]>()
  ordered.forEach((item, i) => {
    // An exercise kept per gym has an anchor at each (lib/gym-split.js): 40 kg on the other gym's
    // light stack is no easy set.
    const keys = new Map((item.workout?.entries || []).filter(e => e?.id).map(e => [e.id, historyKey(opts, item.workout, e)]))
    for (const [id, est] of bests[i]!) {
      const exId = keys.get(id) ?? id
      const list = standing.get(exId) || []
      while (list.length && list[list.length - 1]!.est <= est) list.pop()
      list.push({ at: item.timestamp, est })
      standing.set(exId, list)
    }
    const anchors = new Map<string, number>()
    for (const entry of item.workout?.entries || []) {
      const list = standing.get(keys.get(entry?.id) ?? entry?.id)
      if (!list) continue
      while (list.length && list[0]!.at <= item.timestamp - FATIGUE_RIR_WINDOW_MS) list.shift()
      if (list.length) anchors.set(entry.id, list[0]!.est)
    }
    out.set(item.workout, anchors)
  })
  return out
}

/** The anchors for the last `days` days (0 = the whole log): a set's anchor looks 90 days back from
 *  its own workout, so that much before the period is read too, and a day to spare. */
export function anchorsForWindow(workouts: Workout[], days: number, opts: FatigueOpts = {}): Map<Workout, Map<string, number>> {
  const from = Date.now() - days * 86400000 - FATIGUE_RIR_WINDOW_MS - 86400000
  return anchorsByWorkout(days ? workouts.filter(w => workoutTimestamp(w) > from) : workouts, opts)
}

/**
 * One set's RIR with its provenance: logged effort first, Epley-inverse estimate
 * against the workout's anchors second, null when intensity is unknowable. The same
 * precedence fatigue scoring uses, so stats and the map never disagree about a set.
 */
export function resolveSetRir(row: SetRow | null | undefined, set: SetRow | null | undefined, entry: Entry | null | undefined, workout: Workout | null | undefined, anchors: Map<string, number> | null | undefined, opts: FatigueOpts = {}): SetRir | null {
  if (isSideSet(row)) {
    const fallback = sideFallbackRir(row)
    const results = [row.sides!.L, row.sides!.R]
      .filter(s => s?.done === true)
      .map(side => resolveSetRir(fallback != null && rirOf(side) == null ? { ...side, rir: fallback } : side, set || row, entry, workout, anchors, opts))
      .filter(Boolean)
    if (!results.length) return null
    return results.reduce((hardest, cur) => (cur!.rir < hardest!.rir ? cur : hardest))
  }
  const logged = rirOf(row)
  if (logged != null) return { rir: logged, source: 'logged' }
  const anchor = anchors?.get(entry?.id!)
  if (!(anchor! > 0)) return null
  // Same load rule as the anchor: canonical kg, body mass included for bodyweight work.
  const loadKg = loadKgFor(exerciseFor(entry), entry, set || row, workout, opts, row)
  return estimateSetRir({ w: loadKg, r: row?.r }, anchor, 'kg')
}

// The slow part of fatigueOf, kept from one caller to the next: Home's hint, the session builder and
// Stats ask about the same workouts minutes apart. Used again only while the answer cannot differ:
// the very same workout objects (the store never changes one in place), the same meaning of every
// exercise in them (your own can be edited), the same unit and body weight. `now` is not part of
// it: decay and windows are worked out fresh each time.
interface EffSets { pool: Workout[]; exercises: Map<string, unknown>; unit: unknown[]; sets: MuscleWeights[] }
let lastEffSets: EffSets | null = null

function effSetsOf(pool: Workout[], opts: FatigueOpts): MuscleWeights[] {
  const unit = [opts.unit, opts.profileUnit, opts.bodyweightKg, opts.bodyweight, opts.bodyweightUnit, opts.exGym].map(v => v ?? null)
  const last = lastEffSets
  if (last && last.pool.length === pool.length && last.pool.every((w, i) => w === pool[i])
    && last.unit.every((v, i) => Object.is(v, unit[i]))
    && [...last.exercises].every(([id, ex]) => EXIDX[id] === ex)) return last.sets
  const byWorkout = anchorsByWorkout(pool, opts)
  const sets = pool.map(workout => sessionEffSets(workout, byWorkout.get(workout), opts))
  const exercises = new Map<string, unknown>()
  for (const w of pool) for (const e of w?.entries || []) if (e?.id) exercises.set(e.id, EXIDX[e.id])
  lastEffSets = { pool, exercises, unit, sets }
  return sets
}

// Build normalised stimuli in workout order. Each session is scored from its own
// quality-weighted sets against the fixed full-session unit, multiplied by the
// acute:chronic gain left by strictly earlier exposure: a session that doubles the
// recent weekly rate scores up to twice, a deload down to half, maintenance
// reproduces phase-1 values. Stimuli stay non-negative and every window is
// causal, so rest still never increases fatigue and out-of-scan imports stay
// irrelevant - but deleting a mid-history workout can now re-score later sessions
// through their anchors and gains (adaptation is history-dependent by design).
// Deleting the latest session still never increases anything: earlier windows end
// before it.
function fatigueStimuli(workouts: Workout[] | null | undefined, current: number, opts: FatigueOpts = {}): Record<string, FatigueEvent[]> {
  const scanCutoff = current - FATIGUE_SCAN_MS
  // The pool covers every window a scored session can read: its anchor reaches 90d
  // back from its own timestamp, and the oldest scored session is 30d old, so the
  // pool spans 120d. Narrower would let sessions age out of anchors as `now' advances
  // and fatigue would rise during rest.
  const poolCutoff = current - (FATIGUE_SCAN_MS + FATIGUE_RIR_WINDOW_MS)
  const pool = (workouts || [])
    .map((workout, index) => ({ workout, index, timestamp: workoutTimestamp(workout) }))
    .filter(item => Number.isFinite(item.timestamp) && item.timestamp > poolCutoff)
    .sort((a, b) => a.timestamp - b.timestamp || a.index - b.index)
  const scored = pool.filter(item => item.timestamp > scanCutoff)
  const effSets = effSetsOf(pool.map(item => item.workout), opts)
  const byMuscle: Record<string, FatigueEvent[]> = Object.fromEntries(MUSCLES.map(slug => [slug, []]))

  for (const item of scored) {
    const i = pool.indexOf(item)
    const acute = emptyMuscleMap(0)
    const chronic = emptyMuscleMap(0)
    for (let j = 0; j <= i; j += 1) {
      const age = item.timestamp - pool[j]!.timestamp
      if (age < 0 || age > FATIGUE_CHRONIC_WINDOW_MS) continue
      for (const slug of MUSCLES) {
        if (age <= FATIGUE_ACUTE_WINDOW_MS) acute[slug]! += effSets[j]![slug]!
        chronic[slug]! += effSets[j]![slug]!
      }
    }
    for (const slug of MUSCLES) {
      const stimulus = effSets[i]![slug]!
      if (!(stimulus > 0)) continue
      const gain = Math.min(
        FATIGUE_RATIO_MAX,
        Math.max(
          FATIGUE_RATIO_MIN,
          (acute[slug]! + FATIGUE_NOVICE_WEEKLY_SETS) / (chronic[slug]! / 4 + FATIGUE_NOVICE_WEEKLY_SETS),
        ),
      )
      byMuscle[slug]!.push({ slug, timestamp: item.timestamp, stimulus: stimulus / FATIGUE_SETS_PER_UNIT * gain })
    }
  }
  // Sport outside the gym (lib/activities.js activityStimuli: a run, a football match), already in
  // hard-set equivalents per muscle. No acute:chronic gain (there is no lifting history to adapt
  // against), the same per-session cap as a workout, the same causal window.
  for (const a of opts.activities || []) {
    const ts = Number(a?.timestamp)
    if (!(ts > scanCutoff) || ts > current || !a!.sets) continue
    for (const [slug, v] of Object.entries(a!.sets)) {
      if (!Object.prototype.hasOwnProperty.call(MUSCLES_BY_SLUG, slug) || !(v > 0)) continue
      byMuscle[slug]!.push({ slug, timestamp: ts, stimulus: Math.min(v, FATIGUE_MAX_SETS_PER_SESSION) / FATIGUE_SETS_PER_UNIT })
    }
  }
  return byMuscle
}

const MUSCLES_BY_SLUG = Object.fromEntries(MUSCLES.map(slug => [slug, true]))

function fatigueValue(events: FatigueEvent[], now: number, slug: string): number {
  if (!events.length) return 0
  const halfLife = fatigueHalfLifeOf(slug)
  events.sort((a, b) => a.timestamp - b.timestamp)

  let value = 0
  let lastTimestamp = events[0]!.timestamp
  for (const event of events) {
    value *= halfLifeDecay(event.timestamp - lastTimestamp, halfLife)
    value += event.stimulus
    lastTimestamp = event.timestamp
  }
  value *= halfLifeDecay(Math.max(0, now - lastTimestamp), halfLife)
  // Normalise the accumulated stimulus to a saturating fatigue level: more sets start
  // higher but never pin, and the value fades asymptotically - no window-edge cliff.
  return 1 - Math.exp(-value)
}

/**
 * Calculate current per-muscle fatigue from completed sets in the recent window.
 *
 * Stimulus time is history.js `workoutAt`: `workout.start`, falling back to the workout date
 * `workout.d` read as local noon. Each completed
 * set contributes the exercise's `musclesOf` weights in quality-weighted effective-set units
 * (logged RIR first, Epley-inverse estimate against the 90-day rolling best second, full
 * credit when intensity is unknowable); a full session of ~8 hard sets scores 1.0, scaled by
 * the acute:chronic gain (recent weekly rate vs 28-day exposure, novice prior of 4 sets/week,
 * clamped 0.5-2). The scan is bounded to FATIGUE_SCAN_MS for performance, not semantics.
 * Stimuli accumulate chronologically with a per-muscle half-life (24h arms/small,
 * 30h torso, 48h legs/lower-back), decayed to `now`, and normalised with the saturation curve
 * 1 - exp(-v). Every window is causal, so rest never increases fatigue and out-of-window
 * imports stay irrelevant; deleting the latest session never increases anything, while
 * deleting mid-history may re-score later sessions through their anchors and gains.
 * The result always contains every drawable muscle slug.
 *
 * @param {Array<object>} workouts Workout history with `start`/`d` and entry set arrays.
 * @param {number} now Current time in milliseconds; injected to keep this function deterministic.
 * @param {{unit?: string, bodyweightKg?: number, activities?: Array}} options Profile unit for unstamped loads and the
 * profile bodyweight (kg) for bodyweight exercises; both are supplied at the UI boundary. `activities`
 * is lib/activities.js activityStimuli(S): runs and matches, loading the muscles they use.
 * @returns {Record<string, number>} Fatigue values keyed by every drawable muscle slug.
 */
export function fatigueOf(workouts: Workout[] | null | undefined, now: Millis, opts: FatigueOpts = {}): MuscleWeights {
  const current = Number(now)
  const result = emptyMuscleMap(0)
  if (!Number.isFinite(current)) return result
  const byMuscle = fatigueStimuli(workouts, current, opts)
  for (const slug of MUSCLES) result[slug] = fatigueValue(byMuscle[slug]!, current, slug)
  return result
}

/**
 * Calculate retained per-muscle strength from the latest completed stimulus in all history.
 *
 * A muscle with no completed set starts at the 0.5 floor. After a completed set, strength is
 * 1.0 through 14 days old, then decays toward the floor with a 28-day half-life. Any later
 * completed set becomes the new latest stimulus and resets the 14-day full-retention period.
 * The result always contains every drawable muscle slug.
 *
 * @param {Array<object>} workouts Workout history with `start`/`d` and entry set arrays.
 * @param {number} now Current time in milliseconds; injected to keep this function deterministic.
 * @returns {Record<string, number>} Retained-strength values keyed by every drawable muscle slug.
 */
export function strengthOf(workouts: Workout[] | null | undefined, now: Millis, opts: FatigueOpts = {}): MuscleWeights {
  const current = Number(now)
  const latest: MuscleWeights = Object.fromEntries(MUSCLES.map(slug => [slug, -Infinity]))
  for (const workout of workouts || []) {
    const timestamp = workoutTimestamp(workout)
    if (!Number.isFinite(timestamp)) continue
    for (const entry of workout.entries || []) {
      if (!(entry.sets || []).some(set => set?.done === true && !isWarmupRow(set))) continue
      for (const slug of Object.keys(musclesOf(exerciseFor(entry)))) {
        if (Object.prototype.hasOwnProperty.call(MUSCLES_BY_SLUG, slug) && timestamp > latest[slug]!) {
          latest[slug] = timestamp
        }
      }
    }
  }

  const result = emptyMuscleMap(STRENGTH_FLOOR)
  if (!Number.isFinite(current)) return result
  for (const slug of MUSCLES) {
    const lastTimestamp = latest[slug]!
    if (!Number.isFinite(lastTimestamp)) continue
    const age = current - lastTimestamp
    if (age <= STRENGTH_FULL_MS) {
      result[slug] = 1
    } else {
      result[slug] = Math.max(
        STRENGTH_FLOOR,
        halfLifeDecay(age - STRENGTH_FULL_MS, STRENGTH_HALF_LIFE_MS),
      )
    }
  }
  return result
}

/**
 * List muscles currently above the fatigued threshold.
 *
 * @param {Array<object>} workouts Workout history passed to {@link fatigueOf}.
 * @param {number} now Current time in milliseconds passed to {@link fatigueOf}.
 * @returns {string[]} Muscle slugs whose fatigue value is greater than 0.5, in `MUSCLES`
 * head-to-toe order.
 * @example
 * const avoid = fatiguedMuscles(workouts, now)
 */
export function fatiguedMuscles(workouts: Workout[] | null | undefined, now: Millis, opts: FatigueOpts = {}): string[] {
  return Object.entries(fatigueOf(workouts, now, opts))
    .filter(([, value]) => value > 0.5)
    .map(([slug]) => slug)
}

/**
 * List muscles whose retained strength is below full retention.
 *
 * @param {Array<object>} workouts Workout history passed to {@link strengthOf}.
 * @param {number} now Current time in milliseconds passed to {@link strengthOf}.
 * @returns {string[]} Muscle slugs whose retained strength is less than 1.0, in `MUSCLES`
 * head-to-toe order; never-trained muscles are included at the 0.5 floor.
 * @example
 * const targets = detrainedMuscles(workouts, now)
 */
export function detrainedMuscles(workouts: Workout[] | null | undefined, now: Millis, opts: FatigueOpts = {}): string[] {
  return Object.entries(strengthOf(workouts, now, opts))
    .filter(([, value]) => value < 1)
    .map(([slug]) => slug)
}
