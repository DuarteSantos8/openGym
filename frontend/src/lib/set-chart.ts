// The picture of a planned exercise (components/SetChart.jsx): one bar per set, worked out here as
// plain numbers so every rule of it has a test.
//
//   height   the reps, or seconds, metres, minutes. Both sides together on a per-side set: 2×4 is
//            the work of 8 and stands as high.
//   width    the weight next to the heaviest set's. 0 counts as the lightest step there is, so the
//            first tap on + changes no bar, and no weight at all looks like one weight for all.
//   colour   the weight again, for sets side by side: the accent on the heaviest work set, grey at
//            half of it. From zero, 50 and 60 kg would look the same; from the lightest set, 57.5
//            beside 60 would be grey beside green. The weight's own pill carries the same colour,
//            which is all the legend there is.
//   hatched  room to grow, on top: the rest of a rep range, or "as many as you can".
//   stacked  one set in several parts: a drop set (narrower: lighter), a rest-pause, a cluster.
//   outline  a warm-up, always grey. A line over a bar is a set to failure.
//
// Words never shrink: they are FONT high in every chart. What repeats is said once, in the middle
// of the sets it holds for, and the pill or a line on either side of it reaches to the outer ones.
// When even that does not fit, the warm-ups and then the work sets are summed up as "first … last".
//
// Nothing here is measured from the page: text widths are estimates on the wide side.

export interface ChartRow {
  /** The weight as shown, 0 for none. */
  w: number
  /** What is done at least: reps, seconds, metres, minutes. */
  n: number
  /** The top of a range, or a guess at how far an open set goes. */
  to?: number
  /** Open-ended: Max, AMRAP. */
  open?: boolean
  label: string
  warm?: boolean
  fail?: boolean
  /** The rest after it, in seconds. */
  rest?: number
}

/** `pause`: the seconds between its parts. `pauses`: how many a rest-pause set has. */
export interface Technique { type: 'dropset' | 'restpause' | 'cluster'; count?: number; pct?: number; size?: number; total?: number; last?: boolean; pause?: number; pauses?: number }

export interface ChartOptions {
  technique?: Technique | null
  /** Before every weight: "+" for a belt, "−" for an assistance machine. */
  sign?: string
  /** One pill for all sets where no weight says it: "Bodyweight", "9 km/h". */
  text?: string
  /** Letters on a per-side bar. With them, a row's reps are those of one side and count twice. */
  mark?: string
  /** The words left of the two rows, for the room they need. */
  units?: [string, string]
  /** What fills the height at least, so 5 reps stand lower than 12 on a chart of their own. */
  full?: number
  fmt?: (v: number) => string
  /** The lightest weight above 0: what the first tap on + gives. */
  step?: number
  /** The app's text size, 1 as it comes: the whole picture is drawn that much larger, words included. */
  zoom?: number
}

export interface Box { x: number; y: number; w: number; h: number }
export interface Bar extends Box {
  key: string
  warm: boolean
  /** The solid pieces from the ground up: one, or a technique's parts. */
  parts: (Box & Heat)[]
  heat: number
  /** Hatched, on top: the rest of the range. */
  range: Box | null
  fail: Box | null
  mark: { x: number; y: number; text: string } | null
}
/** From 0, grey, to 1, the accent: how heavy it is next to the heaviest work set. */
export interface Heat { heat: number }
/** `heat` null where a pill stands for several weights, or for none. */
export interface Pill extends Box { text: string; warm: boolean; heat: number | null }
/** `x` is the middle of the words. `lines` run from the first set to them and on to the last. */
export interface Label { x: number; text: string; warm: boolean; lines: { x1: number; x2: number }[] }
export interface Chart { width: number; height: number; base: number; bars: Bar[]; pills: Pill[]; labels: Label[]; weighted: boolean }

export const CHART_WIDTH = 320
/** Past this the bars of a longer plan would get too thin. */
const ZOOM_MAX = 1.3
/** The one text size of the chart. */
export const FONT = 11.5
const PILL_H = 19
const PILL_PAD = 7
const TOP = 34
const BAR_H = 54
const BAR_W = 44
const clamp = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, v))
export const textWidth = (s: string, size: number = FONT): number => {
  let w = 0
  // Ideographs, kana and hangul are a full em; everything else averages a little over half of one.
  for (const ch of s) w += /[\u1100-\u11ff\u2e80-\u9fff\uac00-\ud7af\uf900-\ufaff\uff00-\uff60]/.test(ch) ? size : size * 0.59
  return w
}

interface Run { from: number; to: number; text: string; warm: boolean; need: number }

/** The bars of a plan, laid out in a box CHART_WIDTH wide. No rows, no chart. */
export function setChart(rows: ChartRow[], { technique = null, sign = '', text = '', mark = '', units = ['', ''], full = 12, fmt = String, step = 2.5, zoom = 1 }: ChartOptions = {}): Chart | null {
  if (!rows.length) return null
  const n = rows.length, width = CHART_WIDTH / clamp(zoom, 1, ZOOM_MAX)
  const weighted = rows.some(r => !r.warm && r.w > 0)
  // Never wider than a set that has a weight, one typed in below the first step included.
  const least = Math.min(step, ...rows.filter(r => r.w > 0).map(r => r.w))
  const load = (r: ChartRow): number => r.w > 0 ? r.w : least
  const maxW = Math.max(...rows.map(load))
  const base = TOP + BAR_H
  const top = (r: ChartRow): number => Math.max(r.n, r.to ?? r.n)
  const techAt = (r: ChartRow, i: number): Technique | null => !r.warm && technique && (!technique.last || i === n - 1) ? technique : null
  // How high a set stands, its technique's extra reps included.
  const reach = (r: ChartRow, i: number): number => {
    const x = techAt(r, i)
    if (x?.type === 'dropset') return top(r) + r.n * .45 * clamp(Math.round(x.count ?? 1), 1, 6)
    if (x?.type === 'restpause') return top(r) + (x.total ?? 0)
    return top(r)
  }
  const sides = mark ? 2 : 1
  const tall = Math.max(full, ...rows.map((r, i) => reach(r, i) * sides))
  const up = (v: number): number => Math.max(2, BAR_H * v * sides / tall)
  const solid = rows.map(r => Math.max(8, BAR_W * load(r) / maxW))
  // On an assistance machine more weight is more help, so it says nothing about how heavy a set is.
  const heaviest = weighted && sign !== '−' ? Math.max(...rows.filter(r => !r.warm).map(load)) : 0
  const heatOf = (w: number): number => heaviest ? clamp((w / heaviest - .5) * 2, 0, 1) : 1
  const gap = rows.map((r, i) => {
    const next = rows[i + 1]
    return !next ? 0 : r.warm ? (next.warm ? 4 : 11) : 5 + clamp((r.rest ?? 0) / 240, 0, 1) * 12
  })

  // ---- what is written, from the most to the least said
  const weightText = (r: ChartRow): string => sign + fmt(r.w)
  const runsOf = (key: (r: ChartRow) => string, pad: number): Run[] => {
    const out: Run[] = []
    rows.forEach((r, i) => {
      const last = out[out.length - 1]
      if (last && last.text === key(r) && last.warm === !!r.warm) last.to = i
      else out.push({ from: i, to: i, text: key(r), warm: !!r.warm, need: textWidth(key(r)) + pad })
    })
    return out
  }
  const single = (key: (r: ChartRow) => string, pad: number): Run[] => rows.map((r, i) => ({ from: i, to: i, text: key(r), warm: !!r.warm, need: textWidth(key(r)) + pad }))
  // "20 … 62.5": a whole block summed up by its two ends.
  const summed = (runs: Run[], warm: boolean, pad: number): Run[] => {
    const own = runs.filter(r => r.warm === warm)
    if (own.length < 2) return runs
    const a = own[0]!, b = own[own.length - 1]!, words = a.text === b.text ? a.text : a.text + ' … ' + b.text
    const one: Run = { from: a.from, to: b.to, text: words, warm, need: textWidth(words) + pad }
    return warm ? [one, ...runs.filter(r => !r.warm)] : [...runs.filter(r => r.warm), one]
  }
  const P = PILL_PAD * 2, L = 6
  const pillRuns = weighted ? runsOf(weightText, P) : text ? [{ from: 0, to: n - 1, text, warm: false, need: textWidth(text) + P }] : []
  const each = single(r => r.label, L), grouped = runsOf(r => r.label, L)
  const stages: [Run[], Run[]][] = [
    [pillRuns, each],
    [pillRuns, grouped],
    [weighted ? summed(pillRuns, true, P) : pillRuns, summed(grouped, true, L)],
    [weighted ? summed(summed(pillRuns, true, P), false, P) : pillRuns, summed(grouped, true, L)],
    [weighted ? summed(summed(pillRuns, true, P), false, P) : pillRuns, summed(summed(grouped, true, L), false, L)],
  ]

  // The word left of the rows is mirrored as empty room on the right, so the bars stay centred.
  const side = Math.min(72, Math.max(textWidth(units[0]), textWidth(units[1])) + 8)
  const room = width - 2 * side
  // Columns at a scale: the bars and gaps shrink with it, the words claim what they need.
  const columns = (z: number, sets: Run[][]): { cols: number[]; gaps: number[]; total: number } => {
    const cols = rows.map((_, i) => solid[i]! * z), gaps = gap.map(g => g * z)
    for (const runs of sets) for (const r of runs) {
      let span = 0
      for (let i = r.from; i <= r.to; i++) span += cols[i]! + (i < r.to ? gaps[i]! : 0)
      const more = (r.need - span) / (r.to - r.from + 1)
      if (more > 0) for (let i = r.from; i <= r.to; i++) cols[i] = cols[i]! + more
    }
    return { cols, gaps, total: cols.reduce((a, c) => a + c, 0) + gaps.reduce((a, g) => a + g, 0) }
  }
  const scaleFor = (sets: Run[][]): number => {
    if (columns(1, sets).total <= room) return 1
    let lo = 0, hi = 1
    for (let k = 0; k < 24; k++) { const mid = (lo + hi) / 2; if (columns(mid, sets).total <= room) lo = mid; else hi = mid }
    return lo
  }
  // The most that can be said with bars still worth looking at.
  let pick = stages[stages.length - 1]!, z = 0
  for (const s of stages) { const at = scaleFor(s); if (at > z) { z = at; pick = s } if (at >= .62) break }
  z = Math.max(z, .02)
  const [pillsAt, labelsAt] = pick
  const { cols, gaps, total } = columns(z, pick)

  // Under a pill that says no weight ("Bodyweight") the bars fill its width, so both edges are flush.
  const barW = rows.map((_, i) => weighted || !text ? solid[i]! * z : cols[i]!)
  const pad = (i: number): number => (cols[i]! - barW[i]!) / 2
  let x = width / 2 - (total + pad(0) - pad(n - 1)) / 2
  const firstWork = rows.findIndex(r => !r.warm)
  const bars = rows.map((r, i): Bar => {
    const has = techAt(r, i), w = barW[i]!, heat = heatOf(load(r))
    const bx = x + pad(i), low = up(r.n), high = up(top(r))
    const parts: (Box & Heat)[] = []
    let y = base - high
    if (has?.type === 'cluster') {
      const k = clamp(Math.ceil(r.n / Math.max(1, has.size ?? 1)), 1, 6), v = low / k
      for (let j = 0; j < k; j++) parts.push({ x: bx, y: base - (j + 1) * v + (j < k - 1 ? Math.min(1.5, v * .3) : 0), w, h: v - (j < k - 1 ? Math.min(1.5, v * .3) : 0), heat })
    } else parts.push({ x: bx, y: base - low, w, h: low, heat })
    const stack = (width: number, reps: number, share = 1): void => {
      // To scale, without a least height: many small pieces would add up past the top.
      const h = BAR_H * reps * sides / tall, space = Math.min(1.5, h * .3)
      y -= h
      parts.push({ x: bx + (w - width) / 2, y, w: width, h: h - space, heat: heatOf(load(r) * share) })
    }
    if (has?.type === 'dropset') for (let j = 1; j <= clamp(Math.round(has.count ?? 1), 1, 6); j++) { const share = Math.pow(1 - clamp(has.pct ?? 20, 0, 90) / 100, j); stack(w * share, r.n * .45, share) }
    if (has?.type === 'restpause') for (let left = Math.round(has.total ?? 0), j = 0; left > 0 && j < 4; j++) { const k = j === 3 ? left : Math.ceil(left / 2); stack(w, k); left -= k }
    const topY = Math.min(y, ...parts.map(p => p.y))
    const markW = mark ? textWidth(mark, 9.5) + 2 : 0
    const bar: Bar = {
      key: (r.warm ? 'w' : 's') + (r.warm ? i : i - firstWork), warm: !!r.warm,
      x: bx, y: topY, w, h: base - topY, parts, heat,
      range: top(r) > r.n ? { x: bx, y: base - high, w, h: Math.max(.5, high - low) } : null,
      fail: r.fail ? { x: bx, y: topY - 6.5, w, h: 3 } : null,
      mark: mark && !r.warm && w >= markW && low >= 12 ? { x: bx + w / 2, y: base - low / 2, text: mark } : null,
    }
    x += cols[i]! + gaps[i]!
    return bar
  })

  const edge = (r: Run): [number, number] => [bars[r.from]!.x, bars[r.to]!.x + bars[r.to]!.w]
  const pills = pillsAt.map((r): Pill => {
    const [l, rr] = edge(r), w = Math.max(rr - l, r.need)
    return { x: (l + rr) / 2 - w / 2, y: 3, w, h: PILL_H, text: r.text, warm: r.warm,
      heat: weighted && !r.warm && bars.slice(r.from, r.to + 1).every(b => b.heat === bars[r.from]!.heat) ? bars[r.from]!.heat : null }
  })
  const labels = labelsAt.map((r): Label => {
    const [l, rr] = edge(r), mid = (l + rr) / 2, half = textWidth(r.text) / 2 + 4
    const lines = r.to > r.from && mid - half - l > 3 ? [{ x1: l, x2: mid - half }, { x1: mid + half, x2: rr }] : []
    return { x: mid, text: r.text, warm: r.warm, lines }
  })
  return { width, height: base + 20, base, bars, pills, labels, weighted }
}

/** The one line every bar, outline and hatched piece is drawn with. */
export const STROKE = 1.5

/**
 * The path to stroke so that what is painted ends exactly on a box's edges: a line sits half on
 * either side of its path, so the path runs half a line inside. Filled and hatched pieces then
 * share their edges to the pixel. `onBar`: the piece stands on the filled bar, and its lower line
 * lies on it, which neither grows nor gets a seam.
 */
export function inked(box: Box, onBar = false): Box & { line: number } {
  const line = Math.min(STROKE, box.w, box.h)
  return {
    x: box.x + line / 2, y: box.y + line / 2,
    w: box.w - line, h: box.h - line + (onBar ? line : 0), line,
  }
}

/**
 * Roughly how long the exercise takes, in seconds: about 3 s a rep, the holds, and every rest. A
 * drop set, a rest-pause or a cluster adds the reps and the pauses inside its sets. Only reps and
 * holds are done once per side: a slot switched to cardio or distance may still carry the flag.
 */
export function planSeconds(rows: ChartRow[], { mode = 'reps', side = false, technique = null }: { mode?: string; side?: boolean; technique?: Technique | null } = {}): number {
  const inside = (r: ChartRow, i: number): number => {
    const x = technique
    if (!x || mode !== 'reps' || r.warm || (x.last && i < rows.length - 1)) return 0
    if (x.type === 'dropset') return (x.count ?? 1) * r.n * 3
    if (x.type === 'restpause') return (x.total ?? 0) * 3 + (x.pauses ?? 0) * (x.pause ?? 0)
    return Math.max(0, Math.ceil(r.n / (x.size || 1)) - 1) * (x.pause ?? 0)
  }
  const per = (r: ChartRow, i: number): number => ((mode === 'time' ? (r.n + (r.to ?? r.n)) / 2 : mode === 'cardio' ? r.n * 60 : mode === 'distance' ? r.n : ((r.n + (r.to ?? r.n)) / 2) * 3) + inside(r, i)) * (side && (mode === 'reps' || mode === 'time') ? 2 : 1)
  return Math.round(rows.reduce((a, r, i) => a + per(r, i) + (i < rows.length - 1 ? r.rest ?? 0 : 0), 0))
}
