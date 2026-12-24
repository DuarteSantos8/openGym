// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const shown = vi.fn()
vi.mock('../components/BodyMap.jsx', () => ({ default: props => { shown(props.levels); return null } }))
import TrainingHeader, { titleFit } from './TrainingHeader.jsx'

globalThis.IS_REACT_ACT_ENVIRONMENT = true
let host, root
beforeEach(() => { shown.mockClear(); host = document.body.appendChild(document.createElement('div')); root = createRoot(host) })
afterEach(() => { act(() => root.unmount()); host.remove() })
const mount = props => act(() => root.render(<MemoryRouter><TrainingHeader date="Wednesday" {...props} /></MemoryRouter>))
const bench = { id: '0025', sets: 4 }, squat = { id: '0043', sets: 4 }
const set = done => ({ w: 60, r: 8, done })

describe('titleFit', () => {
  it('fits the longest word and keeps short names from growing past four letters', () => {
    expect(titleFit('Push Day')).toBe(4)
    expect(titleFit('Leg')).toBe(4)
    expect(titleFit('Shoulders')).toBe(9)
  })
  it('makes a long name smaller even when its words are short', () => {
    expect(titleFit('Push Day A + Pull Day B + Abs')).toBe(10)
  })
})

describe('TrainingHeader', () => {
  it('names the day, and falls back to Today', () => {
    mount({ title: 'Push Day' })
    expect(host.querySelector('h1').textContent).toBe('Push Day')
    mount({})
    expect(host.querySelector('h1').textContent).toBe('Today')
  })
  it('keeps the greeting beside the date, and exposed as a heading', () => {
    mount({ name: 'Sam', title: 'Push Day' })
    expect(host.querySelector('.iv-date').textContent).toBe('Hi Sam · Wednesday')
    // Sign-in flows (and screen reader users) land on the greeting as a heading.
    expect(host.querySelector('.iv-date').getAttribute('role')).toBe('heading')
    mount({ title: 'Push Day' })
    expect(host.querySelector('.iv-date').getAttribute('role')).toBe(null)
  })
  it('draws the muscles today trains, and no map on a day with none', () => {
    mount({ routines: [{ ex: [bench] }] })
    expect(shown.mock.lastCall[0].chest).toBe(4)
    shown.mockClear()
    mount({ routines: [] })
    expect(shown).not.toHaveBeenCalled()
  })
  it('a running session shows its own muscles, not the plan, hot only where sets are done', () => {
    mount({ routines: [{ ex: [bench] }], active: { entries: [{ id: squat.id, sets: [set(false), set(false)] }] } })
    expect(shown.mock.lastCall[0].chest).toBe(0)
    expect(shown.mock.lastCall[0].quadriceps).toBe(1)
    mount({ routines: [{ ex: [bench] }], active: { entries: [{ id: squat.id, sets: [set(true), set(true)] }] } })
    expect(shown.mock.lastCall[0].quadriceps).toBe(4)
  })
})
