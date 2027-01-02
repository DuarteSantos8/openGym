// @vitest-environment happy-dom
// Body measurements on Home (tatito786891 on Discord): the measurements you track with their last
// reading and a small line, hideable and movable in Customize like the weight card, and nothing
// at all while none is logged.
import React, { act } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createRoot } from 'react-dom/client'
import { DEF, useStore } from '../store/useStore.js'
import { cardState, setCardState, layoutOf, orderedCards, arrange, resetLayout } from '../lib/page-layout.js'
import { homeMeasurements } from '../components/MeasurementsCard.jsx'
import { mergeStates, stampEdits } from '../lib/sync-merge.ts'
import Home from './Home.jsx'

vi.mock('react-router-dom', () => ({ useNavigate: () => vi.fn() }))
vi.mock('../sheets.jsx', () => ({
  starterPlanSheet: vi.fn(), bwSheet: vi.fn(), goalSheet: vi.fn(), dayOverrideSheet: vi.fn(),
  calendarSheet: vi.fn(), startFlow: vi.fn(), bwDeltaColor: () => '',
}))

const clone = v => JSON.parse(JSON.stringify(v))
const READINGS = [
  { d: '2026-10-01', t: 1, waist: 84, chest: 100, other: [] },
  { d: '2026-11-01', t: 2, waist: 82.5, other: [] },
  { d: '2026-11-20', t: 3, bpSys: 120, bpDia: 80, other: [{ id: 'c1', value: 7, unit: 'none' }] },
]

let host, root
beforeEach(() => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
})
afterEach(() => { act(() => root.unmount()); host.remove() })

const mountWith = extra => {
  useStore.setState({
    S: { ...clone(DEF), routines: [], workouts: [], bodyweight: [], dayPlan: {}, week: {}, active: null, measurements: [], ...extra },
    user: null,
  })
  act(() => root.render(<Home />))
}
const card = () => host.querySelector('.measure-home')

describe('Home body measurements card', () => {
  it('draws nothing while no measurement is logged', () => {
    mountWith({})
    expect(card()).toBeNull()
  })

  it('shows the tracked measurements with their last reading and a line where there are two', () => {
    mountWith({ measurements: clone(READINGS), measureUnit: 'cm' })
    expect(card()).toBeTruthy()
    const waist = card().querySelector('[data-measure="waist"]')
    expect(waist.textContent).toContain('Waist')
    expect(waist.textContent).toContain('82.5')
    expect(waist.textContent).toContain('cm')
    expect(waist.querySelector('svg')).toBeTruthy()
    // one reading: the value, no line
    const chest = card().querySelector('[data-measure="chest"]')
    expect(chest.textContent).toContain('100')
    expect(chest.querySelector('svg')).toBeNull()
  })

  it('takes only the chosen measurements, at most four, blood pressure as one tile', () => {
    const S = {
      ...clone(DEF), measurements: clone(READINGS), measureUnit: 'cm',
      measurementEnabled: ['waist', 'bpSys', 'bpDia', 'pulse'],
      customMeasurements: [{ id: 'c1', name: 'Mood', unit: 'none', enabled: true }],
    }
    const tiles = homeMeasurements(S)
    expect(tiles.map(x => x.key)).toEqual(['waist', 'pair:bp', 'other:c1'])
    expect(tiles[1].text).toBe('120/80')
    expect(tiles[2]).toMatchObject({ label: 'Mood', unit: '', text: '7' })
    expect(homeMeasurements({ ...S, measurementEnabled: ['chest'], customMeasurements: [] }).map(x => x.key)).toEqual(['chest'])
    const many = { ...clone(DEF), measurements: [{ d: '2026-11-01', t: 1, neck: 40, shoulders: 120, chest: 100, waist: 80, hips: 95, other: [] }] }
    expect(homeMeasurements(many)).toHaveLength(4)
  })

  it('a scan mass reads in the profile\'s pounds, and says so', () => {
    const S = { ...clone(DEF), unit: 'lb', measurementEnabled: ['skeletalMuscle'], measurements: [{ d: '2026-11-01', t: 1, skeletalMuscle: 35, other: [] }] }
    expect(homeMeasurements(S)[0]).toMatchObject({ unit: 'lb', text: '77.2' })
  })

  it('hides and comes back through its own switch, which an older app keeps', () => {
    const s = clone(DEF)
    expect(cardState(s, 'home', 'measurements')).toBe('shown')
    setCardState(s, 'home', 'measurements', 'hidden')
    expect(s.showMeasureCard).toBe(false)
    expect(layoutOf(s, 'home').hidden).toContain('measurements')
    // an older app rebuilds S.layout.home from the ids it knows: the switch is untouched
    s.layout = { home: { order: [], hidden: [], folded: [] } }
    expect(cardState(s, 'home', 'measurements')).toBe('hidden')
    expect(arrange(s, 'home', ['measurements', 'bodyweight'])).toEqual(['bodyweight'])
    setCardState(s, 'home', 'measurements', 'folded')
    expect(s.showMeasureCard).toBe(true)
    expect(cardState(s, 'home', 'measurements')).toBe('folded')
    resetLayout(s, 'home')
    expect(cardState(s, 'home', 'measurements')).toBe('shown')
  })

  it('sits after the weight card, also in an order stored before it existed', () => {
    const ids = s => orderedCards(s, 'home').map(c => c.id)
    expect(ids(clone(DEF)).indexOf('measurements')).toBe(ids(clone(DEF)).indexOf('bodyweight') + 1)
    const old = { layout: { home: { order: ['streak', 'bodyweight', 'recap', 'recovery', 'deload', 'challenges', 'checkin'] } } }
    expect(ids(old).slice(0, 3)).toEqual(['streak', 'bodyweight', 'measurements'])
  })

  it('is hidden on Home when switched off', () => {
    mountWith({ measurements: clone(READINGS), showMeasureCard: false })
    expect(card()).toBeNull()
  })

  it('syncs the switch by its own stamp: the later change wins', () => {
    const base = { ...clone(DEF), _ts: 100 }
    const a = stampEdits(base, { ...clone(base), showMeasureCard: false, _ts: 200 }, 200)
    const b = stampEdits(base, { ...clone(base), restSec: 75, _ts: 300 }, 300)
    expect(mergeStates(a, b).showMeasureCard).toBe(false)
    expect(mergeStates(b, a).showMeasureCard).toBe(false)
    const c = stampEdits(a, { ...clone(a), showMeasureCard: true, _ts: 400 }, 400)
    expect(mergeStates(a, c).showMeasureCard).toBe(true)
  })
})
