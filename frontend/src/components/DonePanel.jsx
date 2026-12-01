// The Done screen (BadgeFit), one layout for a gym session and a run: Hayden proud with a tick,
// what you did and how long, his one line about what comes next, the week's ticks toward its
// stripe, the cheers that arrived while you trained, tell your crew (with the crew goal), and
// tomorrow's session. A screen to end on a high, then back to the Road.
import { useEffect, useMemo } from 'react'
import { useStore } from '../store/useStore.js'
import { todayISO } from '../lib/format.js'
import { weekTally, doneLine, moodOf, nextStop, stopDay } from '../lib/police/road.js'
import { crewCard, crewGoal } from '../lib/police/crew.js'
import { beep, beepVolume } from '../lib/police/bot-voice.js'
import { isBadgeFitGuest, toSignIn } from '../lib/police/guest.js'
import { useCrew } from './Crew.jsx'
import { useCheers } from './CheerBubble.jsx'
import { ReactIcon } from './Reactions.jsx'
import { ShareIcons } from './ShareWin.jsx'
import { winText } from '../lib/police/cheer-text.js'
import { HaydenMood, botSvg } from './HaydenBot.jsx'
import Icon from './Icon.jsx'
import { openGuide } from './PocketGuide.jsx'
import { askForReview } from '../lib/police/review-ask.js'
import '../road.css'

/** Who cheered while you trained, one chip each: their Hayden, their name, what they sent. */
function Cheers({ since }) {
  const got = useCheers(s => s.got || [])
  const list = useMemo(() => {
    const by = new Map()
    for (const g of got.filter(x => x.at >= since)) {
      const k = g.from || 'Someone'
      const have = by.get(k) || { from: k, colour: g.colour, kinds: [] }
      have.kinds.push(g.kind)
      by.set(k, have)
    }
    return [...by.values()]
  }, [got, since])
  if (!list.length) return null
  return <div className="dn-card">
    <span className="t"><b>Cheers while you trained</b>
      <span className="dn-got">{list.map(c => <span key={c.from} className="dn-gotc">
        <span className="dn-bot" aria-hidden="true" dangerouslySetInnerHTML={{ __html: botSvg({ line: c.colour || '#f2b81a', eyes: 'happy', head: true }) }} />
        {[...new Set(c.kinds)].slice(0, 3).map(k => <ReactIcon key={k} id={k} size={20} />)}
        <span>{c.from}{c.kinds.length > 1 ? ` ×${c.kinds.length}` : ''}</span>
      </span>)}</span>
    </span>
  </div>
}

/**
 * `title` what was done, `minutes` and `km` (a run with a distance), `onClose` back to the Road,
 * `shareKey`/`onShare` for telling the crew. Anything particular to the session (a new piece of
 * kit, the distance field, the route) comes as children, under the week.
 */
export default function DonePanel({ title, minutes, km = null, onClose, shareKey, onShare, children }) {
  const S = useStore(s => s.S)
  const user = useStore(s => s.user)
  const config = useStore(s => s.config)
  const crew = useCrew(s => s.crew)
  const today = todayISO()
  const tally = weekTally(S, today)
  const mood = moodOf(S, today)
  const line = doneLine(S, today, { first: (S.workouts || []).length === 1 })
  const goal = crewGoal(crew, crewCard(S, user))
  const next = nextStop(S, today)
  const guest = isBadgeFitGuest(S, config, user)
  // The session's own stretch of time, for the cheers that came in during it.
  const since = useMemo(() => Date.now() - ((Number(minutes) || 0) + 3) * 60000, []) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { try { beep('proud', beepVolume(S.police)) } catch { /* no sound */ } }, []) // eslint-disable-line react-hooks/exhaustive-deps
  // A stripe earned with this very session is a real win: Apple's rating prompt may follow
  // (lib/police/review-ask.js decides; never in the first week, never rewarded).
  const stripeNow = tally.target > 0 && tally.done === tally.target
  useEffect(() => { if (!stripeNow) return; const t = setTimeout(() => askForReview(useStore.getState().S, today), 1800); return () => clearTimeout(t) }, []) // eslint-disable-line react-hooks/exhaustive-deps
  const first = (S.workouts || []).length === 1
  const target = Math.max(tally.target, 1)
  return <div className="dn">
    <div className="dn-top"><button type="button" className="calm-rb" onClick={onClose} aria-label="Close"><Icon name="xmark" /></button></div>
    <div className="dn-hay"><HaydenMood mood={mood} size={112} /><span className="dn-ok" aria-hidden="true"><Icon name="check" /></span></div>
    <h2 className="dn-t">{title}</h2>
    <p className="dn-meta"><b>{Math.max(1, Math.round(Number(minutes) || 0))}</b> min{km ? <> · <b>{Math.round(Number(km) * 10) / 10}</b> km</> : null}</p>
    <p className="dn-line">{line}</p>
    <div className="dn-card first">
      <span className="rd-ticks" aria-hidden="true">{Array.from({ length: target }, (_, i) => <span key={i} className={i < tally.done ? 'on' : ''}>{i < tally.done && <Icon name="check" />}</span>)}</span>
      <span className="t"><b>{Math.min(tally.done, target)} of {target} this week</b><span>{tally.earned ? 'Stripe earned' : `${target} of ${target} earns a stripe`}</span></span>
      {tally.earned && <span className="dn-stripe" aria-hidden="true"><Icon name="stripes" /></span>}
    </div>
    <Cheers since={since} />
    {/* Give first: on the first Done screen, the pocket guide, free, nothing asked in return. */}
    {first && <button type="button" className="dn-card dn-gift" onClick={openGuide}>
      <span className="dn-join-i" aria-hidden="true"><Icon name="clipboard" /></span>
      <span className="t"><b>Your PCT pocket guide</b><span>Free, and always in My PCT</span></span>
      <Icon name="chevronRight" className="dn-chev" />
    </button>}
    {children}
    {!guest && <div className="dn-card dn-crew">
      <span className="t"><b>Tell your crew</b><span>{goal ? `Crew goal · ${Math.min(goal.done, goal.target)} of ${goal.target}` : 'One tap, and they can cheer you'}</span></span>
      <ShareIcons shareKey={shareKey} text={winText({ kind: 'workout', name: title || 'Training' })} onShare={onShare} />
    </div>}
    {guest && <button type="button" className="dn-card dn-join" onClick={() => { onClose(); toSignIn() }}>
      <span className="dn-join-i" aria-hidden="true"><Icon name="crew" /></span>
      <span className="t"><b>Join your crew</b><span>The people testing on your date</span></span>
      <Icon name="chevronRight" className="dn-chev" />
    </button>}
    {next && <button type="button" className="dn-card dn-next" onClick={onClose}>
      <span className="t"><small>{stopDay(next.iso, today)}</small><b>{next.name}{next.minutes ? ` · ${next.minutes} min` : ''}</b></span>
      <Icon name="chevronRight" className="dn-chev" />
    </button>}
  </div>
}
