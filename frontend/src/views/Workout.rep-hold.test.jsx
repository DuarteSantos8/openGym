// @vitest-environment happy-dom
// Hold each rep in the workout (rehab feedback, 1.4.7): a tag says the hold, and opens the tempo
// guide counting the holds: hold, back to rest, next rep.
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import Workout from './Workout.jsx'
import { DEF, useStore } from '../store/useStore.js'
import { useUI } from '../store/useUI.js'

vi.mock('../lib/sound.js', () => ({ prepareAudio: vi.fn(), beep: vi.fn(), vibrate: vi.fn(), alertBuzz: vi.fn(), unlock: vi.fn(), restOver: vi.fn(), queueTones: vi.fn(() => () => {}) }))
vi.mock('../lib/api.js', () => ({ api: vi.fn(() => Promise.resolve({})) }))
globalThis.IS_REACT_ACT_ENVIRONMENT = true
const clone = value => JSON.parse(JSON.stringify(value))
const PUSHUP = '0662'
const mounted = []
let root, container
beforeEach(() => { vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date'] }); useUI.setState({ sheets: [], toastMsg: '', timer: null, work: null }) })
afterEach(() => {
  act(() => { mounted.splice(0).forEach(r => r.unmount()) })
  if (root) act(() => root.unmount()); container?.remove(); root = container = null
  vi.useRealTimers()
})
function mount(sets, target) {
  const S = clone(DEF)
  Object.assign(S, { unit: 'kg', workoutView: 'list' })
  S.active = { id: 'a', d: '2026-10-09', start: Date.now(), routineId: null, name: 'Rehab', bw: null, cur: 0, workoutView: 'list', entries: [{ id: PUSHUP, target, sets }] }
  useStore.setState({ S, user: null })
  container = document.createElement('div')
  document.body.appendChild(container)
  root = createRoot(container)
  act(() => root.render(<MemoryRouter><Workout /></MemoryRouter>))
}
const renderTop = () => {
  const sheet = useUI.getState().sheets.at(-1)
  const host = document.createElement('div')
  document.body.appendChild(host)
  const r = createRoot(host)
  mounted.push(r)
  act(() => r.render(sheet.render(() => useUI.getState().closeSheet(sheet.id))))
  return host
}
const tag = () => [...container.querySelectorAll('.tempo-tag')].find(b => /^Hold /.test(b.textContent))

describe('hold each rep in the workout', () => {
  it('shows the hold and counts the holds of the set up next', () => {
    mount([{ r: 10, done: true }, { r: 8, done: false }], { mode: 'reps', sets: 2, reps: 10, bodyweight: true, repHold: 5 })
    expect(tag().textContent).toBe('Hold 5 s')
    act(() => tag().click())
    const guide = renderTop()
    expect(guide.textContent).toContain('Hold 5 s each rep')
    expect(guide.textContent).toContain('8 reps')
    expect(guide.textContent).toContain('40 s under tension')
    act(() => [...guide.querySelectorAll('button')].find(b => b.textContent.trim() === 'Start').click())
    act(() => { vi.advanceTimersByTime(4000) })
    const stage = guide.querySelector('.tempo-stage')
    expect(stage.className).toContain('ph-hold')
    expect(stage.textContent).toContain('Rep 1 of 8')
    act(() => { vi.advanceTimersByTime(5000) })
    expect(guide.querySelector('.tempo-stage').className).toContain('ph-back')
    // The gap between holds gets you ready for the next rep (QA 1.4.7), it is not a rest.
    expect(guide.querySelector('.tempo-stage').textContent).toContain('Get set')
    expect(guide.querySelector('.tempo-stage').textContent).toContain('Rep 2 of 8')
  })
  it('no hold, no tag', () => {
    mount([{ r: 10, done: false }], { mode: 'reps', sets: 1, reps: 10, bodyweight: true })
    expect(tag()).toBeUndefined()
  })
})
