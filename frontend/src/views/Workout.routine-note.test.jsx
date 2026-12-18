// @vitest-environment happy-dom
// #1742: the note of each routine the session holds, read only, at the top of the workout.
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, describe, expect, it, vi } from 'vitest'
import Workout from './Workout.jsx'
import { DEF, useStore } from '../store/useStore.js'
import { useUI } from '../store/useUI.js'

vi.mock('../lib/sound.js', () => ({ prepareAudio: vi.fn(), beep: vi.fn(), chime: vi.fn(), vibrate: vi.fn(), alertBuzz: vi.fn(), unlock: vi.fn() }))
vi.mock('../lib/api.js', () => ({ api: vi.fn(() => Promise.resolve({})), appBase: () => '/' }))

globalThis.IS_REACT_ACT_ENVIRONMENT = true
const clone = v => JSON.parse(JSON.stringify(v))
let root, container
const entry = (id, rid) => ({ id, rid, target: { sets: 1, reps: 5, weight: 60 }, sets: [{ w: 60, r: 5, done: false }] })
function mount({ entries, routines, editing = false, view = 'list', patch = {}, note }) {
  const S = clone(DEF)
  Object.assign(S, patch)
  S.weighIn = false
  S.routines = routines
  S.active = { id: 's', d: '2026-12-08', start: Date.now() - 600_000, routineIds: routines.map(r => r.id), name: 'Push', bw: null, cur: 0, workoutView: view, note,
    ...(editing ? { editingWorkoutId: 'w1' } : {}), entries }
  useStore.setState({ S, user: null })
  useUI.setState({ sheets: [], toastMsg: '', timer: null, work: null })
  container = document.createElement('div'); document.body.appendChild(container); root = createRoot(container)
  act(() => root.render(<MemoryRouter><Workout /></MemoryRouter>))
}
afterEach(() => { act(() => root.unmount()); container.remove(); useUI.getState().stopRest() })
const cards = () => [...container.querySelectorAll('[data-routine-note]')]

describe('the routine note in a workout (#1742)', () => {
  const push = { id: 'push', name: 'Push', ex: [], note: 'Strict rests.\nDrop the last set if short.' }
  const core = { id: 'core', name: 'Core', ex: [] }
  const arms = { id: 'arms', name: 'Arms', ex: [], note: 'Squeeze at the top' }

  it('shows each routine\'s note once, under its name, for the routines the exercises came from', () => {
    mount({ routines: [push, core, arms], entries: [entry('0025', 'push'), entry('0032', 'core'), entry('0289', 'arms'), entry('0026', 'push')] })
    expect(cards().map(c => c.querySelector('.wk-rnote-n').textContent)).toEqual(['Push', 'Arms'])
    // a short note is not folded: its line break is kept (a <br>, not a raw newline)
    expect(cards()[0].querySelector('.wk-rnote-b').innerHTML).toBe('<span>Strict rests.<br>Drop the last set if short.</span>')
    // read only: nothing in it to type into
    expect(cards()[0].querySelector('textarea, input')).toBeNull()
  })

  it('is there in the one-at-a-time view too', () => {
    mount({ routines: [push], entries: [entry('0025', 'push')], view: 'focus' })
    expect(cards()).toHaveLength(1)
  })

  it('a long note folds to a few lines and opens on a tap', () => {
    // the clamped body reads taller than it shows, the way a browser lays out a long note
    const proto = HTMLElement.prototype
    const was = { s: Object.getOwnPropertyDescriptor(proto, 'scrollHeight'), c: Object.getOwnPropertyDescriptor(proto, 'clientHeight') }
    Object.defineProperty(proto, 'scrollHeight', { configurable: true, get() { return this.classList?.contains('wk-rnote-b') ? 200 : 0 } })
    Object.defineProperty(proto, 'clientHeight', { configurable: true, get() { return this.classList?.contains('wk-rnote-b') ? 60 : 0 } })
    try { mount({ routines: [push], entries: [entry('0025', 'push')] }) } finally {
      for (const [k, d] of [['scrollHeight', was.s], ['clientHeight', was.c]]) { if (d) Object.defineProperty(proto, k, d); else delete proto[k] }
    }
    const card = cards()[0]
    expect(card.tagName).toBe('BUTTON')
    expect(card.getAttribute('aria-expanded')).toBe('false')
    act(() => card.click())
    expect(cards()[0].getAttribute('aria-expanded')).toBe('true')
    expect(cards()[0].querySelector('.wk-rnote-b').classList.contains('open')).toBe(true)
  })

  it('stays out of a freestyle session and of editing a saved workout', () => {
    mount({ routines: [push], entries: [entry('0025', undefined)] })
    expect(cards()).toHaveLength(0)
    act(() => root.unmount()); container.remove()
    mount({ routines: [push], entries: [entry('0025', 'push')], editing: true })
    expect(cards()).toHaveLength(0)
  })
})

describe('notes show their formatting in the workout', () => {
  const none = { id: 'none', name: 'None', ex: [] }
  const strip = el => el.innerHTML.replace(/<svg.*?<\/svg>/g, '')
  it('the exercise notes keep their wrapper and show bold, italic and lists', () => {
    const pin = { id: 'p', d: '2026-09-01', start: 1, entries: [{ id: '0025', note: 'Grip **narrow**', notePin: true, sets: [] }] }
    mount({ routines: [none], entries: [{ ...entry('0025'), note: 'Slow *down*\n- brace' }], patch: { exNotes: { '0025': 'Elbows **in**' }, workouts: [pin] } })
    const out = [...container.querySelectorAll('.exnote')].map(strip)
    expect(out).toContain('Elbows <strong class="note-b">in</strong>')
    expect(out).toContain('Slow <em>down</em><ul class="note-ul"><li>brace</li></ul>')
    expect(out.some(h => h.includes('Grip <strong class="note-b">narrow</strong>'))).toBe(true)
  })

  it('the session note on the end card is one clamped child', () => {
    mount({ routines: [none], entries: [entry('0025')], note: 'Felt **great** today' })
    const el = container.querySelector('.wk-end-note')
    expect(el.querySelector('strong').textContent).toBe('great')
    expect(el.childNodes.length).toBe(1)
  })

  it('a short list note that fits is shown as a list', () => {
    const l3 = { id: 'l3', name: 'L3', ex: [], note: '- a\n- b\n- c' }
    mount({ routines: [l3], entries: [entry('0025', 'l3')] })
    expect(cards()[0].querySelectorAll('.wk-rnote-b ul li')).toHaveLength(3)
  })

  it('a routine note is flat while folded and formatted once opened; five short list lines still offer to open', () => {
    const list = { id: 'l', name: 'List', ex: [], note: 'Rules:\n- a\n- **b**\n- c\n- d' }
    mount({ routines: [list], entries: [entry('0025', 'l')] })
    const card = cards()[0]
    expect(card.tagName).toBe('BUTTON')
    expect(strip(card.querySelector('.wk-rnote-b'))).toBe('<span>Rules: • a • <strong class="note-b">b</strong> • c • d</span>')
    act(() => card.click())
    expect(strip(cards()[0].querySelector('.wk-rnote-b'))).toBe('<span>Rules:<ul class="note-ul"><li>a</li><li><strong class="note-b">b</strong></li><li>c</li><li>d</li></ul></span>')
  })
})

describe('a link never sits inside the folded routine note button', () => {
  it('open or folded, no anchor in the button', () => {
    const l = { id: 'l', name: 'Links', ex: [], note: 'Rules https://x.y/a\n- a\n- b\n- c' }
    mount({ routines: [l], entries: [entry('0025', 'l')] })
    const card = cards()[0]
    expect(card.tagName).toBe('BUTTON')
    expect(card.querySelector('a')).toBeNull()
    act(() => card.click())
    expect(cards()[0].getAttribute('aria-expanded')).toBe('true')
    expect(cards()[0].textContent).toContain('https://x.y/a')
    expect(cards()[0].querySelector('a')).toBeNull()
  })

  it('a short routine note keeps its link; the button variant does not', () => {
    const short = { id: 's', name: 'Short', ex: [], note: 'See [form](https://x.y)' }
    mount({ routines: [short], entries: [entry('0025', 's')] })
    expect(cards()[0].tagName).toBe('DIV')
    expect(cards()[0].querySelector('a.note-a')).not.toBeNull()
    act(() => root.unmount()); container.remove()
    const long = { id: 'l', name: 'Long', ex: [], note: '[form](https://x.y)\n- a\n- b\n- c\n- d' }
    mount({ routines: [long], entries: [entry('0025', 'l')] })
    expect(cards()[0].tagName).toBe('BUTTON')
    expect(cards()[0].querySelector('a')).toBeNull()
  })
})

describe('a link in the exercise note (.exnote)', () => {
  it('is not inside a button', () => {
    mount({ routines: [], entries: [{ ...entry('0025'), note: 'Form video https://x.y/a' }] })
    const a = container.querySelector('.exnote a.note-a')
    expect(a).not.toBeNull()
    expect(a.closest('button, [role="button"]')).toBeNull()
  })
})
