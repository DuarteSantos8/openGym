// @vitest-environment happy-dom
import { act, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { StretchRatingsPanel } from './StretchRatings.tsx'

globalThis.IS_REACT_ACT_ENVIRONMENT = true
const plan = {
  key: 'middle', sets: 2, sec: 30, restSec: 120, side: false, warmup: false,
  depth: 'scale', labels: ['Start', 'Block', 'Almost down', 'Floor'],
}
let host, root
beforeEach(() => {
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
})
afterEach(() => {
  act(() => root.unmount())
  host.remove()
})

function mount({ preset, previous, row } = {}) {
  const saved = []
  function Hold() {
    const [stretch, setStretch] = useState(row?.stretch)
    return <StretchRatingsPanel plan={{ ...plan, ...preset }} row={{ sec: 35, ...row, stretch }}
      previous={previous} onChange={next => { saved.push(next); setStretch(next) }} />
  }
  act(() => root.render(<Hold />))
  return saved
}

const line = label => [...host.querySelectorAll('tr')].find(tr => tr.cells[0].textContent === label)
const values = label => [...line(label).cells].slice(1).map(cell => cell.textContent)
const open = label => act(() => line(label).querySelector('button').click())
const choose = text => act(() => [...host.querySelectorAll('[role="group"] button')].find(b => b.textContent === text).click())

it('keeps the previous hold separate from today and leaves skipped ratings empty', () => {
  const saved = mount({ previous: { sec: 70, stretch: { depth: 8, entry: 2, hold: 3, intensity: 0 } } })
  expect([...host.querySelectorAll('thead th')].map(th => th.textContent).slice(1)).toEqual(['Previous', 'Today'])
  expect(values('Hold duration')).toEqual(['1:10', '35s'])
  expect(values('Depth')).toEqual(['8/10', 'Rate it'])
  expect(values('Ease of entry')).toEqual(['2/5', 'Rate it'])
  expect(values('Ease of holding')).toEqual(['3/5', 'Rate it'])
  expect(values('Stretch intensity')).toEqual(['0/10', 'Rate it'])
  open('Ease of entry')
  expect(host.querySelector('[aria-pressed="true"]')).toBeNull()
  expect(saved).toEqual([])
})

it('records each ease rating independently, keeps zero intensity and clears just one answer after completion', () => {
  const saved = mount({ row: { done: true } })
  open('Ease of entry')
  expect([...host.querySelectorAll('[aria-pressed]')].map(b => b.textContent)).toEqual(['1', '2', '3', '4', '5'])
  expect(host.querySelector('[aria-label="1, Difficult"]')).toBeTruthy()
  expect(host.querySelector('[aria-label="5, Easy"]')).toBeTruthy()
  choose('5')
  open('Ease of holding')
  choose('3')
  open('Stretch intensity')
  expect(host.querySelector('[aria-label="10, Intense"]')).toBeTruthy()
  choose('0')
  expect(values('Stretch intensity')).toEqual(['–', '0/10'])
  expect(saved.at(-1)).toEqual({ entry: 5, hold: 3, intensity: 0 })
  open('Ease of entry')
  expect(host.querySelector('[aria-pressed="true"]').textContent).toBe('5')
  choose('Clear')
  expect(saved.at(-1)).toStrictEqual({ hold: 3, intensity: 0 })
  expect(values('Ease of entry')).toEqual(['–', 'Rate it'])
})

it('shows all four personal scale anchors and allows a score between them', () => {
  const saved = mount()
  open('Depth')
  for (const anchor of ['1, Start', '5, Block', '8, Almost down', '10, Floor']) {
    expect(host.querySelector('[aria-label="' + anchor + '"]')).toBeTruthy()
    expect(host.textContent).toContain(anchor.split(', ')[1])
  }
  choose('7')
  expect(saved.at(-1)).toStrictEqual({ depth: 7 })
  expect(values('Depth')).toEqual(['–', '7/10'])
  expect(document.activeElement).toBe(line('Depth').querySelector('button'))
})

it('uses one-based milestone values for both comparison and selection', () => {
  const saved = mount({ preset: { depth: 'milestone', labels: ['Shins', 'Toes', 'Floor'] },
    previous: { stretch: { depth: 2 } } })
  expect(values('Depth')).toEqual(['Toes', 'Rate it'])
  open('Depth')
  choose('Floor')
  expect(saved.at(-1)).toEqual({ depth: 3 })
  expect(values('Depth')).toEqual(['Toes', 'Floor'])
})

it.each([['cm', '0 cm'], ['deg', '0°']])('accepts and clears decimal depth in %s without pre-filling it', (depth, last) => {
  const saved = mount({ preset: { depth }, previous: { stretch: { depth: 0 } }, row: { stretch: { hold: 2 } } })
  const input = host.querySelector('input')
  expect(values('Depth')[0]).toBe(last)
  expect(input.inputMode).toBe('decimal')
  expect(input.value).toBe('')
  const enter = value => act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, value)
    input.dispatchEvent(new Event('input', { bubbles: true }))
  })
  enter('15.5')
  expect(saved.at(-1)).toStrictEqual({ depth: 15.5, hold: 2 })
  enter('0')
  expect(saved.at(-1)).toStrictEqual({ depth: 0, hold: 2 })
  enter('')
  expect(saved.at(-1)).toStrictEqual({ hold: 2 })
})

it('omits depth when switched off and still allows other ratings', () => {
  const saved = mount({ preset: { depth: 'off' } })
  expect(line('Depth')).toBeUndefined()
  open('Stretch intensity')
  choose('10')
  expect(saved.at(-1)).toEqual({ intensity: 10 })
})

it('rates a promoted working hold on a warm-up template', () => {
  mount({ preset: { warmup: true, depth: 'off' }, row: { warmup: false } })
  expect(values('Ease of entry')[1]).toBe('Rate it')
  expect(values('Stretch intensity')[1]).toBe('Rate it')
})

it('only compares duration for warm-ups', () => {
  mount({ preset: { warmup: true }, row: { warmup: true }, previous: { sec: 20 } })
  expect(values('Hold duration')).toEqual(['20s', '35s'])
  expect(host.querySelector('button, input')).toBeNull()
})

it('dismisses the active scale from its button or choices without overwriting an answer', () => {
  const saved = mount({ row: { stretch: { entry: 2 } } })
  const trigger = line('Ease of entry').querySelector('button')
  for (const selector of ['[aria-expanded=true]', '[aria-pressed=true]']) {
    open('Ease of entry')
    const focused = host.querySelector(selector)
    focused.focus()
    act(() => { focused.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })) })
    expect(trigger.getAttribute('aria-expanded')).toBe('false')
    expect(document.activeElement).toBe(trigger)
    expect(saved).toEqual([])
  }
})
