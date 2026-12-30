import type { ReactElement } from 'react'
import type { LoadingPoint, PointWeight, WeightUnit } from '../types/model.ts'
import { t } from '../lib/i18n.js'
import { uid } from '../lib/format.ts'
import Icon from './Icon.jsx'
import { Button, Stepper } from './ui.jsx'

interface EditorProps {
  points: LoadingPoint[]
  onChange: (points: LoadingPoint[]) => void
}

export function PointEditor({ points, onChange }: EditorProps): ReactElement {
  const add = (): void => onChange([...points, ...Array.from({ length: points.length ? 1 : 2 }, () => ({ id: uid(), label: '' }))])
  if (!points.length) return <Button icon="plus" onClick={add}>{t('Loading points')}</Button>
  return <>
    <h4 className="sec">{t('Loading points')}</h4>
    <p className="small dim" style={{ marginBottom: 12 }}>{t('Give each point a unique name. The weights add up to the set total.')}</p>
    {points.map(({ id, label }, i) => {
      const name = t('Loading point {0}', i + 1)
      const invalid = !label.trim() || points.some(p => p.id !== id && p.label.trim().toLowerCase() === label.trim().toLowerCase())
      return <div key={id} className="row" style={{ gap: 8, marginBottom: 8 }}>
        <input className="input" value={label} required
          aria-invalid={invalid} maxLength={32} placeholder={name} aria-label={name}
          onChange={e => onChange(points.map(p => p.id === id ? { id, label: e.target.value } : p))} />
        <button type="button" className="iconbtn" aria-label={t('Remove {0}', label || name)}
          onClick={() => onChange(points.filter(p => p.id !== id))}><Icon name="xmark" /></button>
      </div>
    })}
    <div className="row" style={{ gap: 8 }}>
      <Button icon="plus" onClick={add}>{t('Add')}</Button>
      <Button onClick={() => onChange([])}>{t('Off')}</Button>
    </div>
  </>
}

interface InputProps {
  row: { points: PointWeight[] }
  unit: WeightUnit
  step: number
  onChange: (field: 'point', change: { id: string; w: number }) => void
  of?: string
  disabled?: boolean
}

export function PointInputs({ row, unit, step, onChange, of, disabled }: InputProps): ReactElement {
  return <div className="loading-points">
    {row.points.map(p => <Stepper key={p.id} label={p.label} of={of} unit={unit} value={p.w}
      step={step} disabled={disabled} onChange={(w: number) => onChange('point', { id: p.id, w })} />)}
  </div>
}
