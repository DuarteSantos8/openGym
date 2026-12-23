// The ways into Your year (components/Wrapped.jsx), kept small because they sit in the main bundle:
// Home's card in December and January, the row in Stats for any year with workouts (Stats.jsx, its
// list of pages), the December
// notification on the phones, and #/stats?wrapped=2026. The stories themselves load on first open.
import { Suspense, lazy, useEffect } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import { useStore } from '../store/useStore.js'
import { useWrappedUI, openWrapped, openMonthStory } from '../lib/wrapped-ui.js'
import { homeCardYear, wrappedYears, wrappedNow, withYear, notifyOn, hasWrappedYear } from '../lib/wrapped.js'
import { isOn } from '../lib/modules.js'
import { syncWrappedNotification, onWrappedNotificationOpen } from '../lib/wrapped-notify.js'
import { t } from '../lib/i18n.js'
import { Button } from './ui.jsx'
import Icon from './Icon.jsx'
import CardHead from './CardHead.jsx'
import { EmojiText } from './Glyph.jsx'

const Wrapped = lazy(() => import('./Wrapped.jsx'))

/** Home, from Dec 1 to Jan 31: "Your 2026 in openGym is ready", until it is opened or put away. */
export function WrappedHomeCard({ S }) {
  const update = useStore(s => s.update)
  const year = homeCardYear(S, wrappedNow())
  if (!year) return null
  return <div className="card wr-home" data-wrapped-home>
    <CardHead icon="sparkles" eyebrow={t('Your year in openGym')} title={<EmojiText text={t('Your {0} in openGym is ready 🎉', String(year))} />}
      sub={t('Workouts, records and one very honest personality test. Tap to see your year.')}
      action={<button type="button" className="iconbtn wr-x" aria-label={t('Not now')} onClick={() => update(s => { s.wrapped = withYear(s, 'dismissed', year) })}><Icon name="xmark" /></button>} />
    <Button variant="primary" icon="sparkles" onClick={() => openWrapped(year)}>{t('Show me my year')}</Button>
  </div>
}

/**
 * Lives in App (mounted whether or not the Motivation module is on): shows the stories when a
 * year is open, opens them from the December notification or a #/…?wrapped=2026 link, and keeps
 * the phone's one notification planned (lib/wrapped-notify.js). With the module off it renders
 * nothing, but it still runs the sync so a plan made while it was on is taken back.
 */
export function WrappedLayer({ ready }) {
  const year = useWrappedUI(s => s.year)
  const month = useWrappedUI(s => s.month)
  const S = useStore(s => s.S)
  const update = useStore(s => s.update)
  const loc = useLocation()
  const nav = useNavigate()
  const on = isOn(S, 'motivation')
  const wants = notifyOn(S)
  const hasCurrent = hasWrappedYear(S, wrappedNow().getFullYear())
  useEffect(() => {
    if (!ready) return
    syncWrappedNotification(update).catch(() => {})
  }, [ready, wants, hasCurrent]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => onWrappedNotificationOpen(y => {
    const state = useStore.getState().S
    if (!isOn(state, 'motivation')) return
    if (y != null) {
      if (hasWrappedYear(state, y)) openWrapped(y)
      return
    }
    const fallback = homeCardYear(state, wrappedNow()) ?? wrappedYears(state)[0]
    if (fallback != null) openWrapped(fallback)
  }), [])
  useEffect(() => {
    if (!ready || !on) return
    const m = /[?&]wrapped=(\d{4})\b/.exec(loc.search || '')
    // Your month (v1.4.5): #/stats?month=2026-10.
    const mm = /[?&]month=(\d{4}-\d{2})\b/.exec(loc.search || '')
    if (!m && !mm) return
    if (m) {
      const y = Number(m[1])
      if (hasWrappedYear(useStore.getState().S, y)) openWrapped(y)
    } else openMonthStory(mm[1])
    nav(loc.pathname, { replace: true })
  }, [ready, on, loc.search]) // eslint-disable-line react-hooks/exhaustive-deps
  if (!on || (!year && !month)) return null
  return <Suspense fallback={null}><Wrapped /></Suspense>
}
