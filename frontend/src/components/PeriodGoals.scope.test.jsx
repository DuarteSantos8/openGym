// @vitest-environment happy-dom
// B12: the opt-in all-activity goal scope on screen. The goal says what it counts, shows one
// combined number, and a goal without the flag keeps the number it always showed.
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({ S: null }))
vi.mock('../store/useStore.js', () => ({
  useStore: selector => selector({ S: mocks.S, update: fn => { const next = JSON.parse(JSON.stringify(mocks.S)); fn(next); mocks.S = next } }),
}))
vi.mock('../store/useUI.js', () => ({ useUI: { getState: () => ({ openSheet: () => {} }) } }))

import PeriodGoalsCard, { PeriodGoalSheet } from './PeriodGoals.jsx'
import { periodGoalsOf, withPeriodGoal } from '../lib/period-goals.js'
import { todayISO } from '../lib/format.js'

globalThis.IS_REACT_ACT_ENVIRONMENT = true
let root, host
afterEach(() => { act(() => root.unmount()); host.remove() })
function render(el) {
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
  act(() => root.render(el))
}
const today = todayISO()
const lift = id => ({ id, d: today, start: Date.now() - 3600e3, end: Date.now(), entries: [{ id: '0025', sets: [{ w: 100, r: 5, done: true }] }] })
const click = el => act(() => el.dispatchEvent(new MouseEvent('click', { bubbles: true })))
const button = text => [...host.querySelectorAll('button')].find(b => b.textContent.trim() === text)
const type = (input, v) => act(() => { const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set; set.call(input, v); input.dispatchEvent(new Event('input', { bubbles: true })) })

describe('the card', () => {
  it('shows one combined number for the all-activity goal, and says what it counts', () => {
    let m = withPeriodGoal({}, 'g1', { period: 'month', metric: 'workouts', target: 2 }, 1)
    m = withPeriodGoal(m, 'g2', { period: 'month', metric: 'workouts', scope: 'all-activity', target: 3 }, 1)
    mocks.S = {
      unit: 'kg', periodGoals: m,
      workouts: [lift('a'), lift('b')],
      activities: { r1: { d: today, sport: 'run', min: 30, at: Date.now() - 7200e3, src: 'hc', _ts: 1 } },
    }
    render(<PeriodGoalsCard S={mocks.S} />)
    const rows = [...host.querySelectorAll('.cardio-goal-row')]
    expect(rows.map(r => r.querySelector('.cg-name').textContent)).toEqual(['Workouts', 'All activity · Sessions'])
    // The plain goal keeps its own number: the activity does not sneak into it.
    expect(rows.map(r => r.querySelector('.cg-num').textContent)).toEqual(['2 of 2', '3 of 3'])
    expect(rows[1].getAttribute('data-scope')).toBe('all-activity')
  })
})

describe('the sheet', () => {
  it('offers the all-activity opt-in and keeps it in the stored goal', () => {
    mocks.S = { unit: 'kg', workouts: [] }
    render(<PeriodGoalSheet />)
    click(button('Add a goal'))
    expect(host.querySelector('[data-scope="all-activity"]')).not.toBeNull()
    click(host.querySelector('[data-scope="all-activity"]'))
    // The opt-in says what it counts, and names no activity of its own.
    expect(host.textContent).toContain('Counts workouts and activities together.')
    expect(host.querySelector('[data-kind="run"]').getAttribute('aria-checked')).toBe('false')
    type(host.querySelector('.stp input'), '20')
    click(button('Add'))
    expect(periodGoalsOf(mocks.S).map(({ id, ...g }) => g)).toEqual([{ period: 'month', metric: 'workouts', scope: 'all-activity', target: 20 }])
  })
  it('turns a goal into the all-activity one, and keeps one goal', () => {
    mocks.S = { unit: 'kg', workouts: [], periodGoals: withPeriodGoal({}, 'g1', { period: 'month', metric: 'workouts', target: 12 }, 1) }
    render(<PeriodGoalSheet />)
    click(host.querySelector('.lrow'))
    click(host.querySelector('[data-scope="all-activity"]'))
    type(host.querySelector('.stp input'), '20')
    click(button('Save'))
    expect(periodGoalsOf(mocks.S)).toEqual([{ id: 'g1', period: 'month', metric: 'workouts', scope: 'all-activity', target: 20 }])
  })
  it('does not offer the opt-in for a distance or a load', () => {
    mocks.S = { unit: 'kg', workouts: [] }
    render(<PeriodGoalSheet />)
    click(button('Add a goal'))
    click(button('Distance'))
    expect(host.querySelector('[data-scope="all-activity"]')).toBeNull()
    click(button('Volume'))
    expect(host.querySelector('[data-scope="all-activity"]')).toBeNull()
  })
})
