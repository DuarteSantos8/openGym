import { useState } from 'react'
import { t } from '../lib/i18n.js'
import { fmtClock, fmtNum } from '../lib/format.js'
import {
  RECOVERY_METRIC_KEYS, RECOVERY_METRIC_LABEL,
  isRecoveryMetricOn, withRecoveryMetric,
} from '../lib/recovery-sessions.js'
import {
  hasSessionSpecs, sessionPace, sessionSpeedText, sessionAvgSpeedKmh,
  sessionElevText, sessionCadenceVal, formatLapSec, packDisplayFromKg,
} from '../lib/health-metrics.js'
import Icon from './Icon.jsx'

const SOURCE_LINE = {
  hc: 'From Health Connect',
  ah: 'From Apple Health',
}

const MI = 1.609344
export const distText = (S, km) => (S?.unit === 'lb' ? t('{0} mi', fmtNum(Math.round(km / MI * 10) / 10)) : t('{0} km', fmtNum(Math.round(km * 10) / 10)))

/** Compact one-line summary for a selectable Health Connect / Apple Health session card. */
export const sessionPickSummary = (S, m) => [
  m.app || null,
  fmtClock(m.start),
  t('{0} min', m.min),
  isRecoveryMetricOn(S, 'km') && m.km > 0 ? distText(S, m.km) : null,
  isRecoveryMetricOn(S, 'steps') && m.steps > 0 ? t('{0} steps', fmtNum(m.steps)) : null,
  isRecoveryMetricOn(S, 'hr') && m.hr?.avg > 0 ? t('{0} bpm', fmtNum(m.hr.avg)) : null,
  isRecoveryMetricOn(S, 'kcal') && m.kcal > 0 ? t('{0} kcal', fmtNum(m.kcal)) : null,
  isRecoveryMetricOn(S, 'elev') && m.elev > 0 ? sessionElevText(m.elev, S?.unit) : null,
].filter(Boolean).join(' · ')

/** Recorded workout metrics card shared by RecoverySheet and ActivitySheet. */
export default function SessionSpecs({ S, spec, min, update, titleKey = 'Recovery details', packKg = 0 }) {
  const [editingMetrics, setEditingMetrics] = useState(false)
  if (!hasSessionSpecs(spec)) return null
  const pace = sessionPace(min, spec.km, S?.unit)
  const avgSpeed = sessionAvgSpeedKmh(spec, min)
  const speedText = sessionSpeedText(avgSpeed, S?.unit)
  const maxSpeedText = spec.speed?.max > (avgSpeed || 0) ? sessionSpeedText(spec.speed.max, S?.unit) : null
  const elevText = sessionElevText(spec.elev, S?.unit)
  const cadence = sessionCadenceVal(spec, min)
  const laps = Array.isArray(spec.laps) && spec.laps.length > 0 ? spec.laps : null
  const unit = S?.unit === 'lb' ? 'lb' : 'kg'
  const packVal = packDisplayFromKg(packKg || spec.packKg, unit)

  const available = []
  if (spec.km > 0) available.push({ k: 'km', label: t('Distance'), val: distText(S, spec.km) })
  if (pace) available.push({ k: 'pace', label: t('Pace'), val: pace })
  if (speedText) available.push({ k: 'speed', label: t('Avg speed'), val: speedText, sub: maxSpeedText ? `${t('Max')} ${maxSpeedText}` : null })
  if (spec.steps > 0) available.push({ k: 'steps', label: t('Steps'), val: fmtNum(spec.steps) })
  if (cadence) available.push({ k: 'cadence', label: t('Cadence'), val: t('{0} spm', fmtNum(cadence)) })
  if (spec.hr?.avg > 0) {
    const hrSub = [
      spec.hr.min > 0 && spec.hr.min < spec.hr.avg ? `${t('Min')} ${fmtNum(spec.hr.min)}` : null,
      spec.hr.max > spec.hr.avg ? `${t('Max')} ${fmtNum(spec.hr.max)}` : null,
    ].filter(Boolean).join(' · ')
    available.push({ k: 'hr', label: t('Heart rate'), val: t('{0} bpm', fmtNum(spec.hr.avg)), sub: hrSub || null })
  }
  if (spec.kcal > 0) available.push({ k: 'kcal', label: t('Calories'), val: t('{0} kcal', fmtNum(spec.kcal)) })
  if (elevText) available.push({ k: 'elev', label: t('Elevation'), val: elevText })
  if (spec.floors > 0) available.push({ k: 'floors', label: t('Floors'), val: fmtNum(spec.floors) })

  const cells = [
    ...(packVal > 0 ? [{ k: 'pack', label: t('Pack weight'), val: `${fmtNum(packVal)} ${unit}` }] : []),
    ...available.filter(c => isRecoveryMetricOn(S, c.k)),
  ]
  const showLaps = laps && isRecoveryMetricOn(S, 'laps')
  const head = [
    spec.app || null,
    SOURCE_LINE[spec.src] ? t(SOURCE_LINE[spec.src]) : null,
    spec.at > 0 ? `${t('Started')} ${fmtClock(spec.at)}` : null,
  ].filter(Boolean).join(' · ')
  if (!available.length && !laps && !head && !(packVal > 0)) return null

  const toggleMetric = key => {
    const nextOn = !isRecoveryMetricOn(S, key)
    update(s => { s.recoveryMetrics = withRecoveryMetric(s.recoveryMetrics, key, nextOn) })
  }

  return <div className="rec-specs">
    <div className="rec-specs-head">
      <div className="small muted">{head || t(titleKey)}</div>
      {(available.length > 0 || laps) && <button type="button" className={'rec-specs-btn' + (editingMetrics ? ' on' : '')}
        aria-expanded={editingMetrics} aria-label={t(titleKey)}
        onClick={() => setEditingMetrics(v => !v)}>
        <Icon name="gear" />
      </button>}
    </div>
    {editingMetrics && <div className="chips rec-metric-chips" role="group" aria-label={t(titleKey)}>
      {RECOVERY_METRIC_KEYS.map(k => {
        const on = isRecoveryMetricOn(S, k)
        return <button key={k} type="button" className={'chip nocap' + (on ? ' on' : '')}
          aria-pressed={on} onClick={() => toggleMetric(k)}>{t(RECOVERY_METRIC_LABEL[k])}</button>
      })}
    </div>}
    {cells.length > 0 && <div className="rec-specs-grid">
      {cells.map(c => <div className="rec-spec-cell" key={c.k}>
        <span className="rec-spec-k">{c.label}</span>
        <b>{c.val}</b>
        {c.sub && <span className="rec-spec-s">{c.sub}</span>}
      </div>)}
    </div>}
    {showLaps && <div className="rec-laps">
      <div className="rec-spec-k" style={{ marginBottom: 4 }}>{t('Splits')}</div>
      <div className="rec-laps-list">
        {laps.map((lap, i) => <span className="rec-lap" key={i}>
          #{i + 1} {formatLapSec(lap.sec)}{lap.km > 0 ? ` · ${distText(S, lap.km)}` : ''}
        </span>)}
      </div>
    </div>}
  </div>
}
