import { useEffect, useState } from 'react'
import { t } from '../lib/i18n.js'
import { backupFolder, chooseBackupFolder, resetBackupFolder, onBackupFolderChange } from '../lib/mobile.js'
import { platformNow } from '../lib/platform-now.js'
import { useUI } from '../store/useUI.js'
import { Row } from './ui.jsx'

// Android's Documents/openGym opens in any file manager. The iPhone's is inside the app, where Files
// does not show it, so it is not called a folder to go and look in.
const onIPhone = () => platformNow() === 'ios'
const defaultFolder = () => (onIPhone() ? t('Inside openGym, on this device') : 'Documents/openGym')

/* Where auto-backup puts its copies on this phone (#161, #1542): Documents/openGym, or a folder
   chosen with the system picker — a sync app's, an SD card's, one in iCloud Drive. The choice is this phone's alone
   (lib/mobile.js), so it is read here and not from the synced state. When the chosen folder
   stops taking copies they go to Documents/openGym again, and this says so until the folder is
   chosen again or the default is confirmed. A folder that was only out of reach stays chosen, and
   the row says where the last copy is until one gets through. */
export function useBackupFolder(enabled = true) {
  const [folder, setFolder] = useState(null)
  useEffect(() => {
    if (!enabled) return undefined
    let live = true
    let off = () => {}
    try {
      backupFolder().then(f => { if (live) setFolder(f) }).catch(() => { if (live) setFolder({}) })
      off = onBackupFolderChange(f => { if (live) setFolder(f) })
    } catch (e) { setFolder({}) }
    return () => { live = false; off() }
  }, [enabled])
  return [folder, setFolder]
}

/* The Auto-backup row's subtitle names where the copies go: the chosen folder once there is one,
   not Documents/openGym regardless (Android QA). `keep` is AUTO_BACKUP_KEEP. */
export function autoBackupSubtitle(folder, keep) {
  if (folder?.uri && folder.label) return t('Saves a dated copy to “{0}” after finishing a workout or editing a routine, and keeps the newest {1}.', folder.label, keep)
  if (folder?.uri) return t('Saves a dated copy to the folder you chose after finishing a workout or editing a routine, and keeps the newest {0}.', keep)
  if (onIPhone()) return t('Saves a dated copy inside openGym after finishing a workout or editing a routine, and keeps the newest {0}. With a backup folder they go to iCloud Drive or another place in Files, where you can open them.', keep)
  return t('Saves a dated copy to Documents/openGym after finishing a workout or editing a routine, and keeps the newest {0}. Point a sync app at that folder, or copy it out by hand.', keep)
}

function lostText(label) {
  if (onIPhone()) return t('openGym can no longer write to “{0}”, so copies stay inside openGym on this device. Choose the folder again to switch back.', label || t('Chosen folder'))
  return label
    ? t('openGym can no longer write to “{0}”, so copies go to Documents/openGym again. Choose the folder again to switch back.', label)
    : t('openGym can no longer write to the chosen folder, so copies go to Documents/openGym again. Choose the folder again to switch back.')
}

export default function BackupFolderRow() {
  const [folder, setFolder] = useBackupFolder()
  if (!folder) return null

  const choose = async () => {
    try {
      const next = await chooseBackupFolder()
      if (next) setFolder(next)
    } catch (e) { useUI.getState().toast(t('This folder can’t be used for backups.')) }
  }
  const useDefault = async () => { setFolder(await resetBackupFolder()) }

  return <>
    <Row icon="folder" iconTint="var(--blue)" title={t('Backup folder')}
      subtitle={folder.uri ? (folder.label || t('Chosen folder')) : defaultFolder()} accessory="chevron" onClick={choose} />
    {folder.lost && <Row icon="warning" iconTint="var(--orange)" className="backup-lost"
      title={lostText(folder.lostLabel)} />}
    {folder.uri && folder.missed && <Row icon="warning" iconTint="var(--orange)" className="backup-lost"
      title={t('The last copy didn’t make it to “{0}”, so it’s only inside openGym on this device. The next backup tries again.', folder.label || t('Chosen folder'))} />}
    {(folder.uri || folder.lost) && <Row icon="reset" iconTint="var(--label-3)" title={t('Use default folder')}
      subtitle={defaultFolder()} onClick={useDefault} />}
  </>
}
