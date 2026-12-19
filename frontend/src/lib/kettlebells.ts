// The kettlebells you own (Settings → Equipment → Kettlebells): how many of each size, per unit
// like the plates and the dumbbells.
//
//   S.kettlebells = { kg: { bells: [{ w: 16, n: 2 }, { w: 24, n: 2 }, { w: 40, n: 1 }], _ts },
//                     lb: { … }, none: { on, _ts } }
//
// A dumbbell rack is a list of sizes, since a rack has pairs of everything. Kettlebells are bought
// one at a time, so the count matters: with two 16s and one 40 a double press can be 2 × 16 or
// 16 + 40, never 2 × 40. With a list, a kettlebell lift's progression, deloads, warm-ups, drops and
// the + and − buttons land on loads those bells can make (lib/dumbbells.js ownedWeightsFor):
//   - one bell at a time (one arm, per side, or the weight "as entered"): every size you own;
//   - two bells logged as "Each": the sizes you own two of (every size, when you own no two alike);
//   - two bells logged as "Both": the totals of two of a size and of two sizes next to each other
//     on your list, so 2 × 16, 2 × 20 and 2 × 24 walk 32, 36, 40, 44, 48 (never 16 + 24).
// Without a list nothing changes and the increment's grid stays in charge.
//
// Kept per unit and never converted (a 35 lb bell is not a 15.9 kg one), each unit stamped whole
// so the last edit of a list wins a sync. `none` is the "I own no kettlebells" switch, as for the
// dumbbells: an empty list means any weight, so owning none is said on its own.
//
// Nothing is imported at run time: lib/dumbbells.js reads this file, and the server loads that one.

/** One size on the list: its weight and how many of it you own. */
export interface Bell {
  w: number
  n: number
}
type Unit = 'kg' | 'lb'
/** As much of the state as this file reads. */
type Src = { unit?: unknown; kettlebells?: unknown } | null | undefined
type BellMap = Record<string, unknown>

const unitOf = (S: Src): Unit => (S?.unit === 'lb' ? 'lb' : 'kg')
const isMap = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)
const tidy = (w: number): number => Math.round(w * 1000) / 1000
const mapOf = (S: Src): BellMap => (isMap(S?.kettlebells) ? S.kettlebells : {})
const EPS = 1e-6

/** The most bells of one size the list keeps. */
export const MAX_PER_SIZE = 20

/**
 * A clean list out of anything list-shaped: lightest first, one entry per size, whole counts from
 * 1 up. A bare number is one bell, and a size named twice adds up ("16, 16" is two 16s).
 */
export function cleanBells(list: unknown): Bell[] {
  const by = new Map<number, number>()
  for (const e of Array.isArray(list) ? list : []) {
    const w = tidy(Number(isMap(e) ? e.w : e))
    const n = isMap(e) ? Math.floor(Number(e.n)) : 1
    if (!Number.isFinite(w) || w <= 0 || w >= 10000 || !Number.isFinite(n) || n <= 0) continue
    by.set(w, Math.min(MAX_PER_SIZE, (by.get(w) || 0) + n))
  }
  return [...by].sort((a, b) => a[0] - b[0]).map(([w, n]) => ({ w, n }))
}

/** The kettlebells this profile owns for its unit, lightest first; [] when it has not said. */
export function kettlebellsOf(S: Src): Bell[] {
  const e = mapOf(S)[unitOf(S)]
  return cleanBells(isMap(e) ? e.bells : null)
}
/** Whether this profile has listed its kettlebells for its unit. */
export const ownsKettlebells = (S: Src): boolean => kettlebellsOf(S).length > 0

/**
 * S.kettlebells with the profile's unit set to `bells`, stamped. An empty list is "no list" again,
 * kept as a stamped entry so the clear wins a sync too.
 */
export const withKettlebells = (S: Src, bells: unknown, now: number = Date.now()): BellMap =>
  ({ ...mapOf(S), [unitOf(S)]: { bells: cleanBells(bells), _ts: now } })

/** S.kettlebells with one size set to `n` bells; 0 takes the size off the list. */
export function withBellCount(S: Src, w: number, n: number, now: number = Date.now()): BellMap {
  const size = tidy(Number(w))
  const rest = kettlebellsOf(S).filter(b => Math.abs(b.w - size) > EPS)
  return withKettlebells(S, [...rest, { w: size, n }], now)
}

/** Whether this profile said it owns no kettlebells at all. */
export function ownsNoKettlebells(S: Src): boolean {
  const e = mapOf(S).none
  return isMap(e) && e.on === true
}
/** S.kettlebells with the "none" switch set, stamped. Off is kept as a stamped false, so it wins a sync. */
export const withNoKettlebells = (S: Src, on: boolean, now: number = Date.now()): BellMap =>
  ({ ...mapOf(S), none: { on: !!on, _ts: now } })

/** Every size on the list: what one bell can be. */
export const singleLoads = (bells: Bell[]): number[] => bells.map(b => b.w)
/** The sizes you own two of: what a matched pair can be, per bell. */
export const matchedLoads = (bells: Bell[]): number[] => bells.filter(b => b.n >= 2).map(b => b.w)

// The pairs worth lifting, lighter bell first: two of a size, and a size with the next one up on
// your list. An uneven double is a step between two matched pairs (16 + 20 on the way from 2 × 16
// to 2 × 20); 16 + 32 is a pair the bells make and nobody presses, so sizes further apart than
// neighbours are left out. "Next" is next on your own list, so with 16, 24 and 32 it is 16 + 24.
function pairsOf(bells: Bell[]): [number, number][] {
  const out: [number, number][] = []
  bells.forEach((a, i) => {
    if (a.n >= 2) out.push([a.w, a.w])
    const next = bells[i + 1]
    if (next) out.push([a.w, next.w])
  })
  return out
}

/** The totals those pairs make, lightest first: matched pairs and neighbouring sizes together. */
export const pairTotals = (bells: Bell[]): number[] =>
  [...new Set(pairsOf(bells).map(([a, b]) => tidy(a + b)))].sort((a, b) => a - b)

/**
 * The loads a kettlebell lift can be done at, in the meaning its sets are logged in ('as', 'each'
 * or 'total', lib/dumbbells.js) and for the number of bells it holds (1 or 2). "Each" on a list
 * with no two alike answers with the sizes themselves: a number on the row is then at least a
 * bell you own, which the increment's grid would not promise. A total has no such stand-in (one
 * 16 is not a pair that weighs 16), so "Both" on a single bell is null like no list at all, and
 * the increment decides.
 */
export function kbLoadsFor(bells: Bell[], meaning: string, bellCount: number): number[] | null {
  if (bellCount === 2 && meaning === 'total') {
    const totals = pairTotals(bells)
    return totals.length ? totals : null
  }
  const matched = bellCount === 2 && meaning === 'each' ? matchedLoads(bells) : []
  const ws = matched.length ? matched : singleLoads(bells)
  return ws.length ? ws : null
}

/**
 * The two bells behind a total, lighter first, or null when no pair of yours makes it. With only
 * matched pairs and neighbours, no two pairs add up to the same; should that ever change, the
 * closest two win, so a matched pair comes first.
 */
export function pairFor(bells: Bell[], total: number): [number, number] | null {
  const t = Number(total)
  if (!(t > 0)) return null
  let best: [number, number] | null = null
  for (const p of pairsOf(bells)) {
    if (Math.abs(p[0] + p[1] - t) > EPS) continue
    if (!best || p[1] - p[0] < best[1] - best[0]) best = p
  }
  return best
}

/** A pair as the line under a set row writes it: "2 × 20" for a matched pair, "16 + 20" for a mixed one. */
export const pairLabel = (pair: [number, number], fmt: (w: number) => string = String): string =>
  (pair[0] === pair[1] ? '2 × ' + fmt(pair[0]) : fmt(pair[0]) + ' + ' + fmt(pair[1]))

/** The quick lists the editor offers, per unit, one of each: 8 to 32 kg in 4s, 10 to 50 lb in 5s. */
export const KB_PRESETS: Record<Unit, { from: number; to: number; step: number }> = {
  kg: { from: 8, to: 32, step: 4 },
  lb: { from: 10, to: 50, step: 5 },
}
export function presetBells(unit: string): Bell[] {
  const p = KB_PRESETS[unit === 'lb' ? 'lb' : 'kg']
  const out: Bell[] = []
  for (let w = p.from; w <= p.to + 1e-9; w += p.step) out.push({ w: tidy(w), n: 1 })
  return out
}

/**
 * Several bells typed or pasted at once, in the list the dumbbells take (lib/dumbbells.js
 * parseWeightList): one per line, or separated by commas, semicolons or spaces. Every number is
 * one bell, so a size named twice is two of it: "16, 16, 24, 24, 40". `decimalComma` as there:
 * then "12,5" is twelve and a half and only a comma followed by a space, a line break, a
 * semicolon or a space separates. Units typed along ("16 kg") are ignored.
 */
export function parseBellList(text: unknown, decimalComma: boolean = false): Bell[] {
  let s = String(text || '').replace(/(kg|lbs?)\b/gi, ' ').replace(/[،，、；]/g, ' ')
  s = decimalComma ? s.replace(/,(?=\s|$)/g, ' ') : s.replace(/,/g, ' ')
  return cleanBells(s.split(/[\s;]+/).filter(Boolean).map(tok => {
    const n = tok.replace(',', '.')
    return /^\d*\.?\d+$/.test(n) ? Number(n) : NaN
  }))
}
