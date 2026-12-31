import { describe, expect, it } from 'vitest'
import { ALL_EQUIPMENT } from './equipment.js'
import { isLoadedEq } from './exercises.ts'

// Issue #393: clubbell and macebell are real loaded tools with no catalogue entries yet.
describe('clubbell and macebell', () => {
  it('keeps both on the equipment list, whether the catalogue uses them or not', () => {
    expect(ALL_EQUIPMENT).toEqual(expect.arrayContaining(['clubbell', 'macebell']))
  })

  it('treats a set on either as a loaded set', () => {
    expect(isLoadedEq({ eq: 'clubbell' })).toBe(true)
    expect(isLoadedEq({ eq: 'macebell' })).toBe(true)
    expect(isLoadedEq({ eq: 'kettlebell' })).toBe(true)
  })
})

// The catalogue's landmine, weight plate and sandbag lifts were read as work with no load.
describe('landmine, weight plate and sandbag', () => {
  it('are loads of their own', () => {
    for (const eq of ['landmine', 'weight plate', 'sandbag']) expect(isLoadedEq({ eq })).toBe(true)
  })

  it('leaves gear with no load to enter alone', () => {
    for (const eq of ['suspension trainer', 'stability ball', 'wheel roller', 'rope']) expect(isLoadedEq({ eq })).toBe(false)
  })
})
