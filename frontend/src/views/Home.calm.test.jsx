// @vitest-environment happy-dom
// A new profile's Home (lib/calm-home.ts): the week and the plan card until the first finished
// workout; the other cards come after it, and an existing profile's Home is untouched.
import React, { act } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createRoot } from 'react-dom/client'
import { useStore, freshState } from '../store/useStore.js'
import { todayISO } from '../lib/format.ts'
import Home from './Home.jsx'

vi.mock('react-router-dom', () => ({ useNavigate: () => vi.fn() }))
vi.mock('../sheets.jsx', () => ({
  starterPlanSheet: vi.fn(), bwSheet: vi.fn(), goalSheet: vi.fn(), dayOverrideSheet: vi.fn(), workoutDetailSheet: vi.fn(),
  calendarSheet: vi.fn(), startFlow: vi.fn(), bwDeltaColor: () => '', weighInsSheet: vi.fn(),
}))

vi.mock('../components/Seasonal.jsx', () => ({ SeasonDeco: ({ spot }) => <i data-spot={spot} /> }))

let host, root
beforeEach(() => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
})
afterEach(() => { act(() => root.unmount()); host.remove() })
const home = over => { useStore.setState({ S: { ...freshState(), ...over }, user: null }); act(() => root.render(<Home />)) }
const heads = () => [...host.querySelectorAll('.card-head-title')].map(e => e.textContent)
const has = text => [...host.querySelectorAll('button')].some(b => b.textContent.trim() === text)
const plan = { routines: [{ id: 'r1', name: 'Push', ex: [] }] }
const w = n => Array.from({ length: n }, (_, i) => ({ id: 'w' + i, d: todayISO(), start: Date.now() - 4e6, end: Date.now() - 3e6, entries: [] }))

describe('Home of a new profile', () => {
  it('without a plan: the week and the plan card, one green button, nothing else', () => {
    home()
    expect(heads()).toEqual(['Welcome!'])
    expect(host.querySelectorAll('.btn.primary')).toHaveLength(1)
    expect(host.querySelector('.week')).toBeTruthy()
    expect(has('Choose a different workout')).toBe(false)
    expect(has('Customize')).toBe(false)
    expect(host.querySelector('[data-rule-welcome]')).toBeNull()
  })
  it('Welcome comes before the seasonal card until there is a plan; an older profile keeps its order', () => {
    const order = () => [...host.querySelectorAll('.card-head-title, [data-spot="home-advent"]')].map(e => e.dataset.spot || e.textContent).slice(0, 2)
    home()
    expect(order()).toEqual(['Welcome!', 'home-advent'])
    home({ calmHome: undefined })
    expect(order()).toEqual(['home-advent', 'Welcome!'])
  })
  it('with a plan, before the first workout: only the week card', () => {
    home(plan)
    expect(heads()).toEqual([])
    expect(has('Choose a different workout')).toBe(true)
  })
  it('after the first workout the cards come, the streak question after the third', () => {
    home({ ...plan, workouts: w(1) })
    expect(heads()).toContain('Body weight')
    expect(heads().some(h => /week streak/.test(h))).toBe(true)
    expect(heads()).not.toContain('Check in')
    expect(has('Customize')).toBe(true)
    expect(host.querySelector('[data-rule-welcome]')).toBeNull()
    home({ ...plan, workouts: w(3) })
    expect(host.querySelector('[data-rule-welcome]')).toBeTruthy()
  })
  it('the check-in and locker card come with the first saved code', () => {
    home({ gymCards: [{ id: 'c', label: 'Gym', value: '1' }] })
    expect(heads()).toEqual(['Welcome!', 'Check in'])
    expect(host.querySelector('.locker')).toBeTruthy()
  })
  it('a profile from before keeps all of them, even empty', () => {
    home({ calmHome: undefined })
    expect(heads()).toEqual(expect.arrayContaining(['Welcome!', 'Check in', 'Body weight']))
    expect(has('Choose a different workout')).toBe(true)
  })
})
