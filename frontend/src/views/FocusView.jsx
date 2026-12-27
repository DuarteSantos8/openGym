import { TempoTag, tempoGuideSheet, RepHoldTag, repHoldGuideSheet } from '../components/Tempo.jsx'
import { repHoldOf } from '../lib/rep-hold.ts'
import { tempoOf, guideReps } from '../lib/tempo.js'
import { useEffect, useState } from 'react'
import { useStore } from '../store/useStore.js'
import { useUI } from '../store/useUI.js'
import { EXIDX, exOr } from '../lib/exercises.ts'
import { clampIncline, INCLINE_MAX, INCLINE_STEP, clampLevel, LEVEL_MAX, cardioCol } from '../lib/incline.js'
import { exerciseNameClass, exerciseNameFor, t, tn } from '../lib/i18n.js'
import { fmtDate, fmtNum, fmtPlate, exerciseNameText, capFirst } from '../lib/format.ts'
import { EFFORT, effortOf, warmupEffortOn, modeOf, isBw } from '../lib/history.ts'
import { lastEntryFor, pinnedNoteFor, entryPlan } from '../lib/history.ts'
import { effortColor, rirOf } from '../lib/effort.ts'
import { progressionGuidance } from '../lib/progression-copy.js'
import { dayPlanOf } from '../lib/day-entry.ts'
import { needsFirstWeight, tickedWithoutWeight } from '../lib/first-weight.ts'
import { FirstWeightLine, NoWeightLine, SwapChip, backupItems } from '../components/FirstWeight.jsx'
import { warmupRestSecFor } from '../lib/supersetFlow.js'
import {
  addCluster, addDrop, addSideCluster, addSideDrop, clustersOf, dropsOf, isClusterSet,
  isFailureSet, isSideSet, isWarmupRow, isRestPauseSet, nextBurstReps, restPauseParts, toggleFailure, nextDropWeight, setClusterAt,
  removeAnyDropAt, removeBurstAt, setDropAt, setSideClusterAt, setSideDropAt, setSideField,
} from '../lib/workout-model.ts'
import { weightIncrement, stepWeight } from '../lib/progression.ts'
import { speedUnitOf, toSpeed, fromSpeed } from '../lib/speed.js'
import { effortPickerSheet, exerciseDetailSheet, exerciseHistorySheet, exerciseNoteSheet, menuSheet, barWeightSheet, weightMeansSheet, weightMeansLabel } from '../sheets.jsx'
import { loadingFor, rowLoad } from '../lib/plates.ts'
import { usesBar } from '../lib/bar.ts'
import { plateText } from '../lib/plate-text.js'
import { entryDbLoad, isBellEx, ownedWeightsFor, stepOwned } from '../lib/dumbbells.ts'
import { sessionGymView } from '../lib/gym-inventory.ts'
import { entryContext } from '../lib/gym-split.js'
import { sessionHistory } from '../lib/backfill.js'
import { nameIn } from '../lib/a11y-name.js'
import { isoRun } from '../lib/bidi.js'
import { MUSCLE_NAME } from '../lib/muscles.ts'
import { exView } from '../lib/ex-unit.js'
import Icon from '../components/Icon.jsx'
import { BandChips } from '../components/Bands.jsx'
import { usesBands, setBandsOf, toggleSetBand } from '../lib/bands.js'
import Media from '../components/Media.jsx'
import Glyph from '../components/Glyph.jsx'
import { Button, Stepper } from '../components/ui.jsx'
import { wheelOn, openSetWheel } from '../components/NumberWheel.jsx'
import { canEnterPlates, openPlateEntry, plateSides } from '../components/PlateEntry.jsx'
import './FocusView.css'
import { youtubeSearchUrl } from '../lib/youtube.js'
import { openExternal } from '../components/CustomMedia.jsx'
import { isOn } from '../lib/modules.js'
import CardioEffortChip from '../components/CardioEffortChip.jsx'
import EmptyState from '../components/EmptyState.jsx'

const firstIncomplete = entry => {
  const sets = entry?.sets || []
  const index = sets.findIndex(set => !set.done)
  return index < 0 ? Math.max(0, sets.length - 1) : index
}

const clampSet = (entry, index) => Math.min(Math.max(index, 0), Math.max(0, (entry?.sets?.length || 0) - 1))

// The order the arrows walk a superset in: each exercise's warm-ups, then round by round, the order
// it is done in (supersetFlowStep, #2051). The two sides of a timed hold are one set of a round.
const supersetSequence = (entries, unit) => {
  const rows = unit.map(entryIdx => (entries[entryIdx]?.sets || []).map((set, setIdx) => ({ entryIdx, setIdx, warm: isWarmupRow(set) })))
  const work = rows.map((list, k) => {
    const sets = entries[unit[k]]?.sets || []
    return list.filter(item => !item.warm).reduce((out, item) => {
      const pair = sets[item.setIdx].side === 'R' && sets[item.setIdx - 1]?.side === 'L' && out.length
      if (pair) out.at(-1).push(item); else out.push([item])
      return out
    }, [])
  })
  const rounds = Math.max(0, ...work.map(list => list.length))
  return [
    ...rows.flatMap(list => list.filter(item => item.warm)),
    ...Array.from({ length: rounds }, (_, round) => work.flatMap(list => list[round] || [])).flat(),
  ]
}

const toggleWarmup = row => {
  const next = { ...row }
  if (isWarmupRow(next)) {
    delete next.phase
    delete next.warmup
  } else {
    next.phase = 'warmup'
    // A warm-up is never taken to failure (isFailureSet ignores it anyway); dropping the mark
    // keeps it from coming back if the row is made a work set again.
    delete next.failure
  }
  return next
}

const addDropTo = (row, target) => {
  if (isSideSet(row)) return addSideDrop(row, target?.intensifier?.pct)
  const drops = dropsOf(row).length ? dropsOf(row) : row.drops || []
  const base = drops.at(-1)?.w ?? row.w ?? 0
  return addDrop(row, { w: nextDropWeight(base, target?.intensifier?.pct), r: row.r || 0 })
}

const addBurstTo = (row, restSec, size) => {
  // One more mini-set of a cluster set is the same size again; a burst halves.
  const mini = isClusterSet(row) && size > 0 ? size : 0
  if (isSideSet(row)) return addSideCluster(row, restSec, mini)
  const clusters = clustersOf(row).length ? clustersOf(row) : row.clusters || []
  const reps = mini || nextBurstReps(clusters.at(-1)?.r ?? row.r ?? 0)
  return { ...addCluster(row, { r: reps, restSec }), r: (row.r || 0) + reps }
}

// A burst's reps, with the row's total kept in step.
const setBurst = (row, index, value) => {
  const delta = (Number(value) || 0) - (clustersOf(row)[index]?.r ?? row.clusters?.[index]?.r ?? 0)
  return { ...setClusterAt(row, index, { r: value }), r: Math.max(0, (row.r || 0) + delta) }
}

function Prescription({ entry, setIdx, unit, fallbackRest, warmupRest, children }) {
  const secs = n => t('Rest') + ' ' + isoRun(n + 's')
  const target = entry.target || {}
  // Double progression's range is the plan's (`planned`, as the Cards layout reads it). Today's
  // `target.reps` is only where the session aims, and sits on the floor after a weight increase,
  // which used to print "8–8".
  const plan = dayPlanOf(entry)
  const top = plan?.repsMin > 0 && plan.reps > target.repsMin ? plan.reps : target.reps
  const reps = target.repsMin > 0 ? `${target.repsMin}–${top}` : target.reps > 0 ? String(target.reps) : ''
  const load = target.weight > 0
    ? isoRun(`@ ${fmtPlate(target.weight)}${target.weightMax > target.weight ? `–${fmtPlate(target.weightMax)}` : ''} ${unit}`)
    : ''
  const rpe = target.rpeMin > 0
    ? `${t('RPE')} ${isoRun(fmtNum(target.rpeMin) + (target.rpeMax > target.rpeMin ? `–${fmtNum(target.rpeMax)}` : ''))}`
    : ''
  // An exercise on 'No timer' (restOff) shows no rest, whatever the default is.
  const rest = target.restOff === true ? '' : target.restSec > 0 ? secs(target.restSec) : fallbackRest > 0 ? secs(fallbackRest) : ''
  // A warm-up says so instead: the reps, load and RPE above are the work sets', and its own are in
  // the fields below. Its rest is the one between warm-ups where there is one.
  const restSec = target.restOff === true ? 0 : target.restSec > 0 ? target.restSec : fallbackRest
  const warmRest = warmupRestSecFor(entry, setIdx, restSec, warmupRest)
  const badges = isWarmupRow(entry.sets?.[setIdx]) ? [t('Warm-up'), warmRest > 0 && secs(warmRest)].filter(Boolean) : [reps && `${isoRun(reps)} ${t('Reps')}`, load, rpe, rest, target.tempo].filter(Boolean)

  const sets = entry.sets || []
  // Both sides of a timed hold are one set: 2/3 after the first, not 3/6 (as setNumberAt counts).
  const setsIn = n => sets.slice(0, n).filter((s, i) => !(s.side === 'R' && sets[i - 1]?.side === 'L')).length
  return <div className="focus-prescription">
    {sets.length > 0 && <span className="focus-badge focus-progress">{setsIn(setIdx + 1)}/{setsIn(sets.length)}</span>}
    {badges.map(label => <span className="focus-badge" key={label}>{label}</span>)}
    {children}
  </div>
}

function PlanBadge({ entry, mode, unit }) {
  const planned = mode !== 'cardio' ? dayPlanOf(entry) : null
  const racked = entry.racked ? <span className="focus-badge plan">{t('moved to a weight on your list')}</span> : null
  if (!planned) return racked
  const today = entry.target || {}
  // A training-max rule's plan is its own sets for today (and its TM), not the slot's (QA 1.4.7).
  const plan = entryPlan(planned, today, mode, unit)
  const todaySets = today.sets || planned.sets || 1
  const inPlan = plan.tm || (mode === 'time'
    ? today.sec == null || (planned.secMin > 0 ? today.sec >= planned.secMin && today.sec <= planned.sec : today.sec === planned.sec)
    : today.reps == null || (planned.repsMin > 0 ? today.reps >= planned.repsMin && today.reps <= planned.reps : today.reps === planned.reps))
  if (todaySets === plan.sets && inPlan)
    return entry.carried ? <><span className="focus-badge plan">{t('reps from your last session')}</span>{racked}</> : racked
  return <><span className="focus-badge plan">{t('Plan: {0}', plan.text)}</span>{racked}</>
}

// `onOpen`: a tap enters the weight by plates (components/PlateEntry.jsx), while the set can be changed.
function PlateBadge({ S, entry, set, onOpen }) {
  if (!set || !isOn(S, 'plates')) return null   // Settings → Modules: Plates and warm-ups off
  if (modeOf({ ...(entry.target || {}), id: entry.id }) !== 'reps') return null
  const { kind, base, inv, of } = loadingFor(S, { ...(entry.target || {}), id: entry.id })
  const load = rowLoad(kind, set.w, base, inv, of)
  if (!load) return null
  // One set at a time here, so the bar it counts with is always named (lib/plate-text.js).
  const text = plateText(load, { unit: S.unit, base, first: true, bar: usesBar(entry.id) })
  const body = <><Icon name="plate" /><span>{text}{load.missing > 0 && <> · <span className="short">{t('{0} short', isoRun(fmtPlate(load.missing) + ' ' + S.unit))}</span></>}</span></>
  return onOpen
    ? <button type="button" className="focus-badge plate" aria-haspopup="dialog" title={t('Enter by plates')} onClick={onOpen}>{body}<Icon name="chevronRight" /></button>
    : <span className="focus-badge plate">{body}</span>
}

export default function FocusView({
  entryIdx, unit, onToggle, onToggleSide, onField, onMutateSet, onSideWeight, onStartTimed,
  onAddSet, onAddWarmup, onRemoveSetAt, onProgressionSettings, onSwap, onSwapBackup, onRemoveExercise,
  onNoProg, busy, onSelectEntry, onAdvanceUnit, onPairPrev, onPairNext, onUnpair, pointerEpoch, wide,
}) {
  // In the exercise's own weight unit when it has one (#657); the parent stores every change back.
  const live = useStore(state => state.S)
  const S = exView(sessionGymView(live), live.active.entries[entryIdx]?.id)
  const speedUnit = speedUnitOf(S)
  const entry = S.active.entries[entryIdx]
  const ex = exOr(entry.id)
  // A saved workout being corrected: its numbers are the ones to change, and every set is done.
  const editing = !!S.active.editingWorkoutId
  // The same session the list names: the routine's own first, never one from after this one's day.
  const last = lastEntryFor(sessionHistory(S), entry.id, entry.rid, editing ? entryContext(S.active, entry) : null)
  const pinnedNote = pinnedNoteFor(S, entry.id)
  const guidance = progressionGuidance(entry.plan)
  // As on the card (Workout.jsx): never done and no weight planned.
  const firstWeight = !editing && !entry.sessionTarget && needsFirstWeight(sessionHistory(S), entry)
  const noWeight = firstWeight ? tickedWithoutWeight(entry.sets) : null
  const backups = (entry.target?.subs || []).map(id => EXIDX[id]).filter(b => b && b.id !== entry.id)
  // Exercise operations use indexes, so their local-only epoch discards stale pointers instead
  // of letting a moved, removed, or newly inserted entry inherit one.
  const [pointerState, setPointerState] = useState(() => ({ epoch: pointerEpoch, pointers: new Map() }))
  const pointers = pointerState.epoch === pointerEpoch ? pointerState.pointers : new Map()
  const sets = entry?.sets || []
  const stored = pointers.get(entryIdx)
  const setIdx = clampSet(entry, Number.isInteger(stored) ? stored : firstIncomplete(entry))
  const set = sets[setIdx]
  const firstOpenSet = firstIncomplete(entry)
  const locked = !editing && !!set && !set.done && setIdx > firstOpenSet
  const readOnly = !set || (set.done && !editing) || locked
  const mode = modeOf({ ...(entry.target || {}), id: entry.id })
  const effort = effortOf(S)
  const effortField = EFFORT[effort]?.f
  const effortValue = set && effortField ? set[effortField] ?? null : null
  const effortTint = effortValue == null ? null : effortColor(rirOf({ [effortField]: effortValue }))
  const loadStep = weightIncrement({ ...(entry.target || {}), id: entry.id }, S.unit)
  // Bell to bell over the dumbbells you own, when the profile lists them (issue #376).
  const owned = mode === 'reps' ? ownedWeightsFor(S, { ...(entry.target || {}), id: entry.id }) : null
  const stepLoad = owned ? (v, _step, dir) => stepOwned(owned, v, dir) : stepWeight
  const selectSet = index => setPointerState(current => {
    const next = new Map(current.epoch === pointerEpoch ? current.pointers : [])
    next.set(entryIdx, clampSet(entry, index))
    return { epoch: pointerEpoch, pointers: next }
  })
  // Holds that run themselves (lib/auto-holds.js): the set on screen follows the one the chain is
  // counting in or holding, which no tap here moved to.
  const autoAt = useUI(s => {
    const o = s.countIn?.owner || (s.work?.auto ? s.work.owner : null)
    return o && o.idx === entryIdx ? o.i : null
  })
  useEffect(() => { if (autoAt != null && autoAt !== setIdx) selectSet(autoAt) }, [autoAt])
  const sequence = unit.length > 1 ? supersetSequence(S.active.entries, unit) : []
  const sequenceIdx = sequence.findIndex(item => item.entryIdx === entryIdx && item.setIdx === setIdx)
  const clearPointer = index => setPointerState(current => {
    if (current.epoch !== pointerEpoch) return { epoch: pointerEpoch, pointers: new Map() }
    if (!current.pointers.has(index)) return current
    const next = new Map(current.pointers)
    next.delete(index)
    return { epoch: pointerEpoch, pointers: next }
  })
  const selectSequence = index => {
    const item = sequence[index]
    if (!item) return
    setPointerState(current => {
      const next = new Map(current.epoch === pointerEpoch ? current.pointers : [])
      next.set(item.entryIdx, item.setIdx)
      return { epoch: pointerEpoch, pointers: next }
    })
    onSelectEntry(item.entryIdx)
  }
  // The round this set is of: warm-ups are none, and both sides of a timed hold are the same one.
  const round = !set || isWarmupRow(set) ? 0
    : entry.sets.slice(0, setIdx + 1).filter((s, i, list) => !isWarmupRow(s) && !(s.side === 'R' && list[i - 1]?.side === 'L')).length
  // A per-side hold is a row per side (the list's L and R): which one is up.
  const holdSide = set?.side === 'L' ? t('Left') : set?.side === 'R' ? t('Right') : null
  const drops = set ? (dropsOf(set).length ? dropsOf(set) : Array.isArray(set.drops) ? set.drops : []) : []
  const bursts = set ? (clustersOf(set).length ? clustersOf(set) : Array.isArray(set.clusters) ? set.clusters : []) : []

  // A tap on a number opens the wheel where that is switched on (Settings → Workout), as in the
  // other layouts. `write(row, v)` gets the row the set sits in by the time you are done.
  const wheel = wheelOn(S)
  const spin = (title, value, step, write) => (wheel ? () => openSetWheel({
    idx: entryIdx, i: setIdx, title, value: Number(value) || 0, decimal: step === 'w',
    step: step === 'w' ? (v, dir) => stepLoad(v, loadStep, dir) : (v, dir) => Math.max(0, v + dir), write,
  }) : undefined)
  // What a rest-pause set's Reps is made of (#2129): the first set, then the bursts under it.
  const repsLabel = parts => (parts ? t('Total reps') : t('Reps'))
  // The ✕ on a drop or a burst, as in the list: one added by mistake goes, on both sides at once.
  const dropOff = (name, side, remove, disabled) => !disabled && <button type="button" className="iconbtn focus-extra-x"
    aria-label={nameIn(side ? name + ' (' + (side === 'L' ? t('Left') : t('Right')) + ')' : name, t('Remove'))} onClick={() => onMutateSet(setIdx, remove)}><Icon name="xmark" /></button>
  const burstName = index => (isClusterSet(set) ? t('Mini-set {0}', index + 1) : t('Burst {0}', index + 1))
  const firstPart = (row, disabled, write) => {
    const parts = restPauseParts(row)
    if (!parts || isClusterSet(set)) return null
    const put = (at, v) => write(at, Math.max(0, Number(v) || 0) + parts.bursts)
    return <div className="focus-extra one" key="first">
      <span>{t('First part')}</span>
      <Stepper ariaLabel="reps" value={parts.first} step={1} decimal={false} disabled={disabled}
        onOpen={spin(t('First part'), parts.first, 'r', put)} onChange={value => put(setIdx, value)} />
      {parts.short && <span className="small focus-rp-warn" role="status">{t('The bursts alone make {0}. Reps is the total, so count the first part in too.', parts.bursts)}</span>}
    </div>
  }

  const sideFields = side => {
    const sideSet = set.sides[side]
    const sideParts = isClusterSet(set) ? null : restPauseParts(sideSet)
    const off = readOnly || (sideSet.done && !editing)
    const change = (field, value, at = setIdx) => (field === 'w' && onSideWeight
      ? onSideWeight(at, side, value) : onMutateSet(at, row => setSideField(row, side, field, value)))
    const sideDrops = dropsOf(sideSet).length ? dropsOf(sideSet) : Array.isArray(sideSet.drops) ? sideSet.drops : []
    const sideBursts = clustersOf(sideSet).length ? clustersOf(sideSet) : Array.isArray(sideSet.clusters) ? sideSet.clusters : []
    return <section className="focus-side" data-focus-side={side}>
      <div className="focus-side-header">
        <strong>{side === 'L' ? t('Left') : t('Right')}</strong>
        <button aria-label={side === 'L' ? t('Complete left side') : t('Complete right side')}
          className={'focus-side-check' + (sideSet.done ? ' done' : '')}
          onClick={() => onToggleSide(setIdx, side,
            !sideSet.done && (set.sides.L.done || set.sides.R.done) ? onProgress : undefined)}><Icon name="check" /></button>
      </div>
      <Stepper label={t('Load ({0})', S.unit)} ariaLabel="load" value={sideSet.w || 0} step={loadStep} onStep={stepLoad} disabled={off}
        onOpen={spin(t('Load ({0})', S.unit), sideSet.w, 'w', (at, v) => change('w', v, at))} onChange={value => change('w', value)} />
      <Stepper label={repsLabel(sideParts)} ariaLabel="reps" value={sideSet.r || 0} step={1} decimal={false} disabled={off}
        onOpen={spin(repsLabel(sideParts), sideSet.r, 'r', (at, v) => change('r', v, at))} onChange={value => change('r', value)} />
      <div className="focus-extras">
        {sideDrops.map((drop, index) => <div className="focus-extra" key={`drop-${index}`}>
          <span>{t('Drop {0}', index + 1)}</span>
          <Stepper label={t('Load')} ariaLabel="load" value={drop.w || 0} step={loadStep} onStep={stepLoad} disabled={off}
            onOpen={spin(t('Load'), drop.w, 'w', (at, value) => onMutateSet(at, row => setSideDropAt(row, side, index, { w: value })))}
            onChange={value => onMutateSet(setIdx, row => setSideDropAt(row, side, index, { w: value }))} />
          <Stepper label={t('Reps')} ariaLabel="reps" value={drop.r || 0} step={1} decimal={false} disabled={off}
            onOpen={spin(t('Reps'), drop.r, 'r', (at, value) => onMutateSet(at, row => setSideDropAt(row, side, index, { r: value })))}
            onChange={value => onMutateSet(setIdx, row => setSideDropAt(row, side, index, { r: value }))} />
          {dropOff(t('Drop {0}', index + 1), side, row => removeAnyDropAt(row, index), off)}
        </div>)}
        {firstPart(sideSet, off, (at, v) => change('r', v, at))}
        {sideBursts.map((burst, index) => <div className="focus-extra one" key={`burst-${index}`}>
          <span>{burstName(index)}</span>
          <Stepper ariaLabel="reps" value={burst.r || 0} step={1} decimal={false} disabled={off}
            onOpen={spin(t('Reps'), burst.r, 'r', (at, value) => onMutateSet(at, row => setSideClusterAt(row, side, index, value)))}
            onChange={value => onMutateSet(setIdx, row => setSideClusterAt(row, side, index, value))} />
          <span className="dim small">{burst.restSec}s</span>
          {dropOff(burstName(index), side, row => removeBurstAt(row, index), off)}
        </div>)}
      </div>
    </section>
  }

  // `side`: one side of a timed per-side hold is done and its other side (`setIdx`, when it is up
  // right away) comes before anything else, in a superset too.
  const onProgress = ({ unitDone, side = false, setIdx: other = null }) => {
    if (side) { if (other != null) selectSet(other); else clearPointer(entryIdx); return }
    const active = useStore.getState().S.active
    if (!active) return
    if (unitDone) {
      onAdvanceUnit()
      const nextEntryIdx = useStore.getState().S.active?.cur
      if (nextEntryIdx !== entryIdx) clearPointer(nextEntryIdx)
    }
    else if (unit.length === 1) selectSet(setIdx + 1)
    else clearPointer(active.cur)
  }

  const complete = () => {
    if (!set) return
    if (!isSideSet(set)) return onToggle(setIdx, onProgress)
    const sides = set.done ? ['L', 'R'] : ['L', 'R'].filter(side => !set.sides[side].done)
    sides.forEach((side, index) => onToggleSide(setIdx, side, index === sides.length - 1 ? onProgress : undefined))
  }

  // The weight of a set ticked without one: a done set's fields are locked here, so it is typed on
  // the number sheet, which writes to that set wherever it sits by then.
  // Per side it says which one: with the left filled in, the line then asks for the right.
  const noWeightSet = noWeight && (n => noWeight.side ? t('Set {0} ({1})', n, noWeight.side === 'L' ? t('Left') : t('Right')) : t('Set {0}', n))(sets.slice(0, noWeight.i + 1).filter(s => !isWarmupRow(s)).length)
  const addWeight = () => openSetWheel({ idx: entryIdx, i: noWeight.i, title: nameIn(noWeightSet, t('Load ({0})', S.unit)), value: 0, decimal: true,
    step: (v, dir) => stepLoad(v, loadStep, dir),
    write: (at, v) => (noWeight.side && onSideWeight ? onSideWeight(at, noWeight.side, v) : onField(at, 'w', v)) })

  // The weight by tapping plates, from the plate badge and the set's menu; on a per-side set it goes
  // to the sides still to do.
  const plateCfg = { ...(entry.target || {}), id: entry.id }
  const enterPlates = !readOnly && !editing && mode === 'reps' && canEnterPlates(S, plateCfg, set) ? () => openPlateEntry({
    S, idx: entryIdx, i: setIdx, cfg: plateCfg, row: set, title: nameIn(t('Set {0}', setIdx + 1), t('Load ({0})', S.unit)),
    write: (at, v) => (isSideSet(set) && onSideWeight ? plateSides(set).forEach(side => onSideWeight(at, side, v)) : onField(at, 'w', v)),
    onSetup: () => barWeightSheet(entry.id, plateCfg),
  }) : null

  const openEffort = () => effortPickerSheet(effort, effortValue, value => onField(setIdx, effortField, value))

  // One more set, or a warm-up in front, like the Cards layout's buttons (Discord: "how do I add an
  // extra set?"). The set on screen goes back to the next one to do, which is the new set once the
  // others are done; a stored pointer would also sit on the wrong row after a warm-up goes in front.
  const addRow = add => () => { add(); clearPointer(entryIdx) }
  // Laid out like the Cards layout's menu (Workout.jsx): what you do mid-set first, the rest under
  // More, Remove last. Details is the ⓘ beside the ⋯ in the card's header, so it is not here twice.
  const openExerciseMenu = () => menuSheet({
    title: exerciseNameFor(exOr(entry.id)),
    // Title-cased like the card's own heading and the Cards layout's menu, not the stored lower case.
    titleClass: exerciseNameClass(exOr(entry.id)),
    sections: [
      { items: [
        { icon: 'plus', label: t('Add set'), onClick: addRow(onAddSet) },
        { icon: 'sunrise', label: t('Add warm-up set'), onClick: addRow(onAddWarmup) },
        { icon: 'note', label: entry.note ? t('Edit note') : t('Add note'), onClick: () => exerciseNoteSheet(entryIdx) },
        { icon: 'swap', label: t('Swap exercise'), onClick: onSwap, disabled: busy },
        // A saved workout being corrected: what its dumbbell weight meant, as on the card.
        editing && mode === 'reps' && isBellEx(ex) && !isBw(plateCfg) && { icon: 'dumbbell', label: t('Weight means'), sub: weightMeansLabel(entryDbLoad(entry)), onClick: () => weightMeansSheet(entryIdx) },
        ...(onSwapBackup ? backupItems(entry, backups, onSwapBackup, busy) : []),
        { icon: 'history', label: t('History'), onClick: () => exerciseHistorySheet(entry.id) },
      ] },
      { more: [
        { title: t('Exercise'), items: [
          onProgressionSettings && { icon: 'slider', label: t('Exercise settings'), sub: t('Sets, reps, rest, progression'), onClick: onProgressionSettings },
          mode === 'reps' && { icon: 'plate', label: t('Plate loading'), onClick: () => barWeightSheet(entry.id, { ...(entry.target || {}), id: entry.id }) },
          youtubeSearchUrl(exOr(entry.id)) && { icon: 'play', label: t('Watch on YouTube'), sub: t('Opens a search for good form'), onClick: () => openExternal(youtubeSearchUrl(exOr(entry.id))) },
        ] },
        { title: t('Order and supersets'), items: [
          onPairPrev && { icon: 'link', label: t('Make superset with previous'), onClick: onPairPrev },
          onPairNext && { icon: 'link', label: t('Make superset with next'), onClick: onPairNext },
        ] },
        { title: t('This session'), items: [
          onNoProg && { icon: 'chartLineSlash', label: t('Don’t count for progression'), sub: t('This exercise, this session only'), on: entry.noProg === true, onClick: () => onNoProg(entry.noProg !== true) },
        ] },
      ] },
      { items: [
        { icon: 'trash', label: t('Remove exercise'), onClick: onRemoveExercise, danger: true, disabled: busy },
      ] },
    ],
  })

  // In the same order as the Cards layout's set menu: effort, then what goes on top of the set,
  // the phase under More, Delete last.
  const addBurst = () => onMutateSet(setIdx, row => addBurstTo(row, ['restpause', 'cluster'].includes(entry.target?.intensifier?.type) ? entry.target.intensifier.restSec : (S.restPauseSec || 15), entry.target?.intensifier?.size))
  const openSetMenu = () => {
    if (!set) return
    menuSheet({
    title: t('Set {0}', setIdx + 1),
    sections: [
      { items: [
        !isWarmupRow(set) && mode !== 'cardio' && { icon: 'gauge', label: t('Taken to failure'), sub: t('Nothing left in the tank'), on: isFailureSet(set), onClick: () => onMutateSet(setIdx, toggleFailure) },
        // Cardio rates in RPE from here, as in the list's set menu (Workout.jsx): no column to spare.
        !isWarmupRow(set) && mode === 'cardio' && { icon: 'gauge', label: t('How hard it felt'), sub: set.rpe != null ? t(EFFORT.rpe.hd) + ' ' + fmtNum(set.rpe) : t('Not rated yet'), onClick: () => effortPickerSheet('rpe', set.rpe ?? null, value => onField(setIdx, 'rpe', value), { cardio: true }) },
        { icon: 'arrowDown', label: t('Add drop set'), onClick: () => onMutateSet(setIdx, row => addDropTo(row, entry.target)) },
        { icon: 'bolt', label: t('Add burst'), onClick: addBurst },
      ] },
      { more: [{ items: [
        enterPlates && { icon: 'plate', label: t('Enter by plates'), onClick: enterPlates },
        { icon: 'flame', label: isWarmupRow(set) ? t('Mark as work set') : t('Mark as warm-up'), onClick: () => onMutateSet(setIdx, toggleWarmup) },
      ] }] },
      { items: [
        { icon: 'trash', label: t('Delete set'), danger: true, disabled: sets.length <= 1, onClick: () => onRemoveSetAt(setIdx, onProgress) },
      ] },
    ],
  })
  }

  return <div className="focus-view" data-testid="focus-view">
    <div className="focus-card">
      {unit.length > 1 && <div className="focus-superset-inline">
        <Icon name="reset" />
        <strong>{t('Superset:')} {unit.map(index => exerciseNameFor(exOr(S.active.entries[index].id))).join(' + ')}</strong>
        <span>{round ? `${t('Round {0}', round)} · ` : ''}{t('Exercise {0} of {1}', unit.indexOf(entryIdx) + 1, unit.length)}</span>
        <Button size="xs" variant="ghost" icon="link" aria-label={t('Unpair')} onClick={onUnpair}>{t('Unpair')}</Button>
        <div className="focus-superset-nav">
          <button aria-label={t('Previous superset set')} disabled={sequenceIdx <= 0} onClick={() => selectSequence(sequenceIdx - 1)}><Icon name="chevronLeft" /></button>
          <button aria-label={t('Next superset set')} disabled={sequenceIdx < 0 || sequenceIdx >= sequence.length - 1} onClick={() => selectSequence(sequenceIdx + 1)}><Icon name="chevronRight" /></button>
        </div>
      </div>}
      <div className="focus-cols">
      <div className="focus-info">
      {/* Focus leaves the animation to Details, except beside the set, where it costs no height. */}
      {wide && <Media ex={ex} notes={entry.target?.notes} key={entry.id} minimizable sayAs={exerciseNameText(ex)} />}
      <header className="focus-card-header">
        <h2 className={exerciseNameClass(ex)}>{exerciseNameFor(ex)}</h2>
        <button className="iconbtn" aria-label={t('Details')} onClick={() => exerciseDetailSheet(ex)}><Icon name="info" /></button>
        {set && isWarmupRow(set) && <Glyph icon="flame" emoji="🔥" className="focus-warmup" label={t('Warm-up')} />}
        {set && isFailureSet(set) && <span className="focus-failure" role="img" aria-label={t('Taken to failure')}>{t('F')}</span>}
        <button className="iconbtn" aria-label={t('More options')} onClick={openExerciseMenu}><Icon name="more" /></button>
      </header>

      <div className="focus-context">
        <div className="focus-tags">
          {mode === 'cardio' && <span className="tag acc">{t('Cardio')}</span>}
          {set && (isSideSet(set) || holdSide) && <span className="tag acc">{t('Per side')}</span>}
          {mode === 'reps' && <TempoTag tempo={tempoOf(entry.target, set)} onClick={() => tempoGuideSheet({ tempo: tempoOf(entry.target, set), reps: guideReps(set, entry.target), name: exerciseNameText(ex) })} />}
          {mode === 'reps' && <RepHoldTag hold={repHoldOf(entry.target, set)} onClick={() => repHoldGuideSheet({ hold: repHoldOf(entry.target, set), reps: guideReps(set, entry.target), name: exerciseNameText(ex) })} />}
          {(ex.tg || ex.bp) && <span className="tag">{capFirst(t(MUSCLE_NAME[ex.tg] || ex.tg || ex.bp))}</span>}
          {ex.eq && <span className="tag">{capFirst(t(ex.eq))}</span>}
          {onSwapBackup && !editing && <SwapChip entry={entry} backups={backups} busy={busy} onSwap={onSwapBackup} />}
        </div>
        {entry.target?.note && <div className="focus-note" dir="auto">{entry.target.note}</div>}
        {pinnedNote && <div className="focus-note pinned"><Icon name="flag" />{t('From {0}:', fmtDate(pinnedNote.d, true))} <bdi>{pinnedNote.note}</bdi></div>}
        {entry.note && <div className="focus-note" dir="auto">{entry.note}</div>}
        {last && <div className="focus-last">{t('Last time')} · {fmtDate(last.d)}</div>}
        {firstWeight && !S.active.backfill ? <FirstWeightLine S={S} id={entry.id} /> : guidance && <button className="focus-guidance" onClick={onProgressionSettings}><Icon name="lightbulb" />{t(guidance.policyLabel)}</button>}
      </div>
      <Prescription entry={entry} setIdx={setIdx} unit={S.unit} fallbackRest={S.restSec} warmupRest={S.warmupRestSec}>
        <PlanBadge entry={entry} mode={mode} unit={S.unit} />
        <PlateBadge S={S} entry={entry} set={set} onOpen={enterPlates} />
        {entry.noProg === true && <span className="focus-badge warning"><Icon name="pause" />{t('Not counted for progression')}{onNoProg && <button type="button" className="focus-badge-action" onClick={() => onNoProg(false)}>{t('Undo')}</button>}</span>}
      </Prescription>
      </div>
      <div className="focus-do">
      {locked && <p className="focus-lock-note" role="status">{t('Complete set {0} to edit this one.', firstOpenSet + 1)}</p>}

      {noWeight && <NoWeightLine onOpen={addWeight} say={nameIn(noWeightSet, t('No weight yet. Tap to add it.'))} />}

      {set ? <>
        <div data-testid="focus-set" data-tour="set" className={'focus-set' + (set.done ? ' complete' : '') + (locked ? ' locked' : '')}>
        {isSideSet(set) ? <div className="focus-sides">{sideFields('L')}{sideFields('R')}</div> : <>
          {mode === 'cardio' ? <>
            <Stepper label={t('Duration (min)')} ariaLabel="duration" value={set.min || 0} step={1} decimal={false} disabled={readOnly}
              onChange={value => onField(setIdx, 'min', value)} />
            {/* Stored in km/h, shown and typed in the profile's speed unit, as on every other
                cardio input (lib/speed.js). */}
            <Stepper label={speedUnit === 'mph' ? t('Speed (mph)') : t('Speed (km/h)')} ariaLabel="speed" value={toSpeed(set.speed || 0, speedUnit)} step={0.5} disabled={readOnly}
              onChange={value => onField(setIdx, 'speed', fromSpeed(value, speedUnit))} />
            {/* The treadmill's grade, where the exercise has one (lib/incline.js). */}
            {cardioCol(ex, entry.sets) === 'incline' && <Stepper label={t('Incline (%)')} ariaLabel="incline" value={set.incline || 0} step={INCLINE_STEP} max={INCLINE_MAX} disabled={readOnly}
              onChange={value => onField(setIdx, 'incline', clampIncline(value))} />}
            {/* A bike's, a rower's or a cross trainer's resistance level instead. */}
            {cardioCol(ex, entry.sets) === 'level' && <Stepper label={t('Level')} ariaLabel="level" value={set.level || 0} step={1} decimal={false} max={LEVEL_MAX} disabled={readOnly}
              onChange={value => onField(setIdx, 'level', clampLevel(value))} />}
          </> : <>
            <Stepper label={t('Load ({0})', S.unit)} ariaLabel="load" value={set.w || 0} step={loadStep} onStep={stepLoad} disabled={readOnly}
              onOpen={spin(t('Load ({0})', S.unit), set.w, 'w', (at, v) => onField(at, 'w', v))} onChange={value => onField(setIdx, 'w', value)} />
          {mode === 'time' && editing ? <Stepper label={holdSide ? holdSide + ' · ' + t('Seconds') : t('Seconds')} ariaLabel="seconds" value={set.sec || 0} step={5} decimal={false}
            onChange={value => onField(setIdx, 'sec', value)} /> : mode === 'time' ? <div className="focus-timed">
            <strong>{holdSide && holdSide + ' · '}{t('{0}s hold', set.sec || entry.target?.sec || 45)}</strong>
            <Button icon="play" aria-label={t('Start set')} disabled={readOnly || busy}
              onClick={() => onStartTimed(setIdx, onProgress)}>{t('Start')}</Button>
          </div> : mode === 'distance' ? <Stepper label={t('Metres')} ariaLabel="metres" value={set.m || 0} step={5} decimal={false} disabled={readOnly}
            onChange={value => onField(setIdx, 'm', value)} />
            : <Stepper label={repsLabel(isClusterSet(set) ? null : restPauseParts(set))} ariaLabel="reps" value={set.r || 0} step={1} decimal={false} disabled={readOnly}
            onOpen={spin(t('Reps'), set.r, 'r', (at, v) => onField(at, 'r', v))} onChange={value => onField(setIdx, 'r', value)} />}</>}
        </>}
        <div className="focus-extras">
          {drops.map((drop, index) => <div className="focus-extra" key={`drop-${index}`}>
            <span>{t('Drop {0}', index + 1)}</span>
            <Stepper label={t('Load')} ariaLabel="load" value={drop.w || 0} step={loadStep} onStep={stepLoad} disabled={readOnly}
              onOpen={spin(t('Load'), drop.w, 'w', (at, value) => onMutateSet(at, row => setDropAt(row, index, { w: value })))}
            onChange={value => onMutateSet(setIdx, row => setDropAt(row, index, { w: value }))} />
            <Stepper label={t('Reps')} ariaLabel="reps" value={drop.r || 0} step={1} decimal={false} disabled={readOnly}
              onOpen={spin(t('Reps'), drop.r, 'r', (at, value) => onMutateSet(at, row => setDropAt(row, index, { r: value })))}
            onChange={value => onMutateSet(setIdx, row => setDropAt(row, index, { r: value }))} />
            {dropOff(t('Drop {0}', index + 1), null, row => removeAnyDropAt(row, index), readOnly)}
          </div>)}
          {!isSideSet(set) && firstPart(set, readOnly, (at, v) => onField(at, 'r', v))}
          {bursts.map((burst, index) => <div className="focus-extra one" key={`burst-${index}`}>
            <span>{burstName(index)}</span>
            <Stepper ariaLabel="reps" value={burst.r || 0} step={1} decimal={false} disabled={readOnly}
              onOpen={spin(t('Reps'), burst.r, 'r', (at, value) => onMutateSet(at, row => setBurst(row, index, value)))}
              onChange={value => onMutateSet(setIdx, row => setBurst(row, index, value))} />
            <span className="dim small">{burst.restSec}s</span>
            {dropOff(burstName(index), null, row => removeBurstAt(row, index), readOnly)}
          </div>)}
          {/* The next burst in one tap, as under the set in the list (#2071). */}
          {isRestPauseSet(set) && !isWarmupRow(set) && !readOnly && <button className="chip add focus-burst" onClick={addBurst}>
            <Icon name="bolt" />{isClusterSet(set) ? t('+ Mini-set') : t('+ Burst')}</button>}
        </div>
        {/* The bands this set is done with, as on the list (TestFlight 11-08: missing here). */}
        {mode === 'reps' && usesBands(S, entry.id, entry.target) && <BandChips className="focus-bands" value={setBandsOf(set)}
          label={t('Bands for set {0}', setIdx + 1)} onToggle={id => { if (!locked) onMutateSet(setIdx, row => toggleSetBand(row, id)) }} />}
        {mode === 'reps' && effortField && (warmupEffortOn(S) || !isWarmupRow(set)) && <button className={'effcell focus-effort' + (effortValue == null ? ' is-empty' : '')}
          style={effortTint ? { color: effortTint, borderColor: effortTint, background: `color-mix(in srgb, ${effortTint} 20%, var(--surface-2))` } : undefined}
          aria-label={t(EFFORT[effort].hd)} disabled={readOnly} onClick={openEffort}>{effortValue == null ? t(EFFORT[effort].hd) : fmtNum(effortValue)}</button>}
        {/* Cardio: how hard it felt, on the card (Q5). Rated after the fact too, so a done set
            still takes it; only a set further down the list waits its turn. */}
        {mode === 'cardio' && isOn(S, 'effort') && !isWarmupRow(set) && <div className="focus-cardio-eff">
          <CardioEffortChip value={set.rpe ?? null} disabled={locked}
            onOpen={() => effortPickerSheet('rpe', set.rpe ?? null, value => onField(setIdx, 'rpe', value), { cardio: true })} />
        </div>}
      </div>
        <Button variant="primary" icon="check" data-tour="tick" aria-label={t('Complete set')} onClick={complete}>{set.done ? t('Completed') : t('Complete')}</Button>
        <div className="focus-secondary">
          <button className="focus-skip" aria-label={t('Skip set')} disabled={setIdx >= sets.length - 1} onClick={() => selectSet(setIdx + 1)}>
            <Icon name="play" />{t('Skip')}
          </button>
          <button className="iconbtn" aria-label={t('Set menu')} onClick={openSetMenu}><Icon name="more" /></button>
        </div>
      </> : <EmptyState className="in-sect" text={tn('{0} set', '{0} sets', 0)}>
        <Button variant="primary" icon="plus" onClick={addRow(onAddSet)}>{t('Add set')}</Button>
      </EmptyState>}
      </div>
      </div>
    </div>

    {set && <footer className="focus-pager">
      <button aria-label={t('Previous set')} disabled={setIdx === 0} onClick={() => selectSet(setIdx - 1)}><Icon name="chevronLeft" /></button>
      <div className="focus-dots">
        {sets.map((row, index) => <button key={index} aria-label={t('Set {0}', index + 1)}
          className={(index === setIdx ? 'active ' : '') + (row.done ? 'done' : '')}
          onClick={() => selectSet(index)} />)}
      </div>
      <button aria-label={t('Next set')} disabled={setIdx >= sets.length - 1} onClick={() => selectSet(setIdx + 1)}><Icon name="chevronRight" /></button>
    </footer>}
  </div>
}
