import { describe, expect, it } from 'vitest'
import { referenceGroups, workSetGroups } from './workout-reference-sets.js'

const set = r => ({ r, w: 60, done: true })
describe('ordinal reference groups', () => {
  const history = [set(12), set(10), set(8)]
  it('maps matching sets and preserves extra historical sets', () => {
    const mapped = referenceGroups([set(9), set(9)], history)
    expect([...mapped.byIndex.values()]).toEqual([[history[0]], [history[1]]])
    expect(mapped.extra).toEqual([history[2]])
  })
  it('maps newly added sets, leaves unmatched current sets empty', () => {
    const mapped = referenceGroups([set(9),set(9),set(9),set(9)], history)
    expect([...mapped.byIndex.values()]).toEqual(history.map(s => [s]).concat([[]]))
    expect(mapped.extra).toEqual([])
  })
  it('skips warmups and treats paired timed sides as one logical set', () => {
    const rows = [{...set(3), warmup: true}, {side:'L', done:true}, {side:'R',done:false}, set(9)]
    expect(workSetGroups(rows).map(g=>g.rows.length)).toEqual([2,1])
  })
  it('can compare every work set to the same best set', () => {
    expect([...referenceGroups([set(9),set(9)], [history[0]], true).byIndex.values()]).toEqual([[history[0]],[history[0]]])
  })
  it('leaves no data when there is no history', () => {
    expect([...referenceGroups([set(9)], []).byIndex.values()]).toEqual([[]])
  })
})
