import { isFavRoutine, toggleFavRoutine } from '../lib/routine-favs.js'
import { useNavigate, useParams } from 'react-router-dom'
import { useEffect, useId, useMemo, useRef, useState } from 'react'
import { useStore } from '../store/useStore.js'
import { useUI } from '../store/useUI.js'
import { exOr } from '../lib/exercises.js'
import { activeProfile, exAvailable } from '../lib/equipment.js'
import { uid, exerciseNameText, exCount } from '../lib/format.js'
import { estimateMinutes } from '../lib/session-builder.js'
import { t, exerciseNameFor, exerciseNameClass } from '../lib/i18n.js'
import { nameIn, said } from '../lib/a11y-name.js'
import { supersetUnits, moveRoutineEntry, cleanupSg, exLine, pickedExerciseConfig } from '../lib/history.js'
import { Thumb } from '../components/Media.jsx'
import EmptyState from '../components/EmptyState.jsx'
import { glyphPicker, exercisePicker, exConfigSheet, confirmSheet, supersetSheet, printPlanSheet } from '../sheets.jsx'
import { supersetMeta, setSupersetMeta } from '../lib/superset-meta.js'
import { circuitOf, setCircuit, roundsPerStation, defaultCircuit, rememberRegular, restoreRegular } from '../lib/circuit.js'
import { circuitLine, modeName, MODE_HINT } from '../lib/circuit-copy.js'
import { fmtRest } from '../lib/duration.js'
import Icon from '../components/Icon.jsx'
import { glyphOf } from '../lib/glyphs.js'
import { Button, Row, Segmented, SelectRow, Switch } from '../components/ui.jsx'
import { shareRoutineSheet } from '../components/RoutineShare.jsx'
import SwipeRow from '../components/SwipeRow.jsx'
import { RoutineFolderRow } from '../components/RoutineFolder.jsx'
import { intervalComposerSheet } from '../components/IntervalComposer.jsx'
import { workoutControls } from '../lib/workout-controls.js'
import { copyRoutine, deleteRoutine, replaceSlotExercise } from '../lib/routines.js'
import { markEntryUndone } from '../lib/sync-merge.js'
import { speedUnitOf } from '../lib/speed.js'
import { POLICIES_FOR, POLICY_NAME, POLICY_DESC, profileRule } from '../lib/progression.js'
import BodyMap from '../components/BodyMap.jsx'
import RoutineWeeklySets from '../components/RoutineWeeklySets.jsx'
import { loadOfRoutine, rankOf, MUSCLE_NAME } from '../lib/muscles.js'
import { viewTarget, exUnitOf } from '../lib/ex-unit.js'
import { BASE_VARIANT, MAX_VARIANTS, addVariant, removeVariant, routineAs, variantsOf, nextVariant } from '../lib/routine-variants.js'
import { blockOf } from '../lib/workout-model.js'
import { blockRuns, setUnitBlock, BLOCK_NAME, BLOCK_ICON } from '../lib/routine-blocks.js'

export const ROUTINE_LONG_PRESS_MS = 380
export const ROUTINE_DRAG_SLOP = 8

const clamp = (value, low, high) => Math.max(low, Math.min(high, value))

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

function scrollHostFor(node) {
  for (let parent = node.parentElement; parent && parent !== document.body; parent = parent.parentElement) {
    const overflowY = window.getComputedStyle(parent).overflowY
    if (/(auto|scroll)/.test(overflowY) && parent.scrollHeight > parent.clientHeight) return parent
  }
  return window
}

function autoScrollStep(host, clientY) {
  const edge = 64
  const maxStep = 14
  let top, bottom, scrollTop, maxScroll
  if (host === window) {
    const root = document.scrollingElement || document.documentElement
    top = window.visualViewport?.offsetTop || 0
    bottom = top + (window.visualViewport?.height || window.innerHeight || root.clientHeight)
    scrollTop = window.scrollY || root.scrollTop || 0
    maxScroll = Math.max(root.scrollHeight, document.body?.scrollHeight || 0) - (bottom - top)
  } else {
    const rect = host.getBoundingClientRect()
    top = rect.top; bottom = rect.bottom
    scrollTop = host.scrollTop; maxScroll = host.scrollHeight - host.clientHeight
  }
  if (clientY < top + edge && scrollTop > 0) return -Math.ceil(maxStep * clamp((top + edge - clientY) / edge, 0, 1))
  if (clientY > bottom - edge && scrollTop < maxScroll) return Math.ceil(maxStep * clamp((clientY - bottom + edge) / edge, 0, 1))
  return 0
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
  exercisesRef.current = exercises
  routineIdentityRef.current = routineIdentity
  onDropRef.current = onDrop
  const hasRows = exercises.length > 0

  useEffect(() => () => {
    suppressClickRef.current = false
    window.clearTimeout(suppressTimerRef.current)
  }, [])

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
      setDrag(null)
      const rect = list.getBoundingClientRect()
      const inside = x >= rect.left && x <= rect.right && y >= rect.top && y <= rect.bottom
      const geometry = unitGeometry(list, exercisesRef.current)
      if (commit && inside && geometry && matchesSnapshot(gesture) && gesture.targetSlot !== gesture.sourcePosition) {
        onDropRef.current(gesture.sourceIndex, gesture.targetSlot)
      }
    }
    const indicatorTop = (geometry, gesture, slot, listRect) => {
      if (slot === gesture.sourcePosition) return clamp(gesture.sourceTop - listRect.top, 0, listRect.height)
      const remaining = geometry.filter(unit => unit.position !== gesture.sourcePosition)
      let top
      if (slot <= 0) top = remaining[0]?.top ?? gesture.sourceTop
      else if (slot >= remaining.length) top = remaining.at(-1)?.bottom ?? gesture.sourceBottom
      else top = (remaining[slot - 1].bottom + remaining[slot].top) / 2
      return clamp(top - listRect.top, 0, listRect.height)
    }
    const updateDrag = (gesture, x, y, schedule = true) => {
      if (gestureRef.current !== gesture || !gesture.active || !matchesSnapshot(gesture)) {
        if (gestureRef.current === gesture) finish(gesture, false)
        return
      }
      const geometry = unitGeometry(list, exercisesRef.current)
      if (!geometry) { finish(gesture, false); return }
      const listRect = list.getBoundingClientRect()
      const remaining = geometry.filter(unit => unit.position !== gesture.sourcePosition)
      const probeY = clamp(y, listRect.top, listRect.bottom)
      const moved = Math.hypot(x - gesture.startX, y - gesture.startY) > ROUTINE_DRAG_SLOP
      const slot = moved ? remaining.reduce((count, unit) => count + (probeY > unit.center ? 1 : 0), 0) : gesture.sourcePosition
      const rawDelta = y - gesture.grabOffset - gesture.sourceTop
      const deltaY = clamp(rawDelta, listRect.top - gesture.sourceTop, listRect.bottom - gesture.sourceBottom)
      gesture.lastX = x; gesture.lastY = y; gesture.targetSlot = slot
      setDrag({ first: gesture.sourceUnit[0], last: gesture.sourceUnit.at(-1), deltaY, indicatorTop: indicatorTop(geometry, gesture, slot, listRect) })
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
      gesture.sourceTop = source.top; gesture.sourceBottom = source.bottom
      gesture.grabOffset = gesture.lastY - source.top; gesture.targetSlot = source.position
      gesture.scrollHost = scrollHostFor(list)
      gesture.captureTarget = gesture.downTarget
      try { gesture.captureTarget.setPointerCapture?.(gesture.pointerId) } catch { /* unsupported */ }
      suppressClickRef.current = true
      window.clearTimeout(suppressTimerRef.current)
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
  return { listRef, drag, onClickCapture, lifted }
}

/**
 * Takes exercise `i` out of routine `routineId` with an Undo (v1.3.11: the row's swipe and the
 * exercise sheet's Remove). While the routine's exercises are still what the removal left, Undo
 * puts the list back as it was, superset links included (a partner left alone loses its link,
 * cleanupSg). Once something else changed them, the exercise goes back in at its old place.
 */
// `vid`: the variant whose exercises it is (lib/routine-variants.js), A by default. A variant's
// exercises are synced as the routine's `variants` field, A's as its `ex`.
const exListOf = (routine, vid) => {
  const view = routineAs(routine, vid)
  return view && (vid === BASE_VARIANT || view !== routine) ? view.ex : null
}
const fieldOf = vid => (vid === BASE_VARIANT ? 'ex' : 'variants')
export function removeRoutineExercise(routineId, i, vid = BASE_VARIANT) {
  const st = useStore.getState()
  const routine = st.S.routines.find(x => x.id === routineId)
  const list = exListOf(routine, vid)
  const slot = list?.[i]
  if (!slot) return false
  const before = structuredClone(list)
  const base = Number(routine._f?.[fieldOf(vid)]) || 0
  st.update(s => {
    const ex = exListOf(s.routines.find(x => x.id === routineId), vid)
    if (!ex) return
    ex.splice(i, 1); cleanupSg(ex)
  })
  const now = useStore.getState().S.routines.find(x => x.id === routineId)
  const after = JSON.stringify(exListOf(now, vid))
  const del = Number(now?._f?.[fieldOf(vid)]) || 0
  useUI.getState().toast(t('“{0}” left the routine.', exerciseNameText(exOr(slot.id))),
    { action: t('Undo'), onAction: () => undoRemoveRoutineExercise({ routineId, i, before, after, base, del, vid }) })
  return true
}
export function undoRemoveRoutineExercise({ routineId, i, before, after, base, del, vid = BASE_VARIANT }) {
  if (!exListOf(useStore.getState().S.routines.find(x => x.id === routineId), vid)) {
    useUI.getState().toast(t('Too late, that one’s gone'))
    return false
  }
  useStore.getState().update(s => {
    const routine = s.routines.find(x => x.id === routineId)
    const ex = exListOf(routine, vid)
    // Put back exactly, so a change another device made to these exercises before it saw the
    // removal still wins (lib/sync-merge.js, "Undo").
    if (JSON.stringify(ex) === after) { ex.splice(0, ex.length, ...structuredClone(before)); if (del) markEntryUndone(routine, fieldOf(vid), base, del); return }
    ex.splice(Math.min(i, ex.length), 0, structuredClone(before[i]))
    cleanupSg(ex)
  })
  return true
}

export default function RoutineEdit({ planView }) {
  const addRef = useRef(null)
  const addId = useId()
  const navigate = useNavigate()
  const nav = path => planView ? navigate(path, { state: { planView } }) : navigate(path)
  const { id } = useParams()
  const S = useStore(s => s.S)
  const update = useStore(s => s.update)
  const toast = useUI(s => s.toast)
  const stored = S.routines.find(x => x.id === id)
  useEffect(() => { if (!stored) nav('/plan') }, [!!stored])
  // The variant shown (lib/routine-variants.js): A, the routine's own exercises, unless another is
  // picked. Everything below edits the exercises of the one shown; a variant removed on another
  // device falls back to A.
  const [shown, setShown] = useState(BASE_VARIANT)
  const variants = variantsOf(stored)
  const vid = variants.some(v => v.id === shown) ? shown : BASE_VARIANT
  // One object per stored routine and variant: B's view is built anew otherwise, and the reorder
  // hook below reads a new routine as a reason to drop the gesture it is in (lifting a row renders).
  const r = useMemo(() => routineAs(stored, vid), [stored, vid])
  const exOf = routine => exListOf(routine, vid)
  const edit = fn => update(s => { const ex = exOf(s.routines.find(x => x.id === id)); if (ex) fn(ex) })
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
  const replace = i => {
    const openedOn = r.ex[i]?.id
    const commit = (ex, fn) => {
      picker.close()
      let done = false
      edit(x => { if (x[i] && x[i].id === openedOn) { x[i] = fn(x[i]); done = true } })
      if (done) toast(t('Replaced with “{0}”', exerciseNameText(ex)))
    }
    const picker = exercisePicker((ex, quick) => {
      // The slot and the history as they are now, not as this render saw them: a sync can land
      // while the picker is open, and the new exercise's weight comes from its own sessions.
      const live = useStore.getState().S
      const slot = exOf(live.routines.find(x => x.id === id))?.[i]
      if (!slot || slot.id !== openedOn) { picker.close(); return }
      // "+" on the exercise that is already in the slot: nothing to replace, and no toast that
      // says something was.
      if (quick && ex.id === openedOn) { picker.close(); return }
      if (quick) { commit(ex, current => replaceSlotExercise(current, ex.id, live, id)); return }
      const next = replaceSlotExercise(slot, ex.id, live, id)
      exConfigSheet(ex, next, cfg => commit(ex, current => ({ id: ex.id, sg: current.sg, ...cfg })), null, r, null, null, t('Replace'), { backups: true })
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
      toast(t('“{0}” added to {1}', exerciseNameText(ex), r.name))
    } else {
      // Added straight into a mobility or cool-down block (N19): it goes to that part of the list.
      exConfigSheet(ex, null, cfg => edit(x => { x.push({ id: ex.id, ...cfg }); if (blockOf(cfg)) setUnitBlock(x, x.length - 1, blockOf(cfg)) }), null, r, null, null, undefined, { backups: true })
    }
  })

  const units = supersetUnits(r.ex)
  // Mobility, Main work and Cool-down over each run of the list, once the routine has a block (N19).
  const parts = blockRuns(r.ex)
  // A group is a superset of two or more, or a circuit of any size (a one-exercise EMOM).
  const grouped = u => u.length > 1 || !!circuitOf(r.ex, u)
  const unitFirst = new Set(units.filter(grouped).map(u => u[0]))
  // Each superset gets a letter and each member its place in the round (A1, A2, B1…), so the
  // order you do them in reads off the list (#293).
  const ssPos = new Map()
  units.filter(grouped).forEach((u, k) => u.forEach((idx, n) => ssPos.set(idx, String.fromCharCode(65 + (k % 26)) + (n + 1))))
  const unitOf = new Map(units.flatMap(u => u.map(idx => [idx, u])))
  // Name, rest and how the group runs (lib/circuit.js). A circuit's stations get one row per round,
  // so the session opens with the right number of sets to fill in.
  const saveGroup = (sg, meta) => edit(ex => {
    setSupersetMeta(ex, sg, meta)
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
    const sg = exOf(useStore.getState().S.routines.find(x => x.id === id))?.find(e => e.sg)?.sg || ('sg' + uid())
    const cfg = defaultCircuit(v)
    edit(ex => { if (routineType === 'regular') rememberRegular(ex); for (const e of ex) e.sg = sg })
    saveGroup(sg, { ...supersetMeta(exOf(useStore.getState().S.routines.find(x => x.id === id)), units[0] || [0]), circuit: cfg })
    // Straight to its numbers, which is what anyone picking a type wants to set next.
    const ex2 = exOf(useStore.getState().S.routines.find(x => x.id === id))
    supersetSheet({ ...supersetMeta(ex2, ex2.map((_, k) => k)), circuit: circuitOf(ex2, ex2.map((_, k) => k)) }, meta => saveGroup(sg, meta), { single: ex2.length < 2 })
  }
  // Compose for me (O14, components/IntervalComposer.jsx): an interval session dealt from the kinds
  // picked, in place of what the routine holds. A routine already on the clock keeps its circuit,
  // name and rest; an empty one starts as intervals.
  const canCompose = !r.ex.length || ['circuit', 'amrap', 'emom', 'intervals'].includes(routineType)
  // An EMOM runs `count` intervals, one station each: more stations than that would never come up.
  const composeMax = routineType === 'emom' && allCircuit?.count ? allCircuit.count : undefined
  const compose = () => intervalComposerSheet(ids => {
    const apply = () => {
      const st = useStore.getState().S
      const cur = exOf(st.routines.find(x => x.id === id))
      const curUnits = supersetUnits(cur)
      const was = cur.length && curUnits.length === 1 ? circuitOf(cur, curUnits[0]) : null
      const cfg = was && !was.program ? was : defaultCircuit('intervals')
      const meta = cur.length ? supersetMeta(cur, curUnits[0]) : {}
      const sg = cur.find(e => e.sg)?.sg || ('sg' + uid())
      // Each new exercise's own sets are remembered first, so Regular later gives them back
      // instead of keeping the clock's rounds as sets.
      const fresh = rememberRegular(ids.map(i => ({ id: i, ...pickedExerciseConfig(i, undefined, st) })))
      for (const e of fresh) e.sg = sg
      edit(ex => { ex.splice(0, ex.length, ...fresh) })
      saveGroup(sg, { ...meta, circuit: cfg })
      toast(t('Session composed.'))
    }
    if (exOf(useStore.getState().S.routines.find(x => x.id === id))?.length) {
      confirmSheet({ title: t('Replace the exercises?'), message: t('The composed session takes the place of the exercises in this routine.'), confirmText: t('Replace'), onConfirm: apply })
    } else apply()
  }, { max: composeMax })
  const typeName = v => (v === 'regular' ? t('Regular') : modeName(v === 'runwalk' ? { program: 'runwalk' } : { mode: v }))
  const inSS = new Set(units.filter(grouped).flat())
  const profile = activeProfile(S)
  const missingCount = profile ? r.ex.filter(e => !exAvailable(S, exOr(e.id))).length : 0
  const swipe = workoutControls(S).swipeSets
  // Variants (#1022): a new one starts as a copy of the exercises shown, and is shown at once.
  const canAddVariant = variants.length < MAX_VARIANTS
  const addOneVariant = () => {
    let made = null
    update(s => { made = addVariant(s.routines.find(x => x.id === id), vid) })
    if (made) setShown(made)
  }
  const shownVariant = variants.find(v => v.id === vid) || variants[0]
  const removeShownVariant = () => confirmSheet({
    title: t('Remove variant {0}?', shownVariant.name), message: t('Its exercises go with it. Your workout history is kept.'), confirmText: t('Remove'), danger: true,
    onConfirm: () => { update(s => { removeVariant(s.routines.find(x => x.id === id), vid) }); setShown(BASE_VARIANT) },
  })
  const upNext = variants.length > 1 ? variants.find(v => v.id === nextVariant(S, stored)) : null

  return <div className="narrow iv-routine-edit">
    <div className="hdr">
      <button className="iconbtn" data-back="/plan" data-tour="routine-back" onClick={() => nav('/plan')} aria-label={t('Plan')}><Icon name="chevronLeft" /></button>
      <div style={{ flex: 1, margin: '0 12px' }}>
        <input className="input" data-tour="routine-name" aria-label={t('Routine name')} defaultValue={r.name} style={{ fontWeight: 600, fontSize: 'var(--fs-title3)', letterSpacing: '-.021em' }}
          onChange={e => update(s => { s.routines.find(x => x.id === id).name = e.target.value.trim() || t('Routine') })} />
      </div>
      {/* The star (#327, lib/routine-favs.js): a favourite leads Plan's list and the Start sheet. */}
      <button className={'iconbtn fav-btn' + (isFavRoutine(r) ? ' on' : '')} aria-pressed={isFavRoutine(r)} data-routine-fav
        aria-label={isFavRoutine(r) ? t('Remove from favourites') : t('Add to favourites')}
        onClick={() => { let on = false; update(s => { on = toggleFavRoutine(s, id) }); toast(on ? t('Starred. It leads your routines now.') : t('No longer a favourite.')) }}>
        <Icon name={isFavRoutine(r) ? 'starFill' : 'star'} /></button>
      <button className="iconbtn" aria-label={t('Pick an icon')} onClick={() => glyphPicker(r.emoji, g => update(s => { s.routines.find(x => x.id === id).emoji = g }))}><Icon name={glyphOf(r.emoji)} /></button>
    </div>

    {r.ex.length > 0 && <button className="iv-routine-summary" type="button" aria-describedby={addId}
      onClick={() => addRef.current?.focus()}>
      <strong>{exCount(r.ex.length)}</strong>
      <span>{routineType === 'regular'
        ? [t('{0} sets', r.ex.reduce((n, e) => n + Math.max(1, Number(e.sets) || 1), 0)), t('{0} min', estimateMinutes(r.ex))].join(' · ')
        : typeName(routineType)}</span>
      <Icon name="chevronDown" />
    </button>}

    <div className="sect-b" style={{ marginBottom: 16 }}>
      <SelectRow icon="chartLine" title={t('Progression')} sheetTitle={t('Progression')}
        value={r.prog || profileRule(S)} onChange={v => update(s => { s.routines.find(x => x.id === id).prog = v })}
        options={POLICIES_FOR.reps.map(p => ({ value: p, label: t(POLICY_NAME[p]), subtitle: t(POLICY_DESC[p]) }))} />
      {/* Its folder in Plan (Q11): a block, a goal, or Archive. */}
      <RoutineFolderRow r={r} />
      {/* How the routine runs (lib/circuit.js): set by set, or on the clock as one circuit. */}
      <SelectRow icon="stopwatch" title={t('Routine type')} sheetTitle={t('Routine type')} value={routineType} onChange={pickRoutineType}
        options={['regular', 'circuit', 'amrap', 'emom', 'intervals', 'runwalk'].map(v => ({ value: v, label: typeName(v), subtitle: t(v === 'regular' ? 'Set by set, at your own pace. Supersets welcome.' : MODE_HINT[v]) }))} />
      {canCompose && <Row icon="shuffle" title={t('Compose for me')} subtitle={t('Legs, upper body, core and cardio, dealt out in turn.')} accessory="chevron" onClick={compose} />}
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
    </div>
    <div className="small dim" style={{ margin: '-10px 2px 16px' }}>
      {r.excludeFromProgression
        ? t('A deload routine opens at the numbers set here, so the progression above does not apply to it.') + ' ' + t('The next regular target continues from the last included workout.')
        : t(POLICY_DESC[r.prog || profileRule(S)] || POLICY_DESC.linear) + ' ' + t('Applies to every exercise in this routine that does not set its own rule.')}
    </div>

    {missingCount > 0 && <div className="card" style={{ marginBottom: 16, borderColor: 'var(--orange)' }}>
      <div className="row" style={{ gap: 8, alignItems: 'center' }}>
        <Icon name="warning" style={{ color: 'var(--orange)' }} />
        <div className="small">{t('{0} of {1} exercises need equipment outside "{2}"', missingCount, r.ex.length, profile.name)}</div>
      </div>
    </div>}

    {/* Variants (#1022, lib/routine-variants.js): A is the routine's own exercises, B and on take
        turns with it, one per session. The switcher picks which one the list below edits. */}
    {variants.length > 1 && <div className="re-variants" style={{ marginBottom: 16 }}>
      <div className="row between plan-sec-h">
        <h4 className="sec" id="re-variants-h">{t('Variants')}</h4>
        {canAddVariant && <Button size="sm" variant="tinted" icon="plus" onClick={addOneVariant}>{t('Add a variant')}</Button>}
      </div>
      <Segmented ariaLabelledby="re-variants-h" value={vid} onChange={setShown} options={variants.map(v => ({ value: v.id, label: v.name }))} />
      <div className="row between small dim" style={{ margin: '6px 2px 0', gap: 8, alignItems: 'center' }}>
        <span>{t('Variants take turns each time you train the routine.')}{upNext ? ' ' + t('Up next') + ': ' + upNext.name : ''}</span>
        {vid !== BASE_VARIANT && <Button size="sm" variant="ghost" onClick={removeShownVariant}>{t('Remove variant')}</Button>}
      </div>
    </div>}

    {/* "Add exercise" heads the list (v1.3.11): with it under the last exercise, a long routine
        had to be scrolled to the bottom before anything could be added. */}
    <div className="row between plan-sec-h routine-ex-h">
      <h4 className="sec">{t('Exercises')}</h4>
      <Button ref={addRef} id={addId} size="sm" variant="tinted" icon="plus" data-tour="routine-add" onClick={addExercise}>{t('Add exercise')}</Button>
    </div>
    {r.ex.length ? <div ref={reorder.listRef} onClickCapture={reorder.onClickCapture}
      className={'list routine-list' + (reorder.drag ? ' is-reordering' : '')}>{r.ex.map((e, i) => {
      // An unresolvable id is shown rather than skipped — hiding it left an entry you
      // could neither see nor delete, but that still turned up in the workout.
      const ex = exOr(e.id)
      const noEquip = profile && !exAvailable(S, ex)
      const linkedPrev = i > 0 && e.sg && r.ex[i - 1].sg === e.sg
      // At a superset's edge an arrow takes the exercise out of it rather than past a neighbour.
      const leavesUp = inSS.has(i) && !linkedPrev
      const leavesDown = inSS.has(i) && r.ex[i + 1]?.sg !== e.sg
      const isDragging = reorder.drag && i >= reorder.drag.first && i <= reorder.drag.last
      const removeHere = () => removeRoutineExercise(id, i, vid)
      // What the row's buttons are called (P4): the exercise, with its place in the routine when
      // the same exercise is in it twice, so no two rows share a "Move up".
      const rowName = r.ex.filter(x => x.id === e.id).length > 1 ? `${i + 1}. ${exerciseNameText(ex)}` : exerciseNameText(ex)
      // A tap anywhere on the row opens the exercise's sheet; its Remove is the keyboard's way
      // to take it out. The row itself is no button (it holds the link and Move buttons, which a
      // screen reader would lose inside one): the name is, a real <button> stretched over the row
      // (.tap-main, card dismiss pass), with the rail's buttons above it, so pressing Move up
      // neither opens the sheet nor fills the row. The long press treats it as the row
      // (data-row-open, useRoutineReorder).
      // A new part of the session (N19) takes its superset along and moves to that part of the list.
      const openEx = () => exConfigSheet(ex, e, cfg => edit(x => {
        const was = blockOf(x[i])
        x[i] = { id: x[i].id, sg: x[i].sg, ...(x[i].sg ? { sgName: x[i].sgName, sgRest: x[i].sgRest, ...(x[i].sgCircuit ? { sgCircuit: x[i].sgCircuit } : {}) } : {}), ...cfg }
        cleanupSg(x)
        if (blockOf(cfg) !== was) setUnitBlock(x, i, blockOf(cfg))
      }), removeHere, r, null, () => replace(i), undefined, { backups: true })
      const item = <div className={'item tap-host' + (inSS.has(i) ? ' in-ss' : '')}>
          {/* Shown on pointer devices only (index.css .routine-grip); the Move buttons and the
              long press stay the way in for a keyboard and a finger. */}
          <span className="routine-grip" data-drag-handle aria-hidden="true" title={t('Reorder exercises')}><Icon name="grip" /></span>
          {ssPos.has(i) && <span className="ss-pos" aria-label={t('Superset position {0}', ssPos.get(i))}>{ssPos.get(i)}</span>}
          <Thumb ex={ex} />
          <button type="button" className="grow item-open tap-main" data-row-open aria-haspopup="dialog" onClick={openEx}><span className={`tt ${exerciseNameClass(ex)}`}>{exerciseNameFor(ex)}</span><span className="ss">{exLine(viewTarget(S, e.id, e), exUnitOf(S, e.id), speedUnitOf(S))}</span>
            {e.note && <span className="small dim" style={{ marginTop: 2 }}>{e.note}</span>}</button>
          {noEquip && <span className="tag" style={{ color: 'var(--orange-ink)', borderColor: 'var(--orange)' }} title={t('Needs {0}, which isn’t in your active profile', t(ex.eq))}><Icon name="warning" /></span>}
          {/* One rail (P4): the superset link beside the two move buttons, each a finger-sized
              target (index.css .re-rail). The first exercise has nothing above to link to, so its
              link cell stays empty and the arrows keep their place down the list. */}
          <div className="re-rail">
            {i > 0 ? <button className={'iconbtn re-link' + (linkedPrev ? ' on-ss' : '')} title={t('Superset with exercise above')} aria-label={nameIn(rowName, t('Superset with exercise above'))} aria-pressed={!!linkedPrev} onClick={() => toggleLink(i)}><Icon name="link" /></button>
              : <span className="re-link" aria-hidden="true" />}
            <button className="iconbtn re-up" aria-label={t('Move {0} up', said(rowName))} title={leavesUp ? t('Move out of the superset') : t('Move up')} disabled={!moveRoutineEntry(r.ex, i, -1)} onClick={() => move(i, -1)}><Icon name="chevronUp" /></button>
            <button className="iconbtn re-down" aria-label={t('Move {0} down', said(rowName))} title={leavesDown ? t('Move out of the superset') : t('Move down')} disabled={!moveRoutineEntry(r.ex, i, 1)} onClick={() => move(i, 1)}><Icon name="chevronDown" /></button>
          </div>
        </div>
      return <div key={i} data-routine-row data-ex-index={i} data-tour={i === 0 ? 'routine-ex' : undefined}
        className={'routine-drag-row' + (isDragging ? ' is-dragging' : '')}
        style={isDragging ? { transform: `translate3d(0, ${reorder.drag.deltaY}px, 0)` } : undefined}>
        {parts.has(i) && <div className="block-h" role="heading" aria-level={3}><Icon name={BLOCK_ICON[parts.get(i)]} />{t(BLOCK_NAME[parts.get(i)])}</div>}
        {unitFirst.has(i) && (() => {
          const meta = supersetMeta(r.ex, unitOf.get(i))
          return <button type="button" className="ss-label ss-label-btn" onClick={() => editSuperset(i)} title={t('Name and rest of this superset')}>
            {(() => {
              const circ = circuitOf(r.ex, unitOf.get(i))
              return circ ? <><Icon name="stopwatch" /><span className="ss-label-name">{meta.name ? `${meta.name} · ${circuitLine(circ)}` : circuitLine(circ)}</span></>
                : <><Icon name="link" /><span className="ss-label-name">{meta.name || t('Superset')}</span>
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
    })}{reorder.drag && <div className="routine-drop-indicator" data-testid="routine-drop-indicator"
      aria-hidden="true" style={{ top: `${reorder.drag.indicatorTop}px` }} />}</div> : <EmptyState icon="dumbbell" title={t('No exercises yet. Add your first one!')} text={t('A routine is your repeatable session, ready every week.')}>
      <Button size="sm" variant="tinted" icon="plus" onClick={addExercise}>{t('Add exercise')}</Button>
    </EmptyState>}

    <RoutineWeeklySets S={S} />
    {/* Coverage of the routine as planned, so a gap shows up while you're building it
        rather than after a month of training around it. */}
    {r.ex.length > 0 && (() => {
      const load = loadOfRoutine(r)
      const { worked } = rankOf(load)
      return <div className="card" style={{ marginTop: 12 }}>
        <h2>{t('What this session hits')}</h2>
        <BodyMap load={load} body={S.body} />
        <div className="mchips">
          {worked.slice(0, 6).map(m => <span key={m} className="mchip">{t(MUSCLE_NAME[m])}</span>)}
        </div>
      </div>
    })()}

    <div className="small dim row" style={{ margin: '10px 2px', gap: 5 }}><Icon name="link" style={{ fontSize: 'var(--fs-footnote)' }} />{t('Tap the link button on an exercise to superset it with the one above. You’ll do them back-to-back.')}</div>
    {/* The routine's own actions (P4): one grouped list instead of three stacked buttons, and
        Delete on its own below it, a red row that says what it removes. */}
    <div className="sect-b re-acts">
      <button type="button" className="lrow tap" onClick={() => {
        const copy = copyRoutine(stored, t('Copy'))
        update(s => { s.routines.push(copy) })
        nav('/plan/r/' + copy.id)
      }}><Icon name="copy" className="re-act-i" /><span className="lrow-m"><span className="lrow-t">{t('Copy routine')}</span></span></button>
      {/* A link a friend taps to add this routine to their own openGym (components/RoutineShare.jsx). */}
      {/* A first variant (#1022): a copy of these exercises to change, trained every other time. */}
      {variants.length === 1 && <button type="button" className="lrow tap" disabled={!r.ex.length} onClick={addOneVariant}><Icon name="shuffle" className="re-act-i" /><span className="lrow-m"><span className="lrow-t">{t('Add a variant')}</span>
        <span className="lrow-s">{t('Variants take turns each time you train the routine.')}</span></span></button>}
      {/* The share carries the saved routine's variants. The printout shows variant A. */}
      <button type="button" className="lrow tap" disabled={!stored.ex.length} onClick={() => shareRoutineSheet(stored)}><Icon name="share" className="re-act-i" /><span className="lrow-m"><span className="lrow-t">{t('Share with a friend')}</span></span></button>
      <button type="button" className="lrow tap" disabled={!stored.ex.length} onClick={printRoutine}><Icon name="download" className="re-act-i" /><span className="lrow-m"><span className="lrow-t">{t('Print / Save as PDF')}</span></span></button>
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
