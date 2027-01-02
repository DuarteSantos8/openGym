// @vitest-environment happy-dom
// The order of an exercise's settings: every number in the plan on top, the categories that shape
// it closed underneath, what belongs to the exercise everywhere apart from both, and Save in reach.
import React, { act } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createRoot } from 'react-dom/client'
import { EXDB, EXIDX } from './lib/exercises.ts'
import { useStore } from './store/useStore.js'
import { useUI } from './store/useUI.js'
import { exConfigSheet } from './sheets.jsx'
import { _setLangState } from './lib/i18n-core.ts'
import { bindUI } from './components/ui.jsx'

const barbell = EXDB.find(e => e.id === '0025')
const cardio = EXDB.find(e => e.bp === 'cardio')
const mounted = []
function open(ex, cfg, onSave = vi.fn(), opts) {
  exConfigSheet(ex, cfg, onSave, undefined, undefined, null, undefined, undefined, opts)
  const sheet = useUI.getState().sheets.at(-1)
  const host = document.createElement('div')
  document.body.appendChild(host)
  const root = createRoot(host)
  mounted.push([root, host])
  act(() => root.render(sheet.render(() => useUI.getState().closeSheet(sheet.id))))
  return host
}
const plain = { sets: 3, reps: 10, weight: 80, mode: 'reps' }
const groups = host => [...host.querySelectorAll('.cfg-group')]
const group = (host, title) => groups(host).find(g => g.querySelector('.cfg-group-t').textContent === title)
const labels = el => [...el.querySelectorAll('.stp-l')].map(l => l.textContent)
const toggle = g => act(() => g.querySelector('.cfg-group-h').click())
const summary = g => g.querySelector('.cfg-group-s').textContent
const save = host => host.querySelector('.cfg-save')

beforeEach(() => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true
  _setLangState('en', null, null, null)
  bindUI(useUI)
  useUI.setState({ sheets: [] })
  useStore.setState(s => ({ S: { ...s.S, unit: 'kg', restSec: 90 } }))
  document.body.innerHTML = ''
})
afterEach(() => { act(() => { mounted.splice(0).forEach(([root, host]) => { root.unmount(); host.remove() }) }) })

describe('exercise settings: the order', () => {
  it('opens on the plan, with every category closed', () => {
    const host = open(barbell, plain)
    expect(labels(host.querySelector('.cfg-plan')).slice(0, 3)).toEqual(['Sets', 'Reps', 'Weight (kg)'])
    expect(groups(host).map(g => g.querySelector('.cfg-group-t').textContent)).toEqual(['Set type', 'Progression', 'Execution', 'Warm-ups and rest', 'Equipment'])
    for (const g of groups(host)) {
      expect(g.querySelector('.cfg-group-h').getAttribute('aria-expanded')).toBe('false')
      expect(g.querySelector('.cfg-group-b').hidden).toBe(true)
    }
  })

  it('opens several at once and keeps them open', () => {
    const host = open(barbell, plain)
    toggle(group(host, 'Set type'))
    toggle(group(host, 'Execution'))
    expect(group(host, 'Set type').querySelector('.cfg-group-b').hidden).toBe(false)
    expect(group(host, 'Execution').querySelector('.cfg-group-b').hidden).toBe(false)
    toggle(group(host, 'Set type'))
    expect(group(host, 'Set type').querySelector('.cfg-group-b').hidden).toBe(true)
  })

  it('puts the numbers a rule or a set type brings into the plan, not into its category', () => {
    const host = open(barbell, { ...plain, prog: 'double', repsMin: 8, intensifier: { type: 'dropset', count: 1, pct: 20 }, backoff: true, backoffPct: 90 })
    const plan = labels(host.querySelector('.cfg-plan'))
    for (const l of ['At least', 'At most', 'Step (kg)', 'Drops', 'Weight drop (%)', 'Lighter by (%)']) expect(plan, l).toContain(l)
    expect(labels(group(host, 'Progression'))).toEqual([])
    expect(labels(group(host, 'Set type'))).toEqual([])
  })

  it('says in a line what is set, and marks only what is the slot’s own', () => {
    const host = open(barbell, { ...plain, tempo: '3-1-1-0' })
    expect(summary(group(host, 'Execution'))).toBe('Tempo 3-1-1-0')
    expect(summary(group(host, 'Set type'))).toBe('All sets the same')
    expect(summary(group(host, 'Warm-ups and rest'))).toBe('Rest: 1:30 · Warm-ups: None')
    expect(groups(host).filter(g => g.querySelector('.cfg-group-dot')).map(g => g.querySelector('.cfg-group-t').textContent)).toEqual(['Execution'])
  })

  it('shows cardio only what cardio has', () => {
    const host = open(cardio, { sets: 1, min: 20, speed: 8 })
    expect(groups(host).map(g => g.querySelector('.cfg-group-t').textContent)).toEqual(['Rest'])
  })

  it('says how much Save will change, and nothing before there is something', () => {
    const onSave = vi.fn()
    const host = open(barbell, plain, onSave)
    expect(save(host).dataset.changes).toBeUndefined()
    act(() => host.querySelector('.cfg-plan .stp button:last-child').click())
    expect(save(host).dataset.changes).toBe('1 change')
    act(() => save(host).click())
    expect(onSave.mock.calls[0][0]).toMatchObject({ sets: 4, reps: 10, weight: 80 })
  })

  it('types the reps of one side on a per-side exercise and stores the total of both', () => {
    const onSave = vi.fn()
    const host = open(barbell, { ...plain, reps: 20, side: true }, onSave)
    const reps = [...host.querySelectorAll('.cfg-plan .stp-w')].find(w => w.querySelector('.stp-l').textContent === 'Reps')
    expect(reps.querySelector('input').value).toBe('10')
    act(() => reps.querySelector('button:last-child').click())
    expect(host.querySelector('.setchart').textContent).toContain('2×11')
    act(() => save(host).click())
    expect(onSave.mock.calls[0][0]).toMatchObject({ reps: 22, side: true })
  })

  it('takes back what was changed in a category, and only there', () => {
    const onSave = vi.fn()
    const host = open(barbell, { ...plain, intensifier: { type: 'dropset', count: 2, pct: 25 } }, onSave)
    const reset = () => group(host, 'Set type').querySelector('.cfg-reset')
    expect(reset()).toBeNull()
    act(() => host.querySelector('.cfg-plan .stp button:last-child').click())
    act(() => host.querySelector('[data-shape="cluster"]').click())
    act(() => reset().click())
    act(() => save(host).click())
    expect(onSave.mock.calls[0][0]).toMatchObject({ sets: 4, intensifier: { type: 'dropset', count: 2, pct: 25 } })
  })

  it('asks before changes are lost, once, and only when there are some', () => {
    const close = host => { const i = mounted.findIndex(m => m[1] === host); act(() => mounted.splice(i, 1)[0][0].unmount()) }
    const onSave = vi.fn()
    close(open(barbell, plain, onSave))
    expect(useUI.getState().sheets.length).toBe(1)
    const host = open(barbell, plain, onSave)
    act(() => host.querySelector('.cfg-plan .stp button:last-child').click())
    close(host)
    expect(useUI.getState().sheets.length).toBe(3)
    const ask = document.createElement('div'), root = createRoot(ask)
    mounted.push([root, ask])
    act(() => root.render(useUI.getState().sheets.at(-1).render(() => {})))
    expect(ask.textContent).toContain('Save your changes?')
    expect(onSave).not.toHaveBeenCalled()
    act(() => [...ask.querySelectorAll('button')].find(b => b.textContent === 'Save').click())
    expect(onSave.mock.calls[0][0].sets).toBe(4)
  })

  // What moved under the finger before: the digits when a decimal came or went, and everything
  // below the name when its line grew into two.
  it('keeps a weight’s digits and its unit in place between 80 and 82.5', () => {
    const box = weight => {
      const host = open(barbell, { ...plain, weight })
      const f = [...host.querySelectorAll('.cfg-plan .stp-w')].find(w => w.querySelector('.stp-l').textContent === 'Weight (kg)').querySelector('input')
      return { width: f.style.width, digitsEnd: Math.round((parseFloat(f.style.width) - parseFloat(f.style.paddingInlineEnd) - (String(weight).includes('.') ? 1.32 : 0)) * 100), align: f.style.textAlign }
    }
    const whole = box(80), half = box(82.5)
    expect(half).toEqual(whole)
    expect(box(122.5)).toEqual(whole)
  })

  it('says the plan once, in two lines under the name that are always there', () => {
    const lines = cfg => [...open(barbell, { ...plain, ...cfg }).querySelectorAll('.cfg-head .cfg-plan-main,.cfg-head .cfg-plan-extra')].map(e => e.textContent)
    expect(lines({ sets: 9, reps: 14, weight: 87.5, backoff: true, backoffPct: 99, backoffReps: 11, warmup: 'auto', failureSets: 'all', intensifier: { type: 'cluster', size: 3, restSec: 20 } }))
      .toEqual(['1 × 14, 8 × 11 · 87.5 kg', 'Cluster · Sets to failure: 9'])
    // Nothing more to say: the second line keeps its room, so nothing below it moves.
    expect(lines({})).toHaveLength(2)
    expect(lines({})[1]).toBe('')
  })

  it('does not repeat the plan under the chart, and says what Max means', () => {
    const host = open(barbell, { ...plain, pyramid: [10, 8, 'max'] })
    expect(host.querySelector('.cfg-chart').querySelectorAll('button')).toHaveLength(0)
    expect(host.querySelector('.cfg-plan').textContent).toContain('Max: as many reps as you can')
  })
})

// What a second pair of eyes found before this was proposed: each of these went wrong once.
describe('exercise settings: what must not get lost', () => {
  const saved = (host, onSave) => { act(() => save(host).click()); return onSave.mock.calls.at(-1)[0] }
  const button = (root, text) => [...root.querySelectorAll('button')].find(b => b.textContent.trim() === text)
  const sw = (g, title) => [...g.querySelectorAll('.lrow')].find(r => r.textContent.includes(title)).querySelector('.sw')
  const card = (g, shape) => g.querySelector(`[data-shape="${shape}"]`)

  it('draws no more sets than it saves, whatever is typed on the way', () => {
    for (const sets of [20000, 99999999999]) {
      const host = open(barbell, { ...plain, sets })
      expect(host.querySelectorAll('.setchart [data-bar]')).toHaveLength(50)
    }
    expect(open(cardio, { sets: 99999999999, min: 5, speed: 8 }).querySelectorAll('.setchart [data-bar]')).toHaveLength(50)
  })

  it('offers sets to failure on 5/3/1 too', () => {
    const onSave = vi.fn(), host = open(barbell, { ...plain, prog: 'wendler', tm: 100, lastToFailure: true }, onSave)
    const chips = [...group(host, 'Set type').querySelectorAll('.failure-chips button')]
    act(() => chips.find(b => b.getAttribute('aria-pressed') === 'true' && b.textContent === '3').click())
    expect(saved(host, onSave).lastToFailure).toBeUndefined()
  })

  it('keeps a "none" of its own for warm-ups through the switch, and adds none by itself', () => {
    for (const [warmup, clicks, want] of [['none', 2, 'none'], ['auto', 1, 'none'], [undefined, 2, undefined]]) {
      const onSave = vi.fn(), host = open(barbell, { ...plain, ...(warmup ? { warmup } : {}) }, onSave)
      for (let i = 0; i < clicks; i++) act(() => sw(group(host, 'Warm-ups and rest'), 'Warm-ups').click())
      expect(saved(host, onSave).warmup).toBe(want)
    }
  })

  it('takes back what a choice changed elsewhere when its category is reset', () => {
    const onSave = vi.fn(), host = open(barbell, { ...plain, reps: 15 }, onSave), g = group(host, 'Execution')
    act(() => sw(g, 'Per side').click())
    expect(save(host).textContent + (save(host).dataset.changes || '')).toContain('change')
    act(() => button(g, 'Reset').click())
    expect(save(host).dataset.changes || '').toBe('')
    expect(saved(host, onSave)).toMatchObject({ reps: 15 })
  })

  it('brings the same warm-ups back when they are switched off and on, edits included', () => {
    const rows = [{ wp: 40, r: 8 }, { wp: 70, r: 3 }]
    for (const was of [{ warmup: 'own', warmupRows: rows }, { warmupSets: 3 }, { warmup: 'auto' }]) {
      const onSave = vi.fn(), host = open(barbell, { ...plain, ...was }, onSave), g = group(host, 'Warm-ups and rest')
      act(() => sw(g, 'Warm-ups').click())
      act(() => sw(g, 'Warm-ups').click())
      const out = saved(host, onSave)
      expect({ warmup: out.warmup, warmupRows: out.warmupRows, warmupSets: out.warmupSets }).toEqual({ warmup: undefined, warmupRows: undefined, warmupSets: undefined, ...was })
    }
  })

  it('takes the sets and the rule a set type changed back with its Reset', () => {
    const onSave = vi.fn(), host = open(barbell, { ...plain, sets: 1, prog: 'wendler', tm: 100 }, onSave), g = group(host, 'Set type')
    act(() => card(g, 'backoff').click())
    act(() => button(g, 'Reset').click())
    const out = saved(host, onSave)
    expect(out).toMatchObject({ sets: 1, prog: 'wendler' })
    expect(out.backoff).toBeUndefined()
  })

  it('offers Reset while something a switch changed still stands', () => {
    const host = open(barbell, { ...plain, reps: 15 }), g = group(host, 'Execution')
    act(() => sw(g, 'Per side').click())
    act(() => sw(g, 'Per side').click())
    expect(button(g, 'Reset')).toBeTruthy()
    act(() => button(g, 'Reset').click())
    expect(button(group(host, 'Execution'), 'Reset')).toBeFalsy()
  })

  it('counts the ceiling of a bodyweight lift per side, like its reps', () => {
    const body = EXDB.find(e => e.eq === 'body weight' && e.bp !== 'cardio')
    const onSave = vi.fn(), host = open(body, { sets: 3, reps: 10, weight: 0, mode: 'reps', side: true, repsMax: 16 }, onSave)
    const top = [...host.querySelectorAll('.stp')].find(x => x.textContent.includes('Top of the range')) || [...host.querySelectorAll('.stp-l')].find(l => l.textContent === 'Top of the range').parentElement
    expect(top.querySelector('input').value).toBe('8')
    expect(host.textContent).toContain('Reps climb to 8,')
    expect(saved(host, onSave).repsMax).toBe(16)
  })

  it('undoes only the dropped rule, not what was typed after it', () => {
    const onSave = vi.fn(), toast = vi.spyOn(useUI.getState(), 'toast')
    const host = open(barbell, { ...plain, prog: 'wendler' }, onSave)
    act(() => card(group(host, 'Set type'), 'backoff').click())
    const undo = (toast.mock.calls.at(-1) || [])[1] || useUI.getState().toasts?.at(-1)
    const weight = [...host.querySelectorAll('.cfg-plan .stp-w')].find(w => w.querySelector('.stp-l').textContent === 'Weight (kg)')
    act(() => weight.querySelector('.stp button:last-child').click())
    act(() => undo.onAction())
    const out = saved(host, onSave)
    expect(out).toMatchObject({ prog: 'wendler', weight: 82.5 })
    expect(out.backoff).toBeUndefined()
  })

  it('shows no drop-set on a hold: it is not saved there', () => {
    const host = open(barbell, { ...plain, intensifier: { type: 'dropset', count: 1, pct: 20 } })
    expect(host.querySelector('.cfg-plan-extra').textContent).toContain('Drop-set')
    act(() => button(host.querySelector('.cfg-plan .seg-range'), 'Time').click())
    expect(host.querySelector('.cfg-plan-extra').textContent).not.toContain('Drop-set')
    expect(summary(group(host, 'Set type'))).toBe('All sets the same')
    expect(group(host, 'Set type').querySelector('.cfg-group-dot')).toBeNull()
  })

  it('counts no change for a side rest that stays off, and offers none on distance', () => {
    const host = open(barbell, { ...plain, side: true })
    const stop = () => [...host.querySelectorAll('.cfg-line button')].find(b => b.getAttribute('aria-label').startsWith('Rest between sides'))
    toggle(group(host, 'Warm-ups and rest'))
    act(() => stop().click())
    act(() => [...host.querySelectorAll('.cfg-rest-step')].find(s => !s.closest('[hidden]')).querySelector('button').click())
    expect(save(host).dataset.changes || '').toBe('')
    act(() => button(host.querySelector('.cfg-plan .seg-range'), 'Distance').click())
    expect(stop()).toBeUndefined()
  })
})

describe('exercise settings: what the exercise is', () => {
  const squat = EXIDX['0043']
  const S = () => useStore.getState().S
  const top = () => {
    const sheet = useUI.getState().sheets.at(-1), host = document.createElement('div')
    document.body.appendChild(host)
    const root = createRoot(host)
    mounted.push([root, host])
    act(() => root.render(sheet.render(() => {})))
    return host
  }
  const type = (el, v) => act(() => { Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(el, v); el.dispatchEvent(new Event('input', { bubbles: true })) })
  const notes = host => [...host.querySelectorAll('textarea')]
  afterEach(() => useStore.setState(s => ({ S: { ...s.S, exNotes: {} } })))

  it('names every muscle with its share, without opening anything, and the equipment by the name', () => {
    const host = open(squat, plain)
    // Eight of them: four by name, the rest in one line, and every one in the bar.
    expect([...host.querySelectorAll('.cfg-mus-l')].map(e => e.textContent)).toEqual(['Quads20%', 'Glutes20%', 'Adductors20%', 'Hamstrings8%', 'Other (4)32%'])
    expect(host.querySelectorAll('.cfg-mus-b i')).toHaveLength(8)
    expect(open(barbell, plain).querySelectorAll('.cfg-mus-l')).toHaveLength(3)
    expect(host.querySelector('.cfg-eq').textContent).toContain('Barbell')
    // For a screen reader it is one button that says it all.
    expect(host.querySelector('.cfg-mus').getAttribute('aria-label')).toContain('Obliques 8%')
  })

  it('opens the body with every muscle on a tap on the muscles', () => {
    const host = open(squat, plain)
    act(() => host.querySelector('.cfg-mus').click())
    const sheet = top()
    expect([...sheet.querySelectorAll('.mus-list li')].map(li => li.querySelector('b').textContent)[0]).toBe('20%')
    expect(sheet.querySelectorAll('.mus-list li')).toHaveLength(8)
  })

  it('opens the steps, and the standing note as it reads right now, on "How to do it" and on the picture', () => {
    const host = open(squat, plain)
    type(notes(host)[1], 'Pins on 12')
    for (const sel of ['.cfg-how', '.cfg-stage-p']) {
      act(() => host.querySelector(sel).click())
      const sheet = top()
      expect(sheet.querySelector('h3').textContent.toLowerCase()).toContain('squat')
      expect(sheet.querySelector('.how-note').textContent).toBe('Pins on 12')
    }
  })

  it('keeps the two notes apart: one in the slot, one with the exercise, both only on Save', () => {
    const onSave = vi.fn(), host = open(barbell, plain, onSave)
    type(notes(host)[0], 'Pause at the chest')
    type(notes(host)[1], 'Bench on 4')
    expect(save(host).dataset.changes).toBe('2 changes')
    expect(S().exNotes?.[barbell.id]).toBeUndefined()
    act(() => save(host).click())
    expect(onSave.mock.calls[0][0].note).toBe('Pause at the chest')
    expect(onSave.mock.calls[0][0]).not.toHaveProperty('exNote')
    expect(S().exNotes[barbell.id]).toBe('Bench on 4')
    const again = open(barbell, plain)
    expect(notes(again)[1].value).toBe('Bench on 4')
    type(notes(again)[1], '')
    act(() => save(again).click())
    expect(S().exNotes).not.toHaveProperty(barbell.id)
  })

  it('splits a top set and its back-off sets into two blocks, and counts them as 1 + 3', () => {
    const onSave = vi.fn(), host = open(barbell, { ...plain, sets: 4, weight: 60, backoff: true, backoffPct: 85 }, onSave)
    const [one, rest] = host.querySelectorAll('.cfg-block')
    expect(one.querySelector('h5').textContent).toBe('The top set1 set')
    expect(rest.querySelector('h5').textContent).toBe('Back-off sets50 kg')
    const val = (b, l) => [...b.querySelectorAll('.stp-w')].find(w => w.querySelector('.stp-l').textContent === l)
    expect(val(rest, 'Sets').querySelector('input').value).toBe('3')
    expect(val(rest, 'Lighter by (%)').querySelector('input').value).toBe('15')
    act(() => val(rest, 'Sets').querySelector('button:last-child').click())
    act(() => val(rest, 'Lighter by (%)').querySelector('button:last-child').click())
    act(() => save(host).click())
    expect(onSave.mock.calls[0][0]).toMatchObject({ sets: 5, backoffPct: 80, weight: 60 })
  })

  it('makes room for a lighter set when one set becomes a top set', () => {
    const onSave = vi.fn(), host = open(barbell, { ...plain, sets: 1 }, onSave)
    act(() => group(host, 'Set type').querySelector('[data-shape="backoff"]').click())
    act(() => save(host).click())
    expect(onSave.mock.calls[0][0]).toMatchObject({ sets: 2, backoff: true })
  })
})
