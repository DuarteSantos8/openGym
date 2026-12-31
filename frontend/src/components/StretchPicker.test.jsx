// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { StretchPicker } from './StretchPicker.tsx'

globalThis.IS_REACT_ACT_ENVIRONMENT = true
let root, host, add, save
beforeEach(() => {
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
  add = vi.fn()
  save = vi.fn()
  act(() => root.render(<StretchPicker profile={{}} onAdd={add} onSave={save} />))
})
afterEach(() => {
  act(() => root.unmount())
  host.remove()
})
const click = name => act(() => Array.from(host.querySelectorAll('button')).find(b => b.getAttribute('aria-label') === name || b.textContent === name).click())

it('starts the splits routine or an individual template with one tap', () => {
  click('Splits routine')
  expect(add.mock.calls[0][0].map(x => x.plan.key)).toEqual(['bent', 'opening', 'front', 'middle', 'pancake', 'pike'])
  click('Middle split')
  expect(add.mock.calls[1][0][0].plan).toMatchObject({ depth: 'scale', sets: 2, sec: 30 })
})

it('allows editing a preset and saving it to a reusable selection', () => {
  click('Edit · Middle split')
  expect(host.querySelector('input[value="Full split"]') || [...host.querySelectorAll('input')].find(x => x.value === 'Full split')).toBeTruthy()
  const select = host.querySelector('select')
  act(() => { select.value = 'cm'; select.dispatchEvent(new Event('change', { bubbles: true })) })
  act(() => host.querySelector('input[name="saved"]').click())
  click('Save template')
  expect(save.mock.calls[0][0]).toMatchObject({ name: 'Middle split', plan: { depth: 'cm', labels: [] }, saved: true })
})
