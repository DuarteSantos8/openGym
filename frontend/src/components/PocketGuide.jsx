// The PCT pocket guide (BadgeFit): free, no account, offered on the first Done screen and kept in
// My PCT. The six standards and how each is tested, the beep test's levels, and the test week
// list: what an applicant looks up most, given before anything is asked of them.
import { useStore } from '../store/useStore.js'
import { useUI } from '../store/useUI.js'
import { STANDARDS, BEEP_LEVELS, DEFAULT_BEEP_TARGET } from '../lib/police/standards.js'
import { STANDARDS_SOURCE } from '../lib/police/why.js'
import { TEST_WEEK } from '../lib/police/test-week.js'
import CourseDiagram from './CourseDiagram.jsx'
import Icon from './Icon.jsx'
import '../road.css'

function Guide() {
  const target = useStore(s => s.S.police?.beepTarget) || DEFAULT_BEEP_TARGET
  const mark = std => (std.id === 'beep' ? `Level ${target}` : `${std.better === 'lower' ? 'Under ' : ''}${std.min} ${std.unit === 'reps' ? 'reps' : std.unit}${std.perHand ? ' each hand' : ''}`)
  return <div className="pg">
    <p className="pg-k">Free · yours to keep</p>
    <h3 className="pg-t">PCT pocket guide</h3>
    <h4 className="pg-h">The six standards</h4>
    {STANDARDS.map(std => <details key={std.id} className="pg-std">
      <summary><b>{std.name}</b><span>{mark(std)}</span></summary>
      <p>{std.how}</p>
      {std.tip && <p className="pg-tip">{std.tip}</p>}
      <CourseDiagram id={std.id} />
    </details>)}
    <p className="pg-src">{STANDARDS_SOURCE} Check your service's current standards.</p>
    <h4 className="pg-h">Beep test levels</h4>
    <div className="pg-tw"><table className="pg-table"><thead><tr><th>Level</th><th>Shuttles</th><th>km/h</th><th>s per shuttle</th></tr></thead>
      <tbody>{BEEP_LEVELS.slice(0, 13).map(l => <tr key={l.level} className={String(target).split('.')[0] === String(l.level) ? 'on' : ''}><td>{l.level}</td><td>{l.shuttles}</td><td>{l.speed}</td><td>{l.secPerShuttle}</td></tr>)}</tbody></table></div>
    <h4 className="pg-h">Test week</h4>
    <ul className="pg-list">{TEST_WEEK.map(([icon, text]) => <li key={text}><span aria-hidden="true"><Icon name={icon} /></span>{text}</li>)}</ul>
  </div>
}

export const openGuide = () => useUI.getState().openSheet(() => <Guide />)
