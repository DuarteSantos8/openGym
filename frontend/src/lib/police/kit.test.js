import { describe, it, expect } from 'vitest'
import { kitOf, gearOf, newKit, commendations, KIT, lastCheck } from './kit.js'

const W = d => ({ id: d, d, start: Date.parse(d + 'T07:00:00Z'), routineIds: [], entries: [] })

describe('kit', () => {
  it('nothing for opening the app; the headband for the first session', () => {
    const S = { police: { joined: '2026-11-27' }, workouts: [] }
    expect(gearOf(S, '2026-11-27')).toEqual([])
    const after = { ...S, workouts: [W('2026-11-27')] }
    expect(gearOf(after, '2026-11-27')).toEqual(['headband'])
    expect(newKit(S, after, '2026-11-27').map(k => k.id)).toEqual(['headband'])
  })
  it('a standard at the pass mark earns the bolt; all six, the badge; passing, the cap', () => {
    const results = [
      { id: 'grip', v: { left: 34, right: 33 }, at: '2026-11-01' }, { id: 'bridge', v: 95, at: '2026-11-01' }, { id: 'jump', v: 41, at: '2026-11-01' },
      { id: 'pushups', v: 26, at: '2026-11-01' }, { id: 'illinois', v: 19.2, at: '2026-11-01' }, { id: 'beep', v: '7.3', at: '2026-11-01' },
    ]
    const k = kitOf({ police: { results }, workouts: [] }, '2026-11-02')
    expect(k.find(x => x.id === 'bolt').got).toBe(true)
    expect(k.find(x => x.id === 'badge').got).toBe(true)
    expect(k.find(x => x.id === 'cap').got).toBe(false)
    expect(kitOf({ police: { results, afterTest: 'passed' }, workouts: [] }, '2026-12-08').find(x => x.id === 'cap').got).toBe(true)
  })
  it('lists every piece in order with how it is earned', () => {
    expect(KIT.map(k => k.id)).toEqual(['headband', 'whistle', 'bolt', 'stripes', 'badge', 'cap', 'medal'])
    expect(KIT.every(k => k.how && k.name)).toBe(true)
  })
})

describe('commendations', () => {
  it('a best beats every earlier attempt; the first attempt is where you started', () => {
    const c = commendations([{ id: 'pushups', v: 18, at: '2026-11-01' }, { id: 'pushups', v: 17, at: '2026-11-08' }, { id: 'pushups', v: 22, at: '2026-11-15' }])
    expect(c).toHaveLength(1)
    expect(c[0]).toMatchObject({ kind: 'pb', std: 'pushups', at: '2026-11-15', title: 'Push-ups best', value: '22 reps' })
  })
  it('a faster Illinois time is a best', () => {
    const c = commendations([{ id: 'illinois', v: 21.4, at: '2026-11-01' }, { id: 'illinois', v: 20.1, at: '2026-11-15' }])
    expect(c.map(x => x.title)).toEqual(['Illinois run best'])
  })
  it('beep clubs: one for the highest new level, newest first', () => {
    const c = commendations([{ id: 'beep', v: '6.4', at: '2026-11-01' }, { id: 'beep', v: '7.2', at: '2026-11-15' }, { id: 'beep', v: '6.9', at: '2026-11-22' }])
    expect(c.filter(x => x.kind === 'club').map(x => x.title)).toEqual(['Level 7 club', 'Level 6 club'])
    expect(c[0].at).toBe('2026-11-15')
  })
})

describe('lastCheck', () => {
  it('the latest day with results, and what moved against the attempt before', () => {
    const c = lastCheck([
      { id: 'pushups', v: 19, at: '2026-11-17' }, { id: 'illinois', v: 21.4, at: '2026-11-17' },
      { id: 'pushups', v: 22, at: '2026-11-24' }, { id: 'illinois', v: 20.8, at: '2026-11-24' }, { id: 'bridge', v: 70, at: '2026-11-24' },
    ])
    expect(c.at).toBe('2026-11-24')
    expect(c.moves).toEqual([{ id: 'pushups', better: true, text: '+3 push-ups' }, { id: 'illinois', better: true, text: '0.6 s faster agility' }])
  })
  it('nothing logged: null; a first check has nothing to move against', () => {
    expect(lastCheck([])).toBeNull()
    expect(lastCheck([{ id: 'jump', v: 31, at: '2026-11-24' }]).moves).toEqual([])
  })
})
