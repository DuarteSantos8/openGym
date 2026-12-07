// Typed set shorthand (O3): "100x5x3" for three sets of 100 × 5, for logging a past workout
// without editing it row by row. Pure: parseShorthand reads the text or returns null, and nothing
// is guessed; applyShorthand writes what it read into an entry the way the editor's rows look.
// The format is the common gym one; no other app's code is followed.
import { latinDigits } from './number-input.js'
import { convertExact, EXACT_STORE } from './units.js'
import { hasCompletedWork, isWarmupRow, makeSideSet, syncSideAggregate } from './workout-model.js'
import { setBandsOf, withSetBands } from './bands.js'

export const SHORTHAND_MAX_SETS = 20
const MAX_W = 2000
const MAX_R = 999

const NUM = '(\\d+(?:[.,]\\d+)?)'
const UNIT = '(kg|lbs?)?'
const INT = '(\\d+)'
const WS = '[ \\t]*'
// [+]W[unit] x R [x S], the separators already folded to "x"; spaces are allowed around
// operators and units only, never inside a number or across lines.
const LOADED = new RegExp(`^(\\+)?${WS}${NUM}${WS}${UNIT}${WS}x${WS}${INT}(?:${WS}x${WS}${INT})?$`)
const BARE = /^(\d+)$/

/**
 * The sets in `text`, each `{ w, r }` with `w` stored in `to` (the profile's unit), or null.
 * `unit` is the unit the exercise is shown and typed in (lib/ex-unit.js exUnitOf); a `kg` or `lb`
 * after the weight overrides it. A point or a comma is the decimal sign, as in the weight field.
 * `bodyweight`: a bare number is one set of that many reps, and added load needs a "+" or a
 * unit, since "10x3" there could as well mean three sets of ten.
 */
export function parseShorthand(text, { unit = 'kg', to = unit, bodyweight = false } = {}) {
  if (typeof text !== 'string') return null
  const s = latinDigits(text).toLowerCase().replace(/[×*]/g, 'x').trim()
  if (!s) return null
  if (bodyweight && BARE.test(s)) {
    const r = Number(s)
    return r >= 1 && r <= MAX_R ? [{ w: 0, r }] : null
  }
  const m = LOADED.exec(s)
  if (!m) return null
  const [, plus, num, typedUnit, reps, sets] = m
  if (bodyweight ? !plus && !typedUnit : plus) return null
  // "1,000" may group thousands as well as be a decimal: not guessed.
  if (/,\d{3}$/.test(num)) return null
  const w = Number(num.replace(',', '.'))
  const r = Number(reps)
  const n = sets == null ? 1 : Number(sets)
  if (!(w >= 0 && w <= MAX_W) || !(r >= 1 && r <= MAX_R) || !(n >= 1 && n <= SHORTHAND_MAX_SETS)) return null
  const from = typedUnit ? (typedUnit === 'kg' ? 'kg' : 'lb') : unit
  const stored = from === to ? w : convertExact(w, from, to, EXACT_STORE)
  return Array.from({ length: n }, () => ({ w: stored, r }))
}

/**
 * `entry` with the typed `sets` logged, done. They take the place of its work rows not done yet
 * (the plan's untouched rows); warm-ups and rows with any work done stay (a per-side row with one
 * side logged included), so typing again adds to what was typed. A per-side exercise gets side
 * sets with the reps typed on each side.
 */
export function applyShorthand(entry, sets, { perSide = false } = {}) {
  const kept = []
  const replaced = []
  for (const x of entry?.sets || []) {
    if (!x) continue
    if (hasCompletedWork(x) || isWarmupRow(x)) kept.push(x)
    else replaced.push(x)
  }
  const lastWork = kept.filter(x => !isWarmupRow(x)).at(-1)
  const fallbackBands = [replaced[0], lastWork, entry?.target].map(setBandsOf).find(b => b.length) || []
  const rows = (sets || []).map(({ w, r }, i) => {
    const row = perSide ? sideRow(w, r) : { w, r, done: true }
    const own = setBandsOf(replaced[i])
    const bands = own.length ? own : fallbackBands
    return bands.length ? withSetBands(row, bands) : row
  })
  return { ...entry, sets: [...kept, ...rows] }
}

function sideRow(w, r) {
  const row = makeSideSet({ w, r: r * 2 })
  return syncSideAggregate({ ...row, sides: { L: { ...row.sides.L, r, done: true }, R: { ...row.sides.R, r, done: true } } })
}
