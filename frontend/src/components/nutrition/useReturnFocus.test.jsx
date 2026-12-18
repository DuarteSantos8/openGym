// @vitest-environment happy-dom
// The entry, recipe and recipe-log sheets focus their first field themselves, so Modals.jsx took
// that field for the control that opened the sheet and gave nothing back: closing dropped the
// focus to <body> and a keyboard user began again at the top of the page.
import React, { act, StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { MemoryRouter } from 'react-router-dom'
import { beforeEach, afterEach, expect, test, vi } from 'vitest'
vi.mock('../../lib/api.js', () => ({ api: vi.fn(async () => { throw new Error('offline') }), remoteAuth: vi.fn(() => null) }))
import Modals from '../Modals.jsx'
import Nutrition from '../../views/Nutrition.jsx'
import { useReturnFocus } from './useReturnFocus.js'
import { DEF, useStore } from '../../store/useStore.js'
import { useUI } from '../../store/useUI.js'
import { createEntry, localDay } from '../../lib/nutrition/entry.js'
import { createRecipe, ingredientFrom } from '../../lib/nutrition/foods.js'
globalThis.IS_REACT_ACT_ENVIRONMENT = true

let host, root, opener
const flush = () => act(async () => {})
const buttons = () => [...document.querySelectorAll('button')]
const byText = text => buttons().find(b => b.textContent.trim() === text)
const byLabel = label => buttons().find(b => b.getAttribute('aria-label') === label)

beforeEach(() => {
  window.scrollTo = vi.fn()
  vi.spyOn(history, 'pushState').mockImplementation(() => {})
  vi.spyOn(history, 'go').mockImplementation(() => {})
  document.body.innerHTML = '<button id="opener">Open</button><input id="field"><button id="other">Other</button><div id="host"></div>'
  opener = document.getElementById('opener')
  host = document.getElementById('host')
  root = createRoot(host)
})
afterEach(async () => {
  await act(async () => { root.unmount() })
  vi.restoreAllMocks()
  useStore.setState({ user: null, ready: false }); useUI.setState({ sheets: [] })
})

function Sheet() {
  useReturnFocus()
  return <form><input name="first" autoFocus /><button type="button">Save</button></form>
}

test('the control that had the focus when the sheet opened gets it back when the sheet is gone', async () => {
  opener.focus()
  await act(async () => root.render(<Sheet />))
  expect(document.activeElement.getAttribute('name')).toBe('first') // the sheet's own field kept the focus while open
  await act(async () => root.render(null))
  await flush()
  expect(document.activeElement).toBe(opener)
})

test('StrictMode\'s trial unmount does not take the focus out of the open sheet', async () => {
  opener.focus()
  await act(async () => root.render(<StrictMode><Sheet /></StrictMode>))
  await flush()
  expect(document.activeElement.getAttribute('name')).toBe('first')
  await act(async () => root.render(null))
  await flush()
  expect(document.activeElement).toBe(opener)
})

test('a text field is not given the focus back (its keyboard would come up again)', async () => {
  const field = document.getElementById('field')
  field.focus()
  await act(async () => root.render(<Sheet />))
  await act(async () => root.render(null))
  await flush()
  expect(document.activeElement).not.toBe(field)
})

test('something else that took the focus meanwhile keeps it', async () => {
  opener.focus()
  await act(async () => root.render(<Sheet />))
  act(() => { root.render(null) })
  document.getElementById('other').focus() // before the microtask that would give the focus back
  await flush()
  expect(document.activeElement).toBe(document.getElementById('other'))
})

test('a control that left the page cannot take the focus back', async () => {
  opener.focus()
  await act(async () => root.render(<Sheet />))
  opener.remove()
  await act(async () => root.render(null))
  await flush()
  expect(document.activeElement).toBe(document.body)
})

// The real sheets, opened and closed the way a keyboard does it: focus the button, press it, close.
const DAY = localDay()
const oats = () => createEntry({ label: 'Oats', day: DAY, meal: 'breakfast', amount: 50, unit: 'g', energyKcal: 190 })
const soup = () => createRecipe({ label: 'Soup', servings: 2, ingredients: [ingredientFrom({ label: 'Carrot', amountG: 300, energyKcal: 120 })] })

async function openCloseKeepsFocus(find, firstField, close) {
  const control = find()
  control.focus()
  await act(async () => control.click())
  expect(document.activeElement.getAttribute('name')).toBe(firstField)
  await close()
  await flush()
  expect(document.querySelector('[role="dialog"]')).toBeNull()
  expect(document.activeElement).toBe(control)
}
const escape = () => act(async () => { window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })) })
const cancel = () => act(async () => byText('Cancel').click())

test('Add food, Edit, New recipe, Edit recipe and Log recipe hand the focus back to their button', async () => {
  useUI.setState({ sheets: [] })
  useStore.setState({ S: { ...structuredClone(DEF), modules: { nutrition: true }, nutritionEntries: [oats()], nutritionFoods: [soup()] }, user: { id: 'one' }, ready: true, config: null })
  await act(async () => root.render(<MemoryRouter><Nutrition /><Modals /></MemoryRouter>))
  await openCloseKeepsFocus(() => byText('Add food'), 'label', escape)
  await openCloseKeepsFocus(() => document.querySelector('[data-entry-kind] .nutrition-actions .btn:not(.nutrition-fav)'), 'label', cancel)
  await openCloseKeepsFocus(() => byText('New recipe'), 'recipeName', escape)
  await openCloseKeepsFocus(() => byLabel('Edit: Soup'), 'recipeName', cancel)
  await openCloseKeepsFocus(() => byLabel('Log recipe: Soup'), 'count', escape)
})
