// Focused workout semantics shared by session, history, and strength views.
// Legacy records have no explicit phase or mode, so the defaults preserve main's work/reps shape.

// 'distance' (Reddit, #1011/#1012): carries and sleds, a load over `m` metres per set.
const MODES = ['reps', 'time', 'cardio', 'distance']
const objectOf = value => value && typeof value === 'object' && !Array.isArray(value) ? value : {}

function normalizedPhase(value, fallback = 'work') {
  const token = typeof value === 'string' ? value.trim().toLowerCase() : ''
  if (token === 'warmup' || token === 'warm-up' || token === 'warm_up') return 'warmup'
  if (token === 'work') return 'work'
  return fallback === 'warmup' ? 'warmup' : 'work'
}

/** Resolve a row's phase. An explicit phase wins over the legacy warmup boolean. */
export function phaseForSet(set, fallback = 'work') {
  const source = objectOf(set)
  if (source.phase != null && source.phase !== '') return normalizedPhase(source.phase, fallback)
  return source.warmup === true ? 'warmup' : normalizedPhase(undefined, fallback)
}

export function isWarmupRow(set) {
  return phaseForSet(set) === 'warmup'
}

// A row's shape beyond warm-up/work: 'straight' (default), 'dropset' (a main set followed by
// weight drops logged with no rest) or 'restpause' (an activation set followed by short-rest
// bursts). Both extras ride on the row itself — same card, not a new set in the array — the
// same trick `phase` uses for warm-ups, so the rest of the app can keep reading a row's own
// `w`/`r` and stay correct without knowing this field exists.
export function setType(set) {
  const source = objectOf(set)
  return source.type === 'dropset' || source.type === 'restpause' ? source.type : 'straight'
}
export const isDropSet = set => setType(set) === 'dropset'
export const isRestPauseSet = set => setType(set) === 'restpause'
// A cluster set (1.4.5): one working set cut into mini-sets at the same weight, a short rest
// between them ("3+3+3, 20 s"). It rides on the rest-pause shape, a 'restpause' row whose `r` is
// the total and whose `clusters` are the mini-sets, plus `cluster: true` for its name. So volume,
// records, progression, export, sync and every older reader treat it exactly like the rest-pause
// row they already know; only the labels and the planner tell the two apart.
export const isClusterSet = set => isRestPauseSet(set) && objectOf(set).cluster === true

// A set taken to failure (Discord request, roadmap "a universal AMRAP / to failure flag"). Not a
// third `type`: a drop-set or a rest-pause set can be taken to failure as well, so it is its own
// optional `failure: true` on the row, written only when on. Everything that reads `w`/`r` keeps
// treating the row as the work set it is (volume, records, progression); only effort reads it, as
// RIR 0 when nothing was rated by hand (effort.js rirOf). A warm-up is never one, whatever it
// carries: the phase decides first, the way it does for every other reader.
export const isFailureSet = set => {
  const source = objectOf(set)
  return source.failure === true && !isWarmupRow(source)
}

/** Flip a row's to-failure mark, dropping the key when it goes off so the row is what it was. */
export function toggleFailure(set) {
  const out = { ...objectOf(set) }
  if (out.failure === true) delete out.failure
  else out.failure = true
  return out
}

// Lengthened partials: extra reps in the stretched half of the range, done straight after the
// last full rep of a set taken to failure (no rest in between, so they belong to the same set).
// Stored as `lp: <count>` on the row, written only when above zero. Like drops and clusters they
// ride on the row: `w`/`r` stay the full-ROM work, so volume, records, 1RM and progression
// never see them. Only effort-aware readers (recovery) add them back, each partial rep at
// PARTIAL_REP_WEIGHT of a full one. Never planned - only logged once the set is done.
export const PARTIAL_REP_WEIGHT = 0.2
// A set's partials never add more than one extra set of stimulus, however many are logged.
export const PARTIAL_MAX_EXTRA_SETS = 1

/** Count of lengthened partial reps on a row; 0 for none, warm-ups and anything malformed. */
export function partialsOf(set) {
  const source = objectOf(set)
  // A set rated short of failure has none, whatever the row still carries (an edit, an import or
  // another device can leave `lp` behind): every reader - label, engine, MCP - sees zero.
  if (isWarmupRow(source) || !partialsAllowed(source)) return 0
  const n = Number(source.lp)
  return Number.isInteger(n) && n > 0 ? n : 0
}

/** True when the set is rated short of failure (RIR above 0 or RPE below 10): partials can't follow it. */
export function partialsRefused(set) {
  const s = objectOf(set)
  return (s.rir != null && Number(s.rir) > 0) || (s.rpe != null && Number(s.rpe) < 10)
}

/**
 * Whether partials may be added in the app: the set must already be a failure set - marked F, or
 * rated RIR 0 / RPE 10 - and not rated short of it. (The MCP is the exception: a set logged
 * through it with partials and no rating is taken as one the user forgot to mark, and is marked.)
 */
export function partialsAllowed(set) {
  const s = objectOf(set)
  return !isWarmupRow(s) && !partialsRefused(s) && (isFailureSet(s) || s.rir === 0 || s.rpe === 10)
}

/**
 * Extra effective sets a row's partials are worth: each partial rep counts PARTIAL_REP_WEIGHT of
 * a full rep, expressed against the set's own reps (8 reps + 5 partials = 5 x 0.2 / 8 sets).
 * Timed rows and rows without reps have no rep to compare against and add nothing.
 */
export function partialSetsOf(set) {
  const lp = partialsTotalOf(set)
  const reps = Number(objectOf(set).r)
  if (!lp || !(reps >= 1)) return 0
  return Math.min(PARTIAL_MAX_EXTRA_SETS, (lp * PARTIAL_REP_WEIGHT) / reps)
}

/**
 * Set a row's partial count. Partials only happen after failure, so a positive count also marks
 * the row as taken to failure (unless it was rated RIR 0 / RPE 10 by hand); zero or less drops
 * the key and leaves the failure mark as it is.
 */
export function withPartials(set, count) {
  const out = { ...objectOf(set) }
  const n = Math.floor(Number(count))
  if (!(n > 0) || isWarmupRow(out)) {
    delete out.lp
    return out
  }
  out.lp = n
  const rated = out.rir === 0 || out.rpe === 10
  if (!rated) out.failure = true
  return out
}

/**
 * Run after an edit that can end a set's failure (a rating moved above RIR 0 / below RPE 10, the
 * F mark switched off): partials only follow failure, so they go with it. Returns the row, minus
 * `lp` when it no longer holds, and the same object when nothing changes.
 */
export function settlePartials(set) {
  const row = objectOf(set)
  if (isSideSet(row)) {
    if (!hasStoredPartials(row)) return set
    // Each side that may no longer carry partials gives them up; the other keeps its own.
    let next = row
    for (const side of ['L', 'R']) {
      if (Number(next.sides[side].lp) > 0 && !sidePartialsAllowed(next, side)) next = setSidePartials(next, side, 0)
    }
    return next
  }
  if (!(Number(row.lp) > 0)) return set
  if (partialsAllowed(row)) return set
  const { lp, ...rest } = row
  return rest
}

/** A drop-set's weight drops, oldest first; empty for anything else. */
export function dropsOf(set) {
  const source = objectOf(set)
  return isDropSet(source) && Array.isArray(source.drops) ? source.drops : []
}

/** A rest-pause set's short-rest bursts, oldest first; empty for anything else. */
export function clustersOf(set) {
  const source = objectOf(set)
  return isRestPauseSet(source) && Array.isArray(source.clusters) ? source.clusters : []
}

/**
 * Weight x reps from a drop-set's drops, on top of its own main set. The 1RM estimate and the
 * progression engine deliberately read only a row's own `w`/`r` (the heaviest effort), so this
 * is the one place a drop-set's extra volume gets added back in for totals.
 *
 * A rest-pause row is different: its own `r` IS the total (every burst's reps included), and
 * `clusters` is only how that total breaks down — not extra volume on top of it. Adding
 * `clustersOf(set)` here as well would double-count the same reps twice.
 */
export function extraVolumeOf(set) {
  const source = objectOf(set)
  // A per-side set carries its drops on each side (issue #60), so the extra volume is the sum of
  // both sides' drops — the row itself has no `drops`. dropsOf reads a side's own {type,drops}.
  if (isSideSet(source)) {
    return [source.sides.L, source.sides.R].reduce(
      (v, side) => v + dropsOf(side).reduce((n, d) => n + (Number(d?.w) || 0) * (Number(d?.r) || 0), 0), 0)
  }
  const drops = dropsOf(source)
  return drops.reduce((v, d) => v + (Number(d?.w) || 0) * (Number(d?.r) || 0), 0)
}

/** Append a weight drop to a row, marking it a drop-set. */
export function addDrop(set, drop) {
  const prev = Array.isArray(objectOf(set).drops) ? objectOf(set).drops : []
  return { ...objectOf(set), type: 'dropset', drops: [...prev, { w: Number(drop?.w) || 0, r: Number(drop?.r) || 0 }] }
}

/** Append a short-rest burst to a row, marking it a rest-pause set. */
export function addCluster(set, cluster) {
  const prev = Array.isArray(objectOf(set).clusters) ? objectOf(set).clusters : []
  return { ...objectOf(set), type: 'restpause', clusters: [...prev, { r: Number(cluster?.r) || 0, restSec: Number(cluster?.restSec) || 0 }] }
}

/** Remove one drop by index. Clearing the last one reverts the row to a straight set. */
export function removeDropAt(set, i) {
  const drops = (objectOf(set).drops || []).filter((_, idx) => idx !== i)
  return drops.length ? { ...objectOf(set), drops } : { ...objectOf(set), type: 'straight', drops }
}

/** Remove one burst by index. Clearing the last one reverts the row to a straight set. */
export function removeClusterAt(set, i) {
  const clusters = (objectOf(set).clusters || []).filter((_, idx) => idx !== i)
  if (clusters.length) return { ...objectOf(set), clusters }
  const { cluster, ...rest } = objectOf(set)
  return { ...rest, type: 'straight', clusters }
}

/** Patch one drop's fields in place (weight/reps steppers edit an existing drop). */
export function setDropAt(set, i, patch) {
  const drops = (objectOf(set).drops || []).slice()
  if (!drops[i]) return set
  drops[i] = { ...drops[i], ...patch }
  return { ...objectOf(set), drops }
}

/** Patch one burst's fields in place (a reps stepper edits an existing burst). */
export function setClusterAt(set, i, patch) {
  const clusters = (objectOf(set).clusters || []).slice()
  if (!clusters[i]) return set
  clusters[i] = { ...clusters[i], ...patch }
  return { ...objectOf(set), clusters }
}

/**
 * Suggested weight for the next drop: pct% lighter than the previous weight, on a weight you can
 * actually load. `grid` is the exercise's weight step (5 → 80 kg, not 80.5) or a function that
 * snaps a weight onto the plates you own (lib/plates.js dropGrid); without one it rounds to .5,
 * the way it always did. A drop never comes out at or above the weight it drops from.
 */
export function nextDropWeight(prevWeight, pct = 20, grid) {
  const p = Math.min(90, Math.max(1, Number(pct) || 20))
  const prev = Math.max(0, Number(prevWeight) || 0)
  const raw = prev * (1 - p / 100)
  const tidy = w => Math.round(w * 1000) / 1000
  if (typeof grid === 'function') {
    const w = Number(grid(raw))
    if (Number.isFinite(w) && w >= 0) return tidy(w)
  } else if (Number(grid) > 0) {
    const step = Number(grid)
    let w = Math.round(raw / step) * step
    if (prev > 0 && w >= prev) w = prev - step
    return tidy(Math.max(0, w))
  }
  return Math.round(raw * 2) / 2
}

/** Suggested reps for the next rest-pause burst: roughly half the previous rep count. */
export function nextBurstReps(prevReps) {
  return Math.max(1, Math.round((Number(prevReps) || 0) / 2))
}

/**
 * Split a rest-pause total (the extra reps you want past the activation set) into a descending,
 * roughly-halving sequence of bursts that adds back up to it — e.g. 12 -> [6, 3, 2, 1]. This is
 * what a planned rest-pause exercise configures directly, rather than a burst count picked by
 * hand: you say how many reps you want out of the whole rest-pause portion, not how many rests.
 */
/**
 * A cluster set's mini-sets: `total` reps cut into chunks of `size`. 9 by 3 is [3, 3, 3]. A
 * remainder of at least half a chunk is a mini-set of its own (11 by 3 is [3, 3, 3, 2]); a smaller
 * one goes onto the last chunk, since a lone single is not a mini-set anyone does (10 by 3 is
 * [3, 3, 4]).
 */
export function splitClusterReps(total, size) {
  const n = Math.max(0, Math.round(Number(total) || 0))
  const k = Math.max(1, Math.round(Number(size) || 1))
  if (!n) return []
  const out = Array(Math.floor(n / k)).fill(k)
  const rest = n - out.length * k
  if (rest) { if (out.length && rest < k / 2) out[out.length - 1] += rest; else out.push(rest) }
  return out.length ? out : [n]
}

export function splitBurstReps(total) {
  const bursts = []
  let remaining = Math.max(0, Math.round(Number(total) || 0))
  while (remaining > 0) {
    const burst = Math.min(remaining, nextBurstReps(remaining))
    bursts.push(burst)
    remaining -= burst
  }
  return bursts
}

// --- one-sided (unilateral) sets (issue #60) -------------------------------------------------
//
// A unilateral exercise (cfg.side, see history.js isPerSide) is trained one limb at a time, and
// asymmetries are the whole point of tracking it — a stronger right that carries a weaker left is
// exactly what a single combined row hides. So a per-side row logs each side on its own: weight,
// reps, effort and its own done tick, held in `sides: { L, R }`.
//
// The row keeps a scalar summary for existing consumers. These fields cannot reconstruct
// asymmetric loads: volume and edits must read the individual sides instead.
//   r     = L.r + R.r   (the both-sides total, exactly what those readers expect of a per-side set)
//   w     = max(L.w, R.w)  (the heavier side; the two are usually equal)
//   done  = L.done && R.done  (a set counts done only once both sides are)
//   effort= the harder side's rating (lower RIR / higher RPE), for the history tail only
// `syncSideAggregate` recomputes those scalars from `sides` after any per-side edit.
export function isSideSet(set) {
  const s = objectOf(set)
  return !!(s.sides && typeof s.sides === 'object' && s.sides.L && s.sides.R)
}

// A load explicitly changed by the user is protected from a later cascade. Missing provenance
// means the row was inherited from the preceding load, including rows written before this field
// existed. The marker is deliberately tiny and preserved on a side through aggregate resync.
export const WEIGHT_ORIGIN_MANUAL = 'manual'

// A warm-up you set up yourself (#525): its load, reps or length typed or stepped, or the row
// added by hand. "Planned sessions start from: Your last session" carries only these rows; a
// rung the ramp made stays automatic and is built again for the next session's work weight.
// Effort and ticks are not setup, so they leave the mark alone. Work rows never get it.
export const WARMUP_SETUP_FIELDS = ['w', 'r', 'sec', 'min', 'speed', 'incline', 'level']
export function markWarmupEdited(row, field) {
  if (!isWarmupRow(row) || (field != null && !WARMUP_SETUP_FIELDS.includes(field))) return row
  return row.edited ? row : { ...row, edited: true }
}

/** Includes a completed limb even when its partner is still unchecked. */
export const hasCompletedWork = set => isSideSet(set)
  ? set.sides.L.done === true || set.sides.R.done === true
  : set?.done === true

/**
 * The volume the partials of a done set are worth when the profile counts them: load x partial
 * reps x PARTIAL_REP_WEIGHT, the same fifth of a rep the recovery engine uses. 0 for a set that
 * is not done, a warm-up, or a set not allowed partials (partialsOf). A per-side set adds each side's own partials.
 */
export function partialVolumeOf(set) {
  if (isSideSet(set)) return sidePartialVolumeOf(set, 'L') + sidePartialVolumeOf(set, 'R')
  if (!set?.done) return 0
  return partialLoadOf(set) * partialsOf(set) * PARTIAL_REP_WEIGHT
}

// The load the partials are counted at. They follow the set's last full rep, so after drops that
// is the last drop's weight (the lowest one reached); without drops, the set's own weight.
export function partialLoadOf(set) {
  const drops = dropsOf(set)
  return drops.length ? Number(drops[drops.length - 1].w) || 0 : Number(objectOf(set).w) || 0
}

// --- per-side partials ------------------------------------------------------------------------
//
// A per-side row keeps its partials on the side they were done on (`sides.L.lp`, `sides.R.lp`),
// since each limb can fail at a different count. They follow failure exactly as a straight row's
// do: the row is taken to failure, or that side was rated RIR 0 / RPE 10, and the side is not
// rated short of it.
export function sidePartialsAllowed(row, side) {
  const base = objectOf(row)
  if (!isSideSet(base) || isWarmupRow(base) || (side !== 'L' && side !== 'R')) return false
  const sd = sideOf(base.sides[side])
  return !partialsRefused(sd) && (isFailureSet(base) || sd.rir === 0 || sd.rpe === 10)
}
/** Partial reps logged on one side of a per-side row; 0 when that side may not carry them. */
export function sidePartialsOf(row, side) {
  if (!sidePartialsAllowed(row, side)) return 0
  const n = Number(sideOf(objectOf(row).sides[side]).lp)
  return Number.isInteger(n) && n > 0 ? n : 0
}
/** Partial reps on a row, both sides of a per-side row added up; otherwise partialsOf. */
export function partialsTotalOf(row) {
  return isSideSet(row) ? sidePartialsOf(row, 'L') + sidePartialsOf(row, 'R') : partialsOf(row)
}
/** Whether a row holds any logged partials, allowed or not: what an edit has to settle. */
export function hasStoredPartials(row) {
  const s = objectOf(row)
  return isSideSet(s) ? Number(s.sides.L.lp) > 0 || Number(s.sides.R.lp) > 0 : Number(s.lp) > 0
}
/**
 * Whether an edit took stored partials off a row: any limb (or the row itself) that held some
 * before and holds none after. A side losing its count counts even when the other side keeps its own.
 */
export function partialsLost(before, after) {
  const was = objectOf(before), now = objectOf(after)
  if (isSideSet(was)) {
    return ['L', 'R'].some(k => Number(was.sides[k]?.lp) > 0 && !(Number(now.sides?.[k]?.lp) > 0))
  }
  return Number(was.lp) > 0 && !(Number(now.lp) > 0)
}
/** Sets one side's partial count (0 or less clears it). Like withPartials, the row is not marked. */
export function setSidePartials(row, side, count) {
  const n = Math.floor(Number(count))
  return patchSide(row, side, sd => {
    const { lp, ...rest } = sd
    return n > 0 ? { ...rest, lp: n } : rest
  })
}
// A side's partials count at its own load, once that side is done.
export function sidePartialVolumeOf(row, side) {
  const sd = objectOf(objectOf(row).sides?.[side])
  if (sd.done !== true) return 0
  return partialLoadOf(sd) * sidePartialsOf(row, side) * PARTIAL_REP_WEIGHT
}

/** Actual completed load x reps; the scalar maximum weight is only a summary. `partials` adds
 *  the set's lengthened partials at PARTIAL_REP_WEIGHT of a rep (Settings → Units), off by default. */
export function completedVolumeOf(set, { partials = false } = {}) {
  if (isSideSet(set)) return completedVolumeOf(set.sides.L) + completedVolumeOf(set.sides.R)
    + (partials ? sidePartialVolumeOf(set, 'L') + sidePartialVolumeOf(set, 'R') : 0)
  if (!set?.done) return 0
  return (Number(set.w) || 0) * (Number(set.r) || 0) + extraVolumeOf(set) + (partials ? partialVolumeOf(set) : 0)
}

const sideOf = value => {
  const v = objectOf(value)
  const out = { w: Number(v.w) || 0, r: Number(v.r) || 0, done: v.done === true }
  if (v.rir != null) out.rir = v.rir
  if (v.rpe != null) out.rpe = v.rpe
  // Lengthened partials are per limb: each side can fail at a different count (see sidePartialsOf).
  if (Number.isInteger(Number(v.lp)) && Number(v.lp) > 0) out.lp = Number(v.lp)
  if (v.weightOrigin === WEIGHT_ORIGIN_MANUAL) out.weightOrigin = WEIGHT_ORIGIN_MANUAL
  // A side can carry its own intensifier (issue #60): drop-sets and rest-pause bursts are logged
  // per limb, exactly like the main set, so the same {type, drops, clusters} shape rides on the
  // side. Reuses the row-level helpers below (addDrop/dropsOf/…), which read this very shape.
  if (v.type === 'dropset' || v.type === 'restpause') out.type = v.type
  if (v.cluster === true && v.type === 'restpause') out.cluster = true
  if (v.act === true && v.type === 'restpause') out.act = true
  if (Array.isArray(v.drops)) out.drops = v.drops
  if (Array.isArray(v.clusters)) out.clusters = v.clusters
  return out
}

// Build a per-side row from a plain row: each side starts as half the row's total reps (a unilateral
// target is always even, so the split is whole) at the same weight, carrying nothing done yet.
export function makeSideSet(row = {}) {
  const base = objectOf(row)
  const half = Math.round((Number(base.r) || 0) / 2)
  const w = Number(base.w) || 0
  const side = () => ({ w, r: half, done: false })
  const next = { ...base, sides: { L: side(), R: side() } }
  // effort/done/reps on the parent become derived — drop any straight-set leftovers so the row
  // carries one source of truth, then recompute the aggregate.
  delete next.rir; delete next.rpe
  return syncSideAggregate(next)
}

// Recompute the row's scalar mirror from its two sides. No-op (returns a shallow copy) for a row
// that is not per-side, so callers can pipe every edit through it unconditionally.
export function syncSideAggregate(row) {
  const base = objectOf(row)
  if (!isSideSet(base)) return { ...base }
  const L = sideOf(base.sides.L)
  const R = sideOf(base.sides.R)
  const out = { ...base, sides: { L, R }, r: L.r + R.r, w: Math.max(L.w, R.w), done: L.done && R.done }
  // The row's effort tail shows the harder side: fewer reps in reserve (lower RIR) or a higher RPE.
  // Only one scale is ever in play, matching how a straight row carries rir XOR rpe.
  delete out.rir; delete out.rpe
  const rirs = [L.rir, R.rir].filter(v => v != null)
  const rpes = [L.rpe, R.rpe].filter(v => v != null)
  if (rirs.length) out.rir = Math.min(...rirs)
  else if (rpes.length) out.rpe = Math.max(...rpes)
  // Drops/clusters live on the sides now, so the row itself never carries them — only the shared
  // `type` so isDropSet/isRestPauseSet still classify the set. extraVolumeOf reads the sides.
  delete out.drops; delete out.clusters; delete out.type
  const sideType = setType(L) !== 'straight' ? setType(L) : setType(R)
  if (sideType !== 'straight') out.type = sideType
  return out
}

// Patch one field on one side ('L'|'R'), returning a new row with the aggregate resynced. A null
// value clears an optional field (effort), mirroring how a straight row drops the key.
export function setSideField(row, side, field, value) {
  const base = objectOf(row)
  if (!isSideSet(base) || (side !== 'L' && side !== 'R')) return { ...base }
  const cur = { ...sideOf(base.sides[side]) }
  if (value == null && (field === 'rir' || field === 'rpe')) delete cur[field]
  else cur[field] = value
  // A side is rated on one scale: writing one clears the other, so a switch from RIR to RPE (or
  // back) cannot leave the old rating behind to contradict the new one.
  if (value != null && field === 'rir') delete cur.rpe
  else if (value != null && field === 'rpe') delete cur.rir
  // A rating that ends the failure ends that side's partials with it (settlePartials).
  return settlePartials(syncSideAggregate({ ...base, sides: { ...base.sides, [side]: cur } }))
}

// Flip one side's done tick, resyncing the row's own done (true only when both sides are).
export function toggleSide(row, side) {
  const base = objectOf(row)
  if (!isSideSet(base) || (side !== 'L' && side !== 'R')) return { ...base }
  const cur = { ...sideOf(base.sides[side]), done: !sideOf(base.sides[side]).done }
  return syncSideAggregate({ ...base, sides: { ...base.sides, [side]: cur } })
}

// --- per-side intensifiers (drop-sets / rest-pause) --------------------------------------------
//
// On a unilateral set the intensifier is logged per limb too. The structure stays symmetric —
// both sides always carry the same number of drops/bursts — while each side's weights and reps
// are edited independently, mirroring how the main set works. These reuse the side-agnostic
// helpers above (addDrop/dropsOf/setDropAt/…) on each side object, then resync the aggregate.

// Apply an editing fn to a single side and resync (used to edit one side's drop/burst).
function patchSide(row, side, fn) {
  const base = objectOf(row)
  if (!isSideSet(base) || (side !== 'L' && side !== 'R')) return { ...base }
  return syncSideAggregate({ ...base, sides: { ...base.sides, [side]: fn(sideOf(base.sides[side])) } })
}
// Apply an editing fn to both sides and resync (used to add/remove a drop/burst symmetrically).
function patchBothSides(row, fn) {
  const base = objectOf(row)
  if (!isSideSet(base)) return { ...base }
  return syncSideAggregate({ ...base, sides: { L: fn(sideOf(base.sides.L), 'L'), R: fn(sideOf(base.sides.R), 'R') } })
}

// Append a drop to both sides, each seeded from its own side's weight (pct lighter) and reps.
// `grid` as nextDropWeight's.
export function addSideDrop(row, pct, grid) {
  return patchBothSides(row, side => {
    const drops = dropsOf(side)
    const base = drops.length ? drops[drops.length - 1].w : (side.w || 0)
    return addDrop(side, { w: nextDropWeight(base, pct, grid), r: side.r })
  })
}
export function removeSideDropAt(row, i) {
  return patchBothSides(row, side => removeDropAt(side, i))
}
export function setSideDropAt(row, side, i, patch) {
  return patchSide(row, side, sd => setDropAt(sd, i, patch))
}

// Append a rest-pause burst to both sides, each seeded from its own side's rep count. The side's
// own `r` grows by the added burst, mirroring the non-per-side rule that a rest-pause row's `r`
// is the running total across its bursts.
export function addSideCluster(row, restSec) {
  return patchBothSides(row, side => {
    const clusters = clustersOf(side)
    const base = clusters.length ? clusters[clusters.length - 1].r : (side.r || 0)
    const added = nextBurstReps(base)
    return { ...addCluster(side, { r: added, restSec }), r: (side.r || 0) + added }
  })
}
export function removeSideClusterAt(row, i) {
  return patchBothSides(row, side => {
    const removed = clustersOf(side)[i]?.r || 0
    return { ...removeClusterAt(side, i), r: Math.max(0, (side.r || 0) - removed) }
  })
}
export function setSideClusterAt(row, side, i, r) {
  return patchSide(row, side, sd => {
    const delta = (Number(r) || 0) - (clustersOf(sd)[i]?.r || 0)
    return { ...setClusterAt(sd, i, { r }), r: Math.max(0, (sd.r || 0) + delta) }
  })
}

export function normalizeMode(value, fallback = 'reps') {
  const token = typeof value === 'string' ? value.trim().toLowerCase() : ''
  if (MODES.includes(token)) return token
  return MODES.includes(fallback) ? fallback : 'reps'
}

function modeFromUnit(value) {
  const token = typeof value === 'string' ? value.trim().toLowerCase() : ''
  if (['rep', 'reps', 'repetition', 'repetitions'].includes(token)) return 'reps'
  if (['sec', 'secs', 'second', 'seconds'].includes(token)) return 'time'
  if (['min', 'mins', 'minute', 'minutes'].includes(token)) return 'cardio'
  return null
}

function explicitMode(source) {
  const value = objectOf(source).mode
  const token = typeof value === 'string' ? value.trim().toLowerCase() : ''
  return MODES.includes(token) ? token : modeFromUnit(objectOf(source).unit)
}

function inferredMode(source) {
  const value = objectOf(source)
  const explicit = explicitMode(value)
  if (explicit) return explicit
  if (String(value.mode || '').trim().toLowerCase() === 'amrap') return 'reps'
  if (value.min != null || value.speed != null) return 'cardio'
  if (value.sec != null || value.seconds != null || value.durationSec != null) return 'time'
  if (value.m != null && value.r == null) return 'distance'
  if (value.r != null || value.reps != null || value.actualReps != null) return 'reps'
  return null
}

/** Resolve one row's mode: explicit row, parent target, then legacy result fields. */
export function modeForSet(set, target = {}) {
  return explicitMode(set) || inferredMode(target) || inferredMode(set) || 'reps'
}

/** Resolve a single mode for an entry; mixed work-row modes intentionally return null. */
export function modeForEntry(entry, fallback = null) {
  const source = objectOf(entry)
  const target = objectOf(source.target || source)
  const sets = Array.isArray(source.sets) ? source.sets : []
  const work = sets.filter(set => !isWarmupRow(set))
  const observed = work.length ? work : sets
  const modes = [...new Set(observed.map(set => modeForSet(set, target)))]
  if (modes.length > 1) return null
  if (modes.length === 1) return modes[0]
  const targetMode = inferredMode(target)
  if (targetMode) return targetMode
  return fallback == null ? modeForSet(source, target) : normalizeMode(fallback)
}
