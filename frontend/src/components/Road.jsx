// The Road (BadgeFit's first tab, in place of Today and Plan): this week as stops on the way to the
// test, Hayden standing on today (he hops to tomorrow once it is done), his one line of muster at
// the top, how many days are left, the six standards as small bars, the week's ticks toward its
// stripe, and the crew underneath. Tap a stop for the day (components/DaySheet.jsx). Everything is
// read from lib/police/road.js, so the Road, the plan and Hayden always say the same thing.
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useStore } from '../store/useStore.js'
import { useUI } from '../store/useUI.js'
import { todayISO } from '../lib/format.js'
import { roadStops, weekTally, stripesOf, musterLine, moodOf, testNameOf, stopDay, shiftPassFree, shiftPassPatch, STRIPE_AT } from '../lib/police/road.js'
import { readyView } from '../lib/police/ready-ring.js'
import { daysUntil } from '../lib/police/programme.js'
import { crewDate } from '../lib/police/crew.js'
import { beep, beepVolume } from '../lib/police/bot-voice.js'
import { isBadgeFitGuest, toSignIn } from '../lib/police/guest.js'
import { needsAfterTest } from '../lib/police/after-test.js'
import { useCrew, CrewStrip } from './Crew.jsx'
import { PassedOn } from './PassItOn.jsx'
import { HaydenMood } from './HaydenBot.jsx'
import { HaydenAsk } from './HaydenCards.jsx'
import { openHayden } from './CalmNav.jsx'
import AfterTest, { PassMoment } from './AfterTest.jsx'
import DaySheet from './DaySheet.jsx'
import RunShape from './RunShape.jsx'
import { Thumb } from './Media.jsx'
import { EXIDX } from '../lib/exercises.js'
import { dayInfo } from '../lib/police/day-info.js'
import { startToday } from './DaySheet.jsx'
import { pushBack, halfMinutes } from '../lib/police/road.js'
import Icon from './Icon.jsx'
import { useConnectionTrouble } from './SyncBanner.jsx'
import '../road.css'

// Left and right, so the road winds: a stop's offset from the middle, in px.
const SWAY = [0, 46, 62, 38, 0, -44, -60, -36]
const ICON = { gym: 'dumbbell', run: 'figureRun', walk: 'steps', rest: 'moon', first: 'play', test: 'badge', next: 'shield' }
const MOOD_CHIRP = { ready: 'happy', proud: 'proud', sleepy: 'sleepy', focused: 'curious', fired: 'excited', cap: 'proud' }

function Pips({ results, beepTarget, onOpen }) {
  const v = readyView(results, beepTarget)
  return <button type="button" className="rd-pips" onClick={onOpen} aria-label={`${v.passed} of ${v.total} standards at the pass mark`}>
    <span className="rd-pip-row" aria-hidden="true">{v.rows.map(r => <span key={r.id} className={'rd-pip' + (r.pass ? ' at' : '')}><i style={{ height: `${r.tested ? Math.max(8, r.pct) : 0}%` }} /></span>)}</span>
    <small>{v.passed}/{v.total}</small>
  </button>
}

/** What a stop looks like at a glance: three exercise pictures for a gym day, the shape of a run. */
function Glance({ s }) {
  const S = useStore(st => st.S)
  if (s.run) return <RunShape run={s.run} h={14} className="rd-mini" />
  if (!s.iso || s.kind === 'rest' || s.kind === 'test' || s.kind === 'next') return null
  const d = dayInfo(S, s.iso)
  if (d.gym.length) {
    const pics = d.gym.flatMap(r => r.ex).map(e => EXIDX[e.id]).filter(Boolean).slice(0, 3)
    return pics.length ? <span className="rd-thumbs" aria-hidden="true">{pics.map((x, k) => <Thumb key={x.id + k} ex={x} />)}</span> : null
  }
  return d.runs[0] ? <RunShape run={d.runs[0]} h={14} className="rd-mini" /> : null
}

/** Today's two valves, right on the road: the short version and on shift (the rest of the week a day later). */
function Valves({ s }) {
  if (s.state !== 'today') return null
  const shift = e => {
    e.stopPropagation()
    const out = pushBack(useStore.getState().S, s.iso)
    if (!out) return
    useStore.getState().update(st => { st.dayPlan = { ...(st.dayPlan || {}), ...out } })
    useUI.getState().toast('Moved a day later')
  }
  return <span className="rd-valves">
    <button type="button" className="rd-vb" onClick={e => { e.stopPropagation(); startToday({ half: true, first: s.kind === 'first' ? s.run : null }) }} aria-label={`Short version: ${halfMinutes(s.minutes || 10)} minutes`}>½</button>
    {s.kind !== 'first' && <button type="button" className="rd-vb" onClick={shift} aria-label="On shift: move today and the rest of the week a day later"><Icon name="shift" /></button>}
  </span>
}

/** One stop: its circle, and its words on the other side of the road. */
function Stop({ s, i, today, onOpen }) {
  const sway = SWAY[i % SWAY.length]
  const left = sway > 0
  const big = s.state === 'today' || s.kind === 'test'
  const cls = ['rd-nd', s.state, 'k-' + s.kind, s.kind === 'rest' && s.state !== 'done' ? 'rest' : ''].filter(Boolean).join(' ')
  const icon = s.state === 'done' ? 'check' : s.state === 'today' ? 'play' : s.state === 'locked' ? 'lock' : ICON[s.kind] || 'dot'
  const tag = s.state === 'today' ? 'Today' : s.state === 'done' ? '' : s.iso === nextDay(today) && s.kind !== 'rest' && s.kind !== 'test' ? 'Tomorrow' : ''
  const sub = s.kind === 'test' ? (s.iso ? `${crewDate(s.iso)}${s.left > 0 ? ` · ${s.left} ${s.left === 1 ? 'day' : 'days'}` : ''}` : 'Set your date')
    : s.kind === 'next' ? (s.state === 'open' ? 'Open' : 'Opens when you pass')
      : [stopDay(s.iso, today) === 'Today' || stopDay(s.iso, today) === 'Tomorrow' ? '' : stopDay(s.iso, today), s.minutes && s.kind !== 'rest' && !/\d+\s*min/.test(s.name) ? `${s.minutes} min` : ''].filter(Boolean).join(' · ')
  const label = <div className={'rd-lab ' + (left ? 'l' : 'r') + (s.kind === 'test' ? ' t' : '')}>
    {tag && <span className="rd-tag">{tag}</span>}
    <b>{s.kind === 'rest' ? 'Rest' : s.name}</b>
    {sub && <span>{sub}</span>}
    {s.state !== 'done' && <Glance s={s} />}
    <Valves s={s} />
  </div>
  const node = <button type="button" className={cls} style={{ '--x': sway + 'px' }} data-stop={s.id} onClick={() => onOpen(s)}
    aria-label={`${s.kind === 'rest' ? 'Rest' : s.name}${sub ? ', ' + sub : ''}${s.state === 'done' ? ', done' : ''}`}><Icon name={icon} /></button>
  return <div className={'rd-row' + (big ? ' big' : '')}>{left ? <>{label}{node}<div /></> : <><div />{node}{label}</>}</div>
}
const nextDay = iso => new Date(Date.parse(iso + 'T00:00:00Z') + 86400000).toISOString().slice(0, 10)

/** Your intake: the real count of people testing this month and how many trained today (api/crew.js),
 *  shown only once there are 20 or more, so it never looks empty and never inflates. */
function Intake() {
  const intake = useCrew(s => s.intake)
  if (!intake) return null
  const month = new Date(intake.month + '-15T12:00:00').toLocaleDateString('en-AU', { month: 'long' })
  return <div className="rd-intake" role="group" aria-label={`Your intake: ${intake.testing} ${intake.kind === 'academy' ? 'starting the Academy' : 'testing'} in ${month}, ${intake.today} trained today`}>
    <span className="t"><small>Your intake · {month}</small>
      <span className="n"><span><b>{intake.testing}</b>{intake.kind === 'academy' ? 'starting' : 'testing'}</span><span><b>{intake.today}</b>trained today</span></span></span>
    <Icon name="crew" />
  </div>
}

/** The stripes chip: weeks on plan; tap it for this week and the shift pass. */
function StripeSheet({ close, S, today }) {
  const w = weekTally(S, today)
  const P = S.police || {}
  const free = shiftPassFree(P, today)
  const use = () => {
    const patch = shiftPassPatch(useStore.getState().S.police, today)
    if (patch) useStore.getState().update(s => { s.police = { ...(s.police || {}), ...patch } })
    close(); useUI.getState().toast('Shift pass on. This week counts.')
  }
  return <div className="rd-ss">
    <div className="rd-ss-i" aria-hidden="true"><Icon name="stripes" /></div>
    <h3>{stripesOf(S, today)}</h3>
    <div className="rd-ticks big" aria-label={`${Math.min(w.done, w.target)} of ${w.target} this week`}>{Array.from({ length: Math.max(w.target, 1) }, (_, i) => <span key={i} className={i < w.done ? 'on' : ''}>{i < w.done && <Icon name="check" />}</span>)}</div>
    <p>One stripe for each week on plan: {Math.min(STRIPE_AT, w.target || STRIPE_AT)} sessions, and ½ counts. A missed day never takes one away.</p>
    {!w.earned && w.target > 0 && free && <button type="button" className="rd-pass" onClick={use}><Icon name="shift" /> Roster wrecked this week? Use your shift pass</button>}
    {w.pass && <p className="rd-ss-on"><Icon name="shift" /> Shift pass on this week</p>}
  </div>
}

export default function Road() {
  const nav = useNavigate()
  const S = useStore(s => s.S)
  const user = useStore(s => s.user)
  const config = useStore(s => s.config)
  const crew = useCrew(s => s.crew)
  const trouble = useConnectionTrouble()
  const P = S.police || {}
  const today = todayISO()
  const guest = isBadgeFitGuest(S, config, user)
  const stops = useMemo(() => roadStops(S, today), [S.workouts, S.police, S.dayPlan, S.routines, S.week, S.queue, today]) // eslint-disable-line react-hooks/exhaustive-deps
  const week = useMemo(() => weekTally(S, today), [S.workouts, S.police, S.dayPlan, S.routines, today]) // eslint-disable-line react-hooks/exhaustive-deps
  const stripes = useMemo(() => stripesOf(S, today), [S.workouts, S.police, S.dayPlan, S.routines, today]) // eslint-disable-line react-hooks/exhaustive-deps
  const mood = moodOf(S, today)
  const line = musterLine(S, today, { crew })
  const left = P.testDate ? daysUntil(P.testDate, today) : null
  const name = testNameOf(P)
  // Hayden stands on today; once today is done he has hopped on to the next stop.
  const todayIdx = stops.findIndex(s => s.iso === today)
  const atIdx = todayIdx >= 0 && stops[todayIdx].state !== 'done' ? todayIdx
    : Math.max(0, stops.findIndex((s, i) => i > todayIdx && s.state !== 'done' && s.kind !== 'rest'))
  const open = s => useUI.getState().openSheet(close => <DaySheet stop={s} close={close} />)
  const hayden = () => { try { beep(MOOD_CHIRP[mood] || 'happy', beepVolume(P)) } catch { /* no sound */ } openHayden(nav) }

  // The road itself: a line through the stops' centres (gold up to Hayden, dotted after), and
  // Hayden placed on his stop. Measured after layout, and again whenever the size changes.
  const wrap = useRef(null)
  const [geo, setGeo] = useState({ w: 0, h: 0, gold: '', grey: '', hx: 0, hy: 0 })
  useLayoutEffect(() => {
    const el = wrap.current
    if (!el) return
    const measure = () => {
      const r = el.getBoundingClientRect()
      const pts = [...el.querySelectorAll('.rd-nd')].map(n => { const b = n.getBoundingClientRect(); return [b.left + b.width / 2 - r.left, b.top + b.height / 2 - r.top, b.width / 2] })
      let gold = '', grey = ''
      for (let i = 1; i < pts.length; i++) {
        const a = pts[i - 1], b = pts[i], my = (a[1] + b[1]) / 2
        const seg = `M${a[0]},${a[1]} C${a[0]},${my} ${b[0]},${my} ${b[0]},${b[1]} `
        if (i <= atIdx) gold += seg; else grey += seg
      }
      // Hayden stands beside his stop, on the side its words are not.
      const h = pts[atIdx] || [r.width / 2, 40, 28]
      const right = SWAY[atIdx % SWAY.length] > 0
      setGeo({ w: r.width, h: r.height, gold, grey, hx: right ? h[0] + h[2] + 2 : h[0] - h[2] - 46, hy: h[1] - 30 })
    }
    measure()
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(measure) : null
    ro?.observe(el)
    return () => ro?.disconnect()
  }, [stops, atIdx])
  // The pass moment, held here: the after-test question is gone once it is answered.
  const [passed, setPassed] = useState(null)
  // The hop: Hayden jumps to his new stop when today is done (and not on every visit).
  const [hop, setHop] = useState(false)
  useEffect(() => {
    const key = `${today}:${atIdx}`
    let before = null
    try { before = sessionStorage.getItem('road_at') } catch { /* private mode */ }
    if (before && before.startsWith(today + ':') && before !== key) { setHop(true); const t = setTimeout(() => setHop(false), 900); try { sessionStorage.setItem('road_at', key) } catch { /* private mode */ } return () => clearTimeout(t) }
    try { sessionStorage.setItem('road_at', key) } catch { /* private mode */ }
  }, [atIdx, today])

  const days = left == null ? null : left < 0 ? null : left
  return <div className="narrow rd">
    <div className="rd-top">
      <button type="button" className="rd-chip" onClick={() => useUI.getState().openSheet(close => <StripeSheet close={close} S={useStore.getState().S} today={today} />)} aria-label={`${stripes} ${stripes === 1 ? 'stripe' : 'stripes'}: weeks on plan`}>
        <Icon name="stripes" />{stripes}</button>
      <div className="rd-right">
        {guest ? <button type="button" className="calm-pill" onClick={() => toSignIn(nav)}>Sign in</button>
          : <>
            <button type="button" className="calm-rb" onClick={() => import('../views/Community.jsx').then(m => m.openBell())} aria-label="Your bell"><Icon name="bell" /></button>
            <button type="button" className="calm-rb" onClick={() => nav('/settings')} aria-label={trouble ? 'Settings, connection problem' : 'Settings'}><Icon name="personCircle" />{trouble && <span className="tab-dot" aria-hidden="true" />}</button>
          </>}
      </div>
    </div>
    <HaydenAsk S={S} signedIn={!guest} />
    <div className="rd-hero">
      <div className="rd-count">
        {days != null ? (days === 0 ? <b className="rd-big">{name} <small>today</small></b> : <b className="rd-big">{days}<small>{days === 1 ? 'day' : 'days'}</small></b>)
          : <button type="button" className="rd-set" onClick={() => nav('/police?tab=tests')}><Icon name="calendar" /> Set your test date</button>}
        {days != null && days > 0 && <span className="rd-sub">to your {name} · {crewDate(P.testDate)}</span>}
      </div>
      <Pips results={P.results} beepTarget={P.beepTarget} onOpen={() => nav('/police?tab=tests')} />
    </div>
    <button type="button" className="rd-muster" onClick={hayden} aria-label={`Hayden: ${line} Tap to ask him something`}>
      <span className="rd-mh"><HaydenMood mood={mood} size={44} head /></span>
      <span className="rd-mt"><small>Muster · {new Date(today + 'T12:00:00').toLocaleDateString('en-AU', { weekday: 'short', day: 'numeric' })}</small><span>{line}</span></span>
      <span className="rd-mgo" aria-hidden="true"><Icon name="chat" /></span>
    </button>
    {needsAfterTest(P, today) && <AfterTest onPassed={setPassed} />}
    {passed && <PassMoment name={passed} close={() => setPassed(null)} />}
    <div className="rd-week">
      <b>{left != null && left >= 0 && left <= 7 ? 'Test week' : 'This week'}</b>
      <span className="rd-ticks" aria-label={`${Math.min(week.done, week.target)} of ${week.target} sessions this week${week.earned ? ', stripe earned' : ''}`}>
        {Array.from({ length: week.target }, (_, i) => <span key={i} className={i < week.done ? 'on' : ''}>{i < week.done && <Icon name="check" />}</span>)}
        {week.earned && <em><Icon name="stripes" />+1</em>}
      </span>
    </div>
    <div className="rd-road" ref={wrap}>
      <svg className="rd-path" width={geo.w} height={geo.h} viewBox={`0 0 ${geo.w || 1} ${geo.h || 1}`} aria-hidden="true">
        <path d={geo.grey} className="grey" /><path d={geo.gold} className="gold" />
      </svg>
      {stops.map((s, i) => <Stop key={s.id} s={s} i={i} today={today} onOpen={open} />)}
      <button type="button" className={'rd-token' + (hop ? ' hop' : '')} style={{ transform: `translate(${Math.round(geo.hx)}px, ${Math.round(geo.hy)}px)` }} onClick={hayden} aria-label="Hayden">
        <HaydenMood mood={mood} size={44} head />
      </button>
    </div>
    {!guest && <Intake />}
    {!guest && <CrewStrip />}
    {!guest && P.afterTest !== 'passed' && <PassedOn />}
  </div>
}
