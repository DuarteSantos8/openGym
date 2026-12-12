import { useEffect, useState } from 'react'
import { useStore } from '../store/useStore.js'
import { DEMO } from '../lib/demo.js'
import { MOBILE } from '../lib/mobile.js'
import { useOnline, usePendingWaited } from './ServerSync.jsx'
import { BUSY_SHOW_MS, syncIconState } from './sync-icon-state.ts'

export function useSyncIcon() {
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
  return syncIconState(sync, { online, waited, busyShown: busy && busyShown, user, guest, demo: DEMO, onboarding: !!onboarding, mobile: MOBILE })
}

// True when the icon is in a state that needs a look: the Home tab's dot follows it.
export function useSyncTrouble() {
  const tone = useSyncIcon()?.tone
  return tone === 'off' || tone === 'bad' || tone === 'wait'
}
