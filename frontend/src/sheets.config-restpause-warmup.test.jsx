// @vitest-environment happy-dom
// Discord 12-08: since #1252 a planned rest-pause has no warm-up row of its own (the activation set
// is the work set), yet the exercise sheet hid the warm-up picker and still said it built one. The
// picker is there for rest-pause now, and the note says what the plan really does.
import React, { act } from 'react'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createRoot } from 'react-dom/client'
import { EXIDX } from './lib/exercises.ts'
import { DEF, useStore } from './store/useStore.js'
import { useUI } from './store/useUI.js'
import { exConfigSheet } from './sheets.jsx'

const BENCH = '0025'
const mounted = []
function open(existing) {
  useStore.setState({ S: structuredClone(DEF), user: null })
  exConfigSheet(EXIDX[BENCH], existing, () => {}, null, null)
  const sheet = useUI.getState().sheets.at(-1)
  const host = document.createElement('div')
  document.body.appendChild(host)
  const root = createRoot(host)
  mounted.push(root)
  act(() => root.render(sheet.render(() => useUI.getState().closeSheet(sheet.id))))
  return host
}

beforeEach(() => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true
  useUI.setState({ sheets: [] })
  document.body.innerHTML = ''
})
afterEach(() => { act(() => { mounted.splice(0).forEach(root => root.unmount()) }) })

describe('rest-pause in the exercise sheet', () => {
  it('offers warm-ups and describes one set, not a built-in warm-up', () => {
    const host = open({ sets: 3, reps: 8, weight: 60, mode: 'reps', intensifier: { type: 'restpause', totalReps: 8, restSec: 15 } })
    expect(host.querySelector('.warmup-cfg')).not.toBeNull()
    expect(host.textContent).toContain('Rest-pause is one long set')
    // The long explanation comes when it is picked, not every time the sheet opens.
    expect(host.textContent).not.toContain('One rest-pause set: 8 reps to start')
    const pick = shape => act(() => host.querySelector(`[data-shape="${shape}"]`).click())
    pick('none'); pick('restpause')
    expect(host.textContent).toContain('One rest-pause set: 8 reps to start')
    expect(host.textContent).not.toContain('one warm-up set at this rep count')
  })
  it('a straight set still has the picker', () => {
    expect(open({ sets: 3, reps: 8, weight: 60, mode: 'reps' }).querySelector('.warmup-cfg')).not.toBeNull()
  })
})
