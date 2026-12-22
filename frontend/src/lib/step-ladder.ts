// The rows of the number wheel (components/NumberWheel.jsx): the numbers the − and + would walk to
// from `from`, both ways, lowest first. Every load the gym can make is a row, and `from` is one even
// when it is off that grid. `step` answers the next number in a direction, or the same one at an end.
export type StepTo = (value: number, dir: 1 | -1) => number

export function stepLadder(from: number, step: StepTo, { up = 100, down = 400 }: { up?: number; down?: number } = {}): number[] {
  const start = Number.isFinite(from) && from > 0 ? from : 0
  const out = [start]
  for (let v = start, n = 0; n < down && v > 0; n++) {
    const next = step(v, -1)
    if (!(next < v)) break
    v = Math.max(0, next)
    out.unshift(v)
  }
  for (let v = start, n = 0; n < up; n++) {
    const next = step(v, 1)
    if (!(next > v)) break
    v = next
    out.push(v)
  }
  return out
}

/** The row nearest to `value`. */
export function nearestRow(ladder: number[], value: number): number {
  let best = 0
  for (let i = 1; i < ladder.length; i++) if (Math.abs(ladder[i]! - value) < Math.abs(ladder[best]! - value)) best = i
  return best
}
