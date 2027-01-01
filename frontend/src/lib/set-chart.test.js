import { describe, expect, it } from 'vitest'
import fc from 'fast-check'
import { CHART_WIDTH, FONT, planSeconds, setChart, textWidth, inked } from './set-chart.ts'

const row = (w, n, x = {}) => ({ w, n, label: String(n), rest: 90, ...x })
const flat = n => Array.from({ length: n }, () => row(80, 10))
const units = ['kg', 'Reps']
// Where the words really stand: they are centred on their x.
const extent = l => { const w = textWidth(l.text); return [l.x - w / 2, l.x + w / 2] }
const middle = (a, b) => (a.x + b.x + b.w) / 2

describe('setChart', () => {
  it('draws nothing for no sets', () => { expect(setChart([])).toBeNull() })

  it('is as high as the reps and as wide as the weight', () => {
    const [a, b] = setChart([row(100, 5), row(80, 10)]).bars
    expect(b.h).toBeGreaterThan(a.h)
    expect(b.h / a.h).toBeCloseTo(2)
    expect(a.w).toBeGreaterThan(b.w)
    expect(b.w / a.w).toBeCloseTo(.8)
  })

  it('stands lower for fewer reps on a chart of their own too', () => {
    expect(setChart([row(80, 5)]).bars[0].h).toBeLessThan(setChart([row(80, 10)]).bars[0].h)
  })

  it('puts one pill over neighbours of one weight, flush with the outer bars', () => {
    const c = setChart([row(100, 5), row(85, 8), row(85, 8), row(85, 8)])
    expect(c.pills.map(p => p.text)).toEqual(['100', '85'])
    expect(c.pills[1].x).toBeCloseTo(c.bars[1].x)
    expect(c.pills[1].x + c.pills[1].w).toBeCloseTo(c.bars[3].x + c.bars[3].w)
  })

  it('counts 0 as the lightest step: the first tap on + changes no bar, whatever the others weigh', () => {
    fc.assert(fc.property(fc.array(fc.record({ w: fc.integer({ min: 0, max: 80 }).map(k => k * 2.5) }), { minLength: 1, maxLength: 9 }), fc.nat(), fc.constantFrom(2.5, 5, 20), (sets, at, step) => {
      const i = at % sets.length, put = w => sets.map((s, j) => row(j === i ? w : s.w < step ? 0 : s.w, 8))
      // How wide the bars are next to each other: what is written over them may shrink all alike.
      const shape = rows => { const b = setChart(rows, { units, step }).bars.map(x => x.parts[0].w), m = Math.max(...b); return b.map(v => v / m) }
      shape(put(0)).forEach((v, j) => expect(v).toBeCloseTo(shape(put(step))[j], 6))
    }), { numRuns: Number(process.env.PROPERTY_RUNS) || 300 })
  })

  it('never draws 0 wider than a real weight, one typed in below the first step included', () => {
    const [a, b] = setChart([row(0, 8), row(10, 8)], { units, step: 20 }).bars
    expect(a.w).toBeLessThanOrEqual(b.w)
  })

  it('draws the same bars with no weight as with any one weight', () => {
    for (let n = 1; n <= 12; n++) for (const reps of [5, 8, 12]) {
      const at = w => setChart(Array.from({ length: n }, () => row(w, reps)), { units }).bars.map(b => [b.x, b.y, b.w, b.h].map(v => +v.toFixed(3)))
      for (const w of [2.5, 5, 87.5]) expect(at(w)).toEqual(at(0))
    }
  })

  it('draws everything larger with the app’s text size, and still inside the picture', () => {
    for (const zoom of [1, 1.12, 1.25, 1.4, 9]) for (const n of [1, 4, 9, 20]) {
      const c = setChart(Array.from({ length: n }, () => row(102.5, 12)), { units, zoom })
      expect(c.width).toBeCloseTo(320 / Math.min(1.3, zoom))
      for (const b of [...c.bars, ...c.pills]) { expect(b.x).toBeGreaterThanOrEqual(-.01); expect(b.x + b.w).toBeLessThanOrEqual(c.width + .01) }
    }
  })

  it('keeps a stack of many small pieces under the bubble', () => {
    // 34 is where the tallest bar ends. Only the rest-pause minis are tiny here.
    const c = setChart([row(100, 300)], { units, technique: { type: 'restpause', total: 4 } })
    expect(c.bars[0].parts).toHaveLength(4)
    for (const p of c.bars[0].parts) expect(p.y).toBeGreaterThanOrEqual(34 - .01)
  })

  it('writes a weight in the middle of the sets it holds for', () => {
    const c = setChart([row(100, 5), ...Array.from({ length: 4 }, () => row(85, 8))], { units })
    expect(c.pills[0].x + c.pills[0].w / 2).toBeCloseTo(middle(c.bars[0], c.bars[0]))
    expect(c.pills[1].x + c.pills[1].w / 2).toBeCloseTo(middle(c.bars[1], c.bars[4]))
  })

  it('nine sets, the first with more reps: one bubble over all, and a number for every set or run', () => {
    const c = setChart([row(87.5, 14), ...Array.from({ length: 8 }, () => row(87.5, 11))], { units })
    expect(c.pills).toHaveLength(1)
    const eleven = c.labels.filter(l => l.text === '11')
    if (eleven.length === 1) expect(eleven[0].x).toBeCloseTo(middle(c.bars[1], c.bars[8]))
    else expect(eleven).toHaveLength(8)
  })

  it('says a repeated number once when it is crowded: in the middle, a line to each end', () => {
    const c = setChart(Array.from({ length: 16 }, () => row(100, 12)), { units })
    expect(c.labels).toHaveLength(1)
    const [l] = c.labels, first = c.bars[0], last = c.bars[15]
    expect(l.x).toBeCloseTo(middle(first, last))
    expect(l.lines[0].x1).toBeCloseTo(first.x)
    expect(l.lines[1].x2).toBeCloseTo(last.x + last.w)
    // As long on one side as on the other, and clear of the number.
    expect(l.lines[0].x2 - l.lines[0].x1).toBeCloseTo(l.lines[1].x2 - l.lines[1].x1)
    expect(l.lines[0].x2).toBeLessThan(extent(l)[0])
    expect(l.lines[1].x1).toBeGreaterThan(extent(l)[1])
  })

  it('sums the warm-ups up first when it is too full for every weight', () => {
    const warm = [20, 40, 60, 80, 100].map(w => row(w, 5, { warm: true }))
    const c = setChart([...warm, ...Array.from({ length: 8 }, (_, i) => row(120 - (i % 2) * 2.5, 8))], { units })
    expect(c.pills.find(p => p.warm).text).toBe('20 … 100')
  })

  it('hatches the rest of a rep range on top, as wide as its bar', () => {
    const b = setChart([row(80, 8, { to: 10 })]).bars[0], full = b.parts[0]
    expect([b.range.x, b.range.w]).toEqual([full.x, full.w])
    expect(b.range.y + b.range.h).toBeCloseTo(full.y)
    expect(b.w).toBeCloseTo(full.w)
  })

  it('colours by weight: the heaviest work set full, half of it grey, and the same weight the same', () => {
    const heats = (...w) => setChart(w.map(x => row(x, 8)), { units }).bars.map(b => +b.heat.toFixed(3))
    expect(heats(60, 50, 50, 50)).toEqual([1, .667, .667, .667])
    expect(heats(40, 50, 60)).toEqual([.333, .667, 1])
    expect(heats(100, 50, 30)).toEqual([1, 0, 0])
    expect(heats(80, 80)).toEqual([1, 1])
    expect(heats(0, 0)).toEqual([1, 1])
    // A heavier warm-up does not make the work sets look light.
    expect(setChart([row(90, 1, { warm: true }), row(80, 8)], { units }).bars[1].heat).toBe(1)
    // More help on an assistance machine is not a heavier set.
    expect(setChart([row(40, 8), row(10, 8)], { units, sign: '−' }).bars.map(b => b.heat)).toEqual([1, 1])
  })

  it('gives a pill the colour of its bars, and none to a warm-up or to several weights at once', () => {
    const c = setChart([row(20, 10, { warm: true }), row(60, 8), row(50, 12), row(50, 12)], { units })
    expect(c.pills.map(p => p.heat == null ? null : +p.heat.toFixed(3))).toEqual([null, 1, .667])
    const many = setChart(Array.from({ length: 10 }, (_, i) => row(100 + i * 2.5, 12)), { units })
    for (const p of many.pills) if (p.text.includes('…')) expect(p.heat).toBeNull()
  })

  it('draws a drop set’s lighter parts in their own colour', () => {
    const [full, one, two] = setChart([row(100, 8)], { units, technique: { type: 'dropset', count: 2, pct: 20 } }).bars[0].parts
    expect([full.heat, one.heat, two.heat].map(v => +v.toFixed(2))).toEqual([1, .6, .28])
  })

  it('stacks the parts of a technique, a drop set narrower as it goes', () => {
    const parts = (technique, n = 3) => setChart(flat(n), { technique }).bars.map(b => b.parts)
    const drop = parts({ type: 'dropset', count: 2, pct: 20 })[0]
    expect(drop).toHaveLength(3)
    expect(drop[1].w).toBeCloseTo(drop[0].w * .8)
    expect(drop[1].y + drop[1].h).toBeLessThanOrEqual(drop[0].y + .01)
    expect(parts({ type: 'dropset', count: 1, pct: 20, last: true }).map(p => p.length)).toEqual([1, 1, 2])
    expect(parts({ type: 'cluster', size: 3 })[0]).toHaveLength(4)
    expect(parts({ type: 'restpause', total: 8 }, 1)[0].length).toBeGreaterThan(1)
  })

  it('makes few bars as wide as the words over them where there is no weight', () => {
    for (const n of [1, 2, 3]) {
      const c = setChart(Array.from({ length: n }, () => row(0, 30)), { text: 'Bodyweight', full: 60 })
      const last = c.bars.at(-1)
      expect(c.pills[0].x).toBeCloseTo(c.bars[0].x, 0)
      expect(c.pills[0].x + c.pills[0].w).toBeCloseTo(last.x + last.w, 0)
    }
  })

  it('stands 2×4 as high as 8: both sides are the work', () => {
    const high = (n, o = {}, more = {}) => setChart([row(60, n, more)], { units, ...o }).bars[0]
    for (const n of [2, 4, 6, 10]) expect(high(n, { mark: 'L/R' }).h).toBeCloseTo(high(n * 2).h)
    expect(high(4, { mark: 'L/R' }, { to: 6 }).range.h).toBeCloseTo(high(8, {}, { to: 12 }).range.h)
    // A drop set's lighter parts count both sides too.
    const technique = { type: 'dropset', count: 2, pct: 20 }
    expect(high(4, { mark: 'L/R', technique }).h).toBeCloseTo(high(8, { technique }).h)
  })

  it('paints hatched and filled pieces to exactly the same edges', () => {
    // What a line of that width covers around its path.
    const painted = (box, onBar) => { const p = inked(box, onBar); return [p.x - p.line / 2, p.y - p.line / 2, p.x + p.w + p.line / 2, p.y + p.h + p.line / 2] }
    fc.assert(fc.property(fc.integer({ min: 1, max: 9 }), fc.integer({ min: 1, max: 30 }), fc.integer({ min: 1, max: 20 }), fc.integer({ min: 1, max: 200 }), (n, reps, more, w) => {
      for (const b of setChart(Array.from({ length: n }, () => row(w, reps, { to: reps + more })), { units }).bars) {
        const [l, t, r, d] = painted(b.parts[0]), up = painted(b.range, true), near = (a, e) => expect(a).toBeCloseTo(e, 6)
        // The filled bar ends where its box does; the hatching above has its left and right, and
        // lies on it by one line.
        near(l, b.x); near(r, b.x + b.w); near(d, b.y + b.h)
        near(up[0], l); near(up[2], r)
        near(up[3] - t, Math.min(1.5, b.range.h, b.range.w))
      }
    }), { numRuns: 300 })
  })

  it('writes the sides on the bar', () => {
    expect(setChart(flat(1), { mark: 'L/R' }).bars[0].mark.text).toBe('L/R')
  })

  // 80, 82.5, 85: a step on the weight may change the number and nothing else.
  it('keeps every bar and word in place while the weight steps through a decimal', () => {
    for (const n of [1, 3, 5]) {
      const at = w => { const c = setChart(Array.from({ length: n }, () => row(w, 10)), { units }); return JSON.stringify([c.bars, c.labels, n > 1 && [c.pills[0].x, c.pills[0].w]]) }
      expect(at(82.5)).toBe(at(80))
      expect(at(85)).toBe(at(80))
    }
  })

  // What must hold for any plan anyone can build.
  const anyRow = fc.record({
    w: fc.oneof(fc.constant(0), fc.integer({ min: 1, max: 1600 }).map(x => x / 4)), n: fc.integer({ min: 1, max: 100 }),
    more: fc.integer({ min: 0, max: 30 }), fail: fc.boolean(), rest: fc.integer({ min: 0, max: 900 }), side: fc.boolean(),
  }).map(({ more, n, side, ...r }) => ({ ...r, n, to: more ? n + more : undefined, label: (side ? '2×' : '') + (more ? `${n}–${n + more}` : String(n)) }))
  const technique = fc.option(fc.record({ type: fc.constantFrom('dropset', 'restpause', 'cluster'), count: fc.integer({ min: 1, max: 6 }), pct: fc.integer({ min: 5, max: 90 }), size: fc.integer({ min: 1, max: 20 }), total: fc.integer({ min: 0, max: 30 }), last: fc.boolean() }), { nil: null })
  const blocks = fc.oneof(fc.array(anyRow, { minLength: 1, maxLength: 20 }), fc.tuple(anyRow, fc.integer({ min: 1, max: 20 })).map(([r, n]) => Array.from({ length: n }, () => r)))
  it('any plan: centred, in the box, nothing negative, and full-size words clear of each other', () => {
    fc.assert(fc.property(blocks, fc.integer({ min: 0, max: 5 }), technique, (work, warm, tech) => {
      const rows = [...Array.from({ length: warm }, (_, i) => row(5 * (i + 1), 8, { warm: true })), ...work]
      const c = setChart(rows, { technique: tech, units, text: 'Bodyweight' })
      expect(c.bars.length).toBe(rows.length)
      const l = c.bars[0].x, r = c.bars.at(-1).x + c.bars.at(-1).w
      expect((l + r) / 2).toBeCloseTo(CHART_WIDTH / 2, 3)
      for (const b of c.bars) for (const p of [...b.parts, b.range, b.fail].filter(Boolean)) {
        expect(p.w).toBeGreaterThan(0); expect(p.h).toBeGreaterThan(0)
        expect(p.x).toBeGreaterThanOrEqual(0); expect(p.x + p.w).toBeLessThanOrEqual(CHART_WIDTH + .01)
        expect(p.y + p.h).toBeLessThanOrEqual(c.base + .01)
        expect(p.y).toBeGreaterThanOrEqual(22)
      }
      for (let i = 1; i < c.bars.length; i++) expect(c.bars[i].x).toBeGreaterThanOrEqual(c.bars[i - 1].x + c.bars[i - 1].w - .01)
      for (let i = 1; i < c.pills.length; i++) expect(c.pills[i].x).toBeGreaterThanOrEqual(c.pills[i - 1].x + c.pills[i - 1].w - .01)
      for (const p of c.pills) expect(p.w).toBeGreaterThanOrEqual(textWidth(p.text))
      for (let i = 1; i < c.labels.length; i++) {
        const before = c.labels[i - 1]
        expect(extent(c.labels[i])[0]).toBeGreaterThanOrEqual(Math.max(extent(before)[1], before.lines.at(-1)?.x2 ?? 0) - .01)
      }
    }), { numRuns: Number(process.env.PROPERTY_RUNS) || 400 })
  })
  it('has one text size, big enough to read', () => { expect(FONT).toBeGreaterThanOrEqual(11) })
})

describe('planSeconds', () => {
  it('adds the work and the rests between the sets, not the one after the last', () => {
    expect(planSeconds(flat(3))).toBe(3 * 30 + 2 * 90)
    expect(planSeconds([row(0, 45)], { mode: 'time', side: true })).toBe(90)
    expect(planSeconds([row(0, 20)], { mode: 'cardio' })).toBe(1200)
    expect(planSeconds([row(80, 8, { to: 10 })])).toBe(27)
  })
  it('counts both sides of reps and holds only, whatever flag a switch left behind', () => {
    expect(planSeconds([row(0, 20)], { mode: 'cardio', side: true })).toBe(1200)
    expect(planSeconds([row(0, 40)], { mode: 'distance', side: true })).toBe(40)
  })
  it('counts what happens inside a set: the drops, the bursts and the pauses between them', () => {
    expect(planSeconds([row(80, 20)], { technique: { type: 'restpause', total: 20, pause: 15, pauses: 4 } })).toBe(60 + 60 + 60)
    expect(planSeconds(flat(2), { technique: { type: 'dropset', count: 2, pct: 20 } })).toBe(2 * 90 + 90)
    expect(planSeconds(flat(2), { technique: { type: 'dropset', count: 2, pct: 20, last: true } })).toBe(30 + 90 + 90)
    expect(planSeconds([row(80, 9)], { technique: { type: 'cluster', size: 3, pause: 20 } })).toBe(27 + 40)
  })
})
