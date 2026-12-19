// The body weight and body fat of a progress photo's day, beside the photo (#2015,
// lib/photo-stats.js): a pill over the full-size view, a second line under the date in Compare.
// Nothing shows for a day that recorded neither. Only on screen: the comparison picture that can
// be shared (lib/compare-image.js) keeps just the dates, since a weight is not something to send
// along by accident.
import { useStore } from '../store/useStore.js'
import { fmtNum } from '../lib/format.ts'
import { t } from '../lib/i18n.js'
import { photoStats, photoStatParts } from '../lib/photo-stats.js'

/** The day's values as one line, "82.4 kg · Body fat 18.3%", or '' when there are none. */
export function usePhotoStatsLine(d) {
  const bodyweight = useStore(s => s.S.bodyweight)
  const measurements = useStore(s => s.S.measurements)
  const unit = useStore(s => s.S.unit)
  return photoStatParts(photoStats({ bodyweight, measurements }, d), unit, fmtNum, t('Body fat')).join(' · ')
}

/** The pill over a photo seen full size. */
export function PhotoStatsPill({ d }) {
  const line = usePhotoStatsLine(d)
  return line ? <span className="pp-pill pp-stats">{line}</span> : null
}

/** The date pill of a photo in Compare, with the day's values under it. */
export function DatePill({ d, label, className = '' }) {
  const line = usePhotoStatsLine(d)
  return <span className={'pp-pill ' + className}>{label}{line && <><br /><span className="pp-stats-l">{line}</span></>}</span>
}
