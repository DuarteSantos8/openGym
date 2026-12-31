import { Fragment, useEffect, useId, useLayoutEffect, useRef, useState } from 'react'
import RoutineGroups, { RoutineName } from '../components/RoutineGroups.jsx'
import { tappable } from '../lib/use-sheet-keyboard.js'
import { sessionRoutineNotes } from '../lib/routine-note.ts'
import SwipeCards from '../components/SwipeCards.jsx'
import SwipeRow from '../components/SwipeRow.jsx'
import { useLocation, useNavigate } from 'react-router-dom'
import { useStore } from '../store/useStore.js'
import { askLayout, shouldAskLayout } from '../components/LayoutPick.jsx'
import { workoutControls } from '../lib/workout-controls.js'
import { useUI } from '../store/useUI.js'
import { sideHoldAfter, autoHoldsFor, forecastHolds, nextAutoHold } from '../lib/auto-holds.js'
import { EXIDX, exOr, betterWeight, isAssisted } from '../lib/exercises.ts'
import { bestsFor, lastRowFor, oddValues, plannedLongReps } from '../lib/typo-check.js'
import { usesBar } from '../lib/bar.ts'
import { EDITOR_KEYS, keepUntouched } from '../lib/slot-edit.ts'
import { loadingFor, rowLoad, rowWeight, sameLoad, plateDelta, dropGrid } from '../lib/plates.ts'
import { plateText } from '../lib/plate-text.js'
import { effectiveRoutines, effectiveRoutineIds, dayOverridden, lastEntryFor, bestWeightFor, bestWeightForEntry, freestyleConfig, pickedExerciseConfig, setsDoneActive, setUnitsTotal, supersetUnits, unitOf, setLabel, modeOf, isBw, isPerSide, repStep, EFFORT, effortOf, warmupEffortOn, stepEffort, capEffort, cascadeWeight, liveReramp, insertWarmupRow, barFloor, makeWarmupAt, canBeWarmup, makeWorkAt, removeRowAt, removeLastSet, setSpanAt, plannedSetsOf, copyRowAt, copySpanAt, insertRowAt, pairAdjacent, unpairSuperset, cleanupSg, applyIntensifierPlan, pinnedNoteFor, exNoteFor, setsRepsOf, entryPlan, sessionVolume, exLine } from '../lib/history.ts'
import { cleanNum, fmtNum, fmtPlate, fmtVol, fmtWeight, exerciseNameText, exerciseShortText, fmtDate, fmtDaysAgo, todayISO, exCount, DAYN, capFirst, setCount } from '../lib/format.ts'
import { speedUnitOf, toSpeed, fromSpeed } from '../lib/speed.js'
import { cardioByOf, withCardioBy, distUnitOf, distLabel, toDist, fromDist, distanceKmOf, settleSpeed } from '../lib/distance.js'
import { parseSprintTime, fmtSprintTime, sprintSecOf, sprintMin, split500, sprintClockValid } from '../lib/sprint.js'
import { clampIncline, inclineFrom, INCLINE_STEP, clampLevel, levelFrom, cardioCol } from '../lib/incline.js'
import { beep, vibrate, unlock, prepareAudio } from '../lib/sound.js'
import { t, tn, exerciseNameFor, exerciseNameClass } from '../lib/i18n.js'
import { nameIn, said } from '../lib/a11y-name.js'
import { api, beacon } from '../lib/api.js'
import { pyramidRestFor, maxRecordAt, isPyramid, pyramidLabel } from '../lib/pyramid.js'
import { failureSuffix } from '../lib/failure-selection.ts'
import { insertionIndexAfterCurrentUnit, nextUnfinishedUnit, setProgressHighWater, supersetFlowStep, supersetGapRest, restAfterSet, restOnRecheck, restSecFor, warmupRestSecFor, sideRestFor, SWITCH_SIDES_SEC, openSideOf, ownSetRest, ownExerciseRest, stepUnitIndex, advanceAfterTimedRest, transitionRestFor, restKindAfter } from '../lib/supersetFlow.js'
import Media from '../components/Media.jsx'
import { useWorkoutWide } from '../lib/workout-wide.js'
import WorkoutScrollAnchor from '../components/WorkoutScrollAnchor.jsx'
import WorkoutChips from '../components/WorkoutChips.jsx'
import { filmSetSheet, SetVideoBadge, ActiveSetVideo } from '../components/SetVideo.jsx'
import { setVideoOf, filmTarget } from '../lib/set-videos.js'
import { fmtClip } from '../lib/media-refs.js'
import { supersetMeta } from '../lib/superset-meta.js'
import { circuitOf } from '../lib/circuit.js'
import { circuitLine } from '../lib/circuit-copy.js'
import CircuitCard from '../components/CircuitCard.jsx'
import { useCircuit } from '../store/useCircuit.js'
import WorkoutThumb, { hasWorkoutMedia } from '../components/WorkoutThumb.jsx'
import { workoutSettingsSheet } from '../components/WorkoutSettingsSheet.jsx'
import { SessionMapButton } from '../components/SessionMuscles.jsx'
import { durationSheet } from '../components/DurationWheel.jsx'
import { REST_MAX, fmtRest, restWheelValue } from '../lib/duration.js'
import { youtubeSearchUrl } from '../lib/youtube.js'
import { openExternal } from '../components/CustomMedia.jsx'
import { canAddStretchBlock } from '../lib/stretch-routines.ts'
import { watchPageHeld } from '../lib/page-held.ts'
import { startFlow, starterPlanSheet, exercisePicker, exConfigSheet, exerciseDetailSheet, finishWorkout, exitWorkoutEdit, workoutCompleteSheet, confirmSheet, exerciseNoteSheet, sessionNoteSheet, renameWorkoutSheet, swapActiveWorkoutExercise, barWeightSheet, menuSheet, effortPickerSheet, exerciseHistorySheet, addRoutineToSessionSheet, addStretchBlockSheet, weightMeansSheet, weightMeansLabel, finishWorkoutSheet, finishWorkoutNow, swapActiveWorkoutToBackup, setNoteSheet } from '../sheets.jsx'
import { afterScrollRestore, scrollRestorePending } from '../components/Modals.jsx'
import { effortColor } from '../lib/effort.ts'
import Elapsed from '../components/Elapsed.jsx'
import LiveHeartRate from '../components/LiveHeartRate.jsx'
import LinkSign, { showLinkSign } from '../components/LinkSign.jsx'
import LiveCard from '../components/LiveCard.jsx'
import Icon from '../components/Icon.jsx'
import { Button, Check, NumberField, TapNumber } from '../components/ui.jsx'
import { wheelOn, openSetWheel } from '../components/NumberWheel.jsx'
import { canEnterPlates, openPlateEntry, plateSides } from '../components/PlateEntry.jsx'
import { defaultIncrement, weightIncrement, stepWeight } from '../lib/progression.ts'
import { progressionGuidance } from '../lib/progression-copy.js'
import { needsFirstWeight, tickedWithoutWeight } from '../lib/first-weight.ts'
import { FirstWeightLine, NoWeightLine, SwapChip, backupItems } from '../components/FirstWeight.jsx'
import { dayDiff, dayMark, dayPlanOf } from '../lib/day-entry.ts'
import { rpeAs } from '../lib/programmes.js'
import { buildPlannedEntry, buildSessionEntry, plannedConfigOf, builtOutOfProgression } from '../lib/session-start.js'
import { routineChangesFromEntry, updateRoutineFromEntry, routineSlotIndex, ownWarmupsChange, keepOwnWarmups, replaceSlotExercise } from '../lib/routines.ts'
import { ownRowsLine } from '../lib/warmup-ramp.js'
import { weightFollowers } from '../lib/weight-followers.ts'
import { useCoachGate } from '../lib/use-coach-gate.js'
import { workoutCoachSheet, loadCoachSheet } from '../components/WorkoutCoachEntry.jsx'
import { entryContext, gymSplitView, isGymSplit, splitLabel } from '../lib/gym-split.js'
import { hasConsent } from '../lib/coach.js'
import { sessionNoProg, setSessionNoProg, setEntryNoProg, joinSessionNoProg } from '../lib/session-noprog.js'
import { glyphOf } from '../lib/glyphs.js'
import { markAllSetsDone, sessionHistory } from '../lib/backfill.js'
import { nextExerciseMode } from '../lib/next-exercise.ts'
import { bindWatchActions, markDiscarded, watchTickRest, applyRestStep, restAtFor, setStamp } from '../lib/watch-sync.ts'
import { bestSetFor } from '../lib/exercise-history.js'
import { bindLiveActions } from '../lib/live-activity.js'
import { bindWidgetActions } from '../lib/widget-logger.js'
import { restPauseParts, firstPartReps, isWarmupRow, isFailureSet, toggleFailure, isDropSet, isRestPauseSet, isClusterSet, dropsOf, clustersOf, addDrop, addCluster, removeAnyDropAt, removeBurstAt, setDropAt, setClusterAt, nextDropWeight, nextBurstReps, isSideSet, makeSideSet, nextSideSet, setSideField, toggleSide, addSideDrop, setSideDropAt, addSideCluster, setSideClusterAt, WEIGHT_ORIGIN_MANUAL, markWarmupEdited } from '../lib/workout-model.ts'
import { canMoveActiveWorkoutUnit, moveActiveWorkoutUnit, canMoveActiveWorkoutEntry, moveActiveWorkoutEntry, moveActiveWorkoutUnitTo } from '../lib/active-workout-order.js'
import { useListReorder } from '../lib/use-list-reorder.js'
import { nextOpenSet, workoutKeyAction } from '../lib/workout-keys.js'
import { MUSCLE_NAME } from '../lib/muscles.ts'
import FocusView from './FocusView.jsx'
import { startOrPreview } from '../components/StartSheets.jsx'
import { isPaused, canPause, pauseWorkout, resumeWorkout } from '../lib/workout-pause.js'
import { SeasonDeco } from '../components/Seasonal.jsx'
import { entryDbLoad, isBellEx, bellsIn, ownedWeightsFor, stepOwned } from '../lib/dumbbells.ts'
import { sessionGymView, gymsOf, activeGym, gymLabel } from '../lib/gym-inventory.ts'
import { switchGymLive } from '../lib/gym-live.js'
import { gymNoteFor } from '../lib/journal.js'
import { exView, viewEntry, inEntryUnit, shownWeight } from '../lib/ex-unit.js'
import { longSides } from '../lib/side-words.ts'
import { setTrendOn, setTrendsFor, trendGlyph, trendLabel } from '../lib/set-trend.js'
import { formulaOf } from '../lib/onerm.ts'
import { cues } from '../lib/spoken-cues.js'
import { recordBaseline, entryRecords, recordHint, liveRecordsOn, recordHintsOn, recordSoundOn } from '../lib/set-records.js'
import { RecordMark, RecordHintLine } from '../components/SetRecord.jsx'
import { setNoteOf } from '../lib/set-notes.js'
import { SET_TAGS, setTagOf, setTagName, withSetTag } from '../lib/set-tags.js'
import { isOn } from '../lib/modules.js'
import CardioEffortChip from '../components/CardioEffortChip.jsx'
import { tempoSheet, tempoGuideSheet, repHoldGuideSheet, TempoTag, RepHoldTag } from '../components/Tempo.jsx'
import { repHoldOf } from '../lib/rep-hold.ts'
import { tempoOf, normalizeTempo, guideReps } from '../lib/tempo.js'
import { usesBands, setBandsOf, toggleSetBand, bandsOf } from '../lib/bands.js'
import { BandChips } from '../components/Bands.jsx'
import { flowArrow, isoDir, isoRun, keepRun } from '../lib/bidi.js'
import { routinesOnDay } from '../lib/day-edit.ts'

// How long after a key starts a hold the same key is not yet its "Done" (#133). A USB button
// that bounces, or a double press, sends two presses a moment apart: the first starts the hold,
// and the second logged it at one second.
const HOLD_KEY_GRACE_MS = 1500

/* ---------- start chooser (no active workout) ---------- */
// The routines not on today, under their folders the way Plan shows them (#1347), and a search over
// all of them (#2108): the same list as the Start sheet's (components/RoutineGroups.jsx).
function OtherRoutines({ routines, all, gymAsked }) {
  return <RoutineGroups sheet={false} routines={routines} searchIn={all} heading={<h4 className="sec">{t('Other routines')}</h4>}
    row={(r, folder) => <div key={r.id} className="item" {...tappable(() => startOrPreview([r.id], { gymAsked }))}>
      <span className="lrow-i"><Icon name={glyphOf(r.emoji)} /></span>
      <div className="grow"><div className="tt"><RoutineName r={r} /></div><div className="ss">{[exCount(r.ex.length), folder].filter(Boolean).join(' · ')}</div></div>
      <span className="tag acc">{t('Start')}</span></div>} />
}

function StartChooser() {
  const nav = useNavigate()
  // Sent here by the weigh-in's "Choose a different workout", after the gym was picked (#2014).
  const gymAsked = useLocation().state?.gymAsked === true
  const S = useStore(s => s.S)
  const todayIds = effectiveRoutineIds(S, todayISO())
  const todayRoutines = routinesOnDay(S, effectiveRoutines(S, todayISO()), todayISO())
  const todayName = todayRoutines.map(r => r.name).join(' + ')
  const todayOvr = dayOverridden(S, todayISO(), todayISO()) // a fulfilled pin is no override
  const idSet = new Set(todayIds)
  const others = S.routines.filter(r => !idSet.has(r.id))
  return <div className="narrow">
    <div className="hdr"><div><h1>{t('Start workout')}</h1><div className="sub">{t(DAYN[new Date().getDay()])} · {todayRoutines.length ? t('today is {0}', todayName) : !S.routines.length ? t('No plan yet') : t('rest day, but no one’s stopping you')}</div></div></div>
    {todayRoutines.length > 0 && <div className="card" style={{ borderColor: 'var(--acc)' }}>
      <h2 className="accent">{t("Today's plan")}{todayOvr ? ' · ' + t('rescheduled') : ''}</h2>
      <div className="row between" style={{ marginBottom: 12 }}>
        <div><div className="big">{todayName}</div><div className="muted small">{exCount(todayRoutines.reduce((n, r) => n + r.ex.length, 0))}</div></div>
        <span className="lrow-i" style={{ width: 38, height: 38, borderRadius: 9, fontSize: 'var(--fs-title2)' }}><Icon name={glyphOf(todayRoutines[0].emoji)} /></span>
      </div>
      <Button variant="primary" icon="play" onClick={() => startOrPreview(todayIds, { gymAsked })}>{t('Start {0}', todayName)}</Button>
    </div>}
    {S.routines.length > 0 && <OtherRoutines routines={others} all={S.routines} gymAsked={gymAsked} />}
    {S.routines.length > 0 ? <><div style={{ height: 14 }} />
      <Button icon="shuffle" onClick={() => startFlow([], { gymAsked })}>{t('Freestyle workout (pick as you go)')}</Button></>
      // Nothing to start yet: the plans open right here, and once one is in, today's stands above.
      : <div className="start-empty">
        <Button variant="primary" icon="clipboard" onClick={starterPlanSheet}>{t('Pick a starter plan')}</Button>
        <Button icon="shuffle" onClick={() => startFlow([], { gymAsked })}>{t('Just start, pick as you go')}</Button>
        <Button icon="plus" onClick={() => nav('/plan')}>{t('Build my own plan')}</Button>
      </div>}
  </div>
}


// The open warm-ups follow the first work set when its weight changes mid-workout (#156,
// lib/history.js liveReramp): 100 → 110 and the rungs not done yet move with it, on this gym's
// plates. A rung you typed yourself or already did stays. `e` is the entry in its own unit.
function rerampOpen(s, e, i) {
  if (!e?.sets || isWarmupRow(e.sets[i]) || e.sets.findIndex(x => !isWarmupRow(x)) !== i) return
  const cfg = { ...(e.target || {}), id: e.id }
  if (modeOf(cfg) !== 'reps') return
  const V = exView(s, e.id)
  e.sets = liveReramp(e.sets, dropGrid(V, cfg), barFloor(V, e.id), isAssisted(cfg))
}

// The later sets a weight change carries on to (lib/weight-followers.ts); none with the setting off
// (Settings → Workout → Set rows → Later sets follow a weight).
const laterFollow = (s, e, idx, i, v, how) => (s.weightFollows === false ? [] : weightFollowers([s.active?.id, idx, e.id].join('|'), e.sets, i, v, how))

// One side's weight on a per-side row, the later sets that follow it included: the list's cells and
// Focus write it the same way.
const putSideWeight = (s, e, idx, i, side, v) => {
  const prev = e.sets[i]?.sides?.[side]?.w
  const only = laterFollow(s, e, idx, i, v, { prev, side })
  const row = setSideField(e.sets[i], side, 'w', v)
  row.sides[side].weightOrigin = WEIGHT_ORIGIN_MANUAL
  e.sets[i] = markWarmupEdited(row, 'w')
  e.sets = cascadeWeight(e.sets, i, v, side, s.weightFollows !== false ? e.target?.backoffStep : 0, { only })
  rerampOpen(s, e, i)
}

// A set-row column's number as it is shown. Most columns show what is stored; one with a `view`
// (cardio speed, stored in km/h) converts it for the screen.
const viewOf = (col, value) => (col.view && value != null && value !== '' ? col.view(value) : value)
// A column that reads its value from the whole row (cardio distance, #887: speed × time on a row
// logged by speed) has `get`; the others read their own field.
const valueOf = (col, s) => (col.get ? col.get(s) : s?.[col.f])

/* ---------- one exercise block (reps: weight×reps · time: a held duration · cardio: duration+speed) ---------- */
// `compact` shrinks the block for a superset member; `dense` (compact view) goes further and
// drops everything that is not a set you are logging — media, tag chips, the note lines, the
// "last time" recap and the progression line — leaving the name, the ⋯ menu, the one-line plan
// the rows are measured against, and the sets.
// Nothing dropped is lost: it is all still on the ⋯ menu, or one ⋮ switch back to list/cards.

// A sprint's time (lib/sprint.js): "1:32.4" on the row; while typing it is plain seconds ("92.4"),
// which a phone's number pad can enter (it has no colon), and "1:32.4" is read too. Saved when
// left or on Enter; what does not read as a time puts the last one back.
function SprintTimeField({ value, label, onChange, live = null }) {
  const [draft, setDraft] = useState(null)
  // The stopwatch running on this row: its time so far, read only until it stops.
  if (live != null) return <input className="num sprint-time live" readOnly aria-label={label} aria-live="off" value={fmtSprintTime(live) || '0:00'} />
  const commit = () => {
    if (draft == null) return
    const sec = draft.trim() ? parseSprintTime(draft) : null
    if (sec != null || !draft.trim()) onChange(sec)
    setDraft(null)
  }
  return <input className="num sprint-time" inputMode="decimal" enterKeyHint="done" autoComplete="off" aria-label={label}
    placeholder="0:00.0" value={draft ?? fmtSprintTime(value)}
    onFocus={() => setDraft(value != null ? String(value) : '')} onChange={e => setDraft(e.target.value)}
    onBlur={commit} onKeyDown={e => { if (e.key === 'Enter') e.currentTarget.blur() }} />
}

// The next rung of a skill ladder, offered under the progression line: what it is, and Swap in
// routine, which puts it in this exercise's slot from the next session on (today stays as it is).
function LadderNext ({ entry, next }) {
  const update = useStore(s => s.update)
  const live = useStore(s => s.S)
  const routine = entry?.rid ? (live.routines || []).find(r => r.id === entry.rid) : null
  const slot = routine ? routine.ex.findIndex(x => x.id === entry.id) : -1
  const [done, setDone] = useState(false)
  const swap = () => {
    update(s => {
      const r = (s.routines || []).find(x => x.id === entry.rid)
      const i = r ? r.ex.findIndex(x => x.id === entry.id) : -1
      if (i < 0) return
      const cur = r.ex[i]
      // Back to the bottom of the range on the new rung, the rule kept.
      r.ex[i] = { ...replaceSlotExercise(cur, next, s, r.id), prog: cur.prog || 'ladder' }
    })
    setDone(true)
    useUI.getState().toast(t('{0} is in {1} from next time.', exerciseNameText(EXIDX[next]), routine.name))
  }
  return <div className="ladder-next" data-ladder-next={next}>
    <Icon name="stairs" className="ladder-next-i" />
    <span className="grow"><span className="small dim">{t('Next rung')}</span><b>{exerciseNameText(EXIDX[next])}</b></span>
    {slot >= 0 && !done && <Button size="sm" variant="tinted" onClick={swap}>{t('Swap in routine')}</Button>}
    {done && <Icon name="check" className="ladder-next-ok" />}
  </div>
}

function ExerciseBlock({ entryIdx, compact, listed, dense, editing, onToggle, onToggleSide, onField, onAddSet, onRemoveSet, onAddWarmup, onKeepWarmups, onAskCoach, onRemoveSetAt, onCopySetAt, onStartTimed, onPairPrev, onPairNext, onSetRowRef, onProgressionSettings, onRest, onNoProg, routineUpdate, onSwap, onSwapBackup, onMoveUp, onMoveDown, canMoveUp, canMoveDown, onRemoveExercise, busy }) {
  // The block reads the state as its exercise sees it (lib/ex-unit.js): in the exercise's own
  // weight unit when it has one (#657), so its rows, steppers, plates, owned weights, "last time"
  // and records all speak that unit. Every change goes through inEntryUnit or the parent's
  // onField (mutEntry), which store it back in the profile's unit.
  const live = useStore(s => s.S)
  const S = exView(sessionGymView(live), live.active.entries[entryIdx]?.id)
  const update = useStore(s => s.update)
  const working = useUI(s => s.work)
  const restEnds = useUI(s => s.timer?.endsAt)
  const swipeHint = useUI(s => (s.swipeHint?.idx === entryIdx ? s.swipeHint : null))
  const setFlash = useUI(s => (s.setFlash?.idx === entryIdx ? s.setFlash : null))
  const optsId = useId()
  const entry = S.active.entries[entryIdx]
  // A sprint's stopwatch (lib/sprint.js): which row of which exercise it runs on and since when.
  // Kept in the UI store, not the row, so a swipe to another exercise and back finds it running.
  // One whose row is gone (lib/sprint.js sprintClockValid: a session ended, rows added or removed,
  // the exercise moved or taken out) belongs to no one, and blocks no other start.
  const sprintClockRaw = useUI(s => s.sprintClock)
  const sprintClock = sprintClockValid(sprintClockRaw, S.active) ? sprintClockRaw : null
  const clockHere = sprintClock && sprintClock.idx === entryIdx ? sprintClock : null
  const [, tick] = useState(0)
  useEffect(() => {
    if (!clockHere) return
    const id = setInterval(() => tick(n => n + 1), 100)
    return () => clearInterval(id)
  }, [clockHere?.at]) // eslint-disable-line react-hooks/exhaustive-deps
  // The set whose form video plays under its row (SetVideo.jsx), by index; one at a time.
  const [videoAt, setVideoAt] = useState(null)
  // Rows are keyed by index: one added or removed above would put the player under another set.
  const rowCount = entry?.sets?.length
  useEffect(() => { setVideoAt(null) }, [rowCount])
  // Drops/bursts mutate the row in place — same card, not a new set with its own long rest.
  // A planned exercise (see the exercise's "Intensifier" config) arrives with these already
  // filled in by applyIntensifierPlan; these only add/edit/remove entries live from here on.
  const mutSet = (i, fn) => update(s => inEntryUnit(s, entryIdx, e => { e.sets[i] = fn(e.sets[i]) }), true)
  // A row as it is now in the store (not the render's copy), in the exercise's unit.
  const liveRow = i => { const st = useStore.getState().S; return viewEntry(st, st.active?.entries[entryIdx])?.sets[i] }
  // Warm-up or work is the row's phase; switching it moves the row to the edge of the warm-ups.
  const setPhaseAt = (i, warm) => update(s => {
    const e = s.active.entries[entryIdx]
    e.sets = warm ? makeWarmupAt(e.sets, i) : makeWorkAt(e.sets, i)
  }, true)
  const toggleFailureAt = i => update(s => {
    const e = s.active.entries[entryIdx]
    const [start, count] = setSpanAt(e.sets, i)
    const on = !isFailureSet(e.sets[i])
    for (let j = start; j < start + count; j++) if (isFailureSet(e.sets[j]) !== on) e.sets[j] = toggleFailure(e.sets[j])
  }, true)
  // One set's own rest for this session (#609): null takes it away, 0 is "No timer". It sits on
  // the set's first row, the one the rest flow reads (ownSetRest). The wheel may outlive the
  // set it was opened for, so a Done after the rows moved or the workout changed does nothing.
  const setRestAt = (i, sec) => {
    const at = useStore.getState().S.active
    const ref = { id: at?.id, entryId: at?.entries?.[entryIdx]?.id, rows: at?.entries?.[entryIdx]?.sets?.length }
    return () => update(s => {
      const e = s.active?.entries?.[entryIdx]
      if (!e || s.active.id !== ref.id || e.id !== ref.entryId || e.sets.length !== ref.rows) return
      const row = e.sets[setSpanAt(e.sets, i)[0]]
      if (!row) return
      if (sec == null) delete row.restSec
      else row.restSec = Math.max(0, Math.min(REST_MAX, Math.round(sec)))
    }, true)
  }
  // One set's own tempo for this session (#572): null goes back to the exercise's. On the set's
  // first row, like its rest, with the same guard against a sheet that outlived its rows.
  const setTempoAt = (i, tempo) => {
    const at = useStore.getState().S.active
    const ref = { id: at?.id, entryId: at?.entries?.[entryIdx]?.id, rows: at?.entries?.[entryIdx]?.sets?.length }
    update(s => {
      const e = s.active?.entries?.[entryIdx]
      if (!e || s.active.id !== ref.id || e.id !== ref.entryId || e.sets.length !== ref.rows) return
      const row = e.sets[setSpanAt(e.sets, i)[0]]
      if (!row) return
      const v = normalizeTempo(tempo)
      if (!v || v === normalizeTempo(e.target?.tempo)) delete row.tempo
      else row.tempo = v
    }, true)
  }
  const addDropRow = i => mutSet(i, row => {
    // A unilateral set drops per side (issue #60): addSideDrop seeds each side from its own weight.
    if (isSideSet(row)) {
      const pct = entry.target?.intensifier?.type === 'dropset' ? entry.target.intensifier.pct : undefined
      return addSideDrop(row, pct, dropGrid(S, { ...entry.target, id: entry.id }))
    }
    const drops = dropsOf(row)
    const base = drops.length ? drops[drops.length - 1].w : (row.w || 0)
    const pct = entry.target?.intensifier?.type === 'dropset' ? entry.target.intensifier.pct : undefined
    // On a weight you can load: the plates you own, else the exercise's step (lib/plates.js).
    return addDrop(row, { w: nextDropWeight(base, pct, dropGrid(S, { ...entry.target, id: entry.id })), r: row.r })
  })
  // A rest-pause row's own reps are always the total across every burst (see
  // applyIntensifierPlan/history.js) — clusters are the breakdown of that total, not extra on
  // top of it — so adding, removing or editing one keeps `r` in step by the same delta.
  const addBurstRow = i => mutSet(i, row => {
    const kind = entry.target?.intensifier?.type
    const restSec = kind === 'restpause' || kind === 'cluster' ? entry.target.intensifier.restSec : (S.restPauseSec || 15)
    if (isSideSet(row)) return addSideCluster(row, restSec, isClusterSet(row) ? entry.target?.intensifier?.size : null)   // per side, each keeps its own r in step
    const clusters = clustersOf(row)
    const base = clusters.length ? clusters[clusters.length - 1].r : (row.r || 0)
    // One more mini-set of a cluster set is another chunk of the same size; a burst halves.
    const added = isClusterSet(row) ? (entry.target?.intensifier?.size || base || 1) : nextBurstReps(base)
    return { ...addCluster(row, { r: added, restSec }), r: (row.r || 0) + added }
  })
  // Per-side weight/reps/effort edits (issue #60): patch one side of a unilateral row, keeping
  // the row's aggregate (r/w/done/effort) in step via the model helper so every other reader
  // stays right. The done tick goes through onToggleSide → toggle() instead, so ticking a side
  // still fires the rest timer / auto-advance / workout-complete flow.
  const setSide = (i, side, field, v) => {
    if (field !== 'w') return mutSet(i, row => markWarmupEdited(setSideField(row, side, field, v), field))
    update(s => inEntryUnit(s, entryIdx, e => putSideWeight(s, e, entryIdx, i, side, v)), true)
  }
  // Drop/burst edits accept an optional `side` ('L'|'R'): present for a per-side row (edits that
  // one limb's drop/burst), absent for a straight row (edits the row's own).
  const removeDrop = (i, di) => mutSet(i, row => removeAnyDropAt(row, di))
  const removeCluster = (i, ci) => mutSet(i, row => removeBurstAt(row, ci))
  const setDropField = (i, di, field, v, side) => mutSet(i, row =>
    isSideSet(row) ? setSideDropAt(row, side, di, { [field]: v }) : setDropAt(row, di, { [field]: v }))
  const setClusterField = (i, ci, v, side) => mutSet(i, row => {
    if (isSideSet(row)) return setSideClusterAt(row, side, ci, v)
    const delta = (Number(v) || 0) - (clustersOf(row)[ci]?.r || 0)
    return { ...setClusterAt(row, ci, { r: v }), r: Math.max(0, (row.r || 0) + delta) }
  })
  const ex = exOr(entry.id)
  // The compact layout gets the small still too (Discord 11-02), unless animations are off: a
  // glance at which machine it is, with How to do it a tap away.
  const thumb = (dense ? S.gifSize !== 'off' : S.gifSize === 'mini') && hasWorkoutMedia(ex)
  const mode = modeOf({ ...(entry.target || {}), id: entry.id })
  const cardio = mode === 'cardio'
  const timed = mode === 'time'
  // The history the rows were built from: before the session's day when it is logged into the
  // past (sessionHistory), so "last time", the best set and the Best chip are not from later on.
  // An exercise kept per gym (lib/gym-split.js) reads its own gym's, a saved workout the one it was at.
  const H = gymSplitView(sessionHistory(S), entry.id, editing ? entryContext(S.active, entry) : null)
  // The routine's own last session of this exercise (or any, for a routine that has none), the
  // same one the rows and the progression line were built from (#216).
  // A saved workout being corrected keeps the gym it was done at, for an exercise kept per gym (#988).
  const last = lastEntryFor(H, entry.id, entry.rid, editing ? entryContext(S.active, entry) : null)
  // Each finished set against the same set last time (#907, lib/set-trend.js): a small arrow on
  // the set's number, said in words to a screen reader. Settings → Workout can switch it off.
  const trends = setTrendOn(S) ? setTrendsFor(entry, last, { formula: formulaOf(S), unit: S.unit, bands: bandsOf(S) }) : null
  const trendMark = i => {
    const tr = trends?.[i]
    return tr ? <span className={'settrend ' + (tr.dir > 0 ? 'up' : tr.dir < 0 ? 'down' : 'same')} aria-hidden="true">{trendGlyph(tr)}</span> : null
  }
  const trendSay = (i, label) => (trends?.[i] ? label + ', ' + trendLabel(trends[i], S.unit) : label)
  const standingNote = exNoteFor(S, entry.id)
  // A note pinned at the gym you are at (lib/journal.js gymNoteFor): "seat 4" for this machine only.
  const gymNote = gymNoteFor(S, entry.id)
  // An exercise kept per gym (#988): which gym (and brand) its numbers come from today.
  const splitTag = splitLabel(S, entry.id, S.active?.gym?.name)
  // Only worth surfacing while there is still work left: once the exercise is finished, a note
  // telling you what to do in it is behind you, and the block is already long.
  const pinnedNote = entry.sets.some(s => !s.done) ? pinnedNoteFor(S, entry.id) : null
  // The number is the heaviest logged set, or the working weight you kept.
  // On an assistance machine the best is the least help, and a 0 on either side means "nothing
  // logged" rather than a record (issue #232).
  // Read in the meaning this session logs a dumbbell weight in (lib/dumbbells.js), so a past
  // "40 total" is not a record a "22 each" set has to beat.
  const meaning = entryDbLoad(entry)
  const bestHist = bestWeightFor(H, entry.id, meaning)
  // Records on the set (lib/set-records.js): the trophy on a set the moment it is ticked, and the
  // quiet line before the next one saying how close it is. Rep work only, and not while a saved
  // workout is being corrected: its records are History's to show.
  const recBase = mode === 'reps' && !editing && (liveRecordsOn(S) || recordHintsOn(S)) ? recordBaseline(H, entry.id, { as: meaning, formula: formulaOf(S) }) : null
  const recs = recBase && liveRecordsOn(S) ? entryRecords(entry, recBase, formulaOf(S)) : null
  const hintAt = recBase && recordHintsOn(S) ? entry.sets.findIndex(x => !x.done && !isWarmupRow(x)) : -1
  const hint = hintAt >= 0 ? (() => {
    const row = entry.sets[hintAt]
    // A per-side row is planned as one load for both sides: its first open side speaks for it.
    const side = isSideSet(row) ? (!row.sides.L.done ? row.sides.L : row.sides.R) : row
    return recordHint({ w: side.w, r: side.r }, recBase, formulaOf(S))
  })() : null
  const recordLine = i => <>
    {recs?.[i]?.length > 0 && <RecordMark kinds={recs[i]} assisted={recBase.assisted} />}
    {hint && hintAt === i && <RecordHintLine hint={hint} assisted={recBase.assisted} />}
  </>
  // The kept weight does not say what it meant, so where the history was read in another meaning
  // it is left out: 30 for both together is no best of a session that logs 20 in each hand.
  // Kept per gym, the working weight may be the other gym's.
  const bestKept = isGymSplit(S, entry.id) || meaning !== 'as' && bestHist !== bestWeightFor(H, entry.id) ? 0 : (H.exWeights[entry.id] || {}).w || 0
  const best = cardio ? 0
    : bestHist > 0 && bestKept > 0 ? betterWeight(entry.id, bestHist, bestKept) : Math.max(bestHist, bestKept)
  // What the progression policy decided for this session, and why (issue #17). Computed when
  // the session was built so the reason matches the numbers already in the rows.
  const plan = entry.plan
  // Rows set for today by a session target (#972) are not the policy's, so its "why" would explain
  // numbers that are not on screen. The plan line below still shows what the routine asks for.
  const guidance = entry.sessionTarget ? null : progressionGuidance(plan)
  // Never done and no weight planned: how to pick one, instead of the policy's "nothing logged yet",
  // and a quiet line under a set ticked without one (lib/first-weight.ts).
  const firstWeight = !editing && !entry.sessionTarget && needsFirstWeight(H, entry)
  const noWeight = firstWeight ? tickedWithoutWeight(entry.sets) : null
  // The plan this exercise was built from (issue #275), on one quiet line in every view — the
  // routine's "2 × 10" is the thing the rows are measured against. When today's rows open
  // somewhere else, the same line says so: progression moved the sets or reps (a bodyweight
  // climb, a deload, an added set), or they carry last session's reps ("Your last session").
  // An entry built before plans were stamped, and a freestyle one, has no plan to show.
  const planned = mode !== 'cardio' ? dayPlanOf(entry) : null
  // The weight your list of dumbbells or the machine's stack turned the planned one into (#2197).
  const racked = entry.racked ? t('moved to a weight on your list') : null
  const planLine = (() => {
    if (!planned) return racked ? <span className="small dim planline">{racked}</span> : null
    const today = entry.target || {}
    // A pyramid reads as its targets, as on the routine row: "12 · 8 · 6 · Max · 12", never the
    // set count times the first target (#367). Its rows are the plan; nothing moves them.
    if (isPyramid(today)) return <span className="small dim planline">{t('Plan: {0}', pyramidLabel(today.pyramid) + failureSuffix(today, today.pyramid.length))}{racked ? ' · ' + racked : ''}</span>
    // The plan with its failure mark, "3 × 12(+)", as the routine row reads it; a training-max
    // rule's own sets and TM for the week or phase it built today, "3 × 5+ · TM 100 kg" (QA 1.4.7).
    const plan = entryPlan(planned, today, mode, S.unit)
    const todaySets = today.sets || planned.sets || 1
    const inPlan = plan.tm || (timed
      ? today.sec == null || (planned.secMin > 0 ? today.sec >= planned.secMin && today.sec <= planned.sec : today.sec === planned.sec)
      : today.reps == null || (planned.repsMin > 0 ? today.reps >= planned.repsMin && today.reps <= planned.reps : today.reps === planned.reps))
    const note = todaySets !== plan.sets || !inPlan
      ? t('today {0}', setsRepsOf({ mode, sets: todaySets, reps: today.reps, sec: today.sec, m: today.m }))
      : entry.carried ? t('reps from your last session') : null
    return <span className="small dim planline">{t('Plan: {0}', plan.text)}{note ? ' · ' + note : ''}{racked ? ' · ' + racked : ''}</span>
  })()
  // What the rows are held against (#173): the last time in this routine (#216), or the best set
  // of the exercise ever logged — after a bad day, "last time" puts the bad day on the screen as
  // the number to beat. Tapping the line switches between the two, and the choice is the
  // profile's (S.logRef), so every exercise and the next session follow it.
  const refBest = S.logRef === 'best'
  const ref = refBest ? bestSetFor(H, entry.id, mode, meaning) : last
  // An exercise logged before only in another mode (reps then, a hold today) has a last time but
  // no best set to hold today's rows against. The line stays and says so: gone, it took the
  // switch back to "Last time" with it, reachable then only from Settings or another card.
  // How long ago reads at a glance (#363): "3 days ago", counted from the session's own day, so a
  // workout logged into the past is not told its last time was "today". The date itself stays
  // in the hover title and in what a screen reader hears.
  const refLabel = refBest ? t('Best set') : t('Last time')
  const refAgo = ref ? fmtDaysAgo(ref.d, S.active.d || todayISO()) : ''
  const refSets = ref ? (refBest ? [ref.set] : ref.sets).map(s => setLabel(entry.id, s, ref.target, speedUnitOf(S))) : []
  const refText = ref ? `${refLabel} (${refAgo}, ${fmtDate(ref.d, true, true)}): ` + refSets.join(', ') : refBest && last ? t('Best set: nothing logged this way yet') : null
  const refAction = refBest ? t('Show last time instead') : t('Show your best set instead')
  // The button's text is the reference, which says nothing about what a tap does; its name
  // carries both, the reference first as it reads on screen, then the switch.
  const refLine = refText ? <button type="button" className="refline small dim"
    title={refAction} aria-label={`${refText}. ${refAction}`}
    onClick={() => update(s => { s.logRef = refBest ? 'last' : 'best' })}>
    {/* Each set on its own left-to-right island. In Arabic the first one followed the label's
        direction and read 8×60, while those after a Latin "RIR" read 60×8. A set that carries
        words of a right-to-left script keeps its own direction, still isolated (lib/bidi.js). */}
    <span>{ref ? <>{refLabel} (<time dateTime={ref.d} title={fmtDate(ref.d, true, true)}>{refAgo}</time>): {refSets.map((l, i) => <Fragment key={i}>{i ? ', ' : ''}<bdi dir={isoDir(l)}>{keepRun(l)}</bdi></Fragment>)}</> : refText}</span>
    <Icon name="history" />
  </button> : null
  // Zero added weight must stay editable: a bodyweight set can become weighted
  // later, or return to zero without losing its load control (issue #460).
  const cfg = { ...(entry.target || {}), id: entry.id }
  // The tempo of the set up next (or of the last one, once all are done), and its guide.
  const tempoIdx = (() => { const k = entry.sets.findIndex(x => !x.done && !isWarmupRow(x)); return k >= 0 ? k : entry.sets.length - 1 })()
  const tempoNow = mode === 'reps' && tempoIdx >= 0 ? tempoOf(entry.target, entry.sets[tempoIdx]) : null
  const openTempoGuide = () => {
    const row = entry.sets[tempoIdx]
    tempoGuideSheet({ tempo: tempoNow, reps: guideReps(row, entry.target), name: exerciseNameText(ex),
      onTick: !editing && row && !row.done && !isSideSet(row) ? () => onToggle(tempoIdx) : null })
  }
  // Hold each rep (lib/rep-hold.ts): the set up next's, and the same guide counting the holds.
  const holdNow = mode === 'reps' && tempoIdx >= 0 ? repHoldOf(entry.target, entry.sets[tempoIdx]) : 0
  const openHoldGuide = () => {
    const row = entry.sets[tempoIdx]
    repHoldGuideSheet({ hold: holdNow, reps: guideReps(row, entry.target), name: exerciseNameText(ex),
      onTick: !editing && row && !row.done && !isSideSet(row) ? () => onToggle(tempoIdx) : null })
  }
  const bw = !cardio && isBw(cfg)
  // A unilateral exercise logs each side on its own (issue #60): work rows render as an L and an
  // R sub-row, each with its own weight/reps/effort and done tick. Warm-ups stay single.
  const perSide = mode === 'reps' && isPerSide(cfg)
  // Resistance bands per set (lib/bands.js): band equipment, or switched on in the exercise's settings.
  const bandsHere = mode === 'reps' && usesBands(S, entry.id, entry.target)
  const loadStep = mode === 'reps' ? weightIncrement(cfg, S.unit) : 2.5
  // With the dumbbells you own listed (issue #376), + and − walk from bell to bell — 9, 11, 13 —
  // instead of along the increment's grid; an off-list weight goes to the nearest bell that way.
  // A machine's own stack (#688) is walked the same way: 5, 11.3, 18.1.
  const owned = mode === 'reps' ? ownedWeightsFor(S, cfg) : null
  // From the weight on screen: a stored 44.996 lb steps as the 45 it shows.
  const stepLoad = (v, step, dir) => { const c = cleanNum(v, step); return owned ? stepOwned(owned, c, dir) : stepWeight(c, step, dir) }
  // The weight column says what a dumbbell weight means when the exercise has said (#474): one
  // bell or both together. A one-arm exercise holds one bell, so its plain heading is already true.
  const bells = !bw && bellsIn(cfg) === 2 ? meaning : 'as'
  const loadCol = { f: 'w', step: loadStep, dec: true, hd: bw ? t('Added ({0})', S.unit)
    : bells === 'each' ? t('Each ({0})', S.unit) : bells === 'total' ? t('Both ({0})', S.unit) : t('Weight ({0})', S.unit) }
  // The reps column is the total in every mode, unilateral included — the stepper walks in
  // twos there so the number you land on is one you can actually split evenly.
  const repCol = { f: 'r', step: repStep(cfg), dec: false, hd: t('Reps') }
  // A carry or a sled (Reddit, #1011) counts metres, a timed hold seconds. The load comes first on
  // both, as on a rep set (#2210), so the first number of a row is always the weight.
  const distance = mode === 'distance'
  // Sprints (lib/sprint.js): each row one sprint, the time to a tenth of a second, typed, not stepped.
  const cardioBy = cardio ? cardioByOf(S, entry.id) : 'speed'
  const sprint = cardioBy === 'sprint'
  const col1 = sprint ? { f: 'min', stopwatch: true, hd: t('Time') }
    : cardio ? { f: 'min', step: 1, dec: false, clock: true, hd: t('Duration (min)') }
      : loadCol
  // Speed is stored in km/h and shown in the profile's unit (lib/speed.js): `view` turns the
  // stored number into the one on screen, `store` the one typed or stepped back into km/h.
  const speedUnit = speedUnitOf(S)
  // Logged by distance instead (#887, lib/distance.js): the distance in km or mi, and the speed
  // worked out from it and the minutes. The column's heading switches between the two.
  const distUnit = distUnitOf(S)
  const byDist = cardioBy === 'distance'
  // A typed 0 stays a 0 on its way to 0.5 (Discord 12-14): speed × time would answer in its place.
  const col2 = sprint ? { f: 'km', step: 50, dec: false, hd: t('Distance (m)'),
    get: s => { if (Number(s?.km) === 0 && s.km !== '' && s.km != null) return 0; const km = distanceKmOf(s); return km > 0 ? km : undefined },
    view: v => Math.round(Number(v) * 1000), store: v => (v == null || v === '' ? v : Number(v) / 1000) }
    : byDist ? { f: 'km', step: distUnit === 'mi' ? 0.1 : 0.5, dec: true, hd: t('Distance ({0})', distLabel(distUnit)),
    get: s => { if (Number(s?.km) === 0 && s.km !== '' && s.km != null) return 0; const km = distanceKmOf(s); return km > 0 ? Math.round(km * 10000) / 10000 : undefined },
    view: v => toDist(v, distUnit), store: v => fromDist(v, distUnit) }
    : cardio ? { f: 'speed', step: 0.5, dec: true, hd: speedUnit === 'mph' ? t('Speed (mph)') : t('Speed (km/h)'),
    view: v => toSpeed(v, speedUnit), store: v => fromSpeed(v, speedUnit) }
    : timed ? { f: 'sec', step: 5, dec: false, hd: t('Seconds') }
      : distance ? { f: 'm', step: 5, dec: false, hd: t('Metres') } : repCol
  // Speed, distance or sprints, per exercise (the profile's choice, S.cardioBy).
  const setCardioBy = by => update(st => { st.cardioBy = withCardioBy(st.cardioBy, entry.id, by) })
  const switchCardioBy = () => menuSheet({
    title: t('Log by'),
    items: [
      { icon: 'gauge', label: speedUnit === 'mph' ? t('Speed (mph)') : t('Speed (km/h)'), sub: t('Minutes and speed'), on: cardioBy === 'speed', onClick: () => setCardioBy('speed') },
      { icon: 'mapPin', label: t('Distance ({0})', distLabel(distUnit)), sub: t('Minutes and the distance on the monitor'), on: byDist, onClick: () => setCardioBy('distance') },
      { icon: 'stopwatch', label: t('Sprint'), sub: t('One sprint per set: metres and your time'), on: sprint, onClick: () => setCardioBy('sprint') },
    ],
  })
  // Effort (RIR or RPE, whichever the profile logs) only makes sense for weighted rep sets,
  // not cardio/timed holds, and is opt-in since it adds a third stepper to every row. `opt`
  // because an unlogged effort is not the same as 0 — RIR 0 says the set went to failure.
  const kind = effortOf(S)
  const eff = EFFORT[kind]
  // The effort column carries the scale key (`eff`) and its field name; unlike weight/reps it
  // is not a stepper — it opens a colour-coded picker (see effortCell). `f` is s.rir or s.rpe.
  // Cardio's third column is the treadmill's incline (lib/incline.js), on the exercises that have
  // one and on any whose rows already carry a grade. `opt` again: a cleared field is no incline,
  // and `store` keeps whatever is typed on the half percent between 0 and 40.
  // A bike, a rower or a cross trainer gets its resistance level there instead (cardioCol).
  const third = cardio ? cardioCol(ex, entry.sets) : null
  const inclineCol = third === 'incline'
    ? { f: 'incline', step: INCLINE_STEP, dec: true, opt: true, hd: t('Incline (%)'), store: clampIncline }
    : third === 'level' ? { f: 'level', step: 1, dec: false, opt: true, hd: t('Level'), store: clampLevel } : null
  const col3 = cardio ? inclineCol : mode === 'reps' && eff ? { f: eff.f, eff: kind, hd: t(eff.hd) } : null
  // The effort column walks its own scale — see stepEffort. Weight and reps step up from 0
  // with no ceiling, as they always did.
  const bump = (s, i, col, dir) => {
    // Read the current value directly from the store rather than from the render-time snapshot.
    // In a superset both ExerciseBlock instances share the same store subscription, so when one
    // member's field changes the partner re-renders too, replacing the closure's `s` reference
    // with a fresh clone before the next tap fires. Reading from the store avoids that stale-
    // closure problem entirely and keeps every tap operating on the real current value.
    const fresh = liveRow(i)
    const cur = valueOf(col, fresh || s)
    if (mode === 'reps' && col.f === 'w') return onField(i, col.f, stepLoad(cur, col.step, dir))
    // The step is in the unit on screen: +0.5 mph, not +0.5 km/h shown as +0.31.
    const next = Math.max(0, Math.round(((viewOf(col, cur) || 0) + dir * col.step) * 100) / 100)
    onField(i, col.f, col.store ? col.store(next) : next)
  }
  // Uses the shared stepper markup so a set row picks up the same control styling
  // as every other +/- field in the app.
  // Which of the optional control groups this profile wants on screen (Settings → During a
  // workout → Workout controls). The lean default keeps the sets and one "more" button; each
  // switch brings one of the old always-visible button rows back.
  const wc = workoutControls(S)
  // Weight and reps on the number wheel (Settings → Workout → Set rows → Number wheel): a tap on the number
  // opens it instead of the keyboard. `step` is what that cell's − and + do, `write` where it goes.
  const wheel = wheelOn(S)
  const wheeled = col => wheel && (col.f === 'w' || col.f === 'r')
  const stepIn = (col, one) => (mode === 'reps' && col.f === 'w'
    ? (v, dir) => stepLoad(v, col.step, dir)
    : (v, dir) => Math.max(0, Math.round((v + dir * (one || col.step)) * 100) / 100))
  const openWheel = (i, col, title, value, write, one) => openSetWheel({ idx: entryIdx, i, title, value: cleanNum(Number(value) || 0, col.step), decimal: col.dec, step: stepIn(col, one), write })
  // The stopwatch in a sprint's time cell: ▶ starts it, ■ stops it, writes the time and ticks
  // the sprint done, which starts the rest the way a finished hold does. One runs at a time.
  const startSprint = i => setUI({ sprintClock: { session: S.active.id, entry: entry.id, idx: entryIdx, i, n: entry.sets.length, at: Date.now() } })
  // A sprint's time keeps its distance: a row that had only speed and minutes gets its distance
  // written first, so the speed follows the new time instead of the distance shrinking.
  const setSprintTime = (i, sec) => {
    const row = useStore.getState().S.active?.entries[entryIdx]?.sets[i]
    if (sec != null && row && !(Number(row.km) > 0) && distanceKmOf(row) > 0) onField(i, 'km', distanceKmOf(row))
    onField(i, 'min', sprintMin(sec))
  }
  const stopSprint = i => {
    const run = useUI.getState().sprintClock
    if (!sprintClockValid(run, useStore.getState().S.active) || run.idx !== entryIdx || run.i !== i) return
    setUI({ sprintClock: null })
    const sec = Math.round((Date.now() - run.at) / 100) / 10
    if (sec > 0) setSprintTime(i, sec)
    const fresh = useStore.getState().S.active?.entries[entryIdx]?.sets[i]
    if (fresh && !fresh.done) onToggle(i)
  }
  const cell = (s, i, col, cls) => col.stopwatch ? (() => {
    const running = !!clockHere && clockHere.i === i
    const live = running ? Math.max(0, (Date.now() - clockHere.at) / 1000) : null
    return <div className={'stp ' + cls + ' plain clock' + (running ? ' running' : '')} role="group" aria-label={inSet(s, i, col.hd)}>
      {!editing && <button type="button" className="sprint-go" aria-pressed={running}
        aria-label={inSet(s, i, running ? t('Stop the stopwatch') : t('Start the stopwatch'))}
        disabled={!running && (s.done || !!sprintClock)} onClick={() => (running ? stopSprint(i) : startSprint(i))}>
        <Icon name={running ? 'stop' : 'play'} /></button>}
      <span className="val"><SprintTimeField value={sprintSecOf(s)} live={live} label={inSet(s, i, col.hd)} onChange={sec => setSprintTime(i, sec)} /></span>
    </div>
  })() : (
    <div className={'stp ' + cls + (wc.steppers ? '' : ' plain')} role="group" aria-label={inSet(s, i, col.hd)}>
      {wc.steppers && <button aria-label={inSet(s, i, nameIn(col.hd, t('Decrease')))} onClick={() => bump(s, i, col, -1)}><Icon name="minus" /></button>}
      <span className="val">{wheeled(col)
        ? <TapNumber value={valueOf(col, s)} step={col.step} aria-label={inSet(s, i, col.hd)}
          onOpen={() => openWheel(i, col, inSet(s, i, col.hd), valueOf(col, liveRow(i) || s), (at, v) => onField(at, col.f, v))} />
        : <NumberField decimal={col.dec} nullable={col.opt} clock={col.clock} value={viewOf(col, valueOf(col, s)) ?? ''} aria-label={inSet(s, i, col.hd)}
          onChange={v => onField(i, col.f, col.store ? col.store(v) : v)} />}</span>
      {wc.steppers && <button aria-label={inSet(s, i, nameIn(col.hd, t('Increase')))} onClick={() => bump(s, i, col, 1)}><Icon name="plus" /></button>}
    </div>
  )
  // Plate loading, per set row (lib/plates.js): which plates make THIS row's weight, from the
  // plates you own. 'pairs' splits what is beyond the bar per side, 'single' is one stack (a
  // belt, a sled), 'none' shows nothing. A unilateral row logs each side's own weight; a bar is
  // the same bar for both legs, so the line uses the sides' weight while they agree (or only one
  // side has a number yet) and stays away once they differ. Only reps mode has a weight to load,
  // and a saved workout being corrected (#203) has nothing left to load, so its rows stay bare.
  // The rows and their drop-set sub-rows form one sequence in the order the bar sees them, keyed
  // `i` for a set and `i:dN` for its N-th drop; a rest-pause burst keeps the set's weight, so it
  // is not in the sequence.
  const plateLoading = mode === 'reps' && !editing
  const { base, inv, of, ...loading } = loadingFor(S, cfg)
  const loadKind = plateLoading ? loading.kind : 'none'
  const loadSeq = loadKind === 'none' ? [] : (() => {
    const out = []
    entry.sets.forEach((s, i) => {
      const w = perSide && isSideSet(s) ? rowWeight(s) : s.w
      if (w == null) return
      out.push({ key: String(i), load: rowLoad(loadKind, w, base, inv, of) })
      dropsOf(s).forEach((d, di) => out.push({ key: i + ':d' + di, load: rowLoad(loadKind, d.w, base, inv, of) }))
    })
    return out
  })()
  // A tap on the line enters the weight by plates (components/PlateEntry.jsx): the total goes where
  // the typed one does, for a per-side row to the sides still to do.
  const enterPlates = (i, di) => {
    const row = liveRow(i)
    if (!row) return
    const drop = di == null ? null : dropsOf(row)[di]
    openPlateEntry({ S, idx: entryIdx, i, cfg, row: drop || row,
      title: drop ? subSay(row, i, t('Drop {0}', di + 1), col1.hd) : inSet(row, i, col1.hd),
      write: (at, v) => {
        if (drop) return setDropField(at, di, 'w', v)
        const now = liveRow(at)
        if (perSide && isSideSet(now)) plateSides(now).forEach(side => setSide(at, side, 'w', v))
        else onField(at, 'w', v)
      },
      onSetup: () => barWeightSheet(entry.id, cfg) })
  }
  // Only a bar is named as one: a plate-loaded machine set to per side with its own weight is
  // not a "Bar 50 lb".
  const loadSummary = loadKind === 'none' ? t('Off')
    : loadKind === 'single' ? t('Single stack')
      : !usesBar(ex) ? t('Per side')
        : base > 0 ? t('Bar {0}', fmtWeight(base, S.unit)) : t('No bar')
  // The line under a set row (or a drop sub-row): shown on the first loaded row and whenever the
  // stack changes from the loaded row before it, so a run of equal weights shows its plates once.
  // What to strip and what to add rides along, except in the compact view.
  const loadLine = (key, i, di) => {
    if (!isOn(S, 'plates')) return null   // Settings → Modules: Plates and warm-ups off
    const at = loadSeq.findIndex(x => x.key === key)
    const L = at >= 0 ? loadSeq[at].load : null
    if (!L) return null
    let p = at - 1
    while (p >= 0 && !loadSeq[p].load) p--
    const prev = p >= 0 ? loadSeq[p].load : null
    if (prev && sameLoad(prev, L)) return null
    // "+" between plates: "45 + 5 per side" reads as a sum, a dot did not (Boris, 2026-09-13).
    // The first line names the bar it counts with (lib/plate-text.js).
    const text = plateText(L, { unit: S.unit, base, first: !prev, bar: usesBar(ex) })
    const d = prev && !dense ? plateDelta(prev.plates, L.plates) : null
    const moves = d ? [...d.strip.map(w => isoRun('−' + fmtPlate(w))), ...d.add.map(w => isoRun('+' + fmtPlate(w)))] : []
    return <button type="button" className="plateline" aria-haspopup="dialog" title={t('Enter by plates')} onClick={() => enterPlates(i, di)}>
      <Icon name="plate" />
      <span>{text}{L.missing > 0 && <> · <span className="short">{t('{0} short', isoRun(fmtPlate(L.missing) + ' ' + S.unit))}</span></>}</span>
      {moves.length > 0 && <span className="moves">{moves.join(' ')}</span>}
      <Icon name="chevronRight" />
    </button>
  }
  // Everything about this exercise that is not a set you are logging right now lives behind one
  // button. What used to be a row of buttons in the header, a chip under the bar, a strip of
  // three under the sets and four more below the card is a single list you open once a session.
  // Since v1.4.4 it leads with the handful you reach for at the gym (note, swap, warm-up, rest,
  // history) and folds the rest under one More row (MenuSheet's `more`): the exercise's
  // settings, the how-to, the order of the session and the progression toggle. Remove stays
  // last, on its own.
  // The exercise's own rest, or the default it falls back to (lib/supersetFlow.js restSecFor).
  const ownRest = ownExerciseRest(entry.target)
  const restSub = ownRest === 0 ? t('No timer') : ownRest ? fmtRest(ownRest) : t('Default ({0})', fmtRest(S.restSec))
  const backups = (entry.target?.subs || []).map(id => EXIDX[id]).filter(b => b && b.id !== entry.id)
  // Form videos are a module (Settings → Modules): off, nothing offers to film; filmed ones stay.
  const videosOn = isOn(S, 'videos')
  // Settings → Modules → Effort off: no cardio chip either (the set menu keeps its row).
  const effortOn = isOn(S, 'effort')
  const filmAt = videosOn ? filmTarget(entry) : -1
  const setTitle = (s, i) => isWarmupRow(s) ? t('Warm-up') : sideTagOf(s) ? t('Set {0} ({1})', setNumOf(s, i), sideTagOf(s)) : t('Set {0}', setNumOf(s, i))
  // A timed per-side hold is one set over two rows; its video sits on the first of them.
  const filmSet = i => {
    const at = setSpanAt(entry.sets, i)[0]
    filmSetSheet({ entry: entryIdx, set: at }, t('Film {0}', setTitle(entry.sets[at], at)))
  }
  const openMore = () => menuSheet({
    title: exerciseNameFor(ex),
    titleClass: exerciseNameClass(ex),
    sections: [
      { items: [
        { icon: 'note', label: entry.note ? t('Edit note') : t('Add note'), sub: entry.note || undefined, onClick: () => exerciseNoteSheet(entryIdx) },
        onSwap && { icon: 'swap', label: t('Swap exercise'), onClick: onSwap, disabled: busy },
        // The slot's planned backups (#649), one tap each: the machine is taken, the plan says what next.
        ...(onSwapBackup ? backupItems(entry, backups, onSwapBackup, busy) : []),
        // A saved workout being corrected: what its dumbbell weight meant (sheets.jsx weightMeansSheet).
        editing && mode === 'reps' && !bw && isBellEx(ex) && { icon: 'dumbbell', label: t('Weight means'), sub: weightMeansLabel(meaning), onClick: () => weightMeansSheet(entryIdx) },
        { icon: 'sunrise', label: t('Add warm-up set'), onClick: onAddWarmup },
        // Today's warm-ups as the routine's own from now on (#525, lib/warmup-ramp.js).
        onKeepWarmups && { icon: 'sunrise', label: t('Keep these warm-ups'), sub: t('Saved in the routine, scaled to your work weight'), onClick: onKeepWarmups },
        onRest && { icon: 'timer', label: t('Rest timer'), sub: restSub, onClick: onRest },
        { icon: 'history', label: t('History'), sub: last ? t('Last time') + ' ' + fmtDate(last.d) : undefined, onClick: () => exerciseHistorySheet(entry.id) },
        // The Coach on this exercise, for the rest of this workout (components/WorkoutCoachSheet.jsx).
        onAskCoach && { icon: 'sparkles', label: t('Ask the Coach'), sub: t('It hurts, it’s taken, no time, feeling great'), onClick: onAskCoach },
      ] },
      { more: [
        { title: t('Exercise'), items: [
          onProgressionSettings && { icon: 'slider', label: t('Exercise settings'), sub: guidance ? t(guidance.policyLabel) : t('Sets, reps, rest, progression'), onClick: onProgressionSettings },
          plateLoading && { icon: 'plate', label: t('Plate loading'), sub: loadSummary, onClick: () => barWeightSheet(entry.id, cfg) },
          { icon: 'info', label: t('How to do it'), onClick: () => exerciseDetailSheet(ex) },
          youtubeSearchUrl(ex) && { icon: 'play', label: t('Watch on YouTube'), sub: t('Opens a search for good form'), onClick: () => openExternal(youtubeSearchUrl(ex)) },
          routineUpdate && { icon: 'clipboard', label: t('Update routine'), sub: routineUpdate.sub, onClick: routineUpdate.run },
        ] },
        { title: t('Order and supersets'), items: [
          onPairPrev && { icon: 'link', label: t('Make superset with previous'), onClick: onPairPrev },
          onPairNext && { icon: 'link', label: t('Make superset with next'), onClick: onPairNext },
          onMoveUp && { icon: 'chevronUp', label: t('Move up'), onClick: onMoveUp, disabled: busy || !canMoveUp },
          onMoveDown && { icon: 'chevronDown', label: t('Move down'), onClick: onMoveDown, disabled: busy || !canMoveDown },
        ] },
        { title: t('This session'), items: [
          // Your own form video of the set about to be done (lib/set-videos.js filmTarget). Under
          // More here: the set's own menu has it on show, one tap from the set number.
          filmAt >= 0 && { icon: 'camera', label: t('Film a set'), sub: setTitle(entry.sets[filmAt], filmAt), onClick: () => filmSet(filmAt) },
          onNoProg && { icon: 'chartLineSlash', label: t('Don’t count for progression'), sub: t('This exercise, this session only'), on: entry.noProg === true, onClick: () => onNoProg(entry.noProg !== true) },
        ] },
      ] },
      { items: [
        onRemoveExercise && { icon: 'trash', label: t('Remove exercise'), onClick: onRemoveExercise, danger: true, disabled: busy },
      ] },
    ],
  })
  // The set number is the set's own menu: drop / burst / remove — three things that used to
  // sit as chips and an X on every single row.
  // A timed per-side exercise plans in L/R pairs (buildWorkSets, addSet below), so the two
  // halves of a pair read as one set number — "Set 1 — Left" then "Set 1 — Right" — rather than
  // counting every row and making the second half look like an extra set.
  const setNumOf = (s, i) => setNumberAt(entry.sets, i)
  const sideTagOf = s => s.side === 'L' ? t('Left') : s.side === 'R' ? t('Right') : null
  // What a screen reader calls a row (P4): "Set 2", "Set 2 (Left)", and "Warm-up 1" for a warm-up,
  // whose number starts over, so it no longer shares "Set 1" with the first work set. Every
  // control in the row carries it (inSet), since each row has the same steppers and fields:
  // "Set 2: Weight (kg)", "Set 2: Reps: Increase". `side` names one half of an L/R stack.
  const setSay = (s, i, side) => {
    const n = setNumOf(s, i), tag = side ? (side === 'L' ? t('Left') : t('Right')) : sideTagOf(s)
    if (isWarmupRow(s)) return tag ? t('Warm-up {0}', n) + ' (' + tag + ')' : t('Warm-up {0}', n)
    return tag ? t('Set {0} ({1})', n, tag) : t('Set {0}', n)
  }
  // With several exercises on screen (a superset, the list views) every one of them has a
  // "Set 1", so there the exercise comes last in the name: "Set 1: Reps, Barbell Curl".
  // The same exercise twice in one session (squats, then back-off squats at the end): its place
  // in the session goes with the name, "5. Squat", as the routine editor does it.
  const several = !!(compact || listed)
  const exSay = S.active.entries.filter(x => x.id === entry.id).length > 1 ? `${entryIdx + 1}. ${exerciseNameText(ex)}` : exerciseNameText(ex)
  const inEx = label => (several ? label + ', ' + said(exSay) : label)
  const inSet = (s, i, label, side) => inEx(nameIn(setSay(s, i, side), label))
  // A drop or a burst under a row: "Set 2: Drop 1: Reps".
  const subSay = (s, i, sub, label, side) => inSet(s, i, label ? nameIn(sub, label) : sub, side)
  const doneSay = (s, i, side) => {
    if (isWarmupRow(s)) return inSet(s, i, t('Done'), side)
    const tag = side ? (side === 'L' ? t('Left') : t('Right')) : sideTagOf(s)
    return inEx(tag ? t('Set {0} ({1}) done', setNumOf(s, i), tag) : t('Set {0} done', setNumOf(s, i)))
  }
  // What a set rests without a rest of its own, as the flow works it out (restSecFor,
  // warmupRestSecFor), so the set menu can name it.
  const setRestDefault = i => {
    const all = S.active?.entries || []
    const unit = supersetUnits(all).find(u => u.includes(entryIdx)) || [entryIdx]
    const work = restSecFor(all, unit, S.restSec, { idx: entryIdx, sec: pyramidRestFor(entry.target, entry.sets, i) })
    return warmupRestSecFor(entry, i, work, S.warmupRestSec)
  }
  const openSetRest = i => {
    const start = setSpanAt(entry.sets, i)[0]
    const own = ownSetRest(entry.sets[start])
    const dflt = t('Default ({0})', fmtRest(setRestDefault(start)))
    menuSheet({
      title: t('Rest after this set'),
      items: [
        { icon: 'timer', label: dflt, on: own == null, onClick: setRestAt(start, null) },
        { icon: 'pause', label: t('No timer'), on: own === 0, onClick: setRestAt(start, 0) },
        { icon: 'clock', label: t('Pick a time'), on: own > 0, onClick: () => {
          const save = sec => setRestAt(start, sec > 0 ? sec : 0)()
          durationSheet({ title: t('Rest after this set'), value: own > 0 ? own : setRestDefault(start), max: REST_MAX, off: t('No timer'), onDone: save })
        } },
      ],
    })
  }
  // The colour tags to pick from: each with its shape and name, the one on the set ticked.
  const tagSheet = (i, title) => {
    const cur = setTagOf(entry.sets[i])?.id || null
    menuSheet({
      title: t('Colour tag'), subtitle: title,
      sections: [{ items: [
        ...SET_TAGS.map(tag => ({ lead: <span className="settag big" style={{ '--tag': tag.color }}>{tag.shape}</span>, label: setTagName(tag.id), on: cur === tag.id, onClick: () => mutSet(i, row => withSetTag(row, tag.id)) })),
        cur && { icon: 'xmark', label: t('No tag'), onClick: () => mutSet(i, row => withSetTag(row, null)) },
      ].filter(Boolean) }],
    })
  }
  const openSetMenu = (s, i) => {
    const warm = isWarmupRow(s)
    const sideTag = sideTagOf(s)
    const ownRestHere = ownSetRest(entry.sets[setSpanAt(entry.sets, i)[0]])
    const spanStart = setSpanAt(entry.sets, i)[0]
    const video = setVideoOf(entry.sets[spanStart])
    const noteHere = setNoteOf(entry.sets[spanStart])
    const tagHere = setTagOf(entry.sets[spanStart])
    const tagItem = { icon: 'palette', label: t('Colour tag'), sub: tagHere ? `${tagHere.shape} ${setTagName(tagHere.id)}` : t('Your own code for this set'), onClick: () => tagSheet(spanStart, warm ? t('Warm-up') : t('Set {0}', setNumOf(s, i))) }
    menuSheet({
      title: warm ? t('Warm-up') : sideTag ? t('Set {0} ({1})', setNumOf(s, i), sideTag) : t('Set {0}', setNumOf(s, i)),
      subtitle: setLabel(entry.id, s, entry.target, speedUnit),
      // What you do to a set mid-workout comes first (failure, a drop or a burst on top, a copy);
      // the phase and the set's own rest are rarer and fold under More (v1.4.4). Remove stays last.
      sections: [
        { items: [
          // Taken to failure: a toggle with its check, like the menu's other on/off rows. It counts
          // as RIR 0 wherever effort is read, unless a rating was logged on the set. A timed
          // per-side pair is one set, so both halves get it.
          !warm && mode !== 'cardio' && { icon: 'gauge', label: t('Taken to failure'), sub: t('Nothing left in the tank'), on: isFailureSet(s), onClick: () => toggleFailureAt(i) },
          // Cardio's effort lives here, not in a column (the third one is the incline): RPE only,
          // whatever the profile logs, since reps in reserve mean nothing on a treadmill. Stored as
          // `rpe` on the set, which the fatigue model already reads (recovery.js via rirOf). A timed
          // hold gets the same row (Discord, "RIR/RPE for timed holds?"): no reps to count down
          // from, but how hard 60 s of plank felt is worth logging.
          !warm && (cardio || mode === 'time') && { icon: 'gauge', label: t('How hard it felt'), sub: s.rpe != null ? t(EFFORT.rpe.hd) + ' ' + fmtNum(s.rpe) : t('Not rated yet'), onClick: () => effortPickerSheet('rpe', s.rpe ?? null, nv => onField(i, 'rpe', nv), { cardio: true }) },
          !warm && mode === 'reps' && !isRestPauseSet(s) && { icon: 'arrowDown', label: t('Drop set'), sub: t('+ Drop'), onClick: () => addDropRow(i) },
          !warm && mode === 'reps' && !isDropSet(s) && (isClusterSet(s)
            ? { icon: 'bolt', label: t('One more mini-set'), sub: t('+ Mini-set'), onClick: () => addBurstRow(i) }
            : { icon: 'bolt', label: t('Rest-pause burst'), sub: t('+ Burst'), onClick: () => addBurstRow(i) }),
          onCopySetAt && { icon: 'copy', label: t('Copy this set'), onClick: () => onCopySetAt(i) },
          // Your own form video (v1.4.4). Up here rather than under More: it is filmed while the
          // set happens, one tap from the number; once there is one, the same row plays it.
          !videosOn ? null : video
            ? { icon: 'play', label: t('Watch your video'), sub: video.dur != null ? fmtClip(video.dur) : undefined, onClick: () => setVideoAt(spanStart) }
            : { icon: 'camera', label: t('Film this set'), sub: t('Check your form later'), onClick: () => filmSet(i) },
          // A word about this one set (lib/set-notes.js), kept with the workout.
          { icon: 'note', label: noteHere ? t('Edit note') : t('Note'), sub: noteHere || t('A word about this set'), onClick: () => setNoteSheet(entryIdx, spanStart, warm ? t('Warm-up') : t('Set {0}', setNumOf(s, i))) },
          // A colour of your own for this set (lib/set-tags.js): up here once the set has one, under
          // More until then, so the menu stays as it was for everyone who never uses it.
          tagHere && tagItem,
        ] },
        { more: [{ items: [
          // The plate line's sheet, for a set without one: no weight yet, or the same as the set above.
          plateLoading && canEnterPlates(S, cfg, s) && { icon: 'plate', label: t('Enter by plates'), onClick: () => enterPlates(i) },
          // A warm-up logged as a work set (or the other way round) changes phase here. Reps sets
          // only, the kind a warm-up is added as; one work set always stays. A per-side set keeps
          // its two sides either way (#575), so it goes back and forth like any other.
          !warm && mode === 'reps' && canBeWarmup(s) && entry.sets.some((x, j) => j !== i && !isWarmupRow(x)) && { icon: 'sunrise', label: t('Make it a warm-up set'), onClick: () => setPhaseAt(i, true) },
          warm && mode === 'reps' && { icon: 'dumbbell', label: t('Count it as a working set'), onClick: () => setPhaseAt(i, false) },
          // Just this set's tempo, this session (#572): a slow first set, a paused one at the end.
          !warm && mode === 'reps' && { icon: 'stopwatch', label: t('Tempo'), sub: tempoOf(entry.target, entry.sets[spanStart]) || t('None'), onClick: () => tempoSheet({
            title: t('Tempo for this set'), value: tempoOf(entry.target, entry.sets[spanStart]),
            clearLabel: normalizeTempo(entry.target?.tempo) ? t('Like the exercise ({0})', normalizeTempo(entry.target.tempo)) : t('No tempo'),
            onDone: v => setTempoAt(spanStart, v),
          }) },
          // Just this set's rest, this session (#609): a long one before the top set, none after a light one.
          !editing && { icon: 'timer', label: t('Rest after this set'), sub: ownRestHere == null ? t('Default ({0})', fmtRest(setRestDefault(i))) : ownRestHere === 0 ? t('No timer') : fmtRest(ownRestHere), onClick: () => openSetRest(i) },
          !tagHere && tagItem,
        ] }] },
        { items: [
          { icon: 'trash', label: t('Remove this set'), danger: true, disabled: !editing && entry.sets.length <= setSpanAt(entry.sets, i)[1], onClick: () => onRemoveSetAt(i) },
        ] },
      ],
    })
  }
  // The effort cell is a single button, not a stepper: it shows the rating in the profile's
  // scale, tinted by how close to failure it was, and opens the picker on tap — to set a
  // rating or change one. rirOf-via-effortColor keeps the colour identical whether the value
  // is logged as RIR or RPE. With the +/- buttons switched off (Workout controls) a logged
  // rating is just the tinted value, which still opens the picker.
  // Rate warm-ups too off (#1374): a warm-up row keeps an empty, hidden slot so its weight and
  // reps stay in line with the work sets. A rating it already has stays stored, just not drawn.
  const effortGap = s => (isWarmupRow(s) && !warmupEffortOn(S) ? <span className="effcell effgap" aria-hidden="true" /> : null)
  const effortCell = (s, i, col) => {
    const gap = effortGap(s)
    if (gap) return gap
    const v = s[col.f] ?? null
    const rir = col.eff === 'rpe' ? (v == null ? null : 10 - v) : v
    const color = effortColor(rir)
    // Logging an effort concludes the set (issue #64): once you rate how a set felt, it is done —
    // so picking a value also ticks the set and starts the rest timer, sparing the redundant
    // second confirmation. Clearing a rating (null) never un-ticks: ending a set stays a manual
    // undo via the checkmark. Reads `done` live from the store, since a superset re-render can
    // stale the closure's `s`, and only ticks a set that is not already done.
    const pickEffort = nv => {
      onField(i, col.f, nv)
      if (nv == null) return
      const fresh = useStore.getState().S.active?.entries[entryIdx]?.sets[i]
      if (fresh && !fresh.done) onToggle(i)
    }
    const open = () => effortPickerSheet(col.eff, v, pickEffort)
    if (v == null) return (
      <button className="effcell is-empty" aria-label={inSet(s, i, col.hd)} onClick={open}>{col.hd}</button>
    )
    const step = dir => onField(i, col.f, stepEffort(col.eff, v, dir))
    return (
      <div className={'stp effcell-stp' + (wc.steppers ? '' : ' plain')}
        style={color ? { color, borderColor: color, background: `color-mix(in srgb, ${color} 20%, var(--surface-2))` } : undefined}>
        {wc.steppers && <button aria-label={inSet(s, i, nameIn(col.hd, t('Decrease')))} onClick={() => step(-1)}><Icon name="minus" /></button>}
        <button className="val" aria-label={inSet(s, i, col.hd)} onClick={open}>{fmtNum(v)}</button>
        {wc.steppers && <button aria-label={inSet(s, i, nameIn(col.hd, t('Increase')))} onClick={() => step(1)}><Icon name="plus" /></button>}
      </div>
    )
  }
  // Per-side versions of the weight/reps stepper and the effort picker. Same markup and stepping
  // rules as the row-level `cell`/`effortCell`, but bound to one side of a unilateral row and
  // routed through setSide so the aggregate stays correct. Reads the live side value from the
  // store for the same stale-closure reason `bump` does.
  const sideBump = (i, side, col, dir) => {
    const fresh = liveRow(i)?.sides?.[side]
    const cur = fresh ? fresh[col.f] : 0
    if (col.f === 'w') return setSide(i, side, col.f, stepLoad(cur, col.step, dir))
    // Reps step by one per side: repCol's step of two keeps the *combined* total evenly
    // splittable, but here each side is logged directly, so one tap is one rep.
    const step = col.f === 'r' ? 1 : col.step
    setSide(i, side, col.f, Math.max(0, Math.round(((cur || 0) + dir * step) * 100) / 100))
  }
  const sideCell = (s, sd, i, side, col, cls) => (
    <div className={'stp ' + cls + (wc.steppers ? '' : ' plain')} role="group" aria-label={inSet(s, i, col.hd, side)}>
      {wc.steppers && <button aria-label={inSet(s, i, nameIn(col.hd, t('Decrease')), side)} onClick={() => sideBump(i, side, col, -1)}><Icon name="minus" /></button>}
      <span className="val">{wheeled(col)
        ? <TapNumber value={sd[col.f]} step={col.step} aria-label={inSet(s, i, col.hd, side)}
          onOpen={() => openWheel(i, col, inSet(s, i, col.hd, side), (liveRow(i)?.sides?.[side] || sd)[col.f], (at, v) => setSide(at, side, col.f, v), col.f === 'r' ? 1 : 0)} />
        : <NumberField decimal={col.dec} value={sd[col.f] ?? ''} aria-label={inSet(s, i, col.hd, side)}
          onChange={v => setSide(i, side, col.f, v)} />}</span>
      {wc.steppers && <button aria-label={inSet(s, i, nameIn(col.hd, t('Increase')), side)} onClick={() => sideBump(i, side, col, 1)}><Icon name="plus" /></button>}
    </div>
  )
  const sideEffortCell = (s, sd, i, side, col) => {
    const gap = effortGap(s)
    if (gap) return gap
    const v = sd[col.f] ?? null
    const rir = col.eff === 'rpe' ? (v == null ? null : 10 - v) : v
    const color = effortColor(rir)
    const open = () => effortPickerSheet(col.eff, v, nv => {
      setSide(i, side, col.f, nv)
      const fresh = useStore.getState().S.active?.entries[entryIdx]?.sets[i]?.sides?.[side]
      if (nv != null && fresh && !fresh.done) onToggleSide(i, side)
    })
    if (v == null) return <button className="effcell is-empty" aria-label={inSet(s, i, col.hd, side)} onClick={open}>{col.hd}</button>
    const step = dir => setSide(i, side, col.f, stepEffort(col.eff, v, dir))
    return (
      <div className={'stp effcell-stp' + (wc.steppers ? '' : ' plain')}
        style={color ? { color, borderColor: color, background: `color-mix(in srgb, ${color} 20%, var(--surface-2))` } : undefined}>
        {wc.steppers && <button aria-label={inSet(s, i, nameIn(col.hd, t('Decrease')), side)} onClick={() => step(-1)}><Icon name="minus" /></button>}
        <button className="val" aria-label={inSet(s, i, col.hd, side)} onClick={open}>{fmtNum(v)}</button>
        {wc.steppers && <button aria-label={inSet(s, i, nameIn(col.hd, t('Increase')), side)} onClick={() => step(1)}><Icon name="plus" /></button>}
      </div>
    )
  }
  // One side's row: the L or R badge, then the same weight/reps/effort controls as a straight
  // row but bound to that side, and the side's own done tick.
  const sideRow = (s, i, side, col1, col2, col3) => {
    const sd = (s.sides && s.sides[side]) || { w: 0, r: 0, done: false }
    return <div className={'setrow side' + (sd.done ? ' done' : '') + (col3 ? ' eff3' : '')}>
      <span className={'sidetag' + (longSides() ? ' long' : '')} aria-hidden="true"><span>{side === 'L' ? t('L') : t('R')}</span></span>
      {sideCell(s, sd, i, side, col1, 'w')}
      {col2 && sideCell(s, sd, i, side, col2, 'r')}
      {col3 && sideEffortCell(s, sd, i, side, col3)}
      <Check checked={sd.done} label={doneSay(s, i, side)} onChange={() => onToggleSide(i, side)} />
    </div>
  }
  // A side's own drop-set/rest-pause sub-rows (issue #60): the intensifier is logged per limb, so
  // the drops and bursts hang under that side's row, each editable, exactly like a straight set's
  // do under its row. Reads the side object, not the aggregate.
  const sideExtras = (s, i, side) => {
    const sd = (s.sides && s.sides[side]) || {}
    return <>
      {dropsOf(sd).map((d, di) => (
        <div className={'subrow' + (sd.done ? ' done' : '')} key={'d' + di}>
          <span className="subn">{t('Drop {0}', di + 1)}</span>
          {miniStepper(d.w, loadStep, true, v => setDropField(i, di, 'w', v, side), true, x => subSay(s, i, t('Drop {0}', di + 1), nameIn(col1.hd, x), side), i, (at, v) => setDropField(at, di, 'w', v, side))}
          {miniStepper(d.r, 1, false, v => setDropField(i, di, 'r', v, side), false, x => subSay(s, i, t('Drop {0}', di + 1), nameIn(col2?.hd, x), side), i, (at, v) => setDropField(at, di, 'r', v, side))}
          <button className="iconbtn" aria-label={subSay(s, i, t('Drop {0}', di + 1), t('Remove'), side)} onClick={() => removeDrop(i, di)}><Icon name="xmark" /></button>
        </div>
      ))}
      {firstPart(s, i, sd, side)}
      {clustersOf(sd).map((c, ci) => (
        <div className={'subrow' + (sd.done ? ' done' : '')} key={'c' + ci}>
          <span className="subn">{isClusterSet(s) ? t('Mini-set {0}', ci + 1) : t('Burst {0}', ci + 1)}</span>
          {miniStepper(c.r, 1, false, v => setClusterField(i, ci, v, side), false, x => subSay(s, i, isClusterSet(s) ? t('Mini-set {0}', ci + 1) : t('Burst {0}', ci + 1), nameIn(col2?.hd, x), side), i, (at, v) => setClusterField(at, ci, v, side))}
          <span className="dim small">{c.restSec}s</span>
          <button className="iconbtn" aria-label={subSay(s, i, isClusterSet(s) ? t('Mini-set {0}', ci + 1) : t('Burst {0}', ci + 1), t('Remove'), side)} onClick={() => removeCluster(i, ci)}><Icon name="xmark" /></button>
        </div>
      ))}
    </>
  }
  // A smaller stepper for a drop's weight/reps or a burst's reps — editing what the plan (or a
  // live "+ Drop"/"+ Burst" tap) already put on the row, not typing into a fresh field.
  // `say(what)` names it for a screen reader: say() is "Set 2: Drop 1: Reps", say('Decrease')
  // "Set 2: Drop 1: Reps: Decrease", with the exercise after it where several are on screen (P4).
  // `at` is the set row it belongs to and `write(row, v)` its write, for the number wheel.
  const miniStepper = (value, step, dec, onChange, snapWeightStep = false, say = x => x, at = -1, write = null) => (
    <div className="stp mini" role="group" aria-label={say() || undefined}>
      <button aria-label={say(t('Decrease'))} onClick={() => onChange(snapWeightStep ? stepLoad(value, step, -1) : Math.max(0, Math.round(((value || 0) - step) * 100) / 100))}><Icon name="minus" /></button>
      <span className="val">{wheel && write
        ? <TapNumber value={value} step={step} aria-label={say() || undefined}
          onOpen={() => openWheel(at, { f: snapWeightStep ? 'w' : 'r', step, dec }, say(), value, write)} />
        : <NumberField decimal={dec} value={value ?? ''} onChange={onChange} aria-label={say() || undefined} />}</span>
      <button aria-label={say(t('Increase'))} onClick={() => onChange(snapWeightStep ? stepLoad(value, step, 1) : Math.max(0, Math.round(((value || 0) + step) * 100) / 100))}><Icon name="plus" /></button>
    </div>
  )
  // A rest-pause row's Reps is the total, bursts included, which read as the reps before the first
  // short rest (#2129). So the first part has a line of its own above the bursts, counted from the
  // total and editable like them, and says what the number above it is.
  const firstPart = (s, i, row, side) => {
    const parts = restPauseParts(isClusterSet(s) ? null : row)
    if (!parts) return null
    const put = (at, v) => {
      const now = liveRow(at)
      const total = Math.max(0, Number(v) || 0) + (restPauseParts(side ? now?.sides?.[side] : now)?.bursts || 0)
      if (side) setSide(at, side, 'r', total); else onField(at, 'r', total)
    }
    return <>
      <div className={'subrow rp-first' + (row.done ? ' done' : '')}>
        <span className="subn">{t('First part')}</span>
        {miniStepper(parts.first, 1, false, v => put(i, v), false, x => subSay(s, i, t('First part'), nameIn(col2?.hd, x), side), i, put)}
        <span className="dim small rp-total">{t('Total {0}', parts.total)}</span>
      </div>
      {parts.short
        ? <div className="rp-note warn" role="status">{t('The bursts alone make {0}. Reps is the total, so count the first part in too.', parts.bursts)}</div>
        : i === firstBurstAt && side !== 'R' && <div className="rp-note">{t('Reps is the total: the first part plus every burst.')}</div>}
    </>
  }
  // Where the one-tap + Burst sits with the set shortcuts off (#2071): under the rest-pause set you
  // are on, or the last one once they are all ticked.
  const burstSets = mode === 'reps' ? entry.sets.flatMap((x, j) => (isRestPauseSet(x) && !isWarmupRow(x) ? [j] : [])) : []
  const burstAt = burstSets.find(j => !entry.sets[j].done) ?? burstSets.at(-1) ?? -1
  const firstBurstAt = burstSets.find(j => !isClusterSet(entry.sets[j])) ?? -1
  const burstChip = (s, i) => <button className="chip add" aria-label={inSet(s, i, isClusterSet(s) ? t('+ Mini-set') : t('+ Burst'))} onClick={() => addBurstRow(i)}><Icon name="bolt" />{isClusterSet(s) ? t('+ Mini-set') : t('+ Burst')}</button>
  // A plain set row (anything but a reps L/R stack). Its own function since a timed per-side
  // hold draws two of them, L then R, inside one swipe so the pair slides as the one set it is.
  // A set taken to failure wears a small "F" on its number, the button every row's menu opens
  // from. The button's own label speaks for it, so a screen reader hears it with the set number.
  const failMark = s => isFailureSet(s) ? <span className="failmark" aria-hidden="true">{t('F')}</span> : null
  // The set's colour tag: its shape in its colour, beside the number; said with the number.
  const tagMark = s => { const tag = setTagOf(s); return tag ? <span className="settag" style={{ '--tag': tag.color }} aria-hidden="true">{tag.shape}</span> : null }
  const failSay = (s, label) => { const tag = setTagOf(s); const l = isFailureSet(s) ? label + ', ' + t('Taken to failure') : label; return tag ? l + ', ' + setTagName(tag.id) : l }
  const plainRow = (s, i) => (
    <div ref={el => onSetRowRef?.(i, el)} data-tour="set" className={'setrow' + (s.done ? ' done' : '') + (col3 ? ' eff3' : '') + (timed ? ' timed' : '') + (!col3 && eff ? ' effort-on' : '')}>
      <button type="button" className="n" aria-label={inEx(trendSay(i, failSay(s, setSay(s, i))))} aria-describedby={optsId} title={t('More options')} onClick={() => openSetMenu(s, i)}>{setNumOf(s, i)}{failMark(s)}{tagMark(s)}{trendMark(i)}</button>
      {/* Both words sit in the pill's one grid cell (::before/::after, hidden), so Left and
          Right are as wide as the longer of the two in every language and the inputs
          after them line up (#322). */}
      {sideTagOf(s) && <span className={'tag acc nocap sidepill' + (longSides() ? ' long' : '')} data-l={t('Left')} data-r={t('Right')}><span className="full">{sideTagOf(s)}</span><span className="short" aria-hidden="true">{s.side === 'L' ? t('L') : t('R')}</span></span>}
      {cell(s, i, col1, 'w')}
      {col2 && cell(s, i, col2, col2.dec ? 'r dec' : 'r')}
      {col3 && (col3.eff ? effortCell(s, i, col3) : cell(s, i, col3, 'r inc'))}
      {/* A timed set is started, not typed: the timer counts the hold down and checks the
          set off itself. The checkbox stays for anyone who timed it on their own watch. */}
      {timed && !editing && <button className="setgo" aria-label={inSet(s, i, t('Start set'))} disabled={s.done || !!working}
        onClick={() => onStartTimed(i)}><Icon name="play" /></button>}
      <Check checked={s.done} tour="tick" label={doneSay(s, i)} onChange={() => onToggle(i)} />
    </div>
  )
  // Swipe on sets (v1.3.11, Settings → Workout): a set row swiped toward the start of the line is
  // removed with an Undo, toward the end copied below itself. Off, the row is the plain row it
  // was, and the Cards swipe works from it again. The row closes whenever its exercise's rows
  // change, the row is ticked, or a rest or hold starts: rows are keyed by index, so an open row
  // could otherwise end up showing another set.
  const swipeOn = !!(wc.swipeSets && onCopySetAt && onRemoveSetAt)
  const dismissHint = () => { if (useUI.getState().swipeHint) setUI({ swipeHint: null }) }
  const swipeRow = (s, i, row) => {
    if (!swipeOn) return row
    // A timed per-side pair comes here once, at its L row, and stands for both rows.
    const [from, count] = setSpanAt(entry.sets, i)
    const mine = j => j != null && j >= from && j < from + count
    return <SwipeRow canDelete={editing || entry.sets.length > count}
      deleteName={inSet(s, i, t('Delete'))} copyName={inSet(s, i, t('Copy set'))}
      onDelete={() => onRemoveSetAt(i)} onCopy={() => onCopySetAt(i)}
      onBlocked={() => useUI.getState().toast(t('Keep at least one set, champ'))}
      onStart={dismissHint}
      closeKey={[entry.sets.length, s.done ? 1 : 0, count === 2 && entry.sets[from + 1]?.done ? 1 : 0, s.sides?.L?.done ? 1 : 0, s.sides?.R?.done ? 1 : 0, restEnds || 0, working?.endsAt || 0, S.active.cur].join('|')}
      flash={setFlash && mine(setFlash.i) ? setFlash.id : 0}
      peek={swipeHint && mine(swipeHint.i) ? swipeHint.id : 0}>
      {row}
    </SwipeRow>
  }
  // Two boxes, stacked on a phone and side by side where the screen is wide (lib/workout-wide.js).
  return <div className="exb">
    <div className="exb-info">
    {/* Animations set to Small: a thumbnail beside the name instead of a strip above it, so the
        first set is on screen without scrolling; a tap brings the full animation back. */}
    {!dense && !thumb && <Media ex={ex} notes={entry.target?.notes} key={entry.id} compact={compact} minimizable sayAs={exSay} />}
    <div className="row between exhd" style={{ marginBottom: 8 }}>
      {thumb && <WorkoutThumb ex={ex} dense={dense} sayAs={exSay} onExpand={dense ? () => exerciseDetailSheet(ex) : () => update(s => { s.gifSize = 'full' })} />}
      <div style={{ flex: 1, minWidth: 0, fontSize: (compact || dense) ? 'var(--fs-body)' : 'min(var(--fs-title3), var(--exname-max, 99px))', fontWeight: 600, letterSpacing: '-.02em', lineHeight: 1.2, overflowWrap: 'anywhere' }} className={exerciseNameClass(ex)}>{exerciseNameFor(ex)}</div>
      <div className="row" style={{ gap: 2, flex: 'none' }}>
        {entry.note && <button className="iconbtn" aria-label={inEx(t('Note'))} title={t('Note')} style={{ color: 'var(--acc-ink)' }}
          onClick={() => exerciseNoteSheet(entryIdx)}><Icon name="note" /></button>}
        <button className="iconbtn" aria-label={inEx(t('More options'))} title={t('More options')} onClick={openMore}><Icon name="more" /></button>
      </div>
    </div>
    {/* Kept out of progression: by hand for this session (the ⋯ menu, with its undo right here),
        or by a deload or rehab routine, which owns that choice and offers no undo. On in every
        view, compact included: it changes what the next session is built from. */}
    {entry.noProg === true && <div className="noprog">
      <Icon name="chartLineSlash" /><span>{t('Not counted for progression')}</span>
      {onNoProg && <button type="button" className="chip" onClick={() => onNoProg(false)}>{t('Undo')}</button>}
    </div>}
    {/* compact view keeps the plan line: it is what the rows are measured against */}
    {dense && planLine && <div style={{ marginBottom: 4 }}>{planLine}</div>}
    {wc.pairButtons && !compact && !dense && (onPairPrev || onPairNext) && <div className="row" style={{ gap: 6, flexWrap: 'wrap', marginBottom: 8 }}>
      {onPairPrev && <Button size="xs" variant="tinted" icon="link" title={t('Make superset with previous')} aria-label={several ? inEx(t('Make superset with previous')) : undefined} onClick={onPairPrev}>{t('Make superset with previous')}</Button>}
      {onPairNext && <Button size="xs" variant="tinted" icon="link" title={t('Make superset with next')} aria-label={several ? inEx(t('Make superset with next')) : undefined} onClick={onPairNext}>{t('Make superset with next')}</Button>}
    </div>}
    {/* compact view drops everything from here to the sets card — it is all still on the ⋯ menu
        (note, details, history, bar weight, progression) or is display-only (tags, "last time"). */}
    {!dense && <>
    <div className="row" style={{ gap: 6, flexWrap: 'wrap', marginBottom: 8, alignItems: 'center' }}>
      {/* The plan is the quiet first item of the tag row, so plan and pills share one wrapping line. */}
      {planLine}
      {cardio && <span className="tag acc"><Icon name="figureRun" />{t('Cardio')}</span>}
      {/* A unilateral exercise is logged per side directly (the L/R rows below for reps, a
          "Left"/"Right" tag on each doubled row for a timed hold), so the old "{n} per side"
          chip — which halved the combined total for display — is gone: the split is no longer
          derived, it is what you enter. The tag only flags that this is per-side. */}
      {!cardio && isPerSide(cfg) && <span className="tag acc nocap"><Icon name="sides" />{t('Per side')}</span>}
      {/* Tempo (#572): the next set's, which is the exercise's unless that set has its own. */}
      {tempoNow && <TempoTag tempo={tempoNow} onClick={openTempoGuide} />}
      {holdNow > 0 && <RepHoldTag hold={holdNow} onClick={openHoldGuide} />}
      {(ex.tg || ex.bp) && <span className="tag">{capFirst(t(MUSCLE_NAME[ex.tg] || ex.tg || ex.bp))}</span>}
      {ex.eq && <span className="tag">{capFirst(t(ex.eq))}</span>}
      {best > 0 && <span className="tag nocap">{t('Best:')} {fmtWeight(best, S.unit)}</span>}
      {splitTag && <span className="tag nocap"><Icon name="mapPin" />{splitTag}</span>}
      {onSwapBackup && !editing && <SwapChip entry={entry} backups={backups} busy={busy} onSwap={onSwapBackup} say={several ? inEx : undefined} />}
    </div>
    {/* Three notes can apply to one exercise and they are not interchangeable, so each keeps its
        own line and its own icon: the plan's instruction (cfg.note, from the routine), the
        standing fact about the movement (exNotes), and the message you pinned to yourself last
        session. Today's own note is edited through the button in the header and shown last. */}
    {cfg.note && <div className="exnote" dir="auto">{cfg.note}</div>}
    {standingNote && <div className="exnote" dir="auto"><Icon name="info" style={{ fontSize: 'var(--fs-footnote)', marginInlineEnd: 5, verticalAlign: '-2px' }} />{standingNote}</div>}
    {gymNote && <div className="exnote gym-pin" dir="auto" title={t('Pinned at {0}', gymNote.gym.name || t('My gym'))}><Icon name="mapPin" style={{ fontSize: 'var(--fs-footnote)', marginInlineEnd: 5, verticalAlign: '-2px' }} />{gymNote.text}</div>}
    {pinnedNote && <div className="exnote" style={{ color: 'var(--yellow)' }}>
      <Icon name="pin" style={{ fontSize: 'var(--fs-footnote)', marginInlineEnd: 5, verticalAlign: '-2px' }} />
      {t('From {0}:', fmtDate(pinnedNote.d, true))} <bdi>{pinnedNote.note}</bdi>
    </div>}
    {entry.note && <div className="exnote" dir="auto">{entry.note}</div>}
    {/* Rows set for this one workout by a coach or planner (#972, lib/session-targets.js). */}
    {entry.sessionTarget && <div className="exnote" style={{ display: 'flex', gap: 6, alignItems: 'baseline' }}><Icon name="calendar" style={{ fontSize: 'var(--fs-footnote)', flex: 'none', transform: 'translateY(1px)' }} />
      <span>{entry.sessionTarget.by ? t('Today’s rows come from {0}. Your routine stays as it is.', entry.sessionTarget.by) : t('Today’s rows were planned for this day. Your routine stays as it is.')}</span></div>}
    {refLine}
    {firstWeight && !S.active.backfill ? <FirstWeightLine S={S} id={entry.id} /> : guidance && onProgressionSettings && <button type="button" className={'progline' + (plan.kind === 'deload' ? ' warn' : '')}
      aria-label={inEx(t('Open exercise settings'))} onClick={onProgressionSettings}>
      <Icon name={plan.kind === 'up' ? 'arrowUp' : plan.kind === 'deload' || plan.prog?.deload ? 'arrowDown' : plan.kind === 'programme' ? 'calendar' : 'lightbulb'} />
      <span>{!guidance.named && <><strong>{t(guidance.policyLabel)}</strong> · </>}{t(...guidance.why)}{guidance.prog?.rpe != null && <> · {t('aim for {0}', (r => `${r.k} ${fmtNum(r.v)}`)(rpeAs(guidance.prog.rpe, effortOf(S))))}</>}</span>
    </button>}
    {/* The skill ladder (lib/ladders.js): the next rung, and one tap to put it in the routine. */}
    {plan?.kind === 'ladder' && plan.next && EXIDX[plan.next] && <LadderNext entry={entry} next={plan.next} />}
    </>}
    </div>
    <div className="card exb-sets">
      {/* the header carries the same eff3/timed sizing as the rows, or the labels drift off their
          columns; over L/R rows it also has to skip the side badge that sits in front of the weight cell */}
      <div className={'sethead' + (col3 ? ' eff3' : '') + (timed ? ' timed' : '') + (perSide ? ' per-side' : '') + (wc.steppers ? '' : ' plain')}><span className="n-sp" /><span className="w-sp">{col1.hd}</span>{col2 && <span className={col2.dec ? 'r-sp dec' : 'r-sp'}>{cardio && !editing
        ? <button type="button" className="hd-swap" onClick={switchCardioBy} aria-haspopup="dialog" aria-label={t('Log by') + ': ' + col2.hd}
          title={t('Log by')}>{col2.hd}<Icon name="swap" /></button>
        : col2.hd}</span>}{col3 && <span className={col3.eff ? 'eff-sp' : 'r-sp inc-sp'}>{col3.hd}</span>}{timed && <span className="ck-sp" />}<span className="ck-sp" /></div>
      <span id={optsId} className="vh">{t('Options: copy, remove')}</span>
      {entry.sets.map((s, i) => {
        const warm = isWarmupRow(s)
        const warmBefore = i > 0 && isWarmupRow(entry.sets[i - 1])
        const isFirstWarmup = warm && !warmBefore
        // Numbering restarts per phase: with two warm-ups the first work set reads 1, not 3.
        const phaseNum = entry.sets.slice(0, i + 1).filter(x => isWarmupRow(x) === warm).length
        // A timed per-side hold is an L row and an R row that delete and copy as one set, so they
        // also swipe as one: the L row's turn draws both, the R row's draws neither.
        const [spanStart, spanCount] = setSpanAt(entry.sets, i)
        const pairHead = spanCount === 2 && spanStart === i
        const pairTail = spanCount === 2 && spanStart !== i
        return <div key={i}>
          {isFirstWarmup && <div className="setph">{t('Warm-up')}</div>}
          {!warm && warmBefore && <div className="setsep" />}
          {/* A pyramid's Max set: the reps are what you managed, not a number to hit. */}
          {/* With the record to beat at this set's weight or heavier, from before this session. */}
          {!warm && s.max && <div className="setph">{t('Max: as many reps as you can')}{(() => {
            const rec = maxRecordAt(H.workouts, entry.id, s.w)
            if (!rec) return null
            return ' · ' + (rec.w > 0 ? tn('Record: {0} rep at {1}', 'Record: {0} reps at {1}', rec.r, fmtWeight(rec.w, S.unit)) : tn('Record: {0} rep', 'Record: {0} reps', rec.r))
          })()}</div>}
          {!pairTail && swipeRow(s, i, perSide && isSideSet(s) ? (
            // Unilateral set: the number sits beside a two-row L/R stack, each side logged and
            // ticked on its own (issue #60). Warm-ups split the same way as the work sets they
            // ramp toward, so a warm-up side set shows L/R too (#388).
            <div ref={el => onSetRowRef?.(i, el)} className={'setrow-side' + (s.done ? ' done' : '')}>
              <button type="button" className="n" aria-label={inEx(trendSay(i, failSay(s, warm ? t('Warm-up {0}', phaseNum) : t('Set {0}', phaseNum))))} aria-describedby={optsId} title={t('More options')} onClick={() => openSetMenu(s, i)}>{phaseNum}{failMark(s)}{tagMark(s)}{trendMark(i)}</button>
              <div className="side-rows">
                {sideRow(s, i, 'L', col1, col2, col3)}
                {sideExtras(s, i, 'L')}
                {sideRow(s, i, 'R', col1, col2, col3)}
                {sideExtras(s, i, 'R')}
              </div>
            </div>
          ) : pairHead ? <>{plainRow(s, i)}{plainRow(entry.sets[i + 1], i + 1)}</> : plainRow(s, i))}
          {/* A sprint's split per 500 m, as the rowing monitor shows it (lib/sprint.js). */}
          {!pairTail && sprint && !isWarmupRow(s) && split500(distanceKmOf(s), s.min) != null && <div className="sprint-split small dim">
            {t('{0} /500 m', fmtSprintTime(split500(distanceKmOf(s), s.min)))}</div>}
          {/* Cardio's "how hard it felt", on the row instead of only in the set menu (Q5). Its own
              line under the inputs, so a narrow phone keeps all three columns. */}
          {!pairTail && cardio && effortOn && !isWarmupRow(s) && <div className="cardio-eff-line">
            <CardioEffortChip value={s.rpe ?? null} onOpen={() => effortPickerSheet('rpe', s.rpe ?? null, nv => onField(i, 'rpe', nv), { cardio: true })} />
          </div>}
          {swipeHint && swipeHint.i === i && swipeOn && <div className="swhint">
            <button type="button" onClick={() => setUI({ swipeHint: null })}>
              <Icon name="swap" /><span>{t('Psst: swipe a set. Left deletes, right copies.')}</span><Icon name="xmark" />
            </button>
          </div>}
          {noWeight?.i === i && <NoWeightLine side={noWeight.side} say={inSet(s, i, t('No weight yet. Tap to add it.'), noWeight.side)} />}
          {loadLine(String(i), i)}
          {/* The bands this set is done with (lib/bands.js, Reddit): "15 × Red + Yellow". */}
          {/* Per-side sets too (TestFlight 11-08): one band choice for the pair, both sides use it. */}
          {!pairTail && bandsHere && <BandChips value={setBandsOf(s)} label={t('Bands for set {0}', setNumOf(s, i))}
            onToggle={id => mutSet(i, row => toggleSetBand(row, id))} />}
          {/* The trophy a set earned, and how close the next one is (lib/set-records.js), under its plates. */}
          {!pairTail && recordLine(i)}
          {/* The set's own note (lib/set-notes.js): a quiet line under the row, a tap edits it. */}
          {!pairTail && setNoteOf(s) && <button type="button" className="setnote-line" aria-label={t('Edit note') + ': ' + setNoteOf(s)}
            onClick={() => setNoteSheet(entryIdx, i, isWarmupRow(s) ? t('Warm-up') : t('Set {0}', setNumOf(s, i)))}>
            <Icon name="note" /><span>{setNoteOf(s)}</span>
          </button>}
          {/* The set's own form video: a badge, and the player right under the row on a tap. */}
          {!pairTail && setVideoOf(s) && <>
            {videosOn && <SetVideoBadge m={setVideoOf(s)} open={videoAt === i} onToggle={() => setVideoAt(videoAt === i ? null : i)} />}
            {videosOn && videoAt === i && <ActiveSetVideo m={setVideoOf(s)} at={{ entry: entryIdx, set: i }} label={setTitle(s, i)} refilmTitle={t('Film {0}', setTitle(s, i))} />}
          </>}
          {/* Drop-sets and rest-pause bursts extend this same row — no long rest, no new set.
              A planned exercise arrives with these already filled in (applyIntensifierPlan);
              every value here is just as editable as the main row's own weight/reps. */}
          {!warm && mode === 'reps' && <>
            {dropsOf(s).map((d, di) => (
              <div className={'subrow' + (s.done ? ' done' : '')} key={'d' + di}>
                <span className="subn">{t('Drop {0}', di + 1)}</span>
                {miniStepper(d.w, loadStep, true, v => setDropField(i, di, 'w', v), true, x => subSay(s, i, t('Drop {0}', di + 1), nameIn(col1.hd, x)), i, (at, v) => setDropField(at, di, 'w', v))}
                {miniStepper(d.r, 1, false, v => setDropField(i, di, 'r', v), false, x => subSay(s, i, t('Drop {0}', di + 1), nameIn(col2?.hd, x)), i, (at, v) => setDropField(at, di, 'r', v))}
                <button className="iconbtn" aria-label={subSay(s, i, t('Drop {0}', di + 1), t('Remove'))} onClick={() => removeDrop(i, di)}><Icon name="xmark" /></button>
              </div>
            )).flatMap((el, di) => [el, <Fragment key={'dl' + di}>{loadLine(i + ':d' + di, i, di)}</Fragment>])}
            {firstPart(s, i, s)}
            {clustersOf(s).map((c, ci) => (
              <div className={'subrow' + (s.done ? ' done' : '')} key={'c' + ci}>
                <span className="subn">{isClusterSet(s) ? t('Mini-set {0}', ci + 1) : t('Burst {0}', ci + 1)}</span>
                {miniStepper(c.r, 1, false, v => setClusterField(i, ci, v), false, x => subSay(s, i, isClusterSet(s) ? t('Mini-set {0}', ci + 1) : t('Burst {0}', ci + 1), nameIn(col2?.hd, x)), i, (at, v) => setClusterField(at, ci, v))}
                <span className="dim small">{c.restSec}s</span>
                <button className="iconbtn" aria-label={subSay(s, i, isClusterSet(s) ? t('Mini-set {0}', ci + 1) : t('Burst {0}', ci + 1), t('Remove'))} onClick={() => removeCluster(i, ci)}><Icon name="xmark" /></button>
              </div>
            ))}
            {wc.setShortcuts && <div className="setextra">
              {!isRestPauseSet(s) && <button className="chip add" aria-label={inSet(s, i, t('+ Drop'))} onClick={() => addDropRow(i)}><Icon name="arrowDown" />{t('+ Drop')}</button>}
              {!isDropSet(s) && burstChip(s, i)}
            </div>}
            {!wc.setShortcuts && i === burstAt && <div className="setextra">{burstChip(s, i)}</div>}
          </>}
        </div>
      })}
      <div style={{ height: 8 }} />
      {wc.setShortcuts ? <div className="row" style={{ flexWrap: 'wrap' }}>
        <Button className="wk-add" size="sm" icon="sunrise" aria-label={several ? inEx(t('Add warm-up set')) : undefined} onClick={onAddWarmup}>{t('Add warm-up set')}</Button>
        <Button className="wk-add" size="sm" icon="minus" aria-label={several ? inEx(t('Remove set')) : undefined} disabled={entry.sets.length <= setSpanAt(entry.sets, entry.sets.length - 1)[1]} onClick={onRemoveSet}>{t('Remove set')}</Button>
        <Button className="wk-add" size="sm" icon="plus" aria-label={several ? inEx(t('Add set')) : undefined} onClick={onAddSet}>{t('Add set')}</Button>
      </div> : <Button className="wk-add" size="sm" icon="plus" aria-label={several ? inEx(t('Add set')) : undefined} onClick={onAddSet}>{t('Add set')}</Button>}
    </div>
  </div>
}

/* ---------- swipe on sets: delete, undo, copy (v1.3.11) ---------- */
// The swipe, the set-number menu and the Undo on the toast all come through here, so a set is
// removed, put back and copied the same way whichever you used, and always through the store's
// normal update: the sync sees an ordinary edit (with its _rev/baseRev), never an old snapshot
// written back over newer state.
//
// Rows have no id of their own, so whatever points at a row by its index has to move with it:
// the running hold (useUI.work.owner, the row its seconds go to) and the rest a set started
// (timer.forSet). Removing the set either one belongs to stops it first; Undo does not start it
// again. Rows above or below just shift.
let flashSeq = 0
// UI state written from here and from effects; a test that stubs the UI store without setState
// simply does not see it.
const setUI = patch => useUI.setState?.(patch)
const shiftRowRefs = (idx, from, by) => {
  for (const key of ['work', 'countIn']) {   // a hold, or the count-in before one
    const v = useUI.getState()[key]
    if (v?.owner && v.owner.idx === idx && v.owner.i >= from) setUI({ [key]: { ...v, owner: { ...v.owner, i: v.owner.i + by } } })
  }
  const rest = useUI.getState().timer
  if (rest && rest.forIdx === idx && rest.forSet != null && rest.forSet >= from) setUI({ timer: { ...rest, forSet: rest.forSet + by } })
}
/** The number a set row shows: counted per phase (warm-ups and work sets each from 1), and a
 *  timed per-side L/R pair as one set. */
export function setNumberAt(sets, i) {
  const s = sets[i]
  const warm = isWarmupRow(s)
  const phaseNum = sets.slice(0, i + 1).filter(x => isWarmupRow(x) === warm).length
  return s?.side ? Math.ceil(phaseNum / 2) : phaseNum
}
/** Removes set `i` of active entry `idx`, with an Undo on the toast. In a live session one set
 *  always stays (removeRowAt); the editor of a saved workout may take them all.
 *  `onExerciseDone(idx)` runs when the removed set was the last one still open, so the exercise is
 *  finished without another tick: the caller moves on the way a tick would. */
export function deleteActiveSet(idx, i, { editing = false, onExerciseDone } = {}) {
  const A = useStore.getState().S.active
  const e = A?.entries?.[idx]
  const row = e?.sets?.[i]
  if (!row) return false
  const ui = useUI.getState()
  // A timed per-side hold is an L row and an R row that read as one set: both go, and both come back.
  const [start, count] = setSpanAt(e.sets, i)
  if (!editing && e.sets.length <= count) { ui.toast(t('Keep at least one set, champ')); return false }
  const inSpan = j => j != null && j >= start && j < start + count
  let stopped = false
  if (ui.work?.owner?.idx === idx && inSpan(ui.work.owner.i)) { ui.stopWork(); stopped = true }
  const rest = ui.timer
  if (rest && rest.forIdx === idx && inSpan(rest.forSet)) { ui.stopRest(); stopped = !rest.ready || stopped }
  shiftRowRefs(idx, start + count, -count)
  const n = setNumberAt(e.sets, i)
  const warm = isWarmupRow(row)
  const token = { activeId: A.id, idx, entryId: e.id, i: start, rows: structuredClone(e.sets.slice(start, start + count)) }
  useStore.getState().update(s => {
    const en = s.active?.entries?.[idx]
    if (!en) return
    if (editing) en.sets.splice(start, count)
    else en.sets = removeRowAt(en.sets, i)
  }, true)
  const msg = warm ? t('Warm-up gone.') : stopped ? t('Set {0} gone. Its timer stopped too.', n) : t('Set {0} gone.', n)
  ui.toast(msg, { action: t('Undo'), onAction: () => undoDeleteSet(token) })
  // Only a live session, and only when an open set went and every one left is ticked: removing a
  // ticked set from a finished exercise finishes nothing new.
  if (!editing && token.rows.some(r => !r.done)) {
    const left = useStore.getState().S.active?.entries?.[idx]?.sets
    if (left?.length && left.every(x => x.done)) onExerciseDone?.(idx)
  }
  return true
}
/** Puts a removed set back exactly as it was, at its old place in the same exercise. If the
 *  exercise moved, it is found by its id; if it is gone, or the workout is, there is nothing to
 *  put it back into. */
export function undoDeleteSet(token) {
  const A = useStore.getState().S.active
  const ui = useUI.getState()
  const at = !A || A.id !== token.activeId ? -1
    : A.entries[token.idx]?.id === token.entryId ? token.idx
      : A.entries.findIndex(en => en.id === token.entryId)
  if (at < 0) { ui.toast(t('Too late, that one’s gone')); return false }
  const rows = token.rows || [token.row]
  const i = Math.min(token.i, A.entries[at].sets.length)
  shiftRowRefs(at, i, rows.length)
  useStore.getState().update(s => {
    const en = s.active.entries[at]
    en.sets = rows.reduce((acc, r, k) => insertRowAt(acc, i + k, r), en.sets)
  }, true)
  setUI({ setFlash: { idx: at, i, id: ++flashSeq } })
  return true
}
/** "One more like this one": a copy of set `i` right below it (lib/history.js copyRowAt). */
export function copyActiveSet(idx, i) {
  const e = useStore.getState().S.active?.entries?.[idx]
  if (!e?.sets?.[i]) return false
  const { start, end } = copySpanAt(e.sets, i)
  shiftRowRefs(idx, end + 1, end - start + 1)
  useStore.getState().update(s => {
    const en = s.active?.entries?.[idx]
    if (en) en.sets = copyRowAt(en.sets, i)
  }, true)
  setUI({ setFlash: { idx, i: end + 1, id: ++flashSeq } })
  useUI.getState().toast(t('Copied. One more like that one.'))
  return true
}

/* ---------- active workout ---------- */
// A key per unit that survives a move (a reorder measures rows by it): its exercises' ids, and a
// count when the same ones come twice.
const keysOfUnits = (entries, units) => {
  const seen = new Map()
  return units.map(u => {
    const k = u.map(i => entries[i].occurrenceId || entries[i].id).join('+')
    const n = (seen.get(k) || 0) + 1
    seen.set(k, n)
    return n > 1 ? k + '#' + n : k
  })
}

/** The whole workout as a short list to put in order (#1957), from any layout. `move(at, toUnit)`
 *  takes the unit holding entry `at` to that place. The rows and their look are Customize's. */
function ReorderSheet({ move, close }) {
  const A = useStore(s => s.S.active)
  const units = supersetUnits(A?.entries || [])
  const r = useListReorder(units.length, (from, to) => move(units[from][0], to))
  if (!A) return null
  const keys = keysOfUnits(A.entries, units)
  return <>
    <h3>{t('Reorder exercises')}</h3>
    <div className="sect-b lay-list" ref={r.listRef} style={{ marginBottom: 12 }}>
      {units.map((u, i) => {
        const name = u.map(idx => exerciseNameText(exOr(A.entries[idx].id))).join(' + ')
        return <div key={keys[i]} data-reorder-row data-reorder-key={keys[i]} style={r.rowStyle(i)} {...r.press(i)}
          className={'lay-row' + (r.held(i) ? ' held' : '')}>
          <div className="lay-top">
            <button type="button" className="lay-grip" aria-label={t('Move {0}', name)} title={t('Drag to reorder')} {...r.handle(i)}><Icon name="grip" /></button>
            <span className="lay-name" dir="auto">{name}</span>
            {u.includes(A.cur) && <span className="tag acc">{t('Current')}</span>}
            <button type="button" className="vh" aria-label={t('Move {0} up', name)} disabled={i === 0} onClick={() => move(u[0], i - 1)}><Icon name="chevronUp" /></button>
            <button type="button" className="vh" aria-label={t('Move {0} down', name)} disabled={i === units.length - 1} onClick={() => move(u[0], i + 1)}><Icon name="chevronDown" /></button>
          </div>
        </div>
      })}
    </div>
    <Button variant="primary" onClick={close}>{t('Done')}</Button>
  </>
}

export function removeActiveExercise(idx) {
  // Clear the work callback before indexes can shift. This also protects a confirmation sheet
  // that was opened first and confirmed after a timed hold started.
  useUI.getState().stopWork()
  // A rest countdown belongs to the exercise whose set started it (timer.forIdx). Removing that
  // exercise ends the rest — there is nothing left to rest for. Removing any other exercise
  // keeps the countdown and only re-points it, so a pause you are in the middle of survives
  // tidying up the list.
  const rest = useUI.getState().timer
  if (rest && rest.forIdx === idx) useUI.getState().stopRest()
  else useUI.getState().shiftRestOwner(idx + 1, -1)
  useStore.getState().update(s => {
    if (!s.active || !Array.isArray(s.active.entries)) return
    if (idx < 0 || idx >= s.active.entries.length) return
    s.active.entries.splice(idx, 1)
    cleanupSg(s.active.entries)
    if (idx < s.active.cur) s.active.cur--
    if (s.active.cur >= s.active.entries.length) s.active.cur = Math.max(0, s.active.entries.length - 1)
  }, true)
}

// Whether a set row sits wholly between the fixed bars at the top and at the bottom: the status bar
// and the connection bar above, the tab bar and the rest or hold bar below. The Cards header
// scrolls with the page, so it takes nothing off the top, and a row is short enough to be all in
// or all out.
const rowOnScreen = el => {
  if (typeof window === 'undefined' || typeof el.getBoundingClientRect !== 'function') return false
  const r = el.getBoundingClientRect()
  let bottom = window.innerHeight
  for (const id of ['timer', 'tabbar']) {
    const bar = document.getElementById(id)
    const top = bar && typeof bar.getBoundingClientRect === 'function' ? bar.getBoundingClientRect().top : null
    if (top != null && top < bottom) bottom = top
  }
  return r.bottom <= bottom && r.top >= coveredTop()
}
// How much of the top of the screen the fixed bars cover. The installed app draws the page under
// the translucent status bar (viewport-fit=cover), and the connection bar (SyncBanner) sits below
// it while there is no server to reach. index.css keeps the two as --sat and --conn, but --sat is
// a max() of env() and --native-sat, and a custom property's computed value is the expression as
// text ("max(0px,47px)"), not a length. So it is measured off an element that is that tall.
const coveredTop = () => {
  const probe = document.createElement('div')
  probe.style.cssText = 'position:fixed;top:0;left:0;width:0;height:calc(var(--sat) + var(--conn));visibility:hidden;pointer-events:none'
  document.body.appendChild(probe)
  const inset = probe.offsetHeight || 0
  probe.remove()
  return inset
}

function ActiveWorkout() {
  const nav = useNavigate()
  const S = useStore(s => s.S)
  const tourSandbox = useStore(s => s.tourSandbox)
  const update = useStore(s => s.update)
  // Whether "Ask the Coach" is on the exercise menu (lib/use-coach-gate.js).
  const coachGate = useCoachGate()
  const coachReady = coachGate.ok && hasConsent(S)
  useEffect(() => { if (coachReady) loadCoachSheet() }, [coachReady])
  // Only what this screen shows of the two timers: the whole UI store here re-rendered every card
  // of the workout once a second while a rest or a hold counted down (`left` changes each tick).
  const liveRest = useUI(s => s.startRest)
  const stopRest = useUI(s => s.stopRest)
  const stopWork = useUI(s => s.stopWork)
  const working = useUI(s => !!s.work)
  const workKey = useUI(s => s.work?.endsAt)
  const timerKey = useUI(s => s.timer && `${s.timer.endsAt}:${s.timer.forIdx ?? ''}`)
  const readyRestEnds = useUI(s => (s.timer?.ready ? s.timer.endsAt : undefined))
  const A = S.active
  const editing = !!A.editingWorkoutId
  const paused = isPaused(A)
  // Paused here, by a reload of a paused workout or on another device (#976): the timers hold too.
  useEffect(() => { if (paused) useUI.getState().pauseAuto() }, [paused])
  // A past workout has no rest to time — the sets were done days ago. The work timer for
  // timed sets stays, since counting a hold is how its duration gets entered.
  const startRest = (A.backfill || editing) ? () => {} : liveRest
  const units = supersetUnits(A.entries)
  const unitKeys = keysOfUnits(A.entries, units)
  const cur = Number.isInteger(A.cur)
    ? Math.min(Math.max(A.cur, 0), Math.max(0, A.entries.length - 1))
    : 0
  const unit = A.entries.length ? unitOf(units, cur) : []
  const unitIdx = units.findIndex(u => u === unit)
  const isSuperset = unit.length > 1
  // Cards show one unit at a time with Prev/Next + swipe; list and compact stack every unit so
  // the whole session is visible and scrollable (Settings → During a workout → Workout view,
  // seeded onto s.active and overridable for this session from the header ⋮). compact is list
  // with the per-exercise media, tag chips, note lines, "last time" and progression line
  // stripped — just names, the one-line plan and set rows. Every set handler below is already entry-index
  // parameterised, so these only change what is rendered — completion, rest, top-weight and
  // auto-advance share one path. Unknown/absent values read as cards, keeping every
  // pre-existing profile (and a session started before this field) as it was.
  const requestedView = A.workoutView || S.workoutView
  const workoutView = ['list', 'compact', 'focus'].includes(requestedView) ? requestedView : 'cards'
  const listMode = workoutView === 'list' || workoutView === 'compact'
  const focusMode = workoutView === 'focus'
  const dense = workoutView === 'compact'
  const wide = useWorkoutWide(!dense)
  // A superset's heading: its own name and rest between rounds when it has them (#292).
  const ssTitle = u => {
    const m = supersetMeta(A.entries, u, { onTarget: true })
    // A circuit says what it is: "Finisher · AMRAP · 12:00 on the clock" (lib/circuit.js).
    const circ = circuitOf(A.entries, u, { onTarget: true })
    if (circ) return m.name ? `${m.name} · ${circuitLine(circ)}` : circuitLine(circ)
    // With a rest between its members (#1656) it is not back-to-back: "Arms · 0:15 between
    // exercises · 1:30 rest after each round".
    if (m.gap > 0) return [m.name || t('Superset'), t('{0} between exercises', fmtRest(m.gap)), ...(m.rest > 0 ? [t('{0} rest after each round', fmtRest(m.rest))] : [])].join(' · ')
    if (m.rest > 0) return t('{0} · back-to-back, {1} rest after each round', m.name || t('Superset'), fmtRest(m.rest))
    return m.name ? t('{0} · do these back-to-back, rest when done', m.name) : t('Superset · do these back-to-back, rest when done')
  }
  // Collapse finished exercises in the list (#241). The current unit stays open, superset
  // members included, until you move on (ticking its last set does that, see toggle); an empty
  // exercise or a half-done warm-up or side stays open too.
  // The session's own choice (the Layout menu) wins over the saved one (Settings → Workout), the
  // way the layout itself does, so someone who always wants it switches it on once.
  const collapseOn = listMode && !!(A.collapseCompleted ?? S.collapseCompleted)
  // Its bigger brother (Discord 12-20): everything but the exercise you are on, what is still to
  // come as well. Same two places, the same memory of what you opened by hand.
  const collapseAll = listMode && !!(A.collapseOthers ?? S.collapseOthers)
  const foldOn = collapseOn || collapseAll
  // Cards and Focus: Prev, Next and the swipe jump over finished exercises (#523).
  const skipDone = !listMode && S.skipCompleted === true
  // A routine that is one circuit and nothing else (Plan → routine → Routine type) opens on its
  // player, ready to start: that is the whole point of it. Once per workout, and only before any set.
  useEffect(() => {
    const live = useStore.getState().S.active
    if (!live || live.editingWorkoutId || live.backfill || circuitAutoOpened.has(live.id)) return
    const us = supersetUnits(live.entries || [])
    if (us.length !== 1 || !circuitOf(live.entries, us[0], { onTarget: true })) return
    if (live.entries.some(e => e.sets?.some(x => x.done))) return
    circuitAutoOpened.add(live.id)
    if (!useCircuit.getState().run) useCircuit.getState().openAt(us[0][0])
  }, [A.id])
  // Cards and Focus: when the rest after a timed exercise's last set runs out, the next exercise
  // comes up on its own (#532, lib/supersetFlow.js advanceAfterTimedRest), and after any exercise
  // unless Settings → Workout → "Next exercise comes up" is off (#1017, on by default #1149). Once per rest.
  useEffect(() => {
    const readyRest = useUI.getState().timer
    if (readyRestEnds === undefined || !readyRest?.ready || listMode || editing) return
    const live = useStore.getState().S.active
    if (!live) return
    // #1017: on by default since #1149, weighted work moves on too.
    const every = nextExerciseMode(useStore.getState().S) !== 'off'
    const timed = idx => every || modeOf({ ...(live.entries[idx]?.target || {}), id: live.entries[idx]?.id }) === 'time'
    const to = advanceAfterTimedRest(live.entries, supersetUnits(live.entries), readyRest.forIdx, live.cur, timed)
    if (to != null) update(s => { if (s.active && s.active.cur === live.cur) s.active.cur = to })
  }, [readyRestEnds])
  // A finished unit you tapped open again to look at or fix (Discord: "minimize completed exercises
  // so I view only what I have yet to do"). This screen's own memory: a reload folds it back.
  // Keyed by index like the units, so a different number of exercises starts over.
  const [openedState, setOpenedState] = useState(() => ({ len: A.entries.length, keys: new Set() }))
  const opened = openedState.len === A.entries.length ? openedState.keys : new Set()
  const finished = u => u.every(idx => A.entries[idx].sets.length > 0 && A.entries[idx].sets.every(s => s.done))
  // A unit you opened stays open when it moves (hold-to-move): remembered by its exercises, not
  // its place, so the open state does not jump to whatever lands where it was (owner 2026-11-24).
  const keyOfUnit = new Map(units.map((u, k) => [u.join('-'), unitKeys[k]]))
  const openedHas = key => opened.has(keyOfUnit.get(key) ?? key)
  const collapsed = new Set(foldOn ? units.filter(u =>
    !u.includes(cur) && !openedHas(u.join('-')) && (collapseAll || finished(u)),
  ).map(u => u.join('-')) : [])
  // A folded exercise still to come says what it asks for, in its own unit.
  const foldedTarget = idx => {
    const V = exView(sessionGymView(S), A.entries[idx].id)
    const e = V.active.entries[idx]
    return exLine({ ...(e.target || {}), id: e.id }, V.unit, speedUnitOf(V))
  }
  // Its count in the same sets the plan line beside it counts: both sides of one are one.
  const foldedCount = idx => { const n = plannedSetsOf(A.entries[idx].sets); return n.done + '/' + n.total }
  const setUnitOpen = (key, open) => setOpenedState(prev => {
    const keys = new Set(prev.len === A.entries.length ? prev.keys : [])
    const k = keyOfUnit.get(key) ?? key
    if (open) keys.add(k); else keys.delete(k)
    return { len: A.entries.length, keys }
  })
  const wc = workoutControls(S)
  // Superset flow: center the actionable row when completing a set moves to the partner or
  // back to the first exercise of the next round. Entry-bound maps keep repeated exercise IDs
  // distinct, while each rendered set index identifies the existing row within that entry.
  const exRefs = useRef(new Map())
  const setRefs = useRef(new Map())
  const focusPointerEpoch = useRef(0)
  const bindExRef = (entry, el) => {
    if (el) exRefs.current.set(entry, el)
    else {
      exRefs.current.delete(entry)
      setRefs.current.delete(entry)
    }
  }
  const bindSetRef = (entry, setIdx, el) => {
    let refs = setRefs.current.get(entry)
    if (el) {
      if (!refs) { refs = new Map(); setRefs.current.set(entry, refs) }
      refs.set(setIdx, el)
    } else if (refs) {
      refs.delete(setIdx)
      if (!refs.size) setRefs.current.delete(entry)
    }
  }
  const progressHighWater = useRef(A.entries.map(e => e.sets.filter(s => s.done).length))
  // The marks are index-keyed, and removing an exercise shifts every index above it down
  // (removeActiveExercise splices). Re-baseline whenever the list length changes, otherwise a
  // shifted exercise inherits its predecessor's mark and its real progress reads as a re-check.
  useEffect(() => {
    progressHighWater.current = A.entries.map(e => e.sets.filter(s => s.done).length)
  }, [A.entries.length])
  // A removed set takes its tick with it (deleteActiveSet): the exercise's mark comes down to what
  // is ticked now, or ticking the next set would read as a re-check and start no rest. Only on the
  // way down; a set added or put back by Undo leaves the mark where it is.
  const setCounts = A.entries.map(e => e.sets.length)
  const lastCounts = useRef(setCounts)
  useEffect(() => {
    const was = lastCounts.current
    lastCounts.current = setCounts
    if (was.length !== setCounts.length) return
    setCounts.forEach((n, k) => {
      if (n < was[k]) progressHighWater.current[k] = Math.min(progressHighWater.current[k] || 0, A.entries[k].sets.filter(s => s.done).length)
    })
  }, [setCounts.join(',')])
  // The one-time swipe hint (v1.3.11): the first time the screen shows an unticked set with swiping
  // on, that row nudges toward delete and toward copy, with a chip under it saying so. Seen once
  // per person (S.hints, synced), not per device. In Cards only the exercise on screen qualifies.
  // It waits for a quiet moment: the nudge moves the row, and a tick tapped while it moves lands
  // where the circle was a moment ago, so the tap is lost (iOS UI test, CI 10-13: the first set
  // ticked a second after the workout opened never ticked). HINT_QUIET_MS without a touch first.
  // The very first workout is for learning the tick, and has its own line on picking a weight.
  const hintSeen = !!(S.hints && S.hints.swipeSets)
  const hintHeld = !(S.workouts || []).length
  const hintTm = useRef(null)
  useEffect(() => {
    if (!wc.swipeSets || hintSeen || hintHeld || !A.entries.length) return
    const startedAt = Date.now()
    let tm = null
    const quietIn = () => Math.max(HINT_DELAY_MS - (Date.now() - startedAt), lastTouchAt + HINT_QUIET_MS - Date.now())
    const later = () => {
      const wait = quietIn()
      if (wait > 0) { tm = setTimeout(later, wait); return }
      show()
    }
    const show = () => {
      const A2 = useStore.getState().S.active
      if (!A2 || useStore.getState().S.hints?.swipeSets) return
      const c = Math.min(Math.max(A2.cur || 0, 0), A2.entries.length - 1)
      const shownUnit = unitOf(supersetUnits(A2.entries), c)
      const order = listMode ? [c, ...A2.entries.keys()] : shownUnit
      let at = null
      for (const k of order) {
        const j = A2.entries[k]?.sets.findIndex(x => !x.done) ?? -1
        if (j >= 0) { at = { idx: k, i: j }; break }
      }
      if (!at) return
      update(s => { s.hints = { ...(s.hints || {}), swipeSets: true } })
      const id = Date.now()
      setUI({ swipeHint: { ...at, id } })
      clearTimeout(hintTm.current)
      hintTm.current = setTimeout(() => { if (useUI.getState().swipeHint?.id === id) setUI({ swipeHint: null }) }, 6000)
    }
    later()
    return () => clearTimeout(tm)
  }, [wc.swipeSets, hintSeen, hintHeld, A.entries.length, cur, listMode])
  useEffect(() => () => { clearTimeout(hintTm.current); setUI({ swipeHint: null, setFlash: null }) }, [])
  useEffect(() => {
    const liveEntries = new Set(A.entries)
    for (const entry of exRefs.current.keys()) {
      if (!liveEntries.has(entry)) exRefs.current.delete(entry)
    }
    for (const entry of setRefs.current.keys()) {
      if (!liveEntries.has(entry)) setRefs.current.delete(entry)
    }
  })
  // What this render shows, for a scroll that may run after it (below): the store clones the
  // whole state on every write and the ref maps above are keyed by entry object, so an entry
  // kept from an earlier render can be a key nothing is under any more.
  const shown = useRef(null)
  shown.current = { entries: A.entries, cur }
  // The marker's index when the effect below last ran. The effect also runs on mount, when two
  // exercises are paired, on List → Cards and when a unit is moved up or down. Each of those used
  // to ask for the same scroll, and a sheet closing in the same tap (the weigh-in sheet a session
  // starts through, the exercise ⋯ menu, the Layout menu) undid it on the spot. Once the scroll
  // waits for that restore they would land, and a session started through the weigh-in sheet
  // would open with its header off screen. So a run the marker did not cause scrolls only a row
  // that is off screen, and never while a sheet is still putting the page back. Coming back to
  // the session with the row below the fold still brings it back, as it always did.
  const lastCur = useRef(null)
  useEffect(() => {
    // Judged by index alone. A unit moved up or down carries the marker's index with it, and
    // moveUnitAt records the new index here itself before this runs, so that reads as no move;
    // a superset of two rows of the same exercise still reads the tick from one to the other as
    // a move.
    const was = lastCur.current
    lastCur.current = cur
    const moved = was != null && was !== cur
    if (!isSuperset) return
    // A superset is one card in every layout, so moving the marker from one member to the next
    // does not change which `.wl-unit` is current: the list's own scroll (to `.wl-unit.cur`)
    // stands still, and the partner's row stays below the fold. The member rows carry their refs
    // in the list too, so the next member's row is brought into view here the same way the cards
    // view does it — but only when the marker moved WITHIN this superset (member → member). A
    // move that leaves the unit (the next unit after a round, revealCur) is the list's own job,
    // and mount/pairing/layout switches are not moves at all, where the list leaves "current" put.
    if (listMode && (!moved || !unit.includes(was))) return
    // A run the marker did not cause, with a sheet closing in the same tap, never scrolled: the
    // restore undid it. Keep that by not asking at all. Asking after the restore and then judging
    // the row would centre a first row that a tall first block (a note, "Last time", the
    // progression line) pushes partly under the tab bar, and scroll the header away.
    if (!moved && scrollRestorePending()) return
    // Rating the set (RIR or RPE, one picker) closes the sheet and ticks the set in one tap, and
    // the sheet's un-pin puts the page back where it stood, now and once more a frame later
    // (components/Modals.jsx). A scroll asked for in this same commit was undone a few ms later,
    // every time, and the partner's row stayed below the fold. With no sheet closing in the last
    // third of a second, afterScrollRestore runs this at once, as the tick always did.
    return afterScrollRestore(() => {
      const { entries, cur: at } = shown.current
      const entry = entries[at]
      // Cards centres the actionable set row so a tall first block does not push it off; the list
      // has the whole session stacked under a pinned header, so it brings the next member's
      // exercise block (its name first) up under the header, not the set field — you want to see
      // which exercise you are on, then the row. Fall back to the row/block the other way round.
      const firstIncomplete = entry?.sets.findIndex(s => !s.done) ?? -1
      const setIdx = firstIncomplete >= 0 ? firstIncomplete : (entry?.sets.length ?? 0) - 1
      const row = setIdx >= 0 && setRefs.current.get(entry)?.get(setIdx)
      const block = exRefs.current.get(entry)
      const el = listMode ? (block || row) : (row || block)
      if (!el || typeof el.scrollIntoView !== 'function') return
      if (!moved && rowOnScreen(el)) return
      // In the list the header is pinned over the page: land the block below it (block:'start',
      // fed the header's current height like scrollToUnit) rather than behind it. Cards has no
      // pinned header, so the actionable row is centred as it was.
      if (listMode) {
        const hdrH = hdrRef.current?.offsetHeight
        if (hdrH) listRef.current?.style.setProperty('--whdr-h', hdrH + 'px')
        const still = typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches
        el.scrollIntoView(still ? { block: 'start' } : { block: 'start', behavior: 'smooth' })
      } else {
        el.scrollIntoView({ behavior: 'smooth', block: 'center' })
      }
    })
  }, [cur, isSuperset, listMode, A.entries.length])
  // The list opens at the exercise you are on, not at the top of the session (issue #224): you
  // switch to it mid-workout to look at what comes before and after. Only on the way in — once
  // the list is open, "current" moves because you tick rows in it, and a list that scrolls
  // itself under your thumb is worse than one that stays put. List ↔ Compact counts as a way
  // in: the rows change height, so the same scroll offset lands somewhere else.
  //
  // The scroll waits for the next frame rather than running in the effect itself. App.jsx
  // restores the route's remembered position in a frame it asked for during the same commit
  // (a back navigation), and a sheet closing (⋯ → Layout → List) puts the page back
  // where it was before the sheet opened, in an effect cleanup that runs before this one —
  // both would win over a scroll made right here. A frame asked for now runs after theirs.
  const listRef = useRef(null)
  const hdrRef = useRef(null)
  const [visibleExercise, setVisibleExercise] = useState(cur)
  useEffect(() => { setVisibleExercise(cur) }, [cur, listMode, A.id])
  // The timer that runs while the list glides to a tapped chip: that chip stays lit until the
  // page is still, instead of every exercise on the way lighting up (#2253). It stays lit after
  // that too: an exercise near the end cannot reach the top, and is still the one you asked for.
  const chipGlide = useRef(null)
  const chipHold = () => {
    clearTimeout(chipGlide.current)
    chipGlide.current = setTimeout(() => { chipGlide.current = null }, 200)
  }
  useEffect(() => {
    if (!listMode) return
    let frame
    const measure = () => {
      frame = undefined
      if (chipGlide.current) return
      const line = (hdrRef.current?.getBoundingClientRect().bottom || 0) + 24
      const rows = [...(listRef.current?.querySelectorAll('.wl-unit') || [])]
        .map(el => ({ index: Number(el.dataset.exidx), rect: el.getBoundingClientRect(), folded: !!el.querySelector('.wl-summary') }))
        .filter(({ rect }) => rect.height > 0 && rect.bottom > line && rect.top < window.innerHeight)
      // A folded card at the top is not where you are: the first open one below it is.
      if (rows.length) setVisibleExercise((rows.find(r => !r.folded) || rows[0]).index)
    }
    const onScroll = event => {
      // Revealing a chip scrolls the header horizontally, not the exercise list.
      if (event.target instanceof Node && hdrRef.current?.contains(event.target)) return
      if (chipGlide.current) { chipHold(); return }
      if (frame === undefined) frame = window.requestAnimationFrame(measure)
    }
    // A finger, the mouse wheel or a key takes over from the glide.
    const takeOver = () => { clearTimeout(chipGlide.current); chipGlide.current = null }
    const hands = ['pointerdown', 'wheel', 'keydown']
    window.addEventListener('scroll', onScroll, { passive: true, capture: true })
    window.addEventListener('resize', onScroll)
    for (const h of hands) window.addEventListener(h, takeOver, { passive: true, capture: true })
    return () => {
      takeOver()
      window.removeEventListener('scroll', onScroll, true)
      window.removeEventListener('resize', onScroll)
      for (const h of hands) window.removeEventListener(h, takeOver, true)
      if (frame !== undefined) window.cancelAnimationFrame(frame)
    }
  }, [listMode, A.id])

  useEffect(() => {
    if (!listMode) return
    const schedule = callback => window.requestAnimationFrame
      ? window.requestAnimationFrame(callback)
      : window.setTimeout(callback, 0)
    const cancel = frame => window.cancelAnimationFrame
      ? window.cancelAnimationFrame(frame)
      : window.clearTimeout(frame)
    // scrollToUnit (below) clears the sticky header at whatever height it has right now.
    const frame = schedule(() => scrollToUnit(listRef.current?.querySelector('.wl-unit.cur')))
    return () => cancel(frame)
  }, [workoutView])

  const total = setUnitsTotal(A.entries)
  const done = setsDoneActive(A)
  // The volume so far (#774), in the header every layout shares. It shows from the first second
  // whenever the session holds something to weigh, so nothing moves when the first set is
  // ticked; runs, holds and bodyweight work alone have no tonnage to show.
  const vol = sessionVolume(A, S)
  const weighable = vol > 0 || A.entries.some(e => { const c = { ...(e.target || {}), id: e.id }; return modeOf(c) === 'reps' && !isBw(c) })

  // An exercise with a unit of its own (#657) is changed in that unit, as it is shown and typed:
  // a weight from its row, a cascade, an added set or warm-up, the watch's numbers.
  const mutEntry = (idx, fn) => update(s => { inEntryUnit(s, idx, fn) }, true)
  // Clearing an optional field drops the key rather than storing null, so a set only carries
  // what was actually logged — in the session, in history and in a backup.
  const setField = (idx, i, field, v) => mutEntry(idx, e => {
    const prev = e.sets[i]?.w
    const only = field === 'w' ? laterFollow(S, e, idx, i, v, { prev }) : null
    if (v == null) delete e.sets[i][field]; else e.sets[i][field] = v
    // Typing a duration IS the new plan, the same way ticking the row ends it: a plan a displaced
    // hold put aside must not outrank what you just typed, or the field would read 45 and the ▶
    // would still hold the 30 the row was asking for before.
    if (field === 'sec') delete e.sets[i].planSec
    // A cardio row with a distance (#887): its speed follows the distance and the minutes.
    if (field === 'km' || (field === 'min' && Number(e.sets[i].km) > 0)) settleSpeed(e.sets[i])
    // A speed typed over it makes the row one logged by speed: the old distance goes, so the distance is
    // speed × time again and a later change of the minutes keeps the speed (lib/distance.js).
    if (field === 'speed' && Number(e.sets[i].min) > 0) delete e.sets[i].km
    // Changing a work set's weight cascades to the following inherited work sets, so a correction
    // carries through without retyping every row while explicit manual exceptions stay put. A
    // warm-up edit stays on its own row, and the later rungs keep their ramp loads.
    if (field === 'w') {
      e.sets[i].weightOrigin = WEIGHT_ORIGIN_MANUAL
      // Only the later sets that held this set's weight before the edit follow (#1166, #2156): a
      // pyramid's or last time's per-set loads stay their own.
      e.sets = cascadeWeight(e.sets, i, v, undefined, S.weightFollows !== false ? e.target?.backoffStep : 0, { only })
      rerampOpen(useStore.getState().S, e, i)
    }
    // A warm-up you changed is yours from now on ("Your last session" carries it, #525).
    e.sets[i] = markWarmupEdited(e.sets[i], field)
  })
  // Read live: a hold's end ticks its set through the render that started it, and an exercise added
  // since then has moved the rows.
  const modeAt = idx => { const e = useStore.getState().S.active.entries[idx]; return modeOf({ ...(e.target || {}), id: e.id }) }
  const addSet = idx => mutEntry(idx, e => {
    const l = e.sets[e.sets.length - 1]
    const m = modeOf({ ...(e.target || {}), id: e.id })
    if (m === 'cardio') e.sets.push({ min: l ? l.min : (e.target.min || 20), speed: l ? l.speed : (e.target.speed || 8), ...(Number(l?.km) > 0 ? { km: l.km } : {}), ...inclineFrom(l || e.target), ...levelFrom(l || e.target), done: false })
    else if (m === 'time') {
      const sec = l ? l.sec : (e.target.sec || 45)
      const w = l ? (l.w || 0) : (e.target.weight || 0)
      // A timed per-side exercise is planned in pairs (buildWorkSets), so one more "set" is one
      // more hold on each side, not a lone row an L/R count would fall out of sync with.
      if (isPerSide({ ...(e.target || {}), id: e.id })) e.sets.push({ sec, w, done: false, side: 'L' }, { sec, w, done: false, side: 'R' })
      else e.sets.push({ sec, w, done: false })
    }
    else {
      // An extra set past a pyramid copies the last one's target, Max included. One past a
      // rest-pause set is a plain set, so it asks for the reps before the bursts.
      const row = { w: l ? l.w : 0, r: l ? firstPartReps(l) : e.target.reps, done: false, ...(l && l.max ? { max: true } : {}) }
      // A unilateral exercise keeps adding per-side rows (issue #60): seed each side from the
      // previous set's own side when it had one, else split the row's total evenly.
      e.sets.push(isPerSide({ ...(e.target || {}), id: e.id })
        ? (l && isSideSet(l)
          ? nextSideSet(l)
          : makeSideSet(row))
        : row)
    }
  })
  // Taking away the last set that was still open finishes the exercise, as ticking it would have:
  // the marker moves on (a folding list, Focus), or the workout is complete when it was the last.
  // Nothing was logged by the removal, so no rest starts and no record is cheered.
  const exerciseDoneByRemoval = (idx, onFocusProgress) => {
    const fresh = useStore.getState().S.active
    if (!fresh || editing || !fresh.entries[idx]) return
    const all = supersetUnits(fresh.entries)
    const unit = all.find(u => u.includes(idx))
    if (!unit) return
    // A superset member whose partner still has sets to do: on to that partner, as a tick would.
    // (No "logged" toast here: it would replace the removal's Undo.)
    if (!unit.every(ui => fresh.entries[ui].sets.every(x => x.done))) {
      const step = supersetFlowStep(fresh.entries, unit, idx)
      if (step?.nextIdx != null) update(s => { if (s.active) s.active.cur = step.nextIdx })
      onFocusProgress?.({ unitDone: false })
      return
    }
    const next = nextUnfinishedUnit(fresh.entries, all, idx)
    if (!next) { workoutCompleteSheet(); return }
    if (foldOn && unit.includes(fresh.cur)) {
      revealCur.current = true
      update(s => { if (s.active) s.active.cur = next[0] })
    }
    onFocusProgress?.({ unitDone: true })
  }
  const removeSet = idx => {
    const rows = useStore.getState().S.active?.entries?.[idx]?.sets || []
    // A timed per-side set is an L and an R row: the span is one set, open if either half is.
    const [start, count] = setSpanAt(rows, rows.length - 1)
    const open = rows.length > count && rows.slice(start, start + count).some(x => !x.done)
    mutEntry(idx, e => { e.sets = removeLastSet(e.sets) })
    if (open && !editing && (useStore.getState().S.active?.entries?.[idx]?.sets || []).every(x => x.done)) exerciseDoneByRemoval(idx)
  }
  const addWarmup = idx => mutEntry(idx, e => {
    const m = modeOf({ ...(e.target || {}), id: e.id })
    const V = exView(S, e.id)
    // A warm-up of a dumbbell lift lands on a bell you own when the profile lists them (#376).
    const ramp = (m === 'reps' && ownedWeightsFor(V, { ...(e.target || {}), id: e.id })) || defaultIncrement(e.id, V.unit)
    const at = e.sets.findIndex(x => !isWarmupRow(x))
    e.sets = insertWarmupRow(e.sets, m, { ...(e.target || {}), id: e.id }, ramp, barFloor(V, e.id))
    // A warm-up added by hand is part of your setup, so the block keeps its length next time.
    const added = at === -1 ? e.sets.length - 1 : at
    e.sets[added] = markWarmupEdited(e.sets[added])
  })
  // The set-number menu's Remove and the swipe both go through deleteActiveSet, Undo and all.
  const removeSetAt = (idx, i, onFocusProgress) => deleteActiveSet(idx, i, { editing, onExerciseDone: k => exerciseDoneByRemoval(k, onFocusProgress) })
  const pairAt = (first, second) => update(s => {
    if (focusMode) focusPointerEpoch.current++
    s.active.entries = pairAdjacent(s.active.entries, first, second)
  })
  const unpairAt = idx => update(s => {
    if (focusMode) focusPointerEpoch.current++
    s.active.entries = unpairSuperset(s.active.entries, idx)
  })
  const onPairPrev = !isSuperset && cur > 0 ? () => pairAt(cur - 1, cur) : null
  const onPairNext = !isSuperset && cur < A.entries.length - 1 ? () => pairAt(cur, cur + 1) : null
  // `member`: the exercise ⋯ menu's move, which reorders a superset member inside its superset
  // (lib/active-workout-order.js moveActiveWorkoutEntry). The buttons below the exercise move the
  // whole unit. Both return the same index permutation, so everything below remaps the same way.
  const moveUnitAt = (at, direction, member = false) => {
    const ui = useUI.getState()
    const active = useStore.getState().S.active
    const canMove = member ? canMoveActiveWorkoutEntry : canMoveActiveWorkoutUnit
    if (ui.work || !canMove(active, at, direction)) return
    // Invalidate an old timed callback before indexes shift. A running rest is not cancelled:
    // it belongs to an exercise (timer.forIdx), and that exercise only changes position.
    ui.stopWork()
    focusPointerEpoch.current++
    update(s => { remapMoved(s, (member ? moveActiveWorkoutEntry : moveActiveWorkoutUnit)(s.active, at, direction)) }, true)
  }
  // What every move does after the entries changed places: per-index state follows its entry.
  const remapMoved = (s, moved) => {
    if (!moved) return
    // The marker follows its unit: the superset card's scroll must not read that as a move.
    lastCur.current = s.active.cur
    progressHighWater.current = moved.indices.map(index => progressHighWater.current[index])
    const rest = useUI.getState().timer
    if (rest && rest.forIdx != null) {
      const forIdx = moved.indices.indexOf(rest.forIdx)
      if (forIdx >= 0) useUI.setState({ timer: { ...rest, forIdx } })
    }
    const ci = useUI.getState().countIn
    const idx = ci?.owner ? moved.indices.indexOf(ci.owner.idx) : -1
    if (idx >= 0) useUI.setState({ countIn: { ...ci, owner: { ...ci.owner, idx } } })
  }
  // The list layout's hold-to-move (lib/use-list-reorder.js, the same gesture as Plan, the
  // rotation and Customize): hold an exercise's header line, or press its grip, and drag the
  // whole exercise or superset to its new place (Discord 2026-11-21). `to` is the unit's index
  // after the move. Not while a timed set runs: it writes by index.
  const moveUnitTo = (at, toUnit) => {
    const ui = useUI.getState()
    if (ui.work || at == null) return
    ui.stopWork()
    focusPointerEpoch.current++
    update(s => { remapMoved(s, moveActiveWorkoutUnitTo(s.active, at, toUnit)) }, true)
  }
  const unitReorder = useListReorder(units.length, (from, to) => moveUnitTo(units[from]?.[0], to))

  const moveCurrentUnit = direction => moveUnitAt(cur, direction)

  // "Don't count for progression" from an exercise's ⋯ menu (Discord, asierlama: an injury day).
  // It stamps the entry's `noProg`, the flag a deload routine freezes onto its entries: the saved
  // workout keeps it (finish-workout.js), and the next prescription and "last time" read past
  // this entry (history.js entryExcluded). This exercise, this session; the routine is untouched.
  // Unlike a deload's, its rows keep the prescription through any rebuild (builtOutOfProgression),
  // so switching it off again leaves the numbers this session should count at. Counting one
  // exercise again also ends "the whole workout" from the header ⋮ (lib/session-noprog.js).
  const setNoProg = (idx, on) => update(s => setEntryNoProg(s.active, idx, on))
  // A deload or rehab routine keeps its own exercises out (RoutineEdit). That is the routine's
  // setting, so its entries get the marker but no switch.
  const routineKeepsOut = e => !!e?.rid && S.routines.some(r => r.id === e.rid && r.excludeFromProgression === true)
  // The same for the whole session from the header ⋮ (Discord, asierlama: "exclude the current
  // workout" on an injury day): every exercise gets the marker, and one added later joins them.
  // Absent when a deload or rehab routine already keeps every exercise out, since nothing is left
  // for the switch to change. Off counts them all again, apart from those.
  const noProgSwitchable = !A.entries.length || A.entries.some(e => !routineKeepsOut(e))
  const toggleSessionNoProg = () => update(s => setSessionNoProg(s.active, !sessionNoProg(s.active), routineKeepsOut))
  // Warm-ups added in the session, and the rest or note edited on the exercise's settings sheet
  // from inside it, belong to this session only: the routine is the plan, and finishing never
  // edits it (lib/session-routines.js). This is the explicit way to keep them — an item in the
  // exercise's ⋯ menu, there only while the routine's slot says something else than the session
  // did. Sets, reps and weight are not part of it (routineChangesFromEntry).
  const restWord = v => (Number(v) > 0 ? fmtRest(v) : Number(v) < 0 ? t('No timer') : t('Default ({0})', fmtRest(S.restSec)))
  const routineUpdateFor = idx => {
    const entry = A.entries[idx]
    const routine = !editing && entry?.rid ? S.routines.find(r => r.id === entry.rid) : null
    const found = routine ? routineChangesFromEntry(routine, A.entries, idx, barFloor(S, entry.id)) : null
    if (!found) return null
    const activeId = A.id
    const entryId = entry.id
    return {
      // A rest reads as the wheel shows it: "3:00", and 0 (no rest of its own) as the default.
      sub: found.changes.map(c => c.key === 'note' ? t('Note')
        : c.key === 'warmupRows' ? t('Warm-ups') + ` ${flowArrow()} ` + ownRowsLine(c.to, t('Bar'))
        : c.key === 'warmupSets' ? t('Warm-up sets') + ' ' + c.from + ` ${flowArrow()} ` + c.to
        : t('Rest') + ' ' + restWord(c.from) + ` ${flowArrow()} ` + restWord(c.to)).join(' · '),
      run: () => confirmSheet({
        title: t('Update “{0}”?', routine.name),
        message: t('Copy this exercise’s warm-up sets, and the rest and note from its Exercise settings, into the routine. A note added for today stays with this workout. Your workout history is kept.'),
        confirmText: t('Update routine'),
        onConfirm: () => {
          let applied = null
          update(s => {
            // The sheet can outlive the workout, or the exercise at this index: fail closed.
            const target = s.routines.find(r => r.id === routine.id)
            if (!target || s.active?.id !== activeId || s.active.entries?.[idx]?.id !== entryId) return
            applied = updateRoutineFromEntry(target, s.active.entries, idx, barFloor(s, entryId))
          })
          if (applied) useUI.getState().toast(t('Routine updated'))
        },
      }),
    }
  }

  // "Keep these warm-ups" (#525): the rows on screen become the routine slot's own block, as a
  // share of today's first work weight. Only on a planned exercise with warm-ups to keep.
  const keepWarmupsFor = idx => {
    const entry = A.entries[idx]
    const routine = !editing && entry?.rid ? S.routines.find(r => r.id === entry.rid) : null
    if (!routine || !(entry.sets || []).some(isWarmupRow)) return null
    const at = routineSlotIndex(routine, A.entries, idx)
    if (at < 0) return null
    const rows = ownWarmupsChange(routine.ex[at], entry, barFloor(S, entry.id), { force: true })
    if (!rows) return null
    const activeId = A.id, entryId = entry.id
    return () => {
      let kept = false
      update(s => {
        const target = s.routines.find(r => r.id === routine.id)
        if (!target || s.active?.id !== activeId || s.active.entries?.[idx]?.id !== entryId) return
        const slot = target.ex[routineSlotIndex(target, s.active.entries, idx)]
        if (!slot) return
        keepOwnWarmups(slot, rows)
        kept = true
      })
      if (kept) useUI.getState().toast(t('Kept. Same warm-ups next time, scaled to your work weight.'))
    }
  }

  // One prop object per entry so the card and list layouts share the exact same wiring. The
  // exercise-level actions (swap, move, remove) address the entry itself, so the "more" menu of
  // a superset member acts on that member, not on whatever the marker happens to point at.
  const swapExercise = idx => {
    if (focusMode) focusPointerEpoch.current++
    // The Coach, for a machine that's taken (#1003): the same door as the ⋯ menu's Ask the Coach.
    const coachOk = coachGate.ok && hasConsent(S) && !editing && (A.entries[idx]?.sets || []).some(x => !isWarmupRow(x) && !x.done)
    if (coachOk) swapActiveWorkoutExercise(idx, { askCoach: () => workoutCoachSheet(idx, 'busy') })
    else swapActiveWorkoutExercise(idx)
  }
  const blockProps = idx => ({
    editing,
    onSwap: () => swapExercise(idx),
    onSwapBackup: id => {
      if (focusMode) focusPointerEpoch.current++
      swapActiveWorkoutToBackup(idx, id, { onUndo: () => { focusPointerEpoch.current++ } })
    },
    onMoveUp: () => moveUnitAt(idx, -1, true),
    onMoveDown: () => moveUnitAt(idx, 1, true),
    canMoveUp: canMoveActiveWorkoutEntry(A, idx, -1),
    canMoveDown: canMoveActiveWorkoutEntry(A, idx, 1),
    onRemoveExercise: () => confirmRemoveExercise(idx),
    busy: working,
    onToggle: (i, onFocusProgress) => checkedToggle(idx, i, undefined, { onFocusProgress }),
    onToggleSide: (i, side, onFocusProgress) => checkedToggle(idx, i, side, { onFocusProgress }),
    onField: (i, f, v) => setField(idx, i, f, v),
    onMutateSet: (i, fn) => mutEntry(idx, entry => { entry.sets[i] = fn(entry.sets[i]) }),
    onSideWeight: (i, side, v) => mutEntry(idx, entry => putSideWeight(useStore.getState().S, entry, idx, i, side, v)),
    onAddSet: () => addSet(idx),
    onRemoveSet: () => removeSet(idx),
    onAddWarmup: () => addWarmup(idx),
    onKeepWarmups: keepWarmupsFor(idx),
    // Only with the Coach set up and agreed to, live (not a past workout), and something left to do.
    onAskCoach: coachGate.ok && hasConsent(S) && !editing && (A.entries[idx]?.sets || []).some(x => !isWarmupRow(x) && !x.done)
      ? () => workoutCoachSheet(idx) : null,
    onRemoveSetAt: (i, onFocusProgress) => removeSetAt(idx, i, onFocusProgress),
    onCopySetAt: i => copyActiveSet(idx, i),
    onStartTimed: (i, onFocusProgress) => startTimed(idx, i, onFocusProgress),
    onProgressionSettings: editing ? null : () => openProgressionSettings(idx),
    onRest: editing ? null : () => openExerciseRest(idx),
    onNoProg: routineKeepsOut(A.entries[idx]) ? null : on => setNoProg(idx, on),
    routineUpdate: routineUpdateFor(idx),
  })
  const selectFocusEntry = idx => update(s => { if (s.active) s.active.cur = idx })
  const advanceFocusUnit = () => update(s => {
    if (!s.active || nextExerciseMode(s) === 'off') return
    const next = nextUnfinishedUnit(s.active.entries, supersetUnits(s.active.entries), s.active.cur)
    if (next) s.active.cur = next[0]
  })
  const navigateUnit = direction => {
    const targetFor = active => {
      if (!active || !Array.isArray(active.entries) || !Number.isInteger(active.cur)) return null
      if (active.cur < 0 || active.cur >= active.entries.length) return null
      const freshUnits = supersetUnits(active.entries)
      const freshUnitIdx = freshUnits.findIndex(candidate => candidate.includes(active.cur))
      // Cards and Focus may jump over finished exercises (Settings, "Skip completed exercises").
      return freshUnitIdx < 0 ? null : freshUnits[stepUnitIndex(active.entries, freshUnits, freshUnitIdx, direction, skipDone)]?.[0] ?? null
    }
    if (targetFor(useStore.getState().S.active) == null) return
    update(s => {
      const target = targetFor(s.active)
      if (target != null) s.active.cur = target
    })
  }
  // List mode shows every unit at once, so the "current" exercise is chosen by tapping
  // "Set current" on its header instead of Prev/Next. The bottom Move/Swap/Remove actions
  // keep operating on it, and completing sets still advances it on its own.
  // The tap only moves the mark: the layout stays the one you picked (#641). It used to go back
  // to cards when the list was picked for this session only (#260), and people who chose the list
  // from the ⋮ menu read that as the app throwing their choice away. Cards are one tap away in
  // that same menu.
  const focusUnit = firstIdx => update(s => {
    if (!s.active) return
    s.active.cur = firstIdx
  })
  // The header ⋮ re-lays-out the running session without touching the saved default
  // (Settings → During a workout → Workout view). It writes s.active.workoutView, which the
  // render above prefers over S.workoutView.
  const setWorkoutView = v => update(s => { if (s.active) s.active.workoutView = v })
  const LAYOUT_LABEL = {
    cards: t('Cards'),
    list: t('List'),
    compact: t('Compact'),
    focus: t('Focus'),
  }
  const openLayoutMenu = () => menuSheet({
    title: t('Layout'),
    items: [
      { icon: 'layout', label: t('Cards'), on: workoutView === 'cards', onClick: () => setWorkoutView('cards') },
      { icon: 'list', label: t('List'), on: workoutView === 'list', onClick: () => setWorkoutView('list') },
      { icon: 'compact', label: t('Compact'), on: workoutView === 'compact', onClick: () => setWorkoutView('compact') },
      { icon: 'target', label: t('Focus'), on: workoutView === 'focus', onClick: () => setWorkoutView('focus') },
      listMode && { icon: 'minimize', label: t('Collapse completed exercises'),
        sub: t('Keep the current exercise open'), on: collapseOn,
        onClick: () => update(s => { if (s.active) s.active.collapseCompleted = !collapseOn }) },
      listMode && { icon: 'compact', label: t('Collapse all but the current one'),
        sub: t('What’s still to come folds too'), on: collapseAll,
        onClick: () => update(s => { if (s.active) s.active.collapseOthers = !collapseAll }) },
    ],
  })
  // Logging a past workout (#284): the sets were done days ago, so one tap ticks them all and
  // offers the finish, the same sheet the last set of a live session opens. What went
  // differently is still edited on the rows before finishing.
  const markAllDone = () => {
    update(s => { if (s.active) s.active.entries = markAllSetsDone(s.active.entries) }, true)
    const fresh = useStore.getState().S.active
    // Ticked here rather than row by row: without this, unticking and reticking one of them
    // would count as new progress and replay the flow a first tick runs.
    if (fresh) progressHighWater.current = fresh.entries.map(e => e.sets.filter(s => s.done).length)
    workoutCompleteSheet()
  }
  // The same tick in a live session, for whoever logs after training (Discord "Tick a whole
  // day's training in one go"). It asks first, since one stray tap would otherwise tick a whole
  // workout, and the toast can put the sets back the way they were. No rest timer starts: the
  // sets are ticked in the state, not one by one through the row's tick.
  const setsLeft = A.entries.reduce((n, e) => n + (e.sets || []).filter(s => !s.done).length, 0)
  const askMarkAllDone = () => confirmSheet({
    title: t('Tick every set?'),
    message: t('The {0} sets still open get ticked as planned. No rest timers start.', setsLeft),
    confirmText: t('Tick them all'),
    onConfirm: () => {
      const before = useStore.getState().S.active
      const id = before?.id
      const entries = before?.entries
      markAllDone()
      useUI.getState().toast(t('Every set ticked'), { action: t('Undo'), onAction: () => {
        update(s => { if (s.active && s.active.id === id) s.active.entries = entries })
        progressHighWater.current = entries.map(e => e.sets.filter(x => x.done).length)
      } })
    },
  })
  // Adds an exercise after the current unit: the button under the session and the ⋯ menu's Add.
  const addExercise = () => exercisePicker((ex, quick) => {
    // A freehand add inherits the current unit's routine (its `rid`) so it lands in that
    // routine's block in a combined session and gets a real prescription; a routine-less
    // freestyle session has no `rid` to inherit. It inherits the block's `noProg` too: an
    // exercise added to a rehab or deload routine's block is kept out of progression like the
    // rest of it, the way a swap or an edit there is — it takes the routine's own numbers and
    // never becomes the baseline the regular sessions progress from. An exercise kept out by
    // hand (its ⋯ menu) is that exercise's own choice for today and is not passed on; a session
    // kept out as a whole (the header ⋮) takes the new one with it (joinSessionNoProg).
    const curEntry = A.entries[A.cur]
    const curRid = curEntry?.rid
    const routine = curRid ? S.routines.find(r => r.id === curRid) : null
    const freestyle = !routine
    const noProg = !freestyle && builtOutOfProgression(curEntry, routine)
    // Freestyle has no routine prescription to apply: show the last target in the config
    // sheet and carry its completed rows forward. A planned session uses its configured
    // target when progression is off, while progression-enabled sessions keep their path.
    const seed = freestyle ? freestyleConfig(sessionHistory(S), { id: ex.id, ...pickedExerciseConfig(ex.id, undefined, S) }) : null
    const commit = cfg => {
      if (focusMode) focusPointerEpoch.current++
      update(s => {
        // A planned session builds the exercise the way its routine would (prescription, reps
        // source, target); freestyle reproduces what you did last time (buildSessionEntry).
        const built = buildSessionEntry(s, ex.id, cfg, routine, curEntry)
        const insertAt = insertionIndexAfterCurrentUnit(supersetUnits(s.active.entries), s.active.cur, s.active.entries.length)
        // `addedInSession`: the finish summary offers to keep it in the routine (#592).
        s.active.entries.splice(insertAt, 0, joinSessionNoProg(s.active, { id: ex.id, ...built, ...(curRid ? { rid: curRid, addedInSession: true } : {}), ...(noProg ? { noProg: true, deload: true } : {}) }))
        s.active.cur = insertAt
        useUI.getState().shiftRestOwner(insertAt, 1)
      })
    }
    // The "+" on a picker row reads as "add this now" — routed through the same detail
    // sheet before, so it added nothing until you'd scrolled past it and found the real
    // button. Quick-add commits with the same default (or, freestyle, last-session) config
    // the sheet would have opened with; tapping the row still opens that sheet for anyone
    // who wants to set sets/reps first.
    if (quick) { commit(seed || pickedExerciseConfig(ex.id, undefined, S)); useUI.getState().toast(t('“{0}” added to {1}', exerciseNameText(ex), routine ? routine.name : t('Freestyle'))) }
    // The confirm names what it changes: this workout, never the routine behind it.
    else exConfigSheet(ex, null, commit, null, routine, seed, null, t('Add to this workout'), { freestyle: freestyle ? 'add' : false, elsewhere: true })
  })
  // Ending the session without saving it, from the Finish sheet. It used to end the header ⋯ as a
  // red trash too, right where the exercise ⋯ keeps Remove exercise, and after a hard session the
  // two got mixed up (#751). So the ⋯ has it only while nothing is ticked (#2070): started the
  // wrong day, nothing to lose yet. The first set takes it away again.
  // Named for the watch first: gone from its snapshot it would look finished, and be saved to Apple Health (#776).
  // The watch's own Discard (confirmed there) runs this too.
  const discardNow = () => { markDiscarded(useStore.getState().S.active?.id); update(s => { s.active = null }); stopRest(); stopWork(); nav('/home') }
  const discardWorkout = () => confirmSheet({
    title: t('Discard workout?'), message: t('The sets you logged in this session will be lost.'), confirmText: t('Discard'), danger: true,
    onConfirm: discardNow,
  })
  // Asked and answered are two moments: a set ticked in between (on a watch, or this very session
  // gone) leaves the workout alone.
  const nothingTicked = active => !!active && !active.editingWorkoutId && setsDoneActive(active) === 0
  const discardEmpty = () => {
    const id = useStore.getState().S.active?.id
    confirmSheet({
      title: t('Discard workout?'), message: t('No set is ticked yet, so it goes without a trace.'), confirmText: t('Discard'), danger: true,
      onConfirm: () => {
        const active = useStore.getState().S.active
        if (active && active.id === id && nothingTicked(active)) discardNow()
      },
    })
  }
  // Which gym this session is at (#808): small in the header, one tap to switch, only with two gyms
  // or more. A saved workout being edited shows where it was done and does not switch. Switching
  // mid-session asks first, then moves the sets not done yet onto that gym's plates and dumbbells.
  const gyms = gymsOf(S)
  const gymNow = activeGym(S)
  const gymSwitchable = !editing && !A.backfill && gyms.length > 1
  const sessionPin = gymNoteFor(sessionGymView(S))
  const gymShown = editing ? (A.gym?.name || null) : gymSwitchable && gymNow ? gymLabel(gymNow) : null
  const askSwitchGym = g => {
    if (!g || g.id === gymNow?.id) return
    confirmSheet({
      title: t('Switch to {0}?', gymLabel(g)),
      message: t('Sets you haven’t done yet move onto the plates, dumbbells and stacks there.'),
      confirmText: t('Switch'),
      onConfirm: () => {
        update(s => { switchGymLive(s, g.id) })
        useUI.getState().toast(t('Using {0} equipment', gymLabel(g)))
      },
    })
  }
  const openGymMenu = () => menuSheet({
    title: t('Gym'),
    items: gyms.map(g => ({ icon: 'house', label: gymLabel(g), on: g.id === gymNow?.id, onClick: () => askSwitchGym(g) })),
  })
  // The header ⋯, in groups: the settings you change at the gym first (their own sheet, the same
  // values as Settings), then what you do to this workout most: add an exercise, write the
  // session note, switch the layout. Adding a whole routine, renaming and keeping the session out
  // of progression are once-in-a-while and fold under More (v1.4.4). Discard is
  // here only while nothing is ticked (#2070); from the first set on it is the Finish sheet's (#751).
  // Layout here stays this session's own (s.active.workoutView); the settings sheet's Layout is
  // the saved one.
  // Pause (#976, lib/workout-pause.js): the workout clock stops, and so do the rest, a hold and its
  // count-in with their alerts. Resume picks them all up where they stood.
  const togglePause = () => {
    const ui = useUI.getState()
    if (isPaused(useStore.getState().S.active)) {
      update(s => { if (s.active) resumeWorkout(s.active) })
      ui.resumeAuto()
    } else {
      update(s => { if (s.active) pauseWorkout(s.active) })
      ui.pauseAuto()
    }
  }
  const openViewMenu = () => menuSheet({
    sections: [
      { items: [
        { icon: 'gear', accent: true, chevron: true, label: t('Workout settings'),
          sub: [S.restSec > 0 ? t('{0} rest', fmtRest(S.restSec)) : t('No rest timer'), S.sound ? t('Sound') : t('Silent')].join(' · '),
          onClick: workoutSettingsSheet },
      ] },
      { items: [
        canPause(A) && { icon: paused ? 'play' : 'pause', label: paused ? t('Resume workout') : t('Pause workout'),
          sub: paused ? undefined : t('The clock and the rest wait for you'), onClick: togglePause },
        A.backfill && A.entries.length > 0 && { icon: 'checkCircle', label: t('Mark all sets done'), onClick: markAllDone },
        { icon: 'plusCircle', label: t('Add exercise'), onClick: addExercise },
        units.length > 1 && !working && { icon: 'chevronsUpDown', label: t('Reorder exercises'),
          onClick: () => useUI.getState().openSheet(close => <ReorderSheet move={moveUnitTo} close={close} />) },
        { icon: 'note', label: A.note ? t('Edit session note') : t('Add session note'), onClick: sessionNoteSheet },
        { icon: 'layout', label: t('Layout'), sub: LAYOUT_LABEL[workoutView] || LAYOUT_LABEL.cards, onClick: openLayoutMenu },
      ] },
      { more: [{ items: [
        !editing && { icon: 'clipboard', label: t('Add routine'), sub: t('Bring another routine into this session'), onClick: addRoutineToSessionSheet },
        // A stretching routine's holds at the end (lib/stretch-routines.ts), when there is one.
        !editing && canAddStretchBlock(S) && { icon: 'stretch', label: t('Add a stretch block'), sub: t('Holds from a stretching routine, after your last exercise'), onClick: addStretchBlockSheet },
        { icon: 'pencil', label: t('Rename workout'), onClick: renameWorkoutSheet },
        !A.backfill && !editing && setsLeft > 0 && { icon: 'checkCircle', label: t('Mark all sets done'), sub: t('Logging after training? Ticks the rest in one go'), onClick: askMarkAllDone },
        gymSwitchable && { icon: 'house', label: t('Gym'), sub: gymNow ? gymLabel(gymNow) : t('Pick a gym'), onClick: openGymMenu },
        noProgSwitchable && { icon: 'chartLineSlash', label: t('Don’t count for progression'), sub: t('Every exercise in this workout'), on: sessionNoProg(A), onClick: toggleSessionNoProg },
      ] }] },
      { items: [nothingTicked(A) && { icon: 'trash', danger: true, label: t('Discard workout'), onClick: discardEmpty }] },
    ],
  })
  // An exercise's own rest, from its ⋯ menu: the default, no timer, or a time of its own, as on
  // its settings sheet. Like everything edited on the exercise from inside the session it is this
  // session's; the menu's Update routine offers to keep it.
  const openExerciseRest = idx => {
    const state = useStore.getState().S
    const entry = state.active?.entries?.[idx]
    if (!entry) return
    const activeId = state.active.id
    const entryId = entry.id
    const own = ownExerciseRest(entry.target)
    const setRest = sec => update(s => {
      const e = s.active?.id === activeId ? s.active.entries?.[idx] : null
      if (!e || e.id !== entryId) return
      const { restSec: _sec, restOff: _off, ...target } = e.target || {}
      e.target = sec == null ? target : sec > 0 ? { ...target, restSec: sec } : { ...target, restOff: true }
    })
    menuSheet({
      title: t('Rest for this exercise'),
      items: [
        { icon: 'timer', label: t('Default ({0})', fmtRest(state.restSec)), on: own == null, onClick: () => setRest(null) },
        { icon: 'pause', label: t('No timer'), on: own === 0, onClick: () => setRest(0) },
        // The wheel opens on the rest that applies now (#735), 0:00 on it is no timer.
        { icon: 'clock', label: t('Pick a time'), on: own > 0, onClick: () => durationSheet({
          title: t('Rest for this exercise'), value: restWheelValue(own, state.restSec), max: REST_MAX, off: t('No timer'),
          onDone: v => setRest(v > 0 ? v : 0),
        }) },
      ],
    })
  }
  const openProgressionSettings = idx => {
    const state = useStore.getState().S
    const entry = state.active?.entries?.[idx]
    if (!entry) return
    const activeId = state.active.id
    const entryId = entry.id
    const entryCount = state.active.entries.length
    // A combined session's entries each carry a `rid`; progression settings read from that
    // entry's own routine, not a session-wide one.
    const routine = state.routines.find(r => r.id === entry.rid)
    // The sheet opens at the plan's sets and reps rather than today's prescription (see
    // plannedConfigOf), so saving it unchanged rebuilds the rows the entry already has.
    const opened = plannedConfigOf(entry)
    exConfigSheet(exOr(entryId), opened, (saved, asOpened) => {
      // A field nobody edited stays as the entry had it (lib/slot-edit.ts); what its weight means is
      // stamped by the build below.
      const cfg = keepUntouched(opened, saved, asOpened, EDITOR_KEYS.filter(k => k !== 'dbLoad'))
      // Store updates clone the state tree. If this exact object is no longer at the captured
      // index, the list changed while the sheet was open; an id check alone cannot distinguish
      // duplicate occurrences of the same exercise, so fail closed before cloning again.
      // Every store write clones the tree (the bar-weight stepper inside this very sheet does
      // one), so object identity is useless here. Same workout, same list length and the same
      // exercise at the captured index is what "nothing shifted" means.
      const current = useStore.getState().S
      if (current.active?.id !== activeId || current.active.entries?.length !== entryCount || current.active.entries?.[idx]?.id !== entryId) return
      update(s => {
        const activeEntry = s.active?.id === activeId ? s.active.entries?.[idx] : null
        // The sheet may outlive its workout or entry. Never apply its result to whatever later
        // happens to occupy the same index.
        if (!activeEntry || activeEntry.id !== entryId) return
        const full = { ...cfg, id: activeEntry.id }
        // The group's own settings (name, rests, how it runs) ride on its members' targets and are
        // not the exercise sheet's to drop: edited on both members, the group lost them (#1656).
        if (activeEntry.sg) {
          for (const k of ['sgName', 'sgRest', 'sgGap', 'sgCircuit']) if (activeEntry.target?.[k] != null) full[k] = activeEntry.target[k]
        }
        // The weight the sheet showed is today's. Left as it was, it is not an edit of the plan's:
        // stamped as the plan, a later edit of the reps would restart from today's load as though
        // it had been typed in (nextPrescription), so the plan keeps its own.
        if ((cfg.weight || 0) === (opened.weight || 0) && dayPlanOf(activeEntry)?.weight != null) full.weight = dayPlanOf(activeEntry).weight
        const activeRoutine = s.routines.find(r => r.id === activeEntry.rid)
        // A config without a set count keeps the rows the session already has.
        if (!(full.sets > 0)) full.sets = activeEntry.sets.filter(x => !isWarmupRow(x)).length || 1
        // The sheet edits sets, reps, weight and warm-ups as well as the rule — so the rows are
        // rebuilt from the new config exactly the way the session start builds them (same reps
        // source, same prescription, same stamped target, and in a workout logged into the past the
        // same history from before its day), and only what you already logged is
        // kept in place (done warm-ups first, then done work sets, then the fresh remainder).
        // Without a prescription only in a routine kept out of progression: an exercise kept out
        // by hand keeps its prescription, so its Undo leaves the numbers it should count at.
        // A freestyle exercise (no routine) follows only a rule picked on it: without one it is
        // rebuilt at the numbers the sheet was saved with, never at a linear step nobody picked (#910).
        // An exercise edited for this day only stays that: held against the routine's own slot, its
        // numbers open as typed and the routine is not read as edited (lib/day-entry.ts).
        const mark = activeEntry.dayEdit
        const slotAt = mark ? routineSlotIndex(activeRoutine, s.active.entries, idx) : -1
        // null: put in for the day. A swap made in the workout is neither, it builds as ever.
        const own = !mark || !activeRoutine ? undefined
          : slotAt < 0 ? (activeEntry.swapFrom ? undefined : null)
            : mark.plan || mark.apart ? activeRoutine.ex[slotAt] : undefined
        const built = buildPlannedEntry(sessionHistory(s), full, activeRoutine, { own, onPlates: (cfg.weight || 0) === (opened.weight || 0), noProg: (!activeRoutine && !full.prog) || builtOutOfProgression(activeEntry, activeRoutine) })
        const fresh = built.sets
        // A per-side set with one side ticked is logged work too, not a row to rebuild.
        const logged = x => x.done || x.sides?.L?.done || x.sides?.R?.done
        const doneWarm = activeEntry.sets.filter(x => logged(x) && isWarmupRow(x))
        const doneWork = activeEntry.sets.filter(x => logged(x) && !isWarmupRow(x))
        const freshWarm = fresh.filter(isWarmupRow)
        const freshWork = fresh.filter(x => !isWarmupRow(x))
        activeEntry.target = built.target
        activeEntry.plan = built.plan
        activeEntry.planned = built.planned
        if (own) activeEntry.dayEdit = { ...dayMark(mark.at, dayDiff(own, full, activeRoutine), own, full), ...(mark.apart ? { apart: true } : {}) }
        if (built.carried) activeEntry.carried = true
        else delete activeEntry.carried
        if (built.racked) activeEntry.racked = true
        else delete activeEntry.racked
        activeEntry.sets = [...doneWarm, ...freshWarm.slice(doneWarm.length), ...doneWork, ...freshWork.slice(doneWork.length)]
      })
    }, null, routine, null, null, undefined, { freestyle: routine ? false : 'edit', keepOnClose: true })
  }

  // Remove a whole exercise from the session. The confirmation always asks first; in a
  // superset it asks WHICH exercise of the group to remove.
  const removeExercise = idx => { focusPointerEpoch.current++; removeActiveExercise(idx) }
  const confirmRemoveExercise = idx => {
    const e = A.entries[idx]
    if (!e) return
    const hasDone = (e.sets || []).some(s => s.done)
    confirmSheet({
      title: t('Remove {0}?', exerciseNameText(exOr(e.id))),
      message: hasDone
        ? t('The sets you logged for this exercise in this session will be lost.')
        : t('This removes the exercise from your current session.'),
      confirmText: t('Remove'), danger: true, onConfirm: () => removeExercise(idx)
    })
  }
  const removeExerciseSheet = () => {
    if (unit.length > 1) {
      useUI.getState().openSheet(close => (
        <div>
          <h3>{t('Remove exercise')}</h3>
          <div className="muted small" style={{ marginBottom: 12 }}>{t('Which exercise in this superset do you want to remove?')}</div>
          <div className="list">
            {unit.map(idx => <div key={idx} className="item" onClick={() => { close(); confirmRemoveExercise(idx) }}>
              <div className="grow"><div className={`tt ${exerciseNameClass(exOr(A.entries[idx]?.id))}`}>{exerciseNameFor(exOr(A.entries[idx]?.id))}</div></div>
              <Icon name="chevronRight" />
            </div>)}
          </div>
        </div>
      ))
    } else confirmRemoveExercise(cur)
  }

  // A timed set is held, not typed. The work timer records what was actually held — an early
  // finish logs 0:38 of a 0:45 target rather than crediting the full prescription — and then
  // checks the set off through the normal path, so rest, supersets and the finish prompt all
  // behave exactly as they do for a reps set.
  // `startedAt`/`auto`: a hold the chain started by itself when its count-in ended (lib/auto-holds.js).
  const startTimed = (idx, i, onFocusProgress, { startedAt = null } = {}) => {
    if (editing) return
    const e = A.entries[idx]
    // This tap may be the only one before the hold's countdown beeps (a timed first exercise):
    // get the audio context running while it still counts as a gesture (iOS, #152).
    unlock(S.sound)
    // How long to hold: the row's own seconds, unless it is carrying a plan from a hold that was
    // displaced before it finished. `sec` on a timed row is both the plan and the log, so writing
    // what a part-held set managed would otherwise become the next hold's target — 3 seconds of a
    // 30 second plank, and every hold after it is 3 seconds. planSec keeps the plan aside until
    // the row is held to the end, ticked, or given a duration you typed yourself, and it never
    // reaches S.workouts (lib/finish-workout.js).
    const plan = (!e.sets[i].done && e.sets[i].planSec) || e.sets[i].sec || 45
    const owner = { idx, i, id: e.id }
    // A hold of an exercise whose holds run themselves gets the chain's controls on its bar, also
    // when it was started by hand: after it the chain carries on by itself.
    const auto = autoHoldsFor(useStore.getState().S, e.target)
    useUI.getState().startWork(plan, exerciseNameText(exOr(e.id)), holdDone(owner, plan, onFocusProgress), owner, { startedAt, auto })
  }
  // What a hold hands back to its row: on its end, its Done, or a rest displacing it. Also bound
  // again to a hold restored after a reload (useUI.bindWork, below).
  const holdDone = (owner, plan, onFocusProgress) => (elapsed, { abandoned = false, chimed = false, endedAt = null, at = owner } = {}) => {
    // `at`: the row may have moved while the hold ran (a set copied or removed above it, an
    // exercise added above its own), so write to where it is now.
    const { idx, i } = at
    // A hold a rest displaced (useUI.abandonWork: a set ticked on another row, or another
    // exercise) keeps its seconds and nothing else. It is not a finish: the row stays unticked
    // and starts no rest, because the rest that displaced the hold is already counting down —
    // and the plan it was held against is put aside so the row still knows what it is asking for.
    if (abandoned) {
      // A row ticked by hand while its hold ran comes through here too — toggle starts the rest
      // that displaces the hold, so the hand-back lands on a row that is already ticked. It
      // still wants the seconds (that is what was held, not the target), but a finished row has
      // no use for a plan set aside.
      mutEntry(idx, en => { if (en.sets[i].planSec == null && !en.sets[i].done) en.sets[i].planSec = plan; en.sets[i].sec = elapsed })
      return
    }
    mutEntry(idx, en => { en.sets[i].sec = elapsed; delete en.sets[i].planSec })
    const restBefore = useUI.getState().timer
    if (!useStore.getState().S.active.entries[idx].sets[i].done) toggle(idx, i, undefined, { quiet: chimed, onFocusProgress })
    // Holds that run themselves (lib/auto-holds.js). A hold that ran out while the phone was locked
    // is heard of late: its set is logged at the time it ended and its rest started then, so the
    // rest is as far along as it would have been. With no rest after it, the next hold counts in.
    const late = endedAt && Date.now() - endedAt > 1000 ? endedAt : null
    if (late) mutEntry(idx, en => { if (en.sets[i]?.done) en.sets[i].at = late })
    const rest = useUI.getState().timer
    if (rest && rest !== restBefore && !rest.ready && !rest.paused) { if (late) useUI.getState().backdateRest?.(late); return }
    useUI.getState().autoAfterHold?.(late || Date.now(), { forIdx: idx, forSet: i })
  }
  // What the chain needs from this screen (store/useUI.js bindAuto): the next hold that starts by
  // itself, the move to its exercise, its start, and the holds after it for the locked phone.
  const timedAt = idx => {
    const live = useStore.getState().S.active
    const en = live?.entries?.[idx]
    return !!en && modeOf({ ...(en.target || {}), id: en.id }) === 'time'
  }
  const autoStartRef = useRef(null)
  autoStartRef.current = (owner, startedAt) => {
    const live = useStore.getState().S.active
    const en = live?.entries?.[owner.idx]
    // Only the set it counted in for, while it is still that one and still open.
    if (!en || en.id !== owner.id || !en.sets?.[owner.i] || en.sets[owner.i].done || useUI.getState().work) return
    startTimed(owner.idx, owner.i, undefined, { startedAt })
  }
  // The switch pause of a per-side hold ran out with nothing counting in (holds that start by
  // themselves count the other side in on their own, lib/auto-holds.js): the pause belongs to the
  // set you started, so its other side starts now instead of waiting for Play (#1854, thanks
  // @dagov42 in #1936). Never over a hold or count-in already running, never on a done row, and
  // not after Stop auto, which asked for every start to be a tap.
  const otherSideRef = useRef(null)
  otherSideRef.current = (tm, startedAt) => {
    const ui = useUI.getState()
    if (ui.work || ui.countIn || ui.timer) return
    const live = useStore.getState().S.active
    if (!live || live.autoHoldsOff === true || live.editingWorkoutId || live.backfill) return
    if (!timedAt(tm.forIdx)) return
    const j = openSideOf(live.entries?.[tm.forIdx]?.sets, tm.forSet)
    if (j >= 0) startTimed(tm.forIdx, j, undefined, { startedAt })
  }
  useEffect(() => useUI.getState().bindAuto?.({
    peek: () => {
      const live = useStore.getState().S
      const next = nextAutoHold(live, timedAt)
      return next && { ...next, label: exerciseNameText(exOr(next.id)) }
    },
    // After a switch pause: the other side of its own set, not whatever the marker's exercise has
    // next (#2073). null while that side is to do but waits for its tap, undefined with none left.
    sideOwner: tm => {
      const next = sideHoldAfter(useStore.getState().S, tm, timedAt)
      return next && { ...next, label: exerciseNameText(exOr(next.id)) }
    },
    focus: owner => { if (!owner.current) update(s => { if (s.active && s.active.entries?.[owner.idx]?.id === owner.id) s.active.cur = owner.idx }) },
    startHold: (owner, startedAt) => autoStartRef.current?.(owner, startedAt),
    otherSide: (tm, startedAt) => otherSideRef.current?.(tm, startedAt),
    forecast: owner => forecastHolds(useStore.getState().S, owner, { isTimed: timedAt, switchSec: SWITCH_SIDES_SEC }),
    stop: () => update(s => { if (s.active) s.active.autoHoldsOff = true }),
  }), [])
  // A hold that came back from a reload has no handler yet: this screen gives it its own.
  const holdDoneRef = useRef(holdDone)
  holdDoneRef.current = holdDone
  useEffect(() => {
    useUI.getState().bindWork?.(wk => (...a) => holdDoneRef.current(wk.owner, wk.total)(...a))
  }, [])

  // `quiet`: the hold that ticks this set has just ended with the chime and its buzz pattern
  // (store/useUI.js). The tick's own beep would sound over the chime's first note and clip it,
  // and its short buzz would cut the pattern off: a new vibrate call replaces the running one.
  // A set that just set a record (lib/set-records.js) gets its own buzz and, with sounds on, two
  // bright notes after the tick's beep: the trophy on the row says which record it was.
  const cheerRecord = (idx, i) => {
    const st = useStore.getState().S
    const e = st.active?.entries?.[idx]
    if (!e || !liveRecordsOn(st) || modeAt(idx) !== 'reps') return
    const formula = formulaOf(st)
    const kinds = entryRecords(e, recordBaseline(sessionHistory(st), e.id, { as: entryDbLoad(e), formula }), formula)[i] || []
    if (!kinds.length) return
    vibrate([40, 60, 40, 60, 120])
    if (recordSoundOn(st)) { beep(st.sound, 1320, 0.1, 0.14); beep(st.sound, 1760, 0.22, 0.26) }
    // Spoken cues (Settings → Timer alerts → Voice): the style's line for a record, or a clip.
    cues.record()
  }
  const toggle = (idx, i, side, { quiet = false, onFocusProgress } = {}) => {
    // Ticking a set ends the typing in that row: drop the keyboard before the rest timer, the
    // effort sheet or the next exercise moves in. WebKit keeps the input focused across the
    // button tap, and a focused input with its keyboard gone is what leaves the tab bar
    // mid-screen on iOS (lib/viewport-guard.js).
    if (typeof document !== 'undefined') { const a = document.activeElement; if (a && (a.tagName === 'INPUT' || a.tagName === 'TEXTAREA')) a.blur?.() }
    const m = modeAt(idx)
    const cardioEntry = m === 'cardio'
    let exJustDone = false, workoutDone = false, checked = false
    update(s => {
      const e = s.active.entries[idx]
      // A per-side tick flips just that side; the row's own `done` (both sides) is then
      // recomputed by toggleSide, so every completion check below still reads a single boolean.
      if (side) e.sets[i] = toggleSide(e.sets[i], side)
      else e.sets[i].done = !e.sets[i].done
      checked = e.sets[i].done
      // When the work happened, for the session's end (lib/finish-workout.js sessionEnd).
      if (!editing && (side ? e.sets[i].sides[side].done : checked)) e.sets[i].at = Date.now()
      // A finished row has no use for a plan set aside by a hold that did not finish.
      if (checked && e.sets[i].planSec != null) delete e.sets[i].planSec
      if (e.sets[i].done && !editing) {
        // A set logged while paused (#976): you are back, and so is the clock.
        if (isPaused(s.active)) resumeWorkout(s.active)
        if (!quiet) { beep(S.sound, 1040, 0.12); vibrate(30) }
        // The unit that owns the ticked set — not the marked one. Since !92 the marker no longer
        // follows a finished exercise, and in list mode any exercise can be worked on, so judging
        // the marker's unit here declared the workout complete after one set elsewhere.
        const liveUnits = supersetUnits(s.active.entries)
        const ownUnit = unitOf(liveUnits, idx)
        const unitDone = ownUnit.every(ui => s.active.entries[ui].sets.every(x => x.done))
        if (unitDone) workoutDone = !nextUnfinishedUnit(s.active.entries, liveUnits, idx)
        if (e.sets.every(x => x.done)) {
          exJustDone = true
          // topW is captured now; exWeights only at the finish (doFinishWorkout), so a typo you
          // correct before finishing, or a discarded workout, never becomes the remembered best.
          e.topW = bestWeightForEntry(e) || null
        }
      }
    }, true)
    if (editing) return
    if (checked && !quiet) cheerRecord(idx, i)
    if (workoutDone) workoutCompleteSheet()
    else if (exJustDone && cardioEntry) useUI.getState().toast(t('Cardio logged'))
    else if (exJustDone && m === 'time') useUI.getState().toast(t('Hold logged'))

    // One side of a per-side reps set ticked, the other still to go: the set's own rest when it
    // has one ("Rest after this set", #853), else the exercise's break between sides
    // (sideRestFor); none otherwise, as before.
    if (side && !checked) {
      const sets = useStore.getState().S.active?.entries[idx]?.sets
      const row = sets?.[i]
      const other = side === 'L' ? 'R' : 'L'
      if (row?.sides?.[side]?.done && !row.sides[other]?.done) {
        const ownSec = ownSetRest(sets[setSpanAt(sets, i)[0]])
        const pause = sideRestFor(useStore.getState().S.active.entries[idx].target, { timed: false, ownSec })
        if (pause > 0) startRest(pause, idx, { kind: 'switch', forSet: i })
      }
    }
    // Only progress beyond this exercise's high-water mark may navigate or change rest. This
    // prevents an uncheck/re-check of finished work from replaying the flow side effects.
    const fresh = useStore.getState().S.active
    if (fresh && checked && fresh.entries[idx]) {
      const progress = setProgressHighWater(fresh.entries[idx], progressHighWater.current[idx] || 0)
      progressHighWater.current[idx] = progress.highWater

      const freshUnits = supersetUnits(fresh.entries)
      const freshUnit = freshUnits.find(u => u.includes(idx))
      const freshUnitDone = freshUnit?.every(ui => fresh.entries[ui].sets.every(x => x.done))
      const nextUnit = freshUnitDone ? nextUnfinishedUnit(fresh.entries, freshUnits, idx) : null
      const freshWorkoutDone = freshUnitDone && !nextUnit
      // The rest this set has earned: the exercise's own restSec when it set one, the global
      // timer when it did not, and the longest of the group's across a superset (issue #10).
      // Resolved once here so every branch below times the same break.
      // A pyramid set may carry its own rest, standing in for the exercise's (pyramidRestFor).
      const setRest = { idx, sec: pyramidRestFor(fresh.entries[idx].target, fresh.entries[idx].sets, i) }
      const restSec = restSecFor(fresh.entries, freshUnit || [idx], S.restSec, setRest)
      // A warm-up ramp set may rest shorter than a work set (the exercise's warmupRestSec, else the
      // profile's); the last ramp set, into the first work set, still gets the working rest.
      // A set given its own rest in its menu (#609) keeps it, whatever the exercise would rest.
      const ownRest = ownSetRest(fresh.entries[idx].sets[setSpanAt(fresh.entries[idx].sets, i)[0]])
      let restAfter = ownRest ?? warmupRestSecFor(fresh.entries[idx], i, restSec, useStore.getState().S.warmupRestSec)
      // The exercise is done and another follows: the rest into it may be a transition of its
      // own (D#487), the exercise's or the profile's. A set given its own rest still keeps that.
      if (ownRest == null && freshUnitDone && nextUnit) {
        const into = transitionRestFor(fresh.entries, freshUnit || [idx], useStore.getState().S.nextRestSec)
        if (into !== null) restAfter = into
      }

      // A re-check of finished work must not navigate or reopen a sheet, but it may still owe
      // you a rest — see restOnRecheck, and the other half of issue #3. A rest that already ran
      // out and only shows Ready is not running: it has nothing left to time. A paused one is
      // still the rest you are in, held on purpose, and a re-check leaves it as it is.
      if (!progress.isNew) {
        const rest = useUI.getState().timer
        const flow = freshUnit?.length > 1 ? supersetFlowStep(fresh.entries, freshUnit, idx, i) : null
        const roundDone = !(freshUnit?.length > 1) || !!(flow?.roundDone || flow?.warmup)
        if (restOnRecheck({ timerRunning: !!(rest && !rest.ready), unitDone: freshUnitDone, lastUnit: freshWorkoutDone, roundDone })) startRest(restAfter, idx, { forSet: i, rest: restKindAfter({ row: fresh.entries[idx].sets[i], unitDone: freshUnitDone, superset: (freshUnit?.length || 0) > 1 && !flow?.warmup }) })
        return
      }

      // With finished exercises folding away in the list, the one you just finished does too: the
      // marker moves on to what is left, so the open unit is the next thing to do (Discord: "view
      // only what I have yet to do"). The scroll anchor holds what is on screen while it folds,
      // and revealCur brings the next exercise up if it was left low on the screen. Only on new
      // progress, never on a re-tick, and never in the other layouts, where the marker stays put.
      if (foldOn && freshUnitDone && nextUnit && freshUnit?.includes(fresh.cur)) {
        revealCur.current = true
        update(s => { if (s.active) s.active.cur = nextUnit[0] })
      }

      // "Right away" (#1360): the next exercise is on screen while the rest after the last set runs,
      // to set it up. Focus moves on by itself (onFocusProgress) unless the set was ticked elsewhere.
      if (freshUnitDone && nextUnit && !listMode && !(focusMode && onFocusProgress)
        && nextExerciseMode(useStore.getState().S) === 'now' && freshUnit.includes(fresh.cur)) {
        update(s => { if (s.active) s.active.cur = nextUnit[0] })
      }

      // Between the two sides of one timed per-side set (a side plank's left, then its right):
      // a short "Switch sides" pause instead of the set's whole rest, which comes once both
      // sides are held (owner's call). A rest switched Off stays off.
      const rows = fresh.entries[idx].sets
      const partner = m === 'time' ? openSideOf(rows, i) : -1
      if (partner >= 0) {
        const pause = sideRestFor(fresh.entries[idx].target, { timed: true, restAfter, switchSec: SWITCH_SIDES_SEC })
        // Focus goes along: the other side may start by itself after the pause, so its card shows
        // whatever is open, and the other side itself when nothing starts it.
        if (pause > 0) { startRest(pause, idx, { kind: 'switch', forSet: i }); onFocusProgress?.({ unitDone: false, side: true }); return }
        // "No timer" between sides, or no rest at all: straight on to the other side, the set's rest
        // still to come. A superset goes to its partner once both sides are held, not after one.
        stopRest()
        onFocusProgress?.({ unitDone: false, side: true, setIdx: partner })
        return
      }

      // Singleton units are ordinary exercises: they rest between sets and after the closing
      // one (also when the next exercise starts with warm-ups, #853), and never enter superset
      // navigation.
      // stopRest() first so a rest that belongs after this set replaces the one that was running.
      if (freshUnitDone) stopRest()
      if (!freshUnit || freshUnit.length <= 1) {
        if (restAfterSet({ unitDone: freshUnitDone, lastUnit: freshWorkoutDone })) startRest(restAfter, idx, { forSet: i, rest: restKindAfter({ row: fresh.entries[idx].sets[i], unitDone: freshUnitDone }) })
        onFocusProgress?.({ unitDone: freshUnitDone })
        return
      }

      const step = supersetFlowStep(fresh.entries, freshUnit, idx, i)
      if (!step) { onFocusProgress?.({ unitDone: freshUnitDone }); return }
      if (step.unitDone) {
        if (nextUnit?.length) startRest(restAfter, idx, { forSet: i, rest: 'exercise' })
      } else {
        if (step.nextIdx != null) update(s => { if (s.active) s.active.cur = step.nextIdx })
        // A round's rest announces what comes after it; between members there is no rest, so
        // the member that is next gets said here instead, or a circuit says only its first
        // exercise (#1210). A superset given a short rest between its members (#1656) times
        // that instead, and the rest says the next member as any rest does. A set given its own
        // rest in its menu (#609) keeps it there too; its "No timer" means no gap.
        const gap = step.roundDone ? 0 : supersetGapRest(fresh.entries, freshUnit, idx, i)
        // A warm-up rests like one outside a superset, before the rounds begin (#2051).
        if (step.warmup) {
          startRest(restAfter, idx, { forSet: i, rest: 'warmup' })
          if (!(restAfter > 0) && step.nextIdx != null) cues.movedOn(idx, i)
        } else if (step.roundDone) startRest(restAfter, idx, { forSet: i, rest: 'superset' })
        else if (gap > 0 && ownRest !== 0) startRest(ownRest ?? gap, idx, { forSet: i, rest: 'work' })
        else {
          // No rest here, so a finished one still counting on would time the lifting (#2063).
          if (useUI.getState().timer?.ready) stopRest()
          if (step.nextIdx != null) cues.movedOn(idx)
        }
      }
      onFocusProgress?.({ unitDone: freshUnitDone })
    }
  }
  // A tap that ticks a set whose weight or reps look mistyped (300 for 30, 8 for 80; see
  // lib/typo-check.js) asks first: what you tick becomes last time, the next target and maybe a
  // PR. Fix it leaves the set unticked to correct; Log as typed ticks it. Only a tick by hand in
  // a live session: never an untick, a hold's timer, the watch, or a saved workout being edited.
  const checkedToggle = (idx, i, side, opts) => {
    // Held against the exercise's own numbers, in its own unit (#657).
    const live = useStore.getState().S
    const st = exView(live, live.active?.entries?.[idx]?.id)
    const e = st.active?.entries?.[idx]
    const row = side ? e?.sets?.[i]?.sides?.[side] : e?.sets?.[i]
    if (editing || !row || row.done || modeAt(idx) !== 'reps') return toggle(idx, i, side, opts)
    const last = lastEntryFor(st, e.id, e.rid)
    const odd = oddValues(row, bestsFor(gymSplitView(st, e.id).workouts, e.id), {
      unit: st.unit, assisted: isAssisted(e.id), last: lastRowFor(last?.workSets || last?.sets, e.sets, i, side),
      planned: plannedLongReps(e.target, e.sets, i, side),
    })
    if (!odd.length) return toggle(idx, i, side, opts)
    const kg = v => isoRun(fmtPlate(v) + ' ' + st.unit)
    const say = ({ f, typed, ref, low }) => f === 'w'
      ? (low ? t('Weight: {0} is under a third of last time’s {1}.', kg(typed), kg(ref)) : t('Weight: {0} is more than twice your heaviest, {1}.', kg(typed), kg(ref)))
      : (low ? t('Reps: {0} is under a third of last time’s {1}.', typed, ref) : t('Reps: {0} is more than twice your most, {1}.', typed, ref))
    confirmSheet({
      title: t('Is that right?'),
      message: odd.map(say).join(' '),
      confirmText: t('Fix it'),
      cancelText: t('Log as typed'),
      onCancel: () => toggle(idx, i, side, opts),
    })
  }
  // The Apple Watch ticks sets through this same toggle (lib/watch-sync.js): the weight and reps it
  // logged go into the row first, then the tick runs as if tapped here (rest, high-water mark, the
  // end-of-workout sheet). A row already ticked only takes the numbers.
  const toggleRef = useRef(toggle)
  toggleRef.current = toggle
  // The time is the watch's: the phone may hear of the set much later (lib/finish-workout.js
  // sessionEnd reads the sets' times). The watch's Finish runs the phone's Finish and save.
  useEffect(() => bindWatchActions({
    setDone: (idx, i, { w, r, sec, side, at, hr, rpe, rir, restEnd }) => {
      if (useStore.getState().S.active?.editingWorkoutId) return   // a saved workout being edited is not the session
      const now = useStore.getState().S.active?.entries?.[idx]?.sets?.[i]
      // One side of a per-side set (a unilateral exercise): that side's numbers and its own tick.
      const oneSide = side && isSideSet(now) ? side : null
      const wasDone = oneSide ? now.sides[oneSide].done : now?.done
      // The same set ticked here after the watch did: the later tick wins, the heart rate still lands.
      // The effort the watch logged (lib/watch-sync.js effortFrom): RPE or RIR, never both.
      const eff = rpe != null ? ['rpe', rpe] : rir != null ? ['rir', rir] : null
      // The rest is decided on its own, by its stamp, whoever's numbers win the set: the rest the
      // watch started for this tick (restEnd) is the phone's too unless the rest changed here
      // since (lib/watch-sync.js watchTickRest). A watch that does not say: the lag rule, and only
      // for a rest this tick started here.
      const wid = useStore.getState().S.active?.id
      const restFor = (before, timer) => applyRestStep(useUI, watchTickRest({ before, timer, at, restEnd, restAt: restAtFor(wid) }), { wid, at: at || Date.now() })
      const watchRest = () => { if (restEnd !== undefined) { const tm = useUI.getState().timer; restFor(tm, tm) } }
      if (wasDone && at && setStamp(now) > at) {
        if (hr) mutEntry(idx, en => { if (en.sets[i]) en.sets[i].hr = hr })
        // the phone's rating wins, the watch's only fills a set that has none
        if (eff && !oneSide && now.rpe == null && now.rir == null) mutEntry(idx, en => { if (en.sets[i]) en.sets[i][eff[0]] = eff[1] })
        watchRest()
        return
      }
      mutEntry(idx, en => {
        const set = en.sets[i]
        if (!set) return
        if (oneSide) {
          if (w != null) en.sets[i] = setSideField(en.sets[i], oneSide, 'w', w)
          if (r != null) en.sets[i] = setSideField(en.sets[i], oneSide, 'r', r)
          if (eff) en.sets[i] = setSideField(en.sets[i], oneSide, eff[0], eff[1])
          return
        }
        if (w != null) set.w = w
        if (r != null) set.r = r
        if (sec != null) set.sec = sec   // a hold: the seconds it lasted on the watch
        if (eff) { delete set.rpe; delete set.rir; set[eff[0]] = eff[1] }
      })
      if (!wasDone) {
        const before = useUI.getState().timer
        toggleRef.current(idx, i, oneSide || undefined)
        // The rest is the watch's: it ends when the one the watch started for this set ends (or
        // there is none when the watch started none), counted from the tick at the wrist for a
        // watch that does not say (restLagSec), so a set done long ago starts no rest here now.
        // A rest changed here after that tick stands. Over already: stopped, not skipped (a skip
        // would count a hold in that nobody is about to do).
        restFor(before, useUI.getState().timer)
      } else watchRest()
      if (at || hr) mutEntry(idx, en => { const set = en.sets[i]; if (!(oneSide ? set?.sides?.[oneSide]?.done : set?.done)) return; if (at) set.at = at; if (hr) set.hr = hr })
    },
    finish: opts => { if (!useStore.getState().S.active?.editingWorkoutId) finishWorkoutNow(opts) },
    discard: () => { if (!useStore.getState().S.active?.editingWorkoutId) discardNow() },
    // The watch ended the workout as forgotten while it was being logged here (#904): kept running.
    idleKept: () => useUI.getState().toast(t('Your watch thought this workout was forgotten. It keeps going here.')),
  }), [])

  // The Lock Screen's Done (lib/live-activity.js) ticks its set through this same toggle, as if
  // tapped here (rest timer, high-water mark, the end-of-workout sheet). The time is the tap's: the
  // page may hear of it much later (lib/finish-workout.js sessionEnd reads the sets' times), and so
  // is the rest's start.
  const liveToggleRef = useRef(toggle)
  liveToggleRef.current = toggle
  // Log set from the notification, the Lock Screen or the Home Screen widget names a row, not a
  // side. On a per-side row that tick has to be its open sides' own ticks: a bare toggle marked the
  // row done with R still open, so the screen showed R unticked while the notification moved on
  // to the next set (QA66).
  const tickRowRef = useRef(null)
  tickRowRef.current = (idx, i, opts) => {
    const row = useStore.getState().S.active?.entries?.[idx]?.sets?.[i]
    const open = row && isSideSet(row) ? ['L', 'R'].filter(k => !row.sides?.[k]?.done) : []
    if (open.length) open.forEach(k => liveToggleRef.current(idx, i, k, opts))
    else liveToggleRef.current(idx, i, null, opts)
  }
  // − and + from a live widget on a plain set: this screen's own setter (cascade, warm-up ramp),
  // in the exercise's unit; a per-side set is left to lib/live-activity.js applyAdjust.
  const liveMoreRef = useRef(null)
  liveMoreRef.current = {
    addSet,
    togglePause,
    finish: () => { if (!useStore.getState().S.active?.editingWorkoutId) finishWorkoutSheet({ onDiscard: discardWorkout }) },
    adjust: (idx, i, field, v) => {
      const st = useStore.getState().S
      const e = st.active?.entries?.[idx]
      const row = e?.sets?.[i]
      if (!row || row.done || row.sides) return false
      if (field === 'w') setField(idx, i, 'w', shownWeight(st, e.id, v))
      else if (field === 'r') setField(idx, i, 'r', Math.max(0, Math.round(v)))
      else if (field === 'e') {
        const sc = EFFORT[effortOf(st)]
        if (!sc) return false
        mutEntry(idx, en => { const x = en.sets[i]; if (!x) return; delete x.rir; delete x.rpe; if (v >= 0) x[sc.f] = v })
      } else return false
      return true
    },
  }
  // Log set on the Home Screen widget: the same tick, once the widget's numbers are in the row
  // (lib/widget-logger.js puts them there first).
  useEffect(() => bindWidgetActions({
    setDone: (idx, i, { at }) => {
      const A = useStore.getState().S.active
      if (!A || A.editingWorkoutId || A.entries?.[idx]?.sets?.[i]?.done) return
      tickRowRef.current(idx, i, { quiet: true })
      if (at) mutEntry(idx, en => { const set = en.sets[i]; if (set?.done) set.at = at })
    },
  }), [])
  useEffect(() => bindLiveActions({
    setDone: (idx, i, { at }) => {
      const A = useStore.getState().S.active
      if (!A || A.editingWorkoutId || A.entries?.[idx]?.sets?.[i]?.done) return
      const restBefore = useUI.getState().timer
      // Log set on a hold that is running: the hold ends there, with what was held up to the tap.
      const wk = useUI.getState().work
      if (wk?.owner && wk.owner.idx === idx && wk.owner.i === i && useUI.getState().finishWorkEarly) { useUI.getState().finishWorkEarly(at || Date.now()); return }
      tickRowRef.current(idx, i)
      if (!at) return
      mutEntry(idx, en => { const set = en.sets[i]; if (set?.done) set.at = at })
      // The rest this tick started began at the tap, which the Lock Screen has been counting
      // down since: heard of late, it is shortened by that much, or over already.
      const rest = useUI.getState().timer
      const late = Math.floor((Date.now() - at) / 1000)
      if (late > 1 && rest && rest !== restBefore && !rest.ready && !rest.paused) useUI.getState().addRest(-late)
    },
    // Next exercise and Skip rest: what this screen's own Next and the rest bar's Skip do.
    next: idx => update(s => { if (s.active && !s.active.editingWorkoutId && s.active.entries?.[idx]) s.active.cur = idx }),
    restSkip: () => (useUI.getState().skipRest || useUI.getState().stopRest)(),
    // Stop auto on the Lock Screen: the chain ends, as with the bar's own button.
    autoStop: () => useUI.getState().stopAuto?.(),
    timer: () => useUI.getState().timer,
    // The live widget's other buttons (Settings > Workout > Live widget), each what its twin here does.
    restAdd: sec => useUI.getState().addRest(sec),
    addSet: idx => liveMoreRef.current.addSet(idx),
    pause: on => { if (on !== isPaused(useStore.getState().S.active)) liveMoreRef.current.togglePause() },
    finish: () => liveMoreRef.current.finish(),
    adjust: (idx, i, field, v) => liveMoreRef.current.adjust(idx, i, field, v),
  }), [])

  // After the finished exercise folded away (toggle, above), or a stretch block was added behind a
  // finished workout: the new current one is the next thing to do, so its name and its first open
  // set belong on screen, above the rest bar. Where they are already, the page stays put; else it
  // glides up under the header, and further when a full-size animation would still keep the set
  // below the bar. Never while the person scrolls or drags. Run after a closing sheet has put the
  // page back (the effort picker ticks the set as it closes).
  const revealCur = useRef(false)
  const pageHeld = useRef(null)
  useEffect(() => {
    if (!listMode) return
    const watch = pageHeld.current = watchPageHeld()
    return () => { watch.stop(); pageHeld.current = null }
  }, [listMode])
  const lenBefore = useRef(A.entries.length)
  useEffect(() => {
    const len = lenBefore.current
    lenBefore.current = A.entries.length
    // Everything was done and something was added at the end: the marker went to the first of it
    // (sheets.jsx, AddRoutineToSession).
    if (len > 0 && A.entries.length > len && cur === len && A.entries.slice(0, len).every(e => e.sets.every(x => x.done))) revealCur.current = true
    if (!revealCur.current) return
    revealCur.current = false
    if (!listMode) return
    return afterScrollRestore(() => {
      const el = listRef.current?.querySelector('.wl-unit.cur')
      if (!el || typeof el.getBoundingClientRect !== 'function' || pageHeld.current?.held()) return
      const screen = window.innerHeight || 0
      if (!screen) return
      const top = el.getBoundingClientRect().top
      const under = hdrRef.current?.getBoundingClientRect?.().bottom || 0
      const open = (el.querySelector(`.ss-ex[data-exidx="${shown.current.cur}"]`) || el).querySelector('.setrow:not(.done)')
      const row = (open?.closest('.setrow-side') || open)?.getBoundingClientRect()
      if (!row) { if (top < under || top > screen * 0.55) scrollToUnit(el, true); return }
      // 16: the page's own gap, and as far as the rest bar still slides up when it has just come.
      const bar = document.getElementById('timer')?.getBoundingClientRect().top
      const floor = (bar > 0 ? Math.min(bar, screen) : screen) - 16
      if (top >= under && row.bottom <= floor) return
      const toCard = top - under - 16
      if (row.bottom - toCard <= floor) { scrollToUnit(el, true); return }
      const by = Math.min(row.bottom - floor, row.top - under - 8)
      const still = typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches
      window.scrollTo({ top: (window.scrollY || 0) + by, behavior: still ? 'instant' : 'smooth' })
    })
  }, [cur, A.entries.length])
  // Folded or unfolded mid-set (lib/workout-wide.js): the page is laid out anew under the same
  // scroll position, so what you were at comes back: the field you type in, else the next open set.
  const wasWide = useRef(wide)
  useEffect(() => {
    if (wasWide.current === wide) return
    wasWide.current = wide
    const root = hdrRef.current?.parentElement
    const typing = document.activeElement?.matches?.('input,textarea') && root?.contains(document.activeElement) ? document.activeElement : null
    const card = root?.querySelector('.wl-unit.cur') || root?.querySelector('.workout-swipe-card')
    const open = card?.querySelector('.focus-set, .setrow:not(.done)')
    const el = typing || open?.closest('.setrow-side') || open
    if (!el || typeof el.scrollIntoView !== 'function') return
    const under = listMode ? hdrRef.current.getBoundingClientRect().bottom : 0
    if (!rowOnScreen(el) || el.getBoundingClientRect().top < under) el.scrollIntoView({ block: 'center', behavior: 'instant' })
  }, [wide])
  // Brings a list unit to the top of the screen, under the pinned header. The header grows when
  // the name wraps and by the chip row, so the unit's scroll margin (index.css) is fed its height
  // as it is right now. A jump the eye should follow glides, unless the system asks for less motion.
  const scrollToUnit = (el, glide) => {
    if (!el || typeof el.scrollIntoView !== 'function') return
    const hdrH = hdrRef.current?.offsetHeight
    if (hdrH) listRef.current?.style.setProperty('--whdr-h', hdrH + 'px')
    const still = typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches
    el.scrollIntoView(glide && !still ? { block: 'start', behavior: 'smooth' } : { block: 'start' })
  }
  // A tap on a chip at the top (#323). Cards and Focus show one unit, so the chip makes it the one
  // on screen: the marker moves because you asked it to, never on its own. The list already shows
  // every unit, so there the chip scrolls to it and lights up, and "Current" stays where it was,
  // the same as scrolling there by hand; the frame wait is the one opening the list uses (above).
  const pickChip = chip => {
    if (listMode) {
      setVisibleExercise(chip.unit[0])
      chipHold()
      // A folded unit opens as you jump to it: you tapped it to see it.
      if (collapsed.has(chip.key)) setUnitOpen(chip.key, true)
      const go = () => scrollToUnit(listRef.current?.querySelector(`.wl-unit[data-unit-key="${chip.key}"]`), true)
      if (window.requestAnimationFrame) window.requestAnimationFrame(go)
      else window.setTimeout(go, 0)
      return
    }
    if (chip.unit.includes(cur)) return
    update(s => { if (s.active) s.active.cur = chip.unit[0] })
  }
  // What the session hits so far (#670). It rides at the end of the chip row, which is taller
  // than it and scrolls sideways anyway, so it costs no height; the header bar has no width to
  // spare on a phone (a second line under the name). With the chips off it sits in the header.
  const sessionMap = wc.muscleMap ? <SessionMapButton entries={A.entries} body={S.body} /> : null
  const chipRow = wc.exerciseChips && A.entries.length > 0
    ? <div className="wchips-row"><WorkoutChips entries={A.entries} cur={listMode ? visibleExercise : cur} onPick={pickChip} />{sessionMap}</div>
    : null

  // Hardware keys (issue #133, lib/workout-keys.js): Space or Enter ticks the next set, ← and →
  // switch exercise. The listener is added once and calls the handler of the latest render, so
  // toggle() and navigateUnit() always see the session as it is now.
  const tabbed = useRef(false)
  const onKey = useRef(null)
  // In the list the "current" exercise can be off screen. A key that moves it brings it into
  // view the way opening the list does; ticking and tapping never scroll it (see above).
  const showCurrent = () => {
    if (!listMode) return
    const scroll = () => scrollToUnit(listRef.current?.querySelector('.wl-unit.cur'))
    // After the render that moves the marker, as the effect above waits for its frame.
    if (window.requestAnimationFrame) window.requestAnimationFrame(scroll)
    else window.setTimeout(scroll, 0)
  }
  const tickNext = () => {
    // A hold being timed: the key is its "Done", which logs what was actually held, once the
    // hold has run past its first moments (HOLD_KEY_GRACE_MS).
    const work = useUI.getState().work
    if (work) {
      if (Date.now() - (work.endsAt - work.total * 1000) >= HOLD_KEY_GRACE_MS) useUI.getState().finishWorkEarly()
      return true
    }
    const fresh = useStore.getState().S.active
    const next = nextOpenSet(fresh?.entries, fresh?.cur)
    if (!next) return true
    // The exercise on screen is finished: this press brings up the next one, and the one after
    // ticks its set. A key never logs a set for an exercise that was not in front of you.
    if (!next.current) { focusUnit(next.idx); showCurrent(); return true }
    // A timed set is started rather than ticked, as its play button does; the timer ticks it.
    if (!next.side && modeAt(next.idx) === 'time') startTimed(next.idx, next.i)
    else checkedToggle(next.idx, next.i, next.side)
    return true
  }
  onKey.current = event => {
    // A sheet on top owns the keyboard (Escape closes it, Enter confirms in it).
    if (useUI.getState().sheets.length) return false
    const action = workoutKeyAction(event, { tabbed: tabbed.current, rtl: document.documentElement.dir === 'rtl' })
    if (!action) return false
    event.preventDefault()
    if (action !== 'tick') { navigateUnit(action === 'next' ? 1 : -1); showCurrent(); return true }
    return tickNext()
  }
  useEffect(() => {
    // A Space that ticked must not also press the button a click left focus on. Preventing the
    // keydown is enough for Chrome; Firefox presses a button on the keyup, so that goes too.
    let spaceTaken = false
    const down = event => {
      if (event.key === 'Tab') { tabbed.current = true; return }
      const taken = onKey.current?.(event) === true
      if (event.key === ' ') spaceTaken = taken
    }
    const up = event => { if (event.key === ' ' && spaceTaken) { spaceTaken = false; event.preventDefault() } }
    const pointer = () => { tabbed.current = false }
    document.addEventListener('keydown', down)
    document.addEventListener('keyup', up)
    document.addEventListener('pointerdown', pointer, true)
    return () => {
      document.removeEventListener('keydown', down)
      document.removeEventListener('keyup', up)
      document.removeEventListener('pointerdown', pointer, true)
    }
  }, [])

  // A new profile's first workout asks once: one exercise per page, or the whole list.
  useEffect(() => {
    const st = useStore.getState()
    if (shouldAskLayout(st.S, { sandbox: !!st.tourSandbox, editing: !!editing })) askLayout()
  }, [])

  // Live-presence heartbeat so the admin dashboard can show who's training now. Signed-in only —
  // guests have no server session. Reads fresh state each tick so progress stays current.
  useEffect(() => {
    // The tour's practice workout is nobody's training: the dashboard never hears of it.
    if (!useStore.getState().user || editing || useStore.getState().tourSandbox) return
    let stopped = false
    const ping = active => {
      const A2 = useStore.getState().S.active
      if (!A2) return
      const u = supersetUnits(A2.entries)
      const c = Math.min(A2.cur, Math.max(0, A2.entries.length - 1))
      const ui = u.findIndex(x => x.includes(c))
      const tot = setUnitsTotal(A2.entries)
      api('/api/activity', { method: 'POST', body: JSON.stringify({
        active, name: A2.name, exIdx: ui + 1, exTotal: u.length,
        setsDone: setsDoneActive(A2), setsTotal: tot, startedAt: A2.start
      }) }).catch(() => {})
    }
    // The cleanup below runs on in-app navigation only. A closed tab, or a home-screen app swiped
    // away or killed by the phone, unmounts nothing, so "training now" kept the athlete until the
    // server's presence expiry, 70 s after they had gone. So the page going away sends the "left"
    // signal itself, and says why: `closed` on pagehide, which the server acts on at once, and
    // `hidden` on visibilitychange, because iOS kills a hidden home-screen app without a pagehide.
    // The server keeps a `hidden` athlete listed for 45 s and a heartbeat cancels it, so a hidden
    // page that keeps running (a phone locked between sets) goes on heartbeating and never blinks
    // off the list; an iOS app swiped away sends nothing after `hidden` and is gone in 45 s. Each
    // is sent once per hide, re-armed by a heartbeat; the pagehide of a close that went hidden
    // first still sends `closed`, and nothing follows `closed`. A page shown again heartbeats at once.
    let sent = null
    const live = () => { sent = null; ping(true) }
    const leave = reason => {
      if (sent === 'closed' || sent === reason) return
      sent = reason; beacon('/api/activity', { active: false, reason })
    }
    const onVisibility = () => { if (document.visibilityState === 'hidden') leave('hidden'); else if (sent && !stopped) live() }
    const onHide = () => leave('closed')
    const onShow = e => { if (e.persisted && sent && !stopped) live() }
    live()
    const iv = setInterval(() => { if (!stopped) live() }, 20000)
    document.addEventListener('visibilitychange', onVisibility)
    window.addEventListener('pagehide', onHide)
    window.addEventListener('pageshow', onShow)
    return () => {
      stopped = true; clearInterval(iv)
      document.removeEventListener('visibilitychange', onVisibility)
      window.removeEventListener('pagehide', onHide)
      window.removeEventListener('pageshow', onShow)
      // best-effort "left" signal: the beacon survives a tab close, fetch covers in-app nav
      beacon('/api/activity', { active: false, reason: 'navigated' })
      api('/api/activity', { method: 'POST', body: JSON.stringify({ active: false, reason: 'navigated' }) }).catch(() => {})
    }
  }, [])

  // What comes after the card on screen (Cards and Focus). Once its sets are all done the way on is
  // the filled button and says where it goes, the exercise the rest would move on to; with nothing
  // left anywhere the last card's is Finish workout. A saved workout being edited keeps plain Next.
  const exDone = A.entries.filter(e => e.sets.length && e.sets.every(s => s.done)).length
  const allDone = A.entries.length > 0 && exDone === A.entries.length
  const goOn = !listMode && !editing && unit.length > 0 && finished(unit) ? nextUnfinishedUnit(A.entries, units, cur) : null
  const finishHere = !listMode && !editing && allDone && unitIdx === units.length - 1

  return <WorkoutScrollAnchor enabled={foldOn} collapsed={[...collapsed].join(',')} gifSize={S.gifSize}>
    {/* In list mode the whole session scrolls under the header, so the header (name, clock,
        set counter, discard/finish, progress) stays pinned — the one thing you want in view
        while you are somewhere in the middle of a long stack. Cards mode never scrolls far. */}
    <div className={'whdr' + (listMode ? ' stick' : '')} ref={hdrRef}>
    {/* In season, a corner web under the header's own buttons (components/Seasonal.jsx). */}
    <SeasonDeco spot="workout-hdr" workout />
    {/* ⌄ leaves the screen and keeps the session running (the tab bar's Resume brings it back);
        in the editor of a saved workout it is the ✕ that closes the editor. Finish is a labelled pill
        rather than a check that looked like a set tick: it opens the Finish sheet (Finish and save,
        Discard, the way to discard once a set is ticked, #751), the editor's Save saves at once. */}
    <div className="hdr whdr-bar">
      {editing
        ? <button className="iconbtn" aria-label={t('Close editor')} title={t('Close editor')} onClick={() => exitWorkoutEdit()}><Icon name="xmark" /></button>
        : <button className="iconbtn" aria-label={t('Minimize')} title={t('Minimize')} onClick={() => nav('/home')}><Icon name="chevronDown" /></button>}
      <div className="whdr-mid"><div className="whdr-name"><span className="whdr-title" dir="auto">{A.name}</span></div><div className="sub">{(A.backfill || editing) ? fmtDate(A.d, true) : <>{paused && <span className="whdr-paused">{t('Paused')} </span>}<Elapsed start={A.start} pausedAt={A.pausedAt} /></>} · {setCount(total, done + '/' + total)}{!(A.backfill || editing) && isOn(S, 'health') && <LiveHeartRate />}</div>{gymShown && (gymSwitchable
        ? <button type="button" className="whdr-gym" onClick={openGymMenu} aria-label={t('Gym: {0}', gymShown)}><Icon name="house" />{gymShown}</button>
        : <span className="whdr-gym"><Icon name="house" />{gymShown}</span>)}</div>
      {!chipRow && sessionMap}
      {showLinkSign(A, editing, tourSandbox) && <LinkSign />}
      <button className="iconbtn" aria-label={t('Workout options')} title={t('Workout options')} onClick={openViewMenu}><Icon name="more" /></button>
      <button className={'btn pill whdr-finish' + (editing || allDone ? ' primary' : '')} data-tour="finish" aria-label={editing ? t('Save changes') : undefined}
        onClick={() => (editing ? finishWorkout() : finishWorkoutSheet({ onDiscard: discardWorkout }))}>{editing ? t('Save') : t('Finish')}</button>
    </div>
    {/* The volume so far rides at the end of the progress bar (#774): one line that never wraps,
        so a growing number cannot reflow the header the way a third item in the line above did
        on a 320 px phone. */}
    {weighable
      ? <div className="wprog-row"><div className="wprog"><i style={{ width: (total ? done / total * 100 : 0) + '%' }} /></div>
        <span className="wvol" data-session-volume>{fmtVol(vol, S.unit)}</span></div>
      : <div className="wprog"><i style={{ width: (total ? done / total * 100 : 0) + '%' }} /></div>}
    {/* In the list the chips ride in the pinned header, so any exercise is one tap away from
        anywhere in a long stack. */}
    {listMode && chipRow}
    </div>
    {/* Paused (#976): said plainly, with the one thing to do about it. Set a set done and it resumes too. */}
    {paused && <div className="wpause" role="status">
      <span className="wpause-i" aria-hidden="true"><Icon name="pause" /></span>
      <div className="wpause-m"><div className="wpause-t">{t('Workout paused')}</div>
        <div className="small muted">{t('The clock and the rest wait for you.')}</div></div>
      <Button variant="primary" size="sm" icon="play" onClick={togglePause} style={{ width: 'auto', flex: 'none' }}>{t('Resume')}</Button>
    </div>}
    {/* The live widget's card, as Settings > Workout > Live widget has it for "In the app". */}
    <LiveCard />
    {editing && <p className="muted small">{t('Editing a saved workout. Date and duration stay unchanged.')}</p>}
    {A.backfill && <div className="muted small" style={{ marginBottom: 8 }}>{t('Logging a past workout, so no rest timers.')}</div>}
    {/* A note pinned at this gym for every workout here (journal → Pin at a gym): the locker code, "squat rack 3 wobbles". */}
    {sessionPin && <div className="exnote gym-pin wk-gym-pin" role="note"><Icon name="mapPin" style={{ fontSize: 'var(--fs-footnote)', marginInlineEnd: 5, verticalAlign: '-2px' }} />
      <b>{sessionPin.gym.name || t('My gym')}:</b> <bdi>{sessionPin.text}</bdi></div>}
    {/* The note of each routine this session holds (#1742, lib/routine-note.ts), read only, above
        whichever exercise is on screen. Not while editing a saved workout: that is the log. */}
    {!editing && sessionRoutineNotes(S, A).map(n => <RoutineNoteCard key={n.id} name={n.name} note={n.note} />)}

    {A.entries.length ? (listMode ? (
      <div className="workout-list" data-testid="workout-list" ref={el => { listRef.current = el; unitReorder.listRef.current = el }}>
        {units.map((u, ui) => {
          const multi = u.length > 1
          const unitName = u.map(idx => exerciseNameText(exOr(A.entries[idx].id))).join(' + ')
          const isCur = u.includes(cur)
          const isCollapsed = collapsed.has(u.join('-'))
          // Folded and tapped open again: it says it can fold back, and does on a tap.
          const reopened = foldOn && !isCur && !isCollapsed && openedHas(u.join('-')) && (collapseAll || finished(u))
          return <section key={unitKeys[ui]} className={'wl-unit' + (isCur ? ' cur' : '')} data-exidx={u[0]} data-unit-key={u.join('-')}
            data-reorder-row data-reorder-key={unitKeys[ui]} style={unitReorder.rowStyle(ui)}>
            <div className="wl-hd" {...(working ? {} : unitReorder.press(ui))}>
              <span className="row" style={{ gap: 4 }}>
                {units.length > 1 && !working && <button type="button" className="reorder-grip" aria-label={t('Move {0}', unitName)} title={t('Drag to reorder')} {...unitReorder.handle(ui)}>
                  <Icon name="grip" />
                </button>}
                <span className="muted small">{multi ? t('Superset {0} / {1}', ui + 1, units.length) : t('Exercise {0} / {1}', ui + 1, units.length)}</span>
              </span>
              <span className="row" style={{ gap: 6 }}>
                {/* One of each per exercise down the list, so each says which (P4): "Exercise 2 / 5: Set current". */}
                {reopened && <button className="chip" aria-expanded="true" aria-controls={'workout-unit-' + u.join('-')}
                  aria-label={nameIn(multi ? t('Superset {0} / {1}', ui + 1, units.length) : t('Exercise {0} / {1}', ui + 1, units.length), t('Fold away'))}
                  onClick={() => setUnitOpen(u.join('-'), false)}>{t('Fold away')}</button>}
                {isCur
                  ? <span className="tag acc">{t('Current')}</span>
                  : <button className="chip" aria-label={nameIn(multi ? t('Superset {0} / {1}', ui + 1, units.length) : t('Exercise {0} / {1}', ui + 1, units.length), t('Set current'))}
                    onClick={() => focusUnit(u[0])}>{t('Set current')}</button>}
              </span>
            </div>
            <div id={'workout-unit-' + u.join('-')}>
            {!isCollapsed && <CircuitCard unit={u} />}
            {/* One line per exercise, and the line is the way back in: a tap opens the sets again
                to fix a number, without making it the current exercise. */}
            {isCollapsed ? <button type="button" className="wl-summary" aria-expanded="false" title={t('Show the sets')}
              onClick={() => setUnitOpen(u.join('-'), true)}>
              {u.map(idx => <span key={idx} className="row between" style={{ gap: 8 }}>
                <span className="wl-sum-m">
                  <span className={exerciseNameClass(exOr(A.entries[idx].id))} style={{ fontWeight: 600 }}>{exerciseNameFor(exOr(A.entries[idx].id))}</span>
                  {!finished([idx]) && <span className="small dim">{foldedTarget(idx)}</span>}
                </span>
                {finished([idx])
                  ? <span className="tag acc nocap"><Icon name="check" />{setCount(plannedSetsOf(A.entries[idx].sets).total)}</span>
                  : <span className="tag nocap">{t('{0} sets', foldedCount(idx))}</span>}
              </span>)}
            </button> : multi ? (
              <div className="ss-card">
                <div className="ss-hd" style={{ justifyContent: 'space-between' }}>
                  <span className="row" style={{ gap: 5 }}><Icon name="link" />{ssTitle(u)}</span>
                  <Button size="xs" variant="ghost" icon="link" title={t('Unpair')} aria-label={nameIn(t('Superset {0} / {1}', ui + 1, units.length), t('Unpair'))} onClick={() => unpairAt(u[0])}>{t('Unpair')}</Button>
                </div>
                {u.map((idx, k) => {
                  const entry = A.entries[idx]
                  return <div key={idx} ref={el => bindExRef(entry, el)} className="ss-ex" data-exidx={idx}>
                    {k > 0 && <div className="ss-amp">+</div>}
                    <ExerciseBlock entryIdx={idx} compact dense={dense} onSetRowRef={(setIdx, el) => bindSetRef(entry, setIdx, el)}
                      {...blockProps(idx)} />
                  </div>
                })}
              </div>
            ) : (
              <ExerciseBlock entryIdx={u[0]} dense={dense} listed
                onPairPrev={u[0] > 0 ? () => pairAt(u[0] - 1, u[0]) : null}
                onPairNext={u[0] < A.entries.length - 1 ? () => pairAt(u[0], u[0] + 1) : null}
                {...blockProps(u[0])} />
            )}
            </div>
          </section>
        })}
      </div>
    ) : <>
      {/* The chips stand in for "Exercise 2 / 5": the number is on the current chip, and the
          others say what is done and what is waiting (#323). */}
      {chipRow || <div className="muted small" style={{ marginBottom: 6 }}>{isSuperset ? t('Superset {0} / {1}', unitIdx + 1, units.length) : t('Exercise {0} / {1}', unitIdx + 1, units.length)}</div>}
      {/* A circuit's clock: one tap opens the full-screen player (components/CircuitPlayer.jsx). */}
      <CircuitCard unit={unit} />
      <SwipeCards index={unitIdx} count={units.length} revision={A}
        timerKey={timerKey} workKey={workKey}
        onNavigate={navigateUnit} renderPreview={direction => {
          // The card slid in shows what the card itself will: in the editor, no hold to start
          // and no plates to load; in a session, the progression line, or the card grows by it
          // the moment it lands. It gets the card's own wiring for that — the preview is inert,
          // so none of it can be pressed. That includes a superset's header with its Unpair, and a
          // lone exercise's "Make superset" buttons when Settings shows them: without them the
          // header's words moved over, or the card grew by a row, as it landed.
          const adjacent = units[stepUnitIndex(A.entries, units, unitIdx, direction, skipDone)] || []
          if (!adjacent.length) return null
          return adjacent.length > 1 ? (
            <div className="ss-card">
              <div className="ss-hd" style={{ justifyContent: 'space-between' }}>
                <span className="row" style={{ gap: 5 }}><Icon name="link" />{ssTitle(adjacent)}</span>
                <Button size="xs" variant="ghost" icon="link" title={t('Unpair')} onClick={() => unpairAt(adjacent[0])}>{t('Unpair')}</Button>
              </div>
              {adjacent.map((idx, k) => <div key={idx} className="ss-ex" data-exidx={idx}>
                {k > 0 && <div className="ss-amp">+</div>}
                <ExerciseBlock entryIdx={idx} compact {...blockProps(idx)} />
              </div>)}
            </div>
          ) : <ExerciseBlock entryIdx={adjacent[0]}
            onPairPrev={adjacent[0] > 0 ? () => pairAt(adjacent[0] - 1, adjacent[0]) : null}
            onPairNext={adjacent[0] < A.entries.length - 1 ? () => pairAt(adjacent[0], adjacent[0] + 1) : null}
            {...blockProps(adjacent[0])} />
        }}>
      {focusMode ? (
        <FocusView entryIdx={cur} unit={unit} wide={wide}
          onSelectEntry={selectFocusEntry} onAdvanceUnit={advanceFocusUnit} pointerEpoch={focusPointerEpoch.current}
          onPairPrev={onPairPrev} onPairNext={onPairNext} onUnpair={() => unpairAt(cur)}
          {...blockProps(cur)} />
      ) : isSuperset ? (
        <div className="ss-card">
          <div className="ss-hd" style={{ justifyContent: 'space-between' }}>
            <span className="row" style={{ gap: 5 }}><Icon name="link" />{ssTitle(unit)}</span>
            <Button size="xs" variant="ghost" icon="link" title={t('Unpair')} onClick={() => unpairAt(cur)}>{t('Unpair')}</Button>
          </div>
          {unit.map((idx, k) => {
            const entry = A.entries[idx]
            return <div key={idx} ref={el => bindExRef(entry, el)} className="ss-ex" data-exidx={idx}>
              {k > 0 && <div className="ss-amp">+</div>}
              <ExerciseBlock entryIdx={idx} compact onSetRowRef={(setIdx, el) => bindSetRef(entry, setIdx, el)}
                {...blockProps(idx)} />
            </div>
          })}
        </div>
      ) : (
        <ExerciseBlock entryIdx={cur} onPairPrev={onPairPrev} onPairNext={onPairNext} {...blockProps(cur)} />
      )}
      </SwipeCards>
    </>) : <div className="empty"><div className="ico"><Icon name="shuffle" /></div>{t('Freestyle workout. Add your first exercise and off you go.')}</div>}

    <div style={{ height: 12 }} />
    {!listMode && <div className="row">
      {goOn || finishHere
        ? <Button icon="chevronLeft" className="wk-prev" aria-label={t('Prev')} disabled={unitIdx <= 0} onClick={() => navigateUnit(-1)} />
        : <Button icon="chevronLeft" disabled={unitIdx <= 0} onClick={() => navigateUnit(-1)}>{t('Prev')}</Button>}
      {goOn ? <Button variant="primary" className="wk-next" trailingIcon="chevronRight" onClick={() => selectFocusEntry(goOn[0])}>{t('Next: {0}', goOn.map(i => exerciseShortText(exOr(A.entries[i].id))).join(' + '))}</Button>
        : finishHere ? <Button variant="primary" className="wk-next" onClick={finishWorkout}>{t('Finish workout')}</Button>
          : <Button trailingIcon="chevronRight" disabled={unitIdx < 0 || unitIdx >= units.length - 1} onClick={() => navigateUnit(1)}>{t('Next')}</Button>}
    </div>}
    {!listMode && <div style={{ height: 10 }} />}
    {wc.exerciseButtons && listMode && A.entries.length > 0 && <div className="muted small" style={{ marginBottom: 6 }}>{t('Move, swap and remove below act on the exercise marked {0}.', t('Current'))}</div>}
    {/* The end of the workout (redesign 1.4.5, P3): adding an exercise and the session's note are
        one inset list of two rows, not two centred text buttons 40px apart, so the finish button
        under them is the one thing that stands out. Wrapping up is when you know how the session
        went, so the note sits here with the finish rather than in the header. */}
    <div className="sect-b wk-end">
      <button type="button" className="lrow tap wk-end-row acc" onClick={addExercise}>
        <Icon name="plusCircle" className="wk-end-i" />
        <span className="lrow-m"><span className="lrow-t">{t('Add exercise')}</span></span>
      </button>
      <button type="button" className={'lrow tap wk-end-row' + (A.note ? ' has-note' : '')} onClick={sessionNoteSheet}>
        <Icon name="note" className="wk-end-i" />
        <span className="lrow-m">
          <span className="lrow-t">{A.note ? t('Edit session note') : t('Add session note')}</span>
          {A.note && <span className="lrow-s wk-end-note" dir="auto">{A.note}</span>}
        </span>
        <Icon name="chevronRight" className="lrow-c" />
      </button>
    </div>
    {wc.exerciseButtons && A.entries.length > 0 && <>
      <div style={{ height: 6 }} />
      <div className="row">
        <Button size="sm" icon="chevronUp" aria-label={t('Move up')}
          disabled={working || !canMoveActiveWorkoutUnit(A, cur, -1)} onClick={() => moveCurrentUnit(-1)}>{t('Move up')}</Button>
        <Button size="sm" trailingIcon="chevronDown" aria-label={t('Move down')}
          disabled={working || !canMoveActiveWorkoutUnit(A, cur, 1)} onClick={() => moveCurrentUnit(1)}>{t('Move down')}</Button>
      </div>
      <div style={{ height: 6 }} />
      <div style={{ display: 'flex', justifyContent: 'center' }}>
        <Button size="sm" icon="swap" aria-label={t('Swap exercise')} disabled={working}
          onClick={() => swapExercise(cur)}>{t('Swap exercise')}</Button>
      </div>
      <div style={{ height: 6 }} />
      <div style={{ display: 'flex', justifyContent: 'center' }}>
        <Button size="sm" icon="minus" style={{ color: 'var(--red)' }} disabled={working} onClick={removeExerciseSheet}>{t('Remove exercise')}</Button>
      </div>
    </>}
    <div style={{ height: 16 }} />
    {/* Finish is a full-width primary button once every set is done (on the last card it stands in
        Next's place above, so not twice); before that it is the quiet
        "Finish workout early" line, since the header's Finish already covers the early way out. */}
    {!finishHere && <button className={allDone ? 'btn primary' : 'btn ghost dim'} onClick={finishWorkout}>
      {editing ? t('Save changes') : allDone ? t('Finish workout') : t('Finish workout early · {0} exercises', exDone + '/' + A.entries.length)}
    </button>}
    <div className="workout-end-spacer" />
  </WorkoutScrollAnchor>
}

// Workouts whose circuit player already opened by itself (ActiveWorkout), so closing it sticks.
const circuitAutoOpened = new Set()

// The swipe hint's quiet moment (see the hint in the screen below): the last touch anywhere.
export const HINT_DELAY_MS = 600
export const HINT_QUIET_MS = 2500
let lastTouchAt = 0
// A routine's own note (#1742), read only: its name, then three lines of the note. A note that
// runs longer is a button that opens it whole and folds it again; a short one is a plain card, so
// no button sits there doing nothing. Measured again when the width changes (rotation, split view).
function RoutineNoteCard({ name, note }) {
  const body = useRef(null)
  const [long, setLong] = useState(false)
  const [open, setOpen] = useState(false)
  useLayoutEffect(() => {
    const el = body.current
    if (!el || open) return
    const measure = () => setLong(el.scrollHeight > el.clientHeight + 1)
    measure()
    // once more after the first paint: the clamp is not always laid out when the card mounts
    const frame = window.requestAnimationFrame?.(measure)
    const ro = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(measure)
    ro?.observe(el)
    return () => { if (frame) window.cancelAnimationFrame(frame); ro?.disconnect() }
  }, [note, open, long])
  const inner = <>
    <span className="wk-rnote-h"><Icon name="note" /><span className="wk-rnote-n" dir="auto">{name}</span>
      {long && <Icon name={open ? 'chevronUp' : 'chevronDown'} className="wk-rnote-c" />}</span>
    <span ref={body} dir="auto" className={'wk-rnote-b' + (open ? ' open' : '')}>{note}</span>
  </>
  return long
    ? <button type="button" className="exnote wk-rnote" data-routine-note aria-expanded={open} onClick={() => setOpen(o => !o)}>{inner}</button>
    : <div className="exnote wk-rnote" data-routine-note role="note">{inner}</div>
}

if (typeof document !== 'undefined') document.addEventListener('pointerdown', () => { lastTouchAt = Date.now() }, true)
// Test seam: a fresh launch, nobody has touched anything yet.
export function _resetHintQuiet() { lastTouchAt = 0 }

export default function Workout() {
  const active = useStore(s => s.S.active)
  const sounds = useStore(s => !!s.S.sound)
  // The audio context is made while the phone is idle, not inside the first set's tap.
  useEffect(() => { if (active) prepareAudio(sounds) }, [!!active, sounds]) // eslint-disable-line react-hooks/exhaustive-deps
  return active ? <ActiveWorkout /> : <StartChooser />
}
