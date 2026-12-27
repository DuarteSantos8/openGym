// A slot edited in the exercise sheet keeps the fields the sheet does not know (a newer version's
// training max, failure plan), and loses the ones the sheet cleared on purpose.
import { describe, expect, it } from 'vitest'
import { EDITOR_KEYS, keepUntouched, mergeSlotEdit } from './slot-edit.ts'

describe('mergeSlotEdit', () => {
  it('keeps a field the sheet does not manage', () => {
    const out = mergeSlotEdit({ id: '0025', sets: 3, reps: 5, weight: 60, futureField: { a: 1 }, sg: 'g1' }, { sets: 4, reps: 5, weight: 62.5, mode: 'reps' })
    expect(out).toEqual({ id: '0025', sets: 4, reps: 5, weight: 62.5, mode: 'reps', futureField: { a: 1 }, sg: 'g1' })
  })

  it('drops a managed field the sheet left out', () => {
    const out = mergeSlotEdit({ id: '0025', sets: 3, reps: 5, deloadFactor: 0.8, restMin: 45, lastToFailure: true, backoff: true, pyramid: [8, 6] }, { sets: 3, reps: 5 })
    expect(out).toEqual({ id: '0025', sets: 3, reps: 5 })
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

describe('keepUntouched', () => {
  // A slot under the routine's double progression: no range of its own, a set ceiling left from another rule.
  const slot = { id: '0025', sets: 3, reps: 10, weight: 60, setsMax: 5, deloadFactor: 0.9, dbLoad: 'each' }
  const opened = { sets: 3, mode: 'reps', reps: 10, repsMin: 8, weight: 60 }

  it('an edit of the rest leaves the fields nobody touched as they were', () => {
    const { id: _id, ...was } = slot
    expect(keepUntouched(slot, { ...opened, restSec: 180 }, opened)).toEqual({ ...was, restSec: 180 })
  })

  it('so does one of the sets or the weight, and what was edited is as edited', () => {
    expect(keepUntouched(slot, { ...opened, sets: 4, weight: 62.5 }, opened)).toMatchObject({ sets: 4, weight: 62.5, setsMax: 5 })
  })

  it('a rest taken off is gone', () => {
    expect(keepUntouched({ ...slot, restSec: 90 }, opened, { ...opened, restSec: 90 })).not.toHaveProperty('restSec')
  })

  // An older app writes its own field next to one it does not know, and the sheet shows the one that wins.
  it.each([
    [{ lastToFailure: true, failureSets: [1, 3] }, { failureSets: [1, 3] }],
    [{ warmupSets: 2, warmup: 'auto' }, { warmup: 'auto' }],
    [{ restOff: true, restSec: 90 }, { restSec: 90 }],
  ])('a choice taken off does not bring back the one it hid: %j', (both, shown) => {
    const out = keepUntouched({ ...slot, ...both }, opened, { ...opened, ...shown })
    for (const k of Object.keys(both)) expect(out).not.toHaveProperty(k)
    expect(keepUntouched({ ...slot, ...both }, { ...opened, ...shown, weight: 65 }, { ...opened, ...shown })).toMatchObject(both)
  })

  it('with the reps, the mode or the rule changed the sheet has the last word', () => {
    for (const edit of [{ reps: 12 }, { mode: 'time' }, { prog: 'linear' }]) {
      const cfg = { ...opened, ...edit }
      expect(keepUntouched(slot, cfg, opened)).toEqual(cfg)
    }
  })

  it('without a slot or an opening state it is the sheet’s config', () => {
    expect(keepUntouched(null, opened, opened)).toBe(opened)
    expect(keepUntouched(slot, opened, undefined)).toBe(opened)
  })
})
