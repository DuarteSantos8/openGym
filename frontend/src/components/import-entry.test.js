import { afterEach, beforeEach, expect, it, vi } from 'vitest'

const state = vi.hoisted(() => ({ user: { id: 'a' }, sheets: [], toast: vi.fn() }))
vi.mock('../store/useStore.js', () => ({ useStore: { getState: () => ({ user: state.user }) } }))
vi.mock('../store/useUI.js', () => ({ useUI: { getState: () => ({ sheets: state.sheets, toast: state.toast }) } }))
vi.mock('../lib/i18n.js', () => ({ t: key => key }))

beforeEach(() => {
  vi.resetModules()
  state.user = { id: 'a' }
  state.sheets = []
  state.toast.mockClear()
  vi.stubGlobal('location', { hash: '#/settings/data' })
  vi.stubGlobal('history', { state: { key: 'settings-first-visit' } })
})
afterEach(() => vi.unstubAllGlobals())

it('loads the import UI on demand and forwards the file and completion callback', async () => {
  const openFile = vi.fn(), openHevy = vi.fn()
  vi.doMock('./ImportSheets.jsx', () => ({ importFromApp: openFile, importFromHevy: openHevy }))
  const entry = await import('./import-entry.js')
  const file = { name: 'history.csv' }, onDone = vi.fn()
  expect(openFile).not.toHaveBeenCalled()
  await entry.importFromApp(file, onDone)
  expect(openFile).toHaveBeenCalledWith(file, onDone, expect.any(Function))
  await entry.importFromHevy()
  expect(openHevy).toHaveBeenCalledOnce()
  expect(state.toast).not.toHaveBeenCalled()
})

it('opens only the latest request when the button is pressed repeatedly during loading', async () => {
  const open = vi.fn()
  vi.doMock('./ImportSheets.jsx', () => ({ importFromHevy: open }))
  const { importFromHevy } = await import('./import-entry.js')
  await Promise.all([importFromHevy(), importFromHevy()])
  expect(open).toHaveBeenCalledOnce()
})

it.each(['navigation', 'return to the same route', 'dismissal'])('cancels a delayed launch after %s', async change => {
  const open = vi.fn()
  vi.doMock('./ImportSheets.jsx', () => ({ importFromHevy: open }))
  const { importFromHevy } = await import('./import-entry.js')
  const { notePath } = await import('../lib/nav.js')
  const pending = importFromHevy()
  if (change === 'navigation') location.hash = '#/home'
  else if (change === 'return to the same route') { notePath('/home'); notePath('/settings/data') }
  else state.sheets = []
  await pending
  expect(open).not.toHaveBeenCalled()
})

it('allows the integration information sheet to finish its same-route history unwind', async () => {
  const open = vi.fn()
  vi.doMock('./ImportSheets.jsx', () => ({ importFromHevy: open }))
  const { importFromHevy } = await import('./import-entry.js')
  const { notePath } = await import('../lib/nav.js')
  notePath('/settings/integrations', 'page-before-info-sheet')
  history.state = { openGymSheet: true, idx: 2 }
  const pending = importFromHevy()
  // Integrations closes its information sheet before launching the action; Modals rewinds
  // that history entry asynchronously. The router reports the same page with its old key.
  history.state = { key: 'page-before-info-sheet', idx: 1 }
  notePath('/settings/integrations', 'page-before-info-sheet')
  await pending
  expect(open).toHaveBeenCalledOnce()
})

it('does not open a delayed import in a different account', async () => {
  const open = vi.fn()
  vi.doMock('./ImportSheets.jsx', () => ({ importFromApp: open, importFromHevy: open }))
  const { importFromApp } = await import('./import-entry.js')
  const pending = importFromApp({ name: 'private-history.csv' })
  state.user = { id: 'b' }
  await pending
  expect(open).not.toHaveBeenCalled()
  expect(state.toast).not.toHaveBeenCalled()
})

it('reports a failed chunk load without an unhandled rejection or writing data', async () => {
  vi.doMock('./ImportSheets.jsx', () => { throw new Error('chunk unavailable') })
  const { importFromHevy } = await import('./import-entry.js')
  await expect(importFromHevy()).resolves.toBeUndefined()
  expect(state.toast).toHaveBeenCalledWith('Could not load')
})
