// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, expect, it } from 'vitest'
import type { Workout } from '../types/model.ts'
import type { StretchPlan } from '../lib/stretch.ts'
import { fmtDate } from '../lib/format.ts'
import { StretchHistory } from './StretchHistory.tsx'

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
let host: HTMLDivElement
let root: ReturnType<typeof createRoot>
beforeEach(() => {
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
})
afterEach(() => {
  act(() => root.unmount())
  host.remove()
})

function workout(d: string, depth: StretchPlan['depth'], labels: string[]): Workout {
  const stretch: StretchPlan = { key: 'front', sets: 2, sec: 30, restSec: 120, side: true, warmup: false, depth, labels }
  return { d, id: d, entries: [{ id: 'split', target: { mode: 'time', stretch }, sets: [
    { side: 'L', sec: 26, done: true, stretch: { depth: 1, entry: 2, hold: 3, intensity: 0 } },
    { side: 'R', sec: 30, done: true, stretch: { depth: 2, entry: 4, hold: 5 } },
    { side: 'L', sec: 45, done: true },
  ] }] }
}

function choose(label: string) {
  const button = [...host.querySelectorAll('button')].find(b => b.textContent === label)
  if (!button) throw new Error('Missing button ' + label)
  act(() => button.click())
}

it('plots both sides for the selected hold, with dates, labels and no intensity target', () => {
  const workouts = [workout('2026-03-01', 'cm', []), workout('2026-03-05', 'milestone', ['Blocks', 'Floor'])]
  act(() => root.render(<StretchHistory workouts={workouts} exId="split" />))
  const list = () => host.querySelector('.list')?.textContent
  expect(list()).toContain(fmtDate('2026-03-01', true, true))
  expect(list()).toContain('Left 26 s')
  expect(list()).toContain('Right 30 s')
  expect(host.querySelectorAll('polyline')).toHaveLength(2)
  choose('Set 2')
  expect(list()).toContain('45 s')
  choose('Set 1')
  choose('Ease of entry')
  expect(list()).toContain('Right 4/5')
  choose('Ease of holding')
  expect(list()).toContain('Left 3/5')
  choose('Stretch intensity')
  expect(list()).toContain('Left 0/10')
  expect(list()).not.toContain('Right')
  expect(host.querySelector('[role="img"]')?.getAttribute('aria-label')).not.toContain('Goal')
  choose('Depth')
  expect(list()).toContain('Right Floor')
  expect(list()).not.toContain('cm')
  choose('cm')
  expect(list()).toContain('Left 1 cm')
  expect(list()).not.toContain('Floor')
})
