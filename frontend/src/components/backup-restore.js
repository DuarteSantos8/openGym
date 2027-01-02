// What happens to a backup once it is read (Settings → Data & backup → Import backup, and Restore
// from WebDAV, #582): the server is asked first whether the profile has workouts the backup does
// not, and the person chooses to replace or to merge; with nothing at stake, one confirm. Kept in
// one place so both ways in ask the very same questions.
import { useStore } from '../store/useStore.js'
import { useUI } from '../store/useUI.js'
import { t } from '../lib/i18n.js'
import { entryKey } from '../lib/sync-merge.ts'
import { menuSheet, confirmSheet } from '../sheets.jsx'
import { syncMedia } from '../lib/media-sync.js'
import { limitsFrom } from '../lib/media-limits.js'

const keysOf = xs => (Array.isArray(xs) ? xs : []).filter(Boolean).map(w => entryKey('workouts', w))

/** `read`: what lib/backup-media.js readBackupFile answered. `onDone` after the import. */
export async function confirmBackupImport(read, { onDone } = {}) {
  const toast = m => useUI.getState().toast(m)
  const { importConflict, importBackup } = useStore.getState()
  const inBackup = new Set(keysOf(read.state?.workouts))
  // This device's workouts the backup lacks, which a server that cannot be reached does not name.
  const onlyHere = () => keysOf(useStore.getState().S?.workouts).filter(k => !inBackup.has(k))
  const missing = async () => {
    const conflict = await importConflict(read.state)
    const here = conflict ? [] : onlyHere()
    return here.length ? { workouts: here.length, keys: here, state: useStore.getState().S, rev: null, local: true, device: true } : conflict
  }
  // The workouts the person was last told about, and whether there are others by now: the dialog
  // can stand open while another device logs one and this one syncs it, and a tap that answered
  // the old question deleted it everywhere, unsaid.
  let told = new Set()
  const tell = conflict => { told = new Set([...(conflict?.keys || []), ...onlyHere()]) }
  const check = async () => {
    const conflict = await missing()
    return [...(conflict?.keys || []), ...onlyHere()].some(k => !told.has(k)) ? { news: conflict } : { conflict }
  }
  const apply = async merge => {
    let now = await check()
    if (!now.news && read.files.length) {
      const { storeBackupMedia } = await import('../lib/backup-media.js')
      await storeBackupMedia(read.files, { limits: limitsFrom(useStore.getState().config) })
      now = await check()   // photos take a while to store
    }
    if (now.news) { ask(now.news); return }
    importBackup(read.state, { mergeWith: merge ? now.conflict || merge : null })
    // The photos it brought are pending here and maybe gone from the server (a reset): sent now,
    // not after the ten-minute dedupe of the run before the reset.
    if (read.files.length) syncMedia({ force: true })
    toast(t('Backup imported'))
    onDone?.()
  }
  // Signed in, the server is asked first: a workout logged since the backup was made, or on
  // another device meanwhile, would be deleted from the profile by the replace — said, with the
  // choice to merge those in instead (useStore importConflict / importBackup).
  const ask = conflict => {
    tell(conflict)
    if (conflict) {
      const n = conflict.workouts
      menuSheet({
        title: t('Import backup?'),
        subtitle: conflict.device
          ? t(n === 1 ? 'This device has 1 workout that is not in this backup. Replacing deletes it.'
            : 'This device has {0} workouts that are not in this backup. Replacing deletes them.', n)
          : t(n === 1
            ? 'The server has 1 workout that is not in this backup, logged since it was made or on another device. Replacing deletes it.'
            : 'The server has {0} workouts that are not in this backup, logged since it was made or on another device. Replacing deletes them.', n),
        items: [
          { icon: 'trash', label: t('Replace anyway'), danger: true, onClick: () => apply(null) },
          { icon: 'merge', label: t('Merge them in'), onClick: () => apply(conflict) },
          { icon: 'xmark', label: t('Cancel'), onClick: () => {} },
        ],
      })
      return
    }
    confirmSheet({
      title: t('Import backup?'), message: t('This replaces all current data with the backup file.'), confirmText: t('Import'), danger: true,
      onConfirm: () => apply(null)
    })
  }
  ask(await missing())
}
