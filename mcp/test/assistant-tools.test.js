// The date and time a hosted server writes under: the person's own when the profile says their
// time zone, the server's (marked inexact) when it does not.
import { test, expect } from 'vitest'
import { personNow } from '../src/assistant-tools.js'

// 2026-12-06 22:10 UTC: Sunday evening in London, Monday 07:10 in Tokyo, Sunday 14:10 in Los Angeles.
const NOW = new Date('2026-12-06T22:10:00Z')

test('with the profile\'s time zone, today and the clock are the person\'s', () => {
  expect(personNow({ reminder: { tz: 'Asia/Tokyo' } }, NOW)).toEqual({ today: '2026-12-07', clock: '07:10', exact: true, time_zone: 'Asia/Tokyo' })
  expect(personNow({ reminder: { tz: 'America/Los_Angeles' } }, NOW)).toEqual({ today: '2026-12-06', clock: '14:10', exact: true, time_zone: 'America/Los_Angeles' })
  // Midnight is 00, never 24.
  expect(personNow({ reminder: { tz: 'UTC' } }, new Date('2026-12-07T00:05:00Z'))).toMatchObject({ today: '2026-12-07', clock: '00:05' })
})

test('without one, or with one the runtime does not know, the server\'s clock is used and marked inexact', () => {
  for (const S of [{}, { reminder: {} }, { reminder: { tz: null } }, { reminder: { tz: 'Mars/Olympus' } }, { reminder: { tz: 7 } }, null]) {
    const at = personNow(S, NOW)
    expect(at, JSON.stringify(S)).toMatchObject({ exact: false, time_zone: null })
    expect(at.today).toMatch(/^\d{4}-\d{2}-\d{2}$/)
  }
})
