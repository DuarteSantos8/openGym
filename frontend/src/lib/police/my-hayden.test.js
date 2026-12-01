import { describe, it, expect } from 'vitest'
import { gearShelf, SHELF } from './my-hayden.js'
import { myColour, lineColour, LINE_COLOURS, GUEST_COLOUR, weeksTrained } from './bot-look.js'

const weeksAgo = n => new Date(Date.now() - n * 7 * 864e5).toISOString().slice(0, 10)
const TODAY = '2026-12-01'

describe('My Hayden', () => {
  it('starts with nothing earned and the headband next', () => {
    const shelf = gearShelf({ police: {}, workouts: [] }, { today: TODAY })
    expect(shelf.map(i => i.id)).toEqual(SHELF.map(i => i.id))
    expect(shelf.every(i => !i.earned)).toBe(true)
    expect(shelf.find(i => i.next).id).toBe('headband')
  })

  it('moves on as kit is earned, and says how close the next one is', () => {
    const S = { police: { results: [{ id: 'beep', v: '6.4', at: '2026-11-20' }] }, workouts: [{ id: 'w1', d: '2026-11-30' }], dayPlan: {}, routines: [], week: {} }
    const shelf = gearShelf(S, { today: TODAY })
    expect(shelf.find(i => i.id === 'headband').earned).toBe(true)
    expect(shelf.find(i => i.next).id).toBe('whistle')
    expect(shelf.find(i => i.id === 'bolt').progress.text).toMatch(/^Closest: beep \d+%$/)
    expect(shelf.find(i => i.id === 'badge').progress.text).toBe('0 of 6 at the mark')
  })

  it('keeps the colour a member picked, and grey for a guest', () => {
    expect(myColour({ botColour: LINE_COLOURS[4] }, 'u1')).toBe(LINE_COLOURS[4])
    expect(myColour({ botColour: '#123456' }, 'u1')).toBe(lineColour('u1'))
    expect(myColour({}, 'u1')).toBe(lineColour('u1'))
    expect(myColour({ botColour: LINE_COLOURS[4] }, null)).toBe(GUEST_COLOUR)
  })

  it('counts different weeks, not sessions', () => {
    expect(weeksTrained({ workouts: [{ d: weeksAgo(0) }, { d: weeksAgo(0) }, { d: weeksAgo(1) }] })).toBe(2)
  })
})
