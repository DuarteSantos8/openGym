// @vitest-environment happy-dom
import React, { act, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, expect, it } from 'vitest'
import ExerciseNameSettings from './ExerciseNameSettings.jsx'

let host, root, saved
beforeEach(() => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
})
afterEach(() => { act(() => root.unmount()); host.remove() })

function Harness({ initial, lang = 'fr' }) {
  const [S, setS] = useState(initial)
  saved = S
  const update = change => setS(previous => {
    const next = structuredClone(previous)
    change(next)
    return next
  })
  return <ExerciseNameSettings S={S} lang={lang} update={update} />
}
const mount = initial => act(() => root.render(<Harness initial={initial} />))
const control = name => host.querySelector(`button[aria-label="${name}"]`)

it('explains a disabled English-name option and preserves its saved preference', () => {
  mount({ enOnly: { fr: true }, enParens: { fr: false, de: true } })
  const parentheses = control('English exercise names')
  expect(parentheses.disabled).toBe(true)
  expect(parentheses.getAttribute('aria-checked')).toBe('false')
  const reason = document.getElementById(parentheses.getAttribute('aria-describedby'))
  expect(reason.textContent).toBe('Turn off English names only to change this setting.')
  act(() => parentheses.click())
  expect(saved.enParens).toEqual({ fr: false, de: true })
})

it('reenables the original preference when English-only is turned off', () => {
  mount({ enOnly: { fr: true, de: true }, enParens: { fr: true, de: false } })
  act(() => control('English names only').click())
  const parentheses = control('English exercise names')
  expect(parentheses.disabled).toBe(false)
  expect(parentheses.getAttribute('aria-checked')).toBe('true')
  expect(document.getElementById(parentheses.getAttribute('aria-describedby')).textContent)
    .toBe('Show the English name in parentheses next to the translated one.')
  act(() => parentheses.click())
  expect(saved).toEqual({ enOnly: { fr: false, de: true }, enParens: { fr: false, de: false } })
})

it('defaults to translated names with English in parentheses without writing state', () => {
  mount({})
  expect(control('English exercise names').disabled).toBe(false)
  expect(control('English exercise names').getAttribute('aria-checked')).toBe('true')
  expect(control('English names only').getAttribute('aria-checked')).toBe('false')
  expect(saved).toEqual({})
})
