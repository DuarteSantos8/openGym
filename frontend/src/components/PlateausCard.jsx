// The plateau view (O13, lib/plateaus.js) on Stats: every lift that missed its target at the same
// weight for three sessions or more, the way the next session already sees it. A row opens the
// lift's history. Below them, a lift
// whose logged effort rose at the same weight and reps (R1, effortCreepOf): only lifters who rate
// their sets ever see one. Hidden when both lists are empty.
import { useMemo } from 'react'
import CardHead from './CardHead.jsx'
import { Row } from './ui.jsx'
import { plateausOf, effortCreepOf } from '../lib/plateaus.js'
import { displayScale, scaleName, toScale } from '../lib/effort.js'
import { exUnitOf, shownWeight } from '../lib/ex-unit.js'
import { fmtWeight, fmtNum } from '../lib/format.js'
import { EXIDX, allExercises } from '../lib/exercises.js'
import { t, tn, exerciseNameFor } from '../lib/i18n.js'
import { exerciseHistorySheet } from '../sheets.jsx'

export function PlateausCard({ S }) {
  const list = useMemo(() => plateausOf(S), [S])
  const creep = useMemo(() => effortCreepOf(S), [S])
  if (!list.length && !creep.length) return null
  const custom = id => allExercises(S).find(e => e.id === id)
  const exOf = id => EXIDX[id] || custom(id) || { id }
  const weightOf = p => (p.weight > 0 ? fmtWeight(shownWeight(S, p.id, p.weight), exUnitOf(S, p.id)) : null)
  const kind = creep.length ? displayScale(S) : 'rir'
  const sub = list.length
    ? t('Missed the target at the same weight for three sessions or more in a row.')
    : t('The same weight and reps felt harder three sessions in a row.')
  return <section className="card" data-plateaus aria-label={t('Stalled lifts')}>
    <CardHead icon="flag" title={t('Stalled lifts')} sub={sub} />
    {list.map(p => {
      const ex = exOf(p.id)
      const name = exerciseNameFor(ex)
      const sub = [
        tn('{0} missed session', '{0} missed sessions', p.stalls),
        weightOf(p),
        p.routine,
      ].filter(Boolean).join(' · ')
      return <div key={(p.rid || '') + '|' + p.id} className="row" data-plateau style={{ alignItems: 'center', gap: 8 }}>
        <div className="grow" style={{ minWidth: 0 }}><Row title={name} subtitle={sub} accessory="chevron" onClick={() => exerciseHistorySheet(p.id)} /></div>
      </div>
    })}
    {creep.map(p => {
      const effort = scaleName(kind) + ' ' + p.rirs.map(r => fmtNum(toScale(kind, r))).join(' → ')
      const w = weightOf(p)
      const sub = [
        t('Getting harder at the same weight: {0}', effort),
        w ? t('{0} × {1}', w, p.reps) : tn('{0} rep', '{0} reps', p.reps),
        p.routine,
      ].filter(Boolean).join(' · ')
      return <div key={'creep|' + (p.rid || '') + '|' + p.id} className="row" data-effort-creep style={{ alignItems: 'center', gap: 8 }}>
        <div className="grow" style={{ minWidth: 0 }}><Row title={exerciseNameFor(exOf(p.id))} subtitle={sub} accessory="chevron" onClick={() => exerciseHistorySheet(p.id)} /></div>
      </div>
    })}
  </section>
}
