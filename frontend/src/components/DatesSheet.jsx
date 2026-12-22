// The "which days" sheet of a filter: three quick ranges, or a first and a last day of your own.
// Shared by the journal and the workout history (#2024), so the two narrow by date the same way.
import { useState } from 'react'
import { t } from '../lib/i18n.js'
import { fmtDate, todayISO, isoOf } from '../lib/format.ts'
import DateField from './DateField.jsx'
import { Button } from './ui.jsx'

/** What a filter's dates say on its chip; a day of another year says which. */
export function datesLabel({ from, to }) {
  const year = todayISO().slice(0, 4)
  const day = iso => fmtDate(iso, false, iso.slice(0, 4) !== year)
  if (from && to) return t('{0} to {1}', day(from), day(to))
  return from ? t('Since {0}', day(from)) : to ? t('Until {0}', day(to)) : t('Any day')
}

/** `filter` keeps whatever else it holds; `onChange` gets it back with the new `from` and `to`. */
export function DatesSheet({ filter, onChange, close }) {
  const [from, setFrom] = useState(filter.from || '')
  const [to, setTo] = useState(filter.to || '')
  const today = todayISO()
  const back = days => { const d = new Date(); d.setDate(d.getDate() - days); return isoOf(d) }
  const pick = (f, tt) => { onChange({ ...filter, from: f || undefined, to: tt || undefined }); close() }
  const presets = [
    { label: t('Last 30 days'), f: back(30) },
    { label: t('Last 3 months'), f: back(91) },
    { label: t('This year'), f: today.slice(0, 4) + '-01-01' },
  ]
  return <>
    <h3>{t('Dates')}</h3>
    <div className="chips" style={{ flexWrap: 'wrap', margin: '0 0 14px' }}>
      {presets.map(p => <button key={p.label} type="button" className={'chip nocap' + (filter.from === p.f && !filter.to ? ' on' : '')}
        onClick={() => pick(p.f, null)}>{p.label}</button>)}
    </div>
    <label className="measure-date"><span>{t('From')}</span><DateField value={from} max={to || today} onChange={setFrom} label={t('From')} /></label>
    <label className="measure-date"><span>{t('To')}</span><DateField value={to} max={today} onChange={setTo} label={t('To')} /></label>
    <div style={{ height: 8 }} />
    <Button variant="primary" onClick={() => pick(from, to)}>{t('Show these days')}</Button>
    {(filter.from || filter.to) && <><div style={{ height: 8 }} /><Button variant="ghost" onClick={() => pick(null, null)}>{t('Any day')}</Button></>}
  </>
}
