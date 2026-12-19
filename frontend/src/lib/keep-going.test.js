import { describe, expect, it } from 'vitest'
import { extrasFor } from './keep-going.js'

const tick = () => [{ w: 20, r: 10, done: true }]
const w = (d, routineIds, entries) => ({ d, start: Date.parse(d + 'T12:00:00'), routineIds, entries })
const S = routines => ({
  routines,
  customEx: [{ id: 'fly' }, { id: 'dip' }],
  workouts: [
    w('2026-12-01', ['push'], [{ id: 'bench', rid: 'push', sets: tick() }, { id: 'fly', sets: tick() }]),
    w('2026-12-02', ['push'], [{ id: 'bench', rid: 'push', sets: tick() }, { id: 'fly', sets: tick() }, { id: 'dip', sets: tick() }]),
    w('2026-12-03', [], [{ id: 'fly', sets: tick() }]),
  ],
})

describe('extra exercises on the finish sheet', () => {
  const routines = [{ id: 'push', ex: [{ id: 'bench' }] }]

  it('counts an extra once per session and leaves out what the routine has', () => {
    expect(extrasFor(S(routines))).toEqual([
      { id: 'fly', n: 2, last: Date.parse('2026-12-02T12:00:00') },
      { id: 'dip', n: 1, last: Date.parse('2026-12-02T12:00:00') },
    ])
  })

  it('leaves out today, exercises the routine gained, and deleted routines', () => {
    expect(extrasFor(S(routines), { exclude: ['fly'] })).toEqual([
      { id: 'dip', n: 1, last: Date.parse('2026-12-02T12:00:00') },
    ])
    const gained = [{ id: 'push', ex: [{ id: 'bench' }, { id: 'fly' }] }]
    expect(extrasFor(S(gained)).map(x => x.id)).toEqual(['dip'])
    expect(extrasFor(S([]))).toEqual([])
  })

  it('caps the list and never counts a freestyle session', () => {
    expect(extrasFor(S(routines), { limit: 1 }).map(x => x.id)).toEqual(['fly'])
    expect(extrasFor({ routines, workouts: [w('2026-12-04', [], [{ id: 'fly', sets: tick() }])] })).toEqual([])
  })
})

describe('extra exercise suggestions: retired plans and warm-ups', () => {
  const routines = [{ id: 'push', ex: [{ id: 'bench' }] }]
  it('skips a combined session when any one of its routines is gone', () => {
    const st = S(routines)
    st.workouts.push(w('2026-12-04', ['push', 'deleted'], [{ id: 'fly', sets: tick() }]))
    expect(extrasFor(st)).toEqual([
      { id: 'fly', n: 2, last: Date.parse('2026-12-02T12:00:00') },
      { id: 'dip', n: 1, last: Date.parse('2026-12-02T12:00:00') },
    ])
  })

  it('does not count a session whose only work on an exercise was a finished warm-up', () => {
    const st = S(routines)
    st.workouts.push(w('2026-12-04', ['push'], [{ id: 'fly', sets: [{ w: 20, r: 10, warmup: true, done: true }] }]))
    expect(extrasFor(st)[0].n).toBe(2)
  })
})

describe('extra exercise suggestions: entries explicitly marked extra', () => {
  it('counts a completed extra: true entry even when the linked routine now has that exercise', () => {
    const routines = [{ id: 'push', ex: [{ id: 'dip' }] }]
    const st = S(routines)
    st.workouts = [w('2026-12-04', ['push'], [{ id: 'dip', rid: 'push', extra: true, sets: tick() }])]
    expect(extrasFor(st)).toEqual([{ id: 'dip', n: 1, last: Date.parse('2026-12-04T12:00:00') }])
  })
})

