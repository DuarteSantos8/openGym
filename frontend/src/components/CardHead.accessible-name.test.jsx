// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import CardHead from './CardHead.jsx'

let host, root
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
})
afterEach(() => {
  act(() => root.unmount())
  host.remove()
  vi.unstubAllGlobals()
})

test('the primary action includes all of its visible label in reading order', () => {
  act(() => root.render(<CardHead eyebrow="At the gym" title="Check in" sub="Membership cards"
    open={{ onClick() {} }} action={<button>Dismiss</button>} />))
  const primary = host.querySelector('.tap-main')
  expect(primary.textContent.trim()).toBe('At the gym Check in Membership cards')
  expect(primary.hasAttribute('aria-labelledby')).toBe(false)
  expect(primary.hasAttribute('aria-label')).toBe(false)
  expect(primary.hasAttribute('aria-describedby')).toBe(false)
})

test('a custom title id stays on the visible title', () => {
  act(() => root.render(<CardHead title="Your week" titleProps={{ id: 'weekly-title' }} open={{ onClick() {} }} />))
  const primary = host.querySelector('.tap-main')
  expect(primary.querySelector('#weekly-title').textContent).toBe('Your week')
})
