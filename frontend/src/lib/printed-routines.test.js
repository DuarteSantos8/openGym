import { describe, expect, it } from 'vitest'
import { printedRoutines } from './printed-routines.js'
import { planPrintHTML } from './plan-share.js'
import { printedExerciseIds } from './print-pictures.js'

// #1555: last block's routines, filed in the Archive folder, stay off the printed plan.
const ex = id => [{ id, sets: 3, reps: 8 }]
const S = () => ({
  unit: 'kg', week: { 1: ['a'] }, routines: [
    { id: 'a', name: 'Push', ex: ex('0025') },
    { id: 'b', name: 'Old pull', folder: 'Archive', ex: ex('0017') },
    { id: 'c', name: 'Old legs', folder: ' archive ', ex: ex('0032') },
    { id: 'd', name: 'Empty', ex: [] },
    { id: 'e', name: 'Arms', folder: 'Extras', ex: ex('0068') },
  ],
})

describe('printedRoutines', () => {
  it('leaves out the archive, any case, and routines without exercises', () => {
    expect(printedRoutines(S()).map(r => r.id)).toEqual(['a', 'e'])
  })
  it('keeps an archived routine the week or the rotation still names', () => {
    const s = S(); s.week[3] = ['b']
    expect(printedRoutines(s).map(r => r.id)).toEqual(['a', 'b', 'e'])
    const r = S(); r.scheduleMode = 'rotation'; r.rotation = { id: 'rot', sequence: ['c', 'rest', 'a'] }
    expect(printedRoutines(r).map(x => x.id)).toEqual(['a', 'c', 'e'])
  })
  it('the page and its pictures follow it; one routine printed on its own still prints', () => {
    const html = planPrintHTML(S(), '')
    expect(html).toContain('Push')
    expect(html).not.toContain('Old pull')
    expect(printedExerciseIds(S())).not.toContain('0017')
    expect(planPrintHTML(S(), '', { routineId: 'b' })).toContain('Old pull')
    expect(printedExerciseIds(S(), 'b')).toEqual(['0017'])
  })
})
