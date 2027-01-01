import { beforeEach, describe, expect, it } from 'vitest'
import { _setLangState } from './i18n-core.ts'
import { GROUP_KEYS, canReset, changeCount, executionSummary, isCustom, mapDraft, noteBrought, resetGroup, restSummary, setsSummary, takeBack, withoutDraft } from './config-summary.ts'

beforeEach(() => _setLangState('en', null, null, null))

describe('isCustom', () => {
  it('is false for a plain slot, in every category', () => {
    for (const g of Object.keys(GROUP_KEYS)) expect(isCustom(g, { sets: 3, reps: 10, weight: 80 })).toBe(false)
  })
  it('sees what a category owns, and only that', () => {
    expect(isCustom('sets', { intensifier: { type: 'dropset' } })).toBe(true)
    expect(isCustom('rest', { intensifier: { type: 'dropset' } })).toBe(false)
    expect(isCustom('rest', { restOff: true })).toBe(true)
    expect(isCustom('progression', { prog: 'double' })).toBe(true)
  })
  it('reads a switch turned off again as untouched', () => {
    expect(isCustom('execution', { side: undefined, tempo: '', repHold: 0 })).toBe(false)
    expect(isCustom('sets', { failureSets: [], pyramid: undefined })).toBe(false)
  })
  it('keeps "off" where off is a choice', () => {
    expect(isCustom('execution', { autoHold: false })).toBe(true)
  })
  it('names no key twice', () => {
    const all = Object.values(GROUP_KEYS).flat()
    expect(new Set(all).size).toBe(all.length)
  })
})

describe('changeCount', () => {
  const open = { sets: 3, reps: 10, weight: 80 }
  it('is 0 for the same config and for a switch flipped on and off', () => {
    expect(changeCount(open, { ...open })).toBe(0)
    expect(changeCount(open, { ...open, side: undefined, backoff: undefined })).toBe(0)
  })
  it('counts settings, not keys', () => {
    expect(changeCount(open, { ...open, weight: 82.5 })).toBe(1)
    expect(changeCount({ ...open, restSec: 90 }, { ...open, restOff: true })).toBe(1)
    expect(changeCount({ ...open, lastToFailure: true }, { ...open, failureSets: 'all' })).toBe(1)
    expect(changeCount(open, { ...open, weight: 82.5, tempo: '3-1-1-0' })).toBe(2)
  })
  it('counts a set type and the numbers it starts with as one', () => {
    expect(changeCount(open, { ...open, backoff: true, backoffPct: 90 })).toBe(1)
    expect(changeCount({ ...open, backoff: true, backoffPct: 90 }, { ...open, backoff: true, backoffPct: 85 })).toBe(1)
    // Switched off again, what the draft keeps for the way back is no change.
    expect(changeCount(open, { ...open, backoff: undefined, backoffPct: 90 })).toBe(0)
  })
  it('ignores what only the open sheet keeps', () => {
    expect(changeCount(open, { ...open, pyramidDraft: [12, 10, 8] })).toBe(0)
  })
  it('counts a hold told not to start by itself', () => {
    expect(changeCount(open, { ...open, autoHold: false })).toBe(1)
  })
})

describe('the lines', () => {
  it('sets', () => {
    expect(setsSummary({})).toBe('All sets the same')
    expect(setsSummary({ intensifier: { type: 'dropset' }, lastToFailure: true }, { backoff: true })).toBe('Top set + back-off · Drop-set · Sets to failure: Last set')
    expect(setsSummary({ failureSets: [1, 3] })).toBe('Sets to failure: 1, 3')
    expect(setsSummary({ intensifier: { type: 'dropset' } }, { pyramid: true })).toBe('Pyramid')
  })
  it('execution says only what the mode can do', () => {
    expect(executionSummary({}, 'reps')).toBe('Default')
    expect(executionSummary({ side: true, tempo: '3-1-1-0' }, 'reps')).toBe('Per side · Tempo 3-1-1-0')
    expect(executionSummary({ side: true, tempo: '3-1-1-0' }, 'distance')).toBe('Default')
    expect(executionSummary({ autoHold: false }, 'time')).toBe('Holds start by themselves: Off')
  })
  it('rest', () => {
    expect(restSummary({}, { fallback: 90, warmups: 'None' })).toBe('Rest: 1:30 · Warm-ups: None')
    expect(restSummary({ restSec: 180 }, { fallback: 90 })).toBe('Rest: 3:00')
    expect(restSummary({ restOff: true }, { fallback: 90 })).toBe('Rest: No timer')
  })
})

describe('taking a choice back', () => {
  const opened = { reps: 15, repsMin: 8, weight: 80 }
  const pick = (c, over) => noteBrought('execution', c, { ...c, ...over })

  it('puts back what the choice changed, and leaves what was edited since', () => {
    const c = pick(opened, { side: true, reps: 16 })
    expect(canReset('execution', opened, c)).toBe(true)
    expect(resetGroup('execution', opened, c)).toMatchObject(opened)
    expect(resetGroup('execution', opened, { ...c, reps: 12, weight: 90 })).toMatchObject({ reps: 12, weight: 90 })
    expect(resetGroup('execution', opened, c)).not.toHaveProperty('side')
  })
  it('goes back to before the first of several choices, and no further than the last edit', () => {
    const twice = pick(pick(opened, { side: true, reps: 16 }), { reps: 18 })
    expect(resetGroup('execution', opened, twice).reps).toBe(15)
    const edited = pick({ ...pick(opened, { side: true, reps: 16 }), reps: 21 }, { reps: 22 })
    expect(resetGroup('execution', opened, edited).reps).toBe(21)
  })
  it('keeps one category’s side effects out of another’s reset, and never counts them as changes', () => {
    const c = noteBrought('progression', pick(opened, { side: true, reps: 16 }), { ...pick(opened, { side: true, reps: 16 }), prog: 'greyskull', lastToFailure: true })
    const back = resetGroup('progression', opened, c)
    expect(back).toMatchObject({ side: true, reps: 16 })
    expect(back).not.toHaveProperty('lastToFailure')
    expect(changeCount(opened, resetGroup('execution', opened, back))).toBe(0)
  })
  it('undoes one step, except where it was edited since', () => {
    const before = { prog: 'wendler', sets: 3 }, after = { prog: undefined, sets: 3, backoff: true }
    expect(takeBack(before, after, { ...after, weight: 90 })).toEqual({ prog: 'wendler', sets: 3, weight: 90 })
    expect(takeBack(before, after, { ...after, prog: 'double' }).prog).toBe('double')
  })
  it('leaves what only the open sheet keeps out of the slot', () => {
    const c = { ...pick(opened, { side: true, reps: 16 }), flatDraft: { sets: 3 }, pyramidDraft: [8] }
    expect(withoutDraft(c)).toEqual({ ...opened, side: true, reps: 16 })
  })
})

describe('mapDraft', () => {
  it('reaches what Reset remembers, not only what is on screen', () => {
    const lb = x => (x.weight == null ? x : { ...x, weight: x.weight * 2 })
    const c = noteBrought('sets', { weight: 40, sets: 1 }, { weight: 60, sets: 2, backoff: true })
    const out = mapDraft(c, lb)
    expect(out).toMatchObject({ weight: 120, sets: 2 })
    expect(resetGroup('sets', { weight: 80, sets: 1 }, out)).toMatchObject({ weight: 80, sets: 1 })
    expect(mapDraft({ weight: 5 }, lb)).toEqual({ weight: 10 })
  })
})
