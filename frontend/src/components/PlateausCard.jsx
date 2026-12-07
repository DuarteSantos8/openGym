// The plateau view (O13, lib/plateaus.js) on Stats: every lift that missed its target at the same
// weight for three sessions or more, the way the next session already sees it. A row opens the
// lift's history; with the Coach available, a button asks it what to change. Hidden when empty.
import { useMemo } from 'react'
import { useNavigate } from 'react-router-dom'
import CardHead from './CardHead.jsx'
import Icon from './Icon.jsx'
import { Row } from './ui.jsx'
import { plateausOf } from '../lib/plateaus.js'
import { useCoachGate } from '../lib/use-coach-gate.js'
import { exUnitOf, shownWeight } from '../lib/ex-unit.js'
import { fmtWeight, exerciseNameText } from '../lib/format.js'
import { EXIDX, allExercises } from '../lib/exercises.js'
import { t, tn, exerciseNameFor } from '../lib/i18n.js'
import { nameIn } from '../lib/a11y-name.js'
import { exerciseHistorySheet } from '../sheets.jsx'

export function PlateausCard({ S }) {
  const nav = useNavigate()
  const { ok: coach } = useCoachGate()
  const list = useMemo(() => plateausOf(S), [S])
  if (!list.length) return null
  const custom = id => allExercises(S).find(e => e.id === id)
  return <section className="card" data-plateaus aria-label={t('Stalled lifts')}>
    <CardHead icon="flag" title={t('Stalled lifts')} sub={t('Missed the target at the same weight for three sessions or more in a row.')} />
    {list.map(p => {
      const ex = EXIDX[p.id] || custom(p.id) || { id: p.id }
      const name = exerciseNameFor(ex)
      const sub = [
        tn('{0} missed session', '{0} missed sessions', p.stalls),
        p.weight > 0 ? fmtWeight(shownWeight(S, p.id, p.weight), exUnitOf(S, p.id)) : null,
        p.routine,
      ].filter(Boolean).join(' · ')
      return <div key={(p.rid || '') + '|' + p.id} className="row" data-plateau style={{ alignItems: 'center', gap: 8 }}>
        <div className="grow" style={{ minWidth: 0 }}><Row title={name} subtitle={sub} accessory="chevron" onClick={() => exerciseHistorySheet(p.id)} /></div>
        {coach && <button type="button" className="iconbtn" data-plateau-coach aria-label={nameIn(name, t('Ask your Coach'))}
          onClick={() => nav('/coach', { state: { coachStarter: t('My {0} has stalled. What should I change?', exerciseNameText(ex)) } })}>
          <Icon name="sparkles" /></button>}
      </div>
    })}
  </section>
}
