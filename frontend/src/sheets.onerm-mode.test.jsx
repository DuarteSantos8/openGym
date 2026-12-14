// @vitest-environment happy-dom
import React, { act } from 'react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { createRoot } from 'react-dom/client'
import { EXIDX } from './lib/exercises.ts'
import { DEF, useStore } from './store/useStore.js'
import { useUI } from './store/useUI.js'
import { exConfigSheet, exerciseDetailSheet } from './sheets.jsx'

let root, host
beforeEach(() => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true
  useUI.setState({ sheets: [], toasts: [] })
  useStore.setState({ S: JSON.parse(JSON.stringify(DEF)), user: null })
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
})
afterEach(() => { act(() => root.unmount()); host.remove() })

async function renderSheet() {
  const sheet = useUI.getState().sheets.at(-1)
  await act(async () => root.render(sheet.render(() => useUI.getState().closeSheet(sheet.id))))
}
function labels() { return [...host.querySelectorAll('h4')].map(node => node.textContent) }

it.each([
  ['0025', 'rep lift', true],
  ['0463', 'timed hold', false],
  ['2133', 'distance carry', false],
  ['0684', 'cardio', false],
  ['0017', 'assisted rep lift', false],
])('in the library, shows 1RM for %s (%s) only where it makes sense', async (id, _kind, expected) => {
  expect(EXIDX[id]).toBeDefined()
  exerciseDetailSheet(EXIDX[id]); await renderSheet()
  expect(labels().includes('Estimated 1RM')).toBe(expected)
})

it('keeps a plank timed by default and still allows a reps override in the workout picker', async () => {
  const onSave = vi.fn()
  exConfigSheet(EXIDX['0463'], null, onSave); await renderSheet()
  const buttonIn = (name) => [...host.querySelectorAll('button')].find(node => node.textContent.trim() === name)
  expect(buttonIn('Time').getAttribute('aria-pressed')).toBe('true')
  act(() => buttonIn('Reps').click())
  expect(buttonIn('Reps').getAttribute('aria-pressed')).toBe('true')
  expect(labels()).not.toContain('Estimated 1RM')
})
