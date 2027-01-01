import { describe, expect, it } from 'vitest'
import { extractFriendCode, copyFriendRoutineToState, buildCompareChartData, friendsOn, friendError, friendSharesNothing, FRIEND_DEFAULTS } from './friends-api.ts'

describe('friends-api helpers', () => {
  it('friendsOn requires signed-in non-guest user and server flag', () => {
    expect(friendsOn({ friends: { on: true } }, { id: 'u1' })).toBe(true)
    expect(friendsOn({ friends: { on: true } }, { id: 'g', guest: true })).toBe(false)
    expect(friendsOn({}, { id: 'u1' })).toBe(false)
    expect(friendsOn(null, null)).toBe(false)
  })

  it('extractFriendCode parses formatted codes, raw strings and QR URLs', () => {
    expect(extractFriendCode('FR-ABCDE-23456')).toBe('FR-ABCDE-23456')
    expect(extractFriendCode('fr abcde 23456')).toBe('FR-ABCDE-23456')
    expect(extractFriendCode('abcde23456')).toBe('FR-ABCDE-23456')
    expect(extractFriendCode('https://gym.example.com/#/friends?code=FR-ABCDE-23456')).toBe('FR-ABCDE-23456')
    expect(extractFriendCode('https://gym.example.com/?code=FR-ABCDE-23456&x=1')).toBe('FR-ABCDE-23456')
    expect(extractFriendCode('bad')).toBeNull()
    expect(extractFriendCode('')).toBeNull()
  })

  it('copyFriendRoutineToState clones routine, deduplicates name and custom exercises, and converts units', () => {
    const S: {
      unit: string
      routines: Array<Record<string, any>>
      customEx: Array<Record<string, any>>
    } = {
      unit: 'kg',
      routines: [{ id: 'mine1', name: 'Push Day', ex: [] }],
      customEx: [{ id: 'my_c1', name: 'My Press', muscles: ['chest'] }],
    }
    const friendRoutine = {
      id: 'fr1',
      name: 'Push Day',
      _by: { kind: 'trainer', id: 't1', name: 'T' },
      ex: [
        { id: '0025', sets: 3, reps: 8, weight: 220, inc: 5 },
        { id: 'fc_1', sets: 3, reps: 10, weight: 100 },
        { id: 'fc_2', sets: 2, reps: 12, weight: 50 },
      ],
    }
    const customEx = [
      { id: 'fc_1', name: 'my press', muscles: ['chest'] },
      { id: 'fc_2', name: 'Cable Fly', muscles: ['chest'], equip: 'cable' },
    ]

    const res = copyFriendRoutineToState(S, friendRoutine, customEx, 'lb')
    expect(res.name).toBe('Push Day (2)')
    expect(res.id).not.toBe('fr1')
    expect(S.routines).toHaveLength(2)
    const added = S.routines[1]!
    expect(added._by).toBeUndefined()
    // First exercise converted lb -> kg
    expect(added.ex[0].weight).toBeGreaterThan(95)
    expect(added.ex[0].weight).toBeLessThan(105)
    // Existing custom exercise reused by name
    expect(added.ex[1].id).toBe('my_c1')
    // New custom exercise created with fresh id
    expect(added.ex[2].id).toMatch(/^c_/)
    expect(S.customEx).toHaveLength(2)
    expect(S.customEx[1]!.name).toBe('Cable Fly')
    expect(S.customEx[1]!.n).toBe('Cable Fly')
    expect(S.customEx[1]!.custom).toBe(true)
    expect(S.customEx[1]!.bp).toBe('chest')
    expect(S.customEx[1]!.eq).toBe('cable')

    // Converts tm, tmInc, tmU, rowWeights, backoffStep, warmup, pyramidWeight and skips unknown foreign custom ids
    const S2: { unit: string; routines: Array<Record<string, any>>; customEx: Array<Record<string, any>> } = {
      unit: 'kg',
      routines: [],
      customEx: [],
    }
    copyFriendRoutineToState(
      S2,
      {
        id: 'fr2',
        name: 'TM Day',
        ex: [
          {
            id: '0025',
            sets: 3,
            reps: 5,
            weight: 220,
            tm: 220,
            tmInc: 5,
            tmU: 'lb',
            rowWeights: [175, 200],
            backoffStep: 5,
            warmup: [{ weight: 135, reps: 5 }],
            pyramidWeight: [155, 185],
          },
          { id: 'c_unknown_foreign', sets: 3, reps: 10, weight: 50 },
        ],
      },
      [],
      'lb',
    )
    expect(S2.routines[0]!.ex).toHaveLength(1)
    const conv = S2.routines[0]!.ex[0]
    expect(conv.tmU).toBe('kg')
    expect(conv.tm).toBeGreaterThan(95)
    expect(conv.rowWeights[0]).toBeGreaterThan(75)
    expect(conv.warmup[0].weight).toBeGreaterThan(58)
    expect(conv.pyramidWeight[0]).toBeGreaterThan(68)
    expect(conv.backoffStep).toBeGreaterThan(0)
  })

  it('has expected default scopes', () => {
    expect(FRIEND_DEFAULTS).toEqual({
      metrics: 'view',
      plans: 'view',
      workouts: 'view',
      bodyweight: 'off',
    })
  })

  it('buildCompareChartData creates merged multi-series LineChart props', () => {
    const res = buildCompareChartData(
      {
        id: '0025',
        me: { best: 120, series: [{ d: '2026-12-01', e1rm: 110 }, { d: '2026-12-10', e1rm: 120 }] },
        friend: { best: 115, series: [{ d: '2026-12-05', e1rm: 105 }, { d: '2026-12-10', e1rm: 115 }] },
      },
      'You',
      'Max',
    )
    expect(res.series).toHaveLength(2)
    expect(res.series[0]!.label).toBe('You')
    expect(res.series[1]!.label).toBe('Max')
    expect(res.points.map(p => p.d)).toEqual(['2026-12-01', '2026-12-05', '2026-12-10'])
    expect(res.points[2]!.note).toContain('You: 120')
    expect(res.points[2]!.note).toContain('Max: 115')
  })

  it('friendError reads e.data.code from api() errors and translates all backend codes', () => {
    expect(friendError({ status: 409, data: { code: 'too-many-challenges' }, message: 'english' })).toMatch(/Too many active challenges/)
    expect(friendError({ data: { code: 'scope-required' } })).toMatch(/Both friends must share/)
    expect(friendError({ data: { code: 'duplicate-challenge' } })).toMatch(/already exists/)
    expect(friendError({ data: { code: 'bad-dates' } })).toMatch(/dates are not valid/)
    expect(friendError({ data: { code: 'challenge-expired' } })).toMatch(/already ended/)
    expect(friendError({ data: { code: 'too-many-blocks' } })).toMatch(/block list is full/)
    expect(friendError({ data: { code: 'no-challenge' } })).toMatch(/challenge is no longer there/)
    expect(friendError({ data: { code: 'no-code' } })).toMatch(/code is no longer there/)
    expect(friendError({ data: { code: 'cannot-accept-own' } })).toMatch(/Wait for your friend/)
    expect(friendError({ data: { code: 'nothing-shared' } })).toMatch(/Share at least one thing/)
    expect(friendError({ data: { code: 'declined-cooldown' } })).toMatch(/declined recently/)
    expect(friendSharesNothing({ metrics: 'off', plans: 'off', workouts: 'off', bodyweight: 'off' })).toBe(true)
    expect(friendSharesNothing(FRIEND_DEFAULTS)).toBe(false)
  })

  it('copyFriendRoutineToState strips notes everywhere, remaps subs/subCfg, and converts subCfg weights', () => {
    const S: { unit: string; routines: Array<Record<string, any>>; customEx: Array<Record<string, any>> } = {
      unit: 'kg',
      routines: [],
      customEx: [],
    }
    copyFriendRoutineToState(
      S,
      {
        id: 'fr3',
        name: 'Subs Day',
        note: 'Private routine note',
        ex: [
          {
            id: '0025',
            sets: 3,
            reps: 8,
            weight: 220,
            note: 'Private ex note',
            subs: ['fc_sub', 'c_missing', '0043'],
            subCfg: {
              fc_sub: { sets: 3, reps: 10, weight: 110, note: 'Private sub note' },
              c_missing: { sets: 2, reps: 12, weight: 50 },
            },
          },
        ],
      },
      [{ id: 'fc_sub', name: 'DB Bench Sub', bp: 'chest', eq: 'dumbbell' }],
      'lb',
    )
    const r = S.routines[0]!
    expect(r.note).toBeUndefined()
    const e = r.ex[0]
    expect(e.note).toBeUndefined()
    const mappedSubId = S.customEx[0]!.id
    expect(mappedSubId).toMatch(/^c_/)
    expect(e.subs).toEqual([mappedSubId, '0043'])
    expect(Object.keys(e.subCfg)).toEqual([mappedSubId])
    expect(e.subCfg[mappedSubId].note).toBeUndefined()
    expect(e.subCfg[mappedSubId].weight).toBeGreaterThan(45)
    expect(e.subCfg[mappedSubId].weight).toBeLessThan(55)
  })
})
