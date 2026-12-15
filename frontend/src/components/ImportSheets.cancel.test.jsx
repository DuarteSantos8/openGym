// @vitest-environment happy-dom
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DEF, useStore } from '../store/useStore.js'
import { useUI } from '../store/useUI.js'
import { importFromApp, importFromHevy } from './ImportSheets.jsx'

// An import is previewed before anything is written, and leaving the preview any way but Import
// writes nothing: not to the store, not to what is saved on the device. This file takes the sheets
// ImportSheets.jsx owns (a file from another app, the Hevy API) through the choices a person can
// make on them, then leaves by Cancel, Back, the sheet being closed or the screen going away.
// "Import" on the same sheets is the control: it does write, so the checks can fail.
globalThis.IS_REACT_ACT_ENVIRONMENT = true

const KEY = 'hevy-key-1234-secret'
const CSV = ['Date,Exercise,Weight,Reps', '2026-01-02,Bench Press,60,5', '2026-01-02,Squat,100,5', '2026-01-09,Bench Press,62,5'].join('\n')
const TEMPLATES = [
  { id: '4E5257DE', title: 'Lat Pulldown - Close Grip (Cable)', type: 'weight_reps', primary_muscle_group: 'lats', secondary_muscle_groups: [], equipment: 'machine', is_custom: false },
  { id: 'DEADBEEF', title: 'My Invented Landmine Twist', type: 'weight_reps', primary_muscle_group: 'abdominals', secondary_muscle_groups: [], equipment: 'other', is_custom: true },
]
const WORKOUT = {
  id: 'w1', title: 'Pull', start_time: '2026-08-25T10:10:24+00:00', end_time: '2026-08-25T11:10:08+00:00',
  exercises: [
    { index: 0, title: 'Latzug', exercise_template_id: '4E5257DE', sets: [{ index: 0, type: 'normal', weight_kg: 52, reps: 10, distance_meters: null, duration_seconds: null, rpe: null }] },
    { index: 1, title: 'Twist', exercise_template_id: 'DEADBEEF', sets: [{ index: 0, type: 'normal', weight_kg: 20, reps: 12, distance_meters: null, duration_seconds: null, rpe: null }] },
  ],
}
const ROUTINE = { id: 'r1', title: 'Pull day', exercises: [{ title: 'Latzug', exercise_template_id: '4E5257DE', superset_id: null, sets: [{ type: 'normal', weight_kg: 52, reps: 10 }] }] }

let host, root, realFetch
const mounted = []

/** What the device holds: the state in memory, and every key saved in the browser. */
const dump = store => Object.fromEntries(Array.from({ length: store.length }, (_, i) => store.key(i)).map(k => [k, store.getItem(k)]))
const snapshot = () => ({ S: structuredClone(useStore.getState().S), local: dump(localStorage), session: dump(sessionStorage) })

beforeEach(() => {
  realFetch = globalThis.fetch
  localStorage.clear(); sessionStorage.clear()
  useUI.setState({ sheets: [], toast: vi.fn() })
  useStore.setState({
    user: null,
    S: {
      ...structuredClone(DEF), unit: 'kg', exAliases: {}, customEx: [],
      workouts: [{ id: 'mine', d: '2025-12-01', name: 'Mine', entries: [] }],
      routines: [{ id: 'r-own', name: 'Own routine', ex: [{ id: '0001', sets: 3, reps: 5 }] }], week: { 1: ['r-own'] },
    },
  })
  useStore.getState().update(() => {})       // saves the state on the device, so a later write would show
})
afterEach(() => {
  globalThis.fetch = realFetch
  act(() => { while (mounted.length) { const [r, h] = mounted.pop(); r.unmount(); h.remove() } })
  document.body.innerHTML = ''
  root = host = null
})

function show(sheet) {
  host = document.createElement('div'); document.body.append(host)
  root = createRoot(host)
  mounted.push([root, host])
  const close = vi.fn(() => useUI.getState().closeSheet(sheet.id))
  act(() => root.render(sheet.render(close)))
  return close
}
const buttons = (scope = host) => [...scope.querySelectorAll('button')]
const btn = (label, scope = host) => buttons(scope).find(b => b.textContent.trim() === label || b.getAttribute('aria-label') === label)
const tile = label => [...host.querySelectorAll('.tile')].find(x => x.querySelector('.l').textContent === label)?.querySelector('.v').textContent
const type = (input, value) => act(() => {
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, value)
  input.dispatchEvent(new Event('input', { bubbles: true }))
})

/* --------------------------------- a file from another app --------------------------------- */

describe('a file from another app, previewed', () => {
  async function openFile() {
    await importFromApp(new File([CSV], 'history.csv', { type: 'text/csv' }))
    await vi.waitFor(() => expect(useUI.getState().sheets).toHaveLength(1))
    const sheet = useUI.getState().sheets[0]
    return { sheet, close: show(sheet) }
  }
  // Every choice "Check and choose" offers: leave an exercise out, keep another as your own.
  async function choose(sheet) {
    act(() => host.querySelector('.imp-choices-h').click())
    expect(tile('Sets')).toBe('3')
    act(() => btn('Import Squat').click())
    expect(tile('Sets')).toBe('2')                                   // the preview follows the choice
    act(() => btn('Bench Press: change what it becomes').click())
    const menu = useUI.getState().sheets.at(-1)
    const mh = document.createElement('div'); document.body.append(mh)
    const mr = createRoot(mh)
    act(() => mr.render(menu.render(() => useUI.getState().closeSheet(menu.id))))
    act(() => [...mh.querySelectorAll('.menu-item')].find(x => x.textContent.includes('Keep it as your own exercise')).click())
    act(() => mr.unmount()); mh.remove()
    expect(tile('Added as your own')).toBe('1')
    expect(sheet).toBeTruthy()
  }

  it('previews the file and writes nothing by itself', async () => {
    const before = snapshot()
    await openFile()
    expect(tile('Workouts')).toBe('2')
    expect(tile('Sets')).toBe('3')
    expect(snapshot()).toEqual(before)
    expect(before.local.gym_state_v1).toBeTruthy()                    // there was something to change
  })

  it('Cancel after choosing writes nothing, and closes the preview', async () => {
    const before = snapshot()
    const { sheet, close } = await openFile()
    await choose(sheet)
    act(() => btn('Cancel').click())
    expect(close).toHaveBeenCalledTimes(1)
    expect(useUI.getState().sheets.find(s => s.id === sheet.id)).toBeUndefined()
    expect(snapshot()).toEqual(before)
    expect(useUI.getState().toast).not.toHaveBeenCalled()
  })

  it('the sheet closed any other way (scrim, Escape) after choosing writes nothing', async () => {
    const before = snapshot()
    const { sheet } = await openFile()
    await choose(sheet)
    act(() => useUI.getState().closeSheet(sheet.id))
    expect(snapshot()).toEqual(before)
  })

  it('the screen going away with the preview open writes nothing', async () => {
    const before = snapshot()
    const { sheet } = await openFile()
    await choose(sheet)
    act(() => root.unmount())
    expect(snapshot()).toEqual(before)
  })

  it('Import, on the same choices, does write them (so the checks above can fail)', async () => {
    const before = snapshot()
    const { sheet } = await openFile()
    await choose(sheet)
    act(() => btn('Import').click())
    const S = useStore.getState().S
    expect(S.workouts).toHaveLength(before.S.workouts.length + 2)
    expect(S.customEx.map(c => c.n.toLowerCase())).toEqual(['bench press'])
    expect(snapshot().local.gym_state_v1).not.toBe(before.local.gym_state_v1)
  })
})

/* ------------------------------------- the Hevy API ------------------------------------- */

describe('the Hevy import, previewed', () => {
  const answer = (body, ok = true, status = 200) => ({ ok, status, headers: new Headers(), json: async () => body })
  function hevy() {
    const fetchSpy = vi.fn(async url => {
      const path = new URL(String(url)).pathname
      if (path.endsWith('/exercise_templates')) return answer({ exercise_templates: TEMPLATES, page_count: 1 })
      if (path.endsWith('/workouts')) return answer({ workouts: [WORKOUT], page_count: 1 })
      if (path.endsWith('/routines')) return answer({ routines: [ROUTINE], page_count: 1 })
      return answer({ body_measurements: [], page_count: 1 })
    })
    globalThis.fetch = fetchSpy
    return fetchSpy
  }
  function openKeyScreen() {
    importFromHevy()
    const sheet = useUI.getState().sheets[0]
    return { sheet, close: show(sheet) }
  }
  async function fetchAccount() {
    type(host.querySelector('input[type="password"]'), KEY)
    await act(async () => btn('Fetch from Hevy').click())
    await act(async () => { await vi.waitFor(() => expect(tile('Workouts')).toBeDefined()) })
  }

  it('asks for the key first and sends nothing until it is asked to fetch', () => {
    const fetchSpy = hevy()
    const before = snapshot()
    openKeyScreen()
    type(host.querySelector('input[type="password"]'), KEY)
    expect(fetchSpy).not.toHaveBeenCalled()
    expect(snapshot()).toEqual(before)
  })

  it('Cancel on the key screen writes nothing and sends nothing', () => {
    const fetchSpy = hevy()
    const before = snapshot()
    const { sheet, close } = openKeyScreen()
    type(host.querySelector('input[type="password"]'), KEY)
    act(() => btn('Cancel').click())
    expect(close).toHaveBeenCalledTimes(1)
    expect(useUI.getState().sheets.find(s => s.id === sheet.id)).toBeUndefined()
    expect(fetchSpy).not.toHaveBeenCalled()
    expect(snapshot()).toEqual(before)
  })

  it('what it fetched is only previewed: the key goes to Hevy once and is kept nowhere', async () => {
    const fetchSpy = hevy()
    const before = snapshot()
    openKeyScreen()
    await fetchAccount()
    expect(tile('Workouts')).toBe('1')
    expect(tile('Routines')).toBe('1')
    expect(fetchSpy.mock.calls.length).toBeGreaterThan(0)
    for (const [url, init] of fetchSpy.mock.calls) {
      expect(new URL(String(url)).host).toBe('api.hevyapp.com')
      expect(init.headers['api-key']).toBe(KEY)
    }
    expect(snapshot()).toEqual(before)
    expect(JSON.stringify(snapshot())).not.toContain(KEY)
  })

  it('Back from the preview returns to the key screen with the key wiped, and writes nothing', async () => {
    hevy()
    const before = snapshot()
    openKeyScreen()
    await fetchAccount()
    act(() => btn('Back').click())
    expect(host.querySelector('input[type="password"]').value).toBe('')
    expect(btn('Fetch from Hevy').disabled).toBe(true)
    expect(snapshot()).toEqual(before)
  })

  it('the sheet closed with the preview open, after switching things off, writes nothing', async () => {
    hevy()
    const before = snapshot()
    const { sheet } = openKeyScreen()
    await fetchAccount()
    for (const sw of host.querySelectorAll('[role="switch"]')) act(() => sw.click())
    act(() => host.querySelector('.imp-choices-h')?.click())
    act(() => useUI.getState().closeSheet(sheet.id))
    expect(snapshot()).toEqual(before)
  })

  it('the screen going away with the preview open writes nothing', async () => {
    hevy()
    const before = snapshot()
    openKeyScreen()
    await fetchAccount()
    act(() => root.unmount())
    expect(snapshot()).toEqual(before)
    expect(JSON.stringify(snapshot())).not.toContain(KEY)
  })

  it('Import, on the same preview, does write (so the checks above can fail)', async () => {
    hevy()
    const before = snapshot()
    openKeyScreen()
    await fetchAccount()
    act(() => btn('Import').click())
    const S = useStore.getState().S
    expect(S.workouts).toHaveLength(before.S.workouts.length + 1)
    expect(S.routines).toHaveLength(before.S.routines.length + 1)
    expect(JSON.stringify(snapshot())).not.toContain(KEY)           // not even after it is imported
  })
})
