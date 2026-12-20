// "Count warm-ups in volume" (#719): off is the app's own rule, work sets only; on, every number
// that says "volume" counts the done warm-ups too. The saved `vol` never changes, so the switch
// can go back and forth without touching history. Records and progression never read warm-ups.
import { describe, expect, it } from 'vitest'
import { workoutVolume, sessionVolume, lifetimeVolume, countsWarmups } from './history.js'
import { totalsOf, reportData } from './report.js'
import { exerciseHistory } from './exercise-history.js'
import { insightsFor, sessionInsights } from './coach-insights.js'
import { workoutCardModel } from './workout-card.js'
import { workoutText } from './workout-text.js'
import { shareCardModel } from './share-card.js'

const BENCH = '0025'
const warm = (w, r, done = true) => ({ w, r, done, phase: 'warmup', warmup: true })
const work = (w, r, done = true) => ({ w, r, done })
// 2 done warm-ups (20×10 + 40×5 = 400), 1 skipped (60×3), 2 work sets (60×5 ×2 = 600).
const session = (d, extra = {}) => ({
  id: d, d, name: 'Push', start: Date.parse(d + 'T10:00:00'), end: Date.parse(d + 'T11:00:00'),
  entries: [{ id: BENCH, target: { sets: 2, reps: 5 }, sets: [warm(20, 10), warm(40, 5), warm(60, 3, false), work(60, 5), work(60, 5)] }],
  vol: 600, prs: [], ...extra,
})
const profile = (on, workouts = [session('2026-10-01'), session('2026-10-08')]) =>
  ({ unit: 'kg', volumeWarmups: on, workouts, bodyweight: [], routines: [], exWeights: {} })

describe('workoutVolume and the warm-up switch', () => {
  it('leaves warm-ups out unless asked, and never counts one that was not done', () => {
    const w = session('2026-10-01')
    expect(workoutVolume(w)).toBe(600)
    expect(workoutVolume(w, { warmups: true })).toBe(1000)
  })

  it('reads the profile: off unless switched on', () => {
    expect(countsWarmups({})).toBe(false)
    expect(countsWarmups({ volumeWarmups: true })).toBe(true)
    expect(sessionVolume(session('2026-10-01'), profile(false))).toBe(600)
    expect(sessionVolume(session('2026-10-01'), profile(true))).toBe(1000)
  })

  it('a legacy record without entries keeps its cached number either way', () => {
    expect(sessionVolume({ vol: 1234 }, profile(true))).toBe(1234)
    expect(sessionVolume({}, profile(true))).toBe(0)
  })

  it('a per-side warm-up counts each side, as a work set does', () => {
    const w = { entries: [{ id: BENCH, sets: [{ ...warm(0, 0), sides: { L: { w: 10, r: 5, done: true }, R: { w: 12, r: 5, done: true } } }] }] }
    expect(workoutVolume(w, { warmups: true })).toBe(110)
    expect(workoutVolume(w)).toBe(0)
  })

  it('adds up a lifetime the same way', () => {
    expect(lifetimeVolume(profile(false))).toBe(1200)
    expect(lifetimeVolume(profile(true))).toBe(2000)
    expect(lifetimeVolume(profile(false, [session('2026-10-01'), { d: '2020-01-01', vol: 5000 }]))).toBe(5600)
    expect(lifetimeVolume({})).toBe(0)
  })
})

describe('every reader follows it', () => {
  it('the performance report', () => {
    const S = profile(true)
    expect(totalsOf(S.workouts).volume).toBe(1200)
    expect(totalsOf(S.workouts, [], S).volume).toBe(2000)
    const R = reportData(S, { range: 'custom', from: '2026-09-28', to: '2026-10-10', today: '2026-10-10' })
    expect(R.totals.volume).toBe(2000)
    expect(R.buckets.buckets.reduce((n, b) => n + b.volume, 0)).toBe(2000)
    expect(R.calendar.reduce((n, c) => n + c.volume, 0)).toBe(2000)
    expect(reportData(profile(false), { range: 'custom', from: '2026-09-28', to: '2026-10-10', today: '2026-10-10' }).totals.volume).toBe(1200)
  })

  it('the exercise history: the session volume, never the best or the sets', () => {
    const on = exerciseHistory(profile(true), BENCH)
    const off = exerciseHistory(profile(false), BENCH)
    expect(off.sessions[0].volume).toBe(600)
    expect(on.sessions[0].volume).toBe(1000)
    expect(on.best).toBe(off.best)
    expect(on.sessions[0].sets).toEqual(off.sessions[0].sets)
  })

  it('the coach quotes the number the app shows', () => {
    expect(insightsFor(profile(false)).volume).toBe(1200)
    expect(insightsFor(profile(true)).volume).toBe(2000)
    const S = profile(true)
    expect(sessionInsights(S, S.workouts[1]).now.volume).toBe(1000)
  })

  it('the share card and Copy as text', () => {
    const w = session('2026-10-01')
    const vol = m => m.stats.find(s => s.label === 'Volume').value
    expect(vol(workoutCardModel(w, { unit: 'kg', nameOf: () => 'Bench' }))).toBe('600 kg')
    expect(vol(workoutCardModel(w, { unit: 'kg', nameOf: () => 'Bench', warmups: true }))).toBe('1,000 kg')
    expect(workoutText(w, { unit: 'kg', nameOf: () => 'Bench' })).toContain('600 kg')
    expect(workoutText(w, { unit: 'kg', nameOf: () => 'Bench', warmups: true })).toContain('1,000 kg')
  })

  it('an unmarked row with no entries but a saved volume counts that volume everywhere', () => {
    // What an older client's unit switch leaves: the number survives, the sets do not.
    const old = { id: 'old', d: '2026-01-01', entries: [], vol: 1500, prs: [] }
    const empty = { id: 'empty', d: '2026-01-02', entries: [], vol: 0, prs: [] }
    const S = profile(true, [old, empty])
    expect(sessionVolume(old, S)).toBe(1500)
    expect(sessionVolume(empty, S)).toBe(0)
    expect(lifetimeVolume(S)).toBe(1500)
  })

  it('counts a volume saved as text on an unmarked summary row', () => {
    const old = { id: 'old', d: '2026-01-01', entries: [], vol: '1500', prs: [] }
    const S = profile(true, [old])
    expect(sessionVolume(old, S)).toBe(1500)
    expect(lifetimeVolume(S)).toBe(1500)
  })

  it('a summary row shows its saved volume either way, having no sets to add up', () => {
    const w = { id: 'old', d: '2026-01-01', name: 'Imported', entries: [], vol: 1500, volumeOnly: true, prs: [] }
    const vol = m => m.stats.find(s => s.label === 'Volume').value
    for (const warmups of [false, true]) {
      expect(vol(workoutCardModel(w, { unit: 'kg', nameOf: () => '', warmups }))).toBe('1,500 kg')
      expect(vol(shareCardModel(w, { unit: 'kg', nameOf: () => '', warmups }))).toBe('1,500 kg')
      expect(workoutText(w, { unit: 'kg', nameOf: () => '', warmups })).toContain('1,500 kg')
    }
  })

  it('reads only a real number or a numeric string as a saved volume', () => {
    const S = profile(true)
    const vol = v => sessionVolume({ id: 'x', d: '2026-01-01', entries: [], vol: v, prs: [] }, S)
    expect(vol(0)).toBe(0)
    expect(vol(-1)).toBe(0)
    expect(vol(0.0001)).toBe(0.0001)
    expect(vol('')).toBe(0)
    expect(vol(' 5 ')).toBe(5)
    expect(vol('1,500')).toBe(0)
    expect(vol(null)).toBe(0)
    expect(vol(undefined)).toBe(0)
  })

  it('an unmarked row shows its saved volume on the cards and in the text too', () => {
    const row = extra => ({ id: 'old', d: '2026-01-01', name: 'Imported', entries: [], vol: 1500, prs: [], ...extra })
    const vol = m => m.stats.find(s => s.label === 'Volume').value
    for (const w of [row({ volumeOnly: false }), row({})]) {
      for (const warmups of [false, true]) {
        expect(vol(workoutCardModel(w, { unit: 'kg', nameOf: () => '', warmups }))).toBe('1,500 kg')
        expect(vol(shareCardModel(w, { unit: 'kg', nameOf: () => '', warmups }))).toBe('1,500 kg')
        expect(workoutText(w, { unit: 'kg', nameOf: () => '', warmups })).toContain('1,500 kg')
      }
    }
  })
})
