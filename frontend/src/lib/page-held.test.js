// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, it } from 'vitest'
import { watchPageHeld } from './page-held.ts'

let at, w
const fire = (type, extra = {}, on = window) => on.dispatchEvent(Object.assign(new Event(type), extra))
beforeEach(() => { at = 1000; w = watchPageHeld(() => at) })
afterEach(() => w.stop())

it('is held while a finger or the mouse button is down', () => {
  expect(w.held()).toBe(false)
  fire('pointerdown'); expect(w.held()).toBe(true)
  fire('pointerup'); expect(w.held()).toBe(false)
  // a touch that scrolls: the pointer is cancelled, the finger is not up yet
  fire('pointerdown'); fire('touchstart', { touches: [1] }); fire('pointercancel')
  expect(w.held()).toBe(true)
  fire('touchend', { touches: [] })
  expect(w.held()).toBe(false)
})
it('is held while a flick runs on, and a new tap ends it', () => {
  fire('touchstart', { touches: [1] }); fire('scroll', {}, document); fire('touchend', { touches: [] })
  for (let i = 0; i < 5; i++) { at += 150; fire('scroll', {}, document); expect(w.held()).toBe(true) }
  fire('pointerdown'); fire('pointerup')
  expect(w.held()).toBe(false)
})
it('is held by the wheel for a moment, never by the page moving on its own', () => {
  fire('scroll', {}, document); expect(w.held()).toBe(false)
  fire('wheel'); expect(w.held()).toBe(true)
  at += 250; expect(w.held()).toBe(false)
})
