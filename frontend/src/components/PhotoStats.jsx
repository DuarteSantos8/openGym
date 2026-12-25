// The body weight and body fat of a photo's day beside it, and the button that hides them (#2015,
// lib/photo-stats.ts). On the screen only: a picture that is shared keeps just its dates.
import { useState } from 'react'
import { useStore } from '../store/useStore.js'
import { t } from '../lib/i18n.js'
import { fmtNum } from '../lib/format.ts'
import { photoStatsOf, photoStatsShown, setPhotoStatsShown } from '../lib/photo-stats.ts'
import Icon from './Icon.jsx'

/** `lines(d, short)`: what day `d` recorded, a line each (`short`: the body fat as its % alone); `toggle`: the button, null when no day of `days` has any. */
export function usePhotoStats(days) {
  const bodyweight = useStore(s => s.S.bodyweight)
  const measurements = useStore(s => s.S.measurements)
  const unit = useStore(s => s.S.unit)
  const [shown, setShown] = useState(photoStatsShown)
  const read = (d, short = false) => {
    const { weight, fat } = photoStatsOf({ bodyweight, measurements }, d)
    return [weight != null && `${fmtNum(weight)} ${unit}`, fat != null && `${short ? '' : t('Body fat') + ' '}${fmtNum(fat)}%`].filter(Boolean)
  }
  const toggle = days.some(d => read(d).length) ? <button type="button" className={'iconbtn pp-stats-btn' + (shown ? ' on' : '')} aria-pressed={shown}
    aria-label={t('Weight and body fat')} title={t('Weight and body fat')}
    onClick={() => { setPhotoStatsShown(!shown); setShown(!shown) }}><Icon name="scale" /></button> : null
  return { lines: (d, short) => (shown ? read(d, short) : []), toggle }
}

/** A photo's date in the comparison, with the day's values under it. */
export function DatePill({ date, lines = [], className = '' }) {
  return <span className={'pp-pill' + (lines.length ? ' pp-pill-more' : '') + (className ? ' ' + className : '')}>
    {date}{lines.map(l => <span key={l} className="pp-stat">{l}</span>)}
  </span>
}
