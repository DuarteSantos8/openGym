import { expect, it, vi } from 'vitest'
import { confirmBackupImport } from './backup-restore.js'
import { confirmSheet, menuSheet } from '../sheets.jsx'

const st = vi.hoisted(() => ({ importBackup: vi.fn(), importConflict: vi.fn() }))
vi.mock('../store/useStore.js', () => ({ useStore: { getState: () => st } }))
vi.mock('../store/useUI.js', () => ({ useUI: { getState: () => ({ toast: vi.fn() }) } }))
vi.mock('../sheets.jsx', () => ({ confirmSheet: vi.fn(), menuSheet: vi.fn() }))
vi.mock('../lib/media-sync.js', () => ({ syncMedia: vi.fn() }))

it('previews the incoming counts before replacing or merging', async () => {
  const read = { state: { workouts: [{}], routines: [{}, {}] }, files: [] }
  await confirmBackupImport(read)
  expect(confirmSheet.mock.calls[0][0].message).toContain('1 workout · 2 routines')
  const conflict = { device: true, workouts: 3 }
  st.importConflict.mockResolvedValueOnce(conflict)
  await confirmBackupImport(read)
  const menu = menuSheet.mock.calls[0][0]
  expect(menu.subtitle).toContain('1 workout · 2 routines')
  expect(menu.subtitle).toContain('3 workouts')
  expect(st.importBackup).not.toHaveBeenCalled()
  await menu.items[1].onClick()
  expect(st.importBackup).toHaveBeenCalledWith(read.state, { mergeWith: conflict })
})
