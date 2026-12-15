// @vitest-environment happy-dom
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { zipSync, strToU8 } from 'three/addons/libs/fflate.module.js'
import { DEF, useStore } from '../../store/useStore.js'
import { useUI } from '../../store/useUI.js'
import OntImport from './OntImport.jsx'

// The OpenNutriTracker import reads the archive, says how many entries are ready, and adds them only
// on "Import". Cancel, and the screen going away, leave the diary and everything saved on the device
// as it was. "Import" on the same screen is the control: it does write, so the checks can fail.
globalThis.IS_REACT_ACT_ENVIRONMENT = true

const ROW = { id: '22d16a0e-fdb7-4956-b785-a1ffe219b60c', unit: 'g', amount: 50, type: 'lunch', dateTime: '2026-02-01T03:30:00.000',
  meal: { name: 'Beans', mealUnit: 'g', nutriments: { proteins100: 12 }, url: 'https://ignored.invalid/' } }
const archive = rows => new Blob([zipSync({ 'user_intake.json': strToU8(JSON.stringify(rows)) })])

let host, root
const dump = store => Object.fromEntries(Array.from({ length: store.length }, (_, i) => store.key(i)).map(k => [k, store.getItem(k)]))
const snapshot = () => ({ S: structuredClone(useStore.getState().S), local: dump(localStorage), session: dump(sessionStorage) })
const button = label => [...host.querySelectorAll('button')].find(b => b.textContent.trim() === label)

beforeEach(() => {
  localStorage.clear(); sessionStorage.clear()
  useUI.setState({ sheets: [], toast: vi.fn() })
  useStore.setState({
    user: null, ready: true,
    S: { ...structuredClone(DEF), unit: 'kg', modules: { nutrition: true }, nutritionEntries: [] },
  })
  useStore.getState().update(() => {})       // saves the state on the device, so a later write would show
  host = document.createElement('div'); document.body.append(host)
  root = createRoot(host)
  act(() => root.render(<OntImport owner={null} />))
})
afterEach(() => { act(() => root.unmount()); host.remove(); document.body.innerHTML = '' })

async function choose(rows) {
  const input = host.querySelector('input[type="file"]')
  Object.defineProperty(input, 'files', { value: [archive(rows)], configurable: true })
  await act(async () => {
    input.dispatchEvent(new Event('change', { bubbles: true }))
    await vi.dynamicImportSettled()
  })
  await vi.waitFor(() => expect(host.querySelector('[role="status"]').textContent).toContain('entries ready'))
}

describe('an OpenNutriTracker export, previewed', () => {
  it('says how many entries are ready and writes none of them yet', async () => {
    const before = snapshot()
    await choose([ROW])
    expect(host.querySelector('[role="status"]').textContent).toBe('1 entries ready. 0 skipped.')
    expect(host.textContent).toContain('Import into the diary on this device?')
    expect(snapshot()).toEqual(before)
    expect(before.local.gym_state_v1).toBeTruthy()           // there was something to change
  })

  it('Cancel takes the preview away and writes nothing', async () => {
    const before = snapshot()
    await choose([ROW])
    await act(async () => button('Cancel').click())
    expect(button('Import')).toBeUndefined()
    expect(host.querySelector('[role="status"]').textContent).toBe('')
    expect(snapshot()).toEqual(before)
    expect(useUI.getState().toast).not.toHaveBeenCalled()
  })

  it('the screen going away with the preview open writes nothing', async () => {
    const before = snapshot()
    await choose([ROW])
    act(() => root.unmount())
    expect(snapshot()).toEqual(before)
  })

  it('choosing another archive after Cancel starts a fresh preview, still writing nothing', async () => {
    const before = snapshot()
    await choose([ROW])
    await act(async () => button('Cancel').click())
    await choose([ROW, { ...ROW, id: 'second' }])
    expect(host.querySelector('[role="status"]').textContent).toBe('2 entries ready. 0 skipped.')
    expect(snapshot()).toEqual(before)
  })

  it('Import, on the same preview, does write (so the checks above can fail)', async () => {
    const before = snapshot()
    await choose([ROW])
    await act(async () => button('Import').click())
    expect(useStore.getState().S.nutritionEntries).toHaveLength(1)
    expect(snapshot().local.gym_state_v1).not.toBe(before.local.gym_state_v1)
    expect(useUI.getState().toast).toHaveBeenCalledWith('Added: 1. Updated: 0. Unchanged: 0.')
  })
})
