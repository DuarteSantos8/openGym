import { useEffect, useState } from 'react'
import { useStore } from '../store/useStore.js'
import { DEMO } from '../lib/demo.js'
import { MOBILE } from '../lib/mobile.js'
import { t } from '../lib/i18n.js'
import { connectionView, useOnline, usePendingWaited } from './ServerSync.jsx'

// A push that lands faster than this never shows: a normal save must not change the icon.
export const BUSY_SHOW_MS = 400

type View = NonNullable<ReturnType<typeof connectionView>>
export type SyncIconState = {
  icon: 'cloud' | 'reset' | 'cloudSlash' | 'warning' | 'lock'
  tone: 'ok' | 'busy' | 'wait' | 'off' | 'bad' | 'quiet'
  spin: boolean
  label: string
  view: View
}
type Sync = { status?: string } | null | undefined
type Opts = { online: boolean, waited: boolean, busyShown: boolean, user: unknown, guest: boolean, demo: boolean, onboarding: boolean, mobile: boolean }

// What the header icon shows, or null for no icon. Words, icon and tone come from connectionView;
// this adds who gets an icon, the 5 s grace for a pending push, and the turning arrows.
export function syncIconState(sync: Sync, o: Opts): SyncIconState | null {
  const status = sync?.status
  // Signed out on the web after the server ended the session: no header, but the icon still says why.
  if (!sync || o.demo || o.onboarding || !(o.user || o.guest || status === 'auth')) return null
  // Before the grace a pending push is just a sync on its way: it reads as synced.
  const view = connectionView(status === 'pending' && !o.waited ? { ...sync, status: 'ok' } : sync, { online: o.online, mobile: o.mobile })
  if (!view || (view.tone === 'quiet' && o.mobile)) return null
  const quiet = (icon: SyncIconState['icon'], tone: SyncIconState['tone'], spin: boolean, label: string): SyncIconState => ({ icon, tone, spin, label, view })
  if (o.busyShown && (view.tone === 'ok' || (status === 'pending' && view.tone === 'wait'))) return quiet('reset', 'busy', true, t('Syncing…'))
  return quiet(view.icon as SyncIconState['icon'], view.tone as SyncIconState['tone'], false, view.line)
}

export function useSyncIcon(): SyncIconState | null {
  const sync = useStore(s => s.sync)
  const user = useStore(s => s.user)
  const guest = useStore(s => s.isGuest())
  const onboarding = useStore(s => s.needsMobileOnboarding)
  const online = useOnline()
  const waited = usePendingWaited(sync?.status)
  const busy = !!sync?.busy
  const [busyShown, setBusyShown] = useState(false)
  useEffect(() => {
    if (!busy) { setBusyShown(false); return }
    const tm = setTimeout(() => setBusyShown(true), BUSY_SHOW_MS)
    return () => clearTimeout(tm)
  }, [busy])
  return syncIconState(sync, { online, waited, busyShown, user, guest, demo: DEMO, onboarding: !!onboarding, mobile: MOBILE })
}

// True when the icon is in a state that needs a look: the Home tab's dot follows it.
export function useSyncTrouble(): boolean {
  const tone = useSyncIcon()?.tone
  return tone === 'off' || tone === 'bad' || tone === 'wait'
}
