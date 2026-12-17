import { describe, expect, it } from 'vitest'
import {
  NO_GYM, PINS_MAX, emptyFloor, cleanFloor, floorKey, floorOf, withFloor, addPin, updatePin, removePin,
  markChecked, findExercise, guideFor, hasPins, unmapped, exportFloor, importFloor, metres,
} from './gym-floor.ts'

// The gym floor map (#1583): the plan you draw once, the pins on it, and the guide that says where
// the current and the next exercise are. Pure helpers, so the rules are pinned here.

const seq = () => { let i = 0; return () => (++i) / 1000 }
const room = (pins = []) => ({ ...emptyFloor(), pins })
const pin = (id, x, y, ex, extra = {}) => ({ id, x, y, name: id, ex, kind: 'machine', state: 'ok', checked: null, ...extra })

describe('a floor as it is stored', () => {
  it('keeps the room in range and every spot on the plan', () => {
    const f = cleanFloor({ w: 1000, d: -3, entrance: { x: 3, y: -1 }, pins: [{ id: 'a', x: 2, y: 'x', ex: ['0025', '0025', ''] }] })
    expect(f.w).toBe(200)
    expect(f.d).toBe(4)
    expect(f.entrance).toEqual({ x: 1, y: 0 })
    expect(f.pins[0]).toMatchObject({ id: 'a', x: 1, y: 0.5, ex: ['0025'], state: 'ok', kind: 'machine', checked: null })
  })
  it('drops pins without an id and repeated ids, and stops at the limit', () => {
    const many = Array.from({ length: PINS_MAX + 20 }, (_, i) => ({ id: 'p' + i }))
    const f = cleanFloor({ pins: [{ x: 0 }, { id: 'p0', name: 'twice' }, ...many] })
    expect(f.pins).toHaveLength(PINS_MAX)
    expect(f.pins[0].name).toBe('twice')
  })
  it('is not a floor without a pin list', () => {
    expect(cleanFloor(null)).toBeNull()
    expect(cleanFloor({ w: 10 })).toBeNull()
    expect(cleanFloor({ _ts: 5 })).toBeNull()
  })
  it('reads only real days as checked', () => {
    expect(cleanFloor({ pins: [{ id: 'a', checked: 'yesterday' }] }).pins[0].checked).toBeNull()
    expect(cleanFloor({ pins: [{ id: 'a', checked: '2026-12-01' }] }).pins[0].checked).toBe('2026-12-01')
  })
})

describe('which gym the floor belongs to', () => {
  const gyms = [{ id: 'g1', name: 'City' }, { id: 'g2', name: 'Home' }]
  it('is the active gym', () => {
    expect(floorKey({ equipProfiles: gyms, activeEquipId: 'g2' })).toBe('g2')
  })
  it('is the profile\'s one floor without gyms, or with an active gym that is gone', () => {
    expect(floorKey({})).toBe(NO_GYM)
    expect(floorKey({ equipProfiles: gyms, activeEquipId: 'g9' })).toBe(NO_GYM)
  })
  it('each gym keeps its own floor, stamped, and a removed one stays removed', () => {
    let map = withFloor({}, 'g1', room([pin('a', 0.2, 0.2, ['0025'])]), 100)
    map = withFloor(map, 'g2', room(), 200)
    expect(map.g1._ts).toBe(100)
    expect(map.g2._ts).toBe(200)
    expect(floorOf({ gymFloors: map, equipProfiles: gyms, activeEquipId: 'g1' }).pins).toHaveLength(1)
    map = withFloor(map, 'g1', null, 300)
    expect(map.g1).toEqual({ _ts: 300 })
    expect(floorOf({ gymFloors: map }, 'g1')).toBeNull()
  })
})

describe('editing pins', () => {
  it('a new pin gets an id of its own', () => {
    const rand = seq()
    let f = room()
    const a = addPin(f, { x: 0.1, y: 0.1 }, {}, rand); f = a.floor
    const b = addPin(f, { x: 0.9, y: 0.9 }, { name: 'Rack', ex: ['0043'] }, rand); f = b.floor
    expect(a.pin.id).not.toBe(b.pin.id)
    expect(f.pins.map(p => p.name)).toEqual(['', 'Rack'])
  })
  it('a change keeps the id, a removal takes the pin out', () => {
    let f = room([pin('a', 0.1, 0.1, []), pin('b', 0.5, 0.5, [])])
    f = updatePin(f, 'a', { id: 'zzz', state: 'out', x: 0.4 })
    expect(f.pins[0]).toMatchObject({ id: 'a', state: 'out', x: 0.4 })
    expect(removePin(f, 'a').pins.map(p => p.id)).toEqual(['b'])
  })
  it('a check stamps the day', () => {
    const f = markChecked(room([pin('a', 0.1, 0.1, [])]), 'a', '2026-12-17')
    expect(f.pins[0].checked).toBe('2026-12-17')
  })
})

describe('finding an exercise on the floor', () => {
  const f = room([
    pin('far', 0.9, 0.1, ['0025']),
    pin('near', 0.5, 0.8, ['0025']),
    pin('broken', 0.5, 0.95, ['0025'], { state: 'out' }),
    pin('rack', 0.1, 0.5, ['0043']),
    pin('old', 0.2, 0.2, ['0099'], { state: 'gone' }),
    pin('fixme', 0.3, 0.3, ['0100'], { state: 'out' }),
  ])
  it('prefers a working pin, then the nearest one', () => {
    expect(findExercise(f, '0025').pin.id).toBe('near')
    expect(findExercise(f, '0025', { x: 1, y: 0 }).pin.id).toBe('far')
  })
  it('says so when the only pin is out of order', () => {
    expect(findExercise(f, '0100')).toMatchObject({ out: true, gone: false })
    expect(findExercise(f, '0100').pin.id).toBe('fixme')
  })
  it('tells a removed machine from one that was never mapped', () => {
    expect(findExercise(f, '0099')).toEqual({ pin: null, out: false, gone: true })
    expect(findExercise(f, '7777')).toEqual({ pin: null, out: false, gone: false })
  })
  it('lists what has no pin at all', () => {
    expect(unmapped(f, ['0025', '7777', '0099'])).toEqual(['7777'])
  })
  it('has nothing to guide with until a pin that is still there names an exercise', () => {
    expect(hasPins(room([pin('a', 0, 0, [])]))).toBe(false)
    expect(hasPins(room([pin('a', 0, 0, ['1'], { state: 'gone' })]))).toBe(false)
    expect(hasPins(room([pin('a', 0, 0, ['1'], { state: 'out' })]))).toBe(true)
    expect(hasPins(null)).toBe(false)
  })
})

describe('the guide during a workout', () => {
  const f = room([pin('a', 0.5, 0.5, ['A']), pin('b', 0.5, 0, ['B']), pin('c', 0, 0, ['C'])])
  it('walks from the entrance on the first exercise, then to the next', () => {
    const g = guideFor(f, ['A'], 'B', { first: true })
    expect(g.route).toEqual([f.entrance, f.pins[0], f.pins[1]])
    expect(g.now[0].pin.id).toBe('a')
    expect(g.next.pin.id).toBe('b')
    expect(g.distance).toBe(12) // 6 m up to the middle, 6 m on to the far wall
    expect(g.toNext).toBe(6)
  })
  it('a superset has a stop per exercise, in order', () => {
    const g = guideFor(f, ['B', 'C'], null)
    expect(g.now.map(s => s.pin.id)).toEqual(['b', 'c'])
    expect(g.next).toBeNull()
    expect(g.distance).toBe(10)
  })
  it('an unmapped exercise is a stop without a pin, and the walk goes on without it', () => {
    const g = guideFor(f, ['X'], 'A')
    expect(g.now[0]).toMatchObject({ exId: 'X', pin: null })
    expect(g.route).toEqual([f.pins[0]])
    expect(g.distance).toBe(0)
    expect(g.toNext).toBe(0)
  })
  it('measures in metres of the room', () => {
    expect(metres({ w: 10, d: 20 }, { x: 0, y: 0 }, { x: 1, y: 1 })).toBeCloseTo(Math.hypot(10, 20))
  })
})

describe('export and import', () => {
  it('round-trips a floor without its stamp', () => {
    const f = { ...room([pin('a', 0.25, 0.75, ['0025'], { checked: '2026-12-01' })]), _ts: 99 }
    const back = importFloor(exportFloor(f, 'City gym'))
    expect(back.name).toBe('City gym')
    expect(back.floor._ts).toBeUndefined()
    expect(back.floor.pins).toEqual(cleanFloor(f).pins)
  })
  it('refuses text that is not an export', () => {
    expect(importFloor('nope')).toBeNull()
    expect(importFloor(JSON.stringify({ format: 'something-else', version: 1, floor: room() }))).toBeNull()
    expect(importFloor(JSON.stringify({ format: 'opengym-gym-floor', version: 2, floor: room() }))).toBeNull()
    expect(importFloor(JSON.stringify({ format: 'opengym-gym-floor', version: 1, floor: { pins: 'x' } }))).toBeNull()
  })
})

describe('the floors in a sync', async () => {
  const { stampChange, mergeStates } = await import('./sync-merge.ts')
  const clone = o => JSON.parse(JSON.stringify(o))
  const edit = (S, fn, wall) => { const next = clone(S); fn(next); next._ts = stampChange(S, next, wall); return next }
  const base = () => ({ _ts: 1000, unit: 'kg', routines: [], workouts: [], customEx: [], equipProfiles: [{ id: 'g1', name: 'City', _ts: 900 }, { id: 'g2', name: 'Home', _ts: 900 }], gymFloors: {} })
  for (const order of ['phone newer', 'laptop newer']) {
    it(`two devices drawing two gyms keep both (${order})`, () => {
      const S = base()
      const phone = edit(S, s => { s.gymFloors = withFloor(s.gymFloors, 'g1', room([pin('a', 0.1, 0.1, ['0025'])]), 2000) }, order === 'phone newer' ? 5000 : 3000)
      const laptop = edit(S, s => { s.gymFloors = withFloor(s.gymFloors, 'g2', room([pin('b', 0.9, 0.9, ['0043'])]), 2500) }, order === 'phone newer' ? 3000 : 5000)
      for (const [a, b] of [[phone, laptop], [laptop, phone]]) {
        const m = mergeStates(a, b)
        expect(floorOf(m, 'g1').pins[0].id).toBe('a')
        expect(floorOf(m, 'g2').pins[0].id).toBe('b')
      }
    })
  }
  it('the later edit of the same gym wins, a removal included', () => {
    const S = base()
    const drawn = edit(S, s => { s.gymFloors = withFloor(s.gymFloors, 'g1', room([pin('a', 0.1, 0.1, ['0025'])]), 2000) }, 3000)
    const removed = edit(drawn, s => { s.gymFloors = withFloor(s.gymFloors, 'g1', null, 4000) }, 4000)
    for (const [a, b] of [[drawn, removed], [removed, drawn]]) expect(floorOf(mergeStates(a, b), 'g1')).toBeNull()
  })
})

describe('what the workout guides to', async () => {
  const { stopsOf } = await import('./gym-floor.ts')
  const entries = [{ id: 'A', sets: [{ done: true }] }, { id: 'B', sets: [] }, { id: 'C', sets: [] }, { id: 'D', sets: [] }]
  const units = [[0], [1, 2], [3]]
  it('the unit at the cursor, then the first of the next unit', () => {
    expect(stopsOf(entries, units, 1)).toEqual({ nowIds: ['B', 'C'], nextId: 'D', first: false })
    expect(stopsOf(entries, units, 3)).toEqual({ nowIds: ['D'], nextId: null, first: false })
  })
  it('starts at the entrance before the first set', () => {
    expect(stopsOf(entries.map(e => ({ ...e, sets: [] })), units, 0).first).toBe(true)
  })
  it('nothing for a cursor outside the workout', () => {
    expect(stopsOf(entries, units, 9)).toEqual({ nowIds: [], nextId: null, first: false })
  })
})
