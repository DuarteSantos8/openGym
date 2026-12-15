import { describe, expect, it } from 'vitest'
import { makeWarmupAt, makeWorkAt, rowAfterPhaseMove } from './history.ts'
import { nextSetAfter } from './spoken-cues.js'

// A row made a warm-up or a work set moves to the edge of the warm-ups and the rows it passes
// shift by one. A running rest points at its set by index (timer.forSet), so the workout screen
// moves it with rowAfterPhaseMove (views/Workout.jsx phaseActiveSet).

const warm = (w, done = false) => ({ w, r: 5, done, phase: 'warmup', warmup: true })
const work = (w, done = false) => ({ w, r: 8, done })

describe('rowAfterPhaseMove', () => {
  it('maps every row to where makeWorkAt puts it', () => {
    const rows = [warm(20), warm(30, true), work(60), work(65)]
    const next = makeWorkAt(rows, 0)
    for (let j = 0; j < rows.length; j++) expect(next[rowAfterPhaseMove(rows, 0, j)]).toMatchObject({ w: rows[j].w })
  })
  it('maps every row to where makeWarmupAt puts it', () => {
    const rows = [warm(20, true), work(60), work(65), work(70)]
    const next = makeWarmupAt(rows, 2)
    for (let j = 0; j < rows.length; j++) expect(next[rowAfterPhaseMove(rows, 2, j)]).toMatchObject({ w: rows[j].w })
  })
  it('keeps a missing index missing', () => {
    expect(rowAfterPhaseMove([warm(20), work(60)], 0, null)).toBe(null)
  })
  it("a superset rest keeps naming the member's own next set after a warm-up above turns into work", () => {
    // The second warm-up was ticked first, so its rest runs for row 1; then the open first
    // warm-up is counted as a working set and the ticked one moves up to row 0.
    const rows = [warm(20), warm(30, true), work(60)]
    const moved = makeWorkAt(rows, 0)
    const active = { cur: 0, entries: [{ id: 'a', sg: 1, sets: moved }, { id: 'b', sg: 1, sets: [work(40)] }] }
    expect(nextSetAfter(active, 0, rowAfterPhaseMove(rows, 0, 1))).toEqual({ idx: 0, i: 1 })
    // The stale index read a work row and handed off to the partner.
    expect(nextSetAfter(active, 0, 1)).toEqual({ idx: 1, i: 0 })
  })
})
