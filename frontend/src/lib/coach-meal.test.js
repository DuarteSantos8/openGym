// The meal the Coach proposes for the food diary (components/CoachActions.jsx): the entries it
// writes, and the ids that keep a confirmed meal from becoming two rows.
import { describe, it, expect } from 'vitest'
import { mealEntries, mealCardId, mealEntryId, MEAL_NUTRIENTS } from './coach-meal.js'
import { normalizeEntry } from './nutrition/entry.js'
import { addEntry, changeEntry, deleteEntry } from './nutrition/diary.js'
import { mergeStates, stampChange, visibleOptionalEntries } from './sync-merge.js'
import * as server from '../../../api/sync-stamps.js'

const action = (over = {}) => ({
  type: 'meal', day: '2026-12-13', meal: 'lunch',
  items: [
    { label: 'Oats', amount: 80, unit: 'g', energyKcal: 300, proteinG: 10, carbohydrateG: 50, fatG: 6 },
    { label: 'Milk', amount: 200, unit: 'ml', proteinG: 7 }
  ],
  ...over
})

describe('the meal the Coach proposed', () => {
  it('files one entry per food, on the day and the meal it named', () => {
    const entries = mealEntries(action())
    expect(entries).toHaveLength(2)
    expect(entries[0]).toMatchObject({
      day: '2026-12-13', meal: 'lunch', label: 'Oats', amountG: 80,
      energyKcal: 300, proteinG: 10, carbohydrateG: 50, fatG: 6
    })
    expect(entries[1]).toMatchObject({ label: 'Milk', amountMl: 200, proteinG: 7 })
    for (const entry of entries) {
      expect(entry.source).toBe('coach')
      expect(entry.sourceSnapshot).toBeUndefined()
      expect(normalizeEntry(entry).supported).toBe(true)
    }
  })

  it('a nutrient the Coach did not give stays unknown, never a zero', () => {
    const [milk] = mealEntries(action({ items: [{ label: 'Milk', amount: 200, unit: 'ml', proteinG: 7 }] }))
    expect(milk.proteinG).toBe(7)
    for (const key of MEAL_NUTRIENTS.filter(k => k !== 'proteinG')) expect(key in milk).toBe(false)
  })

  it('the same meal always gets the same ids, so confirming twice writes one row', () => {
    const first = mealEntries(action())
    const again = mealEntries(action())
    expect(again.map(e => e.id)).toEqual(first.map(e => e.id))
    expect(new Set(first.map(e => e.id)).size).toBe(2)
    // Another meal, or the same meal with another food, is another card.
    expect(mealCardId(action({ meal: 'dinner' }))).not.toBe(mealCardId(action()))
    expect(mealEntries(action({ items: [{ label: 'Rice', amount: 80, unit: 'g' }] }))[0].id).not.toBe(first[0].id)
  })

  it('the ids are ids the diary takes', () => {
    const id = mealEntryId(mealCardId(action()), 0)
    expect(id).toMatch(/^[\da-f]{8}-[\da-f]{4}-4[\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12}$/)
    expect(mealEntryId(mealCardId(action()), 1)).not.toBe(id)
  })

  it('two cards with the same food are two cards, and each writes its own entries', () => {
    // The same banana at 10:00 and again at 16:00, proposed in two answers. The food does
    // not name the card: the line each card arrived in does.
    const one = mealEntries(action(), { owner: { id: 'm1', index: 0 } })
    const two = mealEntries(action(), { owner: { id: 'm2', index: 0 } })
    expect(two.map(e => e.id)).not.toEqual(one.map(e => e.id))
    expect(new Set([...one, ...two].map(e => e.id)).size).toBe(4)
  })

  it('the same card writes the same entries every time it is confirmed', () => {
    const owner = { id: 'm1', index: 0 }
    const first = mealEntries(action(), { owner })
    const again = mealEntries(action(), { owner })
    expect(again.map(e => e.id)).toEqual(first.map(e => e.id))
  })

  it('a serving the Coach does not weigh is filed without an amount', () => {
    const [rice] = mealEntries(action({ items: [{ label: 'Rice', amount: 2, unit: 'serving', energyKcal: 200 }] }))
    // The diary keeps a serving as a count and what one serving weighs (entry.js servingAmount),
    // and the Coach said neither, so there is no weight to file.
    expect(rice.amountG).toBeUndefined()
    expect(rice.amountMl).toBeUndefined()
    expect(rice.serving).toBeUndefined()
    expect(rice.energyKcal).toBe(200)
    expect(normalizeEntry(rice).supported).toBe(true)
  })
})

// The same card on two devices (components/CoachActions.jsx names it by the Coach job, so both
// copies of one reply write the same ids). A device that confirms it without knowing the other
// already did must not undo what the person changed in the diary since: the card's values are
// where the entry started, not an edit of it.
describe('the same card confirmed on two devices', () => {
  const T = 1_800_000_000_000
  const owner = { id: 'pid:job-1', index: 0 }
  const card = () => action({ items: [{ label: 'Oats', amount: 80, unit: 'g', energyKcal: 300 }] })
  const base = () => ({ _ts: T, unit: 'kg', workouts: [], routines: [], nutritionEntries: [] })
  // A change the way the store makes one (useStore update): a copy changed, then stamped.
  const change = (prev, wall, mut) => {
    const next = structuredClone(prev)
    mut(next)
    next._ts = stampChange(prev, next, wall)
    return next
  }
  const confirm = (prev, wall) => change(prev, wall, s => {
    for (const entry of mealEntries(card(), { owner, now: new Date(wall) })) addEntry(s, entry)
  })
  const diary = S => visibleOptionalEntries(S, 'nutritionEntries')
  // Both orders on the device, and the server joining the phone's push into what it stored.
  const meetings = (laptop, phone) => [
    mergeStates(laptop, phone), mergeStates(phone, laptop),
    server.stampPut(structuredClone(laptop), structuredClone(phone), { stamped: true, now: T + 9000 }),
    server.stampPut(structuredClone(phone), structuredClone(laptop), { stamped: true, now: T + 9000 })
  ]

  it('an edit made after one device confirmed it survives the other confirming it later', () => {
    const laptop0 = confirm(base(), T + 1000)
    const [{ id }] = diary(laptop0)
    const laptop = change(laptop0, T + 2000, s => changeEntry(s, id, { energyKcal: 450 }))
    // Offline all along: it never saw the laptop's confirm, nor the edit, and confirms later.
    const phone = confirm(base(), T + 5000)
    for (const merged of meetings(laptop, phone)) {
      expect(diary(merged)).toHaveLength(1)
      expect(diary(merged)[0]).toMatchObject({ id, label: 'Oats', amountG: 80, energyKcal: 450 })
    }
  })

  it('a field the edit cleared stays cleared', () => {
    const laptop0 = confirm(base(), T + 1000)
    const [{ id }] = diary(laptop0)
    const laptop = change(laptop0, T + 2000, s => changeEntry(s, id, { amount: null }))
    expect(diary(laptop)[0].amountG).toBeUndefined()
    const phone = confirm(base(), T + 5000)
    for (const merged of meetings(laptop, phone)) expect(diary(merged)[0].amountG).toBeUndefined()
  })

  it('confirmed on both and edited on neither: one row with the card\'s numbers', () => {
    const laptop = confirm(base(), T + 1000), phone = confirm(base(), T + 5000)
    for (const merged of meetings(laptop, phone)) {
      expect(diary(merged)).toHaveLength(1)
      expect(diary(merged)[0]).toMatchObject({ label: 'Oats', amountG: 80, energyKcal: 300, source: 'coach' })
    }
    // Every copy settles on the same entry, whichever met first.
    const [ab, ba] = meetings(laptop, phone)
    expect(diary(ab)).toEqual(diary(ba))
  })

  it('an entry removed after one device confirmed it stays removed', () => {
    const laptop0 = confirm(base(), T + 1000)
    const [{ id }] = diary(laptop0)
    const laptop = change(laptop0, T + 2000, s => deleteEntry(s, id))
    const phone = confirm(base(), T + 5000)
    for (const merged of meetings(laptop, phone)) expect(diary(merged)).toHaveLength(0)
  })

  it('two real edits still keep the one made last', () => {
    const laptop0 = confirm(base(), T + 1000)
    const [{ id }] = diary(laptop0)
    const laptop = change(laptop0, T + 2000, s => changeEntry(s, id, { energyKcal: 450 }))
    const phone0 = confirm(base(), T + 5000)
    const phone = change(phone0, T + 6000, s => changeEntry(s, id, { energyKcal: 500 }))
    for (const merged of meetings(laptop, phone)) expect(diary(merged)[0].energyKcal).toBe(500)
    const later = change(laptop, T + 7000, s => changeEntry(s, id, { energyKcal: 420 }))
    for (const merged of meetings(later, phone)) expect(diary(merged)[0].energyKcal).toBe(420)
  })

  it('an entry logged by hand is still stamped at the time it was made', () => {
    const [entry] = mealEntries(card(), { owner, now: new Date(T + 1000) })
    const hand = { ...entry, id: '00000000-0000-4000-8000-000000000001' }
    delete hand._f
    const next = change(base(), T + 1000, s => addEntry(s, hand))
    const row = next.nutritionEntries[0]
    expect(Object.values(row._f).every(at => at === T + 1000)).toBe(true)
  })
})
