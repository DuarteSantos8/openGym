// Ranks after a workout (the finish summary, docs/SOCIAL.md): the overall rank and each lift and
// muscle this workout trained, with a bar that fills toward the next tier, from where it stood
// before the workout to where it stands now. A new tier is called out. Only with Friends and
// ranks on (lib/social-api.js socialTab); worked out on the device (lib/rank-change.js).
import { useEffect, useState } from 'react'
import { t, exerciseNameFor } from '../lib/i18n.js'
import { exOr } from '../lib/exercises.js'
import { MUSCLE_NAME } from '../lib/muscles.js'
import { tierName, tierColor, tierProgress } from '../lib/social-api.js'
import Icon from './Icon.jsx'
import './RankUp.css'

const reduced = () => typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches

function RankBar({ title, row, big, delay = 0 }) {
  const { before, after, up } = row
  // From where it stood (the start of the new tier when it went up a tier) to where it is now.
  const from = up || !before.score ? 0 : tierProgress(before.score).frac
  const to = tierProgress(after.score).frac
  const [frac, setFrac] = useState(reduced() ? to : from)
  const [shown, setShown] = useState(reduced() ? after.score : before.score)
  useEffect(() => {
    if (reduced()) return
    const tm = setTimeout(() => {
      setFrac(to)
      // The number counts up beside the bar.
      const t0 = performance.now(), span = 900
      const step = now => {
        const k = Math.min(1, (now - t0) / span)
        setShown(Math.round(before.score + (after.score - before.score) * (1 - Math.pow(1 - k, 3))))
        if (k < 1) requestAnimationFrame(step)
      }
      requestAnimationFrame(step)
    }, 250 + delay)
    return () => clearTimeout(tm)
  }, []) // eslint-disable-line react-hooks/exhaustive-deps
  const gain = after.score - before.score
  const next = tierProgress(after.score).next
  return <div className={'rku-row' + (big ? ' big' : '') + (up ? ' up' : '')} style={{ '--tier': tierColor(after.tier), '--delay': delay + 'ms' }}>
    <div className="rku-head">
      <span className="rku-title">{title}</span>
      {/* A new tier is the tier itself, lit, with an arrow: the room a phone row has. */}
      {up ? <span className="rku-new" title={t('New tier!')}><Icon name="arrowUp" /><span className="vh">{t('New tier!')} </span>{tierName(after.tier)}</span>
        : <span className="rku-tier">{tierName(after.tier)}</span>}
      <b className="rku-score">{shown}</b>
      {gain > 0 && <span className="rku-gain">+{gain}</span>}
    </div>
    <div className="rku-bar" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(to * 100)}
      aria-label={title + ': ' + tierName(after.tier) + (next ? ', ' + t('{0} points to {1}', String(tierProgress(after.score).toNext), tierName(next)) : '')}>
      <span style={{ width: frac * 100 + '%' }} />
    </div>
  </div>
}

export default function RankUp({ S, w, onAll }) {
  // The rank engine carries a standard for every exercise: loaded only for this card.
  const [c, setC] = useState(null)
  useEffect(() => {
    let live = true
    import('../lib/rank-change.js').then(m => { if (live) setC(m.rankChange(S, w)) }, () => {})
    return () => { live = false }
  }, [S, w])
  if (!c || (!c.overall && !c.cardio && !c.needsWeighIn)) return null
  if (!c.overall && !c.cardio) return <div className="rku card"><p className="small dim"><Icon name="scale" /> {t('Log a weigh-in to get ranked. Ranks read each lift against what you weighed that day.')}</p></div>
  let i = 0
  return <div className="rku card">
    <h4 className="sec">{t('Your ranks')}</h4>
    {c.overall && <RankBar big title={t('Overall')} row={c.overall} delay={0} />}
    {c.cardio && <RankBar big={!c.overall} title={t('Cardio')} row={c.cardio} delay={c.overall ? ++i * 120 : 0} />}
    {c.lifts.map(r => <RankBar key={r.key} title={r.name || exerciseNameFor(exOr(r.key))} row={r} delay={++i * 120} />)}
    {c.muscles.map(r => <RankBar key={r.key} title={t(MUSCLE_NAME[r.key] || r.key)} row={r} delay={++i * 120} />)}
    {onAll && <button type="button" className="btn plain sm rku-all" onClick={onAll}>{t('See all ranks')}</button>}
  </div>
}
