// The values the number wheel walks for a number the − and + step: `next(v, ±1)` is the same step the
// buttons take (a weight walks the dumbbells you own or the loadable plates, reps go by one), so
// the wheel lands only on numbers a tap could have reached. It is centred on the value it opens
// at, `reach` steps either way, so each step keeps a finger's width on a phone instead of a whole
// 0–300 kg range on one wheel. A step that stops moving (0 at the bottom, the heaviest
// bell you own) ends that side.
export type StepFn = (value: number, dir: 1 | -1) => number

export const LADDER_REACH = 30

export function stepLadder(value: number, next: StepFn, reach: number = LADDER_REACH): number[] {
  const start = Number.isFinite(value) && value > 0 ? value : 0
  const walk = (dir: 1 | -1): number[] => {
    const out: number[] = []
    let v = start
    for (let i = 0; i < reach; i++) {
      const n = next(v, dir)
      if (!Number.isFinite(n) || n < 0 || (dir > 0 ? n <= v : n >= v)) break
      out.push(n)
      v = n
    }
    return out
  }
  return [...walk(-1).reverse(), start, ...walk(1)]
}

// The ladder position nearest to `value`, for a number typed in by hand between two steps.
export function nearestRung(ladder: number[], value: number): number {
  let best = 0
  ladder.forEach((v, i) => { if (Math.abs(v - value) < Math.abs((ladder[best] ?? 0) - value)) best = i })
  return best
}
