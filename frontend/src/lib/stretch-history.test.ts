import { describe, expect, it } from 'vitest'
import type { SetRow, Workout } from '../types/model.ts'
import type { StretchPlan } from './stretch.ts'
import { stretchHistory } from './stretch-history.ts'

const plan: StretchPlan = {
  key: 'front', sets: 2, sec: 30, restSec: 120, side: true, warmup: false,
  depth: 'scale', labels: ['High', 'Blocks', 'One block', 'Floor'],
}
function session(day: number, sets: SetRow[], change: Partial<StretchPlan> = {}): Workout {
  return {
    id: 'w' + day, d: '2026-03-0' + day,
    entries: [{ id: 'split', target: { mode: 'time', stretch: { ...plan, ...change } }, sets }],
  }
}
const left = { side: 'L', done: true, sec: 25, stretch: { entry: 2, hold: 3, depth: 5, intensity: 0 } }
const right = { side: 'R', done: true, sec: 32, stretch: { hold: 4, depth: 8 } }

describe('stretch history', () => {
  it('compares matching holds by side and date, leaving a skipped answer blank and keeping zero', () => {
    const log = [session(2, [left, right, { ...left, sec: 40 }]), session(1, [right])]
    const time = stretchHistory(log, 'split', 'sec')
    expect(time.sets).toEqual([1, 2])
    expect(time.groups[0]?.points).toMatchObject([
      { d: '2026-03-01', n: 1, values: { R: 32 } },
      { d: '2026-03-02', n: 1, values: { L: 25, R: 32 } },
      { d: '2026-03-02', n: 2, values: { L: 40 } },
    ])
    expect(stretchHistory(log, 'split', 'intensity').groups[0]?.points.map(p => p.values)).toEqual([{ L: 0 }, { L: 0 }])
    expect(stretchHistory(log, 'split', 'entry').groups[0]?.points.map(p => p.values)).toEqual([{ L: 2 }, { L: 2 }])
    expect(stretchHistory(log, 'split', 'hold').groups[0]?.points.map(p => p.values)).toEqual([{ R: 4 }, { L: 3, R: 4 }, { L: 3 }])
  })

  it('skips warm-up rows, unfinished holds and ordinary timed exercises', () => {
    const log = [session(1, [{ ...left, warmup: true }], { warmup: true }), session(2, [{ ...left, warmup: true },
      { ...right, phase: 'warmup' }, { ...left, done: false }])]
    log.push({ id: 'timed', d: '2026-03-03', entries: [{ id: 'split', target: { mode: 'time' }, sets: [left] }] })
    expect(stretchHistory(log, 'split', 'sec').groups).toEqual([])
    expect(stretchHistory([session(1, [left])], 'pike', 'depth').groups).toEqual([])
  })

  it('includes a hold promoted from a warm-up template', () => {
    const log = [session(1, [{ ...left, warmup: true }, right], { warmup: true })]
    expect(stretchHistory(log, 'split', 'depth').groups[0]?.points.map(p => p.values)).toEqual([{ R: 8 }])
  })

  it('combines both and per-side readings from the same workout and hold', () => {
    const w = session(1, [{ done: true, sec: 35, stretch: { depth: 4 } }], { side: false })
    w.entries.push(...session(1, [left, right]).entries)
    const points = stretchHistory([w], 'split', 'depth').groups[0]?.points
    expect(points?.map(p => p.values)).toEqual([{ both: 4, L: 5, R: 8 }])
  })

  it('keeps scale edits, milestones and units separate, with the most recent reference first', () => {
    const single = { done: true, sec: 15, stretch: { depth: 1 } }
    const log = [
      session(1, [left]), session(2, [left], { labels: ['High', 'Chair', 'Low', 'Floor'] }),
      session(3, [single], { depth: 'milestone', labels: ['Chair', 'Floor'] }),
      session(4, [single], { depth: 'deg' }), session(5, [right], { sec: 40 }),
      session(6, [{ ...single, stretch: { depth: 0 } }], { depth: 'cm' }),
      session(7, [left], { depth: 'off' }),
    ]
    const { groups } = stretchHistory(log, 'split', 'depth')
    expect(groups.map(g => g.plan.depth)).toEqual(['cm', 'scale', 'deg', 'milestone', 'scale'])
    expect(groups[0]?.points[0]?.values).toEqual({ both: 0 })
    expect(groups[1]?.points.map(p => p.values)).toEqual([{ L: 5 }, { R: 8 }])
    expect(stretchHistory(log, 'split', 'sec').groups[0]?.points).toHaveLength(7)
  })
})
