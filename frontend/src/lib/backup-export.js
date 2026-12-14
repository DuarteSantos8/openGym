// "Export backup (JSON)": the profile as it is in the store at the moment of the tap, saved as a
// file. One function, so Settings, the backup card on Home and the "accounts start at 16" screen
// all hand out the same file.
import { useStore } from '../store/useStore.js'
import { useUI } from '../store/useUI.js'
import { todayISO } from './format.js'
import { t } from './i18n.js'

export function exportBackupJson() {
  const json = JSON.stringify(useStore.getState().S, null, 2)
  const name = 'opengym-backup-' + todayISO() + '.json'
  const blob = new Blob([json], { type: 'application/json' })
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name; a.click(); URL.revokeObjectURL(a.href)
  useUI.getState().toast(t('Backup exported'))
}
