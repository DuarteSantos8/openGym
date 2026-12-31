import { useState } from 'react'
import { t } from '../lib/i18n-core.ts'
import { MAX_STRETCH_SETS, MAX_STRETCH_SECONDS, anchorValues, references, stretchBlock, stretchOptions } from '../lib/stretch.ts'
import type { StretchOption, StretchPlan } from '../lib/stretch.ts'
import type { Exercise } from '../types/library.ts'
import Icon from './Icon.jsx'

type Props = {
  profile: { customEx?: Exercise[] }
  onAdd: (options: StretchOption[]) => void
  onSave: (option: StretchOption) => void
}

export function StretchPicker({ profile, onAdd, onSave }: Props) {
  const [selected, edit] = useState<StretchOption | null>(null)
  const options = stretchOptions(profile)
  const mine = options.filter(x => x.saved)
  if (selected) return <Editor option={selected} back={() => edit(null)}
    save={option => { onSave(option); edit(null) }} add={option => onAdd([option])} />
  return <div className="stretch-picker">
    <h3>{t('Stretching')}</h3>
    <div className="list">
      {[...(mine.length ? [{ name: t('My stretches'), items: mine }] : []),
        { name: t('Splits routine'), items: stretchBlock(profile) }].map(({ name, items }) =>
        <button key={name} className="lrow tap" aria-label={name} onClick={() => onAdd(items)}>
          <span className="lrow-m"><span className="lrow-t acc">{name}</span>
            <span className="lrow-s">{items.map(x => x.name).join(' · ')}</span></span>
          <Icon name="plusCircle" className="acc" size={22} style={{}} />
        </button>)}
    </div>
    <div className="list">
      {options.map(o => <div key={o.plan.key} className="stretch-choice">
        <button type="button" className="lrow tap" aria-label={o.name}
          onClick={() => o.plan.key === 'custom' ? edit({ ...o, name: '' }) : onAdd([o])}>
          <span className="lrow-m">
            <span className="lrow-t">{o.name}</span>
            <span className="lrow-s">{[o.plan.warmup && t('Warm-up'), o.plan.sets + ' × ' + t('{0}s hold', o.plan.sec),
              o.plan.side && t('Per side')].filter(Boolean).join(' · ')}</span>
          </span>
        </button>
        <button type="button" className="stretch-edit" aria-label={t('Edit') + ' · ' + o.name}
          onClick={() => edit(o)}><Icon name="pencil" size={19} className="" style={{}} /></button>
      </div>)}
    </div>
  </div>
}

function Editor({ option, back, save, add }: {
  option: StretchOption; back: () => void; save: (o: StretchOption) => void; add: (o: StretchOption) => void
}) {
  const [name, rename] = useState(option.name)
  const [saved, include] = useState(option.saved)
  const [plan, setPlan] = useState(option.plan)
  const change = (patch: Partial<StretchPlan>) => setPlan({ ...plan, ...patch })
  const values = { ...option, plan: { ...plan, labels: plan.labels.map(x => x.trim()) }, name: name.trim(), saved }
  const numbers = [
    ['sets', t('Sets'), 1, MAX_STRETCH_SETS], ['sec', t('Hold duration') + ' (s)', 1, MAX_STRETCH_SECONDS],
    ['restSec', t('Rest between sets') + ' (s)', 0, MAX_STRETCH_SECONDS],
  ] as const
  const valid = values.name && values.plan.labels.every(Boolean) &&
    numbers.every(([key, , min, max]) => Number.isInteger(plan[key]) && plan[key] >= min && plan[key] <= max)
  return <div className="stretch-editor">
    <button className="chip" onClick={back}>{t('Back')}</button>
    <h3>{option.name || t('Custom stretch')}</h3>
    <input className="input" value={name} maxLength={80} aria-label={t('Exercise name')}
      placeholder={t('Exercise name')} onChange={e => rename(e.target.value)} />
    {numbers.map(([key, label, min, max]) => <label key={key}>{label}
      <input className="input" type="number" inputMode="numeric" min={min} max={max}
        value={Number.isNaN(plan[key]) ? '' : plan[key]} onChange={e => change({ [key]: e.target.valueAsNumber })} />
    </label>)}
    <label>{t('Per side')}<input type="checkbox" checked={plan.side} onChange={e => change({ side: e.target.checked })} /></label>
    <label>{t('Warm-up')}<input type="checkbox" checked={plan.warmup} onChange={e => change({ warmup: e.target.checked })} /></label>
    {!plan.warmup && <>
      <label>{t('Depth')}
        <select className="input" value={plan.depth} onChange={e => {
          const depth = e.target.value as StretchPlan['depth']
          change({ depth, labels: depth === option.plan.depth ? option.plan.labels : references(plan.key, depth) })
        }}>
          <option value="scale">1–10</option><option value="milestone">{t('Milestones')}</option>
          <option value="cm">cm</option><option value="deg">°</option><option value="off">{t('None')}</option>
        </select>
      </label>
      {!!plan.labels.length && <fieldset>
        <legend>{t('Depth references')}</legend>
        {plan.labels.map((text, i) => <label key={i}>{plan.depth === 'scale' ? anchorValues[i] : i + 1}
          <input className="input" value={text} maxLength={60}
            onChange={e => change({ labels: plan.labels.map((v, j) => i === j ? e.target.value : v) })} />
        </label>)}
      </fieldset>}
    </>}
    <label>{t('Add to my stretches')}<input type="checkbox" name="saved" checked={saved} onChange={e => include(e.target.checked)} /></label>
    <button className="btn primary" disabled={!valid} onClick={() => add(values)}>{t('Add')}</button>
    <button className="btn plain" disabled={!valid} onClick={() => save(values)}>{t('Save template')}</button>
  </div>
}
