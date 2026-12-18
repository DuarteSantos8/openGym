// @vitest-environment happy-dom
// A recipe that cannot be saved says why. An empty ingredient list used to answer "Check the name,
// servings and amounts. The recipe may have changed on another device", which blamed the wrong thing.
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { beforeEach, afterEach, expect, test, vi } from 'vitest'
vi.mock('../../lib/api.js', () => ({ api: vi.fn() }))
import RecipeSheet, { recipeProblem } from './RecipeSheet.jsx'
import { DEF, useStore } from '../../store/useStore.js'
import { useUI } from '../../store/useUI.js'
import { visibleRecipes } from '../../lib/nutrition/foods.js'
globalThis.IS_REACT_ACT_ENVIRONMENT = true
let host, root
const render = async node => act(async () => root.render(node))
const click = async text => act(async () => [...host.querySelectorAll('button')].find(b => b.textContent.trim() === text).click())
const input = async (name, value) => act(async () => {
  const el = host.querySelector(`[name="${name}"]`)
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(el, value)
  el.dispatchEvent(new Event('input', { bubbles: true }))
})
const submit = async () => act(async () => host.querySelector('form').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })))
const alertText = () => host.querySelector('[role="alert"]')?.textContent || ''
beforeEach(() => {
  useUI.setState({ sheets: [] })
  useStore.setState({ S: { ...structuredClone(DEF), modules: { nutrition: true } }, user: { id: 'one' }, ready: true })
  host = document.createElement('div'); document.body.append(host); root = createRoot(host)
})
afterEach(() => { act(() => root.unmount()); host.remove(); useStore.setState({ user: null, ready: false }); useUI.setState({ sheets: [] }) })

test('a recipe with no ingredient says to add one, and saves nothing', async () => {
  const close = vi.fn()
  await render(<RecipeSheet owner="one" close={close} />)
  await input('recipeName', 'Soup')
  await submit()
  expect(alertText()).toContain('Could not save recipe')
  expect(alertText()).toContain('Add at least one ingredient.')
  expect(alertText()).not.toContain('another device')
  expect(visibleRecipes(useStore.getState().S)).toHaveLength(0)
  expect(close).not.toHaveBeenCalled()
})

test('zero servings is refused with the allowed range, and saves nothing', async () => {
  const close = vi.fn()
  await render(<RecipeSheet owner="one" close={close} />)
  await input('recipeName', 'Soup')
  await click('Add by hand')
  await input('handLabel', 'Carrot'); await input('handAmount', '300'); await input('hand-energyKcal', '120')
  await click('Add ingredient')
  await input('servings', '0')
  await submit()
  expect(alertText()).toContain('Servings must be from 0.01 to 1,000.')
  expect(visibleRecipes(useStore.getState().S)).toHaveLength(0)
  expect(close).not.toHaveBeenCalled()
})

test('the ingredient hint is only said for an empty list; a list that is too long keeps the general advice', () => {
  const general = recipeProblem(new Error('anything else'))
  expect(recipeProblem(new Error('ingredients'), 0)).toBe('Add at least one ingredient.')
  expect(recipeProblem(new Error('ingredients'), 101)).toBe(general)
  expect(recipeProblem(new Error('ingredients'))).toBe(general)
  expect(recipeProblem(new Error('servings'), 0)).toBe('Servings must be from 0.01 to 1,000.')
})
