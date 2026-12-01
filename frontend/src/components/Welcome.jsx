// The first minute in BadgeFit (no plan yet): Hayden says hello, four questions with one tap each,
// then the road is built in front of you and you land on it with a ten-minute first session
// waiting today. Built from what keeps people coming back to an app in the first week:
//   - value before an account: no sign-up wall (the account is offered once it means something:
//     your crew, your colour);
//   - a few personal answers, so the plan is visibly yours (people value what they helped make);
//   - a date to aim at (a goal with a deadline is followed far more than an open one);
//   - "when do you train?", the one question that most raises follow-through (an implementation
//     intention: when and where you will do it), and Hayden's nudge set to that time;
//   - the road built while you watch, with the real number of weeks (work you can see feels made
//     for you);
//   - a first session so small it is hard to say no to, today, so the first win comes on day one;
//   - then a pledge in your own terms, held to sign (a small, public yes: people keep to what they
//     have said). Skippable, and it costs nothing to break.
// Every answer can be changed later in My PCT. Symbols first, few words.
import { useEffect, useState } from 'react'
import { useStore } from '../store/useStore.js'
import { todayISO } from '../lib/format.js'
import { DatePicker } from './DateField.jsx'
import { HaydenMood } from './HaydenBot.jsx'
import HaydenBot from './HaydenBot.jsx'
import Icon from './Icon.jsx'
import { beep, beepVolume } from '../lib/police/bot-voice.js'
import { planLengthOf, planStart } from '../lib/police/programme.js'
import { crewDateLong } from '../lib/police/crew.js'
import { PledgeCard } from './Pledge.jsx'
import '../road.css'

// When you train: Hayden's nudge goes at that time (shift workers pick their own later).
export const TRAIN_TIMES = [
  { id: 'morning', icon: 'sunrise', label: 'Morning', time: '06:30' },
  { id: 'lunch', icon: 'sun', label: 'Lunch', time: '12:00' },
  { id: 'evening', icon: 'moon', label: 'Evening', time: '17:30' },
  { id: 'shifts', icon: 'clock', label: 'Shifts', time: null },
]
export const LEVELS_NOW = [
  { id: 'new', icon: 'sunrise', label: 'Starting out', sub: 'Jog-walk first', level: 'beginner', runWalk: true },
  { id: 'jog', icon: 'figureRun', label: 'I can jog 20 min', sub: 'Runs from day one', level: 'beginner', runWalk: false },
  { id: 'fit', icon: 'dumbbell', label: 'I train already', sub: '6 months or more', level: 'intermediate', runWalk: false, members: true },
]

function Tile({ on, icon, label, sub, onClick, locked = false }) {
  return <button type="button" className={'wl-tile' + (on ? ' on' : '') + (locked ? ' locked' : '')} aria-pressed={on} onClick={onClick}>
    <span className="wl-ti" aria-hidden="true"><Icon name={locked ? 'lock' : icon} /></span>
    <b>{label}</b>{sub && <small>{sub}</small>}
  </button>
}

/**
 * `onBuild({ path, date, level, runWalk, time })` installs the plan; `guest` locks what needs an
 * account (the Academy path and the intermediate plan); `onLocked` explains it.
 */
export default function Welcome({ onBuild, guest = false, onLocked }) {
  const [step, setStep] = useState(0)
  const [a, setA] = useState({ path: 'pct', date: '', level: null, time: null })
  const today = todayISO()
  const vol = beepVolume(useStore(s => s.S.police))
  const chirp = mood => { try { beep(mood, vol) } catch { /* no sound */ } }
  const next = patch => { setA(x => ({ ...x, ...patch })); setStep(n => n + 1) }
  // The road being built: the real length of the plan from the date picked.
  const weeks = planLengthOf({ start: planStart(a.date || null, today), testDate: a.date || undefined })
  useEffect(() => {
    if (step !== 6) return
    chirp('excited')
    const t = setTimeout(() => onBuild({ ...a, level: a.level?.level || 'beginner', runWalk: !!a.level?.runWalk }), 2100)
    return () => clearTimeout(t)
  }, [step]) // eslint-disable-line react-hooks/exhaustive-deps
  // Signed: Hayden says so, then the road is built.
  const signed = () => { setA(x => ({ ...x, pledged: true })); setTimeout(() => setStep(6), 1300) }
  const dots = step >= 1 && step <= 5 && <div className="wl-dots" aria-label={`Step ${step} of 5`}>{[1, 2, 3, 4, 5].map(i => <span key={i} className={i <= step ? 'on' : ''} />)}</div>
  const back = step >= 1 && step <= 5 && !a.pledged && <button type="button" className="wl-back" onClick={() => setStep(n => n - 1)} aria-label="Back"><Icon name="chevronLeft" /></button>
  const skip = step === 5 && !a.pledged && <button type="button" className="wl-back" onClick={() => setStep(6)} aria-label="Skip the pledge"><Icon name="skipForward" /></button>
  const name = a.path === 'academy' ? 'Academy' : 'PCT'
  return <div className="wl" data-step={step}>
    <div className="wl-top">{back || <span />}{dots}{skip || <span />}</div>
    {step === 0 && <div className="wl-body">
      <div className="wl-hay"><HaydenMood mood="ready" size={170} /></div>
      <h1 className="wl-hi">G'day. I'm Hayden.</h1>
      <p className="wl-s">I'll get you through the PCT.</p>
      <button type="button" className="wl-go" onClick={() => { chirp('happy'); setStep(1) }} aria-label="Start"><Icon name="play" /></button>
    </div>}
    {step === 1 && <div className="wl-body">
      <h2 className="wl-q">Training for</h2>
      <div className="wl-tiles two">
        <Tile on={a.path === 'pct'} icon="target" label="PCT" sub="The fitness test" onClick={() => next({ path: 'pct' })} />
        <Tile on={a.path === 'academy'} icon="shield" label="Academy" sub="Passed, going in" locked={guest} onClick={() => (guest ? onLocked?.() : next({ path: 'academy' }))} />
      </div>
    </div>}
    {step === 2 && <div className="wl-body">
      <h2 className="wl-q">{a.path === 'academy' ? 'Academy start' : 'Test date'}</h2>
      <div className="wl-cal"><DatePicker value={a.date || today} min={today} label={name} onPick={d => next({ date: d })} close={() => {}} /></div>
      <button type="button" className="wl-tile wide" onClick={() => next({ date: '' })}><span className="wl-ti" aria-hidden="true"><Icon name="calendar" /></span><b>Not booked yet</b><small>12 weeks, set the date later</small></button>
    </div>}
    {step === 3 && <div className="wl-body">
      <h2 className="wl-q">Where you are now</h2>
      <div className="wl-tiles">{LEVELS_NOW.filter(l => a.path !== 'academy' || l.id !== 'new').map(l => <Tile key={l.id} on={a.level?.id === l.id} icon={l.icon} label={l.label} sub={l.sub}
        locked={guest && l.members} onClick={() => (guest && l.members ? onLocked?.() : next({ level: l }))} />)}</div>
    </div>}
    {step === 4 && <div className="wl-body">
      <h2 className="wl-q">When you train</h2>
      <p className="wl-s">Hayden nudges you then.</p>
      <div className="wl-tiles two">{TRAIN_TIMES.map(x => <Tile key={x.id} on={a.time?.id === x.id} icon={x.icon} label={x.label} sub={x.time ? x.time.replace(/^0/, '') : 'You pick each day'} onClick={() => next({ time: x })} />)}</div>
    </div>}
    {step === 5 && <div className="wl-body">
      <PledgeCard P={{ testDate: a.date || undefined, track: a.path === 'academy' ? 'academy' : undefined, trainAt: a.time?.id }} fresh signed={!!a.pledged} onSigned={signed} />
      {a.pledged ? <div className="pl-said"><HaydenMood mood="proud" size={44} head /><p className="hq-bubble">Said it. I'll hold you to it, and so will your crew.</p></div>
        : <p className="wl-s">Hold to sign.</p>}
    </div>}
    {step === 6 && <div className="wl-body">
      <div className="wl-hay"><HaydenBot size={150} act="run" /></div>
      <div className="wl-build" aria-hidden="true">{Array.from({ length: 7 }, (_, i) => <span key={i} style={{ animationDelay: `${i * 0.22}s` }} />)}<i style={{ animationDelay: '1.6s' }}><Icon name="badge" /></i></div>
      <h2 className="wl-q">{weeks} weeks</h2>
      <p className="wl-s">{a.date ? `to your ${name} · ${crewDateLong(a.date)}` : 'Your road, starting today'}</p>
    </div>}
  </div>
}
