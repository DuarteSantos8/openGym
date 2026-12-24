import { t, exerciseNameFor } from '../lib/i18n.js'
import { fmtDate, fmtNum, fmtVol, fmtWeight } from '../lib/format.js'
import { EXIDX } from '../lib/exercises.js'
import { exUnitOf, shownWeight } from '../lib/ex-unit.js'
import { recordPlates } from '../lib/record-plates.js'
import { sessionVolume, setsDone } from '../lib/history.js'
import SessionPlate from './SessionPlate.jsx'

const LIMIT = 24 // the rest is one tap away under All Workouts

// Every workout hangs here as its plate. Area follows the weight moved, so the eye compares it right;
// a session without weight gets one standard size.
export default function Rack({ S, onOpen }) {
  const recent = [...S.workouts].sort((a, b) => b.d.localeCompare(a.d) || (b.end || 0) - (a.end || 0)).slice(0, LIMIT)
  if (!recent.length) return null
  const rows = recent.map(w => ({ w, vol: sessionVolume(w, S), records: w.prs?.length || 0 }))
  const top = Math.max(...rows.map(r => r.vol), 1)
  const months = new Map()
  for (const r of rows) months.set(r.w.d.slice(0, 7), [...(months.get(r.w.d.slice(0, 7)) || []), r])
  // A record on an exercise no longer in the library has no name to put under its plate.
  const records = recordPlates(S).filter(r => EXIDX[r.exId])
  return <section className="iv-plates" aria-labelledby="iv-plates-h">
    <h2 id="iv-plates-h">{t('Your rack')}</h2>
    <p>{t('One plate for every workout. More weight makes a bigger plate, and each notch is a record.')}</p>
    {records.length > 0 && <div>
      <h3>{t('Records')}</h3>
      <ul className="records">{records.map(({ exId, load, w }) => {
        const shown = fmtNum(shownWeight(S, exId, load))
        return <li key={exId}>
          <button type="button" aria-haspopup="dialog" onClick={() => onOpen(w)}>
            <span className="peg" style={{ '--size': 1 }}><SessionPlate>
              <text x="50" y="52" textLength={shown.length > 6 ? 58 : undefined} lengthAdjust="spacingAndGlyphs">{shown}</text><text x="50" y="65">{exUnitOf(S, exId)}</text>
            </SessionPlate></span>
            <b>{exerciseNameFor(EXIDX[exId])}</b><small>{fmtDate(w.d, false, true)}</small>
            <span className="vh">{fmtWeight(shownWeight(S, exId, load), exUnitOf(S, exId))}</span>
          </button>
        </li>
      })}</ul>
    </div>}
    {[...months].map(([month, list]) => <div key={month}>
      <h3>{new Intl.DateTimeFormat(document.documentElement.lang || undefined, { month: 'long', year: 'numeric' }).format(new Date(month + '-15T12:00'))}</h3>
      <ul>{list.map(({ w, vol, records }) => {
        const did = vol > 0 ? fmtVol(vol, S.unit) : t('Sets') + ' ' + fmtNum(setsDone(w))
        return <li key={w.id || w.d + w.start}>
          <button type="button" aria-haspopup="dialog" onClick={() => onOpen(w)}>
            <span className="peg" style={{ '--size': Math.max(0.42, Math.sqrt((vol || top * 0.4) / top)) }}><SessionPlate records={records} /></span>
            <b>{w.name || t('Freestyle')}</b><small>{did}</small>
            <span className="vh">{fmtDate(w.d, true)}{records > 0 && ', ' + t('PRs') + ' ' + records}</span>
          </button>
        </li>
      })}</ul>
    </div>)}
  </section>
}
