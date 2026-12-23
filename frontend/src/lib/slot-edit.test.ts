// A slot edited in the exercise sheet keeps the fields the sheet does not know (a newer version's
// training max, failure plan), and loses the ones the sheet cleared on purpose.
import { describe, expect, it } from 'vitest'
import { EDITOR_KEYS, mergeSlotEdit } from './slot-edit.ts'

describe('mergeSlotEdit', () => {
  it('keeps a field the sheet does not manage', () => {
    const out = mergeSlotEdit({ id: '0025', sets: 3, reps: 5, weight: 60, futureField: { a: 1 }, sg: 'g1' }, { sets: 4, reps: 5, weight: 62.5, mode: 'reps' })
    expect(out).toEqual({ id: '0025', sets: 4, reps: 5, weight: 62.5, mode: 'reps', futureField: { a: 1 }, sg: 'g1' })
  })

  it('drops a managed field the sheet left out', () => {
    const out = mergeSlotEdit({ id: '0025', sets: 3, reps: 5, deloadFactor: 0.8, restMin: 45, lastToFailure: true, backoff: true, pyramid: [8, 6] }, { sets: 3, reps: 5 })
    expect(out).toEqual({ id: '0025', sets: 3, reps: 5 })
  })

  it('right side first, switched off again, is gone from the slot', () => {
    expect(mergeSlotEdit({ sets: 3, side: true, sideOrder: 'RL' }, { sets: 3, side: true })).toEqual({ sets: 3, side: true })
  })

  it('the sheet wins over the old value of a field it writes', () => {
    expect(mergeSlotEdit({ prog: 'double', note: 'old' }, { prog: 'linear', note: 'new' })).toEqual({ prog: 'linear', note: 'new' })
  })

  it('a new slot is just the sheet’s config', () => {
    expect(mergeSlotEdit(null, { sets: 3 })).toEqual({ sets: 3 })
  })

  it('takes its own list of managed keys', () => {
    expect(mergeSlotEdit({ sg: 'g', x: 1, sets: 2 }, { sets: 3 }, [...EDITOR_KEYS, 'sg'])).toEqual({ x: 1, sets: 3 })
  })
})
