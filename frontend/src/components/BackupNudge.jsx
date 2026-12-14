// Home's card for a guest (lib/backup-nudge.js): the workouts are only on this device. After the
// first finished workout, and then every ten, once; the backup button or the × puts it away until
// the next step (S.backupNudgeAt, the workout count it was put away at).
import { useStore } from '../store/useStore.js'
import { t } from '../lib/i18n.js'
import { APP_NAME } from '../lib/brand.js'
import { DEMO } from '../lib/demo.js'
import { useEffect } from 'react'
import { backupNudgeDue, clampNudgeAt, iosNotInstalled } from '../lib/backup-nudge.js'
import { exportBackupJson } from '../lib/backup-export.js'
import CardHead from './CardHead.jsx'
import Icon from './Icon.jsx'
import { Button } from './ui.jsx'

const browserEnv = () => {
  try {
    return {
      ua: navigator.userAgent, maxTouchPoints: navigator.maxTouchPoints || 0, standalone: navigator.standalone === true,
      displayStandalone: !!window.matchMedia?.('(display-mode: standalone)').matches,
    }
  } catch { return {} }
}

export default function BackupNudge({ S }) {
  const guest = useStore(s => s.isGuest())
  const update = useStore(s => s.update)
  const count = S.workouts.length
  // Fewer workouts than the stamp: the stamp comes down to the count, kept (lib/backup-nudge.js).
  const clamped = clampNudgeAt({ count, lastAt: S.backupNudgeAt })
  useEffect(() => { if (!DEMO && guest && clamped !== S.backupNudgeAt) update(s => { s.backupNudgeAt = clamped }) }, [clamped, S.backupNudgeAt, guest])
  // Not in the demo: its workouts are examples, put back with a tap, and nothing to keep.
  if (DEMO || !backupNudgeDue({ count, lastAt: S.backupNudgeAt, guest })) return null
  const putAway = () => update(s => { s.backupNudgeAt = count })
  return <div className="card" data-backup-nudge="">
    <CardHead icon="folder" title={t('Your workouts are only on this device. Export a backup so you don’t lose them.')}
      sub={iosNotInstalled(browserEnv()) ? t('Add {0} to your Home Screen to keep it safe.', APP_NAME) : null}
      action={<button type="button" className="iconbtn" aria-label={t('Dismiss')} onClick={putAway}><Icon name="xmark" /></button>} />
    <Button variant="tinted" icon="share" onClick={() => { exportBackupJson(); putAway() }}>{t('Export backup')}</Button>
  </div>
}
