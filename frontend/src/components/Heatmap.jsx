import { useEffect, useRef, useState } from 'react'
import { fmtVol, isoOf, todayISO, MONTHS, weekStartOf, weekDayOffset } from '../lib/format.ts'
import { workoutDay, workoutDuration, sessionVolume } from '../lib/history.ts'
import { t, tn } from '../lib/i18n.js'
import { tappable } from '../lib/use-sheet-keyboard.js'
import { Segmented } from './ui.jsx'
import { dayNoteOf, dayNoteLine } from '../lib/day-notes.js'
import { activitiesOf, dayActivities } from '../lib/activities.js'
import { distText } from './ActivitySheet.jsx'

const normalizeMetric = value => value === 'vol' ? 'vol' : 'time'

// GitHub-style activity heatmap, shaded by the selected time or volume metric per day.
// With `counts` ({ 'YYYY-MM-DD': n }) it draws those instead, with no Time/Volume switch: the
// progress-photo gallery's chart of the days that have photos (#949). `legend` is then the
// [fewer, more] words at the ends of the scale and `countLabel(n)` a day's tooltip.
export default function Heatmap({ S, onDay, metric: selectedMetric, onMetricChange, counts, legend, countLabel }) {
  const wrapRef = useRef(null)
  const [localMetric, setLocalMetric] = useState(() => normalizeMetric(selectedMetric ?? S?.heatmapMetric))
  // Scrolled to today on the next frame, not inside the mount: reading scrollWidth there forced a
  // layout while the rest of Stats was still mounting (review 1.4.6).
  useEffect(() => {
    const id = requestAnimationFrame(() => { if (wrapRef.current) wrapRef.current.scrollLeft = wrapRef.current.scrollWidth })
    return () => cancelAnimationFrame(id)
  }, [])

  const metric = normalizeMetric(selectedMetric ?? localMetric)
  const metricValue = counts ? 'n' : metric === 'vol' ? 'vol' : 'min'
  const changeMetric = value => {
    const next = normalizeMetric(value)
    if (selectedMetric == null) setLocalMetric(next)
    onMetricChange?.(next)
  }

  const agg = {}
  if (counts) {
    for (const [day, n] of Object.entries(counts)) if (n > 0) agg[day] = { n }
  } else (S.workouts || []).forEach(w => {
    const day = workoutDay(w)
    if (!day) return
    const a = agg[day] = agg[day] || { n: 0, vol: 0, min: 0 }
    a.n++
    // Recounted from the sets (sessionVolume), so units, per-side and the warm-up switch apply.
    a.vol += sessionVolume(w, S)
    a.min += Math.max(0, Math.round(workoutDuration(w) / 60000))
  })
  // A match, a run or a climbing night (lib/activities.js, #1942) is a day you trained: its
  // minutes count by time, and by volume it shows as active with none, the lightest shade.
  if (!counts) for (const act of activitiesOf(S)) {
    const a = agg[act.d] = agg[act.d] || { n: 0, vol: 0, min: 0 }
    a.min += act.min || 0
    a.act = (a.act || 0) + 1
  }
  const values = Object.values(agg).map(a => a[metricValue]).filter(v => v > 0).sort((a, b) => a - b)
  const q = p => (values.length ? values[Math.min(values.length - 1, Math.floor(p * values.length))] : 0)
  const t1 = q(0.25), t2 = q(0.5), t3 = q(0.75)
  const level = a => !a ? 0 : !a[metricValue] ? 1 : a[metricValue] >= t3 ? 4 : a[metricValue] >= t2 ? 3 : a[metricValue] >= t1 ? 2 : 1

  // A day's tooltip: its workouts (time and volume), then its activities by name.
  const dayTitle = (a, key) => [
    ...(a.n ? [tn('{0} workout', '{0} workouts', a.n), t('{0} min', a.min - (a.act ? dayActivities(S, key, t).min : 0)), fmtVol(a.vol, S.unit)] : []),
    ...(a.act ? [dayActivities(S, key, t, km => distText(S, km)).line] : []),
  ].join(' · ')

  const today = new Date(); today.setHours(12, 0, 0, 0)
  const ws = weekStartOf(S)
  const end = new Date(today); end.setDate(today.getDate() - weekDayOffset(today.getDay(), ws))
  const start = new Date(end); start.setDate(end.getDate() - 52 * 7)

  const dayLabels = Array(7).fill(null)
  dayLabels[weekDayOffset(1, ws)] = 'Mon'
  dayLabels[weekDayOffset(3, ws)] = 'Wed'
  dayLabels[weekDayOffset(5, ws)] = 'Fri'

  const months = [], cols = []
  let lastMonth = -1
  for (let wk = 0; wk <= 52; wk++) {
    const colStart = new Date(start); colStart.setDate(start.getDate() + wk * 7)
    const mo = colStart.getMonth()
    const showM = mo !== lastMonth && colStart.getDate() <= 7 && wk < 51
    months.push(<span key={wk}>{showM ? t(MONTHS[mo]) : ''}</span>)
    if (colStart.getDate() <= 7) lastMonth = mo
    const cells = []
    for (let d = 0; d < 7; d++) {
      const day = new Date(colStart); day.setDate(colStart.getDate() + d)
      const key = isoOf(day)
      const a = agg[key]
      // A day off with a note (#261): outlined, its note in the tooltip, and tappable like a
      // trained day so the note can be read (and changed) on a phone too.
      const note = !counts && !a && dayNoteOf(S, key)
      const cls = 'hm-c l' + level(a) + (note ? ' noted' : '') + (key === todayISO() ? ' today' : '') + (day > today ? ' future' : '')
      cells.push(<div key={d} className={cls}
        title={key + (a && counts ? ` · ${countLabel ? countLabel(a.n) : a.n}` : a ? ` · ${dayTitle(a, key)}` : note ? ` · ${dayNoteLine(note, t)}` : '')}
        {...tappable(a || note ? () => onDay?.(key) : undefined)} />)
    }
    cols.push(<div key={wk} className="hm-col">{cells}</div>)
  }

  const [less, more] = counts ? (legend || ['', '']) : [t(metric === 'vol' ? 'Less volume' : 'Less time'), t(metric === 'vol' ? 'More volume' : 'More time')]
  return <>
    {!counts && <Segmented value={metric} onChange={changeMetric}
      options={[{ value: 'time', label: t('Time') }, { value: 'vol', label: t('Volume') }]} />}
    <div className="hm-wrap" ref={wrapRef}>
      <div className="hm-months" style={{ marginInlineStart: 30 }}>{months}</div>
      <div className="hm-body">
        <div className="hm-days">{dayLabels.map((lbl, i) => <span key={i}>{lbl ? t(lbl) : ''}</span>)}</div>
        <div className="hm-grid">{cols}</div>
      </div>
    </div>
    <div className="hm-legend">{less} <div className="hm-c l0" /><div className="hm-c l1" /><div className="hm-c l2" /><div className="hm-c l3" /><div className="hm-c l4" /> {more}</div>
  </>
}
