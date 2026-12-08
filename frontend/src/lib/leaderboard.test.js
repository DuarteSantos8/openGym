import { describe, it, expect } from 'vitest'
import { rankRows, leaderboardOn } from './leaderboard.ts'

const row = (name, extra = {}) => ({
  id: 'u_' + name, name, me: false, workouts: 0, activeDays: 0, minutes: 0, volumeKg: 0, sets: 0, prs: 0, streak: 0, progress: null, ...extra,
})

describe('rankRows', () => {
  it('ranks highest first and lets ties share a rank', () => {
    const r = rankRows([row('Ana', { workouts: 3 }), row('Bo', { workouts: 5 }), row('Cy', { workouts: 3 }), row('Di', { workouts: 1 })], 'workouts')
    expect(r.map(x => [x.row.name, x.rank])).toEqual([['Bo', 1], ['Ana', 2], ['Cy', 2], ['Di', 4]])
  })

  it('puts people without a value last, unranked, and keeps negative progress ranked', () => {
    const r = rankRows([row('Ana'), row('Bo', { progress: -2.5 }), row('Cy', { progress: 4 })], 'progress')
    expect(r.map(x => [x.row.name, x.rank, x.value])).toEqual([['Cy', 1, 4], ['Bo', 2, -2.5], ['Ana', 0, null]])
  })

  it('does not change the rows it was given', () => {
    const rows = [row('Bo', { prs: 1 }), row('Ana', { prs: 2 })]
    rankRows(rows, 'prs')
    expect(rows.map(x => x.name)).toEqual(['Bo', 'Ana'])
  })
})

describe('leaderboardOn', () => {
  it('reads the config flag', () => {
    expect(leaderboardOn(null)).toBe(false)
    expect(leaderboardOn({})).toBe(false)
    expect(leaderboardOn({ leaderboard: { on: true, joined: false } })).toBe(true)
  })
})
