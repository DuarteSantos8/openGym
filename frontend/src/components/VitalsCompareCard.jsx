// Stats → Overview → Apple Watch vs OpenStrap (v1.4.8): the last seven days of sleep, resting heart
// rate, HRV and steps read from Apple Health by source. Apple Watch stays the primary series
// (vitals.days, the Daily form card); OpenStrap is stored beside it in vitals.secondary.days.
// Read on the phone only, never from the log or a server. Shown only once OpenStrap has data.
import { Fragment, useEffect, useState } from 'react'
import { t } from '../lib/i18n.js'
import { fmtNum, todayISO } from '../lib/format.ts'
import { MOBILE } from '../lib/mobile.js'
import { loadHealth, onHealthChange, healthCaps } from '../lib/health-sync.js'
import { vitalsReadable } from '../lib/health-caps.ts'
import { compareVitalsWeek } from '../lib/vitals.js'
import CardHead from './CardHead.jsx'

const DASH = '–'

export default function VitalsCompareCard() {
  const [h, setH] = useState(null)
  const [ok, setOk] = useState(false)
  useEffect(() => {
    if (!MOBILE) return
    let gone = false
    loadHealth().then(f => { if (!gone) setH(f) }).catch(() => {})
    healthCaps().then(c => { if (!gone) setOk(vitalsReadable(c)) }).catch(() => {})
    const off = onHealthChange(f => { if (!gone) setH(f) })
    return () => { gone = true; off() }
  }, [])
  if (!MOBILE || !h?.readVitals || !ok) return null
  const cmp = compareVitalsWeek(h.vitals, todayISO())
  if (!cmp) return null

  const hm = m => {
    if (m == null) return DASH
    const hh = Math.floor(m / 60), mm = Math.round(m % 60)
    return mm ? t('{0} h {1} min', fmtNum(hh), fmtNum(mm)) : t('{0} h', fmtNum(hh))
  }
  const num = v => (v == null ? DASH : fmtNum(v))
  const rows = [
    { k: 'sleepMin', label: () => t('Sleep'), fmt: hm },
    { k: 'rhr', label: () => t('Resting heart rate'), fmt: num },
    { k: 'hrv', label: () => (cmp.hrvKind === 'rmssd' ? t('HRV (RMSSD)') : t('HRV (SDNN)')), fmt: num },
    { k: 'steps', label: () => t('Steps'), fmt: num },
  ]
  const sides = [
    { side: 'watch', label: t('Apple Watch'), data: cmp.days.map(d => d.primary), avg: cmp.watch },
    { side: 'strap', label: t('OpenStrap'), data: cmp.days.map(d => d.secondary), avg: cmp.strap },
  ]

  return <div className="card vcc-card" data-vitals-compare>
    <CardHead icon="heart" eyebrow={t('Source comparison')} title={t('Apple Watch vs OpenStrap')}
      sub={t('Last seven days from Apple Health. Both sources stay separate, on this phone only.')} />
    <div className="vcc-wrap">
      <table className="vcc-table" aria-label={t('Apple Watch vs OpenStrap')}>
        <thead>
          <tr>
            <th scope="col">{t('Metric')}</th>
            {cmp.days.map(d => <th scope="col" key={d.d}>{d.d.slice(5)}</th>)}
            <th scope="col">{t('Avg')}</th>
          </tr>
        </thead>
        <tbody>
          {sides.map(({ side, label, data, avg }) => <Fragment key={side}>
            <tr className="vcc-sec"><th scope="colgroup" colSpan={cmp.days.length + 2}>{label}</th></tr>
            {rows.map(r => <tr key={side + r.k}>
              <th scope="row">{r.label()}</th>
              {data.map((day, i) => <td key={cmp.days[i].d} className={day[r.k] == null ? 'vcc-na' : undefined}>{r.fmt(day[r.k])}</td>)}
              <td className="vcc-avg">{r.fmt(avg[r.k])}</td>
            </tr>)}
          </Fragment>)}
        </tbody>
      </table>
    </div>
    <div className="small dim dfc-src">{t('Apple Watch is your primary source. OpenStrap is secondary and never merged into it.')}</div>
  </div>
}
