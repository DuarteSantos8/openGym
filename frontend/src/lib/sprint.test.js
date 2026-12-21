import { describe, expect, it } from 'vitest'
import { parseSprintTime, fmtSprintTime, sprintSecOf, sprintMin, split500 } from './sprint.js'

describe('sprint times', () => {
  it('reads m:ss.t, m:ss and plain seconds, a comma too', () => {
    expect(parseSprintTime('1:32.4')).toBe(92.4)
    expect(parseSprintTime('0:41')).toBe(41)
    expect(parseSprintTime('41.3')).toBe(41.3)
    expect(parseSprintTime('41,3')).toBe(41.3)
    expect(parseSprintTime(' 2:05 ')).toBe(125)
  })
  it('refuses what does not read as a time', () => {
    for (const bad of ['', '1:75', 'abc', '1:2:3', '-5', '0', null]) expect(parseSprintTime(bad)).toBeNull()
  })
  it('writes m:ss with the tenth only when there is one', () => {
    expect(fmtSprintTime(92.4)).toBe('1:32.4')
    expect(fmtSprintTime(41)).toBe('0:41')
    expect(fmtSprintTime(59.96)).toBe('1:00')
    expect(fmtSprintTime(0)).toBe('')
  })
  it('round-trips through the stored minutes', () => {
    expect(sprintSecOf({ min: sprintMin(92.4) })).toBe(92.4)
    expect(sprintSecOf({})).toBeNull()
  })
  it('the split per 500 m', () => {
    expect(split500(0.25, 41.3 / 60)).toBe(82.6)
    expect(split500(0.5, 1.5)).toBe(90)
    expect(split500(0, 1)).toBeNull()
  })
})
