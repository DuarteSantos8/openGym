// @vitest-environment happy-dom
// The floor map in a workout (#1583): once per unit, only with the module on and a map that has a
// pin for an exercise, never in a past or edited workout, and it says when an exercise is not mapped.
import React, { act } from 'react'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createRoot } from 'react-dom/client'
import { DEF, useStore } from '../store/useStore.js'
import { emptyFloor, withFloor, NO_GYM } from '../lib/gym-floor.ts'
import FloorGuide from './FloorGuide.jsx'

const clone = v => JSON.parse(JSON.stringify(v))
let root, host
const pin = (id, x, y, ex, extra = {}) => ({ id, x, y, name: id, ex, kind: 'machine', state: 'ok', checked: null, ...extra })
const floor = pins => withFloor({}, NO_GYM, { ...emptyFloor(), pins }, 5)

function setup({ pins = [pin('Leg press', 0.5, 0.5, ['0043']), pin('Rack', 0.2, 0.2, ['0025'])], cur = 0, extra = {} } = {}) {
  const S = clone(DEF)
  Object.assign(S, {
    unit: 'kg', workouts: [], routines: [], gymFloors: floor(pins),
    active: { id: 'a1', cur, entries: [{ id: '0043', sets: [{ w: 100, r: 8 }] }, { id: '0025', sets: [{ w: 60, r: 8 }] }, { id: '0085', sets: [] }], ...extra },
  })
  useStore.setState({ S, user: null })
}
function render(entryIdx) {
  act(() => root.render(<FloorGuide entryIdx={entryIdx} />))
  return host
}

beforeEach(() => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true
  host = document.createElement('div'); document.body.appendChild(host); root = createRoot(host)
})
afterEach(() => { act(() => root.unmount()); host.remove() })

describe('FloorGuide', () => {
  it('shows where the exercise is and where the next one waits, under the current exercise only', () => {
    setup()
    const el = render(0)
    expect(el.querySelector('.floor-guide')).toBeTruthy()
    expect(el.textContent).toContain('Leg press')
    expect(el.textContent).toContain('Next: Rack')
    expect(el.querySelector('.floor-pin.now')).toBeTruthy()
    expect(el.querySelector('.floor-pin.next')).toBeTruthy()
    expect(render(1).querySelector('.floor-guide')).toBeNull()
  })
  it('says so when the exercise has no machine on the map', () => {
    setup({ cur: 2 })
    const el = render(2)
    expect(el.textContent).toContain('is not on the map yet.')
    expect(el.textContent).toContain('Add it')
  })
  it('stays away with the module off, without pins, or in a past workout', () => {
    setup({ extra: {} })
    useStore.setState(s => ({ S: { ...s.S, modules: { floor: false } } }))
    expect(render(0).querySelector('.floor-guide')).toBeNull()
    setup({ pins: [pin('Empty', 0.5, 0.5, [])] })
    expect(render(0).querySelector('.floor-guide')).toBeNull()
    setup({ extra: { backfill: true } })
    expect(render(0).querySelector('.floor-guide')).toBeNull()
  })
})
