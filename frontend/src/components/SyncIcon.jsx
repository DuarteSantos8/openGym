import { useEffect, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useStore } from '../store/useStore.js'
import { useUI } from '../store/useUI.js'
import { t } from '../lib/i18n.js'
import { fmtAgo } from '../lib/format.ts'
import { DEMO } from '../lib/demo.js'
import { MOBILE } from '../lib/mobile.js'
import { useOnline, usePendingWaited, actionLabel, syncNowWithToast, pairAgain, signInAgain, hostOf } from './ServerSync.jsx'
import Icon from './Icon.jsx'
import { Button } from './ui.jsx'
import { BUSY_SHOW_MS, syncIconState } from './sync-icon-state.ts'

// from: the state the icon already showed. A sheet opened mid-sync or after the grace carries it on
// instead of starting its timers again, or it would say "All synced" for the first 400 ms or 5 s.
export function useSyncIcon(from) {
  const sync = useStore(s => s.sync)
  const user = useStore(s => s.user)
  const guest = useStore(s => s.isGuest())
  const onboarding = useStore(s => s.needsMobileOnboarding)
  const online = useOnline()
  // `from` seeds these two once; read on later renders it would skip the grace of a later pending.
  const [carriedWait, setCarriedWait] = useState(from?.tone === 'wait')
  const status = sync?.status
  useEffect(() => { if (status !== 'pending') setCarriedWait(false) }, [status])
  const waited = usePendingWaited(status) || (status === 'pending' && carriedWait)
  const busy = !!sync?.busy
  const [busyShown, setBusyShown] = useState(!!from?.spin)
  useEffect(() => {
    if (!busy) { setBusyShown(false); return }
    const tm = setTimeout(() => setBusyShown(true), BUSY_SHOW_MS)
    return () => clearTimeout(tm)
  }, [busy])
  return syncIconState(sync, { online, waited, busyShown: busy && busyShown, user, guest, demo: DEMO, onboarding: !!onboarding, mobile: MOBILE })
}

// True once the glyph has changed while mounted, never on first mount: a tab switch must not fade.
function useSwapped(icon) {
  const prev = useRef(icon)
  const swapped = useRef(false)
  if (icon && prev.current && prev.current !== icon) swapped.current = true
  if (icon) prev.current = icon
  return swapped.current
}

// True when the icon is in a state that needs a look: the Home tab's dot follows it.
export function useSyncTrouble() {
  const tone = useSyncIcon()?.tone
  return tone === 'off' || tone === 'bad' || tone === 'wait'
}

// The status the last toast was for. Module level, so a remount never says it again.
let toasted = null

// Mounted once in App: the spoken status and the toast when the server turns us away. Headers come
// and go (deeper screens have none), so neither can live in the icon.
export function SyncAnnounce() {
  const st = useSyncIcon()
  const status = useStore(s => s.sync?.status)
  useEffect(() => {
    if (status !== 'auth' && status !== 'held') { toasted = null; return }
    if (st && toasted !== status) { toasted = status; useUI.getState().toast(st.view.line) }
  }, [status, !!st])
  return st ? <span className="vh" role="status" aria-live="polite">{st.view.line}</span> : null
}

// The round icon in a header. A tap opens the sheet; the sheet is the only place that acts.
export default function SyncIcon() {
  const st = useSyncIcon()
  const nav = useNavigate()
  const swapped = useSwapped(st?.icon)
  if (!st) return null
  return <button type="button" className={'iconbtn sync-ic sync-' + st.tone + (swapped ? ' sync-swap' : '')} aria-label={st.label}
    onClick={() => useUI.getState().openSheet(close => <SyncSheet close={close} nav={nav} from={st} />)}>
    <Icon key={st.icon} name={st.icon} />
  </button>
}

// Reads the state itself, so it stays true while open: offline turns to synced under the finger.
export function SyncSheet({ close, nav, from }) {
  const st = useSyncIcon(from)
  const swapped = useSwapped(st?.icon)
  const sync = useStore(s => s.sync)
  const user = useStore(s => s.user)
  useEffect(() => { if (!st) close() }, [!st])
  if (!st) return null
  const { view } = st
  const busy = st.tone === 'busy'
  const ok = view.tone === 'ok'
  const act = ok ? syncNowWithToast : {
    retry: syncNowWithToast, pair: pairAgain,
    // A guest goes to Settings, where signing in sits next to creating a profile.
    signin: () => (user || sync?.status === 'auth' ? signInAgain() : nav('/settings/account')),
  }[view.action]
  const label = ok ? t('Sync now') : view.action && (actionLabel(view) || t('Try again'))
  const sentence = !busy && view.banner && view.banner !== view.line ? view.banner : null
  const meta = view.tone === 'quiet' ? null : [
    sync?.lastSynced ? t('Last synced: {0}', fmtAgo(sync.lastSynced)) : t('Not synced with this server yet'),
    sync?.server && hostOf(sync.server),
  ].filter(Boolean).join(' · ')
  return <div className="sync-sh">
    <div className={'sync-badge sync-' + st.tone + (swapped ? ' sync-swap' : '')}><Icon key={st.icon} name={st.icon} /></div>
    <h3>{st.label}</h3>
    {sentence && <p>{sentence}</p>}
    {meta && <div className="muted small">{meta}</div>}
    {!busy && act && label && <Button variant="primary" onClick={() => { close(); act() }}>{label}</Button>}
  </div>
}
