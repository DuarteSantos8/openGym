// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import HeatBar, { bellOf } from './HeatBar.jsx'
import { liftTravel } from './lift-set.js'

globalThis.IS_REACT_ACT_ENVIRONMENT = true
let host, root, onLift
const draw = props => act(() => root.render(<HeatBar entryIdx={0} kind="pairs" plates={[25]} max={25} setKey={0} onLift={onLift} {...props} />))
const bar = () => host.querySelector('.iv-heat')
const send = (type, y, over = {}) => act(() => {
  const e = new Event(type, { bubbles: true, cancelable: true })
  const { timeStamp, ...rest } = over
  Object.assign(e, { pointerId: 1, isPrimary: true, button: 0, clientX: 0, clientY: y, ...rest })
  if (timeStamp != null) Object.defineProperty(e, 'timeStamp', { value: timeStamp })
  ;(host.querySelector('.iv-lift-handle') || bar()).dispatchEvent(e)
})
beforeEach(() => { onLift = vi.fn(); host = document.body.appendChild(document.createElement('div')); root = createRoot(host) })
afterEach(() => { act(() => root.unmount()); host.remove(); document.documentElement.classList.remove('reduce-motion') })

describe('liftTravel', () => {
  it('grows with how near the set is to your best, up to 1.5 times', () => {
    expect(liftTravel(50, 100)).toBe(liftTravel(20, 100))
    expect(liftTravel(100, 100)).toBe(1.5 * liftTravel(50, 100))
    expect(liftTravel(140, 100)).toBe(liftTravel(100, 100))
    expect(liftTravel(40, 40)).toBe(liftTravel(200, 200))
    expect(liftTravel(60, 0)).toBe(liftTravel(20, 100))
  })
})

describe('pushing the iron', () => {
  it('leaves a focused weight or reps input intact during a lift', () => {
    draw()
    const weight = host.appendChild(document.createElement('input'))
    weight.type = 'number'
    weight.focus()
    expect(document.activeElement).toBe(weight)
    send('pointerdown', 300)
    expect(document.activeElement).toBe(weight)
    send('pointermove', 120); send('pointerup', 120)
    expect(onLift).toHaveBeenCalledTimes(1)
  })
  it('clears stale keyboard focus only when an eligible lift begins', () => {
    draw()
    const complete = host.appendChild(document.createElement('button'))
    complete.textContent = 'Complete set'
    complete.focus()
    expect(document.activeElement).toBe(complete)
    send('pointerdown', 300, { button: 2 })
    expect(document.activeElement).toBe(complete)
    const handle = host.querySelector('.iv-lift-handle')
    handle.setPointerCapture = () => { throw new Error('capture unavailable') }
    send('pointerdown', 300)
    expect(document.activeElement).toBe(complete)
    handle.setPointerCapture = vi.fn()
    send('pointerdown', 300)
    expect(document.activeElement).not.toBe(complete)
    send('pointermove', 120); send('pointerup', 120)
    expect(onLift).toHaveBeenCalledTimes(1)
  })
  it('logs once only on release at lockout, however far the finger goes on', () => {
    draw()
    send('pointerdown', 300); send('pointermove', 260); send('pointermove', 180); send('pointermove', 120)
    expect(onLift).not.toHaveBeenCalled()
    send('pointerup', 120); send('pointerup', 120)
    expect(onLift).toHaveBeenCalledTimes(1)
  })
  it('logs nothing on a tap, an early release, a downward or a cancelled drag', () => {
    draw()
    send('pointerdown', 300); send('pointerup', 300)
    send('pointerdown', 300); send('pointermove', 250); send('pointerup', 250)
    send('pointerdown', 300); send('pointermove', 500); send('pointerup', 500)
    send('pointerdown', 300); send('pointermove', 250); send('pointercancel', 250); send('pointermove', 100)
    expect(onLift).not.toHaveBeenCalled()
  })
  it('cancels after crossing lockout when the pointer returns, is cancelled or loses capture', () => {
    draw()
    send('pointerdown', 300); send('pointermove', 120); send('pointermove', 280); send('pointerup', 280)
    send('pointerdown', 300); send('pointermove', 120); send('pointercancel', 120); send('pointerup', 120)
    send('pointerdown', 300); send('pointermove', 120); send('lostpointercapture', 120); send('pointerup', 120)
    expect(onLift).not.toHaveBeenCalled()
  })
  it('cancels a held lift when completion permission, set identity or the logged count changes', () => {
    draw()
    send('pointerdown', 300); send('pointermove', 120)
    draw({ onLift: undefined })
    draw(); send('pointerup', 120)
    send('pointerdown', 300); send('pointermove', 120)
    draw({ setKey: 2 }); send('pointerup', 120)
    send('pointerdown', 300); send('pointermove', 120)
    draw({ setKey: 2, done: 1 }); send('pointerup', 120)
    expect(onLift).not.toHaveBeenCalled()
  })
  it('rejects a replaced or unavailable live row, but completes an unchanged one', () => {
    let identity = {}
    draw({ getSetIdentity: () => identity })
    send('pointerdown', 300); send('pointermove', 120)
    identity = {}; send('pointerup', 120)
    expect(onLift).not.toHaveBeenCalled()
    identity = null
    send('pointerdown', 300); send('pointermove', 120); send('pointerup', 120)
    expect(onLift).not.toHaveBeenCalled()
    identity = {}
    send('pointerdown', 300); send('pointermove', 120); send('pointerup', 120)
    expect(onLift).toHaveBeenCalledTimes(1)
  })
  it('does not commit a held lift when reduced motion is enabled mid-drag', () => {
    draw()
    send('pointerdown', 300); send('pointermove', 120)
    document.documentElement.classList.add('reduce-motion')
    send('pointerup', 120)
    expect(onLift).not.toHaveBeenCalled()
  })
  it('ignores a stale capture release from the previous drag', () => {
    draw()
    send('pointerdown', 300, { timeStamp: 1000 }); send('pointermove', 120, { timeStamp: 1100 })
    send('lostpointercapture', 120, { timeStamp: 900 })
    send('pointercancel', 120, { timeStamp: 950 })
    send('pointerup', 120, { timeStamp: 1200 })
    expect(onLift).toHaveBeenCalledTimes(1)
  })
  it('ignores a second finger', () => {
    draw()
    send('pointerdown', 300); send('pointermove', 100, { pointerId: 2, isPrimary: false })
    expect(onLift).not.toHaveBeenCalled()
  })
  it('does not carry a push over to the next set', () => {
    draw()
    send('pointerdown', 300); send('pointermove', 250)
    draw({ setKey: 1 })
    send('pointermove', 100)
    expect(onLift).not.toHaveBeenCalled()
  })
  it('is only a drawing with reduced motion or nothing left to log', () => {
    document.documentElement.classList.add('reduce-motion')
    draw(); send('pointerdown', 300); send('pointermove', 100)
    document.documentElement.classList.remove('reduce-motion')
    draw({ onLift: undefined }); send('pointerdown', 300); send('pointermove', 100)
    expect(onLift).not.toHaveBeenCalled()
    expect(bar().hasAttribute('data-lift')).toBe(false)
  })
})

it('draws dumbbells and kettlebells as themselves, and nothing else', () => {
  draw({ kind: bellOf('dumbbell'), plates: undefined })
  expect(host.querySelectorAll('.iv-bell')).toHaveLength(2)
  expect(bellOf('kettlebell')).toBe('kettlebell')
  expect([bellOf('cable'), bellOf('body weight'), bellOf(undefined), bellOf('toString')]).toEqual([null, null, null, null])
})
