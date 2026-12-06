import { describe, expect, it } from 'vitest'
import { cardioPlanSec, logCardioElapsed, holdCardioPlan, DEFAULT_CARDIO_MIN } from './cardio-timer.ts'

describe('cardioPlanSec', () => {
  it('uses the plan an interrupted timer put aside before the row’s own minutes', () => {
    expect(cardioPlanSec({ min: 5, planMin: 20 })).toBe(1200)
  })

  it('falls back to the row, then the exercise, then 20 minutes', () => {
    expect(cardioPlanSec({ min: 12 }, 30)).toBe(720)
    expect(cardioPlanSec({}, 30)).toBe(1800)
    expect(cardioPlanSec({})).toBe(DEFAULT_CARDIO_MIN * 60)
  })

  it('never returns a zero timer', () => {
    expect(cardioPlanSec({ min: 0, planMin: 0 }, 0)).toBe(DEFAULT_CARDIO_MIN * 60)
  })
})

describe('logCardioElapsed', () => {
  it('logs whole minutes and drops a hold’s seconds so the row has one duration', () => {
    const row = { min: 20, sec: 45 }
    logCardioElapsed(row, 600)
    expect(row).toMatchObject({ min: 10 })
    expect('sec' in row).toBe(false)
  })

  it('rounds up to a whole minute and never logs zero', () => {
    expect(logCardioElapsed({ min: 20 }, 5).min).toBe(1)
    expect(logCardioElapsed({ min: 20 }, 89).min).toBe(1)
    expect(logCardioElapsed({ min: 20 }, 90).min).toBe(2)
  })

  it('works the speed out again when the row carries a distance', () => {
    const row = { min: 30, km: 5, speed: 9 }
    logCardioElapsed(row, 1500)
    expect(row.speed).toBe(12)   // 5 km in 25 min
  })

  it('leaves an entered speed alone on a speed-only row', () => {
    const row = { min: 30, speed: 9 }
    logCardioElapsed(row, 1500)
    expect(row.speed).toBe(9)
  })
})

describe('holdCardioPlan', () => {
  it('puts the plan aside while the row keeps its partial minutes', () => {
    const row = { min: 20 }
    holdCardioPlan(row, 1200)
    expect(row.planMin).toBe(20)
  })

  it('keeps a duration edited while the timer ran, not the one it began with', () => {
    const row = { min: 30 }
    holdCardioPlan(row, 1200)          // the timer began as a 20-minute plan
    expect(row.planMin).toBe(30)       // the 30 typed during the run is the new plan
  })

  it('does not replace a plan already set, nor set one on a finished row', () => {
    const kept = { min: 5, planMin: 20 }
    holdCardioPlan(kept, 1800)
    expect(kept.planMin).toBe(20)
    const done = { min: 20, done: true }
    holdCardioPlan(done, 1200)
    expect('planMin' in done).toBe(false)
  })
})
