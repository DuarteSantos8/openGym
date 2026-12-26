import { isFavRoutine, toggleFavRoutine } from '../lib/routine-favs.js'
import { useNavigate, useParams } from 'react-router-dom'
import { Fragment, useDeferredValue, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { flushSync } from 'react-dom'
import { useStore } from '../store/useStore.js'
import { useUI } from '../store/useUI.js'
import { exOr } from '../lib/exercises.ts'
import { activeProfile, exAvailable } from '../lib/equipment.js'
import { uid, exerciseNameText, fmtDate, todayISO } from '../lib/format.ts'
import { dayEditOf, dayEditBase, setDayEdit, clearDayEdit } from '../lib/day-edit.ts'
import { comingUpSlots } from '../lib/session-start.js'
import { pathBefore } from '../lib/nav.js'
import { t, exerciseNameFor, exerciseNameClass } from '../lib/i18n.js'
import { nameIn, said } from '../lib/a11y-name.js'
import { supersetUnits, moveRoutineEntry, cleanupSg, exLine, pickedExerciseConfig } from '../lib/history.ts'
import { Thumb } from '../components/Media.jsx'
import { glyphPicker, exercisePicker, exConfigSheet, confirmSheet, supersetSheet, printPlanSheet } from '../sheets.jsx'
import { supersetMeta, setSupersetMeta } from '../lib/superset-meta.js'
import { circuitOf, setCircuit, roundsPerStation, defaultCircuit, rememberRegular, restoreRegular } from '../lib/circuit.js'
import { circuitLine, modeName, MODE_HINT } from '../lib/circuit-copy.js'
import { fmtRest } from '../lib/duration.js'
import Icon from '../components/Icon.jsx'
import EmptyState from '../components/EmptyState.jsx'
import { glyphOf } from '../lib/glyphs.js'
import { Button, Row, SelectRow, Switch } from '../components/ui.jsx'
import { shareRoutineSheet } from '../components/RoutineShare.jsx'
import SwipeRow from '../components/SwipeRow.jsx'
import { RoutineFolderRow } from '../components/RoutineFolder.jsx'
import OptionsFold from '../components/OptionsFold.jsx'
import { folderOf } from '../lib/routine-folders.js'
import { workoutControls } from '../lib/workout-controls.js'
import { copyRoutine, deleteRoutine, replaceSlotExercise } from '../lib/routines.ts'
import { markEntryUndone } from '../lib/sync-merge.ts'
import { speedUnitOf } from '../lib/speed.js'
import { ROUTINE_POLICIES, POLICY_NAME, POLICY_DESC, profileRule, tmAtFor } from '../lib/progression.ts'
import { mergeSlotEdit, keepUntouched, EDITOR_KEYS } from '../lib/slot-edit.ts'
import { ROUTINE_NOTE_MAX, routineNoteOf, setRoutineNote } from '../lib/routine-note.ts'
import BodyMap from '../components/BodyMap.jsx'
import { loadOfRoutine, rankOf, MUSCLE_NAME } from '../lib/muscles.ts'
import { viewTarget, exUnitOf } from '../lib/ex-unit.js'
import { HOLD_MS, SLOP, FLIP_MS, SLIDE_MS, EASE } from '../lib/use-list-reorder.js'
import { vibrate } from '../lib/sound.js'
import { scrollHostFor, autoScrollStep } from '../lib/drag-scroll.js'

// The same hold and slop as every other list (lib/use-list-reorder.js): one feel app-wide.
export const ROUTINE_LONG_PRESS_MS = HOLD_MS
export const ROUTINE_DRAG_SLOP = SLOP

const clamp = (value, low, high) => Math.max(low, Math.min(high, value))
// A replacement opened from the old slot keeps its superset as the slot is now (keepGroup), not as it was.
const SLOT_AND_GROUP_KEYS = [...EDITOR_KEYS, 'sg', 'sgName', 'sgRest', 'sgCircuit']

// Slots are defined after removing the source unit, so a grouped run can never be split.
export function reorderRoutineUnit(exercises, sourceIndex, targetSlot) {
  if (!Array.isArray(exercises) || !exercises.length) return false
  const units = supersetUnits(exercises)
  const sourcePosition = units.findIndex(unit => unit.includes(sourceIndex))
  if (sourcePosition < 0) return false
  const remaining = units.filter((_, position) => position !== sourcePosition)
  const slot = clamp(Number.isFinite(targetSlot) ? Math.trunc(targetSlot) : sourcePosition, 0, remaining.length)
  if (slot === sourcePosition) return false
  const source = units[sourcePosition]
  const moved = exercises.splice(source[0], source.length)
  const insertAt = remaining.slice(0, slot).reduce((count, unit) => count + unit.length, 0)
  exercises.splice(insertAt, 0, ...moved)
  cleanupSg(exercises)
  return true
}

function unitGeometry(list, exercises) {
  const rows = new Map([...list.querySelectorAll('[data-routine-row]')]
    .map(row => [Number(row.dataset.exIndex), row]))
  const units = supersetUnits(exercises)
  const geometry = units.map((unit, position) => {
    const rects = unit.map(index => rows.get(index)?.getBoundingClientRect()).filter(Boolean)
    if (rects.length !== unit.length) return null
    const top = Math.min(...rects.map(rect => rect.top))
    const bottom = Math.max(...rects.map(rect => rect.bottom))
    return { unit, position, top, bottom, center: top + (bottom - top) / 2 }
  })
  return geometry.every(Boolean) ? geometry : null
}

function useRoutineReorder(routineIdentity, exercises, onDrop) {
  const listRef = useRef(null)
  const gestureRef = useRef(null)
  const exercisesRef = useRef(exercises)
  const routineIdentityRef = useRef(routineIdentity)
  const onDropRef = useRef(onDrop)
  const suppressClickRef = useRef(false)
  const suppressTimerRef = useRef(null)
  const [drag, setDrag] = useState(null)
  // Where every row was on screen as a drop landed (by exercise, not by index: the rows are
  // keyed by place), so the layout effect below glides each one from there (the same landing as
  // lib/use-list-reorder.js), and the frame the move lands in runs without CSS transitions.
  const landing = useRef(null)
  exercisesRef.current = exercises
  routineIdentityRef.current = routineIdentity
  onDropRef.current = onDrop
  const hasRows = exercises.length > 0

  useEffect(() => () => {
    suppressClickRef.current = false
    window.clearTimeout(suppressTimerRef.current)
  }, [])

  useLayoutEffect(() => {
    const was = landing.current
    if (!was || !listRef.current) return
    landing.current = null
    const reduce = (() => { try { return !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches } catch { return false } })()
    if (!reduce) {
      const base = listRef.current.getBoundingClientRect()?.top || 0
      for (const row of listRef.current.querySelectorAll('[data-flip-key]')) {
        const from = was.get(row.dataset.flipKey)
        const to = row.getBoundingClientRect()?.top - base
        if (from == null || !Number.isFinite(to) || Math.abs(from - to) < 0.5 || typeof row.animate !== 'function') continue
        row.animate([{ transform: `translateY(${from - to}px)` }, { transform: 'translateY(0)' }], { duration: FLIP_MS, easing: EASE })
      }
    }
    requestAnimationFrame(() => requestAnimationFrame(() => setDrag(d => (d && d.quiet ? null : d))))
  })

  useEffect(() => {
    const list = listRef.current
    if (!list) return undefined
    let frame = null
    setDrag(current => current ? null : current)

    const clearFrame = () => {
      if (frame != null) window.cancelAnimationFrame(frame)
      frame = null
    }
    const clearTimer = gesture => {
      if (gesture?.timer != null) window.clearTimeout(gesture.timer)
      if (gesture) gesture.timer = null
    }
    const matchesSnapshot = gesture => routineIdentityRef.current === gesture.routineIdentity
      && exercisesRef.current === gesture.listIdentity
      && JSON.stringify(exercisesRef.current) === gesture.snapshot
    const releaseCapture = gesture => {
      const target = gesture?.captureTarget
      if (!target?.releasePointerCapture) return
      try { target.releasePointerCapture(gesture.pointerId) } catch { /* already released */ }
    }
    const finish = (gesture, commit, x = gesture?.lastX, y = gesture?.lastY) => {
      if (!gesture || gestureRef.current !== gesture) return
      clearTimer(gesture)
      clearFrame()
      gestureRef.current = null
      if (!gesture.active) return
      releaseCapture(gesture)
      suppressClickRef.current = true
      window.clearTimeout(suppressTimerRef.current)
      // The compatibility click lands synchronously after pointerup; anything
      // later is a real tap, so the guard only needs to outlive that one event.
      suppressTimerRef.current = window.setTimeout(() => { suppressClickRef.current = false }, 150)
      const tops = new Map()
      const base = list.getBoundingClientRect()?.top || 0
      for (const row of list.querySelectorAll('[data-flip-key]')) {
        const top = row.getBoundingClientRect()?.top
        if (Number.isFinite(top)) tops.set(row.dataset.flipKey, top - base)
      }
      landing.current = tops
      setDrag({ quiet: true })
      const rect = list.getBoundingClientRect()
      const inside = x >= rect.left && x <= rect.right && y >= rect.top && y <= rect.bottom
      const geometry = unitGeometry(list, exercisesRef.current)
      if (commit && inside && geometry && matchesSnapshot(gesture) && gesture.targetSlot !== gesture.sourcePosition) {
        onDropRef.current(gesture.sourceIndex, gesture.targetSlot)
      }
    }
    const updateDrag = (gesture, x, y, schedule = true) => {
      if (gestureRef.current !== gesture || !gesture.active || !matchesSnapshot(gesture)) {
        if (gestureRef.current === gesture) finish(gesture, false)
        return
      }
      // Every unit's place as it was when the row lifted, in the list's own coordinates: the units
      // it passes slide out of its way, and measuring them again would read their slide as a move
      // (a tall superset that slid past could then not be passed back, owner 2026-11-24).
      const listRect = list.getBoundingClientRect()
      const base = listRect.top
      const remaining = gesture.geometry.filter(unit => unit.position !== gesture.sourcePosition)
      const moved = Math.hypot(x - gesture.startX, y - gesture.startY) > ROUTINE_DRAG_SLOP
      const first = gesture.geometry[0], last = gesture.geometry[gesture.geometry.length - 1]
      const height = gesture.sourceBottom - gesture.sourceTop
      // It follows the finger, with a soft edge past the first and the last unit (as on every list).
      const raw = y - base - gesture.grabOffset - gesture.sourceTop
      const low = first.top - gesture.sourceTop, high = last.bottom - height - gesture.sourceTop
      const band = v => (v * 60) / (60 + Math.abs(v))
      const deltaY = raw < low ? low + band(raw - low) : raw > high ? high + band(raw - high) : raw
      // The held unit's middle decides, as on every other list: it lands past each unit whose
      // middle it has crossed (where the finger has it, so the soft edge never keeps it short).
      const held = gesture.sourceTop + height / 2 + raw
      const slot = moved ? remaining.reduce((count, unit) => count + (held > unit.center ? 1 : 0), 0) : gesture.sourcePosition
      if (slot !== gesture.targetSlot) vibrate(6)
      gesture.lastX = x; gesture.lastY = y; gesture.targetSlot = slot
      // The units it passes make room: they slide by its height plus the gap between rows.
      const geometry = gesture.geometry
      const gap = geometry.length > 1 ? Math.max(0, geometry[1].top - geometry[0].bottom) : 0
      const room = height + gap
      setDrag({ first: gesture.sourceUnit[0], last: gesture.sourceUnit.at(-1), deltaY, source: gesture.sourcePosition, slot, room })
      if (schedule && frame == null) frame = window.requestAnimationFrame(runAutoScroll)
    }
    function runAutoScroll() {
      frame = null
      const gesture = gestureRef.current
      if (!gesture?.active) return
      const step = autoScrollStep(gesture.scrollHost, gesture.lastY)
      if (!step) return
      if (gesture.scrollHost === window) window.scrollBy(0, step)
      else gesture.scrollHost.scrollTop += step
      updateDrag(gesture, gesture.lastX, gesture.lastY, false)
      if (gestureRef.current === gesture) frame = window.requestAnimationFrame(runAutoScroll)
    }
    const lift = gesture => {
      if (gestureRef.current !== gesture) return
      if (!matchesSnapshot(gesture)) { finish(gesture, false); return }
      const geometry = unitGeometry(list, exercisesRef.current)
      const source = geometry?.find(unit => unit.unit.includes(gesture.sourceIndex))
      if (!source) { finish(gesture, false); return }
      gesture.active = true; gesture.timer = null
      gesture.sourcePosition = source.position; gesture.sourceUnit = source.unit
      // In the list's coordinates from here on: a scroll under the finger moves the list, not the plan.
      const base = list.getBoundingClientRect()?.top || 0
      gesture.geometry = geometry.map(unit => ({ ...unit, top: unit.top - base, bottom: unit.bottom - base, center: unit.center - base }))
      gesture.sourceTop = source.top - base; gesture.sourceBottom = source.bottom - base
      gesture.grabOffset = gesture.lastY - source.top; gesture.targetSlot = source.position
      gesture.scrollHost = scrollHostFor(list)
      gesture.captureTarget = gesture.downTarget
      try { gesture.captureTarget.setPointerCapture?.(gesture.pointerId) } catch { /* unsupported */ }
      suppressClickRef.current = true
      window.clearTimeout(suppressTimerRef.current)
      vibrate(12)
      updateDrag(gesture, gesture.lastX, gesture.lastY)
    }
    const onPointerDown = event => {
      // a new touch is intentional — never let the post-drop guard eat its click
      suppressClickRef.current = false
      window.clearTimeout(suppressTimerRef.current)
      const current = gestureRef.current
      if (current) {
        if (event.pointerId !== current.pointerId) finish(current, false)
        return
      }
      if (event.isPrimary === false || (event.pointerType === 'mouse' && event.button !== 0)) return
      const target = event.target
      if (!target?.closest || target.closest('button:not([data-row-open]),a,input,textarea,select,[data-nodrag]')) return
      const row = target.closest('[data-routine-row]')
      if (!row || !list.contains(row)) return
      const sourceIndex = Number(row.dataset.exIndex)
      if (!Number.isInteger(sourceIndex)) return
      const gesture = {
        pointerId: event.pointerId, sourceIndex, downTarget: target,
        startX: event.clientX, startY: event.clientY, lastX: event.clientX, lastY: event.clientY,
        routineIdentity: routineIdentityRef.current,
        listIdentity: exercisesRef.current,
        snapshot: JSON.stringify(exercisesRef.current), active: false, timer: null,
      }
      gestureRef.current = gesture
      // The grip, pressed with a mouse, picks the row up at once (#277): the hold exists so a
      // finger can still scroll the list, and a mouse scrolls with its wheel. preventDefault
      // keeps the press from starting a text selection or the row's swipe-to-delete, which
      // listen to the mouse events a pointerdown would otherwise go on to fire.
      if (event.pointerType === 'mouse' && target.closest('[data-drag-handle]')) {
        event.preventDefault()
        lift(gesture)
        return
      }
      gesture.timer = window.setTimeout(() => lift(gesture), ROUTINE_LONG_PRESS_MS)
    }
    const onPointerMove = event => {
      const gesture = gestureRef.current
      if (!gesture || event.pointerId !== gesture.pointerId) return
      if (!gesture.active) {
        if (Math.hypot(event.clientX - gesture.startX, event.clientY - gesture.startY) > ROUTINE_DRAG_SLOP) {
          clearTimer(gesture); gestureRef.current = null
        } else { gesture.lastX = event.clientX; gesture.lastY = event.clientY }
        return
      }
      event.preventDefault()
      updateDrag(gesture, event.clientX, event.clientY)
    }
    const onPointerUp = event => {
      const gesture = gestureRef.current
      if (!gesture || event.pointerId !== gesture.pointerId) return
      if (gesture.active) event.preventDefault()
      finish(gesture, gesture.active, event.clientX, event.clientY)
    }
    const onPointerCancel = event => {
      const gesture = gestureRef.current
      if (gesture && event.pointerId === gesture.pointerId) finish(gesture, false)
    }
    const onLostCapture = event => {
      const gesture = gestureRef.current
      if (gesture && event.pointerId === gesture.pointerId) finish(gesture, false)
    }
    const cancelActive = () => finish(gestureRef.current, false)
    const onKeyDown = event => {
      if (event.key !== 'Escape' || !gestureRef.current) return
      event.preventDefault(); cancelActive()
    }
    const onVisibility = () => { if (document.visibilityState === 'hidden') cancelActive() }
    const onContextMenu = event => { if (gestureRef.current?.active && event.target.closest?.('[data-routine-row]')) event.preventDefault() }
    const onDragStart = event => { if (event.target.closest?.('[data-routine-row]')) event.preventDefault() }

    // Touch: the rows keep `touch-action: pan-y` so the list still scrolls with a finger, but once
    // a long-press has lifted a row the browser must not claim the vertical drag as a pan — it
    // would fire pointercancel and scroll instead. preventDefault on a pointer event cannot stop
    // that; only a non-passive touchmove listener can, and only while a drag is actually active.
    const onTouchMove = event => { if (gestureRef.current?.active) event.preventDefault() }

    document.addEventListener('pointerdown', onPointerDown)
    document.addEventListener('touchmove', onTouchMove, { passive: false })
    document.addEventListener('pointermove', onPointerMove, { passive: false })
    document.addEventListener('pointerup', onPointerUp, { passive: false })
    document.addEventListener('pointercancel', onPointerCancel)
    document.addEventListener('lostpointercapture', onLostCapture)
    document.addEventListener('keydown', onKeyDown)
    document.addEventListener('visibilitychange', onVisibility)
    list.addEventListener('contextmenu', onContextMenu)
    list.addEventListener('dragstart', onDragStart)
    window.addEventListener('blur', cancelActive)
    return () => {
      const gesture = gestureRef.current
      clearTimer(gesture); clearFrame(); gestureRef.current = null
      releaseCapture(gesture)
      document.removeEventListener('pointerdown', onPointerDown)
      document.removeEventListener('touchmove', onTouchMove)
      document.removeEventListener('pointermove', onPointerMove)
      document.removeEventListener('pointerup', onPointerUp)
      document.removeEventListener('pointercancel', onPointerCancel)
      document.removeEventListener('lostpointercapture', onLostCapture)
      document.removeEventListener('keydown', onKeyDown)
      document.removeEventListener('visibilitychange', onVisibility)
      list.removeEventListener('contextmenu', onContextMenu)
      list.removeEventListener('dragstart', onDragStart)
      window.removeEventListener('blur', cancelActive)
    }
  }, [hasRows, routineIdentity, exercises])

  const onClickCapture = event => {
    if (!suppressClickRef.current) return
    suppressClickRef.current = false
    window.clearTimeout(suppressTimerRef.current)
    event.preventDefault(); event.stopPropagation()
  }
  // Whether a long press has picked a row up: the row's swipe stays out of the way while it has.
  const lifted = () => !!gestureRef.current?.active
  return { listRef, drag: drag && !drag.quiet ? drag : null, quiet: !!drag?.quiet, onClickCapture, lifted }
}

/**
 * Takes exercise `i` out of routine `routineId` with an Undo (v1.3.11: the row's swipe and the
 * exercise sheet's Remove). While the routine's exercises are still what the removal left, Undo
 * puts the list back as it was, superset links included (a partner left alone loses its link,
 * cleanupSg). Once something else changed them, the exercise goes back in at its old place.
 */
export function removeRoutineExercise(routineId, i) {
  const st = useStore.getState()
  const routine = st.S.routines.find(x => x.id === routineId)
  const slot = routine?.ex?.[i]
  if (!slot) return false
  const before = structuredClone(routine.ex)
  const base = Number(routine._f?.ex) || 0
  st.update(s => {
    const ex = s.routines.find(x => x.id === routineId)?.ex
    if (!ex) return
    ex.splice(i, 1); cleanupSg(ex)
  })
  const now = useStore.getState().S.routines.find(x => x.id === routineId)
  const after = JSON.stringify(now?.ex)
  const del = Number(now?._f?.ex) || 0
  useUI.getState().toast(t('“{0}” left the routine.', exerciseNameText(exOr(slot.id))),
    { action: t('Undo'), onAction: () => undoRemoveRoutineExercise({ routineId, i, before, after, base, del }) })
  return true
}
export function undoRemoveRoutineExercise({ routineId, i, before, after, base, del }) {
  if (!useStore.getState().S.routines.some(x => x.id === routineId)) {
    useUI.getState().toast(t('Too late, that one’s gone'))
    return false
  }
  useStore.getState().update(s => {
    const routine = s.routines.find(x => x.id === routineId)
    // Put back exactly, so a change another device made to these exercises before it saw the
    // removal still wins (lib/sync-merge.js, "Undo").
    if (JSON.stringify(routine.ex) === after) { routine.ex = structuredClone(before); if (del) markEntryUndone(routine, 'ex', base, del); return }
    routine.ex.splice(Math.min(i, routine.ex.length), 0, structuredClone(before[i]))
    cleanupSg(routine.ex)
  })
  return true
}

// The routine's name on a line of its own, growing to a second one: beside the header's buttons it
// was cut after about twelve letters. The hidden copy (index.css .rname::after) gives the field its
// height, so it needs no measuring. A name has no line breaks: Enter is done, a pasted one a space.
function RoutineName({ name, onName }) {
  const [v, setV] = useState(name)
  return <label className="rname input" data-v={v}>
    <textarea rows={1} data-tour="routine-name" aria-label={t('Routine name')} value={v} dir={v ? 'auto' : undefined} enterKeyHint="done"
      onKeyDown={e => { if (e.key === 'Enter' && !e.nativeEvent.isComposing) { e.preventDefault(); e.currentTarget.blur() } }}
      onChange={e => { const next = e.target.value.replace(/\s*[\r\n]+\s*/g, ' '); setV(next); onName(next.trim()) }} />
  </label>
}

export default function RoutineEdit() {
  const nav = useNavigate()
  const { id, iso } = useParams()
  const S = useStore(s => s.S)
  const update = useStore(s => s.update)
  const toast = useUI(s => s.toast)
  // Day mode (/plan/r/:id/day/:iso, "Edit for today", lib/day-edit.ts): the same editor on a copy
  // of the exercises for that date only. Every change lands in S.dayEdits; the routine stays as
  // it is, and so do its name, note, progression and the rest, which this mode does not show.
  const day = typeof iso === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(iso) ? iso : null
  const saved = S.routines.find(x => x.id === id)
  const rawDay = day ? S.dayEdits?.[day]?.[id] : undefined
  const r = useMemo(() => {
    if (!saved || !day) return saved
    const e = dayEditOf(S, day, id)
    return e ? { ...saved, ex: e.ex } : saved
  }, [saved, day, rawDay, S.unit]) // eslint-disable-line react-hooks/exhaustive-deps
  // The rows show the weight Start opens at, not the one the slot was made with (#1985). Deferred:
  // it reads the whole history once per exercise, and typing the routine's name must not wait for that.
  const late = useDeferredValue(S)
  const lines = useMemo(() => comingUpSlots(late, late.routines.find(x => x.id === id), day), [late, id, day])
  // "Routine settings" open, for the routine it was opened on (a copy opens with it closed), and
  // whether the note's line was under the name when its field was entered: the line comes or goes
  // once the row is closed, so the page never moves under your finger while you type.
  const [setupFor, setSetupFor] = useState(null)
  const setup = setupFor === id
  const [heldLine, setHeldLine] = useState(null)
  const noteRef = useRef(null)
  const edited = !!(rawDay && dayEditOf(S, day, id))
  const leave = () => { if (!day) nav('/plan'); else if (pathBefore()) nav(-1); else nav('/home') }
  useEffect(() => { if (!r) nav(day ? '/home' : '/plan', { replace: !!day }) }, [!!r])
  // Editing here has no explicit "save" — every field change persists immediately. A single
  // auto-backup on the way out (not per keystroke) covers the whole editing session, deletion
  // included: this still unmounts after the delete button navigates away.
  useEffect(() => () => useStore.getState().autoBackupNow(), [])
  const edit = fn => update(s => {
    if (!day) { fn(s.routines.find(x => x.id === id).ex); return }
    const ex = dayEditBase(s, day, id)
    if (!ex) return
    fn(ex)
    setDayEdit(s, day, id, ex, { today: todayISO() })
  })
  // The exercises as they are in the store now (a sync can land while a sheet is open).
  const liveEx = () => {
    const live = useStore.getState().S
    return day ? dayEditBase(live, day, id) : live.routines.find(x => x.id === id)?.ex
  }
  const resetDay = () => {
    update(s => { clearDayEdit(s, day, id, { today: todayISO() }) })
    toast(t('Back to the routine as saved.'))
  }
  // Out for this day only, with an Undo that works like removeRoutineExercise's: the list as it was
  // while nothing else changed it, else only this exercise back in its place.
  const removeForDay = i => {
    const before = liveEx()
    const slot = before?.[i]
    if (!slot) return false
    edit(ex => { ex.splice(i, 1); cleanupSg(ex) })
    const after = JSON.stringify(liveEx())
    toast(t('“{0}” is out, just for this day.', exerciseNameText(exOr(slot.id))),
      { action: t('Undo'), onAction: () => {
        if (!useStore.getState().S.routines.some(x => x.id === id)) { toast(t('Too late, that one’s gone')); return }
        update(s => {
          let ex = dayEditBase(s, day, id)
          if (JSON.stringify(ex) === after) ex = before
          // Reset to routine since: the routine has it already.
          else if (!dayEditOf(s, day, id) && ex.some(e => e.id === slot.id)) return
          else { ex.splice(Math.min(i, ex.length), 0, structuredClone(slot)); cleanupSg(ex) }
          setDayEdit(s, day, id, ex, { today: todayISO() })
        })
      } })
    return true
  }
  const reorder = useRoutineReorder(r, r?.ex || [], (sourceIndex, targetSlot) => {
    edit(exercises => { reorderRoutineUnit(exercises, sourceIndex, targetSlot) })
  })
  if (!r) return null
  // The arrows move one exercise (#377): inside its superset, out of it at the edge, and past a
  // whole neighbouring unit otherwise (lib/history.js moveRoutineEntry). Drag moves supersets whole.
  const move = (i, dir) => {
    // Guard before update so a stale/boundary activation cannot trigger persistence or cleanup.
    if (!moveRoutineEntry(r.ex, i, dir)) return
    edit(ex => {
      const reordered = moveRoutineEntry(ex, i, dir)
      if (!reordered) return
      ex.splice(0, ex.length, ...reordered)
      cleanupSg(ex)
    })
  }
  // Replace (#110): the picker chooses what goes into slot `i`, and the slot keeps its sets, reps,
  // weight and the rest (lib/routines.js replaceSlotExercise). "+" on a picker row replaces at
  // once; tapping the row opens the new exercise's settings at those numbers first, the way the
  // add flow does. One pick and the picker closes — it is a chooser here, not a stack you keep
  // adding from. A slot that is no longer the exercise the sheet was opened on is left alone.
  const keepGroup = slot => (slot.sg ? {
    sg: slot.sg,
    ...(slot.sgName ? { sgName: slot.sgName } : {}),
    ...(slot.sgRest ? { sgRest: slot.sgRest } : {}),
    ...(slot.sgGap ? { sgGap: slot.sgGap } : {}),
    ...(slot.sgCircuit ? { sgCircuit: slot.sgCircuit } : {}),
  } : {})
  const replace = i => {
    const openedOn = r.ex[i]?.id
    const commit = (ex, fn) => {
      picker.close()
      let done = false
      edit(x => { if (x[i] && x[i].id === openedOn) { x[i] = fn(x[i]); cleanupSg(x); done = true } })
      if (done) toast(t('Replaced with “{0}”', exerciseNameText(ex)))
    }
    const picker = exercisePicker((ex, quick) => {
      // The slot and the history as they are now, not as this render saw them: a sync can land
      // while the picker is open, and the new exercise's weight comes from its own sessions.
      const live = useStore.getState().S
      const slot = liveEx()?.[i]
      if (!slot || slot.id !== openedOn) { picker.close(); return }
      // "+" on the exercise that is already in the slot: nothing to replace, and no toast that
      // says something was.
      if (quick && ex.id === openedOn) { picker.close(); return }
      if (quick) { commit(ex, current => replaceSlotExercise(current, ex.id, live, id, { lifted: !!day })); return }
      const next = replaceSlotExercise(slot, ex.id, live, id, { lifted: !!day })
      exConfigSheet(ex, next, cfg => commit(ex, current => ({ ...mergeSlotEdit(next, cfg, SLOT_AND_GROUP_KEYS), id: ex.id, ...keepGroup(current) })), null, r, null, null, t('Replace'), { backups: true })
    }, { title: t('Replace exercise'), like: openedOn, backups: r.ex[i]?.subs })
  }
  // This routine on paper (#282): the print step (sheets.jsx printPlanSheet, "With pictures"
  // #817), then the weekly printout's page for one session through the same two print paths: the
  // browser's print dialog (→ Save as PDF) on the web, the native Print plugin in the app.
  // Android's print manager refuses a job without a name. The editor never leaves a name blank,
  // but a routine that arrived from an import or another client may have none.
  const printRoutine = () => printPlanSheet({ routineId: id, name: r.name || t('Routine') })
  const toggleLink = i => edit(ex => {
    if (i < 1) return
    const cur = ex[i], prev = ex[i - 1]
    if (cur.sg && prev.sg && cur.sg === prev.sg) delete cur.sg
    else { const gid = prev.sg || ('sg' + uid()); prev.sg = gid; cur.sg = gid }
    cleanupSg(ex)
  })

  const addExercise = () => exercisePicker((ex, quick) => {
    if (quick) {
      edit(x => x.push({ id: ex.id, ...pickedExerciseConfig(ex.id, undefined, useStore.getState().S) }))
    } else {
      exConfigSheet(ex, null, cfg => edit(x => { x.push({ id: ex.id, ...cfg }) }), null, r, null, null, day ? t('Add for this day') : undefined, { backups: true, elsewhere: true })
    }
  }, {
    // The picker stays open for the next one and counts them on its Done button; no toast over its list.
    ...(day ? { title: t('Add for this day') } : {}),
    into: { ids: s => ((day ? dayEditBase(s, day, id) : s.routines.find(x => x.id === id)?.ex) || []).map(e => e.id), name: r.name || t('Routine') },
  })

  const units = supersetUnits(r.ex)
  // A group is a superset of two or more, or a circuit of any size (a one-exercise EMOM).
  const grouped = u => u.length > 1 || !!circuitOf(r.ex, u)
  const unitFirst = new Set(units.filter(grouped).map(u => u[0]))
  // Each superset gets a letter and each member its place in the round (A1, A2, B1…), so the
  // order you do them in reads off the list (#293).
  const ssPos = new Map()
  units.filter(grouped).forEach((u, k) => u.forEach((idx, n) => ssPos.set(idx, String.fromCharCode(65 + (k % 26)) + (n + 1))))
  const unitOf = new Map(units.flatMap(u => u.map(idx => [idx, u])))
  // Each exercise's unit, by the unit's place in the list (a superset is one unit): what slides
  // out of the way while one is held.
  const unitPos = new Map(units.flatMap((u, k) => u.map(idx => [idx, k])))
  // Name, rest and how the group runs (lib/circuit.js). A circuit's stations get one row per round,
  // so the session opens with the right number of sets to fill in.
  const saveGroup = (sg, meta) => edit(ex => {
    // A circuit times its own stations: the superset's rest between members (#1656) goes.
    setSupersetMeta(ex, sg, meta.circuit ? { ...meta, gap: 0 } : meta)
    setCircuit(ex, sg, meta.circuit)
    if (meta.circuit) {
      const members = ex.filter(e => e.sg === sg)
      const n = roundsPerStation(meta.circuit, members.length)
      for (const e of members) e.sets = n
    }
    cleanupSg(ex)
  })
  const editSuperset = i => {
    const sg = r.ex[i]?.sg
    if (!sg) return
    const u = unitOf.get(i)
    supersetSheet({ ...supersetMeta(r.ex, u), circuit: circuitOf(r.ex, u) }, meta => saveGroup(sg, meta), { single: u.length < 2 })
  }
  // Plan → routine → Routine type: the whole routine as one circuit, AMRAP, EMOM, intervals or the
  // run/walk program. Every exercise joins one group; Regular takes the clock off again.
  const allCircuit = r.ex.length > 0 && units.length === 1 ? circuitOf(r.ex, units[0]) : null
  const routineType = allCircuit ? (allCircuit.program === 'runwalk' ? 'runwalk' : allCircuit.mode) : 'regular'
  const pickRoutineType = v => {
    if (v === routineType) return
    if (v === 'regular') { edit(ex => { restoreRegular(ex); cleanupSg(ex) }); return }
    // A run/walk program with nothing in it yet starts with a run.
    if (!r.ex.length && v === 'runwalk') edit(ex => { ex.push({ id: '0685', ...pickedExerciseConfig('0685', undefined, useStore.getState().S) }) })
    else if (!r.ex.length) { toast(t('Add an exercise first, then pick how it runs.')); return }
    const sg = useStore.getState().S.routines.find(x => x.id === id)?.ex.find(e => e.sg)?.sg || ('sg' + uid())
    const cfg = defaultCircuit(v)
    edit(ex => { if (routineType === 'regular') rememberRegular(ex); for (const e of ex) e.sg = sg })
    saveGroup(sg, { ...supersetMeta(useStore.getState().S.routines.find(x => x.id === id).ex, units[0] || [0]), circuit: cfg })
    // Straight to its numbers, which is what anyone picking a type wants to set next.
    const ex2 = useStore.getState().S.routines.find(x => x.id === id).ex
    supersetSheet({ ...supersetMeta(ex2, ex2.map((_, k) => k)), circuit: circuitOf(ex2, ex2.map((_, k) => k)) }, meta => saveGroup(sg, meta), { single: ex2.length < 2 })
  }
  const typeName = v => (v === 'regular' ? t('Regular') : modeName(v === 'runwalk' ? { program: 'runwalk' } : { mode: v }))
  const inSS = new Set(units.filter(grouped).flat())
  const profile = activeProfile(S)
  const missingCount = profile ? r.ex.filter(e => !exAvailable(S, exOr(e.id))).length : 0
  const swipe = workoutControls(S).swipeSets

  // The exercises, the same in both modes: the list with its hold-to-move, swipe and rail.
  const list = () => <>
    {missingCount > 0 && <div className="card" style={{ marginBottom: 16, borderColor: 'var(--orange)' }}>
      <div className="row" style={{ gap: 8, alignItems: 'center' }}>
        <Icon name="warning" style={{ color: 'var(--orange)' }} />
        <div className="small">{t('{0} of {1} exercises need equipment outside "{2}"', missingCount, r.ex.length, profile.name)}</div>
      </div>
    </div>}

    {/* "Add exercise" heads the list (v1.3.11): with it under the last exercise, a long routine
        had to be scrolled to the bottom before anything could be added. */}
    <div className="row between plan-sec-h routine-ex-h">
      <h4 className="sec">{t('Exercises')}</h4>
      {r.ex.length > 0 && <Button size="sm" variant="tinted" icon="plus" data-tour="routine-add" onClick={addExercise}>{t('Add exercise')}</Button>}
    </div>
    {r.ex.length ? <div ref={reorder.listRef} onClickCapture={reorder.onClickCapture}
      className={'list routine-list' + (reorder.drag ? ' is-reordering' : '')}>{r.ex.map((e, i, all) => {
      // An unresolvable id is shown rather than skipped — hiding it left an entry you
      // could neither see nor delete, but that still turned up in the workout.
      const ex = exOr(e.id)
      const noEquip = profile && !exAvailable(S, ex)
      const linkedPrev = i > 0 && e.sg && r.ex[i - 1].sg === e.sg
      // At a superset's edge an arrow takes the exercise out of it rather than past a neighbour.
      const leavesUp = inSS.has(i) && !linkedPrev
      const leavesDown = inSS.has(i) && r.ex[i + 1]?.sg !== e.sg
      const isDragging = reorder.drag && i >= reorder.drag.first && i <= reorder.drag.last
      // A unit between where the held one was and where it would land slides out of its way.
      const pos = unitPos.get(i), d = reorder.drag
      const shift = d && !isDragging ? (d.slot > d.source && pos > d.source && pos <= d.slot ? -d.room : d.slot < d.source && pos >= d.slot && pos < d.source ? d.room : 0) : 0
      const flipKey = e.id + '#' + all.slice(0, i).filter(x => x.id === e.id).length
      const removeHere = () => (day ? removeForDay(i) : removeRoutineExercise(id, i))
      // What the row's buttons are called (P4): the exercise, with its place in the routine when
      // the same exercise is in it twice, so no two rows share a "Move up".
      const rowName = r.ex.filter(x => x.id === e.id).length > 1 ? `${i + 1}. ${exerciseNameText(ex)}` : exerciseNameText(ex)
      // A tap anywhere on the row opens the exercise's sheet; its Remove is the keyboard's way
      // to take it out. The row itself is no button (it holds the link and Move buttons, which a
      // screen reader would lose inside one): the name is, a real <button> stretched over the row
      // (.tap-main, card dismiss pass), with the rail's buttons above it, so pressing Move up
      // neither opens the sheet nor fills the row. The long press treats it as the row
      // (data-row-open, useRoutineReorder).
      const openEx = () => exConfigSheet(ex, e, (cfg, opened) => edit(x => { x[i] = { ...mergeSlotEdit(x[i], keepUntouched(x[i], cfg, opened)), id: x[i].id }; cleanupSg(x) }), removeHere, r, null, () => replace(i), undefined, { backups: true, ...(day ? { removeLabel: t('Remove for this day') } : { comingUp: true }) })
      const item = <div className={'item tap-host' + (inSS.has(i) ? ' in-ss' : '')}>
          {/* Shown on pointer devices only (index.css .routine-grip); the Move buttons and the
              long press stay the way in for a keyboard and a finger. */}
          <span className="routine-grip" data-drag-handle aria-hidden="true" title={t('Reorder exercises')}><Icon name="grip" /></span>
          {ssPos.has(i) && <span className="ss-pos" aria-label={t('Superset position {0}', ssPos.get(i))}>{ssPos.get(i)}</span>}
          <Thumb ex={ex} />
          <button type="button" className="grow item-open tap-main" data-row-open aria-haspopup="dialog" onClick={openEx}><span className={`tt ${exerciseNameClass(ex)}`}>{exerciseNameFor(ex)}</span><span className="ss">{exLine(viewTarget(S, e.id, lines[i]?.id === e.id ? lines[i] : e), exUnitOf(S, e.id), speedUnitOf(S), tmAtFor(S, e, r))}</span>
            {e.note && <span className="small dim" dir="auto" style={{ marginTop: 2 }}>{e.note}</span>}</button>
          {noEquip && <span className="tag" style={{ color: 'var(--orange-ink)', borderColor: 'var(--orange)' }} title={t('Needs {0}, which isn’t in your active profile', t(ex.eq))}><Icon name="warning" /></span>}
          {/* One rail (P4): the superset link beside the two move buttons, each a finger-sized
              target (index.css .re-rail). The first exercise has nothing above to link to, so its
              link cell stays empty and the arrows keep their place down the list. */}
          <div className="re-rail">
            {i > 0 ? <button className={'iconbtn re-link' + (linkedPrev ? ' on-ss' : '')} title={t('Superset with exercise above')} aria-label={nameIn(rowName, t('Superset with exercise above'))} aria-pressed={!!linkedPrev} onClick={() => toggleLink(i)}><Icon name="link" /></button>
              : <span className="re-link" aria-hidden="true" />}
            <button className="vh re-up" aria-label={t('Move {0} up', said(rowName))} title={leavesUp ? t('Move out of the superset') : t('Move up')} disabled={!moveRoutineEntry(r.ex, i, -1)} onClick={() => move(i, -1)}><Icon name="chevronUp" /></button>
            <button className="vh re-down" aria-label={t('Move {0} down', said(rowName))} title={leavesDown ? t('Move out of the superset') : t('Move down')} disabled={!moveRoutineEntry(r.ex, i, 1)} onClick={() => move(i, 1)}><Icon name="chevronDown" /></button>
          </div>
        </div>
      return <div key={i} data-routine-row data-ex-index={i} data-flip-key={flipKey} data-tour={i === 0 ? 'routine-ex' : undefined}
        className={'routine-drag-row' + (isDragging ? ' is-dragging' : '')}
        style={reorder.quiet ? { transition: 'none' }
          : isDragging ? { transform: `translate3d(0, ${d.deltaY}px, 0)`, scale: '1.02' }
          : d ? { transform: `translate3d(0, ${shift}px, 0)`, transition: `transform ${SLIDE_MS}ms ${EASE}` } : undefined}>
        {unitFirst.has(i) && (() => {
          const meta = supersetMeta(r.ex, unitOf.get(i))
          return <button type="button" className="ss-label ss-label-btn" onClick={() => editSuperset(i)} title={t('Name and rest of this superset')}>
            {(() => {
              const circ = circuitOf(r.ex, unitOf.get(i))
              return circ ? <><Icon name="stopwatch" /><span className="ss-label-name">{meta.name ? `${meta.name} · ${circuitLine(circ)}` : circuitLine(circ)}</span></>
                : <><Icon name="link" /><span className="ss-label-name">{meta.name || t('Superset')}</span>
                  {meta.gap > 0 && <span className="dim">· {t('{0} between exercises', fmtRest(meta.gap))}</span>}
                  {meta.rest > 0 && <span className="dim">· {t('{0} rest after each round', fmtRest(meta.rest))}</span>}</>
            })()}
            <Icon name="pencil" />
          </button>
        })()}
        {/* Swipe (v1.3.11, Settings → Swipe actions): toward the start takes the exercise out,
            with an Undo; nothing on the other side. The long press still picks the row up to
            reorder it (a press that has lifted keeps the swipe out), and the row's sheet keeps
            Remove for a keyboard. Rows are keyed by index, so the row shuts when the count changes. */}
        {swipe
          ? <SwipeRow className="swrow-item" deleteLabel={t('Remove')} deleteName={t('Remove {0}', said(rowName))} deleteIcon="minus" closeKey={r.ex.length}
            canSwipe={() => !reorder.lifted()} onDelete={removeHere}>{item}</SwipeRow>
          : item}
      </div>
    })}</div> : <EmptyState icon="dumbbell" text={t('No exercises yet. Add your first one!')}>
      <Button size="sm" variant="primary" icon="plus" data-tour="routine-add" onClick={addExercise}>{t('Add exercise')}</Button>
    </EmptyState>}

    {/* The first exercise has no link button, so the tip waits for the second. */}
    {r.ex.length > 1 && <div className="small dim row" style={{ margin: '10px 2px', gap: 5 }}><Icon name="link" style={{ fontSize: 'var(--fs-footnote)' }} />{t('Tap the link button on an exercise to superset it with the one above. You’ll do them back-to-back.')}</div>}
  </>

  const coverage = () => <>
    {/* Coverage of the routine as planned, so a gap shows up while you're building it
        rather than after a month of training around it. */}
    {r.ex.length > 0 && (() => {
      const load = loadOfRoutine(r)
      const { worked } = rankOf(load)
      return <div className="card" style={{ marginTop: 12 }}>
        <h2>{t('What this session hits')}</h2>
        <BodyMap load={load} body={S.body} hits={worked} />
        <div className="mchips">
          {worked.slice(0, 6).map(m => <span key={m} className="mchip">{t(MUSCLE_NAME[m])}</span>)}
        </div>
      </div>
    })()}
  </>

  if (day) return <div className="narrow">
    <div className="hdr">
      <button className="iconbtn" data-back={pathBefore() || '/home'} onClick={leave} aria-label={t('Back')}><Icon name="chevronLeft" /></button>
      <div style={{ flex: 1, marginInlineStart: 12, minWidth: 0 }}><h1>{r.name}</h1>
        <div className="sub">{fmtDate(day, true)}</div></div>
    </div>
    {/* What this screen changes, said once, and the way back while there is something to undo. */}
    <div className={'card day-edit-note' + (edited ? ' is-edited' : '')} data-day-edit>
      <div className="row" style={{ gap: 10, alignItems: 'flex-start' }}>
        <Icon name={edited ? 'pencil' : 'calendar'} className="day-edit-i" />
        <div className="grow small">
          {edited && <div className="day-edit-tag">{day === todayISO() ? t('edited for today') : t('edited for this day')}</div>}
          <div className="dim">{t('Only for {0}. The routine stays as it is.', fmtDate(day, true))}</div>
        </div>
      </div>
      {edited && <div style={{ marginTop: 10 }}><Button size="sm" variant="tinted" icon="reset" onClick={resetDay}>{t('Reset to routine')}</Button></div>}
    </div>
    {list()}
    {coverage()}
  </div>

  const note = routineNoteOf(r)
  const noteLine = heldLine?.id === id ? heldLine.on : !!note
  const toggleSetup = () => { setHeldLine(null); setSetupFor(setup ? null : id) }
  // The line under the name leads to the field itself, inside the row below the exercises.
  const showNote = () => {
    flushSync(() => setSetupFor(id))
    noteRef.current?.focus({ preventScroll: true })
    noteRef.current?.setSelectionRange(noteRef.current.value.length, noteRef.current.value.length)
    noteRef.current?.scrollIntoView?.({ block: 'center' })
  }
  const settingsSaid = [t(POLICY_NAME[r.prog || profileRule(S)] || POLICY_NAME.linear), folderOf(r) || t('No folder'), typeName(routineType),
    r.excludeFromProgression && t('Deload routine'), r.stretch === true && t('Stretching & mobility')].filter(Boolean)

  return <div className="narrow">
    <div className="hdr">
      <button className="iconbtn" data-back="/plan" data-tour="routine-back" onClick={() => nav('/plan')} aria-label={t('Plan')}><Icon name="chevronLeft" /></button>
      <div className="hdr-actions">
        {/* The star (#327, lib/routine-favs.js): a favourite leads Plan's list and the Start sheet. */}
        <button className={'iconbtn fav-btn' + (isFavRoutine(r) ? ' on' : '')} aria-pressed={isFavRoutine(r)} data-routine-fav
          aria-label={isFavRoutine(r) ? t('Remove from favourites') : t('Add to favourites')}
          onClick={() => { let on = false; update(s => { on = toggleFavRoutine(s, id) }); toast(on ? t('Starred. It leads your routines now.') : t('No longer a favourite.')) }}>
          <Icon name={isFavRoutine(r) ? 'starFill' : 'star'} /></button>
        <button className="iconbtn" aria-label={t('Pick an icon')} onClick={() => glyphPicker(r.emoji, g => update(s => { s.routines.find(x => x.id === id).emoji = g }))}><Icon name={glyphOf(r.emoji)} /></button>
      </div>
    </div>
    <RoutineName key={'name-' + id} name={r.name} onName={v => update(s => { s.routines.find(x => x.id === id).name = v || t('Routine') })} />
    {noteLine && <button type="button" className="rnote-line" data-routine-note-line aria-label={nameIn(t('Routine note'), note)} onClick={showNote}>
      <Icon name="note" /><span dir={note ? 'auto' : undefined}>{note || t('Routine note')}</span></button>}

    {list()}
    {/* Set once, looked at rarely: under the exercises, in one closed row that says what is set. */}
    <OptionsFold title={t('Routine settings')} open={setup} onToggle={toggleSetup} key={'setup-' + id}
      summary={settingsSaid.map((x, i) => <Fragment key={i}>{i > 0 && ' · '}<bdi>{x}</bdi></Fragment>)}>
      <div className="sect-b" style={{ marginBottom: 16 }}>
        <SelectRow icon="chartLine" title={t('Progression')} sheetTitle={t('Progression')}
          value={r.prog || profileRule(S)} onChange={v => update(s => { s.routines.find(x => x.id === id).prog = v })}
          options={ROUTINE_POLICIES.map(p => ({ value: p, label: t(POLICY_NAME[p]), subtitle: t(POLICY_DESC[p]) }))} />
        {/* Its folder in Plan (Q11): a block, a goal, or Archive. */}
        <RoutineFolderRow r={r} />
        {/* How the routine runs (lib/circuit.js): set by set, or on the clock as one circuit. */}
        <SelectRow icon="stopwatch" title={t('Routine type')} sheetTitle={t('Routine type')} value={routineType} onChange={pickRoutineType}
          options={['regular', 'circuit', 'amrap', 'emom', 'intervals', 'runwalk'].map(v => ({ value: v, label: typeName(v), subtitle: t(v === 'regular' ? 'Set by set, at your own pace. Supersets welcome.' : MODE_HINT[v]) }))} />
        {/* Two controls that read alike and are not (issue #294). Progression picks how this
            routine's own targets move, and "No automatic progression" keeps them where they are.
            This switch decides whether the routine's workouts count at all: a deload routine's
            sessions open at its own numbers and are never the baseline the next regular session
            progresses from (session-start.js, history.js entryExcluded). */}
        <Row icon="chartLineSlash" iconTint="var(--orange)" title={t('Deload routine')}
          subtitle={t('Its workouts do not count toward progression. They still show in history and statistics.')}>
          <Switch checked={r.excludeFromProgression === true} onChange={v => update(s => {
            const routine = s.routines.find(x => x.id === id)
            if (v) routine.excludeFromProgression = true
            else delete routine.excludeFromProgression
          })} />
        </Row>
        {/* Stretching and mobility (Discord, daviron26; lib/stretch-routines.ts): Plan lists it on its
            own and a workout can end with it as a stretch block. Written only when on. */}
        <Row icon="stretch" iconTint="var(--teal)" title={t('Stretching & mobility')}
          subtitle={t('Gets its own spot in Plan, and any workout can end with it as a stretch block.')}>
          <Switch checked={r.stretch === true} onChange={v => update(s => {
            const routine = s.routines.find(x => x.id === id)
            // Off is written as false, not taken away: a writer that does not stamp (v1.3.9, MCP)
            // gets a missing key put back by the server (api/sync-stamps.js keepKeys).
            if (v) routine.stretch = true
            else if ('stretch' in routine) routine.stretch = false
          })} />
        </Row>
      </div>
      <div className="small dim" style={{ margin: '-8px 2px 0' }}>
        {r.excludeFromProgression
          ? t('A deload routine opens at the numbers set here, so the progression above does not apply to it.') + ' ' + t('The next regular target continues from the last included workout.')
          : t(POLICY_DESC[r.prog || profileRule(S)] || POLICY_DESC.linear) + ' ' + t('Applies to every exercise in this routine that does not set its own rule.')}
      </div>
      {/* A note for the whole routine (#1742, lib/routine-note.ts): shown at the top of its workouts. */}
      <h4 className="sec">{t('Routine note')}</h4>
      {/* Drawn while the row is open only: every letter is saved as it is typed, and a note that came
          from another device meanwhile has to be in the field the next time it opens. */}
      {setup && <textarea ref={noteRef} className="input routine-note" data-routine-note rows={2} maxLength={ROUTINE_NOTE_MAX} aria-label={t('Routine note')}
        placeholder={t('How to run this routine. Shown at the top of the workout.')} defaultValue={routineNoteOf(r)}
        onFocus={() => setHeldLine(h => (h?.id === id ? h : { id, on: !!note }))}
        onChange={e => update(s => { setRoutineNote(s.routines.find(x => x.id === id), e.target.value) })} />}
    </OptionsFold>
    {coverage()}
    {/* The routine's own actions (P4): one grouped list instead of three stacked buttons, and
        Delete on its own below it, a red row that says what it removes. */}
    <div className="sect-b re-acts">
      <button type="button" className="lrow tap" onClick={() => {
        const copy = copyRoutine(r, t('Copy'))
        update(s => { s.routines.push(copy) })
        nav('/plan/r/' + copy.id)
      }}><Icon name="copy" className="re-act-i" /><span className="lrow-m"><span className="lrow-t">{t('Copy routine')}</span></span></button>
      {/* A link a friend taps to add this routine to their own openGym (components/RoutineShare.jsx). */}
      <button type="button" className="lrow tap" disabled={!r.ex.length} onClick={() => shareRoutineSheet(r)}><Icon name="share" className="re-act-i" /><span className="lrow-m"><span className="lrow-t">{t('Share with a friend')}</span></span></button>
      <button type="button" className="lrow tap" disabled={!r.ex.length} onClick={printRoutine}><Icon name="download" className="re-act-i" /><span className="lrow-m"><span className="lrow-t">{t('Print / Save as PDF')}</span></span></button>
    </div>
    <div className="sect-b re-acts re-danger">
      <button type="button" className="lrow tap danger" onClick={() => confirmSheet({
        title: t('Delete routine?'), message: t('“{0}” and its exercises will be removed.', r.name), confirmText: t('Delete'), danger: true,
        onConfirm: () => {
          update(s => { deleteRoutine(s, id) })
          nav('/plan')
        }
      })}><Icon name="trash" className="re-act-i" /><span className="lrow-m"><span className="lrow-t">{t('Delete routine')}</span>
        <span className="lrow-s">{t('“{0}” and its exercises will be removed.', r.name)}</span></span></button>
    </div>
  </div>
}
