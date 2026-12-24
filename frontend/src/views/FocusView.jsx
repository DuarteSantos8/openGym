import { canRack, loadBarSheet } from '../kinetic/LoadBar.jsx'
import HeatBar, { bellOf } from '../kinetic/HeatBar.jsx'
import { TempoTag, tempoGuideSheet } from '../components/Tempo.jsx'
import { tempoOf, guideReps } from '../lib/tempo.js'
import { lazy, Suspense, useEffect, useState } from 'react'
import { useStore } from '../store/useStore.js'
import { useUI } from '../store/useUI.js'
import { exOr, isAssisted } from '../lib/exercises.js'
import { isStatsExcluded } from '../lib/stats-exclude.js'
import { clampIncline, INCLINE_MAX, INCLINE_STEP, clampLevel, LEVEL_MAX, cardioCol } from '../lib/incline.js'
import { exerciseNameClass, exerciseNameFor, t } from '../lib/i18n.js'
import { fmtDate, fmtNum, fmtPlate, exerciseNameText } from '../lib/format.js'
import { EFFORT, effortOf, modeOf } from '../lib/history.js'
import { mUnitOf, toLen, fromLen } from '../lib/distance.js'
import { bestWeightFor, bestWeightForEntry, lastEntryFor, pinnedNoteFor, setsRepsOf } from '../lib/history.js'
import { effortColor, rirOf } from '../lib/effort.js'
import { progressionGuidance } from '../lib/progression-copy.js'
import {
  addCluster, addDrop, addSideCluster, addSideDrop, clustersOf, dropsOf, isClusterSet,
  isFailureSet, isSideSet, isWarmupRow, isRecoveryBlockEntry, nextBurstReps, toggleFailure, nextDropWeight, setClusterAt,
  setDropAt, setSideClusterAt, setSideDropAt, setSideField,
} from '../lib/workout-model.js'
import { weightIncrement, stepWeight } from '../lib/progression.js'
import { speedUnitOf, toSpeed, fromSpeed } from '../lib/speed.js'
import { effortPickerSheet, exerciseDetailSheet, exerciseHistorySheet, exerciseNoteSheet, menuSheet, barWeightSheet } from '../sheets.jsx'
import { baseWeightFor, inventoryFor, loadKindFor, rowLoad } from '../lib/plates.js'
import { usesBar } from '../lib/bar.js'
import { plateText } from '../lib/plate-text.js'
import { entryDbLoad, ownedWeightsFor, stepOwned } from '../lib/dumbbells.js'
import { sessionGymView } from '../lib/gym-inventory.js'
import { exView } from '../lib/ex-unit.js'
import Icon from '../components/Icon.jsx'
import { BandChips } from '../components/Bands.jsx'
import { usesBands, setBandsOf, toggleSetBand } from '../lib/bands.js'
import Glyph from '../components/Glyph.jsx'
import { Button, Stepper } from '../components/ui.jsx'
import { TrainingStepper } from '../kinetic/TrainingInput.jsx'
import './FocusView.css'
import { youtubeSearchUrl } from '../lib/youtube.js'
import { openExternal } from '../components/CustomMedia.jsx'
import { isOn } from '../lib/modules.js'
import CardioEffortChip from '../components/CardioEffortChip.jsx'

// Keep the optional form-guide text out of the first load. The service worker caches this chunk.
const GuidedCard = lazy(() => import('../components/GuidedCard.jsx'))

const firstIncomplete = entry => {
  const index = entry.sets.findIndex(set => !set.done)
  return index < 0 ? Math.max(0, entry.sets.length - 1) : index
}

const clampSet = (entry, index) => Math.min(Math.max(index, 0), Math.max(0, entry.sets.length - 1))

const supersetSequence = (entries, unit) => {
  const rounds = Math.max(0, ...unit.map(index => entries[index]?.sets?.length || 0))
  return Array.from({ length: rounds }, (_, setIdx) =>
    unit.filter(entryIdx => entries[entryIdx]?.sets?.[setIdx]).map(entryIdx => ({ entryIdx, setIdx })),
  ).flat()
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

const addBurstTo = (row, restSec) => {
  if (isSideSet(row)) return addSideCluster(row, restSec)
  const clusters = clustersOf(row).length ? clustersOf(row) : row.clusters || []
  const reps = nextBurstReps(clusters.at(-1)?.r ?? row.r ?? 0)
  return { ...addCluster(row, { r: reps, restSec }), r: (row.r || 0) + reps }
}

function Prescription({ entry, setIdx, unit, fallbackRest, children }) {
  const target = entry.target || {}
  const reps = target.repsMin > 0 ? `${target.repsMin}–${target.reps}` : target.reps > 0 ? String(target.reps) : ''
  const load = target.weight > 0
    ? `@ ${fmtNum(target.weight)}${target.weightMax > target.weight ? `–${fmtNum(target.weightMax)}` : ''} ${unit}`
    : ''
  const rpe = target.rpeMin > 0
    ? `RPE ${fmtNum(target.rpeMin)}${target.rpeMax > target.rpeMin ? `–${fmtNum(target.rpeMax)}` : ''}`
    : ''
  // An exercise on 'No timer' (restOff) shows no rest, whatever the default is.
  const rest = target.restOff === true ? '' : target.restSec > 0 ? `Rest ${target.restSec}s` : fallbackRest > 0 ? `Rest ${fallbackRest}s` : ''
  // The last set of an AMRAP slot is "5+": at least the target, then as many as you can (N7).
  const plus = reps && isFailureSet(entry.sets?.[setIdx]) ? '+' : ''
  const badges = [reps && `${reps}${plus} Reps`, load, rpe, rest, target.tempo].filter(Boolean)

  return <div className="focus-prescription">
    <span className="focus-badge focus-progress">{setIdx + 1}/{entry.sets.length}</span>
    {badges.map(label => <span className="focus-badge" key={label}>{label}</span>)}
    {children}
  </div>
}

function PlanBadge({ entry, mode }) {
  const planned = entry.planned && mode !== 'cardio' ? entry.planned : null
  if (!planned) return null
  const today = entry.target || {}
  const todaySets = today.sets || planned.sets || 1
  const inPlan = mode === 'time'
    ? today.sec == null || today.sec === planned.sec
    : today.reps == null || (planned.repsMin > 0 ? today.reps >= planned.repsMin && today.reps <= planned.reps : today.reps === planned.reps)
  if (todaySets === (planned.sets || 1) && inPlan)
    return entry.carried ? <span className="focus-badge plan">{t('reps from your last session')}</span> : null
  return <span className="focus-badge plan">{t('Plan: {0}', setsRepsOf({ ...planned, mode }))}</span>
}

function PlateBadge({ S, entry, set, entryIdx, setIdx, onField }) {
  if (!isOn(S, 'plates')) return null   // Settings → Modules: Plates and warm-ups off
  if (modeOf({ ...(entry.target || {}), id: entry.id }) !== 'reps') return null
  const base = baseWeightFor(S, entry.id)
  const load = rowLoad(loadKindFor(S, { ...(entry.target || {}), id: entry.id }), set.w, base, inventoryFor(S))
  const cfg = { ...entry.target, id: entry.id }
  const open = onField && canRack(set, cfg) && loadKindFor(S, cfg) !== 'none'
    ? () => loadBarSheet(S, entryIdx, setIdx, onField, () => barWeightSheet(entry.id, cfg)) : null
  if (!load && !open) return null
  // One set at a time here, so the bar it counts with is always named (lib/plate-text.js).
  const text = plateText(load, { unit: S.unit, base, first: true, bar: usesBar(entry.id) })
  const Badge = open ? 'button' : 'span'
  return <Badge className="focus-badge plate" type={open ? 'button' : undefined} onClick={open || undefined}>
    <Icon name="plate" />{text || t('Plates')}{load?.missing > 0 && <> · <span className="short">{t('{0} short', fmtPlate(load.missing) + ' ' + S.unit)}</span></>}
    {open && <Icon name="chevronRight" />}
  </Badge>
}

// The iron for the set on screen: pushed up, it does what Complete does.
function FocusIron({ S, entry, set, entryIdx, setKey, onLift, getSetIdentity }) {
  const cfg = { ...(entry.target || {}), id: entry.id }
  if (!isOn(S, 'plates') || modeOf(cfg) !== 'reps') return null
  const own = loadKindFor(S, cfg)
  const inv = inventoryFor(S)
  const load = rowLoad(own, set.w, baseWeightFor(S, entry.id), inv)
  const kind = load ? own : own === 'none' ? bellOf(exOr(entry.id).eq) : null
  if (!kind) return null
  return <HeatBar entryIdx={entryIdx} kind={kind} plates={load?.plates} max={inv[0]?.w} setKey={setKey} onLift={onLift} getSetIdentity={getSetIdentity}
    done={entry.sets.filter(x => x.done).length} w={set.w} best={isAssisted(cfg) || isStatsExcluded(S, entry.id) || isRecoveryBlockEntry(entry) ? 0 : bestWeightFor(S, entry.id, entryDbLoad(entry))}
    logged={bestWeightForEntry(entry)} unit={S.unit} />
}

export default function FocusView({
  entryIdx, unit, guided, onSwapBackup, onToggle, onToggleSide, onField, onMutateSet, onStartTimed,
  onAddSet, onAddWarmup, onRemoveSetAt, onProgressionSettings, onSwap, onRemoveExercise,
  onNoProg, busy, onSelectEntry, onAdvanceUnit, onPairPrev, onPairNext, onUnpair, pointerEpoch,
}) {
  // In the exercise's own weight unit when it has one (#657); the parent stores every change back.
  const live = useStore(state => state.S)
  const S = exView(sessionGymView(live), live.active.entries[entryIdx]?.id)
  const speedUnit = speedUnitOf(S)
  const entry = S.active.entries[entryIdx]
  const ex = exOr(entry.id)
  const last = lastEntryFor(S, entry.id)
  const pinnedNote = pinnedNoteFor(S, entry.id)
  const guidance = progressionGuidance(entry.plan)
  // Exercise operations use indexes, so their local-only epoch discards stale pointers instead
  // of letting a moved, removed, or newly inserted entry inherit one.
  const [pointerState, setPointerState] = useState(() => ({ epoch: pointerEpoch, pointers: new Map() }))
  const pointers = pointerState.epoch === pointerEpoch ? pointerState.pointers : new Map()
  const stored = pointers.get(entryIdx)
  const setIdx = clampSet(entry, Number.isInteger(stored) ? stored : firstIncomplete(entry))
  // A gesture is owned by one set, even when the next load and reps match.
  const inputKey = `${pointerEpoch}:${entryIdx}:${setIdx}`
  const set = entry.sets[setIdx]
  const firstOpenSet = firstIncomplete(entry)
  const locked = !set.done && setIdx > firstOpenSet
  const readOnly = set.done || locked
  const mode = modeOf({ ...(entry.target || {}), id: entry.id })
  const effort = effortOf(S)
  const effortField = EFFORT[effort]?.f
  const effortValue = effortField ? set[effortField] ?? null : null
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
  const drops = dropsOf(set).length ? dropsOf(set) : Array.isArray(set.drops) ? set.drops : []
  const bursts = clustersOf(set).length ? clustersOf(set) : Array.isArray(set.clusters) ? set.clusters : []

  const sideFields = side => {
    const sideSet = set.sides[side]
    const change = (field, value) => onMutateSet(setIdx, row => setSideField(row, side, field, value))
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
      <Stepper label={t('Load ({0})', S.unit)} ariaLabel="load" value={sideSet.w || 0} step={loadStep} onStep={stepLoad} disabled={readOnly || sideSet.done}
        onChange={value => change('w', value)} />
      <Stepper label={t('Reps')} ariaLabel="reps" value={sideSet.r || 0} step={1} decimal={false} disabled={readOnly || sideSet.done}
        onChange={value => change('r', value)} />
      <div className="focus-extras">
        {sideDrops.map((drop, index) => <div className="focus-extra" key={`drop-${index}`}>
          <span>{t('Drop {0}', index + 1)}</span>
          <Stepper label={t('Load')} ariaLabel="load" value={drop.w || 0} step={loadStep} onStep={stepLoad} disabled={readOnly || sideSet.done}
            onChange={value => onMutateSet(setIdx, row => setSideDropAt(row, side, index, { w: value }))} />
          <Stepper label={t('Reps')} ariaLabel="reps" value={drop.r || 0} step={1} decimal={false} disabled={readOnly || sideSet.done}
            onChange={value => onMutateSet(setIdx, row => setSideDropAt(row, side, index, { r: value }))} />
        </div>)}
        {sideBursts.map((burst, index) => <div className="focus-extra" key={`burst-${index}`}>
          <span>{set.cluster === true ? t('Mini-set {0}', index + 1) : t('Burst {0}', index + 1)}</span>
          <Stepper label={t('Reps')} ariaLabel="reps" value={burst.r || 0} step={1} decimal={false} disabled={readOnly || sideSet.done}
            onChange={value => onMutateSet(setIdx, row => setSideClusterAt(row, side, index, value))} />
          <span className="dim small">{burst.restSec}s</span>
        </div>)}
      </div>
    </section>
  }

  const onProgress = ({ unitDone }) => {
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
    if (!isSideSet(set)) return onToggle(setIdx, onProgress)
    const sides = set.done ? ['L', 'R'] : ['L', 'R'].filter(side => !set.sides[side].done)
    sides.forEach((side, index) => onToggleSide(setIdx, side, index === sides.length - 1 ? onProgress : undefined))
  }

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
  const openSetMenu = () => menuSheet({
    title: t('Set {0}', setIdx + 1),
    sections: [
      { items: [
        !isWarmupRow(set) && mode !== 'cardio' && { icon: 'gauge', label: t('Taken to failure'), sub: t('Nothing left in the tank'), on: isFailureSet(set), onClick: () => onMutateSet(setIdx, toggleFailure) },
        // Cardio rates in RPE from here, as in the list's set menu (Workout.jsx): no column to spare.
        !isWarmupRow(set) && mode === 'cardio' && { icon: 'gauge', label: t('How hard it felt'), sub: set.rpe != null ? t(EFFORT.rpe.hd) + ' ' + fmtNum(set.rpe) : t('Not rated yet'), onClick: () => effortPickerSheet('rpe', set.rpe ?? null, value => onField(setIdx, 'rpe', value), { cardio: true }) },
        { icon: 'arrowDown', label: t('Add drop set'), onClick: () => onMutateSet(setIdx, row => addDropTo(row, entry.target)) },
        { icon: 'bolt', label: t('Add burst'), onClick: () => onMutateSet(setIdx, row => addBurstTo(row, ['restpause', 'cluster'].includes(entry.target?.intensifier?.type) ? entry.target.intensifier.restSec : (S.restPauseSec || 15))) },
      ] },
      { more: [{ items: [
        { icon: 'flame', label: isWarmupRow(set) ? t('Mark as work set') : t('Mark as warm-up'), onClick: () => onMutateSet(setIdx, toggleWarmup) },
      ] }] },
      { items: [
        { icon: 'trash', label: t('Delete set'), danger: true, disabled: entry.sets.length <= 1, onClick: () => onRemoveSetAt(setIdx) },
      ] },
    ],
  })

  return <div className="focus-view" data-testid="focus-view">
    <div className="focus-card">
      {!guided && unit.length > 1 && <div className="focus-superset-inline">
        <Icon name="reset" />
        <strong>{t('Superset:')} {unit.map(index => exerciseNameFor(exOr(S.active.entries[index].id))).join(' + ')}</strong>
        <span>{t('Round {0}', setIdx + 1)} · {t('Exercise {0} of {1}', unit.indexOf(entryIdx) + 1, unit.length)}</span>
        <Button size="xs" variant="ghost" icon="link" aria-label={t('Unpair')} onClick={onUnpair}>{t('Unpair')}</Button>
        <div className="focus-superset-nav">
          <button aria-label={t('Previous superset set')} disabled={sequenceIdx <= 0} onClick={() => selectSequence(sequenceIdx - 1)}><Icon name="chevronLeft" /></button>
          <button aria-label={t('Next superset set')} disabled={sequenceIdx < 0 || sequenceIdx >= sequence.length - 1} onClick={() => selectSequence(sequenceIdx + 1)}><Icon name="chevronRight" /></button>
        </div>
      </div>}
      <header className="focus-card-header">
        <h2 className={exerciseNameClass(ex)}>{exerciseNameFor(ex)}</h2>
        <button className="iconbtn" aria-label={t('Details')} onClick={() => exerciseDetailSheet(ex)}><Icon name="info" /></button>
        {isWarmupRow(set) && <Glyph icon="flame" emoji="🔥" className="focus-warmup" label={t('Warm-up')} />}
        {isFailureSet(set) && <span className="focus-failure" role="img" aria-label={t('Taken to failure')}>{t('F')}</span>}
        <button className="iconbtn" aria-label={t('More')} onClick={openExerciseMenu}><Icon name="more" /></button>
      </header>

      {guided && <Suspense fallback={null}><GuidedCard exerciseId={entry.id} index={entryIdx} total={S.active.entries.length}
        onNext={() => onSelectEntry(entryIdx + 1)} onSwap={onSwapBackup} busy={busy} /></Suspense>}

      <div className="focus-context">
        <div className="focus-tags">
          {mode === 'cardio' && <span className="tag acc">{t('Cardio')}</span>}
          {isSideSet(set) && <span className="tag acc">{t('Per side')}</span>}
          {mode === 'reps' && <TempoTag tempo={tempoOf(entry.target, set)} onClick={() => tempoGuideSheet({ tempo: tempoOf(entry.target, set), reps: guideReps(set, entry.target), name: exerciseNameText(ex) })} />}
          {(ex.tg || ex.bp) && <span className="tag">{t(ex.tg || ex.bp)}</span>}
          {ex.eq && <span className="tag">{t(ex.eq)}</span>}
        </div>
        {entry.target?.note && <div className="focus-note">{entry.target.note}</div>}
        {pinnedNote && <div className="focus-note pinned"><Icon name="flag" />{t('From {0}:', fmtDate(pinnedNote.d, true))} {pinnedNote.note}</div>}
        {entry.note && <div className="focus-note">{entry.note}</div>}
        {last && <div className="focus-last">{t('Last time')} · {fmtDate(last.d)}</div>}
        {guidance && <button className="focus-guidance" onClick={onProgressionSettings}><Icon name="lightbulb" />{t(guidance.policyLabel)}</button>}
      </div>
      <Prescription entry={entry} setIdx={setIdx} unit={S.unit} fallbackRest={S.restSec}>
        <PlanBadge entry={entry} mode={mode} />
        <PlateBadge S={S} entry={entry} set={set} entryIdx={entryIdx} setIdx={setIdx} onField={readOnly ? null : onField} />
        {entry.noProg === true && <span className="focus-badge warning"><Icon name="pause" />{t('Not counted for progression')}{onNoProg && <button type="button" className="focus-badge-action" onClick={() => onNoProg(false)}>{t('Undo')}</button>}</span>}
      </Prescription>
      {locked && <p className="focus-lock-note" role="status">{t('Complete set {0} to edit this one.', firstOpenSet + 1)}</p>}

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
            <TrainingStepper key={inputKey + ':load'} label={t('Load ({0})', S.unit)} ariaLabel="load" value={set.w || 0} step={loadStep} onStep={stepLoad} disabled={readOnly}
              onChange={value => onField(setIdx, 'w', value)} />
          {mode === 'time' ? <div className="focus-timed">
            <strong>{t('{0}s hold', set.sec || entry.target?.sec || 45)}</strong>
            <Button icon="play" aria-label={t('Start set')} disabled={readOnly || busy}
              onClick={() => onStartTimed(setIdx, onProgress)}>{t('Start')}</Button>
          </div> : mode === 'distance' ? (mUnitOf(entry.target) === 'yd'
            // Typed and stepped in yards when the exercise says so (N18), kept in metres.
            ? <Stepper label={t('Yards')} ariaLabel="yards" value={toLen(set.m || 0, 'yd')} step={5} decimal={false} disabled={readOnly}
              onChange={value => onField(setIdx, 'm', fromLen(value, 'yd'))} />
            : <Stepper label={t('Metres')} ariaLabel="metres" value={set.m || 0} step={5} decimal={false} disabled={readOnly}
              onChange={value => onField(setIdx, 'm', value)} />)
            : <TrainingStepper key={inputKey + ':reps'} label={t('Reps')} ariaLabel="reps" value={set.r || 0} step={1} decimal={false} disabled={readOnly}
            onChange={value => onField(setIdx, 'r', value)} />}</>}
        </>}
        <div className="focus-extras">
          {drops.map((drop, index) => <div className="focus-extra" key={`drop-${index}`}>
            <span>{t('Drop {0}', index + 1)}</span>
            <Stepper label={t('Load')} ariaLabel="load" value={drop.w || 0} step={loadStep} onStep={stepLoad} disabled={readOnly}
              onChange={value => onMutateSet(setIdx, row => setDropAt(row, index, { w: value }))} />
            <Stepper label={t('Reps')} ariaLabel="reps" value={drop.r || 0} step={1} decimal={false} disabled={readOnly}
              onChange={value => onMutateSet(setIdx, row => setDropAt(row, index, { r: value }))} />
          </div>)}
          {bursts.map((burst, index) => <div className="focus-extra" key={`burst-${index}`}>
            <span>{isClusterSet(set) ? t('Mini-set {0}', index + 1) : t('Burst {0}', index + 1)}</span>
            <Stepper label={t('Reps')} ariaLabel="reps" value={burst.r || 0} step={1} decimal={false} disabled={readOnly}
              onChange={value => onMutateSet(setIdx, row => {
                const delta = (Number(value) || 0) - (clustersOf(row)[index]?.r ?? row.clusters?.[index]?.r ?? 0)
                return { ...setClusterAt(row, index, { r: value }), r: Math.max(0, (row.r || 0) + delta) }
              })} />
            <span className="dim small">{burst.restSec}s</span>
          </div>)}
        </div>
        {/* The bands this set is done with, as on the list (TestFlight 11-08: missing here). */}
        {mode === 'reps' && usesBands(S, entry.id, entry.target) && <BandChips className="focus-bands" value={setBandsOf(set)}
          label={t('Bands for set {0}', setIdx + 1)} onToggle={id => { if (!locked) onMutateSet(setIdx, row => toggleSetBand(row, id)) }} />}
        {mode === 'reps' && effortField && <button className={'effcell focus-effort' + (effortValue == null ? ' is-empty' : '')}
          style={effortTint ? { color: effortTint, borderColor: effortTint, background: `color-mix(in srgb, ${effortTint} 20%, var(--surface-2))` } : undefined}
          aria-label={t(EFFORT[effort].hd)} disabled={readOnly} onClick={openEffort}>{effortValue == null ? t(EFFORT[effort].hd) : fmtNum(effortValue)}</button>}
        {/* Cardio: how hard it felt, on the card (Q5). Rated after the fact too, so a done set
            still takes it; only a set further down the list waits its turn. */}
        {mode === 'cardio' && isOn(S, 'effort') && !isWarmupRow(set) && <div className="focus-cardio-eff">
          <CardioEffortChip value={set.rpe ?? null} disabled={locked}
            onOpen={() => effortPickerSheet('rpe', set.rpe ?? null, value => onField(setIdx, 'rpe', value), { cardio: true })} />
        </div>}
      </div>
      <FocusIron S={S} entry={entry} set={set} entryIdx={entryIdx} setKey={inputKey} getSetIdentity={() => {
        const active = useStore.getState().S.active
        const liveEntry = active?.entries[entryIdx]
        const row = liveEntry?.sets[setIdx]
        return active?.id === S.active.id && liveEntry?.id === entry.id && row && !row.done && !isSideSet(row) && firstIncomplete(liveEntry) === setIdx ? liveEntry : null
      }} onLift={readOnly || busy || isSideSet(set) ? undefined : complete} />
      <Button variant="primary" icon="check" data-tour="tick" aria-label={t('Complete set')} onClick={complete}>{set.done ? t('Completed') : t('Complete')}</Button>
      <div className="focus-secondary">
        <button className="focus-skip" aria-label={t('Skip set')} disabled={setIdx >= entry.sets.length - 1} onClick={() => selectSet(setIdx + 1)}>
          <Icon name="play" />{t('Skip')}
        </button>
        <button className="iconbtn" aria-label={t('Set menu')} onClick={openSetMenu}><Icon name="more" /></button>
      </div>
    </div>

    <footer className="focus-pager">
      <button aria-label={t('Previous set')} disabled={setIdx === 0} onClick={() => selectSet(setIdx - 1)}><Icon name="chevronLeft" /></button>
      <div className="focus-dots">
        {entry.sets.map((row, index) => <button key={index} aria-label={t('Set {0}', index + 1)}
          className={(index === setIdx ? 'active ' : '') + (row.done ? 'done' : '')}
          onClick={() => selectSet(index)} />)}
      </div>
      <button aria-label={t('Next set')} disabled={setIdx === entry.sets.length - 1} onClick={() => selectSet(setIdx + 1)}><Icon name="chevronRight" /></button>
    </footer>
  </div>
}
