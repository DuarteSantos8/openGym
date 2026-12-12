// A health import that lies over a workout logged here is the same session: it is not taken as
// an activity, so no goal ever counts it twice. Pinned here, because the all-activity goal scope
// (B12) leans on this rule.
import { describe, expect, it } from 'vitest'
import { activityFromHealth, mergeHealthActivities, activitiesOf } from './activities.js'

const at = (iso, h = 18, m = 0) => new Date(`${iso}T${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:00`).getTime()

const NOW = at('2026-11-03', 12)
const rec = { id: 'hc-1', sport: 'run', start: at('2026-11-02', 7), end: at('2026-11-02', 7) + 42 * 60e3, origin: 'com.strava' }
const workout = (id, start, end) => ({ id, d: '2026-11-02', start, end, entries: [] })

describe('a health record that lies over a workout logged here', () => {
  it('is not taken as an activity', () => {
    const S = { workouts: [workout('w', rec.start - 10 * 60e3, rec.end + 5 * 60e3)] }
    expect(activityFromHealth(rec, S, 'hc', NOW)).toBe(null)
    expect(mergeHealthActivities(S, [rec], { src: 'hc', now: NOW })).toHaveLength(0)
    expect(activitiesOf(S)).toEqual([])
  })
  it('is taken when no workout lies over it', () => {
    const S = { workouts: [workout('w', rec.start - 3 * 3600e3, rec.start - 2 * 3600e3)] }
    expect(activityFromHealth(rec, S, 'hc', NOW)).toMatchObject({ d: '2026-11-02', sport: 'run', min: 42 })
    expect(mergeHealthActivities(S, [rec], { src: 'hc', now: NOW })).toHaveLength(1)
  })
  it('is decided by the times, not by the day', () => {
    const S = { workouts: [workout('w', at('2026-11-02', 18), at('2026-11-02', 19))] }
    expect(activityFromHealth(rec, S, 'hc', NOW)).toMatchObject({ min: 42 })
  })
  it('is taken when it starts exactly when the workout ends', () => {
    const S = { workouts: [workout('w', rec.start - 3600e3, rec.start)] }
    expect(activityFromHealth(rec, S, 'hc', NOW)).toMatchObject({ min: 42 })
  })
})
