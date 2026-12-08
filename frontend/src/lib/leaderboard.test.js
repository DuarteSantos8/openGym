import { describe, it, expect } from 'vitest'
import { rankRows, leaderboardOn, highlights, latestRecords, kgText, signedPct, metricText } from './leaderboard.ts'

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

const fmt = n => String(n)
const t = (k, v) => k.replace('{0}', v)

describe('formatting', () => {
  it('shows kg in the profile unit, signed for a change', () => {
    expect(kgText(100, 'kg', fmt)).toBe('100 kg')
    expect(kgText(100, 'lb', fmt)).toBe('220.5 lb')
    expect(kgText(-3, 'kg', fmt, true)).toBe('-3 kg')
    expect(kgText(2.5, 'kg', fmt, true)).toBe('+2.5 kg')
    expect(kgText(null, 'kg', fmt)).toBe('–')
  })
  it('signs percentages and words each metric', () => {
    expect(signedPct(5.2, fmt)).toBe('+5.2%')
    expect(signedPct(-1, fmt)).toBe('-1%')
    expect(signedPct(null, fmt)).toBe('–')
    expect(metricText('streak', 4, 'kg', t, fmt)).toBe('4 wk streak')
    expect(metricText('minutes', 90, 'kg', t, fmt)).toBe('90 min')
    expect(metricText('volumeKg', 1000, 'lb', t, fmt)).toBe('2205 lb')
    expect(metricText('progress', null, 'kg', t, fmt)).toBe('–')
  })
})

describe('highlights and records', () => {
  it('picks compared lifts, biggest move first', () => {
    const r = row('Ana', { lifts: [
      { id: 'a', sessions: 5, now: 105, before: 100, pct: 5 },
      { id: 'b', sessions: 1, now: 50, before: null, pct: null },
      { id: 'c', sessions: 2, now: 80, before: 100, pct: -20 },
    ] })
    expect(highlights(r, 3).map(l => l.id)).toEqual(['c', 'a'])
    expect(highlights(row('Bo'), 3)).toEqual([])
  })
  it('merges everyone\'s records newest first', () => {
    const a = row('Ana', { prList: [{ d: '2026-12-01', id: 'x' }] })
    const b = row('Bo', { prList: [{ d: '2026-12-05', id: 'y' }, { d: '2026-11-01', id: 'z' }] })
    expect(latestRecords([a, b], 2).map(r => [r.row.name, r.id])).toEqual([['Bo', 'y'], ['Ana', 'x']])
  })
})

describe('headToHead', () => {
  it('says who leads each number and each lift both trained', async () => {
    const { headToHead } = await import('./leaderboard.ts')
    const a = row('Ana', { workouts: 5, prs: 1, lifts: [{ id: 'b', sessions: 2, now: 100, before: 90, pct: 11.1 }, { id: 'x', sessions: 1, now: 50, before: null, pct: null }] })
    const b = row('Bo', { workouts: 3, prs: 1, lifts: [{ id: 'b', sessions: 3, now: 110, before: 100, pct: 10 }] })
    const h = headToHead(a, b)
    expect(h.metrics.find(m => m.metric === 'workouts').lead).toBe('a')
    expect(h.metrics.find(m => m.metric === 'prs').lead).toBe(null)
    expect(h.metrics.find(m => m.metric === 'progress').lead).toBe(null)
    expect(h.lifts.map(l => [l.id, l.lead])).toEqual([['b', 'b']])
    expect(h.score).toEqual({ a: 1, b: 1 })
  })
})

describe('standingOf', () => {
  it('finds my place and the gaps around me', async () => {
    const { standingOf } = await import('./leaderboard.ts')
    const rows = [row('Ana', { workouts: 6 }), row('Bo', { workouts: 4, me: true }), row('Cy', { workouts: 4 }), row('Di', { workouts: 1 })]
    expect(standingOf(rows)).toEqual({ rank: 2, of: 4, ahead: { name: 'Ana', by: 2 }, behind: { name: 'Di', by: 3 } })
    expect(standingOf([row('Ana', { workouts: 2, me: true })])).toEqual({ rank: 1, of: 1, ahead: null, behind: null })
    expect(standingOf([row('Ana')])).toBe(null)
  })
})

describe('boardLifts', () => {
  it('lists the lifts on the board, the most shared first', async () => {
    const { boardLifts } = await import('./leaderboard.ts')
    const l = (id, sessions) => ({ id, sessions, now: 1, before: null, pct: null })
    const rows = [row('Ana', { lifts: [l('a', 5), l('b', 1)] }), row('Bo', { lifts: [l('b', 2)] })]
    expect(boardLifts(rows).map(x => [x.id, x.people])).toEqual([['b', 2], ['a', 1]])
  })
})
