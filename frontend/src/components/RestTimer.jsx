import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { useUI } from '../store/useUI.js'
import { t } from '../lib/i18n.js'
import { REST_MAX } from '../lib/duration.js'
import { durationSheet } from './DurationWheel.jsx'
import { Button } from './ui.jsx'
import Icon from './Icon.jsx'
import { SeasonDeco } from './Seasonal.jsx'
import { useStore } from '../store/useStore.js'
import { exOr } from '../lib/exercises.ts'
import { exerciseNameClass, exerciseNameFor } from '../lib/i18n.js'
import { lastEntryFor, pinnedNoteFor, setLabel, supersetUnits, unitOf } from '../lib/history.ts'
import { isWarmupRow, setNumberAt } from '../lib/workout-model.ts'
import { nextOpenSet } from '../lib/workout-keys.js'
import { exView } from '../lib/ex-unit.js'
import { sessionGymView } from '../lib/gym-inventory.ts'
import { sessionHistory } from '../lib/backfill.js'
import { baseWeightFor, inventoryFor, loadKindFor, rowLoad } from '../lib/plates.ts'
import { plateText } from '../lib/plate-text.js'
import { usesBar } from '../lib/bar.ts'
import { speedUnitOf } from '../lib/speed.js'
import { isOn } from '../lib/modules.js'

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
// One rounded bar near the bottom edge (on top of the tab bar where there is one, see App.jsx):
// a handle that opens what comes next, then the clock (tap to set it), −15 s, +15 s, pause and
// Skip in one row. The clock is the progress: no line repeats it.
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

// What the rest is for, behind the bar's handle: the next set with its plates, what it was last
// time and the note for it. In a superset every member of the round, the ticked ones stepped back.
// It reads the session as the exercise's own row does (its weight unit, the gym you are at).
function UpNext() {
  const live = useStore(s => s.S)
  const entries = live.active?.entries
  const next = nextOpenSet(entries, live.active?.cur)
  if (!next) return <div className="un-t">{t('All sets done')}</div>
  const unit = unitOf(supersetUnits(entries), next.idx)
  const n = setNumberAt(entries[next.idx].sets, next.i), warm = isWarmupRow(entries[next.idx].sets[next.i])
  return <>
    <div className="small muted">{t('Up next')}{unit.length > 1 && ' · ' + t('Superset')}</div>
    {unit.map(idx => {
      const S = exView(sessionGymView(live), entries[idx].id), entry = S.active.entries[idx]
      const i = idx === next.idx ? next.i : entry.sets.findIndex((s, k) => isWarmupRow(s) === warm && setNumberAt(entry.sets, k) === n)
      const set = entry.sets[i]
      if (!set) return null
      const ex = exOr(entry.id), cfg = { ...(entry.target || {}), id: entry.id }
      const base = baseWeightFor(S, entry.id)
      const load = isOn(S, 'plates') && !set.sides ? rowLoad(loadKindFor(S, cfg), set.w, base, inventoryFor(S)) : null
      const last = lastEntryFor(sessionHistory(S), entry.id, entry.rid)
      const note = entry.note || cfg.note || pinnedNoteFor(S, entry.id)?.note
      return <div key={idx} className={'un-row' + (set.done ? ' done' : '')}>
        <div className={'un-t ' + exerciseNameClass(ex)}>{exerciseNameFor(ex)} <span className="muted">· {warm ? t('Warm-up {0}', n) : t('Set {0}', n)}</span></div>
        <div className="un-v">{setLabel(entry.id, set, entry.target, speedUnitOf(S), S.unit)}</div>
        {load && <div className="small muted">{plateText(load, { unit: S.unit, base, first: true, bar: usesBar(ex) })}</div>}
        {last && <div className="small muted">{t('Last time: {0}', last.sets.map(s => setLabel(entry.id, s, last.target, speedUnitOf(S))).join(', '))}</div>}
        {note && <div className="small muted">{note}</div>}
      </div>
    })}
  </>
}

export default function RestTimer() {
  // Open or not is yours: it stays as you left it from one rest to the next.
  const [open, setOpen] = useState(false)
  const inWorkout = useStore(s => !!s.S.active?.entries?.length)
  const timer = useUI(s => s.timer)
  const work = useUI(s => s.work)
  const countIn = useUI(s => s.countIn)
  const autoSay = useUI(s => s.autoSay)
  const { addRest, skipRest, pauseRest, resumeRest, finishWorkEarly, stopWork, goNow, stopAuto } = useUI()
  const on = countIn || work || timer
  const actsRef = useRef(null)
  const skipFits = useSkipFits(actsRef, [!!timer && !work, t('Skip'), t('Dismiss')])
  // The page keeps room at its bottom for the bar (index.css body.resting), so the last set and
  // the Finish button can scroll clear of it.
  useEffect(() => {
    document.body.classList.toggle('resting', !!on)
    return () => document.body.classList.remove('resting')
  }, [!!on])
  // A rest that ran out counts on from its end (#1979): "+0:23" says how long you have been
  // standing around, Ready says it under the clock. Its own once-a-second tick, since the
  // rest's clock stops at Ready.
  const readyAt = timer?.ready && !work && !countIn ? timer.endsAt : null
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    if (readyAt == null) return
    setNow(Date.now())
    const id = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(id)
  }, [readyAt])
  // The count-in's "3", "2", "1", "Go!", read out politely. Always in the page, in the same place,
  // so it is not a new region each time the bar changes from count-in to hold (a screen reader
  // reads a region that changes, not one that arrives with its words already in it).
  const say = <span className="vh" role="status" aria-live="polite">{autoSay}</span>
  if (!on) return say
  const pct = Math.max(0, Math.min(100, ((on.left ?? on.total) / on.total) * 100))

  if (countIn) {
    const n = countIn.left ?? countIn.total
    const name = countIn.owner?.label || ''
    return <>{say}
      <div id="timer" className={'countin auto' + (countIn.paused ? ' paused' : '')}>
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

  // A hold that runs itself trades Cancel for the chain's row: Restart and Stop auto cover it.
  if (work) return <>{say}
    <div id="timer" className={'working' + (work.auto ? ' auto' : '') + (work.paused ? ' paused' : '')}>
      <div className="tclock">
        <span className="t">{work.left <= 0 && work.overtime ? '+' + clock(-work.left) : clock(work.left)}</span>
        {work.label && <span className="lbl">{work.paused ? t('Paused') + ' · ' + work.label : work.label}</span>}
      </div>
      <div className="acts">
        {!work.auto && <Button size="sm" onClick={stopWork}>{t('Cancel')}</Button>}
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
  const label = timer.kind === 'switch' ? t('Switch sides') : timer.ready ? t('Ready') : timer.paused ? t('Paused') : t('Rest')
  const over = timer.ready && Number.isFinite(timer.endsAt) ? Math.max(0, Math.floor((now - timer.endsAt) / 1000)) : 0
  // A rest before a hold that starts by itself says which one, and offers Stop auto under the
  // rest's own buttons (which keep their places: Pause, +15 s and Skip are the chain's for a rest).
  const autoNext = !timer.ready && timer.autoNext
  return <>{say}
    <div id="timer" data-tour="rest" style={{ '--rest-p': pct / 100 }} className={'rest' + (timer.paused ? ' paused' : '') + (timer.kind === 'switch' ? ' switch' : '') + (timer.ready ? ' ready' : '') + (autoNext ? ' auto' : '')}>
      <SeasonDeco spot="rest-timer" workout />
      {inWorkout && <button type="button" className="rest-handle" aria-expanded={open} aria-controls="rest-next"
        aria-label={t('Up next')} title={t('Up next')} onClick={() => setOpen(o => !o)}><i /></button>}
      {inWorkout && open && <div id="rest-next" className="rest-next"><UpNext /></div>}
      <button type="button" className="tclock" onClick={adjustRestSheet}
        aria-label={(timer.ready ? t('Ready') : clock(timer.left)) + '. ' + t('Change the time left')}>
        <span className="t" aria-hidden={timer.ready ? 'true' : undefined} data-alt={timer.ready ? '0:00' : '+0:00'}>{timer.ready ? '+' + clock(over) : clock(timer.left)}</span>
        <span className="lbl" role={timer.ready ? 'status' : undefined}>{label}<Icon name="chevronDown" /></span>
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
          aria-label={skipFits ? undefined : t(timer.ready ? 'Dismiss' : 'Skip')}>
          {skipFits
            ? <span><span className="on">{t(timer.ready ? 'Dismiss' : 'Skip')}</span>
              <span className="off" aria-hidden="true">{t(timer.ready ? 'Skip' : 'Dismiss')}</span></span>
            : <Icon name={timer.ready ? 'xmark' : 'skipForward'} />}
          <span className="skip-probe" aria-hidden="true"><span>{t('Skip')}</span><span>{t('Dismiss')}</span></span>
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
