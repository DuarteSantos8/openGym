// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest'

// The live widget v2 (lib/live-glance.js): what each surface shows for each kind of exercise and
// each moment, the settings and their migration from the v1 builder, the payload's size, and the
// buttons as events applied once, whichever surface they came from.

const G = await import('./live-glance.js')
const LL = await import('./live-layout.js')
const LA = await import('./live-activity.js')

const NOW = 1_800_000_000_000
const S = (over = {}) => ({ unit: 'kg', restSec: 90, accent: 'brand', effort: 'rir', birthYear: 1990, ...over })
const bytes = o => new TextEncoder().encode(JSON.stringify(o)).length
const finiteEverywhere = o => JSON.stringify(o, (k, v) => { if (typeof v === 'number' && !Number.isFinite(v)) throw new Error('not finite at ' + k); return v }) && true

afterEach(() => { localStorage.clear() })

describe('settings', () => {
  it('reads junk as the defaults and keeps only what it knows', () => {
    expect(G.normalizeGlance(null)).toEqual(G.normalizeGlance({}))
    const n = G.normalizeGlance({ v: 9, look: 'neon', show: { heart: 'yes', next: false, rocket: true }, buttons: { adjust: true }, card: 1, kinds: { lift: { d: ['effort', 'laser'], b: ['wUp', 'finish'] }, yoga: { d: [] } } })
    expect(n.look).toBe('detailed')
    expect(n.show.heart).toBe(true)
    expect(n.show.next).toBe(false)
    expect(n.show.rocket).toBeUndefined()
    expect(n.buttons.adjust).toBe(true)
    expect(n.card).toBe(false)
    expect(n.kinds).toEqual({ lift: { d: ['effort'], b: ['wUp'] } })
    expect(G.isDefaultGlance(null)).toBe(true)
    expect(G.isDefaultGlance(n)).toBe(false)
  })
  it('prefers v2 and never needs v1', () => {
    expect(G.glanceOf({ liveWidget: { look: 'clean' }, liveLayout: LL.presetLayout('everything') }).look).toBe('clean')
    expect(G.glanceOf({})).toEqual(G.normalizeGlance(null))
    expect(G.glanceOf(null)).toEqual(G.normalizeGlance(null))
  })
})

describe('migration from the v1 builder', () => {
  const m = id => G.migrateV1(LL.presetLayout(id))
  it('a default or untouched layout is the v2 default', () => {
    expect(G.migrateV1(null)).toEqual(G.normalizeGlance(null))
    expect(m('default')).toEqual(G.normalizeGlance(null))
    expect(G.migrateV1({ v: 1 })).toEqual(G.normalizeGlance(null))
    expect(G.migrateV1('garbage')).toEqual(G.normalizeGlance(null))
  })
  it('maps every preset to its spirit', () => {
    expect(m('minimal').look).toBe('clean')
    expect(m('minimal').card).toBe(true)
    const lifter = m('lifter')
    expect(lifter.buttons.adjust).toBe(true)
    expect(lifter.show.effort && lifter.show.record && lifter.show.next).toBe(true)
    const cardio = m('cardio')
    expect(cardio.show.heart && cardio.show.elapsed && cardio.show.calories).toBe(true)
    expect(cardio.buttons.pause).toBe(true)
    const all = m('everything')
    expect(Object.values(all.show).every(Boolean)).toBe(true)
    expect(Object.values(all.buttons).every(Boolean)).toBe(true)
    expect(all.look).toBe('detailed')
  })
  it('keeps every hand-picked choice that still means something, switches nothing off', () => {
    const custom = LL.normalizeLayout({ lock: { t: ['ex', 'still', 'kcal'], a: ['restAdd', 'rUp', 'log'] }, island: { t: ['hrZone'] }, widget: { t: ['pr'] }, app: { t: [], a: [] } })
    const g = G.migrateV1(custom)
    expect(g.show.picture && g.show.calories && g.show.heart && g.show.record).toBe(true)
    expect(g.buttons.adjust && g.buttons.addRest).toBe(true)
    expect(g.card).toBe(false)
    for (const k of G.SHOW_KEYS) if (G.DEFAULTS.show[k]) expect(g.show[k]).toBe(true)
  })
  it('a v0 list (the first sketch) becomes the strip', () => {
    expect(G.migrateV1(['ex', 'hr']).card).toBe(true)
  })
  it('a profile synced from a v1 build loads, and v1 stays untouched for an older build', () => {
    const stored = { liveLayout: LL.presetLayout('lifter') }
    const before = JSON.stringify(stored)
    expect(G.glanceOf(stored).buttons.adjust).toBe(true)
    expect(JSON.stringify(stored)).toBe(before)
  })
})

describe('what a set is', () => {
  const e = (target, id = '0025') => ({ id, target })
  it('tells the kinds apart', () => {
    expect(G.kindOf(e({ mode: 'reps' }), { w: 80, r: 8 })).toBe('lift')
    expect(G.kindOf(e({ mode: 'reps' }), { r: 15, bands: ['b-red'] })).toBe('band')
    expect(G.kindOf(e({ mode: 'reps' }), { w: 20, r: 15, bands: ['b-red'] })).toBe('lift')
    expect(G.kindOf(e({ mode: 'time', sec: 45 }), { sec: 45 })).toBe('hold')
    expect(G.kindOf(e({ mode: 'cardio', min: 20 }), { min: 20 })).toBe('cardio')
    expect(G.kindOf(e({ mode: 'distance', m: 40 }), { m: 40, w: 24 })).toBe('carry')
  })
  it('only a plain weight × reps set gets its big line rewritten in place', () => {
    expect(G.plainLift(e({ mode: 'reps' }), { w: 80, r: 8 })).toBe(true)
    expect(G.plainLift(e({ mode: 'reps' }), { w: 80, r: 8, sides: { L: { w: 20, r: 8 }, R: { w: 20, r: 8 } } })).toBe(false)
    expect(G.plainLift(e({ mode: 'reps' }), { w: 80, r: 8, type: 'dropset', drops: [{ w: 60, r: 6 }] })).toBe(false)
    expect(G.plainLift(e({ mode: 'time' }), { sec: 30 })).toBe(false)
  })
  it('buttons follow the kind: − + on the load and the reps of a lift, on the reps of a band or a bodyweight lift, effort beside them', () => {
    const g = G.normalizeGlance({ buttons: { adjust: true, nextEx: false } })
    // TestFlight 67: the reps of a loaded lift (and its effort) could not be changed anywhere.
    expect(G.workButtons(g, 'lift')).toEqual(['log', 'wDown', 'wUp', 'rDown', 'rUp', 'effort'])
    expect(G.workButtons(g, 'lift', { bw: true })).toEqual(['log', 'rDown', 'rUp', 'effort'])
    expect(G.workButtons(g, 'band')).toEqual(['log', 'rDown', 'rUp', 'effort'])
    // Effort not shown: no effort button either.
    expect(G.workButtons(G.normalizeGlance({ show: { effort: false }, buttons: { adjust: true, nextEx: false } }), 'lift')).toEqual(['log', 'wDown', 'wUp', 'rDown', 'rUp'])
    expect(G.workButtons(g, 'hold')).toEqual(['log'])
    expect(G.workButtons(g, 'cardio')).toEqual(['log'])
    expect(G.workButtons(g, 'carry')).toEqual(['log', 'wDown', 'wUp'])
    // Customise wins for its kind only.
    const own = G.normalizeGlance({ kinds: { cardio: { b: ['pause'] } } })
    expect(G.workButtons(own, 'cardio')).toEqual(['log', 'pause'])
    expect(G.workButtons(own, 'lift')).toEqual(['log', 'next'])
  })
  it('details follow the kind and the switches', () => {
    const g = G.normalizeGlance(null)
    expect(G.detailsFor(g, 'lift')).toEqual(['effort', 'partner', 'record'])
    expect(G.detailsFor(g, 'hold')).toEqual(['partner'])
    expect(G.detailsFor(G.normalizeGlance({ show: { effort: false, record: false } }), 'lift')).toEqual(['partner'])
    expect(G.detailsFor(G.normalizeGlance({ kinds: { hold: { d: ['notes'] } } }), 'hold')).toEqual(['notes'])
  })
})

describe('the payload', () => {
  const everything = { look: 'detailed', show: Object.fromEntries(G.SHOW_KEYS.map(k => [k, true])), buttons: Object.fromEntries(G.BUTTON_KEYS.map(k => [k, true])), card: true }
  it('a long workout with long names in a three-byte script still fits', () => {
    const name = 'Тяга штанги в наклоне с паузой и широким хватом '.repeat(2)
    const entries = Array.from({ length: 12 }, (_, i) => ({ id: 'c' + i, target: { name: name + i, mode: i % 3 === 0 ? 'time' : 'reps', sec: 40 }, sets: Array.from({ length: 6 }, () => ({ w: 40, r: 10, sec: 40, note: 'заметка '.repeat(20) })) }))
    const A = { id: 'w', name: 'День', start: NOW - 60e3, cur: 0, entries }
    const live = LA.buildLiveActivity(S({ active: A, liveWidget: { ...everything, kinds: { lift: { d: G.KIND_DETAILS.lift, b: G.KIND_BUTTONS.lift } } } }), { endsAt: NOW + 60e3, total: 90 }, {}, { now: NOW, live: { bpm: 140 } })
    expect(bytes(live)).toBeLessThanOrEqual(3600)
    expect(live.state.cur).toBeTruthy()
    finiteEverywhere(live)
  })
})

// The Dynamic Island's expanded view (WidgetViews.swift GlanceIslandBottom): two chips beside up to
// two buttons, one once a third button is there. The preview and the "why not" notes share it.
describe('islandChips', () => {
  const chips = n => Array.from({ length: n }, (_, i) => ({ k: 'c' + i, t: String(i) }))
  it('two chips beside up to two buttons, one beside three', () => {
    expect(G.islandChips({ chips: chips(4), buttons: ['log'] }).map(c => c.k)).toEqual(['c0', 'c1'])
    expect(G.islandChips({ chips: chips(4), buttons: ['log', 'next'] })).toHaveLength(2)
    expect(G.islandChips({ chips: chips(4), buttons: ['log', 'next', 'pause'] }).map(c => c.k)).toEqual(['c0'])
    expect(G.islandChips({ chips: chips(1), buttons: [] })).toHaveLength(1)
    expect(G.islandChips(null)).toEqual([])
  })
})
