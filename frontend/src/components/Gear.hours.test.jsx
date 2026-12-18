// @vitest-environment happy-dom
// B08: the line under each piece of gear shows an expected life in hours beside the km one.
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({ S: null, sheets: [] }))
vi.mock('../store/useStore.js', () => {
  const snap = () => ({ S: mocks.S, update: fn => { const next = JSON.parse(JSON.stringify(mocks.S)); fn(next); mocks.S = next } })
  const useStore = selector => selector(snap())
  useStore.getState = snap
  return { useStore }
})
vi.mock('../store/useUI.js', () => {
  const snap = () => ({ toast: () => {}, openSheet: render => { mocks.sheets.push(render); return { close: () => {} } } })
  const useUI = selector => selector(snap())
  useUI.getState = snap
  return { useUI }
})

import { GearSheet, gearLine } from './Gear.jsx'
import { gearOf } from '../lib/gear.js'
import { todayISO } from '../lib/format.js'
import { withActivity } from '../lib/activities.js'

globalThis.IS_REACT_ACT_ENVIRONMENT = true
let root, host
afterEach(() => { if (root) { act(() => root.unmount()); host.remove(); root = null } mocks.sheets = [] })
function render(el) {
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
  act(() => root.render(el))
}
const click = el => act(() => el.dispatchEvent(new MouseEvent('click', { bubbles: true })))
const button = text => [...host.querySelectorAll('button')].find(b => b.textContent.trim() === text)
const setValue = (input, v) => act(() => { const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set; set.call(input, v); input.dispatchEvent(new Event('input', { bubbles: true })) })
const stepper = label => [...host.querySelectorAll('.stp-w')].find(w => w.querySelector('.stp-l').textContent === label).querySelector('input')

const today = todayISO()

describe('the line', () => {
  it('shows the hours life beside the km one', () => {
    expect(gearLine({ unit: 'kg' }, { km: 112, lifeKm: 700, min: 50, lifeMin: 6000 })).toBe('112 of 700 km · 50 min of 100 h')
  })
  it('shows the hours life on its own', () => {
    expect(gearLine({ unit: 'kg' }, { km: 112, min: 50, lifeMin: 6000 })).toBe('112 km · 50 min of 100 h')
  })
  it('leaves a piece with only a km life exactly as it was', () => {
    expect(gearLine({ unit: 'kg' }, { km: 112, lifeKm: 700, min: 50 })).toBe('112 of 700 km · 50 min')
    expect(gearLine({ unit: 'kg' }, { km: 112, min: 50 })).toBe('112 km · 50 min')
  })
  it('counts the hours it came with towards the time', () => {
    expect(gearLine({ unit: 'kg' }, { km: 112, lifeKm: 700, min: 650, startMin: 600, lifeMin: 6000 })).toBe('112 of 700 km · 10 h 50 min of 100 h')
  })
})

describe('the editor', () => {
  it('saves an expected life in hours as minutes, beside the km life', () => {
    mocks.S = { unit: 'kg' }
    render(<GearSheet />)
    click(button('Add gear'))
    setValue(host.querySelector('input[aria-label="Name"]'), 'Treadmill belt')
    setValue(stepper('Distance already on it'), '100')
    setValue(stepper('Expected life (optional)'), '700')
    setValue(stepper('Time already on it'), '10')
    setValue(stepper('Expected life in hours (optional)'), '100')
    click(button('Add'))
    const [g] = gearOf(mocks.S)
    expect(g).toMatchObject({ name: 'Treadmill belt', startKm: 100, lifeKm: 700, startMin: 600, lifeMin: 6000, from: today })
  })
  it('keeps fractional hours unchanged and saves explicit whole-hour edits', () => {
    mocks.S = { unit: 'kg', gear: { belt: { name: 'Treadmill belt', kind: 'other', startMin: 65, lifeMin: 119, _ts: 1 } } }
    render(<GearSheet />)
    click(host.querySelector('.lrow'))
    expect(stepper('Time already on it').value).toBe('1.08')
    expect(stepper('Expected life in hours (optional)').value).toBe('1.98')
    click(button('Save'))
    expect(mocks.S.gear.belt).toMatchObject({ startMin: 65, lifeMin: 119 })
    act(() => root.render(<GearSheet />))
    click(host.querySelector('.lrow'))
    setValue(stepper('Time already on it'), '1')
    setValue(stepper('Expected life in hours (optional)'), '2')
    click(button('Save'))
    expect(mocks.S.gear.belt).toMatchObject({ startMin: 60, lifeMin: 120 })
  })
  it('shows the hours it has when a piece is opened, and keeps them on save', () => {
    mocks.S = { unit: 'kg', gear: { belt: { name: 'Treadmill belt', kind: 'other', startMin: 600, lifeMin: 6000, _ts: 1 } } }
    render(<GearSheet />)
    click(host.querySelector('.lrow'))
    expect(stepper('Time already on it').value).toBe('10')
    expect(stepper('Expected life in hours (optional)').value).toBe('100')
    click(button('Save'))
    expect(mocks.S.gear.belt).toMatchObject({ startMin: 600, lifeMin: 6000 })
  })
})

describe('nothing used yet, and a life used up', () => {
  it('shows zero against each life that is set, and just the distance for a piece with none', () => {
    expect(gearLine({ unit: 'kg' }, { km: 0, lifeKm: 700, min: 0, lifeMin: 6000 })).toBe('0 of 700 km · 0 min of 100 h')
    expect(gearLine({ unit: 'kg' }, { km: 0, min: 0, lifeMin: 6000 })).toBe('0 km · 0 min of 100 h')
    expect(gearLine({ unit: 'kg' }, { km: 0, min: 0 })).toBe('0 km')
  })
  it('past its life it shows the numbers and nothing else, in distance and in hours', () => {
    expect(gearLine({ unit: 'kg' }, { km: 812, lifeKm: 700, min: 7500, lifeMin: 6000 })).toBe('812 of 700 km · 125 h of 100 h')
    expect(gearLine({ unit: 'lb' }, { km: 804.672, lifeKm: 804.672, min: 6000, lifeMin: 6000 })).toBe('500 of 500 mi · 100 h of 100 h')
  })
  it('the list shows a new piece and a worn one without a verdict, colour or label', () => {
    mocks.S = {
      unit: 'kg',
      gear: {
        fresh: { name: 'New shoes', kind: 'shoes', startKm: 12.5, lifeKm: 700, startMin: 90, lifeMin: 3000, _ts: 1 },
        worn: { name: 'Worn shoes', kind: 'shoes', startKm: 800, lifeKm: 700, startMin: 7500, lifeMin: 6000, _ts: 1 },
      },
      activities: {}, workouts: [],
    }
    render(<GearSheet />)
    const rows = [...host.querySelectorAll('.lrow')]
    expect(rows.map(r => r.querySelector('.lrow-t').textContent)).toEqual(['Worn shoes', 'New shoes'])
    expect(rows.map(r => r.querySelector('.lrow-s').textContent)).toEqual(['800 of 700 km · 125 h of 100 h', '12.5 of 700 km · 1 h 30 min of 50 h'])
    expect(host.querySelector('.red, .green, .met, .over')).toBeNull()
  })
  it('the list follows an activity that is edited or removed', () => {
    const road = { name: 'Road shoes', kind: 'shoes', startKm: 100, lifeKm: 700, _ts: 1 }
    mocks.S = { unit: 'kg', gear: { road }, activities: { a: { d: today, sport: 'run', min: 50, km: 12, gear: 'road', src: 'import', _ts: 1 } }, workouts: [] }
    render(<GearSheet />)
    const line = () => host.querySelector('.lrow-s').textContent
    expect(line()).toBe('112 of 700 km · 50 min')
    mocks.S = { ...mocks.S, activities: withActivity(mocks.S.activities, 'a', { ...mocks.S.activities.a, km: 20, min: 90 }, 5) }
    act(() => root.render(<GearSheet />))
    expect(line()).toBe('120 of 700 km · 1 h 30 min')
    mocks.S = { ...mocks.S, activities: withActivity(mocks.S.activities, 'a', null, 6) }
    act(() => root.render(<GearSheet />))
    expect(line()).toBe('100 of 700 km')
  })
})
