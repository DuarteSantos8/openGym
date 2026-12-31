// @vitest-environment happy-dom
import React, { act } from 'react'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { createRoot } from 'react-dom/client'
import { EXIDX } from './lib/exercises.ts'
import { DEF, useStore } from './store/useStore.js'
import { useUI } from './store/useUI.js'
import { exerciseDetailSheet } from './sheets.jsx'

let root, host
beforeEach(() => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true
  useUI.setState({ sheets: [], toasts: [] })
  useStore.setState({ S: structuredClone(DEF), user: null })
  host = document.body.appendChild(document.createElement('div'))
  root = createRoot(host)
})
afterEach(() => { act(() => root.unmount()); host.remove() })

// A 1RM needs a load and reps: a hold, a carry, cardio and an assistance machine have none.
it.each([['0025', true], ['0463', false], ['2133', false], ['0684', false], ['0017', false]])('exercise %s: the 1RM calculator is shown: %s', async (id, shown) => {
  exerciseDetailSheet(EXIDX[id])
  const sheet = useUI.getState().sheets.at(-1)
  await act(async () => root.render(sheet.render(() => {})))
  expect(host.textContent.includes('Estimated 1RM')).toBe(shown)
})
