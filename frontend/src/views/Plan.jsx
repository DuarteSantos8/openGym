import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useStore } from '../store/useStore.js'
import { useUI } from '../store/useUI.js'
import { DAYN, DAYS, weekOrder, weekStartOf, uid, exCount, routineCount, todayISO, fmtDate } from '../lib/format.ts'
import { t } from '../lib/i18n.js'
import { nameIn, said } from '../lib/a11y-name.js'
import {
  dayAssignSheet, starterPlanSheet, confirmSheet, menuSheet,
  planHasRoutines, exportPlanFile, printWholePlan, importPlanFile,
} from '../sheets.jsx'
import Icon from '../components/Icon.jsx'
import EmptyState from '../components/EmptyState.jsx'
import { SeasonDeco } from '../components/Seasonal.jsx'
import { Button, Row, Section, Segmented } from '../components/ui.jsx'
import SwipeRow from '../components/SwipeRow.jsx'
import { copyRoutine, deleteRoutine, restoreRoutine, routineSnapshot } from '../lib/routines.ts'
import MiniBodyMap from '../components/MiniBodyMap.jsx'
import { workoutControls } from '../lib/workout-controls.js'
import { tappable } from '../lib/use-sheet-keyboard.js'
import { useListReorder, moved } from '../lib/use-list-reorder.js'
import { glyphOf, DEFAULT_GLYPH } from '../lib/glyphs.js'
import { colorOf, nextColor, tileStyle } from '../lib/routine-colors.js'
import RoutineTile from '../components/RoutineTile.jsx'
import { DEMO } from '../lib/demo.js'
import { MOBILE } from '../lib/mobile.js'
import { coachAvailable } from '../lib/coach.js'
import { queueOf, queueView } from '../lib/queue.ts'
import { dayPick, setDayPick } from '../lib/day-pick.ts'
import { deriveSessionName } from '../lib/session-merge.js'
import { programmeChip } from '../lib/programmes.js'
import { markUndone, undoMarks } from '../lib/sync-merge.ts'
import {
  scheduleModeOf, queueRecovery, rotationIds, saveRotation, startNewPass, startPass, stopPass,
  chooseRotation, chooseFixedWeek, sequenceOf, isSimpleSequence, segmentAt, REST,
} from '../lib/rotation.js'
import { isOn } from '../lib/modules.js'
import { activeRoutines, currentFolder, folderList, folderOf, isLive, reorderFolders } from '../lib/routine-folders.js'
import { useLongPressDrag } from '../lib/use-long-press-drag.js'
import { deleteLive } from '../lib/routine-archive.js'
import { listMove, afterSheet } from '../lib/list-motion.js'
import { still } from '../lib/flip.js'
import ExitFade, { routeLeaving } from '../components/ExitFade.jsx'
import { routineMenu, folderMenu, duplicateRoutine, moveSheet, moveIds, withUndo, archiveIdsWithUndo } from '../components/RoutineMenus.jsx'
import { isFavRoutine } from '../lib/routine-favs.js'
import RoutineRow, { MoreButton, dragOf } from '../components/RoutineRow.jsx'
import { folderNameSheet } from '../components/RoutineFolder.jsx'
import { routineFromWorkoutSheet } from '../components/RoutineFromWorkout.jsx'
import { routineSources } from '../lib/session-routines.js'

// Plan has two views (v1.3.11): Schedule (how you train, and when) and Routines (what you
// train). The last one you looked at comes back: a per-device convenience, never synced, so it
// lives in this browser's storage and not in S.
export const PLAN_VIEW_KEY = 'gym_plan_view'
const readView = () => {
  try { return localStorage.getItem(PLAN_VIEW_KEY) === 'routines' ? 'routines' : 'schedule' } catch { return 'schedule' }
}

/* Undo for Plan's two removals (v1.3.11). Both go through the store's normal update, so sync
   sees an ordinary edit (a routine put back clears its own removal stamp, lib/sync-merge.js). */

/** Deletes a routine with an Undo toast in place of a confirm: the toast puts it back exactly,
 *  list place, weekdays, reschedules and loop included (lib/routines.js routineSnapshot). */
export function deleteRoutineWithUndo(id) {
  const st = useStore.getState()
  const snap = routineSnapshot(st.S, id)
  if (!snap) return false
  const before = st.S
  listMove(() => st.update(s => { deleteRoutine(s, id) }))
  // What the removal moved (weekdays, reschedules, the loop), for the Undo to mark as put back:
  // a change another device made to one of them before it saw the removal then still wins.
  snap.marks = undoMarks(before, useStore.getState().S)
  afterSheet(() => useUI.getState().toast(t('“{0}” gone.', snap.routine.name), { action: t('Undo'), onAction: () => undoDeleteRoutine(snap) }))
  return true
}
export function undoDeleteRoutine(snap) {
  let ok = false
  listMove(() => useStore.getState().update(s => { ok = restoreRoutine(s, snap); if (ok && snap.marks) markUndone(s, snap.marks) }), { delay: '0ms', enterDelay: 100 })
  // False when a sync brought it back first (another device's Undo, or its later edit).
  if (!ok) useUI.getState().toast(t('It’s already back.'))
  return ok
}

/** Takes a routine out of the loop (the swipe and the edit-mode minus), with an Undo. The removal
 *  is the editor's own (`setSeq`), which may sweep the routine's future pins or roll a finished
 *  round over; so while the loop is still what the removal left, Undo puts the loop, the round and
 *  the swept pins back as they were. Once something else changed the loop, it just slots the
 *  routine back in at its old place, through the same save an edit uses. */
export function takeOutOfLoop(idOrAt, setSeq, seq, label) {
  // By position: a loop may hold a routine twice, or several rest days (#536). An id means its
  // first place, as before.
  const at = typeof idOrAt === 'number' ? idOrAt : seq.indexOf(idOrAt)
  if (at < 0 || at >= seq.length) return false
  const id = seq[at]
  const before = useStore.getState().S
  const snap = structuredClone({ rotation: before.rotation ?? null, queue: before.queue ?? null, dayPlan: before.dayPlan ?? {}, dayPlanIds: before.dayPlanIds ?? {} })
  setSeq(seq.filter((x, i) => i !== at))
  const after = useStore.getState().S
  const mark = loopMark(after)
  const marks = undoMarks(before, after)
  const name = id === REST ? t('Rest day') : before.routines.find(r => r.id === id)?.name ?? id
  useUI.getState().toast(t('“{0}” is out of the loop.', name), { action: t('Undo'), onAction: () => undoTakeOut({ id, at, label, snap, mark, marks }) })
  return true
}
// What the loop looked like right after a removal: the saved loop, the pass and the mode switch.
const loopMark = S => JSON.stringify([S.rotation ?? null, S.queue ?? null, S.scheduleMode ?? null])
export function undoTakeOut({ id, at, label, snap, mark, marks }) {
  if (id !== REST && !useStore.getState().S.routines.some(r => r.id === id)) {
    useUI.getState().toast(t('Too late, that one’s gone'))
    return false
  }
  useStore.getState().update(s => {
    if (loopMark(s) === mark) {
      s.rotation = snap.rotation
      s.queue = snap.queue
      const pins = Object.entries(snap.dayPlan).filter(([iso]) => s.dayPlan?.[iso] == null)
      if (pins.length) s.dayPlan = { ...(s.dayPlan || {}), ...Object.fromEntries(pins) }
      // A combined date (lib/day-pick.ts) gets its whole pick back, where it still holds the rest of it.
      for (const iso of Object.keys(snap.dayPlan)) {
        const was = dayPick(snap, iso)
        if (was.length > 1 && (s.dayPlan?.[iso] === was[0] || JSON.stringify(dayPick(s, iso)) === JSON.stringify(was.filter(x => x !== id)))) setDayPick(s, iso, was)
      }
      // Put back exactly: a reorder another device made before it saw the removal still wins.
      if (marks) markUndone(s, marks)
      return
    }
    // Only a loop that is still this app's and still running gets a pass written. After "Fixed
    // week", or with a coach's or planner's queue in charge, a new pass would quietly take over
    // again, so the routine just goes back into the saved loop for the next time it starts.
    const q = queueOf(s)
    const ours = scheduleModeOf(s) === 'rotation' && (!s.queue || (!!q && !!s.rotation && q.rotationId === s.rotation.id))
    if (!ours) {
      const seq = Array.isArray(s.rotation?.sequence) ? s.rotation.sequence : null
      if (seq && (id === REST || !isSimpleSequence(seq) || !seq.includes(id))) {
        const next = seq.slice()
        next.splice(Math.min(at, next.length), 0, id)
        s.rotation = { ...s.rotation, sequence: next }
      }
      return
    }
    const full = sequenceOf(s)
    const looped = full.length && !isSimpleSequence(full)
    const ids = looped ? full : q?.ids ?? rotationIds(s)
    if (!looped && id !== REST && ids.includes(id)) return
    const next = ids.slice()
    next.splice(Math.min(at, next.length), 0, id)
    saveRotation(s, next, s.queue?.label || s.rotation?.label || label)
  })
  return true
}

// The flash a row lands with when a swipe brought it (a duplicate, an undo): one per new value.
let flashSeq = 0

export default function Plan() {
  const nav = useNavigate()
  const S = useStore(s => s.S)
  const update = useStore(s => s.update)
  const config = useStore(s => s.config)
  const coachMode = useStore(s => s.coachLocal?.mode)
  const user = useStore(s => s.user)
  const fileRef = useRef(null)
  const [view, setViewState] = useState(readView)
  const [editing, setEditing] = useState(false)   // Routines' Edit: Share steps aside while it is on
  // Edit's button unmounts while Edit is on, so focus goes back to it on Done (Routines focuses Select all on the way in).
  const editBtn = useRef(null)
  const wasEditing = useRef(false)
  useEffect(() => { if (wasEditing.current && !editing) editBtn.current?.focus(); wasEditing.current = editing }, [editing])
  const setView = v => {
    setViewState(v); setEditing(false)
    try { localStorage.setItem(PLAN_VIEW_KEY, v) } catch { /* private mode: the view just isn't remembered */ }
  }

  /* The Coach's way in from Plan: its own button in the header (a banner over the week was too
     loud, the last entry of the share menu too hidden). Gated by the same predicate every other
     Coach surface uses, so an instance without the feature sees exactly the header it would have
     without it. */
  const showCoach = isOn(S, 'coach') && coachAvailable(config, user, { demo: DEMO, mobile: MOBILE, coachMode })

  // Share, print, import and starter plans: one menu behind the header button, so the
  // two views below are only about the plan itself.
  const openMenu = () => {
    const has = planHasRoutines(S)
    menuSheet({
      title: t('Plan'),
      subtitle: has ? null : t('Add an exercise to a routine first. An empty plan has nothing to share.'),
      items: [
        { icon: 'share', label: t('Export plan file'), sub: t('A small file a friend can import into their own openGym. Routines only, none of your workouts or weigh-ins.'), disabled: !has, onClick: exportPlanFile },
        { icon: 'note', label: t('Print / Save as PDF'), disabled: !has, onClick: printWholePlan },
        { icon: 'download', label: t('Import a plan file'), onClick: () => fileRef.current?.click() },
        { icon: 'qr', label: t('Scan a QR code'), sub: t('A routine from a friend’s phone, the website or the poster by the squat rack.'), onClick: () => import('../components/ScanCode.jsx').then(m => m.scanQrCode()) },
        { icon: 'clipboard', label: t('Load starter plan'), onClick: starterPlanSheet },
        { icon: 'history', label: t('Routine from a past workout'), disabled: !routineSources(S.workouts, 1).length, onClick: () => routineFromWorkoutSheet(id => nav('/plan/r/' + id)) },
        { icon: 'calendar', label: t('Programmes'), sub: t('Your routines as a block of weeks, with starter programmes to try.'), onClick: () => nav('/plan/programmes') },
      ],
    })
  }
  const pickFile = ev => { const f = ev.target.files[0]; ev.target.value = ''; importPlanFile(f) }

  const mode = scheduleModeOf(S)
  // A running programme wrote the schedule below (lib/programmes.js); the strip says whose it is.
  const progChip = programmeChip(S)

  const picking = view === 'routines' && editing
  // Leaving Plan for another route unmounts every ExitFade below: none of them may leave a copy over the new screen.
  useLayoutEffect(() => { routeLeaving(false); return () => routeLeaving(true) }, [])
  // Edit swaps the header for its bar: the header leaves as a copy (ExitFade, 100 ms) and, coming back on
  // Done, fades in 180 ms. Nothing here waits on it; Reduce Motion sets no class and makes no copy.
  const [swap, setSwap] = useState(false)
  const firstPick = useRef(true)
  useLayoutEffect(() => {
    if (firstPick.current) { firstPick.current = false; return }
    if (still()) return
    setSwap(true)
    const id = setTimeout(() => setSwap(false), 320)
    return () => clearTimeout(id)
  }, [picking])
  return <div className="narrow plan">
    <input ref={fileRef} type="file" accept="application/json,.json" onChange={pickFile} hidden />
    {!picking && <ExitFade className={'plan-top' + (swap ? ' is-swap' : '')}>
      <div className="hdr">
        <SeasonDeco spot="header-bats" />
        <div><h1>{t('Plan')}</h1><div className="sub">{mode === 'rotation' ? t('Your routines in a loop') : t('Your weekly routine')}</div></div>
        <div className="hdr-actions">
          {showCoach && <Button size="sm" variant="tinted" icon="sparkles" onClick={() => nav('/coach')}>{t('Coach')}</Button>}
          {view === 'routines' && activeRoutines(S).length > 0 && <button ref={editBtn} className="plan-textbtn plan-edit" onClick={() => setEditing(true)}>{t('Edit')}</button>}
          <button className="iconbtn" data-tour="plan-menu" onClick={openMenu} aria-label={t('Plan options')} title={t('Plan options')}><Icon name="share" /></button>
        </div>
      </div>
      <Segmented className="plan-views" tour="plan-views" value={view} onChange={setView}
        options={[{ value: 'schedule', label: t('Schedule') }, { value: 'routines', label: t('Routines') }]} />
      {progChip && <button type="button" className="prog-strip" onClick={() => nav('/plan/programmes')}>
        <Icon name="calendar" /><span className="grow">{S.programmes?.[S.programme?.id]?.name || t('Programme')}</span><span className="tag acc">{progChip}</span>
      </button>}
    </ExitFade>}
    {view === 'routines'
      ? <Routines S={S} update={update} nav={nav} edit={editing} setEdit={setEditing} />
      : <Schedule S={S} update={update} nav={nav} mode={mode} />}
  </div>
}

/* ================================ Schedule ================================ */

// An empty routine, opened in its editor. From the Routines tab's header, and from the Schedule's
// empty state: "Build my own plan" on Home lands there, and it said "Make one" without a way to.
export function newRoutine(update, nav, folder) {
  const r = { id: uid(), name: t('New routine'), emoji: DEFAULT_GLYPH, ex: [] }
  update(s => {
    if (folder) r.folder = folder
    // Its neighbours are the routines in the same folder (or the loose ones): the first colour they lack.
    r.color = nextColor(s.routines.filter(x => folderOf(x) === folderOf(r)))
    s.routines.push(r)
  })
  nav('/plan/r/' + r.id)
}

function Schedule({ S, update, nav, mode }) {
  const [editLoop, setEditLoop] = useState(false)
  /* The rotation editor. What it shows is the live pass when there is one, otherwise the saved
     sequence — S.rotation is only a definition, so the pass is the truth whenever it exists.
     Every edit writes straight through saveRotation: an edit IS the save (and, for a queue
     somebody else wrote, the adoption), so there is no half-edited state to lose. `since` and
     `startsOn` carry over, so progress already logged survives a reorder. */
  const liveQ = queueOf(S)
  // A loop with rest days or a routine twice (#536) is edited as the whole saved sequence; its
  // pass is only the running segment of it. A simple loop shows its pass, as it always has.
  const fullSeq = sequenceOf(S)
  const ownLoop = !liveQ || (!!S.rotation && liveQ.rotationId === S.rotation.id)
  const looped = ownLoop && fullSeq.length > 0 && !isSimpleSequence(fullSeq)
  const seq = looped ? fullSeq : liveQ?.ids ?? rotationIds(S)
  const seg = looped && liveQ ? segmentAt(fullSeq, S.rotation?.at) : null
  // A loop the app makes has no name of its own: Home shows it as 'Rotation' in the language on
  // screen. Stored as text, it stayed in the language it was made in (QA 2026-10-06).
  const seqLabel = liveQ?.label || S.rotation?.label || ''
  // Ownership, not presence: a planner's queue has no rotationId, or one that does not match the
  // saved rotation here — that's what makes it someone else's to write, not this app's.
  const managed = !!liveQ && !!S.rotation && liveQ.rotationId === S.rotation.id
  const external = !!liveQ && !managed
  const recovery = queueRecovery(S)
  const qv = liveQ ? queueView(S, todayISO()) : null

  // "How you train" is the same switch as Settings' (lib/rotation.js chooseRotation /
  // chooseFixedWeek), on the same keys. Leaving a running loop asks first: its progress goes,
  // the loop itself and the weekdays stay. With nothing running there is nothing to lose.
  const setMode = v => {
    if (v === mode) return
    if (v === 'rotation') { update(s => { chooseRotation(s) }); return }
    if (!liveQ) { update(s => { chooseFixedWeek(s) }); return }
    confirmSheet({
      title: t('Back to a fixed week?'),
      message: t('The loop stops. Your weekdays stay as they are, and the loop is saved for later.'),
      confirmText: t('Use Fixed Week'),
      onConfirm: () => update(s => { chooseFixedWeek(s) }),
    })
  }

  const setSeq = ids => update(s => {
    // Emptying the sequence stops the pass but stays on Rotation with an empty loop ('No rotation
    // yet'), so taking out the last routine to swap it for another never throws you onto the
    // weekday grid. Leaving the rotation is the 'How you train' switch's job.
    if (ids.length) saveRotation(s, ids, seqLabel)
    else {
      stopPass(s)
      if (s.rotation) s.rotation = { ...s.rotation, sequence: [] }
      s.scheduleMode = 'rotation'
    }
  })
  const loopReorder = useListReorder(seq.length, (from, to) => setSeq(moved(seq, from, to)))
  const takeOut = at => takeOutOfLoop(at, setSeq, seq, seqLabel)
  const swipe = workoutControls(S).swipeSets && !external
  // Any routine, also one already in the loop (A → B → C → B), and rest days (#536).
  const addToSeq = () => menuSheet({
    title: t('Add to the rotation'),
    items: [
      ...(seq.length ? [{ icon: 'moon', label: t('Rest day'), sub: t('A day off before the next one'), onClick: () => setSeq([...seq, REST]) }] : []),
      ...activeRoutines(S).map(r => ({
        icon: glyphOf(r.emoji), iconStyle: tileStyle(r), label: r.name, sub: seq.includes(r.id) ? t('Already in the loop: adds it again') : undefined, onClick: () => setSeq([...seq, r.id]),
      })),
    ],
  })
  // The only path from a coach-written queue into a managed one: behind a confirmation that says
  // what happens — the coach gives up control: this app owns the queue and refills it itself, and a
  // later week written by the coach's app simply replaces it (the whole queue object, token and all).
  // The rotation takes a name of its own here rather than the planner's (e.g. "US W1") — that
  // name is this one pass's, and refillAfter would otherwise repeat it on every pass after it.
  // A loop of your own saved here is overwritten by the adoption, so the confirm says so.
  const ownSeq = S.rotation?.sequence || []
  const replacesOwn = ownSeq.length > 0 && (ownSeq.length !== seq.length || ownSeq.some((id, i) => id !== seq[i]))
  const adopt = () => confirmSheet({
    title: t('Use this rotation?'),
    message: t('Your coach gives up control of this week: openGym owns the queue from here on and repeats these sessions by itself once they are all done. A new week from the coach’s app would replace this rotation.')
      + (replacesOwn ? ' ' + t('Your own loop gets replaced.') : ''),
    confirmText: t('Use this rotation'),
    onConfirm: () => update(s => saveRotation(s, seq, '')),
  })

  const ws = weekStartOf(S)
  const todayDow = new Date().getDay()
  const routineOf = id => activeRoutines(S).find(x => x.id === id)
  const dayRoutines = d => [].concat(S.week[d] || []).map(routineOf).filter(Boolean)
  // One weekday: what is on it at a glance, and a tap to change it (dayAssignSheet picks one
  // routine, several for a combined day, or a rest day).
  const dayRow = (d, rs = dayRoutines(d)) => {
    return <div key={d} className="item plan-day" data-day={d} aria-label={t(DAYN[d])} {...tappable(() => dayAssignSheet(d))}>
      <span className={'plan-day-n' + (d === todayDow ? ' today' : '')} aria-hidden="true">{t(DAYS[d])}</span>
      {rs.length ? <RoutineTile r={rs[0]} /> : <span className="lrow-i rest"><Icon name="moon" /></span>}
      <div className="grow">
        <div className="tt">{rs.length ? deriveSessionName(rs.map(r => r.name)) : t('Rest day')}</div>
        <div className="ss">{rs.length === 1 ? exCount(rs[0].ex.length) : rs.length ? routineCount(rs.length) : t('Tap to plan something')}</div>
      </div>
      {rs.length > 0 && <MiniBodyMap routines={rs} tint={colorOf(rs[0])} body={S.body} tour="plan-body" />}
      <Icon name="chevronRight" className="chev" />
    </div>
  }
  // Beside a loop, a weekday shows only what it adds to it: a routine that is in the loop already
  // is the loop's session, the same rule Home follows (effectiveRoutineIds, history.js).
  const extraRoutines = d => dayRoutines(d).filter(r => !seq.includes(r.id))
  const plannedDays = weekOrder(ws).filter(d => extraRoutines(d).length)
  const doneCount = qv ? qv.items.filter(i => i.state === 'done').length : 0
  const stateWord = item => item.state === 'pinned' ? fmtDate(item.on, true)
    : { done: t('Done'), next: t('Up next'), later: t('Later') }[item.state]
  const editing = editLoop && !external

  return <>
    <Section className="plan-mode" tour="plan-mode" footer={mode === 'rotation'
      ? t('Routines in a loop. Whatever is next stays next until you train it, whatever the day.')
      : t('The same routines on the same weekdays, every week.')}>
      <Row icon="repeat" iconTint="var(--orange)" title={t('How you train')}>
        {/* A planner's own queue is not this app's to switch off: text, not a control. */}
        {external
          ? <span className="small dim plan-mode-locked">{t('Rotation')} · {t('Externally managed')}</span>
          : <Segmented className="seg-inline" value={mode} onChange={setMode}
              options={[{ value: 'week', label: t('Fixed Week') }, { value: 'rotation', label: t('Rotation') }]} />}
      </Row>
      {/* a cobweb in the card's empty top corner, in season (components/Seasonal.jsx) */}
      <SeasonDeco spot="plan-card" />
    </Section>

    {!S.routines.length && <EmptyState className="plan-empty" icon="clipboard" title={t('No routines yet.')} text={t('Make one, or grab the starter plan to get going.')}>
      <Button variant="tinted" icon="clipboard" onClick={starterPlanSheet}>{t('Load starter plan')}</Button>
      <Button variant="plain" icon="plus" onClick={() => newRoutine(update, nav)}>{t('New routine')}</Button>
      {/* Workouts but no routines, an imported history mostly (#1010): start from those. */}
      {routineSources(S.workouts, 1).length > 0 && <Button variant="plain" icon="history" onClick={() => routineFromWorkoutSheet(id => nav('/plan/r/' + id))}>{t('From a past workout')}</Button>}
    </EmptyState>}

    {/* A queue payload that arrived unusable: a fix-up, shown whichever way you train. Giving it
        up also gives up S.scheduleMode='rotation', or the loop would sit there with no queue. */}
    {recovery && <div className="empty">
      {t('This rotation couldn’t be read. Another device may have written it.')}
      <div style={{ marginTop: 10 }}>
        <Button size="sm" variant="tinted" aria-label={t('Discard it')} onClick={() => update(s => { s.queue = null; s.scheduleMode = 'week' })}>{t('Discard it')}</Button>
      </div>
    </div>}

    {mode === 'week' ? <>
      <h4 className="sec">{t('This week')}</h4>
      <div className="list plan-week" data-tour="plan-week">{weekOrder(ws).map(d => dayRow(d))}</div>
      <p className="sect-f">{t('Want two routines on one day? Tap the day and pick both.')}</p>
    </> : <div className="rotation">
      <div className="row between plan-sec-h">
        <h4 className="sec">{t('The loop')}{external && <span className="tag" style={{ marginInlineStart: 8 }}>{t('Externally managed')}</span>}</h4>
        {/* A coach's own queue is read-only here: the one way to change what it holds is to
            adopt it first ("Use this rotation" below), never a tap on one of its rows. */}
        {!external && <div className="row plan-sec-acts" style={{ gap: 6 }}>
          {seq.length > 0 && <button className="plan-textbtn" aria-pressed={editLoop} onClick={() => setEditLoop(e => !e)}>{editLoop ? t('Done') : t('Edit')}</button>}
          <Button size="sm" variant="tinted" icon="plus" data-tour="plan-loop-add" aria-label={t('Add routine to the rotation')}
            disabled={!activeRoutines(S).length} onClick={addToSeq}>{t('Add')}</Button>
        </div>}
      </div>
      {seq.length ? <div className="list plan-loop" ref={loopReorder.listRef}>
        {seq.map((id, i) => {
          const rest = id === REST
          const r = rest ? null : routineOf(id)
          // In a loop with rests or repeats the pass is the running segment: only its rows have
          // a state, the rest of the loop is still ahead.
          const item = seg ? (i >= seg.start && i < seg.start + seg.ids.length ? qv?.items[i - seg.start] : null) : qv?.items[i]
          const key = looped ? i + ':' + id : id
          // The loop's swipe is remove-only (v1.3.11): a routine is in the loop once, so there is
          // nothing to copy. The row the reorder measures is the swipe's outer element.
          const reorderProps = { 'data-reorder-row': '', 'data-reorder-key': looped ? undefined : id, style: loopReorder.rowStyle(i), ...(external ? {} : loopReorder.press(i)) }
          const name = rest ? t('Rest day') : r?.name ?? id
          // A loop may hold a routine or a rest day more than once: its place tells them apart (P4).
          const sayName = seq.filter(x => x === id).length > 1 ? `${i + 1}. ${name}` : name
          const row = <div key={swipe ? undefined : key} {...(swipe ? {} : reorderProps)} className={'item rotation-row' + (item?.state === 'done' ? ' is-done' : '') + (rest ? ' is-rest' : '')}>
            {editing && <button className="plan-minus" aria-label={t('Remove {0}', said(sayName))} title={t('Remove')}
              onClick={() => takeOut(i)}><Icon name="minus" /></button>}
            <span className={'plan-order' + (item?.state === 'next' ? ' next' : '')}>{item?.state === 'done' ? <Icon name="check" /> : i + 1}</span>
            {rest ? <span className="lrow-i rest"><Icon name="moon" /></span> : <RoutineTile r={r} />}
            <div className="grow" style={{ minWidth: 0 }}>
              <div className="tt">{name}</div>
              <div className="ss">{item ? stateWord(item) : rest ? t('A day off before the next one') : r ? exCount(r.ex.length) : ''}</div>
            </div>
            {r && !rest && !editing && <MiniBodyMap routines={[r]} tint={colorOf(r)} body={S.body} />}
            {editing && seq.length > 1 && <button className="plan-handle" aria-label={t('Move {0}', said(sayName))} title={t('Drag to reorder')}
              {...loopReorder.handle(i)}><Icon name="chevronsUpDown" /></button>}
          </div>
          return swipe
            // The row the reorder measures and holds wraps the swipe, which keeps its own pointer handlers.
            ? <div key={key} {...reorderProps}><SwipeRow canSwipe={() => !loopReorder.lifted()} className="swrow-item" deleteLabel={t('Remove')} deleteName={t('Remove {0}', said(sayName))} deleteIcon="minus"
              onDelete={() => takeOut(i)}>{row}</SwipeRow></div>
            : row
        })}
      </div> : <div className="empty">{t('No rotation yet. Add routines in the order you want to train them. The first one you haven’t logged stays up next.')}</div>}
      {seq.length > 0 && <p className="sect-f">
        {qv ? (qv.waiting ? (looped ? t('Rest day. The loop goes on {0}.', fmtDate(qv.startsOn, true)) : t('Next round starts {0}.', fmtDate(qv.startsOn, true))) : t('{0} of {1} done this round.', doneCount, qv.items.length)) + ' ' : ''}
        {external ? '' : editing ? t('Drag to reorder. Tap the minus to take one out.') : t('Trained out of order? Just pick another routine on Home.')}
      </p>}
      <div className="row" style={{ gap: 8, marginTop: 4, flexWrap: 'wrap' }}>
        {external && <Button size="sm" variant="tinted" aria-label={t('Use this rotation')} onClick={adopt}>{t('Use this rotation')}</Button>}
        {/* Throws the current round away and starts the saved loop again today; nothing logged
            before this moment counts for it (startNewPass, the strict pass). */}
        {!!liveQ && !external && <Button size="sm" icon="reset" aria-label={t('Start the loop over')}
          onClick={() => update(s => startNewPass(s))}>{t('Start the loop over')}</Button>}
        {/* Rotation chosen and a loop saved, but no round running (it was stopped elsewhere). */}
        {!liveQ && !recovery && seq.length > 0 && <Button size="sm" variant="tinted" icon="play" aria-label={t('Start the loop')}
          onClick={() => update(s => startPass(s))}>{t('Start the loop')}</Button>}
      </div>
      {/* The weekday routines ride along beside a loop (effectiveRoutineIds, history.js) and feed
          the same tally (weekTally, queue.js), so the days that still add one stay in sight; a
          day whose only routines are in the loop already adds nothing and is left out. */}
      {plannedDays.length > 0 && <>
        <h4 className="sec">{t('Also on fixed days')}</h4>
        <div className="list plan-week">{plannedDays.map(d => dayRow(d, extraRoutines(d)))}</div>
        <p className="sect-f">{t('These count on top of the loop. Tap a day to change or clear it.')}</p>
      </>}
    </div>}

    {/* Weekly muscle volume is analysis: it moved to Stats, next to Muscle balance. Stats only
        shows that card once there is a routine, so the link waits for one too. */}
    {S.routines.length > 0 && <Section className="plan-link">
      <Row icon="chart" iconTint="var(--indigo)" title={t('Weekly muscle volume')} subtitle={t('Now in Stats, next to Muscle balance')}
        accessory="chevron" onClick={() => nav('/stats?focus=weekly-volume')} />
    </Section>}
  </>
}

/* ================================ Routines ================================ */

/** Moves one live routine of a group (the rows `pred` picks) from one place to another. */
export function reorderWithin(s, pred, from, to) {
  const sec = s.routines.filter(r => isLive(r) && pred(r))
  if (to < 0 || to >= sec.length) return
  const [m] = s.routines.splice(s.routines.indexOf(sec[from]), 1)
  const rest = s.routines.filter(r => isLive(r) && pred(r))
  s.routines.splice(to < rest.length ? s.routines.indexOf(rest[to]) : s.routines.length, 0, m)
}

/** A drop on a folder (or '' for Plan itself): the routine goes there, last in its group, with the Move toast and its Undo. */
export const dropRoutine = (id, folder) => moveIds([id], folder, false, true)

function Routines({ S, update, nav, edit, setEdit }) {
  const selectAll = useRef(null)
  useEffect(() => { if (edit) selectAll.current?.focus() }, [edit])
  const [sel, setSel] = useState([])   // ids ticked in Edit; routines only, folders are reordered not selected
  const [flash, setFlash] = useState(null)
  const [starred, setStarredNow] = useState(() => { try { return localStorage.getItem('og_plan_starred') === '1' } catch { return false } })
  const setStarred = v => {
    setStarredNow(v)
    try { v ? localStorage.setItem('og_plan_starred', '1') : localStorage.removeItem('og_plan_starred') } catch { /* private mode: the filter just isn't remembered */ }
  }
  // Edit mode's motion: checks, grips and titles slide in (`in`) or the titles settle back (`out`), the Edit bar
  // rises or leaves, the pill fades. One phase class for 320 ms, so a row that mounts later in Edit stays still.
  // Nothing here waits on it; Reduce Motion sets no phase at all.
  const [phase, setPhase] = useState('')
  const wasEdit = useRef(edit)
  useLayoutEffect(() => {
    if (wasEdit.current === edit) return
    wasEdit.current = edit
    if (still()) return
    setPhase(edit ? 'in' : 'out')
    const id = setTimeout(() => setPhase(''), 320)
    return () => clearTimeout(id)
  }, [edit])
  // The header and the Edit bar differ in height, so the list would jump when Edit starts or ends: it
  // slides once from where it was (transform only, 260 ms --ease after 40 ms). Reduce Motion: it just moves.
  const routesEl = useRef(null)
  const listY = useRef(null)
  const seenEdit = useRef(edit)
  useLayoutEffect(() => {
    const el = routesEl.current
    const y = el ? el.getBoundingClientRect().top + window.scrollY : null
    const was = listY.current
    listY.current = y
    if (seenEdit.current === edit) return
    seenEdit.current = edit
    if (still() || y == null || was == null || !el.animate || Math.abs(was - y) < 1) return
    el.animate([{ transform: `translateY(${was - y}px)` }, { transform: 'none' }], { duration: 260, delay: 40, easing: 'cubic-bezier(.32,.72,0,1)', fill: 'backwards' })
  })
  // The Favourites filter: rows that leave fade, the rest move or fade in (lib/list-motion.js); a row that
  // would travel more than 160 px fades in at its new place.
  // `favPhase` (320 ms) is a class only: 'on' keeps the subtitles hidden until the rows have landed, 'off' fades the
  // group cards in with their rows, so no card shows empty. Reduce Motion: no phase.
  const [favPhase, setFavPhase] = useState('')
  const favTm = useRef()
  const starGone = useRef(false)   // Favourites off: the starred list leaves as a copy, so the list is never empty
  useEffect(() => () => clearTimeout(favTm.current), [])
  const showStarred = v => listMove(() => {
    setStarred(v)
    if (still()) return
    starGone.current = !v
    setFavPhase(v ? 'on' : 'off')
    clearTimeout(favTm.current); favTm.current = setTimeout(() => { setFavPhase(''); starGone.current = false }, 320)
  }, { far: 160, enterDelay: 60 })
  const swipe = workoutControls(S).swipeSets
  // Archived routines are not listed here (they have their own screen); they keep their place in S.routines.
  const routines = activeRoutines(S)
  const archived = (S.routines || []).length - routines.length
  const folders = folderList(S)
  const at = f => r => folderOf(r).toLowerCase() === f.name.toLowerCase()
  const cur = folders.find(f => f.name.toLowerCase() === currentFolder(S)?.toLowerCase())
  const others = folders.filter(f => f !== cur)
  const loose = routines.filter(r => !folderOf(r))
  // The order of this list is the order of `S.routines`, and every other screen reads the same
  // array (the Start screen, the day sheets, the routine pickers), so moving a routine here moves
  // it everywhere (#142). Reordering lives behind Edit, like on an iPhone, within one group.
  const inCur = r => !!cur && at(cur)(r)
  const inLoose = r => !folderOf(r)
  const moveIn = pred => (from, to) => update(s => reorderWithin(s, pred, from, to))
  const curRoutines = routines.filter(inCur)
  const reorderCur = useListReorder(curRoutines.length, moveIn(inCur))
  const reorderLoose = useListReorder(loose.length, moveIn(inLoose))
  // Long-press drag (not in Edit, which has its grips): a drop between rows reorders within the
  // group, a drop on a folder row or the current plan block moves the routine there.
  const dragOpts = { onDropOn: (folder, id) => dropRoutine(id, folder), nameOf: x => S.routines.find(r => r.id === x)?.name ?? (x || t('Not in a folder')) }
  const dragCur = useLongPressDrag({ ...dragOpts, listRef: reorderCur.listRef, rows: curRoutines.map(r => r.id), onReorder: moveIn(inCur) })
  const dragLoose = useLongPressDrag({ ...dragOpts, listRef: reorderLoose.listRef, rows: loose.map(r => r.id), onReorder: moveIn(inLoose) })
  const lifted = dragCur.lifted || dragLoose.lifted
  const hot = key => [dragCur, dragLoose].some(d => d.over?.kind === 'target' && d.over.key === key)
  const here = <span className="plan-here">{t('Move here')}</span>
  // The folders list skips the current plan, so its positions are looked up in the whole list.
  const reorderFolder = useListReorder(others.length, (from, to) => update(s => {
    const all = folderList(s).map(f => f.name.toLowerCase())
    const at2 = i => all.indexOf(others[i]?.name.toLowerCase())
    if (others[from] && others[to]) reorderFolders(s, at2(from), at2(to))
  }))
  // Only what the list shows can be ticked: the current plan's routines and the loose ones.
  const shown = [...curRoutines, ...loose]
  const ids = sel.filter(id => shown.some(r => r.id === id))
  const toggle = id => setSel(l => (l.includes(id) ? l.filter(x => x !== id) : [...l, id]))
  const allPicked = shown.length > 0 && ids.length === shown.length
  const leave = () => { setEdit(false); setSel([]) }
  const archiveSel = () => { if (ids.length) { archiveIdsWithUndo(ids); setSel([]) } }
  const deleteSel = () => ids.length && confirmSheet({
    title: t('Delete for good'), danger: true, confirmText: t('Delete'),
    message: t('Delete {0} for good? Your past workouts stay in History.', routineCount(ids.length)),
    onConfirm: () => { withUndo(t('{0} gone.', routineCount(ids.length)), s => deleteLive(s, ids)); setSel([]) },
  })

  const addRoutine = () => newRoutine(update, nav)
  const newMenu = () => menuSheet({ items: [
    { icon: 'plus', label: t('New routine'), onClick: addRoutine },
    { icon: 'folder', label: t('New folder'), onClick: () => folderNameSheet({ mode: 'new' }) },
  ] })
  // The same delete as RoutineEdit's "Delete routine" button (lib/routines.js), with an Undo in
  // place of its confirm (v1.3.11): the swipe and the edit-mode minus both land here.
  const remove = r => deleteRoutineWithUndo(r.id)
  // The swipe's other side: a copy right below the original, named the way "Copy routine" names
  // one, and staying on this list rather than opening it.
  // (with its own Undo: the toast takes the place of any Undo still showing, one at a time)
  const duplicate = r => setFlash({ id: duplicateRoutine(r).id, n: ++flashSeq })
  // The weekdays a routine is on, short, in the order the week runs.
  const order = weekOrder(weekStartOf(S))
  const daysOf = id => order.filter(d => [].concat(S.week[d] || []).includes(id)).map(d => t(DAYS[d]))
  // A routine a trainer assigned or changed says who (docs/TRAINERS.md, `_by`); `where` names its folder under Starred.
  const sub = (r, where) => [where, exCount(r.ex.length), daysOf(r.id).join(', '), r._by?.kind === 'trainer' && r._by.name ? t('from {0}', r._by.name) : null].filter(Boolean).join(' · ')
  // Swipe (v1.3.11, Settings → Swipe actions): toward the start deletes with an Undo, toward the
  // end duplicates. Edit's Delete and the routine's own page stay the way in for a keyboard and a screen reader.
  const rowOf = (r, where, rd, list, dg) => <RoutineRow key={r.id} r={r} sub={sub(r, where)} body={S.body} onOpen={() => nav('/plan/r/' + r.id)} onMenu={() => routineMenu(r)}
    drag={!edit && dg && dragOf(dg, r.id)}
    edit={edit && { checked: sel.includes(r.id), onToggle: () => toggle(r.id), handle: rd.handle(list.indexOf(r)), style: rd.rowStyle(list.indexOf(r)), grip: list.length > 1 }}
    swipe={swipe && { copyLabel: t('Duplicate'), deleteName: t('Delete {0}', said(r.name)), copyName: nameIn(r.name, t('Duplicate')),
      onDelete: () => remove(r), onCopy: () => duplicate(r), flash: flash?.id === r.id ? flash.n : 0 }} />
  const group = (key, rows, cls = '', ref, area) => <div key={key} ref={ref} className={'list plan-group ' + cls} {...area}>{rows}</div>
  const folderText = (tile, name, count) => <>
    <span className="lrow-i plan-ftile">{tile}</span>
    <div className="grow"><div className="tt">{name}</div><div className="ss">{count}</div></div>
  </>
  // In Edit a folder is only reordered: no tap, no "…", just the grip.
  const folderRow = (key, tile, name, count, onOpen, onMenu, grip, drop) => grip
    ? <div key={key} data-flip-key={key} className="item plan-folder is-edit" data-reorder-row="" style={grip.style}>
      {folderText(tile, name, count)}
      {grip.grip && <button type="button" className="plan-grip" aria-label={t('Move {0}', said(name))} title={t('Drag to reorder')} {...grip.handle}><Icon name="grip" /></button>}
    </div>
    : <div key={key} data-flip-key={key} className={'item plan-folder' + (drop && hot(name) ? ' is-drop' : '')} {...(drop || {})} {...tappable(onOpen)}>
      {folderText(tile, name, count)}
      {drop && hot(name) ? here : <>{onMenu && <MoreButton name={name} onClick={onMenu} />}<Icon name="chevronRight" className="chev" /></>}
    </div>
  const starredRoutines = routines.filter(isFavRoutine)

  return <>
    {edit && <ExitFade className={'plan-edithead' + (phase === 'in' ? ' is-in' : '')}>
      <div className="row between plan-routines-bar">
        <button ref={selectAll} className="plan-textbtn" onClick={() => setSel(allPicked ? [] : shown.map(r => r.id))}>{allPicked ? t('Select none') : t('Select all')}</button>
        <button className="plan-textbtn" onClick={leave}>{t('Done')}</button>
      </div>
      <h2 className="plan-selcount" role="status">{ids.length ? t('{0} selected', ids.length) : t('Select items')}</h2>
    </ExitFade>}
    {routines.length || folders.length || archived ? <div ref={routesEl} className={'plan-routes' + (edit ? ' is-editing' : '') + (phase ? ' is-edit-' + phase : '') + (favPhase ? ' is-fav-' + favPhase : '') + (lifted ? ' is-dragging' : '') + (starred && !edit ? ' is-starred' : '')}>
      {!edit && starred
          ? (starredRoutines.length
            ? <>
              <ExitFade className="plan-starred-bar">
                <span key={starredRoutines.length} className="ss">{t('{0} of {1} routines', starredRoutines.length, routines.length)}</span>
                <button className="plan-textbtn" onClick={() => showStarred(false)}>{t('Show all')}</button>
              </ExitFade>
              <ExitFade when={() => starGone.current}>
                {group('starred', starredRoutines.map(r => rowOf(r, cur && at(cur)(r) ? t('Current plan') : folderOf(r))), 'routine-list plan-routines')}
              </ExitFade>
            </>
            : <div className="plan-fav-empty">
              <span className="plan-fav-i"><Icon name="star" /></span>
              <h3>{t('No favourites yet.')}</h3>
              <p>{t('Open the menu on a routine and pick Add to favourites. It will show here.')}</p>
              <button type="button" className="plan-textbtn" onClick={() => showStarred(false)}>{t('Show all routines')}</button>
            </div>)
          : <>
            {cur && group('cur', [
              <div key="cur" data-flip-key={'f' + cur.name} className={'item plan-current' + (hot(cur.name) ? ' is-drop' : '')} {...dragCur.targetProps(cur.name)}>
                <span className="lrow-i plan-pin"><Icon name="pushpin" /></span>
                <div className="grow"><div className="tt">{cur.name}</div><div className="ss"><b>{t('Current plan')}</b> · {routineCount(cur.live)}</div></div>
                {hot(cur.name) ? here : !edit && <MoreButton name={cur.name} onClick={() => folderMenu(cur.name)} />}
              </div>, ...curRoutines.map(r => rowOf(r, undefined, reorderCur, curRoutines, dragCur))], 'routine-list plan-routines', reorderCur.listRef, !edit && dragCur.areaProps(cur.name))}
            {loose.length > 0 && <>
              {(cur || others.length > 0) && <h4 className={'sec plan-hdr' + (hot('') ? ' is-drop' : '')}>{t('Not in a folder')}{hot('') && here}</h4>}
              {group('loose', loose.map(r => rowOf(r, undefined, reorderLoose, loose, dragLoose)), 'routine-list plan-routines' + (hot('') ? ' is-drop-area' : ''), reorderLoose.listRef, !edit && dragCur.areaProps(''))}
            </>}
            {others.length > 0 && loose.length > 0 && <h4 className="sec plan-hdr">{t('Folders')}</h4>}
            {others.length > 0 && group('folders', others.map((f, i) => folderRow('f' + f.name, <Icon name="folder" />, f.name, routineCount(f.live),
              () => nav('/plan/folder/' + encodeURIComponent(f.name)), () => folderMenu(f.name),
              edit && { handle: reorderFolder.handle(i), style: reorderFolder.rowStyle(i), grip: others.length > 1 },
              !edit && dragCur.targetProps(f.name))), '', reorderFolder.listRef)}
            {archived > 0 && !edit && group('archive', folderRow('archive', <Icon name="archive" />, t('Archive'), routineCount(archived), () => nav('/plan/archive')), 'plan-archive')}
          </>}
    </div> : <EmptyState icon="clipboard" title={t('No routines yet.')} text={t('Make one, or grab the starter plan to get going.')}>
      <Button variant="tinted" icon="clipboard" onClick={starterPlanSheet}>{t('Load starter plan')}</Button>
    </EmptyState>}
    {(edit || phase === 'out') && <div className={'plan-editbar' + (edit ? '' : ' is-leaving')} inert={!edit || undefined}>
      <button type="button" disabled={!ids.length} onClick={archiveSel}><Icon name="archive" />{t('Archive')}</button>
      <button type="button" disabled={!ids.length} onClick={() => moveSheet(ids)}><Icon name="folder" />{t('Move to folder')}</button>
      <button type="button" className="danger apart" disabled={!ids.length} onClick={deleteSel}><Icon name="trash" />{t('Delete')}</button>
    </div>}
    <div className="vh" role="status" aria-live="polite">{dragCur.announce || dragLoose.announce}</div>
    {((!edit && !lifted) || phase === 'in') && <div className={'plan-pill' + (edit ? ' is-away' : phase === 'out' ? ' is-back' : '')} inert={edit || undefined} aria-hidden={edit || undefined}>
      <button type="button" className="plan-pill-star" aria-label={t('Favourites')} aria-pressed={starred} onClick={() => showStarred(!starred)}>
        <Icon name={starred ? 'starFill' : 'star'} />{starred && <span>{t('Favourites')}</span>}
      </button>
      <button type="button" className="plan-pill-new" data-tour="plan-new" onClick={newMenu}><Icon name="plus" />{t('New')}</button>
    </div>}
  </>
}
