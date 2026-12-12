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

// How long the check stays after a recovery before the cloud comes back.
const CHECK_MS = 1200

// The kind of change that just happened while mounted ('' | 'swap' | 'alert' | 'warn' | 'back'), and the
// glyph to draw. Never on first mount: a tab switch must not animate. Sticky until the next change,
// so a re-render does not cut the running keyframes.
function useSyncMotion(st) {
  const prev = useRef(st && { icon: st.icon, tone: st.tone })
  const m = useRef({ kind: '', n: 0 })
  const [done, setDone] = useState(0)
  if (st) {
    const p = prev.current
    if (p && (p.icon !== st.icon || p.tone !== st.tone)) {
      const bad = st.tone === 'bad' || st.tone === 'off'
      // From busy is every slow save, not a recovery.
      const kind = bad && p.tone !== st.tone ? 'alert' : st.tone === 'wait' && p.tone !== 'wait' ? 'warn' : st.tone === 'ok' && (p.tone === 'bad' || p.tone === 'off' || p.tone === 'wait') ? 'back' : p.icon !== st.icon ? 'swap' : ''
      if (kind) m.current = { kind, n: m.current.n + 1 }
    }
    prev.current = { icon: st.icon, tone: st.tone }
  }
  const { kind, n } = m.current
  useEffect(() => {
    if (kind !== 'back') return
    const tm = setTimeout(() => setDone(n), CHECK_MS)
    return () => clearTimeout(tm)
  }, [n])
  const check = kind === 'back' && done !== n
  return [check ? 'back' : kind === 'back' ? 'swap' : kind, check ? 'check' : st?.icon]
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
  const [motion, icon] = useSyncMotion(st)
  if (!st) return null
  return <button type="button" className={'iconbtn sync-ic sync-' + st.tone + (motion ? ' sync-' + motion : '')} aria-label={st.label}
    onClick={() => useUI.getState().openSheet(close => <SyncSheet close={close} nav={nav} from={st} />)}>
    <Icon key={icon} name={icon} />
  </button>
}

// Reads the state itself, so it stays true while open: offline turns to synced under the finger.
export function SyncSheet({ close, nav, from }) {
  const st = useSyncIcon(from)
  const [motion, icon] = useSyncMotion(st)
  // The text fades only when the label changes under an open sheet; the sheet has its own entrance.
  const lab = useRef(st?.label)
  const moved = useRef(false)
  if (st && lab.current !== st.label) { moved.current = true; lab.current = st.label }
  const fade = moved.current ? ' sync-fade' : ''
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
    <div className={'sync-badge sync-' + st.tone + (motion ? ' sync-' + motion : '')}><Icon key={icon} name={icon} /></div>
    <div className={'sync-txt' + fade} key={st.label}>
      <h3>{st.label}</h3>
      {sentence && <p>{sentence}</p>}
      {meta && <div className="muted small">{meta}</div>}
    </div>
    {!busy && act && label && <div className={'sync-act' + fade} key={label}><Button variant="primary" onClick={() => { close(); act() }}>{label}</Button></div>}
  </div>
}
