// @vitest-environment happy-dom
import React, { act } from 'react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { createRoot } from 'react-dom/client'
import { TrainingField, TrainingStepper } from './TrainingInput.jsx'

globalThis.IS_REACT_ACT_ENVIRONMENT = true
let root, host, change

beforeEach(() => {
  host = document.body.appendChild(document.createElement('div'))
  root = createRoot(host)
  change = vi.fn()
})
afterEach(() => {
  act(() => root.unmount())
  host.remove()
})
const mount = (props = {}) => act(() => root.render(
  <TrainingField value={40} step={2.5} onChange={change} aria-label="Load" {...props} />
))
const input = () => host.querySelector('input')
function pointer(type, x, y = 100, id = 1, pointerType = 'touch') {
  act(() => input().dispatchEvent(new PointerEvent('pointer' + type, {
    bubbles: true, pointerId: id, button: 0, clientX: x, clientY: y, isPrimary: true, pointerType,
  })))
}

it('previews steps locally and commits one change on release', () => {
  mount()
  pointer('down', 100)
  pointer('move', 140)
  expect(change).not.toHaveBeenCalled()
  expect(input().value).toBe('45')
  pointer('up', 140)
  expect(change).toHaveBeenCalledTimes(1)
  expect(change).toHaveBeenCalledWith(45)
})

it('leaves taps, vertical scrolling, other pointers and cancelled drags alone', () => {
  mount()
  pointer('down', 100)
  pointer('up', 100)
  pointer('down', 100)
  pointer('move', 105, 140)
  pointer('move', 150, 165)
  pointer('up', 150, 165)
  pointer('down', 100)
  pointer('move', 140)
  pointer('up', 140, 100, 2)
  pointer('cancel', 140)
  pointer('up', 140)
  expect(change).not.toHaveBeenCalled()
  expect(input().value).toBe('40')
})

it('keeps native selection in focused numbers out of parent swipe actions', () => {
  const swipe = vi.fn()
  act(() => root.render(
    <div onPointerDown={swipe}>
      <TrainingField value={40} step={2.5} onChange={change} aria-label="Load" />
    </div>
  ))
  const field = input()
  act(() => field.focus())
  const down = new PointerEvent('pointerdown', { bubbles: true, cancelable: true, pointerType: 'touch', pointerId: 1, isPrimary: true })
  act(() => field.dispatchEvent(down))
  pointer('move', 160)
  pointer('up', 160)
  expect(swipe).not.toHaveBeenCalled()
  expect(down.defaultPrevented).toBe(false)
  expect(document.activeElement).toBe(field)
  expect(change).not.toHaveBeenCalled()
})

it('leaves a mouse click ready for direct typing', () => {
  mount()
  pointer('down', 100, 100, 1, 'mouse')
  pointer('up', 100, 100, 1, 'mouse')
  expect(document.activeElement).toBe(input())
  expect(change).not.toHaveBeenCalled()
})

it('discards a stale preview if the current load changes', () => {
  mount()
  pointer('down', 100)
  pointer('move', 140)
  mount({ value: 80 })
  pointer('up', 140)
  expect(change).not.toHaveBeenCalled()
  expect(input().value).toBe('80')
})

it('keyboard arrows use the owned weights and respect read-only sets', () => {
  const props = { label: 'Load', value: 40, step: 2.5, onChange: change, onStep: () => 47.5 }
  const increase = () => act(() => input().dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'ArrowUp' })))
  act(() => root.render(<TrainingStepper {...props} />))
  increase()
  expect(change).toHaveBeenCalledWith(47.5)
  act(() => root.render(<TrainingStepper {...props} disabled />))
  increase()
  expect(change).toHaveBeenCalledTimes(1)
})
