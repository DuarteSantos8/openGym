// Warm-ups that build themselves (#156) and warm-ups you keep in a routine (#525).
//
// Three places decide an exercise's warm-up block, the most specific first:
//
//   cfg.warmup        the routine slot's own choice: 'auto' (the generator below), 'own' (the
//                     rows in cfg.warmupRows) or 'none'. Written only when chosen.
//   cfg.warmupSets    the older "number of ramp sets" (history.js buildSets halves the gap per
//                     set). A slot that has one keeps it exactly as before.
//   S.warmupAuto      Settings → Workout: 'off' (the default, nothing changes), 'compounds' or
//                     'all'. What every slot without a choice of its own follows.
//   S.warmupRamp      Settings → Workout → Your warm-up ramp (#1423): rows like a slot's own,
//                     used wherever Auto would build the block, and the start of "My own".
//                     Absent means the built-in ramp below.
//
// The generator ramps by load, the way a coach would write it on a whiteboard: a heavy squat gets
// the bar for ten and three climbing sets, a medium press two, a light curl one, a 6 kg raise
// none, and a pull-up none until you hang weight on it. Every rung is rounded DOWN to something
// the active gym can actually load (its plates, its dumbbells, the machine's stack, else the
// exercise's step: plates.js dropGrid), never under the bar and never as heavy as the work set.
//
// A generated row remembers the rung it came from (`wp` percent, `wb` the bare bar), so when the
// work weight moves the open rungs move with it (history.js rerampWarmups) and a block saved as
// your own scales with your progress instead of freezing at the day you saved it. A row of your
// own can be a fixed weight instead (`wf`, in the profile's unit like the slot's `weight`): a
// machine whose stack has 80 but not 85 keeps its 80 when the work set climbs. It carries the share
// it came to as `wp` too, which is all an app from before fixed weights reads.
import { isOn } from './modules.js'
import { modeOf, isBw, isPerSide } from './history.js'
import { isWarmupRow, makeSideSet, WEIGHT_ORIGIN_MANUAL } from './workout-model.js'
import { exerciseOf, isAssisted } from './exercises.js'
import { rungWeight, fixedWeight, isFixedRow } from './warmup-snap.js'
import { isoRun } from './bidi.js'
import { fmtNum } from './format.js'

export const WARMUP_AUTO = ['off', 'compounds', 'all']
export const WARMUP_MODES = ['auto', 'own', 'none']
/** The most rows a block of your own may hold, the same ceiling as the ramp-set stepper. */
export const MAX_OWN_WARMUPS = 5
export const OWN_PCT_MIN = 5
export const OWN_PCT_MAX = 95
export const OWN_REPS_MAX = 30

const LB_KG = 0.45359237

/** Settings → Workout → Warm-ups, read safely: anything unknown is off. */
// Settings → Modules: Plates and warm-ups off is no generated warm-ups (the planned ones stay).
export const warmupAutoOf = S => (!isOn(S, 'plates') ? 'off' : S?.warmupAuto === 'compounds' || S?.warmupAuto === 'all' ? S.warmupAuto : 'off')

/** The slot's own choice, or null when it follows the setting. */
export const warmupModeOf = cfg => (WARMUP_MODES.includes(cfg?.warmup) ? cfg.warmup : null)

// Lifts that move several joints under load. Read off the name, because the catalogue has no
// such field; the isolation words win, so a "leg extension" or a "calf press" is not a squat.
const COMPOUND = /squat|deadlift|\bpress\b|\brow\b|rowing|pull-?up|chin-?up|\bdips?\b|lunge|clean|snatch|jerk|thrust|good ?morning|step-?up|push-?up|leg press|hack|rack pull|pulldown|pull-down|swing|carry|floor press|landmine/i
const ISOLATION = /curl|extension|raise|\bfly\b|flye|kickback|shrug|calf|crunch|pullover|pushdown|push-down|face pull|wrist|adduct|abduct|lateral|stretch|twist|\bsit-?up/i
const SOFT_CATS = new Set(['stretching', 'mobility', 'yoga', 'pilates', 'cardio', 'rehab'])

/** Whether an exercise is a compound lift, for "Auto for compounds". */
export function isCompoundEx(idOrCfg) {
  const ex = exerciseOf(typeof idOrCfg === 'string' ? idOrCfg : idOrCfg?.id)
  if (!ex) return false
  if (SOFT_CATS.has(ex.cat) || ex.bp === 'cardio') return false
  const n = String(ex.n || '')
  return COMPOUND.test(n) && !ISOLATION.test(n)
}

const clampInt = (v, lo, hi) => {
  const n = Math.round(Number(v))
  return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : null
}

const clampPct = wp => Math.min(OWN_PCT_MAX, Math.max(OWN_PCT_MIN, Math.round(wp)))
export { fixedWeight }

/**
 * One saved row, cleaned: `{ wb: true, r }` for the bare bar, `{ wf, wp?, r }` for a fixed weight
 * (with the share an older app falls back to), else `{ wp, r }`. Null for junk.
 */
export function cleanOwnRow(row) {
  if (!row || typeof row !== 'object') return null
  const r = clampInt(row.r, 1, OWN_REPS_MAX)
  if (r == null) return null
  if (row.wb === true) return { wb: true, r }
  const wp = Number(row.wp)
  const wf = fixedWeight(row.wf)
  if (Number.isFinite(wf) && wf > 0) return { wf: Math.round(wf * 10000) / 10000, ...(Number.isFinite(wp) && wp > 0 ? { wp: clampPct(wp) } : {}), r }
  if (!Number.isFinite(wp)) return null
  // 0 is the body alone on a weighted bodyweight lift; anything else sits in the usual range.
  if (wp === 0) return { wp: 0, r }
  return { wp: clampPct(wp), r }
}

/** A slot's saved block, cleaned and in order. */
export const ownRowsOf = cfg => (Array.isArray(cfg?.warmupRows) ? cfg.warmupRows : [])
  .map(cleanOwnRow).filter(Boolean).slice(0, MAX_OWN_WARMUPS)

/** Your own ramp from Settings (#1423), cleaned; [] for the built-in one. */
export const rampOf = S => ownRowsOf({ warmupRows: S?.warmupRamp })

// Auto, with your ramp in place of the built-in one when you set one. An assistance machine keeps
// the built-in answer (none): a share of the help is not a lighter set.
const autoSource = (S, cfg) => {
  const rows = rampOf(S)
  return rows.length && !isAssisted(cfg) ? { kind: 'own', rows, ramp: true } : { kind: 'auto' }
}

/** Whether a block of your own holds a fixed weight. */
export const ownRowsFixed = rows => (rows || []).some(isFixedRow)

/**
 * The share of `work` that warms up at `w` today. With the gym's `grid`: `prefer` when it rounds
 * onto `w`, else of the shares that do the one nearest the plain ratio (80 of 117.5 is 68.1%, but
 * 68% rounds down to 77.5, so 69%), else the one that rounds nearest. Without a grid, the ratio.
 */
export function shareFor(w, work, { grid, floor = 0, prefer } = {}) {
  if (!(work > 0) || !(w > 0)) return null
  const want = Math.min(work, w)
  const ratio = (want / work) * 100
  if (grid == null) return clampPct(ratio)
  const miss = wp => { const d = Math.abs(rungWeight({ wp }, work, grid, floor) - want); return d <= 1e-3 ? 0 : d }
  if (prefer > 0 && miss(clampPct(prefer)) === 0) return clampPct(prefer)
  let best = null
  for (let wp = OWN_PCT_MIN; wp <= OWN_PCT_MAX; wp++) {
    const m = miss(wp), off = Math.abs(wp - ratio)
    if (best == null || m < best.m || (m === best.m && off < best.off)) best = { wp, m, off }
  }
  return best.wp
}

/** A fixed row with the share it is today kept beside it, for an app that reads shares only. */
export const withShare = (row, work, opts) => {
  if (!isFixedRow(row)) return row
  const wp = shareFor(Number(row.wf), work, { ...opts, prefer: row.wp })
  return wp ? { ...row, wp } : row
}

/**
 * One row of your own as a share of the work weight or as a fixed weight, and on the weight it
 * warms up at today either way: 50% that rounds to 55 becomes 55, and 80 becomes the share that
 * still lands on 80. For a weight the gym can load, switching back and forth comes home. The bare
 * bar and the body alone stay as they are; without a work weight a fixed row goes back to the
 * share it carries.
 */
export function ownRowAs(row, fixed, { work, grid, floor = 0 } = {}) {
  if (!row || row.wb || fixed === isFixedRow(row)) return row
  if (fixed) {
    if (row.wp === 0 || !(work > 0)) return row
    return cleanOwnRow({ wf: rungWeight(row, work, grid, floor), wp: row.wp, r: row.r }) || row
  }
  if (!(work > 0)) return row.wp > 0 ? { wp: row.wp, r: row.r } : row
  return cleanOwnRow({ wp: shareFor(Number(row.wf), work, { grid, floor, prefer: row.wp }), r: row.r }) || row
}

/**
 * Where an exercise's warm-ups come from: `{ kind: 'auto' | 'own' | 'count' | 'none', rows? }`.
 * 'count' is the older ramp-set number (history.js buildSets builds it as it always has).
 * Cardio, rest-pause (it builds its own warm-up row) and a timed hold have no generated block.
 */
export function warmupSource(S, cfg) {
  const mode = modeOf(cfg)
  if (mode === 'cardio' || cfg?.intensifier?.type === 'restpause') return { kind: 'none' }
  const own = warmupModeOf(cfg)
  if (own === 'none') return { kind: 'none' }
  if (own === 'own') {
    const rows = ownRowsOf(cfg)
    return rows.length ? { kind: 'own', rows } : { kind: 'none' }
  }
  if (own === 'auto') return mode === 'reps' ? autoSource(S, cfg) : { kind: 'none' }
  if ((Math.round(cfg?.warmupSets) || 0) > 0) return { kind: 'count' }
  if (mode !== 'reps') return { kind: 'none' }
  const setting = warmupAutoOf(S)
  if (setting === 'all' || (setting === 'compounds' && isCompoundEx(cfg))) return autoSource(S, cfg)
  return { kind: 'none' }
}

/**
 * The generator's rungs for a work weight: `[{ wp | wb, r }]`, lightest first, before rounding.
 * `kg` is the work weight in kilograms (the thresholds are a lifter's, not a unit's), `bar` the
 * bar's weight in the same unit as the work weight (0 without one).
 *
 *   compound, 60 kg and up     bar × 10, 40% × 5, 60% × 3, 80% × 1   (no bar: 40% × 8, 60% × 4, 80% × 1)
 *   compound, 30 to 60 kg      bar × 10, 70% × 3                       (no bar: 50% × 8, 75% × 3)
 *   compound, under 30 kg      bar × 10, or 50% × 8
 *   isolation, 40 kg and up    50% × 10, 75% × 4
 *   isolation, 10 to 40 kg     50% × 10
 *   isolation, under 10 kg     nothing
 *   weighted bodyweight        the body alone × 5, then 60% × 3 from 10 kg added
 *   bodyweight, assisted, 0    nothing
 */
export function autoRungs({ work, kg, bar = 0, compound = false, bw = false, assisted = false }) {
  if (!(work > 0) || assisted) return []
  if (bw) return kg >= 10 ? [{ wp: 0, r: 5 }, { wp: 60, r: 3 }] : [{ wp: 0, r: 5 }]
  const hasBar = bar > 0 && bar < work
  if (compound) {
    if (kg >= 60) return hasBar ? [{ wb: true, r: 10 }, { wp: 40, r: 5 }, { wp: 60, r: 3 }, { wp: 80, r: 1 }] : [{ wp: 40, r: 8 }, { wp: 60, r: 4 }, { wp: 80, r: 1 }]
    if (kg >= 30) return hasBar ? [{ wb: true, r: 10 }, { wp: 70, r: 3 }] : [{ wp: 50, r: 8 }, { wp: 75, r: 3 }]
    return hasBar ? [{ wb: true, r: 10 }] : [{ wp: 50, r: 8 }]
  }
  if (kg >= 40) return [{ wp: 50, r: 10 }, { wp: 75, r: 4 }]
  if (kg >= 10) return [{ wp: 50, r: 10 }]
  return []
}

/**
 * The rungs turned into set rows on real weights, for a work weight of `work`, lightest first. A
 * rung that rounds onto another, or up to the work weight, is left out: two identical warm-ups are
 * one warm-up (a fixed weight of your own wins over a share), and a warm-up at the work weight is
 * a work set. A share can climb past a fixed row as the work weight grows, so the order is the
 * weights'. A per-side lift gets L/R rows with the rung's reps on each side. `grid` and `floor` as
 * warmup-snap.js reads them.
 */
export function rungRows(rungs, { work, grid, floor = 0, perSide = false }) {
  const built = []
  for (const rung of rungs) {
    const w = rungWeight(rung, work, grid, floor)
    const fixed = isFixedRow(rung)
    const body = rung.wp === 0 && !rung.wb && !fixed
    if (!body && (!(w > 0) || w >= work)) continue
    built.push({ w, rung, fixed })
  }
  built.sort((a, b) => a.w - b.w)
  const kept = []
  for (const b of built) {
    const prev = kept[kept.length - 1]
    // One weight to the gram: a weight stored from another unit and one rounded here can part in the fourth place.
    if (prev && b.w <= prev.w + 1e-3) {
      if (b.fixed && !prev.fixed) kept[kept.length - 1] = b
      continue
    }
    kept.push(b)
  }
  return kept.map(({ w, rung, fixed }) => {
    const row = { w, r: rung.r, done: false, phase: 'warmup', warmup: true, ...(rung.wb ? { wb: true } : fixed ? { wf: Number(rung.wf) } : { wp: rung.wp }) }
    return perSide ? makeSideSet({ ...row, r: rung.r * 2 }) : row
  })
}

/** The first work row's load: the heavier side on a per-side row. */
export const workLoadOf = rows => {
  const row = (rows || []).find(r => !isWarmupRow(r))
  return row ? Number(row.w) || 0 : 0
}

/**
 * The generated (or saved) warm-up block for one exercise, ready to put in front of its work rows,
 * or null when the source is 'count' or 'none' (history.js builds those as before). `unit` is the
 * unit the rows are in; `grid` and `floor` the active gym's loading (plates.js dropGrid, barFloor).
 */
export function warmupBlock(S, cfg, rows, { grid, floor = 0, unit = 'kg' } = {}) {
  const source = warmupSource(S, cfg)
  if (source.kind !== 'auto' && source.kind !== 'own') return null
  const work = workLoadOf(rows)
  if (!(work > 0)) return []
  const perSide = isPerSide(cfg)
  if (source.kind === 'own') return rungRows(source.rows, { work, grid, floor, perSide })
  const kg = unit === 'lb' ? work * LB_KG : work
  // A dip belt or a vest ("weighted" equipment) adds load to the body, so it warms up like a
  // loaded bodyweight lift: the body alone first.
  const bw = isBw(cfg) || exerciseOf(cfg?.id)?.eq === 'weighted'
  const rungs = autoRungs({ work, kg, bar: floor, compound: isCompoundEx(cfg), bw, assisted: isAssisted(cfg) })
  return rungRows(rungs, { work, grid, floor, perSide })
}

/**
 * `rows` with the warm-up block a generated or saved source asks for in front of the work rows,
 * replacing whatever warm-ups they had. Unchanged for every other source.
 */
export function withWarmupBlock(S, cfg, rows, opts) {
  const block = warmupBlock(S, cfg, rows, opts)
  if (block == null) return rows
  return [...block, ...rows.filter(r => !isWarmupRow(r))]
}

/**
 * Today's warm-up rows as a block of your own: each row as a percent of the first work weight
 * (the bare bar stays the bar), so it scales when the work weight climbs. A row from a fixed
 * weight stays one: at the weight you typed on it, else at its own (a lighter work set may have
 * held it down today). Null with nothing to keep: no warm-ups, or no work weight to measure them
 * against.
 */
export function ownRowsFromSession(rows, floor = 0, grid) {
  const work = workLoadOf(rows)
  const warm = (rows || []).filter(isWarmupRow)
  if (!(work > 0) || !warm.length) return null
  const out = warm.slice(0, MAX_OWN_WARMUPS).map(row => {
    const r = isSideSetRow(row) ? Math.max(Number(row.sides.L?.r) || 0, Number(row.sides.R?.r) || 0) : Number(row.r) || 0
    const w = Number(row.w) || 0
    // Only a weight changed by hand moves it (`edited` covers its reps too): one a lighter work set
    // held down keeps its own.
    const typed = row.weightOrigin === WEIGHT_ORIGIN_MANUAL || (isSideSetRow(row) && [row.sides.L, row.sides.R].some(x => x?.weightOrigin === WEIGHT_ORIGIN_MANUAL))
    if (isFixedRow(row) && w > 0) {
      const own = x => (x?.weightOrigin === WEIGHT_ORIGIN_MANUAL ? Number(x.w) || 0 : Number(row.wf))
      const wf = !typed ? Number(row.wf) : isSideSetRow(row) && row.weightOrigin !== WEIGHT_ORIGIN_MANUAL ? Math.max(own(row.sides.L), own(row.sides.R)) : w
      return withShare(cleanOwnRow({ wf, r }), work, { grid, floor })
    }
    // A share whose weight you left as it was stays that share, also where today it rounds onto the bar.
    if (grid != null && !typed && row.wb !== true && Number(row.wp) > 0 && Math.abs(rungWeight(row, work, grid, floor) - w) <= 1e-3) return cleanOwnRow({ wp: row.wp, r })
    if (floor > 0 && Math.abs(w - floor) < 1e-6) return cleanOwnRow({ wb: true, r })
    // On the gym's grid, the share that lands on the weight done, its own one first.
    return cleanOwnRow({ wp: grid != null ? shareFor(w, work, { grid, floor, prefer: row.wp }) : Math.round((w / work) * 100), r })
  }).filter(Boolean)
  return out.length ? out : null
}
const isSideSetRow = row => !!row?.sides && typeof row.sides === 'object'

/**
 * Today's block of your own (`own`, from ownRowsFromSession) with the saved rows the session never
 * had put back: a fixed weight at or over the work weight, or a row that landed on another. Only
 * while every row the block built is still there (`built`, the session's target.warmupCount); after
 * you removed one, any of the missing rows may be it. A row the block did not build (a copy, "Add
 * warm-up set") goes after the row before it in the session. With `order`, a sort comparator, the
 * whole block is sorted by it, but a row put back on the weight (`weightAt`) of a row read back never
 * goes before that row: of two rows on one weight a session builds the first (rungRows).
 */
export function withRowsLeftOut(saved, sessionRows, own, built, order, weightAt) {
  const warm = (sessionRows || []).filter(isWarmupRow)
  if (!Number.isInteger(built) || !own || own.length !== warm.length) return own && order ? [...own].sort(order) : own
  const used = new Set()
  const same = (s, x) => (isFixedRow(s) ? isFixedRow(x) && Math.abs(fixedWeight(x.wf) - s.wf) <= 1e-3
    : s.wb ? x.wb === true : !isFixedRow(x) && x.wb !== true && Number(x.wp) === s.wp)
  const out = []
  for (const s of saved || []) {
    const at = warm.findIndex((x, i) => !used.has(i) && same(s, x))
    if (at >= 0) used.add(at)
    out.push(at >= 0 ? { row: own[at], i: at } : { row: s, back: true })
  }
  if (used.size < built) return order ? [...own].sort(order) : own
  warm.forEach((_, i) => { if (!used.has(i)) out.splice(out.findIndex(x => x.i === i - 1) + 1, 0, { row: own[i], i }) })
  if (order) {
    const onto = x => (x.back ? out.find(y => !y.back && Math.abs(weightAt(y.row) - weightAt(x.row)) <= 1e-3) : null)
    const place = ([x, p]) => (p && order(p.row, x.row) > 0 ? p.row : x.row)
    const by = out.map(x => [x, onto(x)])
    by.sort((a, b) => order(place(a), place(b)) || !!a[1] - !!b[1])
    out.splice(0, out.length, ...by.map(([x]) => x))
  }
  // Over the most a block holds, a row put back gives way to one you did today, a twin of another
  // row first (no app builds two rows on one weight), then the last.
  const twin = k => out.some((x, j) => j !== k && same(out[k].row, x.row))
  for (const twins of [true, false]) for (let k = out.length - 1; out.length > MAX_OWN_WARMUPS && k >= 0; k--) if (out[k].back && (!twins || twin(k))) out.splice(k, 1)
  return out.slice(0, MAX_OWN_WARMUPS).map(x => x.row)
}

/**
 * Two saved blocks hold the same rows, in any order, as a session builds them lightest first. A
 * fixed row's share is only a fallback and does not count.
 */
const rowKeys = rows => JSON.stringify((rows || []).map(cleanOwnRow).map(r => JSON.stringify(isFixedRow(r) ? { wf: r.wf, r: r.r } : r)).sort())
export const sameOwnRows = (a, b) => rowKeys(a) === rowKeys(b)

/** A block as one short line: "Bar × 10 · 40% × 5 · 60% × 3", a fixed row as "80 kg × 12". `bar` is the translated word. */
export const ownRowsLine = (rows, bar = 'Bar', unit = '') => (rows || []).map(r => isoRun((r.wb ? bar : isFixedRow(r) ? fmtNum(r.wf) + (unit ? ' ' + unit : '') : r.wp === 0 ? '0' : r.wp + '%') + ' × ' + r.r)).join(' · ')
