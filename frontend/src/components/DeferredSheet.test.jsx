// @vitest-environment happy-dom
import React, { act, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import DeferredSheet from './DeferredSheet.jsx'
import Modals from './Modals.jsx'
import { useUI } from '../store/useUI.js'

let host, root
beforeEach(() => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
  useUI.setState({ sheets: [] })
})
afterEach(() => { act(() => root.unmount()); useUI.setState({ sheets: [] }); host.remove(); vi.restoreAllMocks() })

function Editor() {
  const [count, setCount] = useState(0)
  return <button onClick={() => setCount(value => value + 1)}>Draft {count}</button>
}
const draw = (load, close = () => {}) => root.render(<>
  <span data-shell>Workout shell</span><DeferredSheet load={load} close={close} />
</>)

it('shows progress then keeps editor state through ordinary parent renders', async () => {
  let resolve
  const pending = new Promise(done => { resolve = done })
  const load = () => pending
  await act(async () => draw(load))
  expect(host.querySelector('[role="status"]')).toBeTruthy()
  await act(async () => resolve({ default: Editor }))
  const button = host.querySelector('button')
  act(() => button.click())
  act(() => draw(load))
  expect(host.querySelector('button')).toBe(button)
  expect(button.textContent).toBe('Draft 1')
})

it('contains a rejected chunk and retries without losing the surrounding workout shell', async () => {
  vi.spyOn(console, 'error').mockImplementation(() => {})
  const load = vi.fn().mockRejectedValueOnce(new Error('chunk unavailable')).mockResolvedValue({ default: Editor })
  await act(async () => draw(load))
  const shell = host.querySelector('[data-shell]')
  expect(shell.textContent).toBe('Workout shell')
  expect(host.querySelector('[role="alert"]').textContent).toContain('Try again')
  await act(async () => [...host.querySelectorAll('button')].find(button => button.textContent === 'Try again').click())
  expect(host.querySelector('[data-shell]')).toBe(shell)
  expect(host.querySelector('button').textContent).toBe('Draft 0')
  expect(load).toHaveBeenCalledTimes(2)
})

it('can close a failed sheet without reloading or discarding the workout', async () => {
  vi.spyOn(console, 'error').mockImplementation(() => {})
  const close = vi.fn()
  await act(async () => draw(() => Promise.reject(new Error('offline')), close))
  act(() => [...host.querySelectorAll('button')].find(button => button.textContent === 'Close').click())
  expect(close).toHaveBeenCalledOnce()
  expect(host.querySelector('[data-shell]').textContent).toBe('Workout shell')
})

it('names the real dialog while loading, on failure and after a successful retry', async () => {
  vi.spyOn(console, 'error').mockImplementation(() => {})
  vi.spyOn(window, 'scrollTo').mockImplementation(() => {})
  vi.spyOn(history, 'go').mockImplementation(() => {})
  let reject
  const pending = new Promise((_, fail) => { reject = fail })
  const load = vi.fn().mockReturnValueOnce(pending).mockResolvedValue({ default: Editor })
  await act(async () => {
    root.render(<Modals />)
    useUI.getState().openSheet(close => <DeferredSheet title="Share workout" load={load} close={close} />)
  })
  const dialog = host.querySelector('[role="dialog"]')
  expect(dialog.getAttribute('aria-label')).toBe('Share workout')
  expect(dialog.querySelector('[role="status"]')).toBeTruthy()
  await act(async () => reject(new Error('chunk unavailable')))
  expect(dialog.getAttribute('aria-label')).toBe('Share workout')
  expect(dialog.querySelector('[role="alert"]')).toBeTruthy()
  await act(async () => [...dialog.querySelectorAll('button')].find(button => button.textContent === 'Try again').click())
  expect(dialog.getAttribute('aria-label')).toBe('Share workout')
  expect(dialog.querySelector('button').textContent).toBe('Draft 0')
})
