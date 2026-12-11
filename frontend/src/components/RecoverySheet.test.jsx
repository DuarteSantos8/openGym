// @vitest-environment happy-dom
// The note box is a NoteField (the formatting bar); typing a note and pressing Save still saves the text.
import React, { act } from 'react'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { createRoot } from 'react-dom/client'
import { DEF, useStore } from '../store/useStore.js'
import { useUI } from '../store/useUI.js'
import { recoverySheet } from './RecoverySheet.jsx'

const mounted = []
beforeEach(() => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true
  useUI.setState({ sheets: [], toasts: [] })
  useStore.setState({ S: JSON.parse(JSON.stringify(DEF)), user: null })
  document.body.innerHTML = ''
})
afterEach(() => { act(() => { mounted.splice(0).forEach(root => root.unmount()) }) })

it('saves the typed note', () => {
  recoverySheet()
  const sheet = useUI.getState().sheets.at(-1)
  const host = document.createElement('div')
  document.body.appendChild(host)
  const root = createRoot(host)
  mounted.push(root)
  act(() => root.render(sheet.render(() => useUI.getState().closeSheet(sheet.id))))
  const ta = host.querySelector('textarea')
  act(() => {
    Object.getOwnPropertyDescriptor(ta.constructor.prototype, 'value').set.call(ta, '**cold** plunge')
    ta.dispatchEvent(new Event('input', { bubbles: true }))
  })
  act(() => { [...host.querySelectorAll('button')].find(b => b.textContent.trim() === 'Save').click() })
  expect(Object.values(useStore.getState().S.recoverySessions).map(r => r.note)).toEqual(['**cold** plunge'])
})
