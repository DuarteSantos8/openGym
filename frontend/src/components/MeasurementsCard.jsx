// Body measurements on Home (tatito786891 on Discord): the measurements you chose to track
// (Stats → Body measurements → Choose measurements), each with its last reading and a small line
// of how it went. Up to four, the ones with readings, in the order the measurement screen lists
// them. Nothing logged yet: the card draws nothing, so Home and Customize treat it as empty.
// A tap on the card opens the measurement screen; Log opens the same check-in sheet it has.
import { useNavigate } from 'react-router-dom'
import {
  BP_KEY, enabledMeasurementFields, measurementSeries, measurementUnit, measurementUnitLabel, lengthUnitOf,
  bpOf, bpText,
} from '../lib/measurements.js'
import { fmtNum, fmtDate } from '../lib/format.ts'
import { t } from '../lib/i18n.js'
import LineChart from './LineChart.jsx'
import CardHead from './CardHead.jsx'
import { Button } from './ui.jsx'

export const HOME_MEASUREMENTS_MAX = 4
// The measurement screen is loaded only when opened (App.jsx); its check-in sheet comes with it.
const logSheet = () => import('../views/Measurements.jsx').then(m => m.measurementLogSheet())

/**
 * The tiles the card draws: [{ key, label, unit, points, last, text }], at most `max`. Blood
 * pressure is one tile (systolic over diastolic, the line is the systolic), as on the screen.
 */
export function homeMeasurements(S, max = HOME_MEASUREMENTS_MAX) {
  const out = []
  let bpDone = false
  for (const f of enabledMeasurementFields(S)) {
    if (out.length >= max) break
    if (f.key === 'bpSys' || f.key === 'bpDia') {
      if (bpDone) continue
      bpDone = true
      const points = measurementSeries(S, 'bpSys')
      const last = points.at(-1)
      const bp = last && bpOf((S.measurements || []).find(e => e.d === last.d))
      if (last && bp) out.push({ key: BP_KEY, label: 'Blood pressure', unit: 'mmHg', points, last, text: bpText(bp) })
      continue
    }
    const points = measurementSeries(S, f.key)
    const last = points.at(-1)
    if (!last) continue
    out.push({ key: f.key, label: f.label, custom: !!f.custom, unit: measurementUnitLabel(measurementUnit(lengthUnitOf(S), f)), points, last, text: fmtNum(last.y) })
  }
  return out
}

export function MeasurementsCard({ S }) {
  const nav = useNavigate()
  const tiles = homeMeasurements(S)
  if (!tiles.length) return null
  // The newest day any of them was measured, under the title.
  const newest = tiles.map(x => x.last.d).sort().at(-1)
  return <div className="card tap-host measure-home">
    <CardHead icon="ruler" tint="var(--teal)" title={t('Body measurements')} sub={fmtDate(newest, true)}
      open={{ onClick: () => nav('/measurements') }}
      action={<Button size="sm" icon="plus" onClick={logSheet}>{t('Log')}</Button>} />
    <div className="measure-home-grid">
      {tiles.map(x => {
        // A custom field's name is the person's own; a built-in's goes through t().
        const name = x.custom ? x.label : t(x.label)
        return <div className="measure-home-tile" key={x.key} data-measure={x.key}>
          <div className="measure-home-name">{name}</div>
          <div className="measure-home-val">{x.text}{x.unit && <span> {x.unit}</span>}</div>
          {x.points.length > 1 && <div className="chart measure-home-spark">
            <LineChart points={x.points.slice(-30)} h={80} axes={false} unit={x.unit} color="var(--teal)" ariaLabel={name} />
          </div>}
        </div>
      })}
    </div>
  </div>
}
