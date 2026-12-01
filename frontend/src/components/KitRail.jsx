// My PCT's top (BadgeFit): your Hayden wearing the kit he has earned, each piece of kit in a row
// with what earns it (the next one with how close it is), and your commendations: every real
// personal best and the beep test's level clubs (lib/police/kit.js). Tap Hayden for his colour.
import { useMemo } from 'react'
import { useNavigate } from 'react-router-dom'
import { useStore } from '../store/useStore.js'
import { todayISO } from '../lib/format.js'
import { gearShelf } from '../lib/police/my-hayden.js'
import { commendations } from '../lib/police/kit.js'
import { moodOf, stripesOf } from '../lib/police/road.js'
import { crewDateLong } from '../lib/police/crew.js'
import { shareWin } from './ShareWin.jsx'
import HaydenBot, { HaydenMood } from './HaydenBot.jsx'
import Icon from './Icon.jsx'
import '../road.css'

export function KitRail() {
  const nav = useNavigate()
  const S = useStore(s => s.S)
  const today = todayISO()
  const shelf = useMemo(() => gearShelf(S, { today }), [S.workouts, S.police, S.dayPlan, today]) // eslint-disable-line react-hooks/exhaustive-deps
  const mood = moodOf(S, today)
  const stripes = useMemo(() => stripesOf(S, today), [S.workouts, S.police, today]) // eslint-disable-line react-hooks/exhaustive-deps
  const got = shelf.filter(k => k.earned).length
  const next = shelf.find(k => k.next)
  return <div className="kit">
    <div className="kit-top">
      <button type="button" className="kit-me" onClick={() => nav('/my-hayden')} aria-label="Your Hayden: his colour and his kit">
        <HaydenMood mood={mood} size={92} />
      </button>
      <div className="kit-r">
        <span className="kit-rank">{shelf.find(k => k.id === 'cap')?.earned ? 'Recruit' : 'Applicant'}</span>
        <div className="kit-h"><b>Kit {got}/{shelf.length}</b><span className="kit-st" aria-label={`${stripes} stripes`}><Icon name="stripes" />{stripes}</span></div>
        {next && <p className="kit-next"><b>{next.name}</b> · {next.progress ? next.progress.text : next.how}</p>}
        {next?.progress && <span className="kit-bar" aria-hidden="true"><i style={{ width: next.progress.pct + '%' }} /></span>}
      </div>
    </div>
    <div className="kit-row" role="list">{shelf.map(k => <span key={k.id} role="listitem" className={'kit-i' + (k.earned ? ' got' : k.next ? ' next' : '')} aria-label={`${k.name}: ${k.earned ? 'earned' : k.how}`}>
      <HaydenBot size={38} gear={[k.id]} />
      <small>{k.name}</small>
    </span>)}</div>
  </div>
}

export function Commendations() {
  const results = useStore(s => s.S.police?.results)
  const list = useMemo(() => commendations(results), [results])
  if (!list.length) return null
  return <div className="cmd">
    <h2 className="cmd-h"><Icon name="medal" /> Commendations</h2>
    <div className="cmd-row">{list.slice(0, 12).map(c => <button key={c.id} type="button" className={'cmd-i ' + c.kind}
      onClick={() => shareWin(c.kind === 'club' ? `${c.title}: reached ${c.value} on the beep test.` : `New ${c.title.toLowerCase()}: ${c.value}.`, 'win', c.id)} aria-label={`${c.title}, ${c.value}, ${crewDateLong(c.at)}. Share it`}>
      <span className="cmd-b" aria-hidden="true"><Icon name={c.kind === 'club' ? 'trophy' : 'star'} /></span>
      <b>{c.title}</b><small>{c.value}</small>
    </button>)}</div>
  </div>
}
