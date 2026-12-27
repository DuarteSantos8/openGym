// Stats → Lifts → Records (lib/lift-records.ts): the lifts you do most, each with its heaviest set
// and best estimated 1RM, and all of them in a sheet with a search. A tap opens the lift's history.
import { useMemo, useState } from 'react'
import { t, tn, exerciseNameClass, exerciseNameFor } from '../lib/i18n.js'
import { fmtDate, fmtWeight } from '../lib/format.ts'
import { EXIDX } from '../lib/exercises.ts'
import { isoRun } from '../lib/bidi.js'
import { useUI } from '../store/useUI.js'
import { exerciseHistorySheet } from '../sheets.jsx'
import { Button, Row, SearchField } from './ui.jsx'

/** The card shows this many; the sheet has them all. */
export const RECORD_ROWS = 5
/** From this many lifts on the sheet has a search. */
const SEARCH_FROM = 12

const heaviest = r => (r.weight > 0
  ? isoRun(fmtWeight(r.weight, r.unit) + (r.reps > 0 ? ' × ' + r.reps : ''))
  : tn('{0} rep', '{0} reps', r.reps))

function RecordRow({ r, nameOf }) {
  const ex = EXIDX[r.id]
  return <Row className="rec-row" title={<span className={ex ? exerciseNameClass(ex) : undefined}>{ex ? exerciseNameFor(ex) : nameOf(r.id)}</span>}
    subtitle={<>
      <span className="rec-l"><b>{heaviest(r)}</b> · {fmtDate(r.d, false, true)}</span>
      {r.e1rm && <span className="rec-l">{t('Est. 1RM')} <b>{fmtWeight(r.e1rm.est, r.unit)}</b> · {fmtDate(r.e1rm.d, false, true)}</span>}
    </>}
    accessory="chevron" onClick={() => exerciseHistorySheet(r.id)} />
}

function RecordsSheet({ records, nameOf, match }) {
  const [q, setQ] = useState('')
  const found = useMemo(() => (q.trim() ? records.filter(r => match(r.id, q)) : records), [records, q, match])
  return <>
    <h3>{t('Records')}</h3>
    {records.length >= SEARCH_FROM && <div className="picker-search">
      <SearchField value={q} onChange={e => setQ(e.target.value)} onClear={() => setQ('')} placeholder={t('Search…')} aria-label={t('Search…')} />
    </div>}
    {found.length ? <div className="sect-b">{found.map(r => <RecordRow key={r.id} r={r} nameOf={nameOf} />)}</div>
      : <div className="empty" role="status">{t('No match')}</div>}
    <div style={{ height: 8 }} />
  </>
}

/** `nameOf(id)` names a lift the library no longer has; `match(id, query)` is the search. */
export default function RecordsCard({ records, nameOf, match }) {
  if (!records.length) return null
  const all = () => useUI.getState().openSheet(() => <RecordsSheet records={records} nameOf={nameOf} match={match} />)
  return <div className="stats-recent stats-records">
    <div className="row between stats-list-h">
      <h4 className="sec" style={{ margin: 0 }}>{t('Records')}</h4>
      {records.length > RECORD_ROWS && <Button size="sm" variant="ghost" trailingIcon="chevronRight" aria-haspopup="dialog" onClick={all}>{t('All')} {records.length}</Button>}
    </div>
    <div className="sect-b">{records.slice(0, RECORD_ROWS).map(r => <RecordRow key={r.id} r={r} nameOf={nameOf} />)}</div>
  </div>
}
