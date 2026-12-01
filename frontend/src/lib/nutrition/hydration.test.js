// Hydration logging (pack Task 3.1): profile-scoped water events in the existing optional-collection
// merge model, not a second nutrition subsystem. mL positive integers, stable ids, local-day keys.
// These tests fail before lib/nutrition/hydration.js exists and before the collection is registered.
import { describe, expect, it, vi } from 'vitest'
import {
  createWater, normalizeWater, addWater, changeWater, deleteWater, undoWater, waterDays, dailyWater,
} from './hydration.js'
import { mergeOptionalCollections, mergeDeletions, visibleOptionalEntries, stampOptionalCollections } from '../sync-merge.js'
import { localDay } from './entry.js'

const DAY = '2026-11-30'
const zone = 'UTC'
const at = (iso = '2026-11-30T09:00:00.000Z') => new Date(iso)
const water = (ml, over = {}) => createWater({ day: DAY, ml, ...over }, { now: at(), timeZone: zone })

describe('createWater / normalizeWater', () => {
  it('makes a schema-1 event with a stable uuid id, day, zone and integer mL', () => {
    const e = water(250)
    expect(e.schemaVersion).toBe(1)
    expect(e.ml).toBe(250)
    expect(e.day).toBe(DAY)
    expect(e.timeZone).toBe(zone)
    expect(e.id).toMatch(/^[\da-f]{8}-[\da-f]{4}-4[\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12}$/i)
    expect(normalizeWater(e).supported).toBe(true)
  })
  it('rejects nonpositive, nonfinite, fractional and non-number mL', () => {
    for (const ml of [0, -5, 1.5, NaN, Infinity, '250', null, undefined]) {
      expect(() => createWater({ day: DAY, ml }, { now: at(), timeZone: zone }), String(ml)).toThrow()
    }
  })
  it('rejects an invalid day', () => {
    expect(() => createWater({ day: '2026-13-40', ml: 250 }, { now: at(), timeZone: zone })).toThrow()
  })
  it('normalizeWater returns the original unsupported record unchanged (no read migration)', () => {
    const legacy = { id: 'x', schemaVersion: 9, ml: 'lots' }
    const r = normalizeWater(legacy)
    expect(r.supported).toBe(false)
    expect(r.entry).toBe(legacy)
  })
})

describe('add / total / duplicate', () => {
  it('250 mL twice with distinct ids totals 500', () => {
    const S = {}
    addWater(S, water(250))
    addWater(S, water(250))
    expect(dailyWater(S, DAY).ml).toBe(500)
    expect(dailyWater(S, DAY).count).toBe(2)
  })
  it('a duplicate id is refused, not double counted', () => {
    const S = {}
    const e = water(250)
    addWater(S, e)
    expect(() => addWater(S, e)).toThrow()
    expect(dailyWater(S, DAY).ml).toBe(250)
  })
  it('an unsupported entry is refused on add', () => {
    expect(() => addWater({}, { id: 'x', schemaVersion: 9 })).toThrow()
  })
  it('groups by local day and ignores an invalid day', () => {
    const S = {}
    addWater(S, water(250))
    addWater(S, createWater({ day: '2026-12-01', ml: 500 }, { now: at('2026-12-01T08:00:00.000Z'), timeZone: zone }))
    expect(Object.keys(waterDays(S)).sort()).toEqual(['2026-11-30', '2026-12-01'])
    expect(dailyWater(S, '2026-12-01').ml).toBe(500)
    expect(dailyWater(S, '2026-11-30').ml).toBe(250)
  })
  it('files a near-midnight drink on each device\'s own local day (timezone boundary)', () => {
    const instant = at('2026-11-30T23:30:00.000Z')
    const S = {}
    for (const tz of ['UTC', 'Asia/Tokyo', 'America/New_York']) {
      const day = localDay(instant, tz)
      const e = createWater({ day, ml: 250 }, { now: instant, timeZone: tz })
      expect(e.day).toBe(day)
      expect(e.occurredAt).toBe(instant.toISOString())   // the day is the instant's own local day
      addWater(S, e)
    }
    // Tokyo (+9) is already 1 Dec; UTC and New York (-5) are still 30 Nov.
    expect(dailyWater(S, '2026-12-01').ml).toBe(250)
    expect(dailyWater(S, '2026-11-30').ml).toBe(500)
  })
})

describe('edit / delete / undo', () => {
  it('edit changes the mL total', () => {
    const S = {}
    const e = water(250)
    addWater(S, e)
    changeWater(S, e.id, { ml: 500 })
    expect(dailyWater(S, DAY).ml).toBe(500)
  })
  it('delete hides the event and lowers the total; undo brings it back', () => {
    const S = {}
    const e = water(250)
    addWater(S, e)
    deleteWater(S, e.id)
    expect(dailyWater(S, DAY).ml).toBe(0)
    expect(visibleOptionalEntries(S, 'hydrationEntries')).toHaveLength(0)
    undoWater(S, e.id)
    expect(dailyWater(S, DAY).ml).toBe(250)
  })
  it('editing or deleting an unknown id does nothing', () => {
    const S = {}
    changeWater(S, 'nope', { ml: 500 })
    deleteWater(S, 'nope')
    expect(S.hydrationEntries ?? []).toHaveLength(0)
  })
})

describe('offline merge (the existing optional-collection contract)', () => {
  it('a legacy profile without hydration loads unchanged', () => {
    const legacy = { unit: 'kg', workouts: [], nutritionEntries: [] }
    const out = {}
    mergeOptionalCollections(legacy, { unit: 'kg' }, out)
    expect(out.hydrationEntries).toBeUndefined()
    expect(out.deleted?.hydrationEntries).toBeUndefined()
  })
  it('two devices each logging water keep both events', () => {
    const a = {}, b = {}
    addWater(a, water(250)); stampOptionalCollections({}, a, 1000)
    addWater(b, water(500)); stampOptionalCollections({}, b, 1000)
    const out = {}
    mergeOptionalCollections(a, b, out)
    expect(dailyWater(out, DAY).ml).toBe(750)
  })
  it('a delete on one device is not resurrected by the other (later stamp wins)', () => {
    const a = {}, b = {}
    const e = water(250)
    addWater(a, e); addWater(b, e)
    stampOptionalCollections({}, a, 1000); stampOptionalCollections({}, b, 1000)
    deleteWater(a, e.id)   // a deletes at a later stamp
    const out = {}
    mergeOptionalCollections(a, b, out)
    expect(dailyWater(out, DAY).ml).toBe(0)
    expect(mergeDeletions(a.deleted, b.deleted).hydrationEntries[e.id]).toBeGreaterThan(0)
  })
  it('an undo (negative stamp) wins an equal-time tie and re-adds the event', () => {
    // The tie itself, written directly: undoWater always stamps past every copy it is given, so it
    // cannot produce equal absolute times; the merge rule still has to settle them for the undo.
    const a = {}, b = {}
    const e = water(250)
    addWater(a, e); addWater(b, e)
    a.deleted = { hydrationEntries: { [e.id]: 5001 } }
    b.deleted = { hydrationEntries: { [e.id]: -5001 } }
    expect(mergeDeletions(a.deleted, b.deleted).hydrationEntries[e.id]).toBe(-5001)
    expect(mergeDeletions(b.deleted, a.deleted).hydrationEntries[e.id]).toBe(-5001)
    const out = { deleted: mergeDeletions(a.deleted, b.deleted) }
    mergeOptionalCollections(a, b, out)
    expect(dailyWater(out, DAY).ml).toBe(250)
  })
  it('undoWater stamps past every copy it is given, so the undo is the newest evidence', () => {
    const spy = vi.spyOn(Date, 'now').mockReturnValue(5000)
    try {
      const a = {}, b = {}
      const e = water(250)
      addWater(a, e); addWater(b, e)
      deleteWater(a, e.id)                        // a records +5001
      b.deleted = mergeDeletions(a.deleted, null) // b learns the deletion
      undoWater(b, e.id, [a])
      expect(b.deleted.hydrationEntries[e.id]).toBeLessThan(-5001)
    } finally { spy.mockRestore() }
  })
})