// The pledge (BadgeFit, lib/police/pledge.js): the card that says when you sit the test and when
// you train, signed by holding the button for a second. The last step of the welcome, and in
// My PCT, where it can be taken down at any time. Your crew sees that you pledged, nothing more.
import { useRef, useState } from 'react'
import { useStore } from '../store/useStore.js'
import { useUI } from '../store/useUI.js'
import { todayISO } from '../lib/format.js'
import { pledgeText, pledgeSub, signPatch, unsignPatch, hasPledged } from '../lib/police/pledge.js'
import { beep, beepVolume } from '../lib/police/bot-voice.js'
import { HaydenMood } from './HaydenBot.jsx'
import Icon from './Icon.jsx'
import '../road.css'

const HOLD_MS = 900

/** The card itself. `P` the police profile it speaks for; `onSigned` after the hold. */
export function PledgeCard({ P, fresh = false, signed = false, onSigned }) {
  const [holding, setHolding] = useState(false)
  const t = useRef(null)
  const done = () => { setHolding(false); try { navigator.vibrate?.([30, 60, 30]) } catch { /* none */ } try { beep('proud', beepVolume(useStore.getState().S.police)) } catch { /* no sound */ } onSigned?.() }
  const down = e => { if (signed) return; e.preventDefault(); setHolding(true); t.current = setTimeout(done, HOLD_MS) }
  const up = () => { if (signed) return; clearTimeout(t.current); setHolding(false) }
  return <div className="pl">
    <span className="pl-badge" aria-hidden="true"><Icon name="badge" /></span>
    <p className="pl-k">I'm in</p>
    <p className="pl-t">{pledgeText(P)}</p>
    <p className="pl-s">{pledgeSub(P, { fresh })}</p>
    <button type="button" className={'pl-sign' + (holding ? ' holding' : '') + (signed ? ' done' : '')} onPointerDown={down} onPointerUp={up} onPointerLeave={up} onPointerCancel={up}
      onKeyDown={e => { if (!signed && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); done() } }}
      aria-label={signed ? 'Signed' : 'Hold to sign your pledge'}>
      <svg className="pl-ring" viewBox="0 0 90 90" aria-hidden="true"><circle cx="45" cy="45" r="42" /></svg>
      <Icon name={signed ? 'check' : 'fingerprint'} />
    </button>
  </div>
}

/** My PCT: your pledge, signed or not; signed, it can be taken down. */
function PledgeSheet({ close }) {
  const P = useStore(s => s.S.police) || {}
  const setP = patch => useStore.getState().update(s => { s.police = { ...(s.police || {}), ...patch } })
  const signed = hasPledged(P)
  return <div className="pl-sheet">
    <PledgeCard P={P} signed={signed} onSigned={() => setP(signPatch(P, todayISO()))} />
    {signed && <div className="pl-said"><HaydenMood mood="proud" size={44} head /><p className="hq-bubble">Said it on {new Date(P.pledge.at + 'T12:00:00').toLocaleDateString('en-AU', { day: 'numeric', month: 'long' })}. Your crew can see you're in.</p></div>}
    {signed && <button type="button" className="pl-down" onClick={() => { setP(unsignPatch()); close(); useUI.getState().toast('Pledge taken down') }} aria-label="Take the pledge down"><Icon name="undo" /></button>}
  </div>
}

export const openPledge = () => useUI.getState().openSheet(close => <PledgeSheet close={close} />)
