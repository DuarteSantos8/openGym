// For tests of the set rows: a weight or reps cell is a button that opens the number wheel
// (NumberSheet.jsx), not a field. `shownNumber` reads what the cell shows; `typeNumber` taps it
// and types into the sheet's own field, the way a person who still wants the keyboard does.
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { useUI } from '../store/useUI.js'

export const numberButtons = root => [...root.querySelectorAll('.setrow .nval')]

export const shownNumber = button => button.textContent

// `value` may be a list, typed one after another into the same sheet. `between` runs after the tap
// and before the typing, for a change made while the sheet is open.
export function typeNumber(button, value, between) {
  act(() => button.click())
  if (between) act(between)
  const sheet = useUI.getState().sheets.at(-1)
  const host = document.createElement('div')
  document.body.appendChild(host)
  const root = createRoot(host)
  act(() => root.render(sheet.render(() => useUI.getState().closeSheet(sheet.id))))
  const input = host.querySelector('input')
  for (const one of [value].flat()) act(() => {
    Object.getOwnPropertyDescriptor(input.constructor.prototype, 'value').set.call(input, String(one))
    input.dispatchEvent(new Event('input', { bubbles: true }))
  })
  act(() => root.unmount())
  host.remove()
  act(() => useUI.getState().closeSheet(sheet.id))
}
