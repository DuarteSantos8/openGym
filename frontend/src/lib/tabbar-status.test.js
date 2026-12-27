import { describe, expect, it } from 'vitest'
import { statusColumn, tabsOnSide } from './tabbar-side.js'

describe("a right edge that is the system's status column", () => {
  it('is told from a camera cutout by its width', () => {
    expect(statusColumn(81)).toBe(true)    // the iPhone Duo closed
    expect(statusColumn(59)).toBe(false)   // an iPhone on its side, Dynamic Island that way
    expect(statusColumn(0)).toBe(false)
    expect(statusColumn(undefined)).toBe(false)
  })

  it('takes the tabs on a closed iPhone Duo held upright, which is not a wide screen', () => {
    expect(tabsOnSide(false, 84)).toBe(true)
    expect(tabsOnSide(false, 0)).toBe(false)   // an ordinary phone held upright
    expect(tabsOnSide(true, 0)).toBe(true)
  })
})
