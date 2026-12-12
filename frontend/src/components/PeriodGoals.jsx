// Stats: your own goals for a month or a year (R3), next to the weekly cardio goals. Each goal is
// a number you set, its progress in the month or year you are in, and nothing more: no verdict and
// no colour for being ahead or behind, and nothing filled in for you. The goals and the sums are
// lib/period-goals.js; distance shows in km or mi (m or yd for a swim) and load in kg or lb, as the
// profile says.
import { useState } from 'react'
import { useStore } from '../store/useStore.js'
import { useUI } from '../store/useUI.js'
import { t } from '../lib/i18n.js'
import { fmtNum } from '../lib/format.js'
import { LB_KG } from '../lib/units.js'
import { KIND_LABEL, KIND_ICON, shownUnit, toShown, fromShown } from '../lib/cardio-goals.js'
import {
  PERIODS, METRICS, PERIOD_GOALS_MAX, TARGET_MAX, kindsFor, scopesFor, periodGoalsOf, withPeriodGoal, newPeriodGoalId, periodOf, periodTotals, goalDone,
} from '../lib/period-goals.js'
import Icon from './Icon.jsx'
import { Button, Row, Section, Segmented, Stepper } from './ui.jsx'

const METRIC_LABEL = { workouts: 'Workouts', duration: 'Time', distance: 'Distance', volume: 'Volume' }
// With an activity: its sessions, its minutes, its distance.
const KIND_METRIC = { workouts: 'Sessions', duration: 'Time', distance: 'Distance' }
const METRIC_ICON = { workouts: 'calendar', duration: 'timer', volume: 'dumbbell' }
const PERIOD_LABEL = { month: 'Every month', year: 'Every year' }
const PERIOD_NOW = { month: 'This month', year: 'This year' }

// The all-activity scope names no activity of its own: it counts all of them.
const nameOf = g => (g.scope ? `${t('All activity')} · ${t(KIND_METRIC[g.metric])}` : g.kind ? `${t(KIND_LABEL[g.kind])} · ${t(KIND_METRIC[g.metric])}` : t(g.metric === 'duration' ? 'Training time' : METRIC_LABEL[g.metric]))
const iconOf = g => (g.scope ? 'sparkles' : g.kind ? KIND_ICON[g.kind] : METRIC_ICON[g.metric])

/** How a goal's numbers show: the unit, stored to shown and back, the stepper's step. */
function shownOf(S, g) {
  if (g.metric === 'duration') return { u: 'h', show: v => Math.round(v / 6) / 10, back: v => Math.round(v * 60), step: 1, decimal: true }
  if (g.metric === 'distance') {
    const u = shownUnit({ kind: g.kind, unit: 'km' }, S)
    const metres = u === 'm' || u === 'yd'
    return { u, show: v => toShown(v, u), back: v => fromShown(v, u), step: metres ? 1000 : 10, decimal: !metres }
  }
  if (g.metric === 'volume') {
    const lb = S?.unit === 'lb'
    return { u: lb ? 'lb' : 'kg', show: v => Math.round(lb ? v / LB_KG : v), back: v => Math.round(lb ? v * LB_KG : v), step: 1000 }
  }
  return { u: 'n', show: v => Math.round(v), back: v => Math.round(v), step: 1 }
}
const amountText = (v, u) => (u === 'h' ? t('{0} h', fmtNum(v)) : u === 'n' ? fmtNum(v) : `${fmtNum(v)} ${u}`)

function GoalEditor({ S, goals, edit, setEdit, update }) {
  const { id, period, metric, kind, scope, val } = edit
  const sh = shownOf(S, { metric, kind })
  // Another period, metric, activity or scope: the number that goal already has, else none.
  const pick = change => {
    const next = { ...edit, ...change }
    const kinds = kindsFor(next.metric)
    if (!kinds.length) next.kind = null
    else if (next.metric === 'distance' && !kinds.includes(next.kind)) next.kind = 'run'
    else if (next.kind && !kinds.includes(next.kind)) next.kind = null
    // The all-activity scope is opt-in and names no activity: only the sessions and the time take it.
    if (next.scope && !scopesFor(next.metric).includes(next.scope)) next.scope = null
    if (next.scope) next.kind = null
    next.kind = next.kind || null
    next.scope = next.scope || null
    const had = goals.find(g => g.period === next.period && g.metric === next.metric && (g.kind || null) === next.kind && (g.scope || null) === next.scope)
    next.val = had ? shownOf(S, had).show(had.target) : (next.metric === edit.metric && (next.kind || null) === (edit.kind || null) && (next.scope || null) === (edit.scope || null) ? edit.val : 0)
    setEdit(next)
  }
  const ok = val > 0
  const commit = () => {
    if (!ok) return
    const goal = { period, metric, ...(kind ? { kind } : {}), ...(scope ? { scope } : {}), target: sh.back(val) }
    // One goal per period, metric, activity and scope: saving over another one replaces it.
    const other = goals.find(g => g.id !== id && g.period === period && g.metric === metric && (g.kind || null) === (kind || null) && (g.scope || null) === (scope || null))
    update(s => {
      let m = s.periodGoals
      if (other) m = withPeriodGoal(m, other.id, null)
      s.periodGoals = withPeriodGoal(m, id || newPeriodGoalId(), goal)
    })
    setEdit(null)
  }
  const remove = () => { update(s => { s.periodGoals = withPeriodGoal(s.periodGoals, id, null) }); setEdit(null) }
  const kinds = kindsFor(metric)
  const scopes = scopesFor(metric)
  return <div data-period-goal-edit>
    <h3>{id ? nameOf(goals.find(g => g.id === id) || edit) : t('Add a goal')}</h3>
    <Segmented value={period} onChange={p => pick({ period: p })} options={PERIODS.map(p => ({ value: p, label: t(PERIOD_LABEL[p]) }))} />
    <div style={{ height: 12 }} />
    <Segmented value={metric} onChange={m => pick({ metric: m })} options={METRICS.map(m => ({ value: m, label: t(METRIC_LABEL[m]) }))} />
    {kinds.length > 0 && <>
      <div className="small muted" style={{ margin: '12px 0 6px' }}>{t('Activity')}</div>
      <div className="chips rec-kinds" role="radiogroup" aria-label={t('Activity')} style={{ margin: '0 0 4px', flexWrap: 'wrap' }}>
        {scopes.length > 0 && <button type="button" role="radio" aria-checked={scope === 'all-activity'} data-scope="all-activity" className={'chip nocap ichip' + (scope === 'all-activity' ? ' on' : '')}
          onClick={() => pick({ scope: 'all-activity', kind: null })}><Icon name="sparkles" />{t('All activity')}</button>}
        {metric !== 'distance' && <button type="button" role="radio" aria-checked={!kind && !scope} data-kind="" className={'chip nocap ichip' + (!kind && !scope ? ' on' : '')}
          onClick={() => pick({ kind: null, scope: null })}><Icon name={METRIC_ICON[metric]} />{t('All training')}</button>}
        {kinds.map(k => <button key={k} type="button" role="radio" aria-checked={kind === k} data-kind={k}
          className={'chip nocap ichip' + (kind === k ? ' on' : '')} onClick={() => pick({ kind: k, scope: null })}>
          <Icon name={KIND_ICON[k]} />{t(KIND_LABEL[k])}</button>)}
      </div>
      {scope && <div className="small muted" style={{ margin: '0 0 4px' }}>{t('Counts workouts and activities together.')}</div>}
    </>}
    <div style={{ height: 12 }} />
    <Stepper label={t('Goal')} value={val} min={0} max={sh.show(TARGET_MAX[metric])} step={sh.step} decimal={!!sh.decimal}
      unit={sh.u === 'n' ? t(kind ? 'Sessions' : 'Workouts') : sh.u} ariaLabel={t('Goal')} onChange={v => setEdit({ ...edit, val: v })} />
    <div style={{ height: 16 }} />
    <Button variant="primary" icon="check" onClick={commit} disabled={!ok}>{id ? t('Save') : t('Add')}</Button>
    {id && <><div style={{ height: 8 }} /><Button variant="ghost" icon="trash" onClick={remove}>{t('Remove goal')}</Button></>}
    <div style={{ height: 8 }} />
    <Button variant="ghost" onClick={() => setEdit(null)}>{t('Cancel')}</Button>
  </div>
}

export function PeriodGoalSheet() {
  const S = useStore(s => s.S)
  const update = useStore(s => s.update)
  const goals = periodGoalsOf(S)
  const [edit, setEdit] = useState(null)
  if (edit) return <GoalEditor S={S} goals={goals} edit={edit} setEdit={setEdit} update={update} />
  return <div data-period-goals-sheet>
    <h3>{t('Month and year goals')}</h3>
    <p className="small muted" style={{ marginTop: 0 }}>{t('Your own number for a month or a year: workouts, time, distance or volume. It starts again with each new month or year.')}</p>
    {goals.length > 0 && <Section>{goals.map(g => {
      const sh = shownOf(S, g)
      return <Row key={g.id} icon={iconOf(g)} title={nameOf(g)} subtitle={g.scope ? `${t('Workouts and activities')} · ${t(PERIOD_LABEL[g.period])}` : t(PERIOD_LABEL[g.period])} value={amountText(sh.show(g.target), sh.u)}
        accessory="chevron" onClick={() => setEdit({ id: g.id, period: g.period, metric: g.metric, kind: g.kind || null, scope: g.scope || null, val: sh.show(g.target) })} />
    })}</Section>}
    {goals.length < PERIOD_GOALS_MAX && <Button icon="plus" onClick={() => setEdit({ id: null, period: 'month', metric: 'workouts', kind: null, scope: null, val: 0 })}>{t('Add a goal')}</Button>}
    <div style={{ height: 12 }} />
  </div>
}
const goalSheet = () => useUI.getState().openSheet(() => <PeriodGoalSheet />)

export default function PeriodGoalsCard({ S, now = Date.now() }) {
  const goals = periodGoalsOf(S)
  return <div className="card period-goals" data-period-goals>
    <div className="row between" style={{ alignItems: 'flex-start' }}>
      <h2 style={{ margin: 0 }}>{t('Month and year goals')}</h2>
      <Button size="sm" icon={goals.length ? 'target' : 'plus'} onClick={goalSheet}>{goals.length ? t('Goals') : t('Add a goal')}</Button>
    </div>
    {PERIODS.map(period => {
      const mine = goals.filter(g => g.period === period)
      if (!mine.length) return null
      // One pass over the history per period, whatever the number of goals in it.
      const { start, end } = periodOf(period, now)
      const totals = periodTotals(S, start, end)
      return <div key={period} data-period={period}>
        <div className="small muted period-goals-h">{t(PERIOD_NOW[period])}</div>
        <ul className="cardio-goals">{mine.map(g => {
          const sh = shownOf(S, g)
          const done = goalDone(totals, g)
          const v = sh.show(done), gv = sh.show(g.target)
          const name = nameOf(g)
          return <li key={g.id} className="cardio-goal-row" data-goal={g.id} data-scope={g.scope || undefined}>
            <Icon name={iconOf(g)} />
            <span className="cg-name">{name}</span>
            <span className="cg-num">{t('{0} of {1}', fmtNum(v), amountText(gv, sh.u))}</span>
            <span className="pbar" role="progressbar" aria-label={name} aria-valuemin={0} aria-valuemax={gv} aria-valuenow={Math.min(v, gv)}>
              <i style={{ '--p': Math.min(1, done / g.target) }} />
            </span>
          </li>
        })}</ul>
      </div>
    })}
  </div>
}
