// @vitest-environment happy-dom
// data-import-confirm-drops-new-workout: "Import backup?" stood open while another device logged a
// workout and this one synced it. The tap then deleted it everywhere, unsaid.
import { beforeEach, expect, it, vi } from 'vitest'

const m = vi.hoisted(() => ({ menuSheet: vi.fn(), confirmSheet: vi.fn(), importBackup: vi.fn(), importConflict: vi.fn(), S: { workouts: [] } }))
vi.mock('../sheets.jsx', () => ({ menuSheet: m.menuSheet, confirmSheet: m.confirmSheet }))
vi.mock('../lib/media-sync.js', () => ({ syncMedia: vi.fn() }))
vi.mock('../store/useUI.js', () => ({ useUI: { getState: () => ({ toast: vi.fn() }) } }))
vi.mock('../store/useStore.js', () => ({ useStore: { getState: () => ({ S: m.S, importBackup: m.importBackup, importConflict: m.importConflict, config: null }) } }))
import { confirmBackupImport } from './backup-restore.js'

const w = id => ({ id, d: '2026-12-01', entries: [] })
const read = { state: { workouts: [w('w1')] }, files: [] }
const conflict = (...keys) => ({ workouts: keys.length, keys, state: { workouts: [] }, rev: 9 })
beforeEach(() => { for (const f of ['menuSheet', 'confirmSheet', 'importBackup', 'importConflict']) m[f].mockReset(); m.S = { workouts: [w('w1')] } })

it('a workout synced behind the dialog is asked about at the tap, and can be merged in', async () => {
  m.importConflict.mockResolvedValueOnce(null)
  await confirmBackupImport(read)
  m.S = { workouts: [w('w1'), w('new')] }
  m.importConflict.mockResolvedValue(conflict('new'))
  await m.confirmSheet.mock.calls[0][0].onConfirm()
  expect(m.importBackup).not.toHaveBeenCalled()
  const sheet = m.menuSheet.mock.calls[0][0]
  expect(sheet.subtitle).toMatch(/^The server has 1 workout/)
  await sheet.items[1].onClick()
  expect(m.importBackup).toHaveBeenCalledWith(read.state, { mergeWith: conflict('new') })
})
it('one more than was said is asked again, the same ones are not', async () => {
  m.importConflict.mockResolvedValueOnce(conflict('a'))
  await confirmBackupImport(read)
  m.importConflict.mockResolvedValue(conflict('a', 'b'))
  await m.menuSheet.mock.calls[0][0].items[0].onClick()
  expect(m.importBackup).not.toHaveBeenCalled()
  expect(m.menuSheet.mock.calls[1][0].subtitle).toMatch(/2 workouts/)
  await m.menuSheet.mock.calls[1][0].items[0].onClick()
  expect(m.importBackup).toHaveBeenCalledWith(read.state, { mergeWith: null })
})
it('offline at the tap, this device\'s own copy still tells', async () => {
  m.importConflict.mockResolvedValue(null)
  await confirmBackupImport(read)
  m.S = { workouts: [w('w1'), w('new')] }
  await m.confirmSheet.mock.calls[0][0].onConfirm()
  expect(m.importBackup).not.toHaveBeenCalled()
  expect(m.menuSheet.mock.calls[0][0].subtitle).toMatch(/^This device has 1 workout/)
})
it('nothing new: one tap imports', async () => {
  m.importConflict.mockResolvedValue(null)
  await confirmBackupImport(read)
  await m.confirmSheet.mock.calls[0][0].onConfirm()
  expect(m.importBackup).toHaveBeenCalledWith(read.state, { mergeWith: null })
})
