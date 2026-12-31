// The ways into Your year (components/Wrapped.jsx), kept small because they sit in the main bundle:
// Home's card in December and January, the row in Stats for any year with workouts (Stats.jsx, its
// list of pages), the December
// notification on the phones, and #/stats?wrapped=2026. The stories themselves load on first open.
import { useEffect, useMemo } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import { useStore } from '../store/useStore.js'
import { useUI } from '../store/useUI.js'
import { useWrappedUI, openWrapped, openMonthStory, closeWrapped } from '../lib/wrapped-ui.js'
import { homeCardYear, wrappedYears, wrappedNow, withYear, notifyOn, yearReady } from '../lib/wrapped.js'
import { syncWrappedNotification, onWrappedNotificationOpen } from '../lib/wrapped-notify.js'
import { t } from '../lib/i18n.js'
import { Button } from './ui.jsx'
import Icon from './Icon.jsx'
import CardHead from './CardHead.jsx'
import { EmojiText } from './Glyph.jsx'
import LayerBoundary from './LayerBoundary.jsx'
import { lazyView } from './LazyView.jsx'

const Wrapped = lazyView(() => import('./Wrapped.jsx'))
// Not there to be fetched (no network): closed again, so the next tap tries again.
const notLoaded = () => { closeWrapped(); useUI.getState().toast(t('Could not load')) }

/** Home, from Dec 1 to Jan 31: "Your 2026 in openGym is ready", until it is opened or put away. */
export function WrappedHomeCard({ S }) {
  const update = useStore(s => s.update)
  const year = homeCardYear(S, wrappedNow())
  if (!year) return null
  return <div className="card wr-home" data-wrapped-home>
    <CardHead icon="party" eyebrow={t('Your year in openGym')} title={<EmojiText text={t('Your {0} in openGym is ready 🎉', String(year))} />}
      sub={t('Workouts, records and one very honest personality test. Tap to see your year.')}
      action={<button type="button" className="iconbtn wr-x" aria-label={t('Not now')} onClick={() => update(s => { s.wrapped = withYear(s, 'dismissed', year) })}><Icon name="xmark" /></button>} />
    {/* Tinted: the one filled button on Home is today's Start. */}
    <Button variant="tinted" icon="play" onClick={() => openWrapped(year)}>{t('Show me my year')}</Button>
  </div>
}

/**
 * Lives in App: shows the stories when a year is open, opens them from the December notification
 * or a #/…?wrapped=2026 link, and keeps the phone's one notification planned (lib/wrapped-notify.js).
 */
export function WrappedLayer({ ready }) {
  const year = useWrappedUI(s => s.year)
  const month = useWrappedUI(s => s.month)
  const S = useStore(s => s.S)
  const update = useStore(s => s.update)
  const loc = useLocation()
  const nav = useNavigate()
  const wants = notifyOn(S)
  // The workout that makes the year worth telling plans it too, not only the next start of the app.
  const count = S.workouts?.length || 0
  const enough = useMemo(() => yearReady(useStore.getState().S, wrappedNow().getFullYear()), [count]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!ready) return
    syncWrappedNotification(useStore.getState().S, update).catch(() => {})
  }, [ready, wants, enough]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => onWrappedNotificationOpen(y => openWrapped(y || homeCardYear(useStore.getState().S, wrappedNow()) || wrappedYears(useStore.getState().S)[0])), [])
  useEffect(() => {
    if (!ready) return
    const m = /[?&]wrapped=(\d{4})\b/.exec(loc.search || '')
    // Your month (v1.4.5): #/stats?month=2026-10.
    const mm = /[?&]month=(\d{4}-\d{2})\b/.exec(loc.search || '')
    if (!m && !mm) return
    if (m) openWrapped(Number(m[1])); else openMonthStory(mm[1])
    nav(loc.pathname, { replace: true })
  }, [ready, loc.search]) // eslint-disable-line react-hooks/exhaustive-deps
  if (!year && !month) return null
  return <LayerBoundary onFail={notLoaded}><Wrapped /></LayerBoundary>
}
