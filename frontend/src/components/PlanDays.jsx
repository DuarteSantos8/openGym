// The plan, a day at a time (BadgeFit Plan): the day in focus opened with its exercises as
// pictures, and the next two days below it. Swipe the day left or right (or use the arrows) to
// move a day at a time, across weeks; a day gone by is greyed, with a tick when it was trained.
// Every day is read from the schedule as it really is (lib/police/today-now.js: a swap, a removal
// or an added workout included), so Plan and Home always say the same thing. Hold a picture to
// take that exercise out of the workout; + adds one. Changing a day is the swap button.
// "Week" is the same screen for all seven days: the tiles, and the tapped day opened as the big
// card with the same hold-to-edit, + and swap button. Nothing new to learn.
import { DEMO } from '../lib/demo.js'
import { useEffect, useRef, useState } from 'react'
import { useStore } from '../store/useStore.js'
import { todayISO, isoOf } from '../lib/format.js'
import { EXIDX } from '../lib/exercises.js'
import { exerciseNameFor, exerciseNameClass } from '../lib/i18n-core.js'
import { buildCombinedEntries } from '../lib/session-merge.js'
import { runById, runMinutes } from '../lib/police/runs.js'
import { runLengthSheet } from './RunLength.jsx'
import { menuSheet, exercisePicker, dayOverrideSheet, confirmSheet, startFlow } from '../sheets.jsx'
import { effectiveRoutineIds } from '../lib/history.js'
import { countIn, actForRoutine } from './CountIn.jsx'
import { reopenPatch } from '../lib/police/reopen.js'
import { Thumb } from './Media.jsx'
import Icon from './Icon.jsx'
import { swallowNextClick } from '../lib/swallow-click.js'
import { useUI } from '../store/useUI.js'
import { mondayOf, weekDays } from '../lib/police/week-edit.js'
import { shareWeekSheet } from './ShareWeek.jsx'
import { dayInfo } from '../lib/police/day-info.js'

/** Sets and reps (or seconds) of one exercise in a routine, as a plan: two steppers and Save. */
function SetsReps({ close, r, i, ex }) {
  const cur = (useStore.getState().S.routines || []).find(y => y.id === r.id)?.ex?.[i] || {}
  const timed = cur.mode === 'time'
  const [sets, setSets] = useState(cur.sets || 3)
  const [n, setN] = useState(timed ? cur.sec || 30 : cur.reps || 10)
  const step = timed ? 5 : 1
  const save = () => {
    useStore.getState().update(s => {
      const y = (s.routines || []).find(z => z.id === r.id)
      const e = y?.ex?.[i]
      if (!e) return
      e.sets = sets
      if (timed) e.sec = n
      else { e.reps = n; if (e.repsMin != null) e.repsMin = Math.max(1, Math.min(e.repsMin, n)) }
    })
    close()
  }
  const row = (label, v, set, d, min, max) => <div className="sr-row"><b>{label}</b>
    <button onClick={() => set(Math.max(min, v - d))} aria-label={'Fewer ' + label.toLowerCase()}><Icon name="minus" /></button>
    <span>{v}</span>
    <button onClick={() => set(Math.min(max, v + d))} aria-label={'More ' + label.toLowerCase()}><Icon name="plus" /></button></div>
  return <div className="sr">
    <h3 className="capitalize">{exerciseNameFor(ex)}</h3>
    {row('Sets', sets, setSets, 1, 1, 10)}
    {row(timed ? 'Seconds' : 'Reps', n, setN, step, timed ? 5 : 1, timed ? 600 : 50)}
    <button className="pf-go" onClick={save}>Save</button>
  </div>
}

const DAY = 86400000
// Every run and walk shows the same picture: the catalogue's run (one picture, easy to read).
const RUN_PIC = '0685'
export const shiftISO = (iso, n) => isoOf(new Date(Date.parse(iso + 'T12:00:00') + n * DAY))
const label = (iso, today) => (iso === today ? 'Today' : iso === shiftISO(today, 1) ? 'Tomorrow' : iso === shiftISO(today, -1) ? 'Yesterday'
  : new Date(iso + 'T12:00:00').toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'short' }))

// A day's short word on a tile: Today, Tmrw, or Mon, Tue.
const dayWord = (iso, today) => (iso === today ? 'Today' : iso === shiftISO(today, 1) ? 'Tmrw' : new Date(iso + 'T12:00:00').toLocaleDateString(undefined, { weekday: 'short' }))

// What a day is lives in lib/police/day-info.js (the Road reads it too); kept here for ShareWeek.
export { dayInfo }

/** Where to move item `from` so it lands in front of `to` (or last, for `to` past the end). */
export function moveTo(list, from, to) {
  const out = list.slice()
  if (from < 0 || from >= out.length) return out
  const [it] = out.splice(from, 1)
  out.splice(Math.max(0, Math.min(out.length, to > from ? to - 1 : to)), 0, it)
  return out
}

// An exercise's picture on a day. A double tap opens its menu; a hold of one second (a buzz) lifts
// it, and dragging it in front of another picture moves it there in the routine. A move before
// the second is up is a scroll, and nothing happens.
const DOUBLE_TAP_MS = 320
function Pic({ ex, onHold, onMove, idx, faint = false }) {
  const t = useRef(null), lift = useRef(null), g = useRef(null), me = useRef(null), lastTap = useRef(0)
  const [drag, setDrag] = useState(null)
  const clear = () => { clearTimeout(t.current); clearTimeout(lift.current); t.current = lift.current = null }
  // A finger held down on a lifted picture must not scroll the page under it.
  useEffect(() => {
    const el = me.current
    if (!el) return
    const stop = e => { if (g.current?.lifted) e.preventDefault() }
    el.addEventListener('touchmove', stop, { passive: false })
    return () => el.removeEventListener('touchmove', stop)
  }, [])
  const down = e => {
    g.current = { x: e.clientX, y: e.clientY, at: Date.now(), lifted: false }
    if (onMove) lift.current = setTimeout(() => {
      if (!g.current) return
      g.current.lifted = true; g.current.menu = false
      try { navigator.vibrate?.([20, 40, 20]) } catch { /* none */ }
      me.current?.setPointerCapture?.(e.pointerId)
      setDrag({ dx: 0, dy: 0 })
    }, 1000)
  }
  const move = e => {
    const s = g.current
    if (!s) return
    if (s.lifted) { e.stopPropagation(); setDrag({ dx: e.clientX - s.x, dy: e.clientY - s.y }); return }
    if (Math.hypot(e.clientX - s.x, e.clientY - s.y) > 10) { clear(); g.current = null }
  }
  const up = e => {
    const s = g.current; g.current = null
    clear()
    if (!s) return
    if (s.lifted) {
      e.stopPropagation()   // not a swipe to the next day (the day card's own swipe)
      swallowNextClick()
      setDrag(null)
      // The picture under the finger, the dragged one aside, is where it goes in front of.
      me.current.style.visibility = 'hidden'
      const under = document.elementFromPoint(e.clientX, e.clientY)?.closest?.('[data-pic]')
      me.current.style.visibility = ''
      const to = under ? Number(under.dataset.pic) + (e.clientX > under.getBoundingClientRect().left + under.offsetWidth / 2 ? 1 : 0) : null
      if (to != null && to !== idx && to !== idx + 1) onMove(idx, to)
      return
    }
    // A tap: the second one close behind the first opens the menu.
    const now = Date.now()
    if (now - s.at < 400) {
      if (now - lastTap.current < DOUBLE_TAP_MS) { lastTap.current = 0; swallowNextClick(); onHold() }
      else lastTap.current = now
    }
  }
  return <figure ref={me} data-pic={idx} className={(faint ? 'faint' : '') + (drag ? ' lifted' : '')}
    style={drag ? { transform: `translate(${drag.dx}px, ${drag.dy}px) scale(1.08)`, zIndex: 30, position: 'relative' } : undefined}
    onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={() => { clear(); g.current = null; setDrag(null) }}
    onContextMenu={e => e.preventDefault()}>
    <Thumb ex={ex} /><figcaption className={exerciseNameClass(ex)}>{exerciseNameFor(ex)}</figcaption>
  </figure>
}


export default function PlanDays({ first = null }) {
  const S = useStore(s => s.S)
  const update = useStore(s => s.update)
  const member = !!useStore(s => s.user) || DEMO
  const today = todayISO()
  // Back no further than the plan's first day (or today, for a plan that starts next week).
  const floor = [S.police?.start || today, today].sort()[0]
  const [focus, setFocus] = useState(today)
  // Three days (the default) or the whole week: the week of the day in focus.
  const [view, setView] = useState('days')
  // A day (or, in Week, a week) back or on; never before the plan's first day.
  const go = n => setFocus(f => { const to = shiftISO(f, n); return to < floor ? (n < -1 ? floor : f) : to })
  // A swipe on the day: right goes back a day, left goes forward.
  const sw = useRef(null)
  const down = e => { sw.current = { x: e.clientX, y: e.clientY } }
  const up = e => {
    const s = sw.current; sw.current = null
    if (!s) return
    const dx = e.clientX - s.x, dy = e.clientY - s.y
    if (Math.abs(dx) > 60 && Math.abs(dx) > Math.abs(dy) * 1.8) go(dx > 0 ? -1 : 1)
  }
  const removeEx = (r, i) => update(s => { const x = (s.routines || []).find(y => y.id === r.id); if (x) x.ex = x.ex.filter((_, j) => j !== i) })
  // Untick today's done plan: the day is offered again on Home (lib/police/reopen.js).
  const reopen = iso => confirmSheet({
    title: 'Train this again?', message: 'Today goes back to not done, so you can do it again. What you logged stays in your stats.',
    confirmText: 'Untick',
    onConfirm: () => useStore.getState().update(s => { s.police = { ...(s.police || {}), ...reopenPatch(s.police, iso, Date.now(), todayISO()) } }),
  })
  const reorder = (r, from, to) => update(s => { const y = (s.routines || []).find(z => z.id === r.id); if (y) y.ex = moveTo(y.ex, from, to) })
  // Members can swap an exercise for another (the picker suggests ones like it); a guest's plan
  // keeps its exercises.
  const swap = (r, i, ex) => { const picker = exercisePicker(x => {
    update(s => { const y = (s.routines || []).find(z => z.id === r.id); if (y?.ex?.[i]) y.ex[i] = { ...y.ex[i], id: x.id } })
    picker.close()
  }, { title: 'Swap ' + exerciseNameFor(ex), like: ex.id }) }
  const hold = (r, i, ex) => menuSheet({ title: exerciseNameFor(ex), titleClass: exerciseNameClass(ex), items: [
    member && { icon: 'swap', label: 'Swap exercise', onClick: () => swap(r, i, ex) },
    { icon: 'slider', label: 'Change sets and reps', onClick: () => useUI.getState().openSheet(close => <SetsReps close={close} r={r} i={i} ex={ex} />) },
    { icon: 'trash', danger: true, label: 'Remove from this workout', onClick: () => removeEx(r, i) },
    { icon: 'xmark', label: 'Keep it', onClick: () => {} },
  ] })
  // A run's time for one day (lib/police/run-routines.js reads P.runLen): minutes, 'open', or the
  // plan's own again. Kept a month, so the list never grows.
  const pickRunLength = (iso, run) => runLengthSheet({
    minutes: runMinutes(run), open: !!run.open, planned: runMinutes(runById(run.id) || run),
    onPick: v => update(s => {
      const keep = Object.fromEntries(Object.entries(s.police?.runLen || {}).filter(([k]) => k >= shiftISO(today, -31) && k !== iso))
      s.police = { ...(s.police || {}), runLen: v == null ? keep : { ...keep, [iso]: { id: run.id, v } } }
    }),
  })
  // The + on a run or walk day: the exercise goes into that day's own small routine ("Extras"),
  // trained with the run (lib/history.js effectiveRoutineIds). Only that date changes.
  const addExtra = iso => { const picker = exercisePicker(x => {
    update(s => {
      s.police = s.police || {}
      const have = [].concat(s.police.extra?.[iso] || []).map(id => (s.routines || []).find(r => r.id === id)).find(Boolean)
      const cfg = { id: x.id, sets: 3, mode: 'reps', repsMin: 10, reps: 12, prog: 'double', weight: 0 }
      if (have) { have.ex = [...have.ex, cfg]; return }
      const id = 'x' + iso.replace(/-/g, '') + Math.random().toString(36).slice(2, 6)
      s.routines = [...(s.routines || []), { id, name: 'Extras', ex: [cfg] }]
      s.police = { ...s.police, extra: { ...(s.police.extra || {}), [iso]: [id] } }
    })
    picker.close()
  }, { title: 'Add to this day' }) }
  const add = r => { const picker = exercisePicker(x => {
    update(s => { const y = (s.routines || []).find(z => z.id === r.id); if (y) y.ex = [...y.ex, { id: x.id, sets: 3, mode: 'reps', repsMin: 10, reps: 12, prog: 'double', weight: 0 }] })
    picker.close()
  }, { title: 'Add to ' + r.name }) }
  // A day opened as the big card: its pictures (hold to edit, drag to reorder, + to add), Start
  // today, and the swap button for the whole day. The same card in 3 days and in Week.
  const card = iso => {
    const d = dayInfo(S, iso)
    const past = iso < today
    return <div key={iso} data-noswipe className={'pd-focus pfk-' + d.kind + (past ? ' past' : '')} onPointerDown={view === 'days' ? down : undefined} onPointerUp={view === 'days' ? up : undefined}>
      <div className="pd-h">
        <span className="pd-m"><b>{view === 'week' && <span className="pd-dow">{dayWord(iso, today)} · </span>}{d.name}</b>
          {/* A run day's time is yours to set: tap it for the wheel, or Open to count up. */}
          {!past && !d.trained && d.runs.length && !d.gym.length
            ? <button type="button" className="pd-min" onClick={() => pickRunLength(iso, d.runs[0])} aria-label={`Run time: ${d.runs[0].open ? 'open' : d.minutes + ' minutes'}. Tap to change`}>
              {d.runs[0].open ? <><Icon name="stopwatch" /> Open</> : `${d.minutes} min`}<Icon name="chevronDown" /></button>
            : d.minutes ? <small>{d.minutes} min</small> : null}</span>
        {d.trained ? (iso === today
          ? <button type="button" className="pd-tick" onClick={() => reopen(iso)} aria-label="Done. Tap to train this again"><Icon name="check" /></button>
          : <span className="pd-tick" aria-label="Done"><Icon name="check" /></span>)
          : !past && <button className="calm-swap" onClick={() => dayOverrideSheet(iso)} aria-label="Change this day"><Icon name="swap" /></button>}
      </div>
      {/* Today, still to do: start it right here (a run is counted in by Hayden, components/CountIn.jsx). */}
      {iso === today && !d.trained && d.kind !== 'rest' && <button type="button" className="pf-go pd-go" onClick={() => (S.active ? (window.location.hash = '#/workout') : (d.gym.length ? countIn({ title: d.name, act: actForRoutine(d.gym[0]), onGo: () => startFlow(effectiveRoutineIds(S, today), { auto: true }) }) : startFlow(effectiveRoutineIds(S, today), { auto: true })))}>{S.active ? 'Resume' : 'Start'}</button>}
      {d.gym.length > 0 && d.runs.length > 0 && EXIDX[RUN_PIC] && <div className="pd-run sm"><Thumb ex={EXIDX[RUN_PIC]} /></div>}
      {d.gym.map(r => <div key={r.id} className="pf-pics">
        {r.ex.map((e, i) => { const ex = EXIDX[e.id]; return ex ? <Pic key={e.id + i} idx={i} ex={ex} onHold={() => !past && hold(r, i, ex)} onMove={past ? null : (from, to) => reorder(r, from, to)} /> : null })}
        {!past && <button className="pd-add" onClick={() => add(r)} aria-label={'Add an exercise to ' + r.name}><Icon name="plus" /></button>}
      </div>)}
      {!d.gym.length && (d.kind === 'rest' || !EXIDX[RUN_PIC]
        ? <div className="pd-icon"><Icon name={d.kind === 'rest' ? 'moon' : 'figureRun'} /></div>
        : <div className="pd-run"><Thumb ex={EXIDX[RUN_PIC]} /></div>)}
      {!d.gym.length && d.kind !== 'rest' && !past && <div className="pd-add-row"><button className="pd-add pd-add-sm" onClick={() => addExtra(iso)} aria-label="Add an exercise to this day"><Icon name="plus" /></button></div>}
      {view === 'days' && first}
    </div>
  }
  // A day folded to a tile: its name, minutes and three small pictures. Tap to open it.
  const tile = n => <button key={n.iso} className={'pf-day pf-tile pfk-' + n.kind + (n.iso < today ? ' past' : '') + (n.iso === today ? ' is-today' : '')} onClick={() => setFocus(n.iso)}>
    <div className="pf-tile-h">
      <span className="pf-tile-d">{dayWord(n.iso, today)}</span>
      <span className="pf-tile-m"><b>{n.name}</b>{n.minutes ? <small>{n.minutes} min</small> : null}</span>
      <span className="pf-tile-p" aria-hidden="true">
        {n.trained ? <span className="pf-tile-i pf-tile-ok"><Icon name="check" /></span>
          : n.gym.length ? n.gym[0].ex.slice(0, 3).map(e => EXIDX[e.id]).filter(Boolean).map(ex => <Thumb key={ex.id} ex={ex} />)
            : n.kind !== 'rest' && EXIDX[RUN_PIC] ? <Thumb ex={EXIDX[RUN_PIC]} /> : <span className="pf-tile-i"><Icon name={n.kind === 'rest' ? 'moon' : 'figureRun'} /></span>}
      </span>
    </div>
  </button>
  const top = <div className="pd-top">
    <div className="pd-seg" role="tablist">
      <button role="tab" aria-selected={view === 'days'} className={view === 'days' ? 'on' : ''} onClick={() => setView('days')}>3 days</button>
      <button role="tab" aria-selected={view === 'week'} className={view === 'week' ? 'on' : ''} onClick={() => setView('week')}>Week</button>
    </div>
    {member && <button type="button" className="pd-share" onClick={() => shareWeekSheet()}><Icon name="share" /> Share</button>}
  </div>
  if (view === 'week') {
    const days = weekDays(mondayOf(focus))
    const thisWeek = mondayOf(today) === days[0]
    return <div className="pd pd-week">
      {top}
      <div className="pd-nav">
        <button className="calm-back" onClick={() => go(-7)} disabled={days[0] <= floor} aria-label="Week before"><Icon name="chevronLeft" /></button>
        <b>{thisWeek ? 'This week' : mondayOf(today, 1) === days[0] ? 'Next week' : 'Week of'} · {Number(days[0].slice(8))}-{Number(days[6].slice(8))} {new Date(days[6] + 'T12:00:00').toLocaleDateString(undefined, { month: 'short' })}</b>
        <button className="calm-back" onClick={() => go(7)} aria-label="Next week"><Icon name="chevronRight" /></button>
      </div>
      {days.map(iso => (iso === focus ? card(iso) : tile(dayInfo(S, iso))))}
    </div>
  }
  return <div className="pd">
    {top}
    <div className="pd-nav">
      <button className="calm-back" onClick={() => go(-1)} disabled={shiftISO(focus, -1) < floor} aria-label="Day before"><Icon name="chevronLeft" /></button>
      <b>{label(focus, today)}</b>
      <button className="calm-back" onClick={() => go(1)} aria-label="Next day"><Icon name="chevronRight" /></button>
    </div>
    {card(focus)}
    {[1, 2].map(n => tile(dayInfo(S, shiftISO(focus, n))))}
  </div>
}
