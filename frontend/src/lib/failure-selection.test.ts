import { describe, expect, it } from 'vitest'
import { failureFieldsOf, failureSetSelected, failureSetsOf, failureSuffix, hasFailurePlan } from './failure-selection.ts'
import type { FailurePlanFields, FailureSelection } from './failure-selection.ts'

// Sets to failure beyond the last one: `failureSets` is 'all' or the 1-based numbers of the sets,
// beside the `lastToFailure` flag, which is "last". Neither written means none.
// Ported from giulioleuci's engine v2 (#823-#825).

describe('what a plan says', () => {
  it('reads the flag as last, the field as written, and nothing as none', () => {
    expect(failureSetsOf({})).toEqual([])
    expect(failureSetsOf({ lastToFailure: true })).toBe('last')
    expect(failureSetsOf({ lastToFailure: false })).toEqual([])
    expect(failureSetsOf({ failureSets: 'all' })).toBe('all')
    expect(failureSetsOf({ failureSets: [3, 1, 3] })).toEqual([1, 3])
    // the field wins over a flag left beside it
    expect(failureSetsOf({ failureSets: [2], lastToFailure: true })).toEqual([2])
  })

  it('cleans what an import brings instead of throwing at it', () => {
    expect(failureSetsOf({ failureSets: [0, -1, 1.5, 'x', 2, 999] })).toEqual([2])
    expect(failureSetsOf({ failureSets: 'sometimes' })).toEqual([])
    expect(failureSetsOf({ failureSets: 7 })).toEqual([])
    expect(failureSetsOf({ failureSets: null, lastToFailure: true })).toBe('last')
    expect(failureSetsOf({ lastToFailure: 'yes' })).toEqual([])
    expect(failureSetsOf(null)).toEqual([])
    expect(failureSetsOf(undefined)).toEqual([])
  })

  it('knows whether any set goes to failure', () => {
    const plans: FailurePlanFields[] = [{}, { failureSets: [] }, { lastToFailure: true }, { failureSets: 'all' }, { failureSets: [2] }]
    expect(plans.map(hasFailurePlan)).toEqual([false, false, true, true, true])
  })

  it('selects a set by its place among the sets there are', () => {
    const at = (cfg: FailurePlanFields, count: number) => Array.from({ length: count }, (_, i) => failureSetSelected(cfg, i, count))
    expect(at({ failureSets: 'all' }, 3)).toEqual([true, true, true])
    expect(at({ lastToFailure: true }, 3)).toEqual([false, false, true])
    expect(at({ lastToFailure: true }, 5)).toEqual([false, false, false, false, true])
    expect(at({ failureSets: [1, 3] }, 4)).toEqual([true, false, true, false])
    expect(at({ failureSets: [4] }, 3)).toEqual([false, false, false])
    expect(failureSetSelected({ failureSets: 'all' }, 3, 3)).toBe(false)
    expect(failureSetSelected({ failureSets: 'all' }, -1, 3)).toBe(false)
  })

  it('summarises it as + for every set and (+) for some', () => {
    expect(failureSuffix({}, 3)).toBe('')
    expect(failureSuffix({ failureSets: 'all' }, 3)).toBe('+')
    expect(failureSuffix({ lastToFailure: true }, 3)).toBe('(+)')
    expect(failureSuffix({ lastToFailure: true }, 1)).toBe('+')
    expect(failureSuffix({ failureSets: [1, 2, 3] }, 3)).toBe('+')
    expect(failureSuffix({ failureSets: [5] }, 3)).toBe('')
    expect(failureSuffix({ failureSets: 'all' }, 0)).toBe('')
  })

  it('stores last as the flag and the rest as failureSets, and nothing for none', () => {
    expect(failureFieldsOf('last')).toEqual({ lastToFailure: true })
    expect(failureFieldsOf('all')).toEqual({ failureSets: 'all' })
    expect(failureFieldsOf([1, 3])).toEqual({ failureSets: [1, 3] })
    expect(failureFieldsOf([2, 9], 3)).toEqual({ failureSets: [2] })
    expect(failureFieldsOf([9], 3)).toEqual({})
    expect(failureFieldsOf([])).toEqual({})
    expect(failureFieldsOf(null)).toEqual({})
  })

  it('reads back what it stores', () => {
    const selections: FailureSelection[] = ['last', 'all', [1, 3], []]
    for (const sel of selections) expect(failureSetsOf(failureFieldsOf(sel))).toEqual(sel)
  })
})
