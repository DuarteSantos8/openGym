import { describe, expect, it } from 'vitest'
import { shortcutFor, savedShortcuts, shortcutState } from './directions.js'

describe('Local search shortcuts', () => {
  it.each([
    ['Where are my workouts?', 'plan', 'routines'],
    ['What am I doing today?', 'today'],
    ['Previous workout', 'history'],
    ['Change my schedule', 'plan', 'schedule'],
    ['How much did I lift?', 'progress'],
    ['  BAND   exercises! ', 'library', 'band'],
  ])('%s uses a known section', (phrase, id, action) => {
    const destination = { id, route: '/existing' }
    const match = shortcutFor(phrase, [destination])
    expect(match.route).toBe('/existing')
    expect(match.action).toBe(action)
    expect(destination).toEqual({ id, route: '/existing' })
    expect(shortcutFor(phrase, [])).toBeUndefined()
  })
  it('only promotes saved actions that can still open and refreshes each handoff', () => {
    const items = [{ id: 'plan', route: '/plan' }]
    const pins = ['schedule', 'routines'].map(q => shortcutFor(q, items).id)
    expect(new Set(pins).size).toBe(2)
    expect(savedShortcuts(items, [...pins, 'open-band', 'untrusted']).map(i => i.action)).toEqual(['routines', 'schedule'])
    expect(savedShortcuts([], pins)).toEqual([])
    expect(shortcutState('band').librarySearch.id).not.toBe(shortcutState('band').librarySearch.id)
  })
  it('leaves normal exercise text and unrelated questions alone', () => {
    expect(shortcutFor('band bench press', [{ id: 'library' }])).toBeUndefined()
    expect(shortcutFor('where do I change my schedule reminder?', [{ id: 'plan' }])).toBeUndefined()
  })
})
