// @vitest-environment happy-dom
// One workout picker at a time: a second tap while the first is open used to stack a second
// dialog on top of it, and choosing from the leftover one started a workout whose beginWorkout()
// replaced the running session's state (it assigns S.active unconditionally).
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { useUI } from '../store/useUI.js'

vi.mock('../sheets.jsx', () => ({ startFlow: vi.fn(), menuSheet: vi.fn() }))

import { startPickerSheet, startOrPreview } from './StartSheets.jsx'

beforeEach(() => { useUI.setState({ sheets: [], toastMsg: '' }) })

describe('the workout picker opens one at a time', () => {
  it('a second tap while the picker is open does not open a second one', () => {
    startPickerSheet()
    const first = useUI.getState().sheets.length
    startPickerSheet()
    expect(useUI.getState().sheets.length).toBe(first)
    expect(first).toBe(1)
  })

  it('the preview can still hand over to the picker', () => {
    startOrPreview(['push'], { preview: true })
    expect(useUI.getState().sheets).toHaveLength(1)
    // "Choose a different workout" closes the preview first, then opens the picker.
    useUI.getState().closeSheet(useUI.getState().sheets.at(-1).id)
    startPickerSheet()
    expect(useUI.getState().sheets).toHaveLength(1)
    expect(useUI.getState().sheets.at(-1).render).toBeTruthy()
  })
})
