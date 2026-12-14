import { beforeEach, describe, expect, it } from 'vitest'
import { useStatsPick } from './stats-pick.ts'

const get = () => useStatsPick.getState()
beforeEach(() => get().reset())

describe('stats-pick', () => {
  it('starts on the defaults', () => {
    const { id, metric, basis, range } = get()
    expect({ id, metric, basis, range }).toEqual({ id: null, metric: 'top', basis: 'e1rm', range: 0 })
  })

  it('keeps the other fields when one is picked', () => {
    get().pick({ metric: 'e1rm', range: 90 })
    get().pick({ id: '0025' })
    expect(get()).toMatchObject({ id: '0025', metric: 'e1rm', range: 90, basis: 'e1rm' })
  })

  it('ignores a range or basis it does not know', () => {
    get().pick({ range: 90, basis: 'top' })
    get().pick({ range: 7, basis: 'nope' })
    expect(get()).toMatchObject({ range: 90, basis: 'top' })
  })

  it('reset restores the defaults', () => {
    get().pick({ id: 'x', metric: 'sets', basis: 'top', range: 365 })
    get().reset()
    expect(get()).toMatchObject({ id: null, metric: 'top', basis: 'e1rm', range: 0 })
  })
})
