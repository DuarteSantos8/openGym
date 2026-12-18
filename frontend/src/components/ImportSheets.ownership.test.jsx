// @vitest-environment happy-dom
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { DEF, useStore } from '../store/useStore.js'
import { useUI } from '../store/useUI.js'
import { importFromApp } from './ImportSheets.jsx'

const file = () => new File(['Date,Exercise,Weight,Reps\n2026-01-02,Bench Press,60,5'], 'history.csv')
let host, root
beforeEach(() => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true
  useStore.setState({ user: { id: 'a' }, S: structuredClone(DEF) })
  useUI.setState({ sheets: [], toastMsg: '' })
})
afterEach(() => {
  if (root) act(() => root.unmount())
  root = null
  host?.remove()
})

it('drops a file that finishes reading after the active account changes', async () => {
  const pending = importFromApp(file())
  useStore.setState({ user: { id: 'b' }, S: structuredClone(DEF) })
  await pending
  await new Promise(resolve => setTimeout(resolve, 20))
  expect(useUI.getState().sheets).toHaveLength(0)
  expect(useStore.getState().S.workouts).toEqual([])
})

it('cannot apply a preview belonging to the previous account', async () => {
  await importFromApp(file())
  await vi.waitFor(() => expect(useUI.getState().sheets).toHaveLength(1))
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
  const close = vi.fn()
  act(() => root.render(useUI.getState().sheets[0].render(close)))
  act(() => useStore.setState({ user: { id: 'b' }, S: structuredClone(DEF) }))
  act(() => [...host.querySelectorAll('button')].find(button => button.textContent === 'Import').click())
  expect(close).toHaveBeenCalledOnce()
  expect(useStore.getState().S.workouts).toEqual([])
})
