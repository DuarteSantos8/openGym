import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { useStore } from '../store/useStore.js'
import { useUI } from '../store/useUI.js'
import { t } from '../lib/i18n.js'
import { REST_MAX } from '../lib/duration.js'
import { ltrRun } from '../lib/bidi.js'
import { durationSheet } from './DurationWheel.jsx'
import { Button } from './ui.jsx'
import Icon from './Icon.jsx'
import { SeasonDeco } from './Seasonal.jsx'

const clock = sec => Math.floor(sec / 60) + ':' + String(sec % 60).padStart(2, '0')

// The clock is a button: a tap opens the wheel at the time that is left, for a rest that wants
// to be a round 2:00 rather than eight taps of +15. 0:00 ends the rest, like Skip. What is left
// is read again at Done, since the rest kept counting while the wheel was open. Done on a wheel
// nobody turned changes nothing: the rest keeps the seconds it counted down meanwhile, and one
// that ran out (or a switch-sides pause that ended) is not started again.
export function adjustRestSheet() {
  const tm = useUI.getState().timer
  if (!tm) return
  const opened = tm.ready ? 0 : Math.min(tm.left, REST_MAX)
  durationSheet({
    title: t('Time left'), value: opened, max: REST_MAX, off: t('Skip'),
    footer: t('Scroll to 0:00 to end the rest now.'),
    onDone: v => applyRestLeft(v, opened),
  })
}

// What the wheel's Done does to the rest as it is by then: a new time left, the rest ended at
// 0:00, or a fresh rest when the old one has run out (Ready) or was skipped meanwhile.
export function applyRestLeft(v, opened) {
  if (opened !== undefined && v === opened) return
  const ui = useUI.getState()
  const now = ui.timer
  if (!now) { if (v > 0) ui.startRest(v); return }
  if (v <= 0) { ui.skipRest(); return }
  if (now.ready) { ui.startRest(v, now.forIdx, { forSet: now.forSet, rest: now.rk }); return }
  if (v !== now.left) ui.addRest(v - now.left)
}

// One bar, two meanings: the rest countdown between sets, and the work countdown during a
// timed set (issue #16). They are mutually exclusive by construction — startWork() stops any
// running rest — so the bar can never have to show both, and a work set gets its own colour
// plus a "Done" that logs the time actually held.
//
// v1.3.11: on the workout screen (which has no tab bar, see App.jsx) the bar is docked at the
// bottom edge instead of floating as a card over the next set's row, and it is one row: the
// clock (tap to set it), then −15 s, +15 s, pause and Skip. The progress runs along its top edge,
// so it takes no width from the buttons. Elsewhere it sits on top of the tab bar.
// Skip's label, when the longer of Skip and Dismiss would not fit beside the other buttons
// (German or Russian on a 390 px phone): an icon then, named in full for a screen reader, rather
// than "Überspr…". Measured from hidden copies of both labels, so the choice is the same for
// counting and Ready and the row never reflows between them.
function useSkipFits(actsRef, deps) {
  const [fits, setFits] = useState(true)
  useLayoutEffect(() => {
    const acts = actsRef.current
    if (!acts) return
    const measure = () => {
      const skip = acts.querySelector('.skip')
      const probes = [...acts.querySelectorAll('.skip-probe > span')]
      if (!skip || !probes.length) return
      const need = Math.max(...probes.map(p => p.getBoundingClientRect().width))
      const cs = getComputedStyle(skip)
      const pad = parseFloat(cs.paddingLeft) + parseFloat(cs.paddingRight) + parseFloat(cs.borderLeftWidth) + parseFloat(cs.borderRightWidth)
      const others = [...acts.children].filter(c => c !== skip).reduce((sum, c) => sum + c.getBoundingClientRect().width, 0)
      const gap = parseFloat(getComputedStyle(acts).columnGap) || 0
      const room = acts.clientWidth - others - gap * (acts.children.length - 1)
      setFits(!(need > 0) || need + (pad || 0) <= room + 0.5)
    }
    measure()
    if (typeof ResizeObserver === 'undefined') return
    const ro = new ResizeObserver(measure)
    ro.observe(acts)
    return () => ro.disconnect()
  }, deps)
  return fits
}

// Timed holds that run themselves (lib/auto-holds.js): the chain's own controls, a second row under
// the clock of the count-in and of the hold. Pause holds whichever clock runs, Restart takes the
// hold back to its count-in (nothing logged for the try it drops), Stop auto ends the chain and
// leaves the rest of the workout as it always was. Big enough for a thumb mid-plank.
function AutoRow({ paused, restart = true }) {
  const { pauseAuto, resumeAuto, restartHold, stopAuto } = useUI.getState()
  return (
    <div className="autorow" role="group" aria-label={t('Timed holds start by themselves')}>
      <Button size="sm" icon={paused ? 'play' : 'pause'} aria-pressed={!!paused}
        onClick={() => (paused ? resumeAuto() : pauseAuto())}>{t(paused ? 'Resume' : 'Pause')}</Button>
      {restart && <Button size="sm" icon="reset" onClick={() => restartHold()}>{t('Restart')}</Button>}
      <Button size="sm" icon="xmark" onClick={() => stopAuto()}>{t('Stop auto')}</Button>
    </div>
  )
}

export default function RestTimer() {
  const timer = useUI(s => s.timer)
  const work = useUI(s => s.work)
  const countIn = useUI(s => s.countIn)
  const autoSay = useUI(s => s.autoSay)
  // The actions never change: reading them by subscribing to all of useUI drew the bar again for
  // every toast, sheet and flash (@cubetes, #2151).
  const { addRest, skipRest, pauseRest, resumeRest, finishWorkEarly, stopWork, resumeWork, goNow, stopAuto } = useUI.getState()
  const on = countIn || work || timer
  // Which side the hold in the bar is on: only that, or every digit typed in the workout drew it again.
  const owner = countIn?.owner || work?.owner
  const side = useStore(s => (owner ? s.S.active?.entries?.[owner.idx]?.sets?.[owner.i]?.side : null))
  const sideName = side === 'L' ? t('Left') : side === 'R' ? t('Right') : ''
  const actsRef = useRef(null)
  const skipFits = useSkipFits(actsRef, [!!timer && !work, t('Skip'), t('Close')])
  // The page keeps room at its bottom for the bar (index.css body.resting), so the last set and
  // the Finish button can scroll clear of it.
  useEffect(() => {
    document.body.classList.toggle('resting', !!on)
    return () => document.body.classList.remove('resting')
  }, [!!on])
  // A rest that ran out counts on from its end (#1979): "+0:23" says how long you have been
  // standing around, Ready says it under the clock. Its own once-a-second tick, since the
  // rest's clock stops at Ready. Switched off in Settings (#2063), it only says Ready.
  const countOn = useStore(s => s.S.restCountOn !== false)
  const readyAt = countOn && timer?.ready && !work && !countIn ? timer.endsAt : null
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    if (readyAt == null) return
    // Nobody reads it with the app out of sight; it is right again as the page comes back (Elapsed.jsx).
    const look = () => { if (!document.hidden) setNow(Date.now()) }
    look()
    const id = setInterval(look, 1000)
    document.addEventListener('visibilitychange', look)
    return () => { clearInterval(id); document.removeEventListener('visibilitychange', look) }
  }, [readyAt])
  // The count-in's "3", "2", "1", "Go!", read out politely. Always in the page, in the same place,
  // so it is not a new region each time the bar changes from count-in to hold (a screen reader
  // reads a region that changes, not one that arrives with its words already in it).
  const say = <span className="vh" role="status" aria-live="polite">{autoSay}</span>
  if (!on) return say
  // Which side a per-side hold is on, in front of its name: the end of a long name is cut.
  const sided = name => (sideName ? sideName + ' · ' + name : name)
  const pct = Math.max(0, Math.min(100, ((on.left ?? on.total) / on.total) * 100))

  if (countIn) {
    const n = countIn.left ?? countIn.total
    const name = sided(countIn.owner?.label || '')
    return <>{say}
      <div id="timer" className={'countin auto' + (countIn.paused ? ' paused' : '')}>
        <div className="bar" aria-hidden="true"><i style={{ transform: `scaleX(${pct / 100})` }} /></div>
        <div className="tclock">
          <span className="t" key={n} aria-hidden="true">{n}</span>
          <span className="lbl">{countIn.waiting ? t('Waiting till you close that') : t('Get ready: {0}', name)}</span>
        </div>
        <div className="acts">
          <Button size="sm" variant="primary" icon="play" onClick={goNow}>{t('Go now')}</Button>
        </div>
        <AutoRow paused={countIn.paused} />
      </div>
    </>
  }
  // The bar shrinks by transform, not width: a width transition lays the page out again on every
  // frame of every rest (~45 layouts a second), a scaled bar is the compositor's alone.

  // A hold that runs itself trades Cancel for the chain's row: Restart and Stop auto cover it.
  if (work) return <>{say}
    <div id="timer" className={'working' + (work.auto ? ' auto' : '') + (work.paused ? ' paused' : '')}>
      <div className="bar" aria-hidden="true"><i style={{ transform: `scaleX(${pct / 100})` }} /></div>
      <div className="tclock">
        <span className="t">{work.left <= 0 && work.overtime ? ltrRun('+' + clock(-work.left)) : clock(work.left)}</span>
        {work.label && <span className="lbl">{work.paused ? t('Paused') + ' · ' + sided(work.label) : sided(work.label)}</span>}
      </div>
      <div className="acts">
        {!work.auto && <Button size="sm" onClick={stopWork}>{t('Cancel')}</Button>}
        {/* Paused, then "Stop auto": the chain's row and its Resume are gone, the hold still waits (#2106). */}
        {!work.auto && work.paused && <Button size="sm" className="pause" icon="play" aria-label={t('Resume')} onClick={() => resumeWork()} />}
        <Button size="sm" variant="primary" icon="check" onClick={() => finishWorkEarly()}>{t('Done')}</Button>
      </div>
      {work.auto && <AutoRow paused={work.paused} />}
    </div>
  </>
  // −15 and +15 sit together in number-line order; Skip is pushed to the far edge, away from the
  // button you tap to buy more time. Pause sits between them as an icon (#193): it holds the
  // time, it neither adds nor ends it. A rest that is over has nothing left to hold, so Ready
  // offers no pause, but its slot stays (an invisible stand-in) and Skip is as wide as Dismiss
  // (both labels share one cell, one of them hidden), and the clock keeps room for the other of
  // its two faces (data-alt, a hidden line in index.css): the row never reflows when the rest
  // turns Ready, so a thumb on +15 never lands on −15.
  const label = timer.kind === 'switch' ? t('Switch sides') : timer.ready && countOn ? t('Ready') : timer.paused ? t('Paused') : t('Rest')
  const over = timer.ready && Number.isFinite(timer.endsAt) ? Math.max(0, Math.floor((now - timer.endsAt) / 1000)) : 0
  // A rest before a hold that starts by itself says which one, and offers Stop auto under the
  // rest's own buttons (which keep their places: Pause, +15 s and Skip are the chain's for a rest).
  const autoNext = !timer.ready && timer.autoNext
  return <>{say}
    <div id="timer" data-tour="rest" style={{ '--rest-p': pct / 100 }} className={'rest' + (timer.paused ? ' paused' : '') + (timer.kind === 'switch' ? ' switch' : '') + (timer.ready ? ' ready' : '') + (autoNext ? ' auto' : '')}>
      <div className="bar" aria-hidden="true"><i style={{ transform: `scaleX(${pct / 100})` }} /></div>
      <SeasonDeco spot="rest-timer" workout />
      <button type="button" className="tclock" onClick={adjustRestSheet}
        aria-label={(timer.ready ? t('Ready') : clock(timer.left)) + '. ' + t('Change the time left')}>
        {countOn
          ? <span className="t" aria-hidden={timer.ready ? 'true' : undefined} data-alt={timer.ready ? '0:00' : '+0:00'}>{timer.ready ? ltrRun('+' + clock(over)) : clock(timer.left)}</span>
          : <span className="t" role={timer.ready ? 'status' : undefined} data-alt={timer.ready ? '0:00' : t('Ready')}>{timer.ready ? t('Ready') : clock(timer.left)}</span>}
        <span className="lbl" role={timer.ready && countOn ? 'status' : undefined}>{label}<Icon name="chevronDown" /></span>
      </button>
      <div className="acts" ref={actsRef}>
        <Button size="sm" className="adj" icon="minus" aria-label={t('Less time') + ', ' + t('{0} seconds', 15)} onClick={() => addRest(-15)}>15s</Button>
        <Button size="sm" className="adj" icon="plus" aria-label={t('More time') + ', ' + t('{0} seconds', 15)} disabled={!timer.ready && timer.left >= REST_MAX} onClick={() => addRest(15)}>15s</Button>
        {timer.ready
          ? <Button size="sm" className="pause-slot" icon="pause" disabled tabIndex={-1} aria-hidden="true" />
          : <Button size="sm" className="pause" icon={timer.paused ? 'play' : 'pause'}
            aria-label={t(timer.paused ? 'Resume' : 'Pause')} aria-pressed={!!timer.paused}
            onClick={timer.paused ? resumeRest : pauseRest} />}
        <button type="button" className={'btn primary sm skip' + (skipFits ? '' : ' icon-only')} onClick={() => skipRest()}
          aria-label={skipFits ? undefined : t(timer.ready ? 'Close' : 'Skip')}>
          {skipFits
            ? <span><span className="on">{t(timer.ready ? 'Close' : 'Skip')}</span>
              <span className="off" aria-hidden="true">{t(timer.ready ? 'Skip' : 'Close')}</span></span>
            : <Icon name={timer.ready ? 'xmark' : 'skipForward'} />}
          <span className="skip-probe" aria-hidden="true"><span>{t('Skip')}</span><span>{t('Close')}</span></span>
        </button>
      </div>
      {autoNext && (
        <div className="autorow next">
          <span className="up">{t('Up next: {0}, starts by itself', autoNext)}</span>
          <Button size="sm" icon="xmark" onClick={stopAuto}>{t('Stop auto')}</Button>
        </div>
      )}
    </div>
  </>
}
