import { tempoSheet } from './components/Tempo.jsx'
import { useCircuit } from './store/useCircuit.js'
import { CircuitResults } from './components/CircuitCard.jsx'
import { normalizeTempo, repSec } from './lib/tempo.js'
import { cleanRepHold, REP_HOLD_MAX } from './lib/rep-hold.ts'
import { Fragment, Suspense, lazy, useDeferredValue, useEffect, useMemo, useRef, useState } from 'react'
import { useStore } from './store/useStore.js'
import { exView, exUnitPin, exUnitOf, exUnitTag, withExUnit, profileUnit, viewTarget, storedTarget, storedBar, viewEntry, viewRow, shownWeight } from './lib/ex-unit.js'
import { useUI } from './store/useUI.js'
import { weighInOff } from './lib/weigh-in-check.js'
import { searchWithBrands } from './lib/brand-search.js'
import { EXDB, EXIDX, BODYPARTS, isCardio, isBodyweightEq, allExercises, byCategories, byEquipment, smOf, warmSearch, similarExercises, exOr, isAssisted, betterWeight, beatsWeight, isCustomEx } from './lib/exercises.ts'
import { exerciseCopy } from './lib/exercise-copy.ts'
import { activeProfile, exAvailable, ALL_EQUIPMENT, newProfile, profileEquipment, ACC_V, kitOf, knownKit } from './lib/equipment.js'
import { MACHINE_EQ, profileMachines, machinesOf, machineFields, machinesSummary } from './lib/machine-kinds.js'
import { machinePickerSheet, NotHereButton } from './components/MachinePicker.jsx'
import { activeGym, gymsOf, gymLabel, copyInventory, gymHasStack, workoutGymLabel } from './lib/gym-inventory.ts'
import { autoGymHere } from './lib/gym-auto.js'
import { askGymFirst } from './components/AskGym.jsx'
import SaveFoot from './components/SaveFoot.jsx'
import { withDayApart } from './lib/day-sessions.js'
import RoutineGroups, { RoutineName } from './components/RoutineGroups.jsx'
import { isoRun, ltrRun, keepRun, flowArrow } from './lib/bidi.js'
import { workoutKcal } from './lib/active-energy.js'
import { fmtDate, fmtClock, fmtDateRange, fmtNum, cleanNum, fmtPlate, exerciseNameText, fmtVol, fmtWeight, fmtDur, durPart, todayISO, isoOf, uid, exCount, routineCount, setsWorkCount, DAYN, dayHead, weekOrder, weekStartOf, weekKey, weekDayOffset, monthLong, weekdayInText, setCount, ACCENTS, fmtAgo, fmtDaysAgo, capFirst } from './lib/format.ts'
import { barFloor, fmtSec, lastEntryFor, bestWeightFor, bestWeightForEntry, buildSets, effectiveRoutineIds, dayOverridden, workoutDay, workoutVolume, bandCountOf, sessionVolume, countsWarmups, setsDone, setsDoneActive, setUnitsTotal, lastBW, sessionSections, setLabel, defaultConfig, pickedExerciseConfig, cleanupSg, modeOf, effortOf, EFFORT, capEffort, stepEffort, isBw, isPerSide, sideReps, workSetsDone, applyIntensifierPlan, restPauseWhole, MAX_PLANNED_WARMUPS, NOTE_MAX, exLine, fmtMetres, entryExcluded, trainedApart } from './lib/history.ts'
import { usesBar, hasBarOverride, isNoBar, barTypeWeight, ownBarDefault, barPicks, withBarDefault, withStandardBars, defaultBarWeight, BAR_TYPES } from './lib/bar.ts'
import { plateSizesFor, isPlateSize, isStandardPlate, withoutPlateSize, DEFAULT_PAIRS, pairsOf, ownsPlates, withPlatePairs, withStandardPlates, withLoadKind, loadKindFor, baseWeightFor, dropGrid } from './lib/plates.ts'
import { toScale, rirOf, EFFORT_PRESETS, effortColor } from './lib/effort.ts'
import { beep, vibrate } from './lib/sound.js'
import { t, tn, tnf, dateLocale, instrFor, instrTranslated, descFor, exerciseNameFor, exerciseNameClass, getLang, useLang } from './lib/i18n.js'
import { nameIn, said } from './lib/a11y-name.js'
import { nav, closeThenNav, navToWorkout } from './lib/nav.js'
export { starterPlanSheet } from './components/StarterPlans.jsx'
import OwnExerciseMedia, { takesOwnMedia } from './components/OwnExerciseMedia.jsx'
import Media, { Thumb } from './components/Media.jsx'
import CustomMediaField from './components/CustomMediaField.jsx'
import WorkoutMediaSection, { workoutMediaCount } from './components/WorkoutMedia.jsx'
import { FormVideosSection } from './components/SetVideo.jsx'
import OptionsFold from './components/OptionsFold.jsx'
import { workoutSetVideos } from './lib/set-videos.js'
import { mediaOf, normalizeMediaRef, cleanUrl, workoutMediaOf } from './lib/media-refs.js'
import { syncMedia } from './lib/media-sync.js'
import LineChart from './components/LineChart.jsx'
import Stepper from './components/Stepper.jsx'
import DateField from './components/DateField.jsx'
import { lazyView } from './components/LazyView.jsx'
import { durationSheet } from './components/DurationWheel.jsx'
import { cleanBackups, cleanBackupConfigs, withBackups, MAX_BACKUPS, backupSlotConfig } from './lib/routine-backups.js'
import { freeSwapConfig } from './lib/swap-plan.ts'
import { replaceSlotExercise } from './lib/routines.ts'
import KitChips from './components/KitChips.jsx'
import { normalizeAliases } from './lib/exercise-aliases.js'
import ExerciseAliasesEditor, { ExerciseAliasesField, ExerciseAliasesLink } from './components/ExerciseAliases.jsx'
import { SG_NAME_MAX } from './lib/superset-meta.js'
import { cleanCircuit, defaultCircuit, RUNWALK, RUNWALK_WARM, applyProgramAdvances, withoutAdvances } from './lib/circuit.js'
import { modeName, MODE_HINT } from './lib/circuit-copy.js'
import { REST_MAX, fmtRest, restWheelValue, fmtDuration } from './lib/duration.js'
import Icon from './components/Icon.jsx'
import CommunityBits from './components/CommunityBits.jsx'
import './views/Community.css'
import { SeasonDeco } from './components/Seasonal.jsx'
import { useNfcSupported, nfcExerciseSheet } from './components/Nfc.jsx'
import { usesBands, withBandEx, setBandsOf, toggleSetBand, bandText, bandsOf } from './lib/bands.js'
import { BandChips } from './components/Bands.jsx'
import { EffortHelpButton } from './components/EffortHelp.jsx'
import { Button, Slider, Switch, Segmented, SelectRow, Row, TextField, NumberField, MultiSelectRow, Check, openSelectSheet } from './components/ui.jsx'
import { glyphOf, GLYPH_GROUPS, DEFAULT_GLYPH } from './lib/glyphs.js'
import BodyMap from './components/BodyMap.jsx'
import { SheetErrorBoundary } from './components/ErrorBoundary.jsx'
const LazyMuscleExplorer = lazy(() => import('./components/MuscleExplorer.jsx'))
const LazyPrintPlanSheet = lazy(() => import('./components/PrintPlanSheet.jsx'))
// With it the reader of typed lines and the exercise matcher, which nothing else here needs.
const TypedWorkout = lazyView(() => import('./components/TypedWorkoutSheet.jsx').then(m => ({ default: m.TypedWorkout })))
import GymHiddenLine from './components/GymHiddenLine.jsx'
import ExerciseViewToggle from './components/ExerciseViewToggle.jsx'
import { sameMuscleFirst, swapMuscleOf } from './lib/similar-exercises.js'
import { suggestedSubstitutes, relatedSubstitutes } from './lib/exercise-substitutes.js'
import { backupSuggestions } from './lib/backup-suggestions.js'
import { refusalsFor, markUsed } from './lib/session-targets.js'
import { useGymPlace } from './components/GymPlaces.jsx'
import { isGymSplit, brandAt, withExGym, currentGymId, cleanBrand, BRAND_MAX } from './lib/gym-split.js'
import { exerciseMuscleSnapshot, loadOfWorkouts, rankOf, MUSCLES, MUSCLE_NAME, muscleWeightsOf, muscleGroupsOf, hasExplicitMuscleMetadata, inMuscleOrder, canonicalMuscle, MUSCLE_MODEL } from './lib/muscles.ts'
import { addWeighIn, editWeighIn, removeWeighIn, restoreWeighIn, readingsOf, readingTime, allReadings, defaultTimeFor, cleanTime, timeOf, dailyModeOf, weighInSource, readingAt, DEFAULT_TIME } from './lib/weigh-ins.js'
import { buildPlanBundle, buildProgrammeBundle, parsePlan, mergePlan } from './lib/plan-share.js'
import { estimate1RM, best1RM, is1RMRecord, REP_CAP, formulaOf, FORMULA_NAMES } from './lib/onerm.ts'
import { setTrendOn, setTrendsFor, lastTimeBefore, trendGlyph, trendLabel } from './lib/set-trend.js'
import { mergeExercise, undoMerge, mergePreview, mergeBlocked } from './lib/exercise-merge.js'
import { setNoteOf, withSetNote, SET_NOTE_MAX } from './lib/set-notes.js'
import { setTagOf, setTagName } from './lib/set-tags.js'
import { StrengthLevelBlock } from './components/StrengthLevel.jsx'
import { exerciseHistory } from './lib/exercise-history.js'
import { relativeSeries } from './lib/relative-strength.js'
import { isBellEx, dbLoadOf, dbLoadFor, withDbLoad, entryDbLoad, currentDbLoad, isOneArm, isGoblet, bellsIn, dumbbellsOf, ownsDumbbells, withDumbbells, ownsNoDumbbells, withNoDumbbells, presetWeights, cleanWeights, canHaveStack, stackOf, withStack, stackFromStep, stackCountTo, parseWeightList, ownedWeightsFor, stepOwned, setEntryDbLoad } from './lib/dumbbells.ts'
import { nextStep } from './lib/weight-step.js'
import { mergeSlotEdit } from './lib/slot-edit.ts'
import { policyFor, profileRule, defaultIncrement, weightIncrement, POLICIES_FOR, POLICY_NAME, POLICY_DESC, MAX_BW_SETS, MAX_TRIPLE_SETS, setsOnClock, DENSITY_FLOOR, secRange, dupReps } from './lib/progression.ts'
import { normalizeRepRange } from './lib/rep-range.js'
import { isBackoff, backoffWeights, backoffPctAt, BACKOFF_PCT_MIN, BACKOFF_PCT_MAX } from './lib/backoff.js'
import { isTmPolicy, tmParams, TM_DEFAULTS, TM_FACTOR } from './lib/training-max.ts'
import { failureSetsOf, failureFieldsOf } from './lib/failure-selection.ts'
import { isPyramid, normalizePyramid, normalizePyramidRest, normalizePyramidWeight, flatFromPyramid, pyramidAround, pyramidLabel, PYRAMID_MAX, MAX_PYRAMID_SETS, PYRAMID_PRESETS } from './lib/pyramid.js'
import { MOBILE, shareExport, shareExportBlob, nativePlatform } from './lib/mobile.js'
import { loadHealth, healthCaps } from './lib/health-sync.js'
import { vitalsReadable } from './lib/health-caps.ts'
import { speedUnitOf, toSpeed, fromSpeed, fmtSpeed } from './lib/speed.js'
import { clampIncline, inclineFits, INCLINE_MAX, INCLINE_STEP, clampLevel, levelFits, LEVEL_MAX } from './lib/incline.js'
import { savedEntryRecords, recordExercises, repRecordTable, liveRecordsOn } from './lib/set-records.js'
import { RecordBadge } from './components/SetRecord.jsx'
import { sessionPrs, buildCompletedWorkout, sessionEnd, deviceZone } from './lib/finish-workout.ts'
import { reopenRecord, saveReopen, readReopen, canReopen, applyReopen } from './lib/forgotten-workout.js'
import { refillAfter, restartOnRedo } from './lib/rotation.js'
import { isWarmupRow, hasCompletedWork, isSideSet } from './lib/workout-model.ts'
import { ownExerciseRest } from './lib/supersetFlow.js'
import { entryTimes } from './lib/exercise-time.js'
import { saveSessionAsRoutine, routineFromSession, routineAdditions, addToRoutine, slotFromEntry } from './lib/session-routines.js'
import { routineOffers, applyRoutineOffer, offersMoreThanAdditions } from './lib/routine-update.ts'
import { shareRoutineSheet } from './components/RoutineShare.jsx'
import { youtubeSearchUrl } from './lib/youtube.js'
import { openExternal } from './components/CustomMedia.jsx'
import { repeatSessionEntries } from './lib/session-repeat.js'
import { swapActiveExercise } from './lib/active-exercise-swap.js'
import WarmupConfig, { warmupChoiceOf } from './components/WarmupConfig.jsx'
import ConfigGroup from './components/ConfigGroup.jsx'
import ExerciseStage, { ConfigHead } from './components/ExerciseStage.jsx'
import { PlanChart, PlanField, PyramidTable, RestTimeline, SetChips, ShapeCards } from './components/ConfigParts.jsx'
import { canReset, changeCount, executionSummary, isCustom, mapDraft, noteBrought, resetGroup, restSummary, setsSummary, takeBack, withoutDraft } from './lib/config-summary.ts'
import { planSeconds, setChart } from './lib/set-chart.ts'
import { planRows, techniqueOf } from './lib/plan-rows.ts'
import { planWords } from './lib/plan-summary.ts'
import { warmupModeOf, ownRowsOf, isCompoundEx, warmupAutoOf } from './lib/warmup-ramp.js'
import { useSheetKeyboard, tappable } from './lib/use-sheet-keyboard.js'
import { useAutoMore } from './lib/use-auto-more.js'
import { isFav, toggleFav, sortFavouritesFirst, sortForBrowsing, sortYoursFirst, usageOf, lastDoneDays, plannedIn } from './lib/favourites.js'
import { ExerciseFilterRow, CreateExerciseRow, newExerciseName } from './components/ExerciseFilters.jsx'
import { useTourRunning } from './lib/tour.js'
import { buildPlannedEntry, buildSessionEntry, comingUpSlots, plannedConfigOf, startsFromLast } from './lib/session-start.js'
import { finishCompare, finishCardio } from './lib/finish-compare.js'
import { nextUpAfter } from './lib/next-up.ts'
import { weekDoneBy } from './lib/week-left.js'
import { workoutFit, fitFileName } from './lib/fit-export.js'
import { joinSessionNoProg } from './lib/session-noprog.js'
import { buildCombinedEntries, deriveSessionName } from './lib/session-merge.js'
import { dayEditOf, mapDayEdits, routineOnDay } from './lib/day-edit.ts'
import { editDay, editedLabel, anyDayEdited } from './components/DayEdit.jsx'
import { stretchBlockChoices, canAddStretchBlock } from './lib/stretch-routines.ts'
import { dayPicks, setDayPick } from './lib/day-pick.ts'
import { leadEntries } from './lib/leftovers.js'
import { usualSlot } from './lib/session-length.ts'
import { workoutsOn, backfillStart, backfillEnd, completeBackfill, historyAsOf, sessionHistory } from './lib/backfill.js'
import { moveWorkout, sameWorkout, startTimeOf, durationMinOf, setWorkoutDuration, rebuildPrHistory, MAX_DURATION_MIN, endsInFuture, todayIn } from './lib/workout-date.ts'
import { deleteSavedWorkout, editCompletedSession, editLeftEmpty, editedRecord, editChangesNothing } from './lib/session-edit.js'
import { stampWorkout } from './lib/sync-merge.ts'
import { hrLabel } from './lib/heart-rate.js'
import { weeklyWeights, weightOn } from './lib/bodyweight.js'
import { workoutText } from './lib/workout-text.js'
import ShareWorkout from './components/ShareWorkout.jsx'
import { streakInfo } from './lib/streak.ts'
import { streakWeeks } from './lib/streak-explain.js'
import { gymNoteText, withGymNote } from './lib/journal.js'
import { recoveryDays, recoveryOn } from './lib/recovery-sessions.js'
import { recoverySheet, RecoveryRow } from './components/RecoverySheet.jsx'
import { activityDays, activitiesOn } from './lib/activities.js'
import { activitySheet, ActivityRow } from './components/ActivitySheet.jsx'
import { StreakSummary, StreakLegend, WeekMark, WeekNote } from './components/StreakCalendar.jsx'
import { DayNames, dayWorkoutsLabel, useDayRoom } from './components/CalendarNames.jsx'
import { calendarNames, setCalendarNames } from './lib/calendar-names.ts'
import { copyText } from './lib/clipboard.js'
import { queueRemaining } from './lib/queue.ts'
import { DAY_NOTE_TAGS, DAY_NOTE_LABEL, DAY_NOTE_ICON, dayNoteOf, dayNoteLine, canNoteDay, withDayNote } from './lib/day-notes.js'
import { isOn } from './lib/modules.js'
import { checkinMode, withForm, readForm, goLighter, canGoLighter, LIGHTER_KINDS } from './lib/daily-form.js'
import { sleepHoursOn } from './lib/vitals.js'
import DailyCheckin from './components/DailyCheckin.jsx'

const S = () => useStore.getState().S
const update = (...a) => useStore.getState().update(...a)
const ui = () => useUI.getState()
const toast = m => ui().toast(m)
const snd = () => S().sound

/* ============================ custom confirm dialog ============================ */
// `noCancel`: one button only, for an explainer that must lead straight to the phone's own
// permission dialog (App Review 5.1.1(iv)); pass `locked` with it so the sheet can't be swiped away.
function ConfirmDialog({ title, message, confirmText, cancelText, danger, noCancel, onConfirm, onCancel, close }) {
  return <div style={{ textAlign: 'center', padding: '4px 0' }}>
    {title && <h3 style={{ marginBottom: 8, overflowWrap: 'anywhere' }}>{title}</h3>}
    <div className="muted" style={{ marginBottom: 18, lineHeight: 1.5, overflowWrap: 'anywhere' }}>{message}</div>
    <button className={'btn ' + (danger ? 'danger' : 'primary')} onClick={() => { close(); onConfirm && onConfirm() }}>{confirmText || t('Confirm')}</button>
    {!noCancel && <>
      <div style={{ height: 8 }} />
      <Button variant="ghost" className="dim" onClick={() => { close(); onCancel && onCancel() }}>{cancelText || t('Cancel')}</Button>
    </>}
  </div>
}
// "1 workouts and 1 weigh-ins" read wrong: a count of one takes the singular, per noun. Four
// whole sentences rather than two spliced counts, so every language keeps its own word order.
export function addDeviceDataMessage(workouts, weighIns) {
  const one = n => Number(n) === 1
  return one(workouts)
    ? one(weighIns)
      ? t('{0} workout and {1} weigh-in were logged on this device while signed out. Add them to your profile, or keep the profile exactly as it is on the server.', workouts, weighIns)
      : t('{0} workout and {1} weigh-ins were logged on this device while signed out. Add them to your profile, or keep the profile exactly as it is on the server.', workouts, weighIns)
    : one(weighIns)
      ? t('{0} workouts and {1} weigh-in were logged on this device while signed out. Add them to your profile, or keep the profile exactly as it is on the server.', workouts, weighIns)
      : t('{0} workouts and {1} weigh-ins were logged on this device while signed out. Add them to your profile, or keep the profile exactly as it is on the server.', workouts, weighIns)
}
// Sign-in found workouts on this device that the profile does not have (logged while signed
// out). The profile is the truth — settings and plan come from the server either way — the
// question is only whether these entries are added to it or dropped. Resolves true to add.
// Routines and the rest of a plan made here while signed out: asked about as well (they come along
// with "Add them"), in their own words when there is nothing else.
export function addDeviceSetupMessage(routines) {
  const n = Number(routines) || 0
  return n === 0
    ? t('Your plan, notes or gym cards on this device were set up while signed out. Add them to your profile, or keep the profile exactly as it is on the server.')
    : n === 1
      ? t('{0} routine was made on this device while signed out. Add it to your profile, or keep the profile exactly as it is on the server.', n)
      : t('{0} routines were made on this device while signed out. Add them to your profile, or keep the profile exactly as it is on the server.', n)
}
export function askAddDeviceData(extras) {
  const logged = extras.workouts || extras.bodyweight || extras.customEx
  return new Promise(resolve => confirmSheet({
    title: logged ? t('Add this device\'s workouts to your profile?') : t('Add this device\'s plan to your profile?'),
    message: (logged ? addDeviceDataMessage(extras.workouts, extras.bodyweight) : addDeviceSetupMessage(extras.routines)) + ' ' + t('Nothing is lost either way: a copy you don’t add stays under Settings → Account.'),
    confirmText: t('Add them'), cancelText: t('Keep profile as is'),
    onConfirm: () => resolve(true), onCancel: () => resolve(false), locked: true
  }))
}
/* ============================ menu sheet ============================ */
// A list of actions, one per row, closing on tap. This is where the workout screen parks
// everything that is not a set you are about to log: the point of a single "more" button is
// that the ten things you do once a session stop competing with the two you do every set.
// items: [{ icon, label, sub, onClick, danger, disabled, on }] — `on` draws a check for toggles.
// sections: [{ title, items }] instead of `items` splits a longer menu into groups, each with an
// optional small header; a group whose items are all falsy is left out, header and all.
// `accent` tints a row's icon, for the one entry a menu leads with.
// A title is shown as written: most are sentences ("Convert to lb?", "Set 2"), which a default
// title-casing turned into "Convert To Lb?". An exercise name passes exerciseNameClass as
// titleClass, which title-cases the lower-case packs and leaves a cased one alone.
// A section can also be `{ more: [sections], label }`: the rarely used part of a menu, folded
// into one "More" row (v1.4.4, "the ⋯ menu has a lot lot lot"). Its sub names what is inside,
// so nothing is hidden without a hint; a tap opens the groups right there, in place of the row,
// and moves focus to the first of them. A fold with a single item left in it is not worth a
// tap and shows that item as is; with none it is left out like any empty group.
const menuGroups = list => (list || [])
  .map(g => g.more ? g : { title: g.title, items: (g.items || []).filter(Boolean) })
  .filter(g => g.more || g.items.length)
function MenuSheet({ title, titleClass = '', subtitle, items, sections, close }) {
  const [open, setOpen] = useState(false)
  const firstMore = useRef(null)
  useEffect(() => { if (open) firstMore.current?.focus() }, [open])
  const groups = []
  for (const g of menuGroups(sections || [{ items }])) {
    if (!g.more) { groups.push(g); continue }
    const inner = menuGroups(g.more)
    const all = inner.flatMap(x => x.items)
    if (!all.length) continue
    if (all.length === 1) { groups.push({ items: all }); continue }
    if (open) { inner.forEach((x, i) => groups.push({ ...x, first: i === 0 })); continue }
    groups.push({ items: [{ icon: 'more', label: g.label || t('More options'), sub: all.map(x => x.label).join(', '),
      fold: true, expanded: false, onClick: () => setOpen(true) }] })
  }
  return <>
    {title && <h3 className={titleClass || undefined} style={{ marginBottom: subtitle ? 2 : 10 }}>{title}</h3>}
    {subtitle && <div className="muted small" style={{ marginBottom: 10 }}>{subtitle}</div>}
    {groups.map((g, gi) => <div key={gi} className={'menu-group' + (sections ? ' grouped' : '')}>
      {g.title && <div className="menu-sec">{g.title}</div>}
      <div className="list menu-list">
        {g.items.map((it, i) => <div key={i} ref={g.first && i === 0 ? firstMore : undefined}
          className={'item menu-item' + (it.danger ? ' danger' : '') + (it.disabled ? ' disabled' : '') + (it.accent ? ' accent' : '') + (it.fold ? ' menu-more' : '')}
          aria-disabled={it.disabled || undefined}
          aria-expanded={it.fold ? false : undefined}
          {...tappable(it.disabled ? null : it.fold ? it.onClick : it.to ? () => closeThenNav(close, it.to) : () => { close(); it.onClick && it.onClick() })}>
          {it.lead ? <span className="lrow-i" aria-hidden="true">{it.lead}</span> : it.icon && <span className="lrow-i"><Icon name={it.icon} /></span>}
          <div className="grow"><div className="tt">{it.label}</div>{it.sub && <div className="ss">{it.sub}</div>}</div>
          {it.on != null && <span className={'menu-on' + (it.on ? ' is-on' : '')}><Icon name="check" /></span>}
          {it.chevron && <Icon name="chevronRight" className="menu-chev" />}
          {it.fold && <Icon name="chevronDown" className="menu-chev" />}
        </div>)}
      </div>
    </div>)}
  </>
}
export function menuSheet(opts) {
  ui().openSheet(close => <MenuSheet {...opts} close={close} />)
}

// Themed replacement for window.confirm — callback-based (no blocking).
export function confirmSheet(opts) {
  ui().openSheet(close => <ConfirmDialog {...opts} close={close} />, { kind: 'center', ...(opts.locked ? { locked: true } : {}) })
}

/* ============================ weight picker (shared: body weight + goal) ============================ */
// Fixed range, not a moving window — a window that resizes itself mid-drag (the previous
// attempt) makes the thumb's position unpredictable: every time it grows, everything already
// placed on it shifts toward one side. A static range never has that problem, at the cost of
// coarser precision per pixel — the +/- buttons, and typing straight into the read-out, cover
// exact values.
// The ceiling follows the profile's unit: 300 covers a body weight or a working weight in
// kg, but as pounds it cut off at 136 kg — below plenty of people's body weight, and well
// below an everyday squat.
const W_LO = 1
const wHi = unit => (unit === 'lb' ? 660 : 300)
// A typed body weight may sit past the slider (a 320 kg lifter is real), but not past any
// person: 9999 saved, drew the chart from -0 to 10,000 and set a goal 9,922 kg away.
const bwMax = unit => (unit === 'lb' ? 1500 : 700)
// Save keeps the keyboard up (SaveFoot), and a toast comes up behind it: put it away first.
const bwRefused = msg => { document.activeElement?.blur?.(); toast(msg) }
const bwTooHeavy = (n, unit) => {
  if (n <= bwMax(unit)) return false
  bwRefused(t('That looks too heavy. Keep it at {0} or less.', fmtNum(bwMax(unit)) + ' ' + unit))
  return true
}
// `onEnter`: the keyboard's Done, which saves like the button under it.
function WeightInput({ value, setValue, unit, onEnter }) {
  const W_HI = wHi(unit)
  const clamp = x => Math.max(W_LO, Math.min(W_HI, Math.round((x || 0) * 10) / 10))
  const sv = Math.max(W_LO, Math.min(W_HI, value))
  const onSlide = v => setValue(clamp(v))
  const onType = v => setValue(v)
  // While the number is typed on a phone the slider and the chips are out of the way (index.css,
  // .bw-typing). They come back a moment after the field is left: a tap elsewhere on the sheet
  // takes the focus before it clicks, and what was tapped must not move away in between.
  const [typing, setTyping] = useState(false)
  const back = useRef(0)
  useEffect(() => () => clearTimeout(back.current), [])
  const onFocus = e => { if (e.target.tagName === 'INPUT') { clearTimeout(back.current); setTyping(true) } }
  const onBlur = () => { back.current = setTimeout(() => setTyping(false), 250) }

  return <>
    <div className={'bwstep' + (typing ? ' bw-typing' : '')} onFocus={onFocus} onBlur={onBlur}>
      <button className="bw-pm" onClick={() => onSlide(value - 0.1)} aria-label={t('Decrease by {0}', fmtNum(0.1))}><Icon name="minus" /></button>
      <label className="bw-read">
        <NumberField fit value={value} onChange={onType} aria-label={t('Weight ({0})', unit)} enterKeyHint="done"
          onKeyDown={e => { if (e.key === 'Enter') { e.currentTarget.blur(); onEnter?.() } }} />
        <span className="u"> {unit}</span>
      </label>
      <button className="bw-pm" onClick={() => onSlide(value + 0.1)} aria-label={t('Increase by {0}', fmtNum(0.1))}><Icon name="plus" /></button>
    </div>
    <div className="chips fit bw-quick" style={{ justifyContent: 'center', margin: '8px 0' }}>
      <button className="chip" onClick={() => onSlide(value - 1)}>{ltrRun('−1')}</button>
      <button className="chip" onClick={() => onSlide(value - 0.5)}>{ltrRun('−' + fmtNum(0.5))}</button>
      <button className="chip" onClick={() => onSlide(value + 0.5)}>{ltrRun('+' + fmtNum(0.5))}</button>
      <button className="chip" onClick={() => onSlide(value + 1)}>{ltrRun('+1')}</button>
    </div>
    <div className="bw-quick"><Slider value={sv} min={W_LO} max={W_HI} step={0.5} onChange={onSlide} ariaLabel={t('Weight ({0})', unit)} /></div>
  </>
}

/* ============================ body weight ============================ */
// A weigh-in has a time (#859): a day can hold several, and the profile's daily value
// (Settings → Units, lib/weigh-ins.js) picks the one the charts and the trend use. `edit` opens
// one weigh-in ({ d, id }) to change; `initial` is a weight an assistant heard (lib/voice.js).
function BwSheet({ required, onDone, close, initial, edit, gymAsked = false }) {
  const st = useStore(s => s.S)
  const unit = st.unit
  const bw = lastBW(st)
  const editing = useMemo(() => (edit ? readingsOf(st.bodyweight.find(b => b.d === edit.d)).find(r => r.id === String(edit.id)) || null : null), []) // eslint-disable-line react-hooks/exhaustive-deps
  const [v, setV] = useState(editing ? editing.w : Number(initial) > 0 ? Math.round(Number(initial) * 10) / 10 : bw ? bw.w : 70)
  const [date, setDate] = useState(editing ? edit.d : todayISO())
  // Now for today; another day starts on the time of its first weigh-in, or 08:00. Once picked
  // by hand, the time stays when the date changes.
  const [time, setTime] = useState(editing ? (editing.at || DEFAULT_TIME) : timeOf(Date.now()))
  const lastDelete = useRef(0)   // WeighInRow
  const [timeSet, setTimeSet] = useState(!!editing)
  const pickDate = d => { setDate(d); if (!timeSet) setTime(defaultTimeFor(st, d, todayISO())) }
  const save = () => {
    const n = Math.round((v || 0) * 10) / 10
    if (!n || n <= 0) { bwRefused(t('Enter a valid weight')); return }
    if (bwTooHeavy(n, unit)) return
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || date > todayISO()) { bwRefused(t('Choose a valid date')); return }
    // The check-in before a workout is now; a weigh-in at the same time of a day corrects it.
    const at = required ? timeOf(Date.now()) : cleanTime(time) || (date === todayISO() ? timeOf(Date.now()) : DEFAULT_TIME)
    const commit = () => {
      update(s => {
        if (editing) editWeighIn(s, edit.d, edit.id, { d: date, at, w: n })
        else addWeighIn(s, { d: date, at, w: n })
      })
      close()
      if (onDone) onDone(n); else toast(editing ? t('Weigh-in updated') : t('Weight saved'))
    }
    // Far off the last weigh-in (lib/weigh-in-check.js) asks first, the way a mistyped set does.
    // An edit is a correction already, and a first weigh-in has nothing to be off from.
    if (!editing && bw && weighInOff(n, bw.w)) {
      const kg = x => fmtNum(x) + ' ' + unit
      confirmSheet({
        title: t('Is that right?'),
        message: t('{0} is more than 15% off your last weigh-in, {1}.', kg(n), kg(bw.w)),
        confirmText: t('Fix it'),
        cancelText: t('Save as typed'),
        onCancel: commit,
      })
      return
    }
    commit()
  }
  const recent = useMemo(() => allReadings(st.bodyweight).reverse().slice(0, 3), [st.bodyweight])
  return <>
    {/* This sheet opens `locked` — swipe/backdrop/Escape/Android-back all no-op on it (see
        Modals.jsx) so an accidental tap on "Start" can't be walked back by reflex the way
        every other sheet in the app can. The two buttons below already cover leaving it
        deliberately; this is the same close a normal sheet gets everywhere else, just
        opted back in explicitly instead of by omission. Plain close() — no onDone, no
        nav — so it's a true no-op: the screen underneath is exactly where you left it. */}
    {required
      ? <div className="row between" style={{ marginBottom: 14 }}>
          <h3 style={{ marginBottom: 0 }}>{t('Quick check-in')}</h3>
          <button className="iconbtn" aria-label={t('Cancel')} onClick={() => close()}><Icon name="xmark" /></button>
        </div>
      : <h3>{editing ? t('Edit weigh-in') : t('Log body weight')}</h3>}
    {required
      ? <div className="muted small">{t('Slide or tap to set your weight. Asked once a day, so your curve stays honest.')}</div>
      : <div className="row bw-when">
          <label className="measure-date">
            <span>{t('Date')}</span>
            <DateField value={date} max={todayISO()} onChange={pickDate} label={t('Date')} />
          </label>
          <label className="measure-date bw-time">
            <span>{t('Time')}</span>
            <input type="time" className="timef" value={time} aria-label={t('Time')}
              onChange={e => { setTime(e.target.value); setTimeSet(true) }} />
          </label>
        </div>}
    <WeightInput value={v} setValue={setV} unit={unit} onEnter={save} />
    <SaveFoot><Button variant="primary" onClick={save}>{required ? t('Save & start workout') : t('Save')}</Button></SaveFoot>
    {required && <>
      <div style={{ height: 8 }} /><Button variant="ghost" className="dim" onClick={() => { close(); onDone && onDone(null) }}>{t('Start without weighing in')}</Button>
      <div style={{ height: 2 }} /><Button variant="ghost" className="dim" icon="swap" onClick={() => closeThenNav(close, '/workout', gymAsked ? { gymAsked } : undefined)}>{t('Choose a different workout')}</Button>
    </>}
    {/* The check-in lists them too (#1647): its slider starts on the last one, and the line under
        each says whether that came from the scale this morning or was typed three days ago. */}
    {!editing && recent.length > 0 && <>
      <h4 className="sec">{t('Recent weigh-ins')}</h4>
      <div className="list" style={{ gap: 0 }}>
        {recent.map(r => <WeighInRow key={r.d + '|' + r.id} d={r.d} r={r} unit={unit} lastDelete={lastDelete} />)}
      </div>
      {allReadings(st.bodyweight).length > recent.length && <div className="row" style={{ justifyContent: 'flex-end', marginTop: 6 }}>
        <Button size="sm" variant="ghost" trailingIcon="chevronRight" onClick={weighInsSheet}>{t('All weigh-ins')}</Button>
      </div>}
    </>}
  </>
}
export function bwSheet(opts = {}) {
  const h = ui().openSheet(close => <BwSheet {...opts} close={close} />, { locked: !!opts.required })
  return h
}

// One weigh-in with its delete button, in the log sheet's recent three and in the full list.
// Tapping the date and time opens it to change its weight, time or day (#859).
// The full list asks first (`confirm`): it is months of history scrolled through on a phone, and a
// stray tap on one of its trash buttons took a past weigh-in with nothing to bring it back. The log
// sheet's three are the ones just typed, where taking back a typo in one tap is the point.
// Either way the toast offers Undo (#756): the weigh-in comes back as it was, and the store
// records it as added back (stampDeletions, or the reading stamped anew), so a device that synced
// the removal keeps it too. `dayShown` false leaves the date out (it heads the day's group).
// A tap on a bin this soon after a one-tap delete is the other half of a double tap: the next row has
// moved up under the finger, and Undo would only bring that one back. `lastDelete` is the log sheet's
// ref, not the row's own, since it is another row that gets the second tap.
const DOUBLE_TAP_MS = 400
function WeighInRow({ d, r, unit, confirm = false, dayShown = true, lastDelete }) {
  const time = readingTime(r)
  const delEntry = () => {
    let undo = null
    update(s => { undo = removeWeighIn(s, d, r.id) })
    if (!undo) return
    ui().toast(t('Weigh-in deleted'), {
      action: t('Undo'),
      onAction: () => update(s => { restoreWeighIn(s, undo) }),
    })
  }
  const delTap = () => {
    const since = Date.now() - lastDelete.current
    if (since >= 0 && since < DOUBLE_TAP_MS) return
    lastDelete.current = Date.now()
    delEntry()
  }
  const when = [dayShown ? fmtDate(d, true) : '', time].filter(Boolean).join(' · ') || fmtDate(d, true)
  // Where it came from and how long ago (#1647), one muted line under the date: a number that
  // looks off then tells a typo from a scale reading, and a stale one from this morning's.
  const src = weighInSource(r.src)
  const srcLine = [src.line ? t(src.line) : '', time ? fmtAgo(readingAt(d, time)) : fmtDaysAgo(d)].filter(Boolean).join(' · ')
  // For a screen reader the day is always said (P4): a day's second weigh-in shows only its time,
  // and "Delete weigh-in, 06:30" would be the name of one button per day.
  const whenSaid = [fmtDate(d, true), time].filter(Boolean).join(' · ')
  const ask = () => confirmSheet({
    title: t('Delete weigh-in?'), message: `${[fmtDate(d, true), time].filter(Boolean).join(' · ')} · ${fmtNum(r.w)} ${unit}`,
    confirmText: t('Delete'), danger: true, onConfirm: delEntry,
  })
  return <div className={'row between bw-row' + (dayShown ? '' : ' bw-sub')} data-reading={r.id}>
    <button type="button" className="bw-when-btn small muted" onClick={() => bwSheet({ edit: { d, id: r.id } })} aria-label={t('Edit weigh-in') + ', ' + whenSaid + ' · ' + srcLine}>
      <span>{when}</span>
      <span className="bw-src-line" data-src={r.src || 'manual'}><Icon name={src.icon} className={'bw-src' + (src.icon === 'heart' ? '' : ' mute')} />{srcLine}</span>
    </button>
    <span className="row" style={{ gap: 12 }}><b>{fmtNum(r.w)} {unit}</b>
      <button className="iconbtn" data-tour="weighin-del" style={{ width: 32, height: 30, borderRadius: 8, fontSize: 'var(--fs-subhead)', color: 'var(--red)' }} onClick={confirm ? ask : delTap} aria-label={t('Delete weigh-in') + ', ' + whenSaid}><Icon name="trash" /></button></span>
  </div>
}

/* ============================ weigh-ins ============================ */
// Every weigh-in, week by week (Discord 'Weight'): each week under its mean and how far that
// moved from the week before, the numbers behind the curve on the card. The chart plots the
// weekly means, since the swing from one morning to the next is what makes a single weigh-in
// hard to read. The weeks start on the profile's first day of the week. A day with several
// weigh-ins (#859) lists them all with their times, under the day's value.
function WeighIns() {
  const st = useStore(s => s.S)
  const ws = weekStartOf(st)
  const weeks = useMemo(() => weeklyWeights(st.bodyweight, ws), [st.bodyweight, ws])
  const points = useMemo(() => [...weeks].reverse()
    .map(w => ({ t: new Date(w.key + 'T12:00:00').getTime(), y: Math.round(w.avg * 100) / 100, d: w.key })), [weeks])
  const n = useMemo(() => allReadings(st.bodyweight).length, [st.bodyweight])
  const mode = dailyModeOf(st)
  if (!n) return <>
    <h3>{t('Weigh-ins')}</h3>
    <div className="empty"><div className="ico"><Icon name="scale" /></div>{t('No weigh-ins yet. Log your weight to start the curve.')}</div>
  </>
  return <>
    <h3 style={{ marginBottom: 2 }}>{t('Weigh-ins')}</h3>
    <div className="muted small" style={{ marginBottom: 10 }}>{tn('{0} weigh-in', '{0} weigh-ins', n)}</div>
    <div className="chart"><LineChart points={points} h={140} unit={st.unit} goal={st.targetW} ariaLabel={t('Weigh-ins')} /></div>
    <div className="small dim" style={{ marginTop: 6 }}>{t('Weekly average')}</div>
    {weeks.map(w => {
      // Only a change the display can show: at one decimal, 0.02 kg is "0", and an arrow over a
      // zero says something moved when, as far as the screen goes, nothing did.
      const moved = w.delta != null && fmtNum(Math.abs(w.delta)) !== fmtNum(0)
      return <div key={w.key} data-week={w.key}>
        <div className="row between" style={{ margin: '16px 2px 4px', gap: 8 }}>
          <span className="small" style={{ fontWeight: 600 }}>{t('Week of {0}', fmtDate(w.key))}</span>
          <span className="small row" style={{ gap: 8 }}>
            {moved && <span className="row" style={{ gap: 2, fontWeight: 500, color: bwDeltaColor(w.delta, w.avg) }}>
              <Icon name={w.delta > 0 ? 'arrowUp' : 'arrowDown'} style={{ fontSize: 'var(--fs-caption)' }} />{fmtNum(Math.abs(w.delta))}
            </span>}
            <span className="muted" style={{ whiteSpace: 'nowrap' }}>{t('Average {0}', fmtNum(w.avg) + ' ' + st.unit)}</span>
          </span>
        </div>
        <div className="list" style={{ gap: 0 }}>{w.entries.map(b => {
          const rs = readingsOf(b)
          if (rs.length <= 1) return rs.map(r => <WeighInRow key={b.d + '|' + r.id} d={b.d} r={r} unit={st.unit} confirm />)
          return <div key={b.d} data-day={b.d}>
            <div className="row between bw-day">
              <span className="small muted">{fmtDate(b.d, true)}</span>
              <span className="small dim">{dailyLabel(mode, fmtNum(b.w) + ' ' + st.unit)}</span>
            </div>
            {rs.map(r => <WeighInRow key={b.d + '|' + r.id} d={b.d} r={r} unit={st.unit} confirm dayShown={false} />)}
          </div>
        })}</div>
      </div>
    })}
  </>
}
// The line over a day with several weigh-ins: which one the day's value is.
const dailyLabel = (mode, w) => (mode === 'avg' ? t('Day average {0}', w) : mode === 'last' ? t('Last value {0}', w) : t('Morning value {0}', w))
export const weighInsSheet = () => ui().openSheet(close => <WeighIns close={close} />)

/* ============================ import from another app ============================ */
/** Read a CSV/XML/JSON export, then show what it would do (loaded on demand). */
export function importFromApp(file, onDone) {
  const rd = new FileReader()
  rd.onload = () => {
    const text = String(rd.result)
    import('./components/ImportSheets.jsx').then(({ ImportSummary, parseImportFile, choiceOpts, freshChoices }) => {
      let parsed
      // Read with the names you already gave exercises, so a pick made on an earlier import holds.
      try { parsed = parseImportFile(text, choiceOpts(S(), freshChoices())) }
      catch (e) { toast(t('Could not read that file')); return }
      if (parsed.error === 'empty') { toast(t('That file is empty')); return }
      // It looks like that app's export but does not read as one: say so rather than guess.
      if (parsed.error === 'format') { toast(t('This looks like a {0} export, but we couldn’t read it. Nothing was imported.', parsed.app)); return }
      if (parsed.error === 'opengym') { toast(t('That’s an openGym backup or plan file. Use Import backup, or import it on the Plan screen.')); return }
      if (parsed.error) { toast(t("We don't recognise that file's columns. Check the docs for supported apps.")); return }
      if (parsed.kind === 'bodyweight' ? !parsed.bodyweight.length && !parsed.measurements?.length && !parsed.activities?.length : !parsed.workouts.length && !parsed.routines?.routines?.length) {
        toast(t('Nothing to import from that file')); return
      }
      ui().openSheet(close => <ImportSummary parsed={parsed} text={text} close={close} menuSheet={menuSheet} exercisePicker={exercisePicker} />)
      onDone && onDone()
    }).catch(() => toast(t('Could not read that file')))
  }
  rd.onerror = () => toast(t('Could not read that file'))
  rd.readAsText(file)
}

/* ============================ import from Hevy API ============================ */
export function importFromHevy() {
  import('./components/ImportSheets.jsx').then(({ HevyImportSheet }) => {
    ui().openSheet(close => <HevyImportSheet close={close} menuSheet={menuSheet} exercisePicker={exercisePicker} />)
  }).catch(() => toast(t('Couldn’t reach Hevy. Check the key and try again')))
}

/* ============================ target weight ============================ */
export function bwDeltaColor(delta, currentW) {
  if (!delta) return 'var(--label-2)'
  if (!S().targetW) return 'var(--label)'
  const up = S().targetW > currentW
  return (delta > 0) === up ? 'var(--green-ink)' : 'var(--red-ink)'
}
function GoalSheet({ close }) {
  const st = S()
  const bw = lastBW(st)
  const [v, setV] = useState(st.targetW || (bw ? bw.w : 70))
  const save = () => {
    const n = Math.round((v || 0) * 10) / 10
    if (!n || n <= 0) { bwRefused(t('Enter a valid weight')); return }
    if (bwTooHeavy(n, st.unit)) return
    update(s => { s.targetW = n }); close()
    const b = lastBW(S()); toast(t('Goal set: {0}', fmtNum(n) + ' ' + st.unit) + (b ? ' (' + t('{0} to go', fmtNum(Math.abs(n - b.w))) + ')' : ''))
  }
  return <>
    <h3>{t('Target weight')}</h3>
    <div className="muted small">{t('Your goal is drawn as a line through the weight charts, and gains/losses are colored by whether they move toward it.')}</div>
    <WeightInput value={v} setValue={setV} unit={st.unit} onEnter={save} />
    <SaveFoot><Button variant="primary" onClick={save}>{t('Save goal')}</Button></SaveFoot>
    {st.targetW && <><div style={{ height: 8 }} /><Button variant="danger" onClick={() => { update(s => { s.targetW = null }); close(); toast(t('Goal removed')) }}>{t('Remove goal')}</Button></>}
  </>
}
export const goalSheet = () => ui().openSheet(close => <GoalSheet close={close} />)

/* ============================ per gym (#988) ============================ */
// Numbers kept per gym for one exercise (lib/gym-split.js): the same cable row is 15 kg at one gym
// and 10 at the other. Per exercise, not per plan, so it writes straight to S.exGym like the
// weight unit below. Only with gyms set up (Settings → Equipment): without one there is nothing
// to split by. The brand is for the gym the numbers are read for now (the running session's).
function GymSplitRow({ ex }) {
  const st = useStore(s => s.S)
  const gyms = gymsOf(st)
  const gymId = currentGymId(st)
  const gym = gyms.find(g => g.id === gymId) || null
  const on = isGymSplit(st, ex.id)
  const saved = brandAt(st, ex.id, gymId)
  const [brand, setBrand] = useState(saved)
  useEffect(() => { setBrand(saved) }, [saved, gymId])
  if (!gyms.length) return null
  const commit = () => {
    const b = cleanBrand(brand)
    if (b !== saved) update(s => { s.exGym = withExGym(s.exGym, ex.id, { brand: b, gymId }) })
  }
  return <>
    <h4 className="sec">{t('Per gym')}</h4>
    <div className="sect-b" style={{ marginBottom: 8 }}>
      <Row icon="mapPin" iconTint="var(--indigo)" title={t('Separate numbers per gym')}
        subtitle={t('Last time and the next weight come from this gym only.')}>
        <Switch checked={on} aria-label={t('Separate numbers per gym')} onChange={v => update(s => { s.exGym = withExGym(s.exGym, ex.id, { split: v }) })} />
      </Row>
      {on && gym && <div className="lrow gym-brand-row">
        <span className="lrow-m">
          <label className="lrow-t" htmlFor={'gym-brand-' + ex.id}>{t('Brand at {0}', gymLabel(gym))}</label>
          <TextField id={'gym-brand-' + ex.id} value={brand} maxLength={BRAND_MAX} placeholder={t('Life Fitness, Technogym… (optional)')}
            onChange={e => setBrand(e.target.value)} onBlur={commit} onKeyDown={e => { if (e.key === 'Enter') e.currentTarget.blur() }} />
        </span>
      </div>}
    </div>
    <div className="small dim" style={{ marginBottom: 18 }}>
      {on ? t('Same brand at another gym? It shares these numbers. Records and Stats still count every gym.')
        : t('For machines and cables that feel different from gym to gym. Free weights rarely need it.')}
    </div>
  </>
}

/* ============================ weight unit ============================ */
// An exercise's own weight unit (#657, lib/ex-unit.js): lb dumbbells next to kg plates. Per
// exercise, not per plan, so it writes straight to S.exUnit like the plate loading below it.
// `onChange` hears the old and the new state's unit, for a sheet that holds numbers in it.
function ExUnitRow({ ex, onChange }) {
  const st = useStore(s => s.S)
  const pin = exUnitPin(st, ex.id)
  const set = v => {
    const before = S()
    update(s => { s.exUnit = withExUnit(s.exUnit, ex.id, v || null) })
    onChange?.(before, S())
  }
  return <>
    <div className="sect-b" style={{ marginBottom: 8 }}>
      <SelectRow icon="scale" iconTint="var(--acc)" title={t('Weight unit')} sheetTitle={t('Weight unit')} value={pin || ''} onChange={set}
        options={[
          { value: '', label: t('Profile default ({0})', profileUnit(st)) },
          { value: 'kg', label: 'kg' },
          { value: 'lb', label: 'lb' },
        ]} />
    </div>
    <div className="small dim" style={{ marginBottom: 18 }}>
      {t('For gyms that mix kg and lb. This exercise is shown and typed in it everywhere, plates and steps included. Totals in Stats stay in {0}.', profileUnit(st))}
    </div>
  </>
}

/* ============================ plate loading ============================ */
// One editor for every place an exercise's loading shows up (exercise detail, exercise config,
// mid-workout sheet). Three things, all per exercise and display-only (lib/plates.js):
//   • how the weight is loaded — per side of a bar, one stack, or not plate-loaded at all
//     (S.loadKind; absent = derived from the equipment, so most exercises never store it);
//   • the base weight before any plate goes on — the bar (S.barWeights, profile unit, lib/bar.js;
//     stepping down to 0 clears the override and falls back to the bar type's default), or a
//     sled's / machine's own weight for anything else;
//   • "No bar" for a bar exercise: an explicit 0 (issue #138 — a counterbalanced Smith machine),
//     so the whole total is plates. Distinct from the stepper's 0, which means "default".
// `cfg` is the routine/session config the caller has (its `bodyweight` flag turns a dumbbell
// exercise into "added weight", i.e. a single stack) — the default kind is derived from the
// same thing the workout screen derives it from, so what the editor shows as chosen is what
// the rows do. Without one, the equipment alone decides.
function BarWeightEditor({ ex, cfg, extra }) {
  // In the exercise's own unit (#657): a pinned barbell's bar is 45 lb on a kg profile.
  const st = exView(useStore(s => s.S), ex.id)
  const bar = usesBar(ex)
  const ctx = { ...(cfg || {}), id: ex.id }
  const kind = loadKindFor(st, ctx)
  const explicit = hasBarOverride(st, ex.id)
  const noBar = bar && isNoBar(st, ex.id)
  // What "default" means for this bar: your bar for the type (Settings > Equipment > Your bars),
  // else the built-in one.
  const def = barTypeWeight(st, ex.eq)
  const mine = bar && ownBarDefault(st, ex.eq) !== null
  const base = baseWeightFor(st, ex)
  // The kinds a pick would only be restating. With a `cfg` there is one: the same default the
  // rows derive. Without one the equipment decides — and for body-weight equipment that answer
  // ('single', the load being whatever you hang on) is not the one a routine logging the total
  // derives ('none', bodyweight: false), so the segment sits lit on a kind the rows do not use
  // and the pick that would fix it is the only way to say so: both readings are consulted, and
  // it is stored unless it is the default under either. Everything else keeps the plain rule —
  // a dumbbell's cfg-less 'none' is what a dumbbell row derives, and storing it would freeze
  // 'none' onto the exercise everywhere, override the 'single' an added-weight entry derives,
  // and leave no pick that takes the key off again.
  const defaults = cfg ? [loadKindFor(null, ctx)]
    : isBodyweightEq(ex.id) ? [true, false].map(b => loadKindFor(null, { id: ex.id, bodyweight: b }))
    : [loadKindFor(null, ctx)]
  // Picking what the equipment already implies puts the exercise back on it (a stamped null,
  // lib/plates.js), so a later change of the equipment's own default still reaches it.
  const setKind = k => update(s => {
    s.loadKind = withLoadKind(s.loadKind, ex.id, defaults.every(d => d === k) ? null : k)
  })
  const setBar = v => update(s => {
    s.barWeights = s.barWeights || {}
    const n = Math.max(0, Math.round((v || 0) * 100) / 100)
    if (n > 0) s.barWeights[ex.id] = storedBar(s, ex.id, n); else delete s.barWeights[ex.id]
  })
  // A quick pick of the type's own weight takes the override off, so the exercise keeps following
  // your bars instead of freezing today's number onto it.
  const pickBar = v => (v === def ? setBar(0) : setBar(v))
  // "No bar" is a stored 0, which is a different thing from no entry at all: a counterbalanced
  // Smith carriage weighs nothing in your hands, so the plate math and the drop-set steps must
  // start from what you logged (issue #138). Clearing it goes back to the bar type's default.
  const setNoBar = on => update(s => {
    s.barWeights = s.barWeights || {}
    if (on) s.barWeights[ex.id] = 0; else delete s.barWeights[ex.id]
  })
  return <>
    <Segmented className="seg-inline" value={kind} onChange={setKind}
      options={[{ value: 'pairs', label: t('Per side') }, { value: 'single', label: t('Single stack') }, { value: 'none', label: t('Off') }]} />
    <div className="small dim" style={{ margin: '8px 0 12px' }}>
      {kind === 'pairs' ? t('Plates split over both sides of a bar.')
        : kind === 'single' ? t('One stack: a belt, a landmine, a plate-loaded machine, a sled.')
          : t('No plate line under the sets.')}
    </div>
    {kind !== 'none' && <>
      {bar && <div className="list menu-list" style={{ marginBottom: 6 }}>
        <Row icon="barbell" title={t('No bar')} subtitle={t('The weight you log is all plates.')}>
          <Switch checked={noBar} onChange={setNoBar} />
        </Row>
      </div>}
      {!noBar && <div className="row cfgrow" style={{ marginBottom: 6 }}>
        <Stepper label={bar ? t('Bar ({0})', st.unit) : t('Base weight ({0})', st.unit)} value={base} step={2.5} onChange={setBar} />
      </div>}
      {bar && !noBar && <div className="chips" style={{ flexWrap: 'wrap', overflow: 'visible', touchAction: 'auto', marginBottom: 6 }}>
        {[...new Set([def, ...barPicks(st.unit)])].map(w => <button key={w} className={'chip nocap' + (base === w ? ' on' : '')}
          aria-pressed={base === w} onClick={() => pickBar(w)}>{fmtNum(w) + ' ' + st.unit}</button>)}
      </div>}
      <div className="small dim" style={{ marginBottom: bar ? 10 : 18 }}>
        {noBar ? t('Plates are counted from 0. Turn this off for the default ({0}).', fmtNum(def) + ' ' + st.unit)
          : bar ? (explicit ? t('Set to 0 to go back to the default ({0}).', fmtNum(def) + ' ' + st.unit) : mine ? t('Your bar for this type, set in Your bars.') : t('Default for this bar type.'))
            : t('The machine or sled itself, before any plate goes on. 0 if it is all plates.')}
        {extra ? ' ' + extra : ''}
      </div>
      {/* The profile-wide side of it: one bar weight per type, for every exercise without its own. */}
      {bar && <div className="list menu-list" style={{ marginBottom: 18 }}>
        <Row icon="barbell" title={t('Your bars')} subtitle={t('Set the bar once for every exercise of a type.')} accessory="chevron" onClick={() => barDefaultsSheet()} />
      </div>}
    </>}
  </>
}

// What a dumbbell or kettlebell weight means (issue #474, lib/dumbbells.js): as entered (the
// default, how every set before this was counted), one bell, or both together. `value` is the
// meaning in force and `onChange` stores a pick; the caller decides where (the routine's slot or
// the exercise's own default). The line under it says what the pick does to the numbers.
function DbLoadPicker({ ex, cfg, value, onChange }) {
  const one = isOneArm({ ...(cfg || {}), id: ex.id })
  const goblet = isGoblet({ id: ex.id })
  // One bell without being one-arm (a pullover, a hip thrust, #2097): "each" and "both" say the same.
  const single = bellsIn({ ...(cfg || {}), id: ex.id }) === 1
  return <>
    <Segmented className="seg-inline" value={value} onChange={onChange}
      options={[{ value: 'as', label: t('As entered') }, { value: 'each', label: t('Each') }, { value: 'total', label: t('Both') }]} />
    <div className="small dim" style={{ margin: '8px 0 18px' }}>
      {value === 'each' ? (goblet ? t('The weight of the one bell, held in both hands, so it counts once.') : one ? t('The weight of the one you hold. One arm, so it counts once.') : single ? t('One bell, so the weight is the same either way: 40 means one 40.') : t('The weight of one, so 20 means 20 in each hand. Volume counts both.'))
        : value === 'total' ? (single ? t('One bell, so the weight is the same either way: 40 means one 40.') : t('Both together, so 40 means two 20s.'))
          : t('Counted as you type it, the way it always was.')}
    </div>
  </>
}

// A saved workout logged with the wrong meaning (20 meant for each hand, counted once), corrected
// in its editor without entering the exercise again. The numbers stay as typed; the volume and the
// records follow on Save (lib/session-edit.js), and closing without saving keeps the original.
export const weightMeansLabel = mode => (mode === 'each' ? t('Each') : mode === 'total' ? t('Both') : t('As entered'))
function WeightMeansSheet({ idx, close }) {
  const entry = useStore(s => s.S.active?.entries?.[idx])
  const unit = useStore(s => s.S.unit)
  const was = entryDbLoad(entry)
  const [mode, setMode] = useState(was)
  if (!entry) return null
  const ex = exOr(entry.id)
  const volume = m => {
    const e = { ...entry }
    setEntryDbLoad(e, m)
    return workoutVolume({ entries: [e] })
  }
  const before = volume(was), after = volume(mode)
  const done = () => {
    close()
    if (mode === was) return
    const activeId = S().active?.id
    let back = null
    update(s => { const e = s.active?.entries?.[idx]; if (e?.id === entry.id) back = setEntryDbLoad(e, mode) }, true)
    if (!back) return
    ui().toast(t('Weight means') + ': ' + weightMeansLabel(mode), { action: t('Undo'), onAction: () => {
      const A = S().active
      // Found by its place, or by its id once the exercise moved; gone with the editor.
      const at = !A || A.id !== activeId ? -1 : A.entries[idx]?.id === entry.id ? idx : A.entries.findIndex(e => e.id === entry.id)
      if (at < 0) { toast(t('Too late, that one’s gone')); return }
      update(s => { back(s.active.entries[at]) }, true)
    } })
  }
  return <>
    <h3>{t('Weight means')}</h3>
    <div className={`muted small ${exerciseNameClass(ex)}`} style={{ marginBottom: 12 }}>{exerciseNameFor(ex)}</div>
    <DbLoadPicker ex={ex} cfg={entry.target} value={mode} onChange={setMode} />
    <div className="row between" style={{ marginBottom: 6 }}><span>{t('Volume')}</span>
      <b className="num">{before === after ? fmtVol(after, unit) : <>{fmtVol(before, unit)} {flowArrow()} {fmtVol(after, unit)}</>}</b></div>
    <div className="small dim" style={{ marginBottom: 14 }}>{t('The numbers you typed stay. Only this workout changes.')}</div>
    <Button variant="primary" onClick={done}>{t('Done')}</Button>
    <div style={{ height: 8 }} />
    <Button variant="ghost" className="dim" onClick={close}>{t('Cancel')}</Button>
  </>
}
export const weightMeansSheet = idx => ui().openSheet(close => <WeightMeansSheet idx={idx} close={close} />)

// Several weights in one go (#926): typed one per line, or pasted from a list or a sheet, comma
// or space separated (lib/dumbbells.js parseWeightList). Folded away behind one button until
// wanted, so the single field stays the simple way in.
const decimalComma = () => { try { return new Intl.NumberFormat(dateLocale()).format(1.5).includes(',') } catch { return false } }
function WeightListPaste({ unit, onAdd }) {
  const [open, setOpen] = useState(false)
  const [text, setText] = useState('')
  if (!open) return <Button variant="ghost" icon="list" onClick={() => setOpen(true)} style={{ marginBottom: 8 }}>{t('Add several at once')}</Button>
  const add = () => {
    const ws = parseWeightList(text, decimalComma())
    if (!ws.length) { toast(t('Enter a valid weight')); return }
    onAdd(ws)
    setText('')
    setOpen(false)
    toast(t('Added to the list'))
  }
  return <div style={{ marginBottom: 8 }}>
    {/* The full keyboard, not the number pad: an iPhone's number pad has no Return, no space and
        no second separator, so a list could not be typed on it at all (#926). */}
    <textarea className="input" rows={4} autoFocus inputMode="text" autoCapitalize="off" autoCorrect="off" spellCheck={false} value={text} onChange={e => setText(e.target.value)}
      aria-label={t('Weights ({0})', unit)} placeholder={t('One per line, or like this: 5, 11.3, 18.1')} style={{ marginBottom: 8 }} />
    <div className="row" style={{ gap: 8 }}>
      <Button variant="ghost" className="dim" onClick={() => { setOpen(false); setText('') }}>{t('Cancel')}</Button>
      <Button variant="primary" icon="plus" onClick={add}>{t('Add all')}</Button>
    </div>
  </div>
}

// A machine's own weight stack (issue #688, lib/dumbbells.js): the weights its pin really
// selects, for this exercise everywhere. With a list, progression, deloads, warm-ups, drops and the
// + and − buttons land on these instead of on the increment, like the dumbbell list (#376). Tap a
// weight to take it off, the field adds one, and the quick fill writes an even stack to edit from.
function StackEditor({ ex }) {
  // Listed in the exercise's own unit (#657), and kept in it: the stack carries its unit.
  const st = exView(useStore(s => s.S), ex.id)
  const unit = st.unit === 'lb' ? 'lb' : 'kg'
  const list = stackOf(st, ex.id)
  const [draft, setDraft] = useState(null)
  const [first, setFirst] = useState(null)
  const [step, setStep] = useState(null)
  const [top, setTop] = useState(null)
  const save = ws => update(s => { s.stackWeights = withStack({ unit, stackWeights: s.stackWeights }, ex.id, ws) })
  const add = () => {
    const w = cleanWeights([draft])[0]
    if (!w) { toast(t('Enter a valid weight')); return }
    save([...list, w])
    setDraft(null)
  }
  // The quick fill stays after the first block (#926): a stack with a second, finer run on top
  // (LifeFitness and friends) is two fills, the second one added to the first.
  // From, step and the heaviest plate (#1163); without a top it is ten plates, as it always was.
  const fill = () => {
    const ws = stackFromStep(first, step, top == null || top === '' ? 10 : stackCountTo(first, step, top))
    if (!ws.length) { toast(t('Enter a valid weight')); return }
    save(list.length ? [...list, ...ws] : ws)
    if (list.length) { setFirst(null); setStep(null); setTop(null) }
  }
  return <>
    <GymOfList kind="stackWeights" exId={ex.id} />
    <div className="small dim" style={{ marginBottom: 10 }}>
      {t('The weights this machine really has, odd steps and all. Progression, deloads, warm-ups and the + and − buttons land only on these.')}
    </div>
    {list.length > 0
      ? <div className="chips" style={{ flexWrap: 'wrap', overflow: 'visible', touchAction: 'auto', marginBottom: 12 }}>
        {list.map(w => <button key={w} className="chip on nocap" aria-label={t('Remove {0}', fmtPlate(w) + ' ' + unit)}
          onClick={() => save(list.filter(x => x !== w))}>{fmtPlate(w)} <Icon name="xmark" /></button>)}
      </div>
      : <div className="small dim" style={{ marginBottom: 12 }}>{t('No list yet, so this exercise steps by its increment as usual.')}</div>}
    {/* Two ways in, each with a line saying which (#1163): one weight, or a whole run at once. */}
    <div className="small dim" style={{ margin: '0 0 6px' }}>{t('Add one weight:')}</div>
    <div className="row" style={{ gap: 8, marginBottom: 8 }}>
      {/* Named with their section for a screen reader (P4): the same sheet has a Weight and a
          Step field for progression and for the 1RM, and they would all be called the same. */}
      <NumberField className="input" decimal value={draft ?? ''} onChange={v => setDraft(v)}
        aria-label={nameIn(t('Weight stack'), t('Weight ({0})', unit))} placeholder={t('Weight ({0})', unit)} onKeyDown={e => { if (e.key === 'Enter') add() }} />
      <Button icon="plus" aria-label={nameIn(t('Weight stack'), t('Add'))} onClick={add} style={{ flex: '0 0 auto', width: 'auto' }}>{t('Add')}</Button>
    </div>
    <WeightListPaste unit={unit} onAdd={ws => save([...list, ...ws])} />
    {/* An evenly spaced stack in three numbers, to fix the odd ones on after; with a list already
        there, the same three numbers add a run on top of it. */}
    <div className="small dim" style={{ margin: '6px 0 8px' }}>{list.length > 0 ? t('Add an even run on top:') : t('Or fill in a whole run, lightest to heaviest:')}</div>
    <>
      <div className="row" style={{ gap: 8, marginBottom: 8 }}>
        <NumberField className="input" decimal value={first ?? ''} onChange={setFirst} aria-label={nameIn(t('Weight stack'), t('First ({0})', unit))} placeholder={t('First ({0})', unit)} />
        <NumberField className="input" decimal value={step ?? ''} onChange={setStep} aria-label={nameIn(t('Weight stack'), t('Step ({0})', unit))} placeholder={t('Step ({0})', unit)} />
      </div>
      <div className="row" style={{ gap: 8, marginBottom: 8 }}>
        <NumberField className="input" decimal value={top ?? ''} onChange={setTop} aria-label={nameIn(t('Weight stack'), t('Up to ({0})', unit))} placeholder={t('Up to ({0})', unit)} />
        <Button onClick={fill} style={{ flex: '0 0 auto', width: 'auto' }}>{list.length ? t('Add these') : t('Fill in')}</Button>
      </div>
    </>
    {list.length > 0 && <Button variant="danger" onClick={() => save([])} style={{ marginBottom: 8 }}>{t('Clear the list')}</Button>}
    <div style={{ height: 10 }} />
  </>
}

// Mid-workout sheet behind the ⋯ menu's "Plate loading" — same values, same editor.
function BarWeightSheet({ exId, cfg, close }) {
  const ex = exOr(exId)
  return <>
    <h3>{t('Plate loading')}</h3>
    <div className={`muted small ${exerciseNameClass(ex)}`} style={{ marginBottom: 12 }}>{exerciseNameFor(ex)}</div>
    <BarWeightEditor ex={ex} cfg={cfg} extra={t('Applies to this exercise everywhere, not just this plan.')} />
    {canHaveStack(ex) && <><h4 className="sec">{t('Weight stack')}</h4><StackEditor ex={ex} /></>}
    <Button variant="primary" onClick={close}>{t('Done')}</Button>
  </>
}
export const barWeightSheet = (exId, cfg) => ui().openSheet(close => <BarWeightSheet exId={exId} cfg={cfg} close={close} />)

// Plates, dumbbells and bars are kept per unit. With an exercise in the other unit (#657, lib/ex-unit.js)
// that unit's list is the one its rows load from, so the editor offers both: `[st, unit, switcher]`,
// `st` read as that unit, and the switch only while some exercise uses the other one.
function useListUnit() {
  const live = useStore(s => s.S)
  const home = profileUnit(live)
  const [unit, setUnit] = useState(home)
  const other = Object.values(live.exUnit || {}).some(v => (v?.unit === 'kg' || v?.unit === 'lb') && v.unit !== home)
  const switcher = other || unit !== home
    ? <Segmented className="seg-inline" value={unit} onChange={setUnit} options={[{ value: 'kg', label: 'kg' }, { value: 'lb', label: 'lb' }]} />
    : null
  return [unit === home ? live : { ...live, unit }, unit, switcher]
}

// Which gym a list belongs to (#808, lib/gym-inventory.js), and "Copy from" another gym's. Shown
// only with gyms set up; without them the lists are simply yours. `exId` narrows the copy to that
// exercise's machine stack, offered only from a gym that has one.
function GymOfList({ kind, exId = null }) {
  const S = useStore(s => s.S)
  const gym = activeGym(S)
  if (!gym) return null
  const others = gymsOf(S).filter(p => p.id !== gym.id && (exId == null || gymHasStack(S, p.id, exId)))
  const copy = from => confirmSheet({
    title: t('Copy from {0}?', gymLabel(from)), message: t('This replaces the list at {0}.', gymLabel(gym)), confirmText: t('Copy'),
    onConfirm: () => { update(s => { copyInventory(s, from.id, kind, { exId }) }); toast(t('Copied from {0}', gymLabel(from))) },
  })
  const pick = () => (others.length === 1 ? copy(others[0]) : menuSheet({
    title: t('Copy from'), items: others.map(o => ({ icon: 'house', label: gymLabel(o), onClick: () => copy(o) })),
  }))
  return <div className="row between gym-of-list" style={{ gap: 8, marginBottom: 10 }}>
    <span className="small muted"><Icon name="house" /> {t('At {0}', gymLabel(gym))}</span>
    {others.length > 0 && <button type="button" className="chip nocap" onClick={pick}>
      {others.length === 1 ? t('Copy from {0}', gymLabel(others[0])) : t('Copy from')}</button>}
  </div>
}

// The plates you own, as pairs per size, for the profile's unit (Settings → Equipment → Plates).
// The first edit copies the standard set into S.plates[unit] and changes one count in it, so the
// list you see is always the list the set rows load from. "Back to the standard set" empties the
// unit's list again. Both are stamped (lib/plates.js), so the last change wins a sync.
function PlateInventorySheet({ close }) {
  const [st, unit, switcher] = useListUnit()
  const own = ownsPlates(st)
  const setPairs = (w, n) => update(s => { s.plates = withPlatePairs({ unit, plates: s.plates }, w, n) })
  const reset = () => update(s => { s.plates = withStandardPlates({ unit, plates: s.plates }) })
  // A size of the gym's own (#886): 3 and 4 kg plates, 0.25 kg micro plates. It joins the list
  // with a rack's worth of pairs, to count down from, and a size of its own can be taken out again.
  const [draft, setDraft] = useState(null)
  const sizes = plateSizesFor(st)
  const addSize = () => {
    const w = Number(draft)
    if (!isPlateSize(w)) { toast(t('Plates come in steps of 0.25. Try another size.')); return }
    if (sizes.includes(w) && pairsOf(st, w) > 0) { toast(t('That size is already on the list.')); return }
    setPairs(w, DEFAULT_PAIRS)
    setDraft(null)
  }
  const removeSize = w => update(s => { s.plates = withoutPlateSize({ unit, plates: s.plates }, w) })
  return <>
    <h3>{t('Plates')}</h3>
    <GymOfList kind="plates" />
    {switcher}
    <div className="muted small" style={{ marginBottom: 14 }}>
      {t('Pairs of each size you own. Every set row loads from this list, so a home gym with one pair of 45s is never told to use two.')}
    </div>
    {sizes.map(w => (
      <div className="row cfgrow" key={w} style={{ marginBottom: 6, alignItems: 'center', gap: 4 }}>
        <Stepper label={fmtPlate(w) + ' ' + unit} value={pairsOf(st, w)} step={1} decimal={false} unit={t('pairs')} onChange={n => setPairs(w, n)} />
        {!isStandardPlate(st, w) && <button type="button" className="iconbtn" aria-label={t('Remove {0}', fmtPlate(w) + ' ' + unit)}
          onClick={() => removeSize(w)}><Icon name="xmark" /></button>}
      </div>
    ))}
    <div className="row" style={{ gap: 8, margin: '10px 0 6px' }}>
      <NumberField className="input" decimal value={draft ?? ''} onChange={setDraft}
        aria-label={t('Another size ({0})', unit)} placeholder={t('Another size ({0})', unit)} onKeyDown={e => { if (e.key === 'Enter') addSize() }} />
      <Button icon="plus" onClick={addSize} style={{ flex: '0 0 auto', width: 'auto' }}>{t('Add')}</Button>
    </div>
    <div className="small dim" style={{ margin: '4px 0 14px' }}>
      {own ? t('Your own list for {0}.', unit) : t('The standard set, plenty of each. Change any count to make it yours.')}
    </div>
    {own && <Button onClick={reset} style={{ marginBottom: 8 }}>{t('Back to the standard set')}</Button>}
    <Button variant="primary" onClick={close}>{t('Done')}</Button>
  </>
}
export const plateInventorySheet = () => ui().openSheet(close => <PlateInventorySheet close={close} />)

// The dumbbells you own, for the profile's unit (Settings → Equipment → Dumbbells, issue #376):
// a list of single bells, kept per unit like the plates (lib/dumbbells.js). With one, progression,
// deloads, warm-ups, drops and the stepper of every dumbbell lift land on these; an empty list
// puts them back on the increment. Tapping a weight takes it off, the field adds one, and the
// quick fill writes the usual rack for the unit to edit from. Every change is stamped.
function DumbbellInventorySheet({ close }) {
  const [st, unit, switcher] = useListUnit()
  const list = dumbbellsOf(st)
  const [draft, setDraft] = useState(null)
  const save = ws => update(s => { s.dumbbells = withDumbbells({ unit, dumbbells: s.dumbbells }, ws) })
  const none = ownsNoDumbbells(st)
  const setNone = on => update(s => { s.dumbbells = withNoDumbbells(s, on) })
  const preset = presetWeights(unit)
  const add = () => {
    const w = cleanWeights([draft])[0]
    if (!w) { toast(t('Enter a valid weight')); return }
    save([...list, w])
    setDraft(null)
  }
  return <>
    <h3>{t('Dumbbells')}</h3>
    <GymOfList kind="dumbbells" />
    {switcher}
    <div className="muted small" style={{ marginBottom: 14 }}>
      {t('The weights you own, one bell each. Progression, deloads, warm-ups and the + and − buttons of dumbbell lifts land only on these.')}
    </div>
    {/* An empty list means "any weight", not "none", so owning none is its own switch (Discord,
        deamondo). On, the list has nothing to say and steps aside; it is kept for the day you buy a pair. */}
    <div className="list menu-list" style={{ marginBottom: 12 }}>
      <Row icon="dumbbell" title={t('I own no dumbbells')} subtitle={t('Dumbbell lifts stay out of the library, the picker and the Coach’s plans.')}>
        <Switch checked={none} onChange={setNone} />
      </Row>
    </div>
    {!none && <>
      {list.length > 0
        ? <div className="chips" style={{ flexWrap: 'wrap', overflow: 'visible', touchAction: 'auto', marginBottom: 12 }}>
          {list.map(w => <button key={w} className="chip on nocap" aria-label={t('Remove {0}', fmtPlate(w) + ' ' + unit)}
            onClick={() => save(list.filter(x => x !== w))}>{fmtPlate(w)} <Icon name="xmark" /></button>)}
        </div>
        : <div className="small dim" style={{ marginBottom: 12 }}>{t('No list yet, so dumbbell lifts step by their increment as usual.')}</div>}
      <div className="row" style={{ gap: 8, marginBottom: 12 }}>
        <NumberField className="input" decimal value={draft ?? ''} onChange={v => setDraft(v)}
          aria-label={t('Weight ({0})', unit)} placeholder={t('Weight ({0})', unit)} onKeyDown={e => { if (e.key === 'Enter') add() }} />
        <Button icon="plus" onClick={add} style={{ flex: '0 0 auto', width: 'auto' }}>{t('Add')}</Button>
      </div>
      <WeightListPaste unit={unit} onAdd={ws => save([...list, ...ws])} />
      <Button onClick={() => save(preset)} style={{ marginBottom: 8 }}>
        {t('Fill in {0} to {1} {2}, every {3}', fmtPlate(preset[0]), fmtPlate(preset.at(-1)), unit, fmtPlate(preset[1] - preset[0]))}
      </Button>
      {list.length > 0 && <Button variant="danger" onClick={() => save([])} style={{ marginBottom: 8 }}>{t('Clear the list')}</Button>}
    </>}
    <Button variant="primary" onClick={close}>{t('Done')}</Button>
  </>
}
export const dumbbellInventorySheet = () => ui().openSheet(close => <DumbbellInventorySheet close={close} />)

// Your bars (Settings > Equipment, and the plate-loading editor): one weight per bar type for the
// profile's unit (S.barDefaults, lib/bar.js), for every exercise of that type without a bar of its
// own. A short 15 kg olympic bar is set here once instead of on every lift. Logged weights stay
// totals, so history keeps its meaning; only the plate math and the drop steps move.
function BarDefaultsSheet({ close }) {
  const [st, unit, switcher] = useListUnit()
  const set = (eq, w) => update(s => { s.barDefaults = withBarDefault({ unit, barDefaults: s.barDefaults }, eq, w) })
  const any = BAR_TYPES.some(eq => ownBarDefault(st, eq) !== null)
  const name = eq => { const n = t(eq); return n.charAt(0).toLocaleUpperCase() + n.slice(1) }
  return <>
    <h3>{t('Your bars')}</h3>
    <GymOfList kind="barDefaults" />
    {switcher}
    <div className="muted small" style={{ marginBottom: 14 }}>
      {t('What the bars at your gym weigh. Every exercise with that bar counts plates from it, unless you gave the exercise its own. Logged weights stay totals.')}
    </div>
    {BAR_TYPES.map(eq => {
      const w = barTypeWeight(st, eq)
      const builtIn = defaultBarWeight(eq, unit)
      return <div key={eq} style={{ marginBottom: 12 }}>
        <div className="row cfgrow" style={{ marginBottom: 6 }}>
          <Stepper label={name(eq) + ' (' + unit + ')'} value={w} step={unit === 'lb' ? 5 : 2.5} onChange={v => set(eq, v)} />
        </div>
        <div className="chips" style={{ flexWrap: 'wrap', overflow: 'visible', touchAction: 'auto' }}>
          {[...new Set([builtIn, ...barPicks(unit)])].map(p => <button key={p} className={'chip nocap' + (w === p ? ' on' : '')}
            aria-pressed={w === p} aria-label={nameIn(name(eq), fmtNum(p) + ' ' + unit)} onClick={() => set(eq, p)}>{fmtNum(p) + ' ' + unit}</button>)}
        </div>
      </div>
    })}
    <div className="small dim" style={{ margin: '4px 0 14px' }}>
      {t('Most lifts in the library use “{0}”, a few use “{1}”. A short bar for all of them means setting both.', name('barbell'), name('olympic barbell'))}
    </div>
    {any && <Button onClick={() => update(s => { s.barDefaults = withStandardBars({ unit, barDefaults: s.barDefaults }); if (!Object.keys(s.barDefaults).length) delete s.barDefaults })} style={{ marginBottom: 8 }}>{t('Back to the standard bars')}</Button>}
    <Button variant="primary" onClick={close}>{t('Done')}</Button>
  </>
}
export const barDefaultsSheet = () => ui().openSheet(close => <BarDefaultsSheet close={close} />)

/* ============================ exercise detail ============================ */
// Estimated 1RM for one exercise (issue #18): what the log already implies, plus a calculator
// for a set you have not done — so the number is reachable before there is any history.
function OneRM({ ex }) {
  const st = exView(useStore(s => s.S), ex.id)
  const best = best1RM(st, ex.id)
  const [w, setW] = useState(best ? best.w : (isGymSplit(st, ex.id) ? 0 : (st.exWeights[ex.id] || {}).w) || 20)
  const [r, setR] = useState(best ? best.r : 5)
  const est = estimate1RM(w, r, formulaOf(st))
  return <>
    <h4 className="sec">{t('Estimated 1RM')}</h4>
    {best && <div className="small" style={{ marginBottom: 8 }}>
      {t('From your log:')} <b className="accent">{fmtNum(best.est)} {st.unit}</b>
      <span className="dim"> · {t('{0} × {1} on {2}', fmtWeight(best.w, st.unit), best.r, fmtDate(best.d, true))}</span>
    </div>}
    <div className="row cfgrow" style={{ marginBottom: 10 }}>
      <Stepper label={t('Weight ({0})', st.unit)} of={t('Estimated 1RM')} value={w} step={2.5} onChange={setW} />
      <Stepper label={t('Reps')} of={t('Estimated 1RM')} value={r} step={1} decimal={false} onChange={setR} />
    </div>
    <div className="row between" style={{ marginBottom: 4 }}>
      <span className="muted small">{t('Estimate')}</span>
      <b className="accent" style={{ fontSize: 'var(--fs-title3)' }}>{est === null ? '–' : fmtNum(est) + ' ' + st.unit}</b>
    </div>
    <div className="small dim">{est === null
      ? t('Enter a weight and 1–{0} reps. Beyond that it’s basically guesswork.', REP_CAP)
      : formulaOf(st) === 'weighted'
        ? t('A blend of seven formulas: calculated from one set, not a tested max.')
        : t('{0} formula: calculated from one set, not a tested max.', FORMULA_NAMES[formulaOf(st)])}</div>
  </>
}

// A muscle the catalogue credits with nothing (a bench press's biceps, #359) is not one it trains,
// so it is not shown as a tag either; "By muscle" already leaves the exercise out.
const trainedBy = ex => {
  const weights = muscleWeightsOf(ex)
  return name => {
    const slug = canonicalMuscle(name)
    return slug != null && (weights[slug] || 0) !== 0
  }
}
// The detail page's tags, in order: equipment, body part, then every involved muscle,
// primaries first. A word says once what it says: the body part "Chest" and the main muscle
// "Chest" of a bench press were two tags (QA 10-06), and a helper never repeats a main muscle.
// Each involved muscle's share of the exercise's total stimulus: the weights are
// normalised so the involved muscles add up to 100 %.
export function detailTags(ex) {
  const weights = muscleWeightsOf(ex)
  const total = Object.values(weights).reduce((sum, w) => sum + ((w || 0) > 0 ? (w || 0) : 0), 0)
  const pctOf = slug => total > 0 ? Math.round(((weights[slug] || 0) / total * 100)) + '%' : '0%'
  const seen = new Set()
  const out = []
  // `key` lets a label that carries extra text (a percentage) still dedupe on the
  // underlying word, so "Chest 100 %" and "Chest 40 %" never both appear.
  const add = (label, extra, key) => {
    const k = String(key != null ? key : label || '').trim().toLocaleLowerCase()
    if (!k || seen.has(k)) return false
    seen.add(k)
    out.push({ key: out.length, label: capFirst(label), ...extra })
    return true
  }
  // 1) equipment, 2) body part (with the muscle's percentage folded in when the two are the
  //    same word, like "Chest"/"Chest"), 3) every involved muscle, primaries first.
  add(t(ex.eq), { icon: 'kettlebell' })
  const bpSlug = canonicalMuscle(ex.bp)
  const sameWord = bpSlug != null && t(ex.bp).trim().toLocaleLowerCase() === t(MUSCLE_NAME[bpSlug] || bpSlug).trim().toLocaleLowerCase()
  const bpPct = sameWord && bpSlug && (weights[bpSlug] || 0) !== 0 ? ' ' + pctOf(bpSlug) : ''
  add(t(ex.bp) + bpPct, { acc: true }, t(ex.bp))

  // One muscle list for the tag limit: primaries then supporting muscles, at most three tags
  // in total ("Other" counts as one). Three or fewer muscles all get their own tag; more fold
  // the rest into "Other". Marginal rounding keeps the visible percentages within ±1 of 100.
  const all = []
  const pushed = new Set()
  const push = (raw, primary) => {
    const slug = canonicalMuscle(raw)
    if (!slug) return
    const label = t(MUSCLE_NAME[slug] || slug)
    const key = label.toLocaleLowerCase()
    if (pushed.has(key)) return
    if (!((weights[slug] || 0) > 0)) return
    pushed.add(key)
    all.push({ slug, label, primary })
  }
  if (ex.bp === 'cardio' && (weights['cardiovascular system'] || 0) > 0) push('cardiovascular system', true)
  for (const s of (ex.primaries?.length ? ex.primaries : (ex.tg ? [ex.tg] : []))) push(s, true)
  for (const s of (ex.secondaries?.length ? ex.secondaries : smOf(ex))) push(s, false)
  const shown = all.length > 3 ? all.slice(0, 2) : all.slice(0, 3)
  const rest = all.slice(shown.length)
  for (const m of shown) add(m.label + ' ' + pctOf(m.slug), m.primary ? { icon: 'figureStrength' } : undefined, m.label)
  if (rest.length) {
    let restWeight = 0
    for (const m of rest) restWeight += (weights[m.slug] || 0)
    const restPct = total > 0 && restWeight > 0 ? Math.round(restWeight / total * 100) : 0
    if (restPct > 0) {
      add(t('Other') + ' ' + restPct + '%', {
        other: rest.map(m => ({ slug: m.slug, label: capFirst(m.label), pct: pctOf(m.slug) })),
      })
    }
  }
  return out
}

// The star beside an exercise's name: the detail sheet and the sheet a picked exercise opens in
// (adding one mid-workout, #1006), so a favourite can be made right where you meet the exercise.
function FavButton({ id }) {
  const fav = useStore(s => isFav(s.S, id))
  const flipFav = () => {
    let on = false
    update(s => { on = toggleFav(s, id) })
    toast(on ? t('Added to favourites') : t('Removed from favourites'))
  }
  return <button type="button" className={'iconbtn fav-btn' + (fav ? ' on' : '')} aria-pressed={fav}
    aria-label={fav ? t('Remove from favourites') : t('Add to favourites')} onClick={flipFav}>
    <Icon name={fav ? 'starFill' : 'star'} />
  </button>
}

// The first steps, the rest a tap away: enough to remember how a lift goes without a page of text.
const HOW_STEPS = 3
function HowTo({ ex }) {
  const [all, setAll] = useState(false)
  const steps = instrFor(ex)
  if (!steps.length) return null
  return <>
    <h4 className="sec">{t('How to')}{getLang() !== 'en' && !instrTranslated(ex) && <span className="dim" style={{ textTransform: 'none', letterSpacing: 0 }}> · {t('instructions in English')}</span>}</h4>
    {/* dir on the list, not its lines: English steps in an Arabic app number down the left. */}
    <ol className="steps-list" dir="auto">{(all ? steps : steps.slice(0, HOW_STEPS)).map((s, i) => <li key={i}>{s}</li>)}</ol>
    {steps.length > HOW_STEPS && <Button size="sm" variant="ghost" className="how-more" trailingIcon={all ? 'chevronUp' : 'chevronDown'} aria-expanded={all}
      onClick={() => setAll(v => !v)}>{all ? t('Show less') : t('Show all')}</Button>}
  </>
}

function ExerciseDetail({ ex, stay, close }) {
  useLang() // the description and steps arrive in their own chunk the first time a sheet asks
  // The best and last time in the exercise's own weight unit (#657).
  const st = exView(useStore(s => s.S), ex.id)
  const last = lastEntryFor(st, ex.id)
  const best = bestWeightFor(st, ex.id, currentDbLoad(st, ex.id))
  const nfcOK = useNfcSupported()
  // Merge into… is offered for your own exercise, or a catalogue one with something logged or
  // planned to move.
  const canMerge = !ex.missing && (isCustomEx(ex) || (() => { const p = mergePreview(st, ex.id, null); return p.workouts + p.routines + p.days > 0 })())
  const [showOther, setShowOther] = useState(false)
  const [setup, setSetup] = useState(false)
  const user = useStore(s => s.user), config = useStore(s => s.config)
  const weighed = modeOf({ id: ex.id }) === 'reps'
  // What the closed row holds for this exercise, in the words of the headings inside it.
  const setupParts = [...(weighed ? [t('Weight unit'), t('Plate loading')] : []), t('Other names'),
    ...(takesOwnMedia(ex, user, config) ? [t('Your photo or video')] : []), ...(isCustomEx(ex) && !ex.missing ? [t('Duplicate')] : [])]
  return <>
    <div className="row between" style={{ gap: 8, alignItems: 'flex-start' }}>
      <h3 className={'exdetail-name ' + exerciseNameClass(ex)}>{exerciseNameFor(ex)}</h3>
      <FavButton id={ex.id} />
    </div>
    <Media ex={ex} />
    <div className="row" style={{ gap: 6, flexWrap: 'wrap', margin: '10px 0' }}>
      {detailTags(ex).map(tg => {
        if (tg.other) {
          if (!showOther) {
            return <button key={tg.key} type="button" className="tag" onClick={() => setShowOther(true)}>{tg.label}</button>
          }
          return [
            ...tg.other.map((m, i) => <span key={tg.key + '-o-' + i} className="tag dim">{m.label} {m.pct}</span>),
            <button key={tg.key + '-close'} type="button" className="tag" onClick={() => setShowOther(false)} aria-label={t('Close')}>×</button>,
          ]
        }
        return <span key={tg.key} className={'tag' + (tg.acc ? ' acc' : '')}>{tg.icon && <Icon name={tg.icon} />}{tg.label}</span>
      })}
    </div>
    {/* What people open this page for comes first: last time and best, how it is done, the way into
        the plan, then the numbers worked out from the log. Everything that is set once per exercise
        waits in one closed row below (Set up this exercise). */}
    {(last || best > 0) && <div className="ex-last">
      <div className="ex-last-t">
        {last && <div><span className="muted">{`${t('Last time')} · ${fmtDate(last.d)}`}</span>
          <div className="ex-last-s">{last.sets.map(s => setLabel(ex.id, s, last.target, speedUnitOf(st))).join(', ')}</div></div>}
        {best > 0 && <div className="ex-best"><Icon name="trophy" style={{ fontSize: 14, color: 'var(--gold-ink)' }} />{t('Best:')} <b className="accent" style={{ whiteSpace: 'nowrap' }}>{fmtWeight(best, st.unit)}</b></div>}
      </div>
      {last && <Button size="sm" variant="tinted" icon="history" onClick={() => exerciseHistorySheet(ex.id)}>{t('History')}</Button>}
    </div>}
    {descFor(ex) && <div className="exnote" dir="auto">{descFor(ex)}</div>}
    <HowTo key={'how-' + ex.id} ex={ex} />
    {/* A YouTube search for the exercise, opened after the tap and only then (lib/youtube.js). A
        video link of the exercise's own stays first, in the media above. */}
    {youtubeSearchUrl(ex) && <Button variant="ghost" icon="play" style={{ marginTop: 6 }} onClick={() => openExternal(youtubeSearchUrl(ex))}>{t('Watch on YouTube')}</Button>}
    <Button variant="primary" icon="plus" style={{ margin: '10px 0 4px' }} onClick={() => addToRoutineSheet(ex, { stay })}>{t('Add to my plan')}</Button>
    <FormVideosSection exId={ex.id} />
    {/* Beginner to Elite for the main lifts, from the best estimated 1RM against body weight
        (lib/strength-level.js). Hidden without a weigh-in. */}
    <StrengthLevelBlock exId={ex.id} />
    {/* No one-rep max on an assistance machine: the load is the help you were given, so the
        calculator would answer "your 1RM is 23 kg" about a number that gets smaller as you get
        stronger (issue #232). Only an exercise that starts out as weight × reps has one: a plank, a
        carry or cardio has no reps to estimate from. */}
    {modeOf(defaultConfig(ex.id)) === 'reps' && !isAssisted(ex) && <OneRM ex={ex} />}
    {/* The community library: where a copy came from, and tips from people on this server. */}
    <CommunityBits ex={ex} />
    {/* Edit is an ordinary button; Delete waits at the very end, apart (P6). */}
    {isCustomEx(ex) && <Button icon="pencil" style={{ marginTop: 18 }} onClick={() => { close(); customExSheet(ex) }}>{t('Edit')}</Button>}
    <OptionsFold title={t('Set up this exercise')} summary={setupParts.join(' · ')} open={setup} onToggle={() => setSetup(o => !o)} tour={weighed ? 'ex-unit' : undefined}>
      <ExerciseAliasesEditor key={ex.id} ex={ex} />
      {/* Your own photo or video on a built-in exercise (#259, #534): shown instead of the animation
          or beside it, private to your account (components/OwnExerciseMedia.jsx). */}
      <OwnExerciseMedia ex={ex} />
      {weighed && <>
        <h4 className="sec">{t('Weight unit')}</h4>
        <ExUnitRow ex={ex} />
        <GymSplitRow ex={ex} />
        <h4 className="sec">{t('Plate loading')}</h4>
        <BarWeightEditor ex={ex} extra={t('You still log the total weight. This only feeds the plate line under each set.')} />
        {canHaveStack(ex) && <><h4 className="sec">{t('Weight stack')}</h4><StackEditor ex={ex} /></>}
      </>}
      {/* The exercise's own default meaning of its weight (S.dbLoad), stamped like the loading
          above. A routine can still pick its own on the exercise's settings. */}
      {isBellEx(ex) && <>
        <h4 className="sec">{t('Weight means')}</h4>
        <DbLoadPicker ex={ex} value={dbLoadFor(st, ex.id)}
          onChange={v => update(s => { s.dbLoad = withDbLoad(s.dbLoad, ex.id, v) })} />
      </>}
      {/* A sticker on the machine that jumps to this exercise in a workout (components/Nfc.jsx). */}
      {nfcOK && !ex.missing && <Button icon="nfc" style={{ marginTop: 14 }} onClick={() => nfcExerciseSheet(ex)}>{t('Write NFC sticker for this exercise')}</Button>}
      {/* The same exercise on another machine or at another gym, with a history of its own
          (lib/exercise-copy.ts): it opens in the edit form, ready for its own name. */}
      {!ex.missing && <Button icon="copy" style={{ marginTop: 14 }} onClick={() => { close(); duplicateExercise(ex) }}>
        {isCustomEx(ex) ? t('Duplicate') : t('Make a custom copy')}</Button>}
      {/* Merge into… (#656, lib/exercise-merge.js) moves its history and plans onto another and then
          deletes or hides it: the last of the setup, and it asks first. */}
      {canMerge && <div className="sect-b ex-merge">
        <button type="button" className="lrow tap" onClick={() => mergeExerciseFlow(ex, close)}>
          <Icon name="merge" className="ex-del-i ex-merge-i" /><span className="lrow-m"><span className="lrow-t">{t('Merge into…')}</span></span>
        </button>
      </div>}
    </OptionsFold>
    {/* The catalogue is community-edited (catalogue/README.md): a wrong muscle, a clumsy step or a
        missing translation is one tap from an issue that already names the exercise. */}
    {!isCustomEx(ex) && !ex.missing && <a className="small dim exfix-link" target="_blank" rel="noopener"
      href={'https://github.com/DuarteSantos8/openGym/issues/new?template=exercise.yml&exercise=' + encodeURIComponent(ex.id + ', ' + ex.n)}>
      <Icon name="pencil" /> {t('Suggest a fix for this exercise')}</a>}
    {/* The end of the sheet: Delete, red and on its own (P6). It asks. */}
    {isCustomEx(ex) && <div className="sect-b ex-del">
      <button type="button" className="lrow tap danger" onClick={() => deleteCustomEx(ex, close)}>
        <Icon name="trash" className="ex-del-i" /><span className="lrow-m"><span className="lrow-t">{t('Delete exercise')}</span></span>
      </button>
    </div>}
  </>
}
// `stay`: opened over a picker (#123). Adding the exercise to a routine from here leaves the picker,
// and what it is picking for, where they are.
export const exerciseDetailSheet = (ex, opts) => ui().openSheet(close => <ExerciseDetail ex={ex} stay={opts?.stay === true} close={close} />)

/** A copy of `ex` among your own exercises (lib/exercise-copy.ts), then its edit form to name it. */
export function duplicateExercise(ex) {
  const copy = exerciseCopy(S(), ex, exerciseNameText(ex))
  update(s => { (s.customEx = s.customEx || []).push(copy) })
  // The picture of a copy of your own is the same stored file: nothing to upload again.
  toast(t('“{0}” created', copy.n))
  customExSheet(EXIDX[copy.id] || copy, undefined, undefined, true)
  return copy
}

/* ============================ exercise history ============================ */
// What you did on this exercise before, reachable mid-workout (issue #43): the curve first,
// then the last sessions set by set, so the question "what did I do last month" is answered
// without leaving the workout for Stats. Derived once per log change — the sheet re-renders on
// every store tick while a session runs, and LineChart drops its hover whenever `points`
// changes identity, so a series rebuilt per render would lose the tooltip under your finger.
function ExerciseHistory({ exId }) {
  // The exercise's sets, chart, best and 1RM in its own weight unit (#657); the volume line of a
  // session is this exercise's own, so it follows the same unit.
  const full = exView(useStore(s => s.S), exId)
  // An exercise kept per gym (#988) shows one gym or brand at a time, or all of them.
  const { S: st, chooser: placeChips } = useGymPlace(full, exId)
  const ex = exOr(exId)
  const h = useMemo(() => exerciseHistory(st, exId), [st.workouts, exId, st.volumeWarmups, st.oneRmFormula])
  const [curve, setCurve] = useState('top')
  // Against body weight, as in Stats: the estimated 1RM (body weight included for bodyweight and
  // assisted work) as a % of the body weight then. Only for rep work, and only once two sessions
  // have a body weight to compare with.
  const formula = formulaOf(st)
  // The 1RM estimate refuses sets above ~12 reps (lib/onerm.js REP_CAP), so a calf raise or a leg
  // press done for 15-20 has none; its curve then follows the heaviest set instead (as Stats does),
  // when that one varies. An assistance machine has no 1RM either, and is always the heaviest set.
  const { pts: rel, top: relTop } = useMemo(() => {
    if (h.metric !== 'weight' && h.metric !== 'reps') return { pts: [], top: false }
    const toPct = p => ({ t: p.t, d: p.d, y: p.y * 100, assisted: p.assisted })
    const est = relativeSeries(st, exId, { basis: 'e1rm', formula })
    if (est.length >= 2) return { pts: est.map(toPct), top: est.some(p => p.assisted) }
    const top = relativeSeries(st, exId, { basis: 'top', formula })
    const varies = top.length >= 2 && top.some(p => Math.abs(p.y - top[0].y) > 1e-9)
    return varies ? { pts: top.map(toPct), top: true } : { pts: [], top: false }
  }, [st.workouts, st.bodyweight, st.dbLoad, exId, h.metric, formula])
  const canRel = rel.length >= 2
  const onRel = curve === 'bodyweight' && canRel
  const onE1 = !onRel && curve === 'e1rm' && h.e1rmPoints.length > 0
  const unit = h.metric === 'weight' ? st.unit : h.metric === 'reps' ? t('reps') : h.metric === 'sec' ? 's' : h.metric === 'm' ? 'm' : t('min')
  const e1Best = useMemo(() => Math.max(0, ...h.e1rmPoints.map(p => p.y)), [h])
  const relBest = useMemo(() => Math.max(0, ...rel.map(p => p.y)), [rel])
  const curveOpts = []
  if (h.e1rmPoints.length > 0 && h.metric === 'weight') curveOpts.push({ value: 'top', label: t('Top set') }, { value: 'e1rm', label: t('Est. 1RM') })
  if (canRel) {
    if (!curveOpts.length) curveOpts.push({ value: 'top', label: h.metric === 'reps' ? t('Max reps') : t('Top set') })
    curveOpts.push({ value: 'bodyweight', label: t('Bodyweight') })
  }
  if (!h.total) return <>
    <h3 className={exerciseNameClass(ex)}>{exerciseNameFor(ex)}</h3>
    <div className="empty"><div className="ico"><Icon name="history" /></div>{t('No sessions logged yet')}</div>
  </>
  // Records per rep count (gm-live 1.4.5, lib/set-records.js): the heaviest for 1 to 12 reps with
  // its date, and greyed beside it what the best estimated 1RM says is possible for that many.
  const repTable = h.metric === 'weight' ? repRecordTable(st, exId, { as: currentDbLoad(st, exId), formula }) : []
  // The trophies each set of a session earned, against the sessions before it.
  const recsOf = s => {
    if (!liveRecordsOn(st)) return []
    const wk = st.workouts.find(x => x.id != null && x.id === s.id)
    // The session's rows merge every entry of the exercise; kept out of progression when all of them were (#2138).
    const own = (wk?.entries || []).filter(e => e && e.id === exId)
    const noProg = own.length > 0 && own.every(e => entryExcluded(wk, e))
    return wk && s.mode === 'reps' ? savedEntryRecords(st, wk, { id: exId, sets: s.sets, ...(own[0]?.brand ? { brand: own[0].brand } : {}), ...(noProg ? { noProg } : {}) }, { as: currentDbLoad(st, exId), formula }) : []
  }
  const tail = s => [
    s.volume > 0 && t('Volume') + ' ' + fmtVol(s.volume, st.unit),
    s.e1rm != null && t('Est. 1RM') + ' ' + fmtWeight(s.e1rm, st.unit),
  ].filter(Boolean).join(' · ')
  return <>
    <h3 className={exerciseNameClass(ex)} style={{ marginBottom: 2 }}>{exerciseNameFor(ex)}</h3>
    <div className="muted small" style={{ marginBottom: 10 }}>{t('Exercise history')} · {tn('{0} session', '{0} sessions', h.total)}</div>
    {/* Only reps work with a load produces an estimate, so the toggle is absent for the rest. */}
    {placeChips}
    {curveOpts.length > 1 && <Segmented className="seg-range" value={onRel ? 'bodyweight' : onE1 ? 'e1rm' : 'top'} onChange={setCurve} options={curveOpts} />}
    <div className="chart" style={{ marginTop: 8 }}>
      <LineChart points={onRel ? rel : onE1 ? h.e1rmPoints : h.points} h={140} unit={onRel ? '% BW' : onE1 ? st.unit : unit} color="var(--blue)" ariaLabel={exerciseNameFor(ex)} />
    </div>
    <div className="small row" style={{ margin: '6px 0 4px', gap: 5 }}>
      <Icon name="trophy" style={{ fontSize: 14, color: 'var(--gold-ink)' }} />
      {t('Best:')} <b className="accent">{onRel ? fmtNum(relBest) + ' % BW' : fmtNum(onE1 ? e1Best : h.best) + ' ' + (onE1 ? st.unit : unit)}</b>
    </div>
    {onRel && <div className="small dim">{relTop ? t('Heaviest set as a share of body weight, per workout') : t('Estimated 1RM as a share of body weight, per workout')}</div>}
    {repTable.length > 0 && <RepRecords rows={repTable} unit={st.unit} assisted={isAssisted(exId)} />}
    <FormVideosSection exId={exId} />
    <h4 className="sec">{h.sessions.length < h.total ? t('Last {0} sessions', h.sessions.length) : t('Sessions')}</h4>
    <div className="list">
      {h.sessions.map(s => {
        const recs = recsOf(s)
        // The session badge summarizes the same records as its set trophies. Keep the
        // metric-based marker for modes without set records and when they are turned off.
        const pr = liveRecordsOn(st) && s.mode === 'reps' ? recs.some(kinds => kinds.length > 0) : s.pr
        return <div key={s.id} className="item" style={{ alignItems: 'flex-start' }}>
          <div className="grow">
            <div className="tt">{fmtDate(s.d, true)} {pr && <span className="pr"><Icon name="trophy" />PR</span>}</div>
            <div className="ss">{s.sets.map((x, j) => <Fragment key={j}>{j > 0 && '  ·  '}{keepRun(setLabel(exId, x, s.target, speedUnitOf(st)))}{recs[j]?.length > 0 && <RecordBadge kinds={recs[j]} assisted={isAssisted(exId)} />}</Fragment>)}</div>
            {tail(s) && <div className="small dim" style={{ marginTop: 3 }}>{tail(s)}</div>}
          </div>
          {s.value != null && s.value > 0 && <b className="accent nocap" style={{ whiteSpace: 'nowrap' }}>{fmtNum(s.value)} {unit}</b>}
        </div>
      })}
    </div>
  </>
}
// The rep-record table of the history sheet. Rows with nothing logged and nothing estimated stay
// out; "possible" is shown only where it is more than what you have done.
function RepRecords({ rows, unit, assisted }) {
  const shown = rows.filter(r => r.best || r.possible)
  if (!shown.length) return null
  return <>
    <h4 className="sec">{t('Rep records')}</h4>
    <table className="reptable">
      <thead><tr><th scope="col">{t('Reps')}</th><th scope="col">{t('Best')}</th><th scope="col">{!assisted && t('Possible')}</th></tr></thead>
      <tbody>{shown.map(r => <tr key={r.r}>
        <th scope="row">{r.r}</th>
        <td>{r.best ? <><b>{fmtNum(r.best.w)} {unit}</b> <span className="dim">{fmtDate(r.best.d, true)}</span></> : <span className="dim">–</span>}</td>
        <td className="dim">{!assisted && r.possible && (!r.best || r.possible > r.best.w) ? isoRun(`${r.r} × ${fmtNum(r.possible)} ${unit}`) : ''}</td>
      </tr>)}</tbody>
    </table>
    {!assisted && shown.some(r => r.possible) && <div className="small dim" style={{ marginTop: 4 }}>{t('Possible: what your best estimated 1RM says you could do for that many reps.')}</div>}
  </>
}
export const exerciseHistorySheet = exId => ui().openSheet(close => <ExerciseHistory exId={exId} close={close} />)

/* ============================ add to routine ============================ */
// One routine or several (#1466, thanks @devcoons, whose #1134 had the idea of copying an
// exercise between routines): tap the routines to tick them, then one settings sheet, and the
// same sets, reps and weight go into each. New routine still starts one straight away.
function AddToRoutine({ ex, stay, close }) {
  const st = useStore(s => s.S)
  const [picked, setPicked] = useState([])
  const toggle = id => setPicked(p => (p.includes(id) ? p.filter(x => x !== id) : [...p, id]))
  const addNew = () => {
    close()
    exConfigSheet(ex, null, cfg => {
      const r = { id: uid(), name: t('New routine'), emoji: DEFAULT_GLYPH, ex: [{ id: ex.id, ...cfg }] }
      update(s => { s.routines.push(r) })
      toast(t('“{0}” added to {1}', exerciseNameText(ex), r.name))
      if (!stay) nav('/plan/r/' + r.id)
    }, null, null)
  }
  const next = () => {
    // In the order of the plan, not the order they were ticked.
    const ids = st.routines.map(r => r.id).filter(id => picked.includes(id))
    if (!ids.length) return
    close()
    exConfigSheet(ex, null, cfg => {
      update(s => { for (const r of s.routines) if (ids.includes(r.id)) r.ex.push({ id: ex.id, ...structuredClone(cfg) }) })   // a copy each: an edit to one slot later must not reach the others
      const names = S().routines.filter(r => ids.includes(r.id)).map(r => r.name)
      if (names.length) toast(t('“{0}” added to {1}', exerciseNameText(ex), names.join(', ')))
    }, null, ids.length === 1 ? st.routines.find(x => x.id === ids[0]) : null)
  }
  return <>
    <h3 className={exerciseNameClass(ex)}>{t('Add “{0}”', exerciseNameFor(ex))}</h3>
    <div className="muted small" style={{ marginBottom: 12 }}>{t('Pick one routine or more. Sets, reps and weight come next.')}</div>
    <RoutineGroups routines={st.routines} row={(r, folder) => {
      const on = picked.includes(r.id)
      return <div key={r.id} className="item" {...tappable(() => toggle(r.id))} role="checkbox" aria-checked={on}>
        <span className="lrow-i"><Icon name={glyphOf(r.emoji)} /></span>
        <div className="grow"><div className="tt"><RoutineName r={r} /></div><div className="ss">{[exCount(r.ex.length), folder].filter(Boolean).join(' · ')}</div></div>
        {r.ex.some(e => e.id === ex.id) && <span className="tag">{capFirst(t('already in'))}</span>}
        <Icon name={on ? 'checkCircle' : 'plus'} className="chev" style={on ? { color: 'var(--acc)' } : undefined} />
      </div>
    }} />
    <div className="list">
      <div className="item" {...tappable(addNew)}><span className="lrow-i" style={{ background: 'var(--surface-3)' }}><Icon name="plusCircle" /></span>
        <div className="grow"><div className="tt">{t('New routine')}</div><div className="ss">{t('Create one and start with this exercise')}</div></div><Icon name="plus" className="chev" /></div>
    </div>
    {/* pinned: with many routines a tap only ticks, and Next fell below the fold (#1967) */}
    {st.routines.length > 0 && <div className="mk-foot"><Button variant="primary" disabled={!picked.length} onClick={next}>{t('Next')}</Button></div>}
  </>
}
export const addToRoutineSheet = (ex, opts) => ui().openSheet(close => <AddToRoutine ex={ex} stay={opts?.stay === true} close={close} />)

/* ============================ custom exercises (issue #11) ============================ */
// Name + body part is all it takes — the exercise then behaves like any built-in one
// (planning, logging, PRs, stats). A photo, GIF or video of your own, and a link to a video or
// guide, are optional (components/CustomMediaField.jsx): the state keeps a small reference to the
// file, never the file itself, and the link is cleaned on save and again whenever it is opened.
function CustomExForm({ existing, prefill, onDone, close, copy = false }) {
  const nameRef = useRef(null)
  const onNameFocus = useSheetKeyboard(nameRef)
  const [n, setN] = useState(existing ? existing.n : (prefill || ''))
  const [aliases, setAliases] = useState(() => normalizeAliases(existing?.aliases).join(', '))
  const [aliasesOpen, setAliasesOpen] = useState(false)
  const [bp, setBp] = useState(existing ? existing.bp : '')
  const [eq, setEq] = useState(existing ? (existing.eq || '') : '')
  // Your own kit it needs (#323): it then shows only at gyms whose profile has it.
  const [kit, setKit] = useState(() => kitOf(existing))
  const knownKitList = knownKit(useStore.getState().S)
  const storedEq = existing && typeof existing.eq === 'string' && existing.eq && !ALL_EQUIPMENT.includes(existing.eq) ? existing.eq : null
  const [desc, setDesc] = useState(existing ? (existing.desc || '') : '')
  const [media, setMedia] = useState(() => mediaOf(existing))
  // Whether this form changed the media at all. An edit that did not touch it writes back what the
  // exercise had, byte for byte: a ref from a newer version of the app (a codec or type this one
  // does not know) reads as nothing here, and re-normalizing it on a rename would delete it on
  // every device.
  const [mediaTouched, setMediaTouched] = useState(false)
  const [url, setUrl] = useState(existing && typeof existing.url === 'string' ? existing.url : '')
  const onMedia = patch => {
    if ('media' in patch) { setMedia(patch.media); setMediaTouched(true) }
    if ('url' in patch) setUrl(patch.url)
  }
  // Saved before the 1.4.5 split (#638, no `mv: 2`): "Lats & upper back" was one muscle, so it
  // opens as both. A plain "Shoulders" stays as it is, a chip of its own until it is swapped for a head.
  const legacyEx = !!existing && existing.mv !== MUSCLE_MODEL
  const fromLegacy = list => (legacyEx ? [...new Set(list.flatMap(m => (m === 'upper-back' ? ['lats', 'upper-back'] : [m])))] : list)
  const [primaries, setPrimaries] = useState(() => {
    if (existing && Array.isArray(existing.primaries) && existing.primaries.length) return fromLegacy([...existing.primaries])
    if (existing?.bp === 'cardio') return ['cardiovascular system']
    const norm = hasExplicitMuscleMetadata(existing || {}) ? muscleGroupsOf(existing || {}) : []
    return norm.length ? [norm[0]] : []
  })
  const [secondaries, setSecondaries] = useState(() => {
    if (existing && Array.isArray(existing.primaries) && existing.primaries.length) return fromLegacy([...(existing.secondaries || [])])
    const norm = hasExplicitMuscleMetadata(existing || {}) ? muscleGroupsOf(existing || {}) : []
    return norm.slice(1)
  })
  // Every primary chip this sheet saw a tap on, in that order. `primaries` alone cannot say what the
  // user reached for first: an existing exercise seeds it in the map's order, because that is how the
  // muscles are stored. The taps are the only record of the user's own order, and they decide the
  // target when the one the exercise had is un-ticked.
  const [primaryTaps, setPrimaryTaps] = useState([])
  // The map's muscles, plus the whole shoulder while an older exercise still names it.
  const chipMuscles = [...primaries, ...secondaries].includes('deltoids') ? inMuscleOrder([...MUSCLES, 'deltoids']) : MUSCLES
  const togglePrimary = value => {
    setPrimaryTaps(current => [...current, value])
    setPrimaries(current => current.includes(value) ? current.filter(m => m !== value) : [...current, value])
  }
  const toggleSecondary = value => setSecondaries(current => current.includes(value) ? current.filter(m => m !== value) : [...current, value])
  const save = () => {
    const name = n.trim()
    if (!name) { toast(t('Give it a name')); return }
    if (!bp) { toast(t('Pick a body part')); return }
    if (!eq) { toast(t('Pick equipment')); return }
    // An exercise kept under its own name is not a duplicate, even when the catalogue has one
    // spelled the same (an imported "trap bar deadlift"): only a new or changed name is checked.
    const renamed = !existing || name.toLowerCase() !== String(existing.n || '').trim().toLowerCase()
    const dup = renamed && allExercises(S()).find(e => e.n.toLowerCase() === name.toLowerCase() && e.id !== (existing || {}).id)
    if (dup) { toast(t('“{0}” already exists', dup.n)); return }
    const d = desc.trim().slice(0, 1000)
    // An empty field removes the link; anything else has to be a web address.
    const link = url.trim() ? cleanUrl(url) : null
    if (url.trim() && !link) { toast(t('That link is not a web address')); return }
    const keepMedia = !!existing && !mediaTouched
    const ref = keepMedia ? null : normalizeMediaRef(media)
    // Stored in the map's order, not the order the chips were tapped in — the tags on the exercise
    // used to shuffle with every edit.
    const prim = bp === 'cardio' ? ['cardiovascular system'] : inMuscleOrder(primaries)
    const sm = inMuscleOrder(secondaries.filter(m => !prim.includes(m)))
    const groups = [...prim, ...sm]
    // The one-word target (the library row, the picker, the Muscles view) is not the sorted list's
    // head — a hip thrust with Traps as an extra primary is not a Traps exercise. It is the primary
    // tapped first, and an edit keeps the exercise's target as long as that muscle is still a primary.
    // Once that muscle is gone the next answer is the first one tapped here that survived — a tap that
    // only turned a chip off says nothing and is skipped with it. The sorted list is the last resort,
    // for the user who drops the target and adds nothing in its place.
    const tg = (existing && prim.includes(existing.tg)) ? existing.tg : (primaryTaps.find(m => prim.includes(m)) || prim[0] || '')
    let id = existing && existing.id
    const extra = c => {
      c.aliases = normalizeAliases(aliases)
      if (kit.length) c.kit = kit; else delete c.kit
      if (!keepMedia) { if (ref) c.media = ref; else delete c.media }
      if (link) c.url = link; else delete c.url
    }
    if (existing) update(s => { const c = (s.customEx || []).find(x => x.id === id); if (c) {
      c.n = name; c.bp = bp; c.desc = d; c.tg = tg; c.sm = sm; c.muscleGroups = groups; c.primaries = prim; c.secondaries = sm; c.eq = eq
      c.mv = MUSCLE_MODEL
      extra(c)
    } })
    else {
      id = 'c' + uid()
      update(s => { const c = { id, n: name, bp, desc: d, tg, sm, muscleGroups: groups, primaries: prim, secondaries: sm, eq, custom: true, mv: MUSCLE_MODEL }; extra(c); (s.customEx = s.customEx || []).push(c) })
    }
    // The file goes to the server now rather than after the state's own debounce: another device
    // that sees the reference first shows a tile until it arrives.
    if (ref) syncMedia({ force: true })
    close()
    toast(existing ? t('Saved') : t('“{0}” created', name))
    onDone && onDone(EXIDX[id])
  }
  return <>
    {/* A copy just made (duplicateExercise) is saved already, but to the person it is a new one. */}
    <h3>{copy ? t('New copy') : existing ? t('Edit custom exercise') : t('Create your own exercise')}</h3>
    <div className="muted small" style={{ marginBottom: 12 }}>{t('Name it and pick a body part. It works just like any other exercise.')}</div>
    <input ref={nameRef} className="input" data-tour="cx-name" placeholder={t('Exercise name')} maxLength={80} value={n} onFocus={onNameFocus} onChange={e => setN(e.target.value)} />
    {aliasesOpen ? <ExerciseAliasesField value={aliases} onChange={setAliases} autoFocus />
      : <div><ExerciseAliasesLink names={normalizeAliases(aliases)} onOpen={() => setAliasesOpen(true)} /></div>}
    <div className="chips" data-tour="cx-bp" style={{ margin: '12px 0' }}>
      {BODYPARTS.map(b => <button key={b} className={'chip' + (bp === b ? ' on' : '')} onClick={() => setBp(b)}>{capFirst(t(b))}</button>)}
    </div>
    <div className="chips" data-tour="cx-eq" style={{ margin: '12px 0' }}>
      {ALL_EQUIPMENT.map(k => (<button key={k} className={'chip' + (eq === k ? ' on' : '')} onClick={() => setEq(k)}>{capFirst(t(k))}</button>))}
      {/* An imported exercise can carry equipment the list does not have (`custom` from a CSV or
          Hevy import). It stays a chip of its own, picked, so Save does not stop on "Pick equipment". */}
      {storedEq && <button key={storedEq} className={'chip' + (eq === storedEq ? ' on' : '')} onClick={() => setEq(storedEq)}>{capFirst(t(storedEq))}</button>}
    </div>
    <KitChips value={kit} onChange={setKit} known={knownKitList} label={t('Needs your own kit (optional)')} />
    {bp && <>
      {bp !== 'cardio' && <MultiSelectRow title={t('Primary muscle groups')} sheetTitle={t('Primary muscle groups')}
        values={primaries}
        options={chipMuscles.map(m => ({ value: m, label: t(MUSCLE_NAME[m]) }))}
        onToggle={togglePrimary} noneLabel={t('No explicit muscle group')} doneLabel={t('Done')} />
      }
      <MultiSelectRow title={t('Additional muscle groups')} sheetTitle={t('Additional muscle groups')}
        values={secondaries}
        options={chipMuscles.filter(m => !primaries.includes(m)).map(m => ({ value: m, label: t(MUSCLE_NAME[m]) }))}
        onToggle={toggleSecondary} noneLabel={t('No explicit muscle group')} doneLabel={t('Done')} />
    </>}
    {bp === 'cardio' && <div className="small dim row" style={{ marginBottom: 10, gap: 5 }}><Icon name="figureRun" style={{ fontSize: 'var(--fs-footnote)' }} />{t('Cardio exercises log time + speed instead of weight × reps.')}</div>}
    <textarea className="input" rows={4} maxLength={1000} placeholder={t('Description (optional): setup, cues, anything you want to remember')}
      style={{ margin: '4px 0 14px' }} value={desc} onChange={e => setDesc(e.target.value)} />
    <div data-tour="cx-media"><CustomMediaField media={media} url={url} onChange={onMedia} /></div>
    <div style={{ height: 14 }} />
    <Button variant="primary" data-tour="cx-save" onClick={save}>{existing ? t('Save') : t('Create exercise')}</Button>
    {existing && <><div style={{ height: 8 }} /><Button variant="danger" icon="trash" onClick={() => { close(); deleteCustomEx(existing) }}>{t('Delete exercise')}</Button></>}
  </>
}
export const customExSheet = (existing, onDone, prefill, copy = false) => ui().openSheet(close => <CustomExForm existing={existing} prefill={prefill} onDone={onDone} close={close} copy={copy} />)

export function deleteCustomEx(ex, afterDelete) {
  if (S().active?.entries.some(e => e.id === ex.id)) { toast(t('Finish your current workout first')); return }
  confirmSheet({
    title: t('Delete “{0}”?', ex.n),
    message: t('It will be removed from your routines. Already-logged workouts keep their sets.'),
    confirmText: t('Delete'), danger: true,
    onConfirm: () => {
      update(s => {
        // Keep display and muscle metadata in history before the custom catalogue row disappears.
        const snapshot = exerciseMuscleSnapshot(ex)
        s.workouts.forEach(w => w.entries.forEach(e => {
          if (e.id !== ex.id) return
          e.n = ex.n
          if (!e.muscleSnapshot || !Object.keys(e.muscleSnapshot).length) e.muscleSnapshot = snapshot
        }))
        s.customEx = (s.customEx || []).filter(x => x.id !== ex.id)
        s.routines.forEach(r => { r.ex = r.ex.filter(e => e.id !== ex.id); cleanupSg(r.ex) })
        // And the dates edited on their own, which hold copies of those slots (lib/day-edit.ts).
        if (s.dayEdits) {
          s.dayEdits = mapDayEdits(s.dayEdits, list => {
            if (!list.some(e => e?.id === ex.id)) return list
            const kept = list.filter(e => e?.id !== ex.id).map(e => ({ ...e }))
            cleanupSg(kept)
            return kept
          })
        }
        delete s.exWeights[ex.id]
        s.favEx = (s.favEx || []).filter(id => id !== ex.id)
      })
      toast(t('Exercise deleted'))
      afterDelete && afterDelete()
    }
  })
}

// Merge into… (#656): pick the exercise this one's history goes to, see what moves, confirm; the
// toast's Undo puts it all back (lib/exercise-merge.js).
export function mergeExerciseFlow(ex, afterMerge) {
  if (S().active?.entries.some(e => e.id === ex.id)) { toast(t('Finish your current workout first')); return }
  const name = exerciseNameText(ex)
  const picker = exercisePicker(target => {
    picker.close()
    const live = S()
    const why = mergeBlocked(live, ex.id, target.id)
    if (why) { toast(t(why)); return }
    const p = mergePreview(live, ex.id, target.id)
    const into = exerciseNameText(target)
    const moves = [
      p.workouts && tn('{0} workout', '{0} workouts', p.workouts),
      p.routines && tn('{0} routine', '{0} routines', p.routines),
      p.programmes && tn('{0} programme', '{0} programmes', p.programmes),
      p.days && tn('{0} edited day', '{0} edited days', p.days),
    ].filter(Boolean)
    confirmSheet({
      title: t('Merge into “{0}”?', into),
      message: [
        moves.length ? t('{0} move to “{1}”, with every set, note and record.', moves.join(', '), into) : t('Nothing is logged or planned with it yet.'),
        p.custom ? t('Then “{0}” is deleted.', name) : t('Then “{0}” is hidden from your lists, and searching for it finds “{1}”.', name, into),
      ].join(' '),
      confirmText: t('Merge'),
      onConfirm: () => {
        let undo = null
        try { update(s => { undo = mergeExercise(s, ex.id, target.id, { names: [name] }).undo }) } catch (e) { toast(t(e.message)); return }
        afterMerge && afterMerge()
        ui().toast(t('Merged into “{0}”', into), { action: t('Undo'), onAction: () => { if (undo) update(s => undoMerge(s, undo)) } })
      },
    })
  }, { title: t('Merge into…'), actionIcon: 'merge' })
}

/* ============================ exercise picker ============================ */
// The swap pickers' own scope (#473): exercises sharing the swapped exercise's target muscle.
const SAME = '≈'
function ExercisePicker({ onPick, title, close, like, actionIcon, backups, askCoach, into }) {
  const st = useStore(s => s.S)
  const langV = useLang()
  const isSwap = !!like || title === t('Swap exercise') || title === t('Replace exercise') || title === 'Swap exercise' || title === 'Replace exercise'
  const quickIcon = actionIcon || (isSwap ? 'swap' : 'plus')
  const quickLabel = e => isSwap
    ? (title ? `${title}: ${exerciseNameText(e)}` : `${t('Swap exercise')}: ${exerciseNameText(e)}`)
    : t('Add “{0}”', exerciseNameText(e))
  // What you have logged or planned: the "Chosen" chip, and what a row says about it.
  const usage = useMemo(() => usageOf(st), [st.routines, st.workouts]) // eslint-disable-line react-hooks/exhaustive-deps
  const lastDays = useMemo(() => lastDoneDays(st), [st.workouts]) // eslint-disable-line react-hooks/exhaustive-deps
  const planned = useMemo(() => plannedIn(st), [st.routines]) // eslint-disable-line react-hooks/exhaustive-deps
  // The order goes by how it was when the picker opened: an exercise just added would jump to the
  // top of the list otherwise, and the next one slide away from under your thumb.
  const [order] = useState(() => usageOf(st))
  // Building a routine (`into`): what is in it now, and how much of that came in since the picker opened.
  const here = into ? into.ids(st) : null
  const [before] = useState(() => (here ? here.length : 0))
  const added = here ? Math.max(0, here.length - before) : 0
  const touring = useTourRunning()   // the tutorial's bar has its own Done, in the same place
  const [q, setQ] = useState('')
  const backupList = (Array.isArray(backups) ? backups : []).map(id => EXIDX[id]).filter(Boolean)
  // What a swap is away from: the picker opens on what trains the same muscle, if anything you
  // can use does, and "All" is one tap back to everything. Suggested substitutes (#674) lead
  // whichever list that is.
  const likeEx = like ? (EXIDX[like] || allExercises(st).find(e => e.id === like) || null) : null
  // A muscle nothing else trains gets no chip at all rather than one that lists nothing.
  const likeTg = swapMuscleOf(likeEx) && sameMuscleFirst(allExercises(st), likeEx).length ? swapMuscleOf(likeEx) : ''
  const [bp, setBp] = useState(() => {
    if (!likeTg) return ''
    const prof = activeProfile(st)
    return sameMuscleFirst(allExercises(st), likeEx).some(e => !prof || exAvailable(st, e)) ? SAME : ''
  })                                        // '' = all, '★' = chosen, '☆' = favourites, '≈' = same muscle, else a body part
  const [eq, setEq] = useState([])          // [] = any equipment, else any of the picks (Discord)
  const [cat, setCat] = useState([])        // [] = any type, likewise
  const [showAll, setShowAll] = useState(false)
  // The gym a swap's list is filtered for (#674): null follows the active gym from Settings, ''
  // is all equipment, else a profile's id. Picking one here only filters this list. Switching
  // the gym for real stays in Settings, so a swap at a friend's gym never changes what your
  // own sessions, Home and the gym reminder think you have.
  const [gym, setGym] = useState(null)
  const [shown, setShown] = useState(50)
  const [byMuscle, setByMuscle] = useState(false)
  const searchRef = useRef(null)
  const onSearchFocus = useSheetKeyboard(searchRef)
  const moreRef = useAutoMore(() => setShown(s => s + 50))
  const all = useMemo(() => allExercises(st).filter(e => e.id !== like), [st.customEx, st.exAliases, st.exShownName, like]) // eslint-disable-line react-hooks/exhaustive-deps
  // The search words, built while the phone is idle before the first letter (review 1.4.6).
  useEffect(() => { warmSearch(all) }, []) // eslint-disable-line react-hooks/exhaustive-deps
  const gymS = useMemo(() => (gym == null ? st : { ...st, equipFilterOn: !!gym, activeEquipId: gym || st.activeEquipId }), [gym, st])
  const profile = activeProfile(gymS)
  const profiles = st.equipProfiles || []
  const { inPart, catOn, gymHidden, eqOn, f } = useMemo(() => {
    const inScope = e => bp === '★' ? usage[e.id] : bp === '☆' ? isFav(st, e.id) : (!bp || e.bp === bp)
    // By name, and by the machine brand you gave it at a gym (#1082, lib/brand-search.js).
    let ip = searchWithBrands(bp === SAME ? sameMuscleFirst(all, likeEx) : all.filter(inScope), st, q)
    if (bp === '★') ip = [...ip].sort((a, b) => ((order[b.id] || 0) - (order[a.id] || 0)) || exerciseNameFor(a).localeCompare(exerciseNameFor(b)))
    // The Library's Type row (issue #521), with its fallback: a type the search or muscle group
    // narrowed away is ignored for this view, not forgotten.
    const byCat = byCategories(ip, cat)
    const eqF = (profile && !showAll) ? byCat.list.filter(e => exAvailable(gymS, e)) : byCat.list
    // What a search found that the gym leaves out, counted under the results.
    const hidden = q.trim() ? byCat.list.length - eqF.length : 0
    // An equipment pick the search narrowed away is dropped for this view, so you never hit a dead end.
    const byEq = byEquipment(eqF, eq)
    // Favourites float to the top of whatever the filters left (issue #6), the rest keeps its order.
    // On the same-muscle list the equipment order wins: what is on the same kit comes first,
    // favourites leading within each half.
    // While searching, what you have logged or planned follows right after them.
    // Unsearched, the everyday lifts come next. A same-muscle swap and "Chosen" have their own order.
    const r = q.trim() ? sortYoursFirst(byEq.list, st, order)
      : bp === SAME || bp === '★' ? sortFavouritesFirst(byEq.list, st) : sortForBrowsing(byEq.list, st, order)
    return {
      inPart: ip, catOn: byCat.on, gymHidden: hidden, eqOn: byEq.on,
      f: bp === SAME ? sameMuscleFirst(r, likeEx) : r,
    }
  }, [all, bp, usage, likeEx, st.exGym, st.workouts, st.favEx, st.bench, st.equipProfiles, st.activeEquipId, st.equipFilterOn, st.hiddenEx, gym, q, cat, eq, profile, showAll, langV]) // eslint-disable-line react-hooks/exhaustive-deps
  const showSuggestions = !!like && !q.trim() && bp !== '★' && bp !== '☆'
  // A planned backup is already listed first, so it is not suggested a second time.
  const pool = backupList.length && !q.trim() ? f.filter(e => !backupList.includes(e)) : f
  const closeMatches = showSuggestions ? suggestedSubstitutes(pool, likeEx) : []
  const suggested = closeMatches.length ? closeMatches : showSuggestions ? relatedSubstitutes(pool, likeEx) : []
  const remaining = f.filter(e => !suggested.includes(e))
  const chosenCount = Object.keys(usage).length
  const favCount = (st.favEx || []).length
  const special = bp === '★' || bp === '☆'
  // One of the picker's own chips beside the body parts: on, a second tap goes back to everything.
  // The cross-body-part ones drop the equipment, which would be confusing there.
  const scopeChip = (id, icon, label) => <button type="button" className={'chip nocap ichip' + (bp === id ? ' on' : '')} aria-pressed={bp === id}
    onClick={() => { setBp(bp === id ? '' : id); if (id !== SAME) setEq([]); setShown(50) }}>{icon}{label}{bp === id && <Icon name="xmark" />}</button>
  // The Library's live result count (GitLab !31), for the same reason: how many are left.
  const narrowed = !!(q.trim() || bp || eqOn.length || catOn.length)
  // Type and equipment live in the Library's Filters sheet, offered from the same search and scope.
  const filtersFor = (c, e) => {
    const by = byCategories(inPart, c)
    const ex = byEquipment((profile && !showAll) ? by.list.filter(x => exAvailable(gymS, x)) : by.list, e)
    return { catOpts: by.opts, catOn: by.on, eqOpts: ex.opts, eqOn: ex.on }
  }
  const setFilters = (c, e) => { setCat(c); setEq(e); setShown(50) }
  // Close but not exact (a typo too many, most of the words, a similar name), listed under the
  // results once you have scrolled to their end, so a search almost never ends on nothing.
  // Worked out a beat behind the typing (useDeferredValue): the list itself never waits for it.
  const qLate = useDeferredValue(q)
  const similar = q.trim() && qLate === q && !special && f.length <= shown
    ? similarExercises((profile && !showAll ? all.filter(e => exAvailable(gymS, e)) : all).filter(e => bp === SAME || !bp || e.bp === bp), q, f, f.length ? 12 : 30)
    : []
  // What you know about an exercise, quietly after its muscle: in the routine you are building, the
  // day you last did it, or a routine it is in.
  const usedText = e => {
    if (here?.includes(e.id)) return <span className="pick-here"><Icon name="check" />{t('In “{0}”', into.name)}</span>
    if (lastDays.has(e.id)) return t('Last: {0}', fmtDaysAgo(lastDays.get(e.id)))
    return planned.get(e.id) ? t('In “{0}”', planned.get(e.id)) : null
  }
  // The name opens the config sheet, stretched over the row; the quick add is its sibling (card dismiss pass).
  const pickRow = e => {
    const used = usedText(e)
    return <div key={e.id} className="item tap-host">
        {/* The picture is its own button for the exercise's details (#123), as in a saved workout: what
            it trains, how it goes, and Add to my plan for another routine. The search stays as it is. */}
        <button type="button" className="wd-thumb" aria-label={nameIn(exerciseNameText(e), t('Details'))} aria-haspopup="dialog" onClick={() => exerciseDetailSheet(e, { stay: true })}><Thumb ex={e} /></button>
        <button type="button" className="grow item-open tap-main" onClick={() => onPick(e)}><span className={`tt ${exerciseNameClass(e)}`}>{isFav(st, e.id) && <Icon name="starFill" className="fav-star" />}{exerciseNameFor(e)}</span><span className="ss">{capFirst(t(MUSCLE_NAME[e.tg] || e.tg || e.bp))} · {capFirst(t(e.eq))}</span>{used && <span className="ss pick-used">{used}</span>}</button>
        {/* "Not at my gym" (#923): takes this machine out of the gym the list is filtered for. */}
        {profile && !showAll && <NotHereButton profile={profile} ex={e} />}
        {/* A "+" or "swap" glyph reads as "commit this now" — it used to just open the same detail sheet as
            tapping the row, so it added nothing until you'd scrolled past the sets/reps config
            and found the real button. Now it does what it looks like: commits with the default
            config right away. In a swap or replace flow (#561), the opposed-arrows glyph makes it clear
            this replaces the chosen exercise rather than adding a new one. Tapping the row itself still
            opens the detail/config sheet, for when you want to set sets/reps before committing. */}
        <button type="button" className="iconbtn chev" data-tour="pick-add" aria-label={quickLabel(e)} style={{ padding: 8, margin: -8 }}
          onClick={() => onPick(e, true)}><Icon name={quickIcon} /></button>
      </div>
  }
  // Everything added is in the routine already: this only closes, and says how many came along. It is
  // there from the start: appearing with the first add, it came up under a thumb on its way to the
  // next "+" and closed the picker.
  const addedText = added > 0 ? tnf('Done · {0} added', 'Done · {0} added', added, fmtNum(added)) : ''
  const foot = here && !touring && <>
    <span className="vh" role="status">{addedText}</span>
    <div className="mk-foot picker-foot"><Button variant={added > 0 ? 'primary' : 'plain'} onClick={close}>{addedText || t('Done')}</Button></div>
  </>
  if (byMuscle) return <>
    <div className="row between" style={{ marginBottom: 10 }}><h3>{title || t('Add exercise')}</h3>
      <Button size="sm" variant="ghost" onClick={() => setByMuscle(false)}>{t('All')}</Button>
    </div>
    <SheetErrorBoundary close={close}>
      <Suspense fallback={null}><LazyMuscleExplorer onPick={onPick} pickIcon={quickIcon} /></Suspense>
    </SheetErrorBoundary>
    {foot}
  </>

  return <>
    <div className="row between" style={{ marginBottom: 10 }}><h3>{title || t('Add exercise')}</h3>
      <Button size="sm" variant="tinted" icon="figureStrength" onClick={() => setByMuscle(true)}>{t('By muscle')}</Button>
    </div>
    {likeEx && <p className="small dim" style={{ margin: '0 0 12px' }}>{t('Replacing {0}', exerciseNameText(likeEx))}</p>}
    {like && profiles.length > 0 && <div className="sect-b" style={{ marginBottom: 12 }}>
      <SelectRow icon="house" title={t('Gym')} value={profiles.some(p => p.id === profile?.id) ? profile.id : ''}
        options={[{ value: '', label: t('All equipment') }, ...profiles.map(p => ({ value: p.id, label: p.name }))]}
        onChange={id => { setGym(id); setShowAll(false); setEq([]); setCat([]); setShown(50) }} />
      <p className="small dim" style={{ margin: '6px 4px 0' }}>{t('Just for this list. Your gym in Settings stays put.')}</p>
    </div>}
    {/* .picker-search is what index.css keys the keyboard-aware sheet layout on: the sheet
        lifts above the keys and the search stays put while the list scrolls under it. */}
    <div className="picker-search"><div className="search-row"><div className={'search' + (narrowed ? ' has-count' : '') + (q ? ' has-clear' : '')}><svg viewBox="0 0 24 24"><circle cx="11" cy="11" r="7" /><path d="m21 21-4.3-4.3" /></svg>
      <input ref={searchRef} className="input" placeholder={t('Search {0} exercises…', all.length)} value={q} onFocus={onSearchFocus} onChange={e => { setQ(e.target.value); setShown(50) }} />
      {narrowed && <span className="search-count" role="status" aria-label={exCount(f.length)}>{fmtNum(f.length)}</span>}
      {q && <button className="clear" onClick={() => { setQ(''); setShown(50) }} aria-label={t('Clear')}><Icon name="xmark" /></button>}</div>
      <ExerciseViewToggle /></div></div>
    {profile && !(like && profiles.length) && <div className="small dim row gym-line" style={{ margin: '8px 0 2px', gap: 6, alignItems: 'center' }}>
      <Icon name="kettlebell" style={{ fontSize: 'var(--fs-footnote)' }} />
      <span>{showAll ? t('Showing all equipment') : t('Showing what you have in "{0}"', profile.name)}</span>
      <button className="chip nocap" style={{ marginInlineStart: 'auto', padding: '3px 10px', fontSize: 'var(--fs-caption)' }} onClick={() => setShowAll(v => !v)}>
        {showAll ? t('Filter by "{0}"', profile.name) : t('Show all equipment')}
      </button>
    </div>}
    {/* Changing muscle group keeps the equipment filter: if it still has exercises under the new
        group the filter stays applied, and if not the eqOn fallback above drops it for this view
        without forgetting the choice (issue #71). The favourites/chosen chips still clear it —
        those are cross-body-part views where a stale equipment filter would be confusing. */}
    <ExerciseFilterRow cat={cat} eq={eq} catOn={catOn} eqOn={eqOn} optionsFor={filtersFor} onFilters={setFilters}
      bp={bp} onPart={b => { setBp(b); setShown(50) }}>
      {likeTg && scopeChip(SAME, <Icon name="figureStrength" />, t('Same muscle: {0}', t(MUSCLE_NAME[likeTg] || likeTg)))}
      {/* Chosen it stays, also once its last favourite is gone: it is the way back to everything. */}
      {(favCount > 0 || bp === '☆') && scopeChip('☆', <Icon name="starFill" className="fav-star" />, `${t('Favourites')} (${favCount})`)}
      {chosenCount > 0 && scopeChip('★', <Icon name="check" />, `${t('Chosen')} (${chosenCount})`)}
    </ExerciseFilterRow>
    {/* The Coach's pick, when one is set up (#1003): it knows the workout, the gym and the
        history, and answers in the workout's own sheet (components/WorkoutCoachSheet.jsx). */}
    {askCoach && !q.trim() && <Button icon="sparkles" className="picker-coach" onClick={() => { close(); askCoach() }}>{t('Ask the Coach for a swap')}</Button>}
    {/* The slot's planned substitutes, first, while nothing is typed: the plan already knows. */}
    {backupList.length > 0 && !q.trim() && <>
      <h4 className="sec">{t('Your backups')}</h4>
      <div className={'list' + (st.exerciseView === 'cards' ? ' ex-grid' : '')}>{backupList.map(pickRow)}</div>
      {!like && <h4 className="sec">{t('Everything else')}</h4>}
    </>}
    {showSuggestions && <section aria-label={t('Suggested substitutes')}>
      <h4 className="sec">{t('Suggested substitutes')}</h4>
      <p className="small dim" style={{ margin: '0 0 8px' }}>{closeMatches.length ? t('Same movement and muscle') : suggested.length
        ? suggested.some(e => e.cat !== likeEx.cat) ? t('Same muscle, different exercise type. Check suitability.')
          : suggested.some(e => e.tg !== likeEx.tg) ? t('Related muscles and exercise type. The movement may differ.')
          : t('Same muscle and exercise type. The movement may differ.')
        : t('No suitable suggestions with these filters. Browse below or change gym.')}</p>
      <div className={'list' + (st.exerciseView === 'cards' ? ' ex-grid' : '')}>{suggested.map(pickRow)}</div>
    </section>}
    {like && <h4 className="sec">{q.trim() ? t('Search results') : bp === SAME ? t('Same muscle: {0}', t(MUSCLE_NAME[likeTg] || likeTg))
      : suggested.length || backupList.length ? t('All other exercises') : t('All exercises')}</h4>}
    <div className={'list' + (st.exerciseView === 'cards' ? ' ex-grid' : '')}>
      {remaining.slice(0, shown).map(pickRow)}
      {f.length === 0 && !similar.length && (!special || q.trim() || (bp === '☆' ? favCount : chosenCount) > 0) && <div className="empty">{t('No matches. Try another search or equipment profile.')}</div>}
      {f.length === 0 && !q.trim() && bp === '★' && !chosenCount && <div className="empty">{t('Nothing picked yet. Add some exercises and they’ll show up here.')}</div>}
      {f.length === 0 && !q.trim() && bp === '☆' && !favCount && <div className="empty">{t('No favourites yet. Tap the star on an exercise to add one.')}</div>}
      {remaining.length <= shown && <GymHiddenLine count={gymHidden} profile={profile} onShowAll={() => setShowAll(true)} />}
      {/* Your own exercise, at the end of the list or right where a search found nothing, under the
          name you typed. */}
      {remaining.length <= shown && (!special || q.trim()) && <CreateExerciseRow name={newExerciseName(f, q)} onCreate={() => customExSheet(null, ex => onPick(ex), newExerciseName(f, q))} />}
      {similar.length > 0 && <h4 className="sec similar-label">{f.length ? t('Similar exercises') : t('No exact match. These come close:')}</h4>}
      {similar.map(pickRow)}
    </div>
    {remaining.length > shown && <><div style={{ height: 8 }} /><Button ref={moreRef} onClick={() => setShown(s => s + 50)}>{t('Show more')}</Button></>}
    {foot}
  </>
}
// `title` names what the pick is for when it is not an add — the routine editor's Replace (#110).
// `like` is the exercise a swap or a replace is away from: the picker then opens on the ones that
// train the same muscle, same equipment first (#473), with suggested substitutes on top and a gym
// choice that filters only this list (#674).
// `backups`: the slot's planned substitutes (lib/routine-backups.js), listed first in a swap.
// `into`: the routine being built, { ids(S): the exercise ids in it now, name }. The picker then
// counts what was added on a fixed Done button.
export const exercisePicker = (onPick, { title, like, actionIcon, backups, askCoach, into } = {}) => ui().openSheet(close => <ExercisePicker onPick={onPick} title={title} like={like} actionIcon={actionIcon} backups={backups} askCoach={askCoach} into={into} close={close} />)

/** Start a safe swap for one exact active-workout occurrence. */
// `opts.askCoach`: offered at the top of the picker when the Coach can answer (#1003).
export function swapActiveWorkoutExercise(index, { askCoach } = {}) {
  const active = S().active
  if (!active?.entries?.[index]) return

  // The "+" on a picker row commits with the default config, exactly as it does in the add
  // flows; tapping the row still opens the config sheet first.
  // Worded for the session, not the routine: a swap changes today's workout only.
  // One of the slot's planned backups opens at its plan (its own, #978, else the slot's), the way
  // the ⋯ menu's one-tap swap does.
  const asBackup = ex => {
    const cur = S().active?.entries?.[index]
    return cur && (cur.target?.subs || []).includes(ex.id)
      ? backupSlotConfig({ ...plannedConfigOf(cur), id: cur.id }, ex.id, S(), cur.rid, id => !!EXIDX[id])
      : null
  }
  // Anything else keeps the slot's planned sets, reps and rest where the kind of work matches,
  // at its own weight (lib/swap-plan.ts, Discord).
  const freeSwap = ex => {
    const cur = S().active?.entries?.[index]
    return freeSwapConfig(cur ? { ...plannedConfigOf(cur), id: cur.id } : null, ex.id, S())
  }
  const picker = exercisePicker((ex, quick) => quick ? swapTo(ex, asBackup(ex) || freeSwap(ex)) : exConfigSheet(ex, null, cfg => swapTo(ex, cfg), null, null, asBackup(ex) || freeSwap(ex), null, t('Use in this workout'), { freestyle: (S().routines || []).some(r => r.id === active.entries[index].rid) ? false : 'add' }), { title: t('Swap exercise'), like: active.entries[index].id, backups: active.entries[index].target?.subs, askCoach })
  function swapTo(ex, cfg) {
    // The picker is a chooser here, not a stack you keep adding from: one swap, then back to
    // the workout. (The add flow deliberately leaves it open.)
    picker.close()
    commitActiveSwap(index, ex, cfg)
  }
}

/**
 * One tap from the exercise's ⋯ menu (#649): a planned backup takes the slot with the slot's own
 * plan, and the exercise it replaces becomes its first backup (backupSlotConfig). The card's Swap
 * chip runs the same. `onUndo` runs right before an Undo puts the exercise back.
 */
export function swapActiveWorkoutToBackup(index, backupId, { onUndo } = {}) {
  const st = S()
  const current = st.active?.entries?.[index]
  const ex = EXIDX[backupId]
  if (!current || !ex || backupId === current.id) return
  const cfg = backupSlotConfig({ ...plannedConfigOf(current), id: current.id }, backupId, st, current.rid, id => !!EXIDX[id])
  const before = JSON.parse(JSON.stringify(current))
  const sid = st.active.id
  commitActiveSwap(index, ex, cfg)
  // Swapped in place, one tap brings the exercise back as it was, wherever its slot has moved to.
  // Not once a set of the new one is ticked: that would take logged work away.
  const now = S().active?.entries?.[index]
  if (!now || now.id !== backupId || (before.sets || []).some(hasCompletedWork)) return
  const made = JSON.stringify(now.swapFrom)
  ui().toast(t('Swapped to {0}', exerciseNameText(ex)), { action: t('Undo'), onAction: () => {
    const mine = e => e?.id === backupId && JSON.stringify(e.swapFrom) === made && !(e.sets || []).some(x => x.done || x.sides?.L?.done || x.sides?.R?.done)
    const live = S().active
    const at = live?.id === sid ? (mine(live.entries[index]) ? index : live.entries.findIndex(mine)) : -1
    if (at < 0) { toast(t('Too late, that one’s gone')); return }
    ui().stopWork()
    onUndo?.()
    // Its superset is the one the slot is in now, should it have been paired meanwhile.
    update(s => { const { sg, ...was } = before; const g = s.active.entries[at].sg; s.active.entries[at] = { ...was, ...(g ? { sg: g } : {}) } }, true)
  } })
}

function commitActiveSwap(index, ex, cfg) {
  const st = S()
  const current = st.active?.entries?.[index]
  if (!current) return
  // A swap is an in-place substitution — routine identity is unchanged, so the replacement
  // keeps the slot's own `rid` and reads its prescription from that routine (not a
  // session-wide one). A slot with no `rid` is freestyle.
  const slotRoutine = current.rid ? st.routines.find(r => r.id === current.rid) : null
  // Same rows the add flow builds (buildSessionEntry).
  const built = buildSessionEntry(st, ex.id, cfg, slotRoutine, current)
  const replacement = {
    id: ex.id,
    ...built,
    ...(current.rid ? { rid: current.rid } : {}),
    // A slot kept out of progression stays out once swapped. Replaced in place the entry keeps
    // it anyway; inserted beside logged sets, the replacement would otherwise count as a
    // regular session of the new exercise. Only a deload or rehab slot is built without a
    // prescription (above): one kept out by hand keeps the marker and its Undo on the card,
    // and an Undo must leave numbers that are right to count.
    ...(current.noProg === true ? { noProg: true, ...(current.deload === true ? { deload: true } : {}) } : {}),
  }

  const apply = options => {
    // A timed callback closes over entry/set indexes. Invalidate it before the selected
    // occurrence can be replaced or a new entry shifts those indexes.
    ui().stopWork()
    let swapped = null
    update(state => { swapped = swapActiveExercise(state.active, index, replacement, options) }, true)
    // The rest keeps running through a swap (Discord, tharun_01: the countdown and Skip went
    // away until the next set). Only its pointer follows the entries: an insert shifts the
    // ones after it, and a rest whose own set was just replaced in place no longer has that row.
    const rest = ui().timer
    if (swapped?.inserted) ui().shiftRestOwner(swapped.index, 1)
    else if (swapped && rest?.forIdx === swapped.index && rest.forSet != null) {
      const { forSet, ...kept } = rest
      useUI.setState({ timer: kept })
    }
  }
  const logged = (current.sets || []).some(hasCompletedWork)
  if (!logged) { apply(); return }

  if (current.sg) {
    swapGroupSheet(groupDisposition => apply({ loggedConfirmed: true, groupDisposition }))
    return
  }

  confirmSheet({
    title: t('Swap exercise?'),
    message: t('Logged sets stay with the original exercise. The replacement will be inserted afterward.'),
    confirmText: t('Continue'),
    onConfirm: () => apply({ loggedConfirmed: true })
  })
}

/** A logged superset member being swapped: the replacement stays in the group or goes after it. */
export function swapGroupSheet(choose) {
  ui().openSheet(close => <>
    <h3>{t('Swap exercise?')}</h3>
    <div className="muted small" style={{ marginBottom: 12 }}>
      {t('Logged sets stay with the original exercise. Choose where the replacement belongs.')}
    </div>
    <Button variant="primary" onClick={() => { close(); choose('keep') }}>
      {t('Keep replacement in this group')}
    </Button>
    <div style={{ height: 8 }} />
    <Button variant="ghost" onClick={() => { close(); choose('detach') }}>
      {t('Insert after this group')}
    </Button>
  </>)
}

/* ============================ equipment profiles ============================ */
// Create or edit one profile ("Home", "Gym", ...): a name plus a checklist of what you have.
function EquipmentProfileSheet({ profile, close }) {
  const update = useStore(s => s.update)
  const nameRef = useRef(null)
  const [checked, setChecked] = useState(new Set(profile ? profileEquipment(profile) : []))
  // The machines (#923) are cards of their own, one sheet deeper: null until they are edited
  // there, so a profile saved without touching them keeps its machine fields exactly as they were.
  const [kinds, setKinds] = useState(null)
  // Your own kit (#323, lib/equipment.js): tags the catalogue has no word for.
  const [kit, setKit] = useState(() => kitOf(profile))
  const known = knownKit(useStore.getState().S)
  const toggle = k => setChecked(s => { const n = new Set(s); n.has(k) ? n.delete(k) : n.add(k); return n })
  const draft = { equipment: [...checked], machines: kinds ?? profileMachines(profile) }
  const openMachines = () => machinePickerSheet({
    gymName: (nameRef.current?.value || '').trim() || profile?.name || '',
    initial: kinds ?? machinesOf(draft),
    onDone: picked => setKinds(picked),
  })
  const save = () => {
    const name = (nameRef.current.value || '').trim()
    if (!name) { return }
    update(s => {
      s.equipProfiles = s.equipProfiles || []
      const fields = kinds ? machineFields([...checked], kinds) : { equipment: [...checked] }
      if (profile) {
        const p = s.equipProfiles.find(x => x.id === profile.id)
        if (p) { p.name = name; p.equipment = fields.equipment; p.accV = ACC_V; if (fields.machines) p.machines = fields.machines; if (kit.length) p.kit = kit; else delete p.kit }
      } else {
        const p = newProfile(name); p.equipment = fields.equipment
        if (kit.length) p.kit = kit
        if (fields.machines?.length) p.machines = fields.machines
        s.equipProfiles.push(p)
        if (!s.activeEquipId) s.activeEquipId = p.id
      }
    })
    close()
  }
  const summaryOf = kinds ? machinesSummary(machineFields([...checked], kinds)) : machinesSummary(draft)
  return <>
    <h3>{profile ? t('Edit profile') : t('New equipment profile')}</h3>
    <div className="muted small" style={{ marginBottom: 14 }}>
      {t('Name it after where you train (like "Home" or "Gym"), then tick what you’ve got there.')}
    </div>
    <TextField ref={nameRef} defaultValue={profile?.name || ''} placeholder={t('Profile name')} maxLength={40} />
    <div style={{ height: 12 }} />
    <div className="chips">
      {ALL_EQUIPMENT.filter(k => !MACHINE_EQ.includes(k)).map(k => (
        <button key={k} className={'chip' + (checked.has(k) ? ' on' : '')} onClick={() => toggle(k)}>{capFirst(t(k))}</button>
      ))}
    </div>
    <div className="sect-b" style={{ marginTop: 14 }}>
      <Row icon="machine" iconTint="var(--indigo)" title={t('Machines')} subtitle={summaryOf} accessory="chevron" onClick={openMachines} />
    </div>
    <h4 className="sec" style={{ marginTop: 16 }}>{t('Your own kit')}</h4>
    <KitChips value={kit} onChange={setKit} known={known}
      label={t('Things the list has no word for. Your own exercises that need them show only here.')} />
    <div className="dim small" style={{ marginTop: 10 }}>
      {t('Body-weight exercises are always available, unless they need a pull-up bar or a bench.')}
    </div>
    {!profile && <div className="dim small" style={{ marginTop: 6 }}>
      {t('It starts with the plates, dumbbells and bars you have set now. Change them once it’s the active gym.')}
    </div>}
    <div style={{ height: 14 }} /><Button variant="primary" onClick={save}>{t('Save')}</Button>
  </>
}
export const equipmentProfileSheet = profile => ui().openSheet(close => <EquipmentProfileSheet profile={profile} close={close} />)

/* ============================ exercise config ============================ */
// Progression settings for one exercise (issue #17). Shown inside the config sheet because
// "how does this lift go up" belongs next to sets and reps, not in a separate screen. Left
// on "follow the routine" it inherits, so most people never touch it.
const progressionStepOf = (c, mode, ex, unit) =>
  c.inc >= 0 ? c.inc : (mode === 'time' ? 5 : defaultIncrement(ex.id, unit))
// Back-off sets step down by the same Step, so a plan using them needs one even with no rule.
// Bodyweight reps with nothing added (#583) have no load to step: they climb in reps, then sets
// (lib/progression.js climbsReps), so no step is asked for there.
const progressionStepIsValid = (step, policy, backoff = false, weightless = false) =>
  weightless || (policy === 'off' && !backoff) || (Number.isFinite(step) && step > 0)
const weightlessOf = (c, mode, bw) => mode === 'reps' && bw && !(Number(c.weight) > 0)
// Back-off sets (lib/backoff.js) are offered where there is a load to step down: rep work on a
// loaded exercise, not a pyramid (it owns each set), not a rest-pause (one work set), not an
// assistance machine (less load is harder there).
const backoffOffered = (c, mode, ex, bw) => mode === 'reps' && !bw && !isAssisted({ ...c, id: ex.id })
  && !(Array.isArray(c.pyramid) && c.pyramid.length) && c.intensifier?.type !== 'restpause'

// Double and triple progression both climb a rep range (`repsMin`..`reps`), so the sheet keeps it
// normalised for either.
// Accumulation (lib/training-max.ts) climbs the same range before its heavy phase.
const climbsRange = policy => policy === 'double' || policy === 'steady' || policy === 'triple' || policy === 'accumulation'
// The default % of a top set for "Top set, then % lighter" (giulioleuci's engine v2 template).
const BACKOFF_PCT_DEFAULT = 90
// Triple progression's set ceiling while it is being edited: never below the starting sets.
const setsMaxOf = c => Math.max(Math.max(1, Math.round(c.sets) || 1), Math.min(MAX_TRIPLE_SETS, Math.round(c.setsMax) || 0))

// An exercise's progression in the parts its settings place (ExConfig): `rule` is the choice, for
// the Progression category; `numbers` is every value that comes with it, for the plan; and
// `backoffPick` turns back-off sets on, for the set types. All empty where no rule applies.
// The two ends of a rep range. The draft stays as typed: normalising on every keystroke turned "12"
// into 92 (the "1" was pulled above the lower bound first). Save and the engine normalise anyway.
function RepRange({ c, setC, range, stride }) {
  return <div className="cfg-range" role="group" aria-label={t('Reps')}>
    <PlanField label={t('At least')} value={(c.repsMin ?? range.repsMin) / stride} step={1} decimal={false}
      onChange={v => setC(x => ({ ...x, repsMin: v * stride }))} />
    <PlanField label={t('At most')} value={(c.reps ?? range.reps) / stride} step={1} decimal={false}
      onChange={v => setC(x => ({ ...x, reps: v * stride }))} />
  </div>
}

function useProgressionParts({ ex, mode, c, setC, routine, unit, perSide, bw, fallback, freestyle, explain }) {
  const live = useStore(st => st.S)
  // The accumulation / intensification numbers sit behind "More".
  const [moreTm, setMoreTm] = useState(false)
  // "Reps from" as it stood under the range rule just left, for coming back to it.
  const leftFrom = useRef(null)
  // Triple progression adds sets and then load. Bodyweight work with nothing added already climbs
  // reps and then sets on its own (the rep ceiling below), and has no load to finish the cycle
  // with, so it is not offered there.
  // Undulating days and shorter rests move a load too, so the same holds for them.
  // A training max (5/3/1, accumulation / intensification) is a load as well, and a hold's time range
  // ends in one.
  const LOADED_ONLY = ['triple', 'undulating', 'density', 'timeDouble', 'wendler', 'accumulation']
  const options = (POLICIES_FOR[mode] || ['off']).filter(p => !LOADED_ONLY.includes(p) || !bw || c.weight > 0 || c.prog === p)
    // An assistance machine's help goes down as you get stronger, so there is no weight to add.
    .filter(p => p !== 'timeDouble' || c.prog === p || !isAssisted({ ...c, id: ex.id }))
  if (options.length < 2) return {}
  const inherited = policyFor({ id: ex.id }, routine, mode, fallback)
  // Freestyle has no routine to follow (#910). An exercise added there opens at what you did last
  // time (#50, lib/session-start.js buildSessionEntry) whatever rule it says, so the add and swap
  // sheets (`freestyle: 'add'`) offer no rule. A freestyle exercise's own settings mid-workout
  // (`'edit'`) rebuild its rows: with no rule at the numbers saved, with one picked by that rule
  // (Workout.jsx openProgressionSettings). It said "Follow the routine (Linear progression)".
  const active = freestyle === 'add' || (freestyle && !c.prog) ? 'off' : policyFor({ ...c, id: ex.id }, routine, mode, fallback)
  const inc = progressionStepOf(c, mode, ex, unit)
  const tmRule = mode === 'reps' && isTmPolicy(active)
  // A training-max rule plans every set's weight itself, so back-off sets are not offered beside it.
  const canBackoff = backoffOffered(c, mode, ex, bw) && !tmRule
  const backoff = canBackoff && c.backoff === true
  const pctMode = backoff && c.backoffPct != null
  // An empty training max starts from 90 % of the best estimated 1RM (training-max.ts startTm),
  // in the unit this sheet shows, on the step's grid.
  const tmFromBest = (() => {
    if (!tmRule || Number(c.tm) > 0) return null
    const best = best1RM(live, ex.id)?.est
    if (!(best > 0)) return null
    const shown = Number(viewTarget(live, ex.id, { weight: best }).weight) || 0
    const ideal = shown * TM_FACTOR
    return inc > 0 ? Math.max(inc, Math.round(Math.round(ideal / inc) * inc * 1000) / 1000) : Math.round(ideal * 10) / 10
  })()
  const weightless = weightlessOf(c, mode, bw)
  const invalid = !progressionStepIsValid(inc, active, backoff, weightless)
  // "26 → 24 → 22 kg": what the sets will open at, from the weight and step typed above.
  const setCount = Math.max(1, Math.round(c.sets) || 1)
  // The gym's plates or rack, as the session will build the % back-off rows (session-start.js);
  // only when the sheet shows the profile's unit, which is the one those are counted in.
  const pctGrid = pctMode && unit === (live.unit === 'lb' ? 'lb' : 'kg') ? dropGrid(live, { ...c, id: ex.id }) : null
  const preview = backoff && c.weight > 0 && inc > 0
    ? (pctMode
      ? Array.from({ length: setCount }, (_, k) => (k === 0 ? c.weight : backoffPctAt(c.weight, Number(c.backoffPct) || BACKOFF_PCT_DEFAULT, inc, pctGrid)))
      : backoffWeights(c.weight, setCount, inc)).map(fmtNum).join(' → ') + ' ' + unit
    : ''
  // "50 kg", or every weight where each set steps down.
  const lighterKg = backoff && c.weight > 0 && inc > 0
    ? [...new Set(pctMode ? [backoffPctAt(c.weight, Number(c.backoffPct) || BACKOFF_PCT_DEFAULT, inc, pctGrid)] : backoffWeights(c.weight, setCount, inc).slice(1))].map(fmtNum).join(' → ') + ' ' + unit : ''
  const stride = mode === 'reps' && perSide ? 2 : 1
  const range = climbsRange(active) ? normalizeRepRange(c.reps, c.repsMin, stride) : null
  const epleyEligible = mode === 'reps' && !isBw({ ...c, id: ex.id }) && !tmRule && (active === 'linear' || climbsRange(active))
  // What is typed is shown as typed, 0 for an emptied field included: shown as the default 90
  // instead, the field could not be emptied to type a new percentage.
  const deloadPercent = Math.round((c.deloadFactor != null && Number.isFinite(Number(c.deloadFactor)) ? Number(c.deloadFactor) : 0.9) * 100)
  const setRule = v => setC(x => {
    const next = { ...x, prog: v || undefined }
    // Greyskull's final set is taken to failure by design, so choosing it here switches "Last set
    // to failure" on too, unless it was already decided. Only the sheet's draft: nothing is
    // written until Save, and a plan saved before stays what it was.
    if (v === 'greyskull' && next.lastToFailure == null && next.failureSets == null) next.lastToFailure = true
    const picked = policyFor({ ...next, id: ex.id }, routine, mode, fallback)
    // Triple progression opens with room for two more sets, the usual 3 to 5.
    if (picked === 'triple' && !(next.setsMax > 0)) next.setsMax = Math.min(MAX_TRIPLE_SETS, Math.max(1, Math.round(next.sets) || 1) + 2)
    const moved = (() => {
      if (picked === 'timeDouble') return { ...next, ...secRange(next) }
      if (climbsRange(picked)) return { ...next, ...normalizeRepRange(next.reps, next.repsMin ?? leftFrom.current, stride) }
      // A rule without a range takes the range's floor out, as saving always did, except Off: with
      // nothing to climb the range is just what you aim for, and it stays (#2125).
      if (climbsRange(policyFor({ ...x, id: ex.id }, routine, mode, fallback)) && picked !== 'off') {
        leftFrom.current = next.repsMin ?? null
        delete next.repsMin
      }
      return next
    })()
    return noteBrought('progression', x, moved)
  })
  const rule = <>
    {freestyle === 'add'
      ? <div className="small dim" style={{ marginBottom: 18 }}>{t('Freestyle repeats what you did last time, with no progression rule. Rules apply to exercises in a routine.')}</div>
      : <>
        <div className="sect-b" style={{ marginBottom: 8 }}>
          <SelectRow title={t('Rule')} sheetTitle={t('Progression')} value={c.prog || ''} onChange={setRule}
            options={[{ value: '', label: freestyle ? t('No rule (freestyle)') : t('Follow the routine ({0})', t(POLICY_NAME[inherited])) },
              ...options.map(p => ({ value: p, label: t(POLICY_NAME[p]) }))]} />
        </div>
        <div className="small dim" style={{ marginBottom: active === 'off' ? 18 : 10 }}>
          {freestyle && !c.prog ? t('Freestyle keeps the numbers you set. A rule picked here applies to this workout only.') : t(POLICY_DESC[active === 'triple' && setsOnClock(c) ? 'double' : active])}
        </div>
      </>}
  </>
  // The lighter sets' own numbers, for their block in the plan. Said as how much lighter they are
  // ("15 %", with the kilos beside it), kept as the share of the top set it always was.
  // Where triple progression stops adding sets. Beside a top set it counts the lighter ones, as the
  // field it stands next to does.
  const top = backoff ? 1 : 0
  // A circuit's clock has its rounds, so no set is ever added there (lib/progression.ts setsOnClock).
  const addsSets = active === 'triple' && !setsOnClock(c)
  const setsUpTo = addsSets && <PlanField label={t('Sets up to')} value={(c.setsMax ?? setsMaxOf(c)) - top} step={1} decimal={false}
    onChange={v => setC(x => ({ ...x, setsMax: v + top }))} />
  const lighter = backoff && <>
    {setsUpTo}
    {pctMode && <PlanField label={t('Reps')} value={(c.backoffReps > 0 ? c.backoffReps : (Math.round(c.reps) || 0)) / stride} step={1} min={1} decimal={false}
      onChange={v => setC(x => ({ ...x, backoffReps: v * stride }))} />}
    {pctMode && <PlanField label={t('Lighter by (%)')} value={100 - (Number(c.backoffPct) || 0)} step={5} min={100 - BACKOFF_PCT_MAX} max={100 - BACKOFF_PCT_MIN} decimal={false}
      onChange={v => setC(x => ({ ...x, backoffPct: 100 - v }))} />}
  </>
  const repRange = climbsRange(active) && <RepRange c={c} setC={setC} range={range} stride={stride} />
  const numbers = <>
    {weightless && active !== 'off' && !setsOnClock(c) && <div className="small dim" style={{ marginBottom: 12 }}>{t('Nothing to add in weight here: it goes up in reps, then sets.')}</div>}
    {!backoff && repRange}
    {/* A hold's time range (#1621). Its top is the slot's seconds, whose own field gives way. */}
    {active === 'timeDouble' && <div className="row cfgrow" style={{ marginBottom: 12 }}>
      <PlanField label={t('Seconds from')} value={c.secMin ?? secRange(c).secMin} step={5} decimal={false}
        onChange={v => setC(x => ({ ...x, secMin: v }))} />
      <PlanField label={t('Seconds up to')} value={c.sec} step={5} decimal={false}
        onChange={v => setC(x => ({ ...x, sec: v }))} />
    </div>}
    {((addsSets && !backoff) || active === 'density' || (tmRule && !weightless)) && <div className="row cfgrow" style={{ marginBottom: 12 }}>
      {/* Where triple progression stops adding sets; the Sets above are where it starts. */}
      {!backoff && setsUpTo}
      {/* Shorter rests stop at this floor; the start is the exercise's own rest (or the default). */}
      {active === 'density' && <PlanField label={t('Rest down to (s)')} value={c.restMin ?? DENSITY_FLOOR} step={15} min={15} max={600} decimal={false}
        onChange={v => setC(x => ({ ...x, restMin: v }))} />}
      {/* Under a training-max rule the step is the grid every share of the TM rounds to (and what
          "Add each cycle" starts from), so it says that (QA 1.4.7). */}
      {tmRule && !weightless && <PlanField label={t('Round to ({0})', unit)} value={inc} step={1.25} invalid={invalid} className={invalid ? 'invalid' : ''}
        onStep={(v, _s, dir) => nextStep(v, dir, unit)} onChange={v => setC(x => ({ ...x, inc: v }))} />}
    </div>}
    {/* 5/3/1 and accumulation / intensification (lib/training-max.ts): the training max every
        weight is a share of, and what it grows by each cycle. An empty TM starts from the best
        estimated 1RM; neither is written unless set (commitDraft). */}
    {tmRule && <>
      <div className="row cfgrow" style={{ marginBottom: 8 }}>
        <PlanField label={t('Training max ({0})', unit)} value={Number(c.tm) > 0 ? c.tm : null} nullable
          placeholder={tmFromBest != null ? fmtNum(tmFromBest) : undefined} step={inc > 0 ? inc : 2.5}
          onStep={(v, s, dir) => (!(v > 0) && tmFromBest != null ? tmFromBest : Math.max(0, v + dir * s))}
          onChange={v => setC(x => ({ ...x, tm: v > 0 ? v : undefined }))} />
        {/* Grows by whole weight steps, 5 → 7.5 → 10 on a 2.5 step: the TM is loaded off the same
            grid. The Step stepper's list walk (nextStep) jumped 5 → 10 here (QA 1.4.7). */}
        <PlanField label={t('Add each cycle ({0})', unit)} value={c.tmInc > 0 ? c.tmInc : inc} step={inc > 0 ? inc : 2.5} min={inc > 0 ? inc : 0}
          onChange={v => setC(x => ({ ...x, tmInc: v }))} />
      </div>
      <div className="small dim" style={{ marginBottom: active === 'accumulation' ? 8 : 18 }}>
        {Number(c.tm) > 0 ? '' : tmFromBest != null ? t('90% of your best e1RM: {0} {1}.', fmtNum(tmFromBest), unit) + ' ' : t('No e1RM yet, so the first session sets the baseline.') + ' '}
        {/* With a TM to run on the line sits where Sets and Reps were (cycleSets); without one it is said here. */}
        {active === 'wendler' ? (Number(c.tm) > 0 || tmFromBest != null ? '' : t('Sets and reps come from the week of the cycle.')) : t('Then {0} × {1} at {2} % for {3} good sessions.', tmParams(c).intSets, tmParams(c).intReps, tmParams(c).intPct, tmParams(c).intWins)}
      </div>
      {active === 'accumulation' && <>
        <Button size="sm" variant="ghost" trailingIcon={moreTm ? 'chevronUp' : 'chevronDown'} aria-expanded={moreTm}
          style={{ marginBottom: moreTm ? 8 : 18 }} onClick={() => setMoreTm(v => !v)}>{t('More options')}</Button>
        {moreTm && <div className="row cfgrow" style={{ marginBottom: 18 }}>
          <PlanField label={t('Light (% of TM)')} value={c.accPct ?? TM_DEFAULTS.accPct} step={5} min={30} max={100} decimal={false}
            onChange={v => setC(x => ({ ...x, accPct: v }))} />
          <PlanField label={t('Heavy sets')} value={c.intSets ?? TM_DEFAULTS.intSets} step={1} min={1} max={10} decimal={false}
            onChange={v => setC(x => ({ ...x, intSets: v }))} />
          <PlanField label={t('Heavy reps')} value={c.intReps ?? TM_DEFAULTS.intReps} step={1} min={1} max={30} decimal={false}
            onChange={v => setC(x => ({ ...x, intReps: v }))} />
          <PlanField label={t('Heavy (% of TM)')} value={c.intPct ?? TM_DEFAULTS.intPct} step={5} min={30} max={100} decimal={false}
            onChange={v => setC(x => ({ ...x, intPct: v }))} />
          <PlanField label={t('Heavy sessions')} value={c.intWins ?? TM_DEFAULTS.intWins} step={1} min={1} max={20} decimal={false}
            onChange={v => setC(x => ({ ...x, intWins: v }))} />
        </div>}
      </>}
    </>}
    {/* What the three undulating days ask for, from the reps above. */}
    {active === 'undulating' && mode === 'reps' && <div className="small dim" style={{ marginTop: -8, marginBottom: 18 }}>
      {t('Medium {0} reps · heavy {1} · light {2}', dupReps({ ...c, id: ex.id }, 'medium'), dupReps({ ...c, id: ex.id }, 'heavy'), dupReps({ ...c, id: ex.id }, 'light'))}
    </div>}
    {invalid && <div className="small" role="alert" style={{ color: 'var(--red)', marginTop: -10, marginBottom: 18 }}>
      {t('Enter a positive step to use this progression rule.')}
    </div>}
  </>
  const backoffPick = <>
    {/* Off by default and only written when on, so every plan saved before it stays the shape
        it was. The step is the one above: the gear's own increment, set once per exercise. */}
    {backoff && <>
      <div className="sect-b" style={{ marginBottom: 8 }}>
        {/* Top set, then % back-off (lib/backoff.js backoffPctOf): only written when picked. */}
        <SelectRow stackedValue title={t('Back-off weight')} value={pctMode ? 'pct' : 'step'}
          onChange={v => setC(x => (v === 'pct' ? { ...x, backoffPct: x.backoffPct ?? BACKOFF_PCT_DEFAULT } : { ...x, backoffPct: undefined, backoffReps: undefined }))}
          options={[{ value: 'step', label: t('One step lighter each set') }, { value: 'pct', label: t('Top set, then % lighter') }]} />
      </div>
      {explain && <div className="small dim" style={{ marginBottom: 18 }}>
        {pctMode
          ? (preview ? t('Sets open at {0}. Only the top set decides when the weight goes up.', preview) : t('Only the top set decides when the weight goes up.'))
          : (preview ? t('Sets open at {0}. The first set goes up when every set reaches its reps, and the rest follow it.', preview) : t('The first set goes up when every set reaches its reps, and the rest follow it.'))}
      </div>}
    </>}
  </>
  const summary = freestyle && !c.prog ? t('No rule (freestyle)') : c.prog ? t(POLICY_NAME[active]) : t('Follow the routine ({0})', t(POLICY_NAME[inherited]))
  // How much the rule adds, and what that comes to next: the one number of a progression, on one
  // line of the plan under the rule's own name (its category carries the choice).
  const steps = !tmRule && (active !== 'off' || backoff) && !weightless
  // From the weight Start opens at, where the routine's editor knows a later one (`from`, #1985).
  const goalFrom = from => mode === 'time' ? fmtSec(Number(c.sec) + inc) : (from > 0 ? fmtNum(Number(from) + inc) : '+' + fmtNum(inc)) + '\u00a0' + unit
  const line = from => <div className="cfg-prog">
    <div className="cfg-prog-t"><span>{t('Progression')}</span>
      <small>{active === 'off' || !(inc > 0) || weightless ? t(POLICY_NAME[active])
        : range ? t('From {0} reps: {1}', fmtNum((Number(c.reps) || range.reps) / stride), goalFrom(from))
        : active === 'linear' || active === 'greyskull' || active === 'time' ? t('After success: {0}', goalFrom(from)) : t(POLICY_NAME[active])}</small></div>
    {steps && <Stepper label={<span className="vh">{mode === 'time' ? t('Step (seconds)') : t('Step ({0})', unit)}</span>} of={mode === 'time' ? t('Step (seconds)') : t('Step ({0})', unit)}
      value={inc} unit={mode === 'time' ? undefined : unit} fit={mode !== 'time' ? 'steady' : false} step={mode === 'time' ? 5 : 1.25} decimal={mode !== 'time'} invalid={invalid} className={invalid ? 'invalid' : ''}
      onStep={mode === 'time' ? undefined : (v, _s, dir) => nextStep(v, dir, unit)}
      onChange={v => setC(x => ({ ...x, inc: v }))} />}
  </div>
  const deload = epleyEligible && <div className="row cfgrow" style={{ marginBottom: 12 }}>
    <PlanField label={t('Deload 1RM (%)')} value={deloadPercent} step={5} min={50} max={95} decimal={false}
      onChange={v => setC(x => ({ ...x, deloadFactor: Number(v) / 100 }))} />
  </div>
  return { rule, numbers, line, deload, backoffPick, backoff, inc, summary, repRange, lighter, lighterKg }
}

// The drop-set and rest-pause fields take what is typed and are held to their minimums once left
// (Stepper `min`). A sheet saved from a field still being typed in is held to them here: an
// emptied weight drop would otherwise plan drops at the same weight.
const intensifierToSave = x => (x.type === 'dropset'
  ? (({ on, ...rest }) => ({ ...rest, count: Math.max(1, Math.round(x.count) || 0), pct: Math.max(5, Number(x.pct) || 0), ...(on === 'last' ? { on: 'last' } : {}) }))(x)
  : x.type === 'restpause'
    ? (({ on, ...rest }) => ({ ...rest, totalReps: Math.max(1, Math.round(x.totalReps) || 0), restSec: Math.max(5, Number(x.restSec) || 0), ...(on === 'last' ? { on: 'last' } : {}) }))(x)
    : x.type === 'cluster'
      ? { ...x, size: Math.max(1, Math.round(x.size) || 0), restSec: Math.max(5, Number(x.restSec) || 0) }
      : x)

// The slot's planned substitutes: listed, each removable, and added from the library (the same
// picker a swap uses, opened on the same muscle). A tap on one sets its own plan (#978): sets,
// reps, weight, rest and progression, as for any exercise; until then it takes the slot's.
function BackupsSheet({ ex, slot, routine, subs: initial, configs: initialConfigs, onChange, close }) {
  const live = useStore(s => s.S)
  const [subs, setSubs] = useState(() => cleanBackups(initial, ex.id, id => !!EXIDX[id]))
  const [configs, setConfigs] = useState(() => cleanBackupConfigs(initialConfigs, subs))
  // The newest list, for a plan saved from the sheet stacked over this one.
  const latest = useRef({ subs, configs })
  const set = (nextSubs, nextConfigs = latest.current.configs) => {
    const kept = cleanBackupConfigs(nextConfigs, nextSubs)
    latest.current = { subs: nextSubs, configs: kept }
    setSubs(nextSubs); setConfigs(kept); onChange(nextSubs, kept)
  }
  const add = () => {
    const picker = exercisePicker((pick) => {
      picker.close()
      set(cleanBackups([...latest.current.subs, pick.id], ex.id, id => !!EXIDX[id]))
    }, { title: t('Add a backup'), like: ex.id })
  }
  const suggestions = subs.length < MAX_BACKUPS
    ? backupSuggestions(allExercises(live), ex, { taken: subs, available: e => exAvailable(live, e), n: Math.min(3, MAX_BACKUPS - subs.length) })
    : []
  const configure = b => {
    const own = latest.current.configs[b.id]
    // Opened on what it would do today: its own plan, else the slot's carried over as a swap would.
    const start = own ? { ...own } : replaceSlotExercise({ ...(slot || {}), id: ex.id }, b.id, useStore.getState().S, routine?.id)
    exConfigSheet(b, start, cfg => set(latest.current.subs, { ...latest.current.configs, [b.id]: mergeSlotEdit(latest.current.configs[b.id], cfg) }), null, routine)
  }
  return <>
    <h3>{t('Backups for {0}', exerciseNameText(ex))}</h3>
    <div className="muted small" style={{ marginBottom: 12 }}>{t('Machine taken? Pick what you’d do instead, and a swap mid-workout offers these first.')}</div>
    {subs.length > 0 && <div className="sect-b" style={{ marginBottom: 12 }}>
      {subs.map(id => EXIDX[id]).filter(Boolean).map(b => <div key={b.id} className="lrow backup-row">
        <button type="button" className="backup-open" onClick={() => configure(b)}>
          <span className="lrow-m">
            <span className="lrow-t">{exerciseNameText(b)}</span>
            <span className="lrow-s">{configs[b.id]
              ? exLine(viewTarget(live, b.id, { ...configs[b.id], id: b.id }), exUnitOf(live, b.id), speedUnitOf(live))
              : t('Same plan as this exercise. Tap to give it its own.')}</span>
          </span>
          <Icon name="chevronRight" className="lrow-c" />
        </button>
        <button type="button" className="iconbtn" aria-label={t('Remove “{0}”', exerciseNameText(b))} onClick={() => set(latest.current.subs.filter(x => x !== b.id))}><Icon name="xmark" /></button>
      </div>)}
    </div>}
    {/* A few to add in one tap (#1003): no Coach needed, from what this gym has. */}
    {suggestions.length > 0 && <>
      <h4 className="sec">{t('Suggested')}</h4>
      <div className="sect-b" style={{ marginBottom: 12 }}>
        {suggestions.map(b => <div key={b.id} className="lrow backup-row backup-suggest">
          <span className="lrow-m">
            <span className="lrow-t">{exerciseNameText(b)}</span>
            <span className="lrow-s">{[b.eq ? t(b.eq) : '', b.tg ? t(MUSCLE_NAME[b.tg] || b.tg) : ''].filter(Boolean).join(' · ')}</span>
          </span>
          <button type="button" className="iconbtn" aria-label={t('Add “{0}” as a backup', exerciseNameText(b))}
            onClick={() => set(cleanBackups([...latest.current.subs, b.id], ex.id, id => !!EXIDX[id]))}><Icon name="plus" /></button>
        </div>)}
      </div>
    </>}
    {subs.length < MAX_BACKUPS
      ? <Button icon="plus" onClick={add}>{t('Add a backup')}</Button>
      : <div className="small dim">{t('That’s plenty of backups.')}</div>}
    <div style={{ height: 8 }} />
    <Button variant="ghost" className="dim" onClick={close}>{t('Done')}</Button>
  </>
}

// The most a plan row can ask for. A typo of 999 sets saved as it was and the next workout drew
// 999 rows (41,000 nodes, 1.6 s per tick, QA 1.4.5); these are the limits a logged workout has
// anyway (lib/log-workout.js LOG_LIMITS). Typing more settles on the limit when the field is left.
const PLAN_MAX_SETS = 50
const PLAN_MAX_REPS = 1000
// What the Warm-ups row says for a slot, for the line of its category (components/WarmupConfig.jsx).
function warmupWords(st, exId, c) {
  const choice = warmupChoiceOf(c)
  if (choice === 'count') return String(Math.round(c.warmupSets))
  if (choice === 'own') return t('My own')
  if (choice === 'default') { const all = warmupAutoOf(st); return all === 'all' || (all === 'compounds' && isCompoundEx(exId)) ? t('Auto') : t('None') }
  return choice === 'auto' ? t('Auto') : t('None')
}
// "kg · Bar 20 kg": the unit the exercise is typed in, and its bar where it has one.
function gearWords(st, ex, mode) {
  const bar = mode === 'reps' && usesBar(ex) ? (isNoBar(st, ex.id) ? t('No bar') : t('Bar') + ' ' + fmtPlate(baseWeightFor(st, ex)) + ' ' + st.unit) : ''
  return [st.unit, bar].filter(Boolean).join(' · ')
}

function ExConfig({ ex, existing, onSave, onDelete, onReplace, close, routine, initial, saveLabel, backupsEditable, freestyle, keepOnClose, elsewhere, removeLabel, comingUp }) {
  // Shown and typed in the exercise's own weight unit when it has one (#657, lib/ex-unit.js); the
  // config it opened with and the one it saves are in the profile's.
  const live = useStore(s => s.S)
  const st = exView(live, ex.id)
  // No warm-up rest of its own: the profile's (Settings > Workout) when it has one, else the work rest.
  const warmAll = typeof st.warmupRestSec === 'number' ? st.warmupRestSec : null
  const warmLikeAll = warmAll === null ? t('Like the work sets') : t('Default ({0})', warmAll > 0 ? fmtRest(warmAll) : t('No timer'))
  // And the rest into the next exercise (D#487): the profile's, else like the work sets.
  const nextAll = typeof st.nextRestSec === 'number' ? st.nextRestSec : null
  const nextLikeAll = nextAll === null ? t('Like the work sets') : t('Default ({0})', nextAll > 0 ? fmtRest(nextAll) : t('No timer'))
  // A hold's switch-sides pause when it has none of its own (Workout.jsx SWITCH_SIDES_SEC).
  const sideDefault = t('Default ({0})', fmtRest(10))
  // No rest of its own: the default rest timer's, which may itself be off.
  const restLikeAll = t('Default ({0})', fmtRest(st.restSec))
  // A catalogue cardio exercise logs intervals by default, but it can be counted in sets x reps
  // or timed like any other (#678). A saved duration/speed plan keeps its cardio form even after
  // the catalogue moved its exercise out of cardio (jumping jacks, #717).
  const speedUnit = speedUnitOf(st)
  const seedStored = existing || initial || pickedExerciseConfig(ex.id, undefined, live)
  const seed = viewTarget(live, ex.id, seedStored)
  const cardioEx = isCardio(ex.id) || modeOf({ ...seed, id: ex.id }) === 'cardio'
  const [c, setDraft] = useState(() => {
    const cfg = { ...seed }
    // A session's target carries the meaning of its dumbbell weight as a stamp (lib/dumbbells.js);
    // one that only repeats the exercise's own default is not the slot's choice, so it is not kept.
    if (cfg.dbLoad != null && dbLoadOf(cfg.dbLoad) === dbLoadFor(st, ex.id)) delete cfg.dbLoad
    // The exercise's standing note (S.exNotes) is edited beside the slot's own and saved with it; it
    // is never part of the slot (commitDraft).
    const standing = ex.missing ? '' : live.exNotes?.[ex.id]
    if (standing) cfg.exNote = standing
    return climbsRange(policyFor({ ...cfg, id: ex.id }, routine, modeOf({ ...cfg, id: ex.id }), profileRule(st)))
      ? { ...cfg, ...normalizeRepRange(cfg.reps, cfg.repsMin, isPerSide(cfg) ? 2 : 1) }
      : cfg
  })
  // Cardio keeps its own duration+speed form; the reps/time choice (issue #16) is offered for
  // everything else, which is where the gap was — planks, hangs, wall sits, loaded carries.
  // A cardio exercise gets Cardio as a third choice, and a slot that picked Reps or Time says so
  // in its `mode` (modeOf reads it before the body part).
  const mode = modeOf({ ...c, id: ex.id })
  const cardio = cardioEx && mode === 'cardio'
  // Any change made on the sheet marks it changed (#1079). In a live workout (`keepOnClose`) a
  // changed sheet is saved however it closes: swiped away, Back, the backdrop, not only with the
  // button, so a rest time or a per-side switch set mid-set is not lost. Nothing changed, nothing
  // saved; the buttons that leave for something else (edit the exercise) do not save either.
  // (Thanks @lodepav, whose #1213 had the idea.)
  const dirty = useRef(false)
  const done = useRef(false)
  const setC = v => { dirty.current = true; setDraft(v) }
  // What it opened with, so a change undone by hand (or a control that only re-set a value) is no change.
  const opened = useRef(null)
  if (opened.current == null) opened.current = JSON.stringify(c)
  // Explanations come with a choice, once: a set type picked on this sheet says what it does, one
  // that was there already is known.
  const [fresh, setFresh] = useState({})
  // Sets to failure (lib/failure-selection.ts), as the set numbers their chips show. "The last one"
  // and "all of them" are kept as that, not as numbers, so they still hold when a set is added.
  const failureCount = restPauseWhole(c.intensifier) ? 1 : Math.min(PLAN_MAX_SETS, Math.max(1, Math.round(c.sets) || 1))
  const failureSel = failureSetsOf(c)
  const failurePicked = failureSel === 'last' ? [failureCount] : failureSel === 'all' ? Array.from({ length: failureCount }, (_, i) => i + 1) : failureSel.filter(k => k <= failureCount)
  const setFailure = list => setC(x => {
    const { lastToFailure: _last, failureSets: _sets, ...rest } = x
    if (list.length === 1 && list[0] === failureCount) return { ...rest, lastToFailure: true }
    if (list.length === failureCount) return { ...rest, failureSets: 'all' }
    return list.length ? { ...rest, failureSets: [...list].sort((a, b) => a - b) } : rest
  })
  // Both default from the dataset and are then whatever the config says — see isBw.
  const bw = !cardio && isBw({ ...c, id: ex.id })
  const perSide = isPerSide(c)
  // The planned weight walks what you own, the way a set row does in a workout (views/Workout.jsx
  // stepLoad): bell to bell over the dumbbells listed, or along the machine's own stack
  // (lib/dumbbells.js ownedWeightsFor). Read from the draft, so the meaning, per side and
  // bodyweight picked on this sheet count before it is saved. A weight typed by hand stays as typed.
  // With no list a tap adds 2.5 at most, as it always did here: a heavy lift's 5 kg default would
  // skip the weights between (#1284). A finer step, the exercise's own or the profile's, is kept.
  // Holds and carries keep the plain 2.5 their rows have in a workout: a hold's Step counts seconds.
  const loadCfg = { ...c, id: ex.id }
  const owned = mode === 'reps' ? ownedWeightsFor(st, loadCfg) : null
  // The field holds two places (components/ui.jsx Stepper) and shows a hair off a half as the half
  // (lib/format.js cleanNum), so a listed 12.345 comes back as 12.35. A tap goes on from the listed
  // weights that read as the number on screen, or minus would land on 12.345 again and never reach
  // the bell below.
  const stepLoad = (v, step, dir) => {
    const same = owned.filter(w => cleanNum(Math.round(w * 100) / 100, step) === v)
    return stepOwned(owned, same.length ? same.at(dir > 0 ? -1 : 0) : v, dir)
  }
  const loadStepper = {
    step: mode === 'reps' ? Math.min(weightIncrement(loadCfg, st.unit), 2.5) : 2.5,
    onStep: owned ? stepLoad : undefined,
  }
  // Bands per set (lib/bands.js): the exercise's own say lives in S.bandEx, for every slot of it.
  const bandsByEq = usesBands({}, ex.id)
  const bandsOn = mode === 'reps' && usesBands(live, ex.id)
  const setBandsOn = on => update(s => { s.bandEx = withBandEx(s.bandEx, ex.id, on, bandsByEq) })
  // What a warm-up rests without one of its own, for its wheel to open on (#735): the profile's,
  // else the work sets' (lib/supersetFlow.js warmupRestSecFor).
  const warmApplies = warmAll !== null ? warmAll : ownExerciseRest(c) ?? st.restSec
  const prog = useProgressionParts({ ex, mode, c, setC, routine, unit: st.unit, perSide, bw, fallback: profileRule(st), freestyle: routine ? false : freestyle, explain: !!fresh.shape })
  // Pyramid sets: one rep target per set, in place of the flat Sets × Reps (CONTEXT.md).
  const pyramid = mode === 'reps' && isPyramid({ ...c, mode })
  const setPyramidAt = (i, v) => setC(x => ({ ...x, pyramid: x.pyramid.map((p, j) => (j === i ? v : p)) }))
  const setPyramidList = (key, i, v) => setC(x => {
    const list = Array.from({ length: x.pyramid.length }, (_, j) => (x[key] || [])[j] || 0)
    list[i] = v
    return { ...x, [key]: list }
  })
  // The shape of the sets: all the same, a top set with lighter ones after it, or a pyramid. One at
  // a time, and always pickable: what cannot go with the new shape gives way and says so.
  const shape = pyramid ? 'pyramid' : prog.backoff ? 'backoff' : 'flat'
  const canBackoff = backoffOffered({ ...c, pyramid: undefined, intensifier: undefined }, mode, ex, bw)
  const pickIntensifier = v => { setFresh(f => ({ ...f, technique: true })); setC(x => ({
    ...x,
    intensifier: !v ? undefined : v === 'dropset'
      // "Last set only" carries over between drop-set and rest-pause, the one choice both have.
      ? { type: 'dropset', count: x.intensifier?.count || 1, pct: x.intensifier?.pct || 20, ...(x.intensifier?.on === 'last' ? { on: 'last' } : {}) }
      // The activation set's own reps are whatever "Reps" above already says — a
      // rest-pause plan only adds two new numbers: the total extra reps wanted past
      // it, and the rest between the bursts that total gets split into.
      : v === 'cluster'
        // A cluster set keeps the sets and reps above and cuts each set into mini-sets.
        ? { type: 'cluster', size: x.intensifier?.size || Math.min(3, Math.max(1, Math.round((x.reps || 9) / 3))), restSec: x.intensifier?.type === 'cluster' ? x.intensifier.restSec : 20 }
        : { type: 'restpause', totalReps: x.intensifier?.totalReps || x.reps || 8, restSec: x.intensifier?.restSec || st.restPauseSec || 15, ...(x.intensifier?.on === 'last' ? { on: 'last' } : {}) },
  })) }
  // A rest's own time in the two keys it is kept in: `restSec`, or `restOff` for no timer at all.
  const restNow = (key, fallback) => c[key + 'Sec'] > 0 ? c[key + 'Sec'] : c[key + 'Off'] === true ? 0 : fallback
  const restWord = (key, fallback) => { const v = restNow(key, fallback); return v > 0 ? fmtRest(v) : t('Off') }
  // A reps set has no break between its sides unless it is given one, so there "off" is no key at all.
  const restStepper = (key, name, fallback, offKey = true) => <Stepper className="cfg-rest-step" ariaLabel={name} value={restNow(key, fallback)} step={15} min={0} max={REST_MAX} decimal={false}
    display={restWord(key, fallback)}
    onChange={v => setC(x => { const { [key + 'Sec']: _s, [key + 'Off']: _o, ...rest } = x; return v > 0 ? { ...rest, [key + 'Sec']: v } : offKey ? { ...rest, [key + 'Off']: true } : rest })} />
  const setShape = to => {
    const before = c
    const { pyramid: list, ...plain } = c
    // Back from a pyramid built on this sheet: the sets and reps it was built from, not its first set's.
    const flat = list ? { ...plain, ...(c.flatDraft || flatFromPyramid(list)), pyramidDraft: list } : plain
    setFresh(f => ({ ...f, shape: true }))
    // What a shape changes outside its category (sets, reps, a training-max rule) goes back with Reset.
    const pick = after => setC(noteBrought('sets', c, after))
    if (to === 'flat') return pick({ ...flat, backoff: undefined })
    if (to === 'pyramid') return pick({ ...plain, flatDraft: { sets: c.sets, reps: c.reps }, ...(c.pyramidDraft ? { pyramid: c.pyramidDraft } : pyramidAround(c, { step: prog.inc, weightless: bw, stride: perSide ? 2 : 1 })), intensifier: undefined, backoff: undefined })
    const { intensifier, ...rest } = flat
    const keep = intensifier && intensifier.type !== 'restpause' ? { intensifier } : {}
    const ruled = isTmPolicy(c.prog)
    const after = { ...rest, ...keep, sets: Math.max(2, Math.round(rest.sets) || 1), backoff: true, backoffPct: c.backoffPct ?? (existing?.backoff ? undefined : BACKOFF_PCT_DEFAULT), ...(ruled ? { prog: undefined } : {}) }
    pick(after)
    // What was typed since the toast came up stays.
    if (ruled) ui().toast(t('Progression') + ': ' + t('Default'), { action: t('Undo'), onAction: () => setC(x => takeBack(before, after, x)) })
  }
  // Freestyle follows no rule unless one is picked on the exercise mid-workout (useProgressionParts, #910).
  const ruleless = !routine && (freestyle === 'add' || (freestyle === 'edit' && !c.prog))
  const progressionPolicy = ruleless ? 'off' : policyFor({ ...c, id: ex.id }, routine, mode, profileRule(st))
  const progressionStepInvalid = !progressionStepIsValid(progressionStepOf(c, mode, ex, st.unit), progressionPolicy, c.backoff === true && backoffOffered(c, mode, ex, bw), weightlessOf(c, mode, bw))
  const activePolicy = progressionPolicy
  // Both climb a range: the one Reps field gives way to "At least" and "At most".
  const ranged = mode === 'reps' && climbsRange(activePolicy)
  // Without such a rule a range is optional (#2125): offered with progression off, and shown under
  // any rule once the slot has one (from a rule changed on the routine, an import), so it is never
  // there unseen, and it can be taken out.
  const looseRange = mode === 'reps' && !ranged && !ruleless && c.repsMin != null
  // Triple progression's own sets go up, but not in a circuit, whose clock has the rounds.
  const addsSets = mode === 'reps' && activePolicy === 'triple' && !setsOnClock(c)
  const timeRange = mode === 'time' && activePolicy === 'timeDouble'
  // 5/3/1 takes its sets and reps from the week of the cycle once it has a training max to run on
  // (the plan's, or 90 % of the best e1RM), so the Sets and Reps steppers would edit nothing and
  // give way to the line that says so (QA 1.4.7). Without either the first session is a baseline
  // at the plan's numbers, and they stay. Accumulation climbs the plan's sets and rep range.
  const cycleSets = mode === 'reps' && activePolicy === 'wendler' && (Number(c.tm) > 0 || best1RM(st, ex.id)?.est > 0)
  // Either training-max rule works every weight out of its TM once it has one, so the Weight
  // stepper would edit a number nothing reads (QA 1.4.7). Without a TM the first session is a
  // baseline at the plan's weight, and it stays. The saved weight is left as it was either way.
  const tmLoads = mode === 'reps' && isTmPolicy(activePolicy) && (Number(c.tm) > 0 || best1RM(st, ex.id)?.est > 0)
  // Keep whatever the other mode already had (sets, weight) and fill only what is missing.
  const setMode = m => setC(x => {
    // Intervals and sets count different things: crossing into or out of cardio starts from the
    // new mode's own count instead of 1 set of 10 jumping jacks.
    const { sets: _sets, ...rest } = x
    const crossing = (m === 'cardio') !== (modeOf({ ...x, id: ex.id }) === 'cardio')
    const next = { ...defaultConfig(ex.id, m, S()), ...(crossing ? rest : x), mode: m }
    return m === 'reps' && climbsRange(policyFor({ ...next, id: ex.id }, routine, 'reps', profileRule(st)))
      ? { ...next, ...normalizeRepRange(next.reps, next.repsMin, isPerSide(next) ? 2 : 1) }
      : next
  })
  // Back in the profile's unit, a number shown and left alone kept exactly as it was stored.
  const stored = out => storedTarget(useStore.getState().S, ex.id, out, seedStored)
  const save = () => {
    if (progressionStepInvalid) return
    done.current = true
    close()
    commitDraft()
  }
  // The draft as the slot's fields.
  const draftCfg = () => {
    const sets = Math.min(PLAN_MAX_SETS, Math.max(1, Math.round(c.sets) || (cardio ? 1 : 3)))
    // Only carry progression settings that differ from the inherited default, so a plan file
    // stays readable and "follow the routine" keeps meaning exactly that.
    const prog = {}
    if (c.prog) prog.prog = c.prog
    if (c.inc > 0) prog.inc = c.inc
    // Epley deloading is configurable per occurrence, but the default stays omitted so older
    // plans retain their compact shape and keep the existing 90% behaviour.
    if (mode === 'reps' && !bw && !isTmPolicy(activePolicy) && (activePolicy === 'linear' || climbsRange(activePolicy))) {
      const deloadFactor = Math.max(0.5, Math.min(0.95, Number(c.deloadFactor) || 0.9))
      if (deloadFactor !== 0.9) prog.deloadFactor = deloadFactor
    }
    // Shorter rests: the floor, only when it is not the default.
    if (mode === 'reps' && activePolicy === 'density') {
      const restMin = Math.max(15, Math.min(600, Math.round(Number(c.restMin)) || DENSITY_FLOOR))
      if (restMin !== DENSITY_FLOOR) prog.restMin = restMin
    }
    // A training-max rule (lib/training-max.ts): the TM only when typed, with the unit it was typed
    // in (`tmU`, so a kg/lb switch elsewhere cannot leave it meaning the other unit); the cycle's
    // step and the accumulation / intensification numbers only when they are not the defaults.
    if (mode === 'reps' && isTmPolicy(activePolicy)) {
      const tm = Number(c.tm)
      if (tm > 0) { prog.tm = Math.round(tm * 1000) / 1000; prog.tmU = st.unit }
      const tmInc = Number(c.tmInc)
      if (tmInc > 0 && tmInc !== progressionStepOf(c, mode, ex, st.unit)) prog.tmInc = tmInc
      if (activePolicy === 'accumulation') {
        const params = tmParams(c)
        for (const key of Object.keys(TM_DEFAULTS)) if (params[key] !== TM_DEFAULTS[key]) prog[key] = params[key]
      }
    }
    // Written only when it differs from what the dataset already says, so a barbell config
    // stays exactly the shape it was before these flags existed.
    // `bodyweight` is true of a hold as much as of a set of reps. `side` used to be dropped on
    // switching to Time too — a timed hold has no rep count to split — but "per side" does not
    // have to mean splitting: for a hold it means doing the whole thing once per side, so the
    // flag now survives the switch and buildWorkSets doubles the planned sets instead.
    const flags = {}
    if (bw !== isBodyweightEq(ex.id)) flags.bodyweight = bw
    // Free text, e.g. a pyramid's per-set loading ("bar only, +1 plate/side each set") — the
    // sets/reps/weight fields are one flat target and have no room for that on their own.
    // Mode-independent, so it is spread in below rather than folded into `flags`.
    const note = (c.note || '').trim().slice(0, 500)
    const withNote = note ? { note } : {}
    // Only written when there are any, so a plan that never asked for warm-ups keeps the exact
    // shape it had — and reads back as 0 either way (buildSets).
    // The slot's own warm-up choice (lib/warmup-ramp.js): Auto, a block of its own or none, written
    // only when picked; otherwise the older count, or nothing and the slot follows Settings.
    const warmChoice = warmupModeOf(c)
    const ownRows = warmChoice === 'own' ? ownRowsOf(c) : []
    const warmupSets = warmChoice ? 0 : Math.max(0, Math.min(MAX_PLANNED_WARMUPS, Math.round(c.warmupSets) || 0))
    const withWarmups = warmChoice ? { warmup: warmChoice, ...(ownRows.length ? { warmupRows: ownRows } : {}) } : warmupSets ? { warmupSets } : {}
    // Per-exercise rest (issue #10): written only when a positive value was set, so 0 keeps
    // inheriting the global rest timer and a config that never touched it stays the shape it
    // was. Mode-independent — a heavy triple, a plank and a cardio interval all rest.
    // "No timer" is its own `restOff` rather than a 0, which has always meant the default.
    const restSec = Math.max(0, Math.round(c.restSec) || 0)
    const withRest = restSec ? { restSec } : c.restOff === true ? { restOff: true } : {}
    // What a dumbbell weight means in this slot (lib/dumbbells.js): written only when the slot
    // picked its own, so every other config stays the shape it was.
    const dbLoad = isBellEx(ex) && !bw ? dbLoadOf(c.dbLoad) : null
    const withMeant = dbLoad ? { dbLoad } : {}
    // Sets to failure (lib/failure-selection.ts): "Last set" stays the `lastToFailure` flag older
    // apps read, all or picked sets are `failureSets`, and none writes nothing, so a plan that
    // never asked keeps its shape.
    const withFailure = failureFieldsOf(failureSetsOf(c), sets)
    // The warm-ups' own rest and the break between sides (Discord "set-specific rest timers"):
    // optional fields, written only when chosen, so a config that never touched them keeps its
    // exact shape and rests as it always did (lib/supersetFlow.js warmupRestSecFor, sideRestFor).
    // Planned substitutes (lib/routine-backups.js): kept whenever the slot has them, whichever
    // sheet saves it, so an edit here never drops them; only real exercises, never itself.
    const withSubs = withBackups(c.subs, ex.id, id => !!EXIDX[id], c.subCfg)
    // The rest into the next exercise (D#487), only when picked: else the profile's or the work rest.
    const withNext = c.nextRestOff === true ? { nextRestOff: true } : c.nextRestSec > 0 ? { nextRestSec: Math.round(c.nextRestSec) } : {}
    const withSetRests = {
      ...(c.warmupRestOff === true ? { warmupRestOff: true } : c.warmupRestSec > 0 ? { warmupRestSec: Math.round(c.warmupRestSec) } : {}),
      ...withNext,
      ...(perSide && mode === 'time' && c.sideRestOff === true ? { sideRestOff: true }
        : perSide && mode !== 'distance' && c.sideRestSec > 0 ? { sideRestSec: Math.round(c.sideRestSec) } : {}),
      // Holds that start by themselves, this exercise's own say (lib/auto-holds.js autoHoldsFor):
      // written only when picked, so every other hold follows Settings.
      ...(mode === 'time' && typeof c.autoHold === 'boolean' ? { autoHold: c.autoHold } : {}),
    }
    // The treadmill's grade, only when it has one, so a flat slot keeps the shape it had.
    const incline = clampIncline(c.incline)
    const level = clampLevel(c.level)
    if (cardio) return { sets, min: Math.max(1, Math.round(c.min) || 20), speed: Math.max(0, c.speed || 8), ...(incline > 0 ? { incline } : {}), ...(level > 0 ? { level } : {}), ...withNote, ...withRest, ...withNext, ...withSubs }
    else if (mode === 'distance') return { sets, mode: 'distance', m: Math.max(1, Math.round(c.m) || 20), weight: Math.max(0, c.weight || 0), ...flags, ...withNote, ...withWarmups, ...withRest, ...withSetRests, ...withMeant, ...withFailure, ...withSubs }
    else if (mode === 'time') return { sets, mode: 'time', ...(timeRange ? secRange(c) : { sec: Math.max(1, Math.round(c.sec) || 45) }), weight: Math.max(0, c.weight || 0), ...flags, ...(perSide ? { side: true } : {}), ...prog, ...withNote, ...withWarmups, ...withRest, ...withSetRests, ...withMeant, ...withFailure, ...withSubs }
    else {
      // A unilateral target is stored even: the split has to divide, and a typed 15 would
      // otherwise plan seven reps on one side and eight on the other, every session.
      const typed = Math.max(1, Math.round(c.reps) || 10)
      const stride = perSide ? 2 : 1
      let reps = perSide ? Math.ceil(typed / stride) * stride : typed
      let range = null
      if (ranged) {
        range = normalizeRepRange(reps, c.repsMin, stride)
        reps = range.reps
      }
      // The bands each set starts with (lib/bands.js), only on a band exercise and only when picked.
      const planBands = bandsOn ? setBandsOf({ bands: c.bands }) : []
      const out = { sets, mode: 'reps', reps, weight: Math.max(0, c.weight || 0), ...flags, ...(perSide ? { side: true } : {}), ...prog, ...withNote, ...withWarmups, ...withRest, ...withSetRests, ...withMeant, ...withSubs, ...(planBands.length ? { bands: planBands } : {}) }
      const tempo = normalizeTempo(c.tempo)
      if (tempo) out.tempo = tempo
      // Hold each rep (lib/rep-hold.ts): written only when set.
      const repHold = cleanRepHold(c.repHold)
      if (repHold) out.repHold = repHold
      // The list is the prescription; sets and reps follow it, so everything that reads the
      // flat target (a config sheet reopened with the toggle off, older builds) still makes sense.
      const list = pyramid ? normalizePyramid(c.pyramid, stride) : []
      if (list.length) Object.assign(out, flatFromPyramid(list), { pyramid: list })
      const pyramidRest = list.length ? normalizePyramidRest(c.pyramidRest, list.length) : []
      if (pyramidRest.length) out.pyramidRest = pyramidRest
      const pyramidWeight = list.length && !bw ? normalizePyramidWeight(c.pyramidWeight, list.length) : []
      if (pyramidWeight.length) out.pyramidWeight = pyramidWeight
      if (ranged) out.repsMin = range.repsMin
      // The optional range: only a floor under the reps is one, and the reps stay as typed.
      else if (looseRange && !list.length) {
        const low = Math.ceil((Math.round(Number(c.repsMin)) || 0) / stride) * stride
        if (low > 0 && low < reps) out.repsMin = low
      }
      // Triple progression's set ceiling, written only when it is above the starting sets: at the
      // same number it would add nothing, and the plan keeps the shape it had.
      if (mode === 'reps' && activePolicy === 'triple' && !list.length && setsMaxOf(c) > sets) out.setsMax = setsMaxOf(c)
      // A ceiling below the working reps would tell you to add a set on day one. Kept where the sheet
      // does not show it too: the Coach can set one on any lift, and band steps read it (#2287).
      if (c.repsMax > 0) out.repsMax = Math.max(out.reps, Math.round(c.repsMax))
      // Every set in this exercise becomes a drop-set/rest-pause (buildSets stamps the rows) —
      // decided here, in the plan, not re-decided live each time you train it.
      if (!list.length && c.intensifier && c.intensifier.type) out.intensifier = intensifierToSave(c.intensifier)
      // Back-off sets: written only when on, and only where the sheet offered them.
      if (c.backoff === true && !isTmPolicy(activePolicy) && backoffOffered(out, 'reps', ex, bw) && isBackoff({ ...out, backoff: true })) out.backoff = true
      // Top set, then % lighter: the share, and the back-off reps only when they are not the top set's.
      if (out.backoff && c.backoffPct != null) {
        out.backoffPct = Math.max(BACKOFF_PCT_MIN, Math.min(BACKOFF_PCT_MAX, Math.round(Number(c.backoffPct)) || BACKOFF_PCT_DEFAULT))
        const backReps = perSide ? Math.ceil((Math.round(Number(c.backoffReps)) || 0) / 2) * 2 : Math.round(Number(c.backoffReps)) || 0
        if (backReps > 0 && backReps !== out.reps) out.backoffReps = Math.min(PLAN_MAX_REPS, backReps)
      }
      // A pyramid has its own Max set for this, so the flag is not offered (or kept) there.
      if (!list.length) Object.assign(out, withFailure)
      return out
    }
  }
  // What the sheet saves with nothing changed: the caller tells an edit from what the sheet only
  // writes its own way (lib/slot-edit.ts keepUntouched).
  const asOpened = useRef(null)
  if (asOpened.current == null) asOpened.current = draftCfg()
  const commitDraft = () => {
    const standing = (c.exNote || '').trim().slice(0, NOTE_MAX)
    if (!ex.missing && standing !== (JSON.parse(opened.current).exNote || '')) update(s => {
      s.exNotes = s.exNotes || {}
      if (standing) s.exNotes[ex.id] = standing
      else delete s.exNotes[ex.id]
    })
    onSave(stored(draftCfg()), stored(asOpened.current))
  }
  // What Start would open this draft at, when that is not the weight above (`comingUp`, the routine's
  // own editor): its row shows that number, and a weight changed on its own leaves it to the history (#1985).
  const upNext = comingUp && routine && mode === 'reps' && !bw && !pyramid && !tmLoads
    ? cleanNum(shownWeight(live, ex.id, comingUpSlots(live, { ...routine, ex: [{ ...stored(draftCfg()), id: ex.id }] })[0].weight)) : null
  const nextW = upNext != null && upNext !== cleanNum(c.weight || 0) ? upNext : null
  const looseFields = looseRange && <>
    <RepRange c={c} setC={setC} range={c} stride={perSide ? 2 : 1} />
    {activePolicy !== 'off' && <div className="small dim" style={{ marginTop: -4, marginBottom: 12 }}>{t('Progression goes by the top number.')}</div>}
  </>
  // Taken out where its two fields stand; added from "More options", so a plan without one is not
  // asked about it on the first screen.
  const rangeSwitch = <div className="row" style={{ marginBottom: 14 }} data-rep-range>
    <button type="button" className="chip" onClick={() => setC(x => {
      if (x.repsMin != null) { const { repsMin: _low, ...rest } = x; return rest }
      const step = perSide ? 2 : 1
      return { ...x, repsMin: Math.max(step, (Math.round(x.reps) || 10) - 2 * step) }
    })}>{looseRange ? t('Remove the rep range') : t('Add a rep range')}</button>
  </div>
  // The latest draft's save, for the close below to run after the sheet has gone.
  const keep = useRef(null)
  keep.current = () => {
    if (!dirty.current || done.current || progressionStepInvalid || changeCount(JSON.parse(opened.current), c) === 0) return
    done.current = true
    if (keepOnClose) return commitDraft()
    // Swiped away with changes on it: asked once, instead of losing them or saving a slip. A new
    // exercise that was never added has nothing to lose.
    if (existing) confirmSheet({ title: t('Save your changes?'), message: exerciseNameText(ex), confirmText: t('Save'), cancelText: t('Discard'), onConfirm: commitDraft })
  }
  useEffect(() => () => keep.current?.(), [])
  // The plan is what comes out, the categories under it are what shapes it: they start closed, so
  // sets, reps and weight are all a beginner meets. Any number of them can be open at once.
  const [shown, setShown] = useState({})
  const group = id => ({ onReset: reset(id), open: !!shown[id], onToggle: () => setShown(x => ({ ...x, [id]: !x[id] })) })
  const [moreOpen, setMoreOpen] = useState(false)
  const chartRows = planRows({ ...c, id: ex.id }, {
    S: st, mode, policy: activePolicy, ranged: ranged || looseRange || timeRange, bodyweight: bw, backoff: prog.backoff, step: prog.inc, unit: st.unit,
    load: owned || (mode === 'reps' ? weightIncrement(loadCfg, st.unit) : defaultIncrement(ex.id, st.unit)),
    // The gym's plates and dumbbells are counted in the profile's unit.
    grid: st.unit === (live.unit === 'lb' ? 'lb' : 'kg') ? dropGrid(live, { ...c, id: ex.id }) : null,
    floor: barFloor(st, ex.id), rest: st.restSec, warmupRest: warmAll,
  })
  const planUnits = [st.unit, mode === 'time' ? 's' : mode === 'distance' ? 'm' : mode === 'cardio' ? t('min') : t('Reps')]
  const weightSign = isAssisted({ ...c, id: ex.id }) ? '−' : bw ? '+' : ''
  // Only sets of reps have a set type; what was picked before a switch to Time or Distance is not saved.
  const technique = mode === 'reps' ? techniqueOf({ ...c, id: ex.id }) : null
  const setsOf = mode === 'reps' ? c : { ...c, pyramid: undefined, intensifier: undefined, backoff: undefined }
  const chart = setChart(chartRows, {
    technique, units: planUnits, fmt: fmtNum, mark: perSide && !cardio && mode !== 'distance' ? t('L') + '/' + t('R') : '',
    step: owned ? stepLoad(0, loadStepper.step, 1) : loadStepper.step,
    zoom: Number(getComputedStyle(document.documentElement).getPropertyValue('--text-k')) || 1,
    sign: weightSign, full: { time: 60, distance: 40, cardio: 30 }[mode] || 12,
    text: cardio ? fmtSpeed(c.speed, speedUnit) : bandsOn ? t('Bands') : bw ? t('Bodyweight') : '',
  })
  const wasOpened = JSON.parse(opened.current)
  // Another weight unit: the draft and what it opened with move together, so Reset brings back
  // numbers of the unit on screen and the switch itself counts as no change of the plan.
  const changeUnit = (before, after) => {
    const convert = x => viewTarget(after, ex.id, storedTarget(before, ex.id, x, seedStored))
    opened.current = JSON.stringify(convert(JSON.parse(opened.current)))
    asOpened.current = convert(asOpened.current)
    setC(x => mapDraft(x, convert))
  }
  const changes = changeCount(wasOpened, c)
  // Back to what the sheet opened with, a category at a time.
  const reset = id => canReset(id, wasOpened, c) ? () => setC(x => resetGroup(id, wasOpened, x)) : undefined
  // The two lines under the name: what is being set up right now, in the words the plan row uses.
  // Both always have their room, so the sheet never moves when the second one comes or goes.
  const words = planWords(chartRows, {
    unit: mode === 'reps' ? '' : planUnits[1], weightUnit: st.unit, sign: weightSign, text: cardio ? fmtSpeed(c.speed, speedUnit) : '',
    side: perSide && !cardio && mode !== 'distance', technique,
  })
  return <div className="cfg">
    <ConfigHead ex={ex} main={words.main} extra={words.extra} fav={!ex.missing && <FavButton id={ex.id} />} />
    {/* What the exercise is. Its picture stands still and the steps are one tap away, so the numbers
        start on the first screen instead of under a full-width animation. */}
    {ex.missing ? <Media ex={ex} notes={c.notes} /> : <ExerciseStage ex={ex} note={(c.exNote || '').trim()} />}
    {/* ---------- the plan: every number of the sets and of the progression ---------- */}
    <PlanChart chart={chart} units={planUnits} label={[words.main, words.extra].filter(Boolean).join(' · ')} />
    <section className="cfg-plan" aria-label={t('Goal')}>
    {/* A top set and lighter ones after it are two things, each with all of its numbers together. */}
    {prog.backoff && !pyramid ? <>
      <div className="cfg-block" role="group" aria-label={t('The top set')}>
        <h5>{t('The top set')}<small>{tn('{0} set', '{0} sets', 1)}</small></h5>
        <div className="row cfgrow">
          {prog.repRange || looseFields}
          {!ranged && !looseRange && <PlanField label={t('Reps')} value={perSide ? (c.reps || 0) / 2 : c.reps} step={1} max={PLAN_MAX_REPS} decimal={false} onChange={v => setC(x => ({ ...x, reps: perSide ? v * 2 : v }))} />}
          <PlanField label={t('Weight ({0})', st.unit)} value={c.weight} {...loadStepper} onChange={v => setC(x => ({ ...x, weight: v }))} />
        </div>
      </div>
      <div className="cfg-block" role="group" aria-label={t('Back-off sets')}>
        <h5>{t('Back-off sets')}<small>{prog.lighterKg}</small></h5>
        <div className="row cfgrow">
          <PlanField label={addsSets ? t('Sets from') : t('Sets')} value={Math.max(0, (Number(c.sets) || 0) - 1)} step={1} min={1} max={PLAN_MAX_SETS - 1} decimal={false} onChange={v => setC(x => ({ ...x, sets: v + 1 }))} />
          {prog.lighter}
        </div>
      </div>
    </> :
    <div className="row cfgrow" style={{ marginBottom: mode === 'time' ? 8 : 18 }}>
      {cardio ? <>
        <PlanField label={t('Intervals')} value={c.sets} step={1} decimal={false} onChange={v => setC(x => ({ ...x, sets: v }))} />
        <PlanField label={t('Minutes')} value={c.min} step={1} decimal={false} clock onChange={v => setC(x => ({ ...x, min: v }))} />
        {/* Typed and stepped in the profile's unit, kept in km/h (lib/speed.js). */}
        <PlanField label={speedUnit === 'mph' ? t('Speed (mph)') : t('Speed (km/h)')} value={toSpeed(c.speed, speedUnit)} step={0.5}
          onChange={v => setC(x => ({ ...x, speed: fromSpeed(v, speedUnit) }))} />
        {/* The grade it starts at, where the exercise has one (lib/incline.js); the workout rows
            take it from here when last time had none. */}
        {(inclineFits(ex) || c.incline > 0) && <PlanField label={t('Incline (%)')} value={c.incline || 0} step={INCLINE_STEP} max={INCLINE_MAX}
          onChange={v => setC(x => ({ ...x, incline: clampIncline(v) }))} />}
        {/* The resistance level it starts at on a bike, a rower or a cross trainer. */}
        {(levelFits(ex) || c.level > 0) && <PlanField label={t('Level')} value={c.level || 0} step={1} decimal={false} max={LEVEL_MAX}
          onChange={v => setC(x => ({ ...x, level: clampLevel(v) }))} />}
      </> : mode === 'distance' ? <>
        {/* A carry or a sled (Reddit, #1011): metres per set, and the load. */}
        <PlanField label={t('Sets')} value={c.sets} step={1} min={1} max={PLAN_MAX_SETS} decimal={false} onChange={v => setC(x => ({ ...x, sets: v }))} />
        <PlanField label={t('Metres')} value={c.m} step={5} decimal={false} onChange={v => setC(x => ({ ...x, m: v }))} />
        {!bw && <PlanField label={t('Weight ({0})', st.unit)} value={c.weight} {...loadStepper} onChange={v => setC(x => ({ ...x, weight: v }))} />}
      </> : mode === 'time' ? <>
        <PlanField label={t('Sets')} value={c.sets} step={1} min={1} max={PLAN_MAX_SETS} decimal={false} onChange={v => setC(x => ({ ...x, sets: v }))} />
        {!timeRange && <PlanField label={t('Seconds')} value={c.sec} step={5} decimal={false} onChange={v => setC(x => ({ ...x, sec: v }))} />}
        {/* A bodyweight hold's load is the "Added" row below — showing both put two fields on
            one value. */}
        {!bw && <PlanField label={t('Weight ({0})', st.unit)} value={c.weight} {...loadStepper} onChange={v => setC(x => ({ ...x, weight: v }))} />}
      </> : <>
        {/* Rest-pause trains as one work set (the activation set and its bursts, #1252), so
            "Sets" has nothing left to mean and only invites a mismatch. */}
        {!restPauseWhole(c.intensifier) && !pyramid && !cycleSets &&
          <PlanField label={addsSets ? t('Sets from') : t('Sets')} value={c.sets} step={1} min={1} max={PLAN_MAX_SETS} decimal={false} onChange={v => setC(x => ({ ...x, sets: v }))} />}
        {!ranged && !looseRange && !pyramid && !cycleSets && <PlanField label={t('Reps')} value={perSide ? (c.reps || 0) / 2 : c.reps} step={1} max={PLAN_MAX_REPS} decimal={false} onChange={v => setC(x => ({ ...x, reps: perSide ? v * 2 : v }))} />}
        {/* On bodyweight work the weight stepper is the click #32 is about, so it is not here
            until there is a belt to describe — see the added-weight row below. */}
        {!bw && !pyramid && !tmLoads && <PlanField label={t('Weight ({0})', st.unit)} value={c.weight} {...loadStepper} onChange={v => setC(x => ({ ...x, weight: v }))} />}
      </>}
    </div>}
    {!prog.backoff && !pyramid && !cycleSets && looseFields}
    {nextW !== null && <div className="small dim" style={{ marginTop: -6, marginBottom: 14 }} data-next-weight>{t('Next time')}: {isoRun(fmtNum(nextW) + ' ' + st.unit)}</div>}
    {looseRange && !pyramid && !cycleSets && rangeSwitch}
    {cycleSets && <div className="small dim" style={{ marginTop: -10, marginBottom: 18 }} data-cycle-sets>{t('Sets and reps come from the week of the cycle.')}</div>}
    {/* Pyramid sets: a row per set, each with its own reps or Max, rest and weight. A set left
        at 0 weight starts from that same set last time (buildSets). */}
    {pyramid && <div style={{ marginBottom: 12 }}>
      <div className="chips" style={{ marginBottom: 10 }}>
        {PYRAMID_PRESETS.map((preset, k) => <button key={k} type="button" className="chip"
          onClick={() => setC(x => ({ ...x, pyramid: [...preset], pyramidRest: undefined, pyramidWeight: undefined }))}>{pyramidLabel(preset)}</button>)}
      </div>
      <PyramidTable list={c.pyramid} weights={bw ? null : c.pyramidWeight || []} rests={c.pyramidRest || []} side={perSide} unit={st.unit}
        onReps={setPyramidAt} onWeight={(i, v) => setPyramidList('pyramidWeight', i, v)}
        onMax={(i, on) => setPyramidAt(i, on ? PYRAMID_MAX : (c.reps || 10))}
        onRemove={i => setC(x => ({ ...x, pyramid: x.pyramid.filter((_, j) => j !== i), pyramidRest: x.pyramidRest?.filter((_, j) => j !== i), pyramidWeight: x.pyramidWeight?.filter((_, j) => j !== i) }))}
        pickRest={i => durationSheet({ title: nameIn(t('Set {0}', i + 1), t('Rest')), value: (c.pyramidRest || [])[i] || ownExerciseRest(c) || st.restSec, max: REST_MAX, off: t('Default'), onDone: v => setPyramidList('pyramidRest', i, v) })} />
      <Button size="sm" icon="plus" disabled={c.pyramid.length >= MAX_PYRAMID_SETS}
        onClick={() => setC(x => ({
          ...x,
          pyramid: [...x.pyramid, x.pyramid[x.pyramid.length - 1]],
          // The new set copies the last one's rest too, like its target.
          pyramidRest: x.pyramidRest?.length ? [...x.pyramid.map((_, j) => x.pyramidRest[j] || 0), x.pyramidRest[x.pyramid.length - 1] || 0] : x.pyramidRest,
          pyramidWeight: x.pyramidWeight?.length ? [...x.pyramid.map((_, j) => x.pyramidWeight[j] || 0), x.pyramidWeight[x.pyramid.length - 1] || 0] : x.pyramidWeight,
        }))}>{t('Add set')}</Button>
      <div className="small dim" style={{ marginTop: 8 }}>{t('Max: as many reps as you can')}</div>
      <div className="small dim" style={{ marginTop: 4 }}>{t('A set left at 0 rest uses the exercise’s rest.')}</div>
      {!bw && <div className="small dim" style={{ marginTop: 4 }}>{t('A set left at 0 weight starts from that set’s weight last time.')}</div>}
    </div>}
    {restPauseWhole(c.intensifier) && <div className="small dim" style={{ marginTop: -10, marginBottom: 18 }}>
      {t('Rest-pause is one long set, so "Sets" isn’t used here. Want warm-ups first? Add them below.')}
    </div>}
    {mode === 'time' && !bw && <div className="small dim" style={{ marginBottom: 18 }}>
      {t('A timer runs while you hold the set. Leave the weight at 0 for bodyweight holds.')}
    </div>}
    {/* A stepper is too wide to sit in a list row next to a label — it squeezes the text to
        one word per line — so added weight gets the same full-width treatment as sets and
        reps, with its explanation underneath. */}
    {bw && <>
      <div className="row cfgrow" style={{ marginBottom: 8 }}>
        <PlanField label={t('Added ({0})', st.unit)} value={c.weight || 0} {...loadStepper}
          onChange={v => setC(x => ({ ...x, weight: v }))} />
      </div>
      <div className="small dim" style={{ marginBottom: 18 }}>
        {t('For dips or pull-ups with a belt. Progression then follows the weight.')}
      </div>
    </>}
    {/* The rep ceiling only means something when there is no load to add instead. */}
    {mode === 'reps' && bw && !(c.weight > 0) && <div className="row cfgrow" style={{ marginBottom: 18 }}>
      <PlanField label={t('Top of the range')} value={perSide ? (c.repsMax || 0) / 2 : c.repsMax || 0} step={1} decimal={false}
        onChange={v => setC(x => ({ ...x, repsMax: perSide ? v * 2 : v }))} />
    </div>}
    {/* Both lines promise an added set, which a circuit's rounds leave no room for. */}
    {mode === 'reps' && bw && !(c.weight > 0) && !setsOnClock(c) && <div className="small dim" style={{ marginTop: -10, marginBottom: 18 }}>
      {c.repsMax > 0
        ? t('Reps climb to {0}, then a set is added and the reps start over. At {1} sets it asks you to add weight instead.', perSide ? fmtNum(c.repsMax / 2) : c.repsMax, MAX_BW_SETS)
        : t('Reps climb by one whenever every set was clean. Set a ceiling to add sets instead of reps forever.')}
    </div>}
    {mode === 'reps' && !pyramid && <>
      {c.intensifier?.type === 'dropset' && <>
        <div className="row cfgrow" style={{ marginBottom: 8, marginTop: 8 }}>
          <PlanField label={t('Drops')} value={c.intensifier.count} step={1} min={1} decimal={false}
            onChange={v => setC(x => ({ ...x, intensifier: { ...x.intensifier, count: v } }))} />
          <PlanField label={t('Weight drop (%)')} value={c.intensifier.pct} step={5} min={5} decimal={false}
            onChange={v => setC(x => ({ ...x, intensifier: { ...x.intensifier, pct: v } }))} />
        </div>
      </>}
      {c.intensifier?.type === 'restpause' && <div className="row cfgrow" style={{ marginBottom: 8 }}>
        <PlanField label={t('Rest-pause reps')} value={c.intensifier.totalReps} step={1} min={1} decimal={false}
          onChange={v => setC(x => ({ ...x, intensifier: { ...x.intensifier, totalReps: v } }))} />
        <PlanField label={t('Rest (s)')} value={c.intensifier.restSec} step={5} min={5} decimal={false}
          onChange={v => setC(x => ({ ...x, intensifier: { ...x.intensifier, restSec: v } }))} />
      </div>}
      {c.intensifier?.type === 'cluster' && <div className="row cfgrow" style={{ marginBottom: 8 }}>
        <PlanField label={t('Reps per mini-set')} value={c.intensifier.size} step={1} min={1} decimal={false}
          onChange={v => setC(x => ({ ...x, intensifier: { ...x.intensifier, size: v } }))} />
        <PlanField label={t('Rest (s)')} value={c.intensifier.restSec} step={5} min={5} decimal={false}
          onChange={v => setC(x => ({ ...x, intensifier: { ...x.intensifier, restSec: v } }))} />
      </div>}
    </>}
    {!pyramid && prog.numbers}
    {!pyramid && prog.rule && freestyle !== 'add' && prog.line(nextW ?? c.weight)}
    <div hidden={!moreOpen}>
    {!pyramid && prog.deload}
    {mode === 'reps' && activePolicy === 'off' && !ruleless && !looseRange && !pyramid && rangeSwitch}
    <div style={{ marginBottom: 14 }}>
      <Segmented className="seg-range" value={mode} onChange={setMode}
        options={[...(cardioEx ? [{ value: 'cardio', label: t('Cardio') }] : []), { value: 'reps', label: t('Reps') }, { value: 'time', label: t('Time') }, { value: 'distance', label: t('Distance') }]} />
    </div>
    {!cardio && <div className="sect-b" style={{ marginBottom: 8 }}>
      <Row icon="figureStrength" iconTint="var(--acc)" title={t('Bodyweight')}
        subtitle={bw ? (mode === 'time' ? t('No weight to enter. Just time the hold.') : t('No weight to enter. Just log the reps.')) : t('Ask for a weight on every set.')}>
        <Switch checked={bw} onChange={v => setC(x => ({ ...x, bodyweight: v, weight: v ? 0 : x.weight }))} />
      </Row>
      {bandsOn && <div style={{ padding: '4px 12px 10px' }}>
        <BandChips className="plan" label={t('Bands every set starts with')} value={setBandsOf({ bands: c.bands })}
          onToggle={id => setC(x => ({ ...x, bands: toggleSetBand({ bands: x.bands }, id).bands }))} />
      </div>}
    </div>}
    {/* What a dumbbell weight means, for this routine's slot (cfg.dbLoad). Picking what the
        exercise already means drops the key, so the slot follows the exercise's default again. */}
    {isBellEx(ex) && !bw && mode !== 'cardio' && <>
      <h4 className="sec">{t('Weight means')}</h4>
      <DbLoadPicker ex={ex} cfg={c} value={dbLoadFor(st, { ...c, id: ex.id })}
        onChange={v => setC(x => ({ ...x, dbLoad: v === dbLoadFor(st, ex.id) ? undefined : v }))} />
    </>}
    </div>
    <Button size="sm" variant="ghost" trailingIcon={moreOpen ? 'chevronUp' : 'chevronDown'} aria-expanded={moreOpen}
      onClick={() => setMoreOpen(v => !v)}>{moreOpen ? t('Less') : t('More options')}</Button>
    </section>
    <h4 className="sec">{t('Adjust')}</h4>
    {!cardio && <ConfigGroup icon="steps" title={t('Set type')} custom={isCustom('sets', setsOf)} {...group('sets')}
      summary={setsSummary(setsOf, { pyramid, backoff: prog.backoff })}>
    {/* Leaving a pyramid keeps its list as `pyramidDraft`, so a stray tap does not lose it before
        Save (save writes neither field unless it is one). */}
    {mode === 'reps' && <ShapeCards label={t('Set type')} value={shape} onChange={setShape} options={[
      { value: 'flat', label: t('Straight sets') },
      ...(canBackoff ? [{ value: 'backoff', label: t('Top set + back-off') }] : []),
      { value: 'pyramid', label: t('Pyramid') },
    ]} />}
    {pyramid && fresh.shape && <div className="small dim" style={{ marginBottom: 12 }}>{t('A different rep target for each set, e.g. 12 · 8 · 6 · Max · 12.')}</div>}
    {!pyramid && prog.backoffPick}
    {/* A pyramid already shapes every set; a drop-set or rest-pause would reshape them again. */}
    {mode === 'reps' && !pyramid && <>
      <div className="small dim" style={{ marginBottom: 8 }}>{t('Intensifier')}</div>
      <ShapeCards label={t('Intensifier')} value={c.intensifier?.type || 'none'} onChange={kind => pickIntensifier(kind === 'none' ? '' : kind)} options={[
        { value: 'none', label: t('None') },
        { value: 'dropset', label: t('Drop-set') },
        ...(shape === 'backoff' ? [] : [{ value: 'restpause', label: t('Rest-pause') }]),
        { value: 'cluster', label: t('Cluster') },
      ]} />
      {/* Reddit: drops on the last set only, planned once instead of added every session. Discord
          (kodaqi): rest-pause the same way. */}
      {['dropset', 'restpause'].includes(c.intensifier?.type) && <div style={{ marginBottom: 8 }}>
        <Segmented className="seg-drops" value={c.intensifier.on === 'last' ? 'last' : 'all'}
          onChange={v => setC(x => ({ ...x, intensifier: { ...x.intensifier, on: v === 'last' ? 'last' : undefined } }))}
          options={[{ value: 'all', label: c.intensifier.type === 'restpause' ? t('One long set') : t('Every set') }, { value: 'last', label: t('Last set only') }]} />
      </div>}
      {c.intensifier?.type && fresh.technique && <div className="small dim" style={{ marginTop: -2, marginBottom: 18 }}>
        {c.intensifier.type === 'dropset'
          ? c.intensifier.on === 'last'
            ? t('Your last set becomes a drop-set: after it, {0} drop(s) with no rest, each about {1}% lighter. The other sets stay straight.', c.intensifier.count, c.intensifier.pct)
            : t('Every set becomes a drop-set: after the main set, {0} drop(s) with no rest, each about {1}% lighter.', c.intensifier.count, c.intensifier.pct)
          : c.intensifier.type === 'cluster'
            ? t('Every set becomes a cluster: {0} reps in mini-sets of {1}, {2}s to breathe between them, same weight throughout. Heavy work with fewer ugly last reps.', c.reps || 0, c.intensifier.size, c.intensifier.restSec)
          : c.intensifier.on === 'last'
            ? t('Your last set goes rest-pause: {0} more reps after it in short bursts, {1}s rest before each. The other sets stay straight.', c.intensifier.totalReps, c.intensifier.restSec)
          : t('One rest-pause set: {0} reps to start, then {1} more split into short bursts, {2}s rest before each, roughly halving each time.', c.reps || 0, c.intensifier.totalReps, c.intensifier.restSec)}
      </div>}
    </>}
    {/* A set taken to failure is marked as one in the workout, like Greyskull's final AMRAP set
        (workout-model isFailureSet, history.js applyFailurePlan). A pyramid has its Max sets for that. */}
    {!pyramid && <>
      <div className="small dim" style={{ marginBottom: 8 }}>{t('Sets to failure')}</div>
      <SetChips label={t('Sets to failure')} count={failureCount} picked={failurePicked}
        onToggle={k => setFailure(failurePicked.includes(k) ? failurePicked.filter(n => n !== k) : [...failurePicked, k])}
        onAll={on => setFailure(on ? Array.from({ length: failureCount }, (_, i) => i + 1) : [])} />
      <div className="small dim" style={{ marginTop: -4, marginBottom: 12 }}>
        {!failurePicked.length ? t('Every set leaves a little in the tank.')
          : failureSel === 'last' ? t('The last set goes until nothing is left, and counts as all-out effort unless you rate it.')
          : failureSel === 'all' ? t('Every set goes until nothing is left, and counts as all-out effort unless you rate it.')
          : t('The sets you pick go until nothing is left, and count as all-out effort unless you rate them.')}
      </div>
    </>}
    </ConfigGroup>}
    {(pyramid || prog.rule) && <ConfigGroup icon="chartLine" title={t('Progression')} custom={isCustom('progression', c)} {...group('progression')}
      summary={pyramid ? t('No automatic progression') : prog.summary}>
    {pyramid
      ? <div className="small dim" style={{ marginBottom: 18 }}>{t('Weight is up to you: pyramid sets are not progressed automatically.')}</div>
      : prog.rule}
    </ConfigGroup>}
    {!cardio && mode !== 'distance' && <ConfigGroup icon="figureStrength" title={t('Execution')} custom={isCustom('execution', c)} {...group('execution')}
      summary={executionSummary(c, mode)}>
    <div className="sect-b" style={{ marginBottom: 8 }}>
      {mode !== 'cardio' && mode !== 'distance' && <Row icon="sides" iconTint="var(--blue)" title={t('Per side')}
        subtitle={mode === 'time'
          ? (perSide
            ? tn('{0} set becomes {1}: one on each side, {2}s held every time.', '{0} sets become {1}: one on each side, {2}s held every time.', c.sets || 0, (c.sets || 0) * 2, c.sec || 0)
            : t('For side planks, single-arm holds and the like. Trains each side on its own.'))
          : (perSide ? t('You still log the total: {0} is {1} per side.', c.reps || 0, fmtNum(sideReps(c.reps))) : t('For lunges, single-arm rows and the like.'))}>
        {/* Reps: turning it on rounds the target up to an even number, since half of an odd total
            is a rep one side does not get. Time: nothing to round — a hold's whole duration
            happens twice, so only the flag changes (buildWorkSets doubles the planned sets). */}
        <Switch checked={perSide} onChange={v => setC(x => {
          if (mode === 'time') return { ...x, side: v || undefined }
          const next = { ...x, side: v || undefined, reps: v ? Math.ceil((x.reps || 0) / 2) * 2 : x.reps }
          return noteBrought('execution', x, climbsRange(policyFor({ ...next, id: ex.id }, routine, 'reps', profileRule(st)))
            ? { ...next, ...normalizeRepRange(next.reps, next.repsMin, v ? 2 : 1) }
            : next)
        })} />
      </Row>}
      {/* Tempo (#572): seconds down, pause, up, squeeze, shown on the exercise in every workout
          with a guide that counts it. Written only when set, so a slot without keeps its shape. */}
      {mode === 'reps' && <Row icon="stopwatch" iconTint="var(--teal)" title={t('Tempo')}
        subtitle={normalizeTempo(c.tempo) ? t('{0} s per rep, a guide in the workout counts it for you.', repSec(c.tempo)) : t('Like 3-1-1-0: three seconds down, one at the bottom, one up.')}
        value={normalizeTempo(c.tempo) || t('None')} accessory="chevron"
        onClick={() => tempoSheet({ value: normalizeTempo(c.tempo), onDone: v => setC(x => ({ ...x, tempo: v || undefined })) })} />}
    </div>
    {/* Hold each rep (lib/rep-hold.ts, rehab feedback): seconds every rep stops in the position
        before going back to rest. 0 is off and writes nothing, so a slot without keeps its shape. */}
    {!cardio && mode === 'reps' && <>
      <div className="row cfgrow" style={{ marginBottom: 8 }} data-rep-hold>
        <Stepper label={t('Hold each rep (s)')} value={cleanRepHold(c.repHold)} step={1} min={0} max={REP_HOLD_MAX} decimal={false}
          onChange={v => setC(x => ({ ...x, repHold: cleanRepHold(v) || undefined }))} />
      </div>
      <div className="small dim" style={{ marginBottom: 18 }}>
        {cleanRepHold(c.repHold)
          ? t('Every rep: into position, hold {0} s, back to rest. The workout has a guide that counts it.', cleanRepHold(c.repHold))
          : t('For rehab and control work: stop in the position on every rep. 0 is off.')}
      </div>
    </>}
    {/* Holds that start by themselves (Settings → Workout): as Settings says, or always on or off
        for this exercise (a plank yes, a dead hang you want to chalk up for, no). */}
    {!cardio && mode === 'time' && <div className="sect-b" style={{ marginBottom: 18 }}>
      <SelectRow icon="stopwatch" iconTint="var(--orange)" title={t('Holds start by themselves')} sheetTitle={t('Holds start by themselves')}
        value={c.autoHold === true ? 'on' : c.autoHold === false ? 'off' : 'default'}
        onChange={v => setC(x => { const { autoHold, ...rest } = x; return v === 'on' ? { ...rest, autoHold: true } : v === 'off' ? { ...rest, autoHold: false } : rest })}
        options={[
          { value: 'default', label: t('As in Settings') },
          { value: 'on', label: t('On') },
          { value: 'off', label: t('Off') },
        ]} />
    </div>}
    </ConfigGroup>}
    <ConfigGroup icon="timer" title={cardio ? t('Rest') : t('Warm-ups and rest')} custom={isCustom('rest', c)} {...group('rest')}
      summary={restSummary(c, { fallback: st.restSec, warmups: cardio ? '' : warmupWords(st, ex.id, c) })}>
    {/* Planned warm-ups: the session used to start at the work weight and you added every
        warm-up by hand, every time. Cardio is excluded because an interval plan has no load to
        ramp. Rest-pause gets them too: its activation set is the work set now (#1252), so it has
        no warm-up of its own any more. */}
    {!cardio && <WarmupConfig st={st} ex={ex} c={c} setC={setC} />}
    {/* Every rest of the exercise in the order it happens (components/ConfigParts.jsx). Each keeps its
        three choices: the default, no timer, or a time of its own, 15 seconds a tap. */}
    <RestTimeline end={t('Next exercise')} stops={[
      // Without warm-ups there is nothing between them, unless a time was set for when there are.
      !cardio && (chartRows.some(r => r.warm) || warmupChoiceOf(c) !== 'default' || c.warmupRestSec > 0 || c.warmupRestOff) && { id: 'warmup', from: t('Warm-up'), title: t('Rest between warm-ups'), value: restWord('warmupRest', warmApplies), body: <>
      <div className="sect-b cfg-rest" style={{ marginBottom: 6 }}>
        <Row icon="timer" iconTint="var(--yellow)" title={t('Rest between warm-ups')} accessory="chevron"
          value={c.warmupRestOff === true ? t('No timer') : c.warmupRestSec > 0 ? fmtRest(c.warmupRestSec) : warmLikeAll}
          onClick={() => menuSheet({
            title: t('Rest between warm-ups'),
            items: [
              { icon: 'timer', label: warmLikeAll, on: !(c.warmupRestOff === true) && !(c.warmupRestSec > 0), onClick: () => setC(x => { const { warmupRestOff, warmupRestSec, ...rest } = x; return rest }) },
              { icon: 'pause', label: t('No timer'), on: c.warmupRestOff === true, onClick: () => setC(x => { const { warmupRestSec, ...rest } = x; return { ...rest, warmupRestOff: true } }) },
              { icon: 'clock', label: t('Pick a time'), on: c.warmupRestOff !== true && c.warmupRestSec > 0, onClick: () => durationSheet({
                title: t('Rest between warm-ups'), value: restWheelValue(c.warmupRestSec, warmApplies), max: REST_MAX, off: t('No timer'),
                onDone: v => setC(x => { const { warmupRestOff, warmupRestSec, ...rest } = x; return v > 0 ? { ...rest, warmupRestSec: v } : { ...rest, warmupRestOff: true } }),
              }) },
            ],
          })} />
      </div>
      <div className="small dim" style={{ marginBottom: 18 }}>
        {t('Warm-ups are light, so they can rest less, or not at all. The last one still gets the full rest before your first work set.')}
      </div>
        {restStepper('warmupRest', t('Rest between warm-ups'), warmApplies)}
      </> },
      { id: 'work', from: cardio ? t('Intervals') : t('Set {0}', 1), title: t('Rest for this exercise'), value: restWord('rest', st.restSec), body: <>
    <div className="sect-b cfg-rest" style={{ marginBottom: 6 }}>
      <Row icon="timer" iconTint="var(--orange)" title={t('Rest for this exercise')} accessory="chevron"
        value={c.restSec > 0 ? fmtRest(c.restSec) : c.restOff === true ? t('No timer') : restLikeAll}
        onClick={() => menuSheet({
          title: t('Rest for this exercise'),
          items: [
            { icon: 'timer', label: restLikeAll, on: !(c.restSec > 0) && c.restOff !== true, onClick: () => setC(x => { const { restOff, restSec, ...rest } = x; return rest }) },
            { icon: 'pause', label: t('No timer'), on: !(c.restSec > 0) && c.restOff === true, onClick: () => setC(x => { const { restSec, ...rest } = x; return { ...rest, restOff: true } }) },
            { icon: 'clock', label: t('Pick a time'), on: c.restSec > 0, onClick: () => durationSheet({
              title: t('Rest for this exercise'), value: restWheelValue(c.restSec, c.restOff === true ? 0 : st.restSec), max: REST_MAX, off: t('No timer'),
              onDone: v => setC(x => { const { restOff, restSec, ...rest } = x; return v > 0 ? { ...rest, restSec: v } : { ...rest, restOff: true } }),
            }) },
          ],
        })} />
    </div>
    <div className="small dim" style={{ marginBottom: 18 }}>
      {t('Rest after each set of this exercise. No timer means no countdown, you go when you’re ready.')}
    </div>
        {restStepper('rest', t('Rest for this exercise'), st.restSec)}
      </> },
      !cardio && mode !== 'distance' && perSide && { id: 'side', from: t('L') + '/' + t('R'), title: t('Rest between sides'), value: restWord('sideRest', mode === 'time' ? 10 : 0), body: <>
      <div className="sect-b cfg-rest" style={{ marginBottom: 6 }}>
        {/* A reps set has no break by default, so 0:00 on the wheel is its "no timer". A hold's
            default is the 10 s switch, so it gets the warm-ups' three choices to turn it off (#636). */}
        <Row icon="sides" iconTint="var(--blue)" title={t('Rest between sides')} accessory="chevron"
          value={mode === 'time' && c.sideRestOff === true ? t('No timer') : c.sideRestSec > 0 ? fmtRest(c.sideRestSec) : mode === 'time' ? sideDefault : t('No timer')}
          onClick={() => mode === 'time' ? menuSheet({
            title: t('Rest between sides'),
            items: [
              { icon: 'timer', label: sideDefault, on: c.sideRestOff !== true && !(c.sideRestSec > 0), onClick: () => setC(x => { const { sideRestOff, sideRestSec, ...rest } = x; return rest }) },
              { icon: 'pause', label: t('No timer'), on: c.sideRestOff === true, onClick: () => setC(x => { const { sideRestSec, ...rest } = x; return { ...rest, sideRestOff: true } }) },
              { icon: 'clock', label: t('Pick a time'), on: c.sideRestOff !== true && c.sideRestSec > 0, onClick: () => durationSheet({
                title: t('Rest between sides'), value: c.sideRestSec > 0 ? c.sideRestSec : 10, max: REST_MAX, off: t('No timer'),
                onDone: v => setC(x => { const { sideRestOff, sideRestSec, ...rest } = x; return v > 0 ? { ...rest, sideRestSec: v } : { ...rest, sideRestOff: true } }),
              }) },
            ],
          }) : durationSheet({
            title: t('Rest between sides'), value: c.sideRestSec > 0 ? c.sideRestSec : 0, max: REST_MAX,
            off: t('No timer'),
            onDone: v => setC(x => { const { sideRestSec, sideRestOff, ...rest } = x; return v > 0 ? { ...rest, sideRestSec: v } : rest }),
          })} />
      </div>
      <div className="small dim" style={{ marginBottom: 18 }}>
        {t('A breather after one side, before the other. The full rest comes once both sides are done.')}
      </div>
        {restStepper('sideRest', t('Rest between sides'), mode === 'time' ? 10 : 0, mode === 'time')}
      </> },
      { id: 'next', from: cardio ? '' : t('Last set'), title: t('Rest before the next exercise'), value: restWord('nextRest', nextAll ?? ownExerciseRest(c) ?? st.restSec), body: <>
      <div className="sect-b cfg-rest" style={{ marginBottom: 6 }}>
        <Row icon="timer" iconTint="var(--teal)" title={t('Rest before the next exercise')} accessory="chevron"
          value={c.nextRestOff === true ? t('No timer') : c.nextRestSec > 0 ? fmtRest(c.nextRestSec) : nextLikeAll}
          onClick={() => menuSheet({
            title: t('Rest before the next exercise'),
            items: [
              { icon: 'timer', label: nextLikeAll, on: !(c.nextRestOff === true) && !(c.nextRestSec > 0), onClick: () => setC(x => { const { nextRestOff, nextRestSec, ...rest } = x; return rest }) },
              { icon: 'pause', label: t('No timer'), on: c.nextRestOff === true, onClick: () => setC(x => { const { nextRestSec, ...rest } = x; return { ...rest, nextRestOff: true } }) },
              { icon: 'clock', label: t('Pick a time'), on: c.nextRestOff !== true && c.nextRestSec > 0, onClick: () => durationSheet({
                title: t('Rest before the next exercise'), value: c.nextRestSec > 0 ? c.nextRestSec : (nextAll > 0 ? nextAll : 120), max: REST_MAX, off: t('No timer'),
                onDone: v => setC(x => { const { nextRestOff, nextRestSec, ...rest } = x; return v > 0 ? { ...rest, nextRestSec: v } : { ...rest, nextRestOff: true } }),
              }) },
            ],
          })} />
      </div>
      <div className="small dim" style={{ marginBottom: 18 }}>
        {t('The break after this exercise’s last set, to change machines before the next one.')}
      </div>
        {restStepper('nextRest', t('Rest before the next exercise'), nextAll ?? ownExerciseRest(c) ?? st.restSec)}
      </> },
    ].filter(Boolean)} />
    <div className="sect-b" style={{ margin: '4px 0 12px' }}>
      <Row title={t('Estimated time')} value={t('{0} min', Math.max(1, Math.round(planSeconds(chartRows, { mode, side: perSide, technique }) / 60)))} />
    </div>
    </ConfigGroup>
    {/* Everything here belongs to the exercise, not to this slot, and is saved at once. */}
    {!cardio && <>
      <h4 className="sec">{t('This exercise in every routine')}</h4>
      <ConfigGroup icon="barbell" title={t('Equipment')} summary={gearWords(st, ex, mode)} {...group('gear')}>
    {!cardio && <>
      <h4 className="sec">{t('Weight unit')}</h4>
      <ExUnitRow ex={ex} onChange={changeUnit} />
      <GymSplitRow ex={ex} />
    </>}
    {mode === 'reps' && <div className="sect-b" style={{ marginBottom: 8 }}>
      {/* Resistance bands (Reddit): chips under every set, and the bands each set starts with. */}
      {mode === 'reps' && <Row icon="kettlebell" iconTint="var(--pink)" title={t('Log with bands')}
        subtitle={bandsOn ? t('Each set gets band chips. Pick the ones it starts with below.') : t('Pick the band colour per set, "15 × Red".')}>
        <Switch checked={bandsOn} onChange={setBandsOn} />
      </Row>}
    </div>}
    {mode === 'reps' && <>
      <h4 className="sec">{t('Plate loading')}</h4>
      <BarWeightEditor ex={ex} cfg={c} extra={t('Applies to this exercise everywhere, not just this plan.')} />
      {canHaveStack(ex) && !bw && <><h4 className="sec">{t('Weight stack')}</h4><StackEditor ex={ex} /></>}
    </>}
      </ConfigGroup>
    </>}
    <h4 className="sec">{t('Note')}</h4>
    <textarea className="input" rows={3} maxLength={500} style={{ marginBottom: 18 }}
      placeholder={t('Note (optional): loading cues, "bar only, then +1 plate/side each set", anything worth remembering')}
      aria-label={t('Note')} value={c.note || ''} onChange={e => setC(x => ({ ...x, note: e.target.value }))} />
    {/* True in every routine and every session: the seat, the pin, a cue. "How to do it" shows it. */}
    {!ex.missing && <>
      <h4 className="sec">{t('Always for this exercise')}</h4>
      <textarea className="input" rows={2} maxLength={NOTE_MAX} style={{ marginBottom: 18 }} placeholder={t('Seat height, pin position, a form cue. Shown every session.')}
        aria-label={t('Always for this exercise')} value={c.exNote || ''} onChange={e => setC(x => ({ ...x, exNote: e.target.value }))} />
    </>}
    {/* Planned substitutes for this slot, in the routine editor: what the swap sheet offers first
        when the machine is taken. */}
    {backupsEditable && <>
      <div className="sect-b" style={{ marginBottom: 6 }}>
        <Row icon="swap" iconTint="var(--teal)" title={t('Backups')} accessory="chevron"
          value={(c.subs || []).length ? String((c.subs || []).filter(id => EXIDX[id]).length) : t('None')}
          subtitle={(c.subs || []).map(id => EXIDX[id]).filter(Boolean).map(exerciseNameFor).join(', ') || undefined}
          onClick={() => ui().openSheet(done => <BackupsSheet ex={ex} slot={withoutDraft(c)} routine={routine} subs={c.subs || []} configs={c.subCfg} onChange={(subs, subCfg) => setC(x => ({ ...x, subs, subCfg }))} close={done} />)} />
      </div>
      <div className="small dim" style={{ marginBottom: 18 }}>
        {t('Machine taken? Pick what you’d do instead, and a swap mid-workout offers these first.')}
      </div>
    </>}
    {isCustomEx(ex) && <><Button icon="pencil" onClick={() => { done.current = true; close(); customExSheet(ex) }}>{t('Edit or delete this exercise')}</Button></>}
    {/* Found while picking for this routine, wanted in another one (#123): back to the picker after. */}
    {elsewhere && live.routines.some(r => r.id !== routine?.id) && <><div style={{ height: 8 }} /><Button icon="plusCircle" onClick={() => { done.current = true; close(); addToRoutineSheet(ex, { stay: true }) }}>{t('Add to another routine')}</Button></>}
    {/* The routine editor's counterpart to a workout's Swap (#110): another exercise in this
        slot, with the slot's sets, reps, weight, rule and note kept (lib/routines.js). What was
        changed on this sheet and not saved is left behind, as closing it would. */}
    {onReplace && <><div style={{ height: 8 }} /><Button icon="swap" onClick={() => { done.current = true; close(); onReplace() }}>{t('Replace exercise')}</Button></>}
    {onDelete && <><div style={{ height: 8 }} /><Button variant="danger" onClick={() => { done.current = true; close(); onDelete() }}>{removeLabel || t('Remove from routine')}</Button></>}
    {/* What saving does, when it is neither of the two usual things: the routine editor's
        Replace (#110) seeds this sheet with the slot it replaces, and saving puts the exercise
        into that slot. */}
    <div className="cfg-dock">
      <Button variant="primary" className="cfg-save" data-tour="ex-save" data-changes={existing && changes > 0 ? tn('{0} change', '{0} changes', changes) : undefined} disabled={progressionStepInvalid} onClick={save}>{saveLabel || (keepOnClose ? t('Done') : existing ? t('Save') : t('Add to routine'))}</Button>
    </div>
  </div>
}
// `opts.backups`: the routine editor's sheet, where the slot's planned substitutes are picked.
// `opts.elsewhere`: an exercise being added, which can go into another routine instead (#123).
// `opts.removeLabel`: what the remove button says when it is not the routine it takes it out of.
// `opts.keepOnClose`: the live workout's, which saves a changed draft however it is closed (#1079).
export const exConfigSheet = (ex, existing, onSave, onDelete, routine, initial, onReplace, saveLabel, opts = {}) => ui().openSheet(close => <ExConfig ex={ex} existing={existing} initial={initial} onSave={onSave} onDelete={onDelete} onReplace={onReplace} routine={routine} saveLabel={saveLabel} backupsEditable={!!opts.backups} freestyle={opts.freestyle === 'add' || opts.freestyle === 'edit' ? opts.freestyle : false} keepOnClose={!!opts.keepOnClose} elsewhere={!!opts.elsewhere} comingUp={!!opts.comingUp} removeLabel={opts.removeLabel} close={close} />)

/* ============================ glyph picker ============================ */
// Grouped by what the glyph means for a training day, so picking one is a scan
// of four short rows rather than a hunt through twenty loose icons.
export const glyphPicker = (current, onPick) => {
  const cur = glyphOf(current)
  return ui().openSheet(close => <>
    <h3>{t('Pick an icon')}</h3>
    {GLYPH_GROUPS.map(g => (
      <div key={g.key} style={{ marginBottom: 14 }}>
        <div className="sect-t" style={{ padding: '0 2px 7px' }}>{t(g.key)}</div>
        <div className="glyph-grid">
          {g.items.map(n => (
            <button key={n} className={'glyph-cell' + (n === cur ? ' on' : '')}
              onClick={() => { close(); onPick(n) }} aria-label={n}>
              <Icon name={n} />
            </button>
          ))}
        </div>
      </div>
    ))}
    <div style={{ height: 4 }} />
  </>)
}

/* ============================ effort quick picker (RIR / RPE) ============================ */
// Rating a set used to mean walking a +/- stepper up the scale — eleven taps to log "5 reps
// left". This is the one-tap replacement: a colour-coded button per preset, plus a free field
// for the value between two presets. Presets are stored in RIR internally; a profile that logs
// RPE sees the same buttons labelled on its own scale (toScale), coloured identically — the
// colour is the effort, not the number, so 0 RIR and 10 RPE are both the "went to failure" end.
function EffortPicker({ kind, value, onPick, close, cardio = false }) {
  // Local mirror so the ticked preset and the exact field track typing live.
  const [v, setV] = useState(value ?? null)
  // The exact field used to write through on every change, and onPick concludes the set (issue
  // #64): it ticks the set, beeps and starts the rest. Since stepEffort(kind, null, 1) returns
  // the band's minimum, one tap of + — or typing the `1` of `10` — was a committed rating, fired
  // under the sheet you were still typing into, and on the last set of the last exercise it
  // stacked workoutCompleteSheet on top of the picker. So typing moves the mirror only, and the
  // rating is written once, when the sheet goes away: Done, the backdrop, a swipe or Escape all
  // unmount this. A preset row still commits on the spot, which is what makes it one tap.
  const typed = useRef(value ?? null)
  const done = useRef(false)
  const set = nv => { typed.current = nv; setV(nv) }
  useEffect(() => () => {
    if (done.current) return
    if (typed.current !== (value ?? null)) onPick(typed.current)
  }, [])
  // `v` is in the profile's own scale (whatever sits on the set: s.rir or s.rpe). Compare in
  // RIR so the tick lands on the right preset on either scale, and so a typed RPE colours the
  // same as the RIR it equals.
  const curRir = rirOf(kind === 'rpe' ? { rpe: v } : { rir: v })
  const curColor = effortColor(curRir)
  const commit = nv => { done.current = true; close(); onPick(nv) }
  const pick = rir => commit(toScale(kind, rir))
  const hd = EFFORT[kind].hd
  // Same list the ⋯ menus use: a tinted square with the value where the icon goes, the sentence
  // as the row title, a tick on the current one. The exact field is the app's own stepper,
  // tinted like the logged cell in the set row, so the sheet and the row read as one thing.
  return <>
    {/* The (i) explains the two scales; a run has no reps in reserve to explain. */}
    <div className="effpick-h"><h3>{cardio ? t('How hard did that feel?') : t('How hard was that set?')}</h3>{!cardio && <EffortHelpButton />}</div>
    <div className="muted small" style={{ marginBottom: 10 }}>{cardio ? t('Tap how it felt, or type an exact {0}.', hd) : t('Tap how many reps you had left, or type an exact {0}.', hd)}</div>
    <div className="list menu-list effpick">
      {EFFORT_PRESETS.map(p => {
        const label = fmtNum(toScale(kind, p.rir)) + (p.tail ? '+' : '')
        const on = curRir != null && curRir === p.rir
        return <div key={p.rir} className={'item menu-item' + (on ? ' on' : '')} style={{ '--bc': p.color }}
          {...tappable(() => pick(p.rir))}>
          <span className="lrow-i effpick-n">{label}</span>
          <div className="grow"><div className="tt">{t(cardio ? p.cardioFeel : p.feel)}</div></div>
          <span className={'menu-on' + (on ? ' is-on' : '')}><Icon name="check" /></span>
        </div>
      })}
      <div className="item menu-item effpick-free">
        <div className="grow"><div className="tt">{t('Exact {0}', hd)}</div></div>
        <div className="stp effcell-stp"
          style={curColor ? { color: curColor, background: `color-mix(in srgb, ${curColor} 20%, var(--surface-2))` } : undefined}>
          <button aria-label={nameIn(hd, t('Decrease'))} onClick={() => set(stepEffort(kind, v, -1))}><Icon name="minus" /></button>
          <span className="val"><NumberField decimal nullable value={v ?? ''} placeholder={t('Not set')}
            onChange={nv => set(capEffort(kind, nv))} /></span>
          <button aria-label={nameIn(hd, t('Increase'))} onClick={() => set(stepEffort(kind, v, 1))}><Icon name="plus" /></button>
        </div>
      </div>
    </div>
    <div style={{ height: 10 }} />
    {/* Done is for the exact field (the preset rows close themselves) and is live once the value
        moved off what is stored. Both buttons are always there: a sheet that grew a button while
        you tapped + slid the stepper away and put Done under the finger (#1841). */}
    <Button icon="check" disabled={v === (value ?? null)} onClick={() => commit(v)}>{t('Done')}</Button>
    <Button variant="ghost" className="dim" icon="xmark" disabled={v == null} onClick={() => commit(null)}>{t('Clear rating')}</Button>
    <div style={{ height: 4 }} />
  </>
}
// kind is 'rir' | 'rpe'; value is the set's current rating on that scale (or null); onPick
// receives the new value on that same scale (null to clear). The caller stores it exactly as
// weight/reps are stored — a null drops the key rather than writing a zero. `cardio` words the
// presets for a run or a ride (the caller passes 'rpe' then: reps in reserve mean nothing there).
export const effortPickerSheet = (kind, value, onPick, { cardio = false } = {}) =>
  ui().openSheet(close => <EffortPicker kind={kind} value={value} onPick={onPick} close={close} cardio={cardio} />)

/* ============================ share / print / import a plan ============================ */
// What the Plan menu does with a plan: export it, print it, import a friend's.
export const planHasRoutines = st => (st.routines || []).some(r => r.ex && r.ex.length)
export async function exportPlanFile() {
  const st = S(), user = useStore.getState().user
  const bundle = buildPlanBundle(st, user?.name ? t('{0}’s plan', user.name) : '')
  const json = JSON.stringify(bundle, null, 2)
  const name = 'opengym-plan-' + todayISO() + '.json'
  if (MOBILE) { try { await shareExport(json, name) } catch (e) { /* dismissed */ } return }
  const blob = new Blob([json], { type: 'application/json' })
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name; a.click(); URL.revokeObjectURL(a.href)
  toast(t('Plan file saved. Send it to a friend!'))
}
// One programme as a plan file (lib/plan-share.js buildProgrammeBundle): its routines, its
// weekdays and its weeks, the same kind of file the import below reads.
export async function exportProgrammeFile(id) {
  const bundle = buildProgrammeBundle(S(), id)
  if (!bundle) return
  const json = JSON.stringify(bundle, null, 2)
  const name = 'opengym-programme-' + todayISO() + '.json'
  if (MOBILE) { try { await shareExport(json, name) } catch (e) { /* dismissed */ } return }
  const blob = new Blob([json], { type: 'application/json' })
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name; a.click(); URL.revokeObjectURL(a.href)
  toast(t('Programme file saved. Send it to a friend!'))
}
// The print step (components/PrintPlanSheet.jsx): "With pictures", then the browser's print
// dialog (→ Save as PDF) on the web or the OS print flow via the native Print plugin in the app
// (Android's WebView has no window.print()). Same printable HTML both ways. Without `routineId`
// it is the whole week; with it, that one routine (#282), and `name` names its print job.
export const printPlanSheet = ({ routineId, name } = {}) =>
  ui().openSheet(close => (
    <SheetErrorBoundary close={close}>
      <Suspense fallback={<h3 style={{ marginBottom: 10 }}>{name || t('Weekly Training Plan')}</h3>}>
        <LazyPrintPlanSheet routineId={routineId} name={name} close={close} />
      </Suspense>
    </SheetErrorBoundary>
  ))
export const printWholePlan = () => printPlanSheet()
// A picked plan file → the import sheet, or a toast saying why not.
export function importPlanFile(f, onRead) {
  if (!f) return
  const rd = new FileReader()
  rd.onload = () => {
    try { const bundle = parsePlan(rd.result, S().unit || 'kg'); onRead?.(); planImportSheet(bundle) }
    // parsePlan's own refusal is written for people; anything else is not shown raw.
    catch (e) { toast(e?.code === 'not-plan' ? t('Import failed: {0}', e.message) : t('Couldn’t read that file.')) }
  }
  rd.readAsText(f)
}

export const planImportSheet = bundle => ui().openSheet(close => <PlanImport bundle={bundle} close={close} />)

function PlanImport({ bundle, close }) {
  const [schedule, setSchedule] = useState(false)
  const apply = () => {
    update(s => mergePlan(s, bundle, { schedule, rename: true }))
    close()
    toast(tn('Added {0} routine to your plan', 'Added {0} routines to your plan', bundle.routineCount))
    nav('/plan')
  }
  return <>
    <h3>{bundle.name ? t('Import “{0}”', bundle.name) : t('Import this plan')}</h3>
    <div className="muted small" style={{ marginBottom: 14 }}>
      {bundle.from ? t('From {0}', bundle.from) + ' · ' : ''}
      {routineCount(bundle.routineCount)}
      {' · ' + exCount(bundle.exerciseCount)}
      {bundle.scheduledDays > 0
        ? ' · ' + tn('scheduled on {0} day', 'scheduled on {0} days', bundle.scheduledDays)
        : ''}
      {bundle.programmes?.length > 0 ? ' · ' + tn('{0} programme', '{0} programmes', bundle.programmes.length) : ''}
    </div>
    <div className="dim small" style={{ marginBottom: 14, lineHeight: 1.4 }}>{t('These are added as new routines. Nothing you already have is touched.')}</div>
    {/* A routine from the library that someone in the community wrote (components/LibraryLink.jsx). */}
    {bundle.community && <div className="dim small plan-import-community" style={{ marginBottom: 14, lineHeight: 1.4 }}>{t('Made by someone in the community, not by a coach. Train within your limits.')}</div>}
    {bundle.dropped > 0 && <div className="small" style={{ color: 'var(--gold-ink)', marginBottom: 14, lineHeight: 1.4 }}>
      {t(bundle.dropped === 1
        ? '{0} exercise in the file isn’t in your library and was left out.'
        : '{0} exercises in the file aren’t in your library and were left out.', bundle.dropped)}
    </div>}
    {bundle.scheduledDays > 0 && <div className="row between" style={{ padding: '10px 2px', borderTop: '1px solid var(--sep)', borderBottom: '1px solid var(--sep)', marginBottom: 16, gap: 12 }}>
      <div><div className="tt" style={{ fontSize: 'var(--fs-subhead)' }}>{t('Use this weekly schedule')}</div><div className="small dim">{t('Replaces your current Mon–Sun assignments.')}</div></div>
      <Switch checked={schedule} onChange={setSchedule} />
    </div>}
    <Button variant="primary" onClick={apply}>{t('Add to my plan')}</Button>
    <div style={{ height: 8 }} />
    <Button variant="ghost" className="dim" onClick={close}>{t('Cancel')}</Button>
  </>
}

/* ============================ day override / assign ============================ */
function DayOverride({ iso, close }) {
  const st = useStore(s => s.S)
  const hasOvr = st.dayPlan[iso] !== undefined
  // A fulfilled pin (a coach session pinned here and since done) reads as no override, as it does
  // everywhere else — the row to clear the leftover entry stays.
  const changed = dayOverridden(st, iso, todayISO())
  // The plan the day would have without its override — the weekday's routines, and in a coach
  // week the queue's session for the day in front of them, same as the Home row shows.
  const { [iso]: _ovr, ...noOvr } = st.dayPlan
  const weeklyIds = effectiveRoutineIds({ ...st, dayPlan: noOvr }, iso)
  const weeklyNames = weeklyIds.map(id => st.routines.find(r => r.id === id)?.name).filter(Boolean)
  // The check marks show everything planned for the day, and a tap toggles one, as on a weekday
  // (DayAssign): a date can hold several routines (lib/day-pick.ts keeps the first in dayPlan for
  // older apps, the whole list beside it). Untick them all and the day rests; land back on the
  // weekly plan and the override goes.
  const effIds = effectiveRoutineIds(st, iso)
  const touched = useRef(false)
  // A planned day in the past with nothing logged was missed — or trained and never logged,
  // like a run you forgot to start the app for (#284). Logging it opens "Log a past workout" on
  // that date with the day's routines picked, where the time and the duration can still change.
  const missed = iso < todayISO() && effIds.length > 0 && !workoutsOn(st, iso).length
  const logIt = () => { close(); logPastWorkoutSheet({ iso, routineIds: effIds }) }
  // Any other past day (a rest day, a day already logged, a day with nothing planned) still
  // offers the same sheet on that date, freestyle by default: a second session, or one trained
  // off-plan and never started in the app. The missed day keeps its own button above.
  const pastRow = iso < todayISO() && !missed
  // A note on a day off (#261, lib/day-notes.js): offered on today and past days with nothing
  // logged, kept in view on any day that already has one. Quiet on purpose: a row, not a button.
  const note = dayNoteOf(st, iso)
  const recs = recoveryOn(st, iso)
  const acts = activitiesOn(st, iso)
  const canNote = !!note || (canNoteDay(iso) && !workoutsOn(st, iso).length)
  // The coach week's sessions still to do come first, in slot order: picking one here pins it
  // to this day — the same per-date override, read back by queueNext (lib/queue.js). A session
  // already pinned to another day says so in place of its exercise count. Done sessions and
  // your own routines follow in the plain list.
  const remaining = queueRemaining(st)
  // Your own rotation's pass (its rotationId matches the saved rotation) is your loop, not a coach's week.
  const ownLoop = !!st.queue && !!st.rotation && st.queue.rotationId === st.rotation.id
  const coach = remaining.map(id => st.routines.find(r => r.id === id)).filter(Boolean)
  // Active pins straight from the plan (earliest day per session, today or later) — not the
  // row's 'pinned' items, which leave out the session pinned to today itself.
  const pinnedOn = dayPicks(st).flatMap(([d, ids]) => ids.map(id => [d, id])).filter(([d, id]) => d >= todayISO() && remaining.includes(id)).sort()
    .reduce((m, [d, id]) => (m[id] ? m : { ...m, [id]: d }), {})
  const set = v => {
    update(s => setDayPick(s, iso, v === 'rest' ? 'rest' : null))
    close()
    toast(v === '' ? t('Back to weekly plan') : t('{0} set to rest', fmtDate(iso)))
  }
  const toggle = id => {
    const next = effIds.includes(id) ? effIds.filter(x => x !== id) : [...effIds, id]
    update(s => setDayPick(s, iso, !next.length ? 'rest' : next.join('\n') === weeklyIds.join('\n') ? null : next))
    touched.current = true
  }
  const done = () => {
    close()
    if (!touched.current) return
    const now = S()
    const ids = effectiveRoutineIds(now, iso)
    const names = ids.map(id => now.routines.find(r => r.id === id)?.name).filter(Boolean)
    toast(!dayOverridden(now, iso) ? t('Back to weekly plan') : !names.length ? t('{0} set to rest', fmtDate(iso)) : t('{0} planned for {1}', deriveSessionName(names), fmtDate(iso)))
  }
  const row = (r, folder = '') => <div key={r.id} className="item" aria-pressed={effIds.includes(r.id)} {...tappable(() => toggle(r.id))}>
    <span className="lrow-i"><Icon name={glyphOf(r.emoji)} /></span>
    <div className="grow"><div className="tt"><RoutineName r={r} /></div><div className="ss">{[pinnedOn[r.id] && pinnedOn[r.id] !== iso ? fmtDate(pinnedOn[r.id], true) : exCount(r.ex.length), folder].filter(Boolean).join(' · ')}</div></div>
    {effIds.includes(r.id) && <Icon name="check" className="accent" />}</div>
  return <>
    <h3>{fmtDate(iso, true)}</h3>
    {/* A rotation has no weekly plan: the day reads the loop's next routine (QA 1.4.7 #8). */}
    <div className="muted small" style={{ marginBottom: 12 }}>{ownLoop
      ? t('Rotation') + (coach.length ? ' · ' + t('Next: {0}', coach[0].name) : '')
      : <>{t('Weekly plan:')} {weeklyNames.length ? deriveSessionName(weeklyNames) : t('Rest')}</>}{changed && <span style={{ color: 'var(--orange-ink)' }}> · {t('changed for this day')}</span>}<br />{t('Sick, missed a day or want a different session? Pick what to train instead.')}</div>
    {missed && <div style={{ marginBottom: 14 }}><Button variant="primary" icon="checkCircle" onClick={logIt}>{t('Log this workout')}</Button></div>}
    {/* Today or later with something planned: its exercises changed for that date only, the
        routine left alone (lib/day-edit.ts, components/DayEdit.jsx). */}
    {iso >= todayISO() && effIds.length > 0 && <div className="day-note" style={{ marginBottom: 14 }}>
      <div className="item day-edit-row" {...tappable(() => editDay(iso, effIds, close))}>
        <span className="lrow-i" style={{ background: 'var(--surface-3)' }} aria-hidden="true"><Icon name="pencil" /></span>
        <div className="grow"><div className="tt">{iso === todayISO() ? t('Edit for today') : t('Edit for this day')}</div>
          <div className="ss">{deriveSessionName(effIds.map(id => st.routines.find(r => r.id === id)?.name).filter(Boolean))}{anyDayEdited(st, iso, effIds) && <span className="day-edited"> · {editedLabel(iso)}</span>}</div></div>
        <Icon name="chevronRight" className="chev" />
      </div>
    </div>}
    {pastRow && <div className="day-note" style={{ marginBottom: 14 }}>
      <div className="item day-past-row" {...tappable(() => { close(); logPastWorkoutSheet({ iso }) })}>
        <span className="lrow-i" style={{ background: 'var(--surface-3)' }} aria-hidden="true"><Icon name="dumbbell" /></span>
        <div className="grow"><div className="tt">{t('Log a past workout')}</div><div className="ss">{t('Trained that day and never hit start?')}</div></div>
        <Icon name="plus" className="chev" />
      </div>
    </div>}
    {canNote && <div className="day-note" style={{ marginBottom: 14 }}>
      <div className="item day-note-row" {...tappable(() => dayNoteSheet(iso))}>
        <span className="lrow-i" style={{ background: 'var(--surface-3)' }}><Icon name={note?.tag ? DAY_NOTE_ICON[note.tag] : 'note'} /></span>
        <div className="grow">{note
          ? <><div className="tt">{note.tag ? t(DAY_NOTE_LABEL[note.tag]) : t('Day note')}</div>{note.text && <div className="ss" style={{ whiteSpace: 'pre-wrap' }}>{note.text}</div>}</>
          : <div className="tt">{t('Add a note for this day')}</div>}</div>
        <Icon name={note ? 'pencil' : 'plus'} className="chev" />
      </div>
    </div>}
    {/* Activities on this day (lib/activities.js): a run, a match. Logged by hand here too. */}
    {(acts.length > 0 || iso <= todayISO()) && <div className="day-note day-recov" style={{ marginBottom: 14 }}>
      {acts.map(a => <ActivityRow key={a.id} a={a} showDate={false} />)}
      {iso <= todayISO() && <div className="item act-row" {...tappable(() => { close(); activitySheet({ day: iso }) })}>
        <span className="lrow-i act-i" aria-hidden="true"><Icon name="figureRun" /></span>
        <div className="grow"><div className="tt">{t('Log an activity')}</div><div className="ss">{t('A run, a ride, a match')}</div></div>
        <Icon name="plus" className="chev" />
      </div>}
    </div>}
    {/* Recovery sessions on this day (lib/recovery-sessions.js), and a way to log one on a past day or today. */}
    {(recs.length > 0 || iso <= todayISO()) && <div className="day-note day-recov" style={{ marginBottom: 14 }}>
      {recs.map(r => <RecoveryRow key={r.id} r={r} showDate={false} />)}
      {iso <= todayISO() && <div className="item rec-row" {...tappable(() => { close(); recoverySheet({ day: iso }) })}>
        <span className="lrow-i rec-i" aria-hidden="true"><Icon name="recovery" /></span>
        <div className="grow"><div className="tt">{t('Log recovery')}</div><div className="ss">{t('Sauna, ice bath, massage, mobility')}</div></div>
        <Icon name="plus" className="chev" />
      </div>}
    </div>}
    {coach.length > 0 && <>
      <h4 className="sec" style={{ marginTop: 0 }}>{ownLoop ? t('Your loop') : t('Coach week')}</h4>
      <div className="list" style={{ marginBottom: 8 }}>{coach.map(r => row(r))}</div>
    </>}
    {/* The routines outside the loop (or the coach's week) under a heading of their own, not as
        if they were part of it. */}
    <RoutineGroups routines={st.routines.filter(r => !remaining.includes(r.id))} searchIn={st.routines} chosen={effIds} row={row}
      heading={coach.length > 0 && <h4 className="sec day-other-h">{t('Other routines')}</h4>} />
    <div className="list">
      <div className="item" {...tappable(() => set('rest'))}><span className="lrow-i" style={{ background: 'var(--surface-3)' }}><Icon name="moon" /></span><div className="grow"><div className="tt">{t('Rest / skip this day')}</div></div>{effIds.length === 0 && <Icon name="check" className="accent" />}</div>
      {hasOvr && <div className="item" {...tappable(() => set(''))}><span className="lrow-i" style={{ background: 'var(--surface-3)' }}><Icon name="reset" /></span><div className="grow"><div className="tt">{t('Back to weekly plan')}</div></div></div>}
    </div>
    <div style={{ height: 12 }} />
    <Button variant="primary" onClick={done}>{t('Done')}</Button>
  </>
}
export const dayOverrideSheet = iso => ui().openSheet(close => <DayOverride iso={iso} close={close} />)

// Why a day went without training (#261): one quick pick, a line of text, or both. Saving an
// empty note takes it away (a stamped clear, lib/day-notes.js withDayNote), and so does Remove.
function DayNote({ iso, close }) {
  const noteRef = useRef(null)
  const onNoteFocus = useSheetKeyboard(noteRef)
  const st = useStore(s => s.S)
  const had = dayNoteOf(st, iso)
  const [tag, setTag] = useState(had?.tag || null)
  const [text, setText] = useState(had?.text || '')
  const write = v => {
    update(s => { s.dayNotes = withDayNote(s.dayNotes, iso, v) })
    close()
  }
  const save = () => {
    const clean = text.trim().slice(0, NOTE_MAX)
    if (!tag && !clean && !had) { close(); return }
    write({ tag, text: clean })
    toast(tag || clean ? t('Noted. See you next session!') : t('Note removed'))
  }
  const remove = () => { write(null); toast(t('Note removed')) }
  return <>
    <h3>{fmtDate(iso, true)}</h3>
    <div className="muted small" style={{ marginBottom: 12 }}>{t('Life happens. Leave yourself a note, and the missed-day nudge lets this one go.')}</div>
    <div className="chips" style={{ margin: '0 0 12px' }}>
      {DAY_NOTE_TAGS.map(k => <button key={k} className={'chip nocap ichip' + (tag === k ? ' on' : '')} aria-pressed={tag === k}
        onClick={() => setTag(tag === k ? null : k)}><Icon name={DAY_NOTE_ICON[k]} />{t(DAY_NOTE_LABEL[k])}</button>)}
    </div>
    <textarea ref={noteRef} className="input" rows={3} maxLength={NOTE_MAX} value={text}
      placeholder={t('Anything else? (optional)')}
      onFocus={onNoteFocus} onChange={e => setText(e.target.value)} />
    <SaveFoot><Button variant="primary" onClick={save}>{t('Save')}</Button></SaveFoot>
    {had && <><div style={{ height: 10 }} /><Button variant="ghost" icon="trash" onClick={remove}>{t('Remove note')}</Button></>}
  </>
}
export const dayNoteSheet = iso => ui().openSheet(close => <DayNote iso={iso} close={close} />)

// Plan → Schedule → a weekday. One sheet for the whole day: tap routines to put them on it or
// take them off (two or more make a combined day, docs/dev/COMBINE_ROUTINES.md), in the order
// tapped, which is the order the session runs them; "Rest day" clears it. The sheet stays open
// for a second pick, so "Done" closes it. The weekday never stores [] (the key goes instead).
function DayAssign({ day, close }) {
  const st = useStore(s => s.S)
  const cur = [].concat(st.week[day] || [])
  const toggle = id => update(s => {
    const ids = [].concat(s.week[day] || [])
    const next = ids.includes(id) ? ids.filter(x => x !== id) : [...ids, id]
    if (next.length) s.week[day] = next; else delete s.week[day]
  })
  const rest = () => { update(s => { delete s.week[day] }); close() }
  return <>
    <h3 style={{ marginBottom: 2 }}>{t(DAYN[day])}</h3>
    <div className="muted small" style={{ marginBottom: 10 }}>{t('Pick one routine, or more to train them together.')}</div>
    <div className="list menu-list">
      <div className="item menu-item" {...tappable(rest)}><span className="lrow-i" style={{ background: 'var(--surface-3)' }}><Icon name="moon" /></span><div className="grow"><div className="tt">{t('Rest day')}</div></div><span className={'menu-on' + (!cur.length ? ' is-on' : '')}><Icon name="check" /></span></div>
    </div>
    <RoutineGroups routines={st.routines} chosen={cur} listClass="list menu-list" row={(r, folder) => {
      const on = cur.includes(r.id)
      return <div key={r.id} className="item menu-item" data-routine={r.id} aria-pressed={on} {...tappable(() => toggle(r.id))}>
        <span className="lrow-i"><Icon name={glyphOf(r.emoji)} /></span>
        <div className="grow"><div className="tt"><RoutineName r={r} /></div><div className="ss">{[exCount(r.ex.length), folder].filter(Boolean).join(' · ')}</div></div>
        <span className={'menu-on' + (on ? ' is-on' : '')}><Icon name="check" /></span>
      </div>
    }} />
    {/* Two or more on one day (#908): one combined session, or each its own session with its own
        Start on Home (a run in the morning, the ankle work at night). */}
    {cur.length > 1 && <div style={{ marginTop: 14 }}>
      <div className="small muted" style={{ marginBottom: 6 }}>{t('Train them')}</div>
      <Segmented value={st.weekApart?.[day] === true ? 'apart' : 'together'}
        onChange={v => update(s => { s.weekApart = withDayApart(s.weekApart, day, v === 'apart') })}
        options={[{ value: 'together', label: t('Together') }, { value: 'apart', label: t('Separately') }]} />
      <div className="small dim" style={{ marginTop: 6 }}>
        {st.weekApart?.[day] === true ? t('Each one is its own workout, with its own Start on Home.') : t('One workout, one after the other.')}
      </div>
    </div>}
    <div style={{ height: 12 }} />
    <Button variant="primary" onClick={close}>{t('Done')}</Button>
  </>
}
export const dayAssignSheet = day => ui().openSheet(close => <DayAssign day={day} close={close} />)

/* ============================ workout detail ============================ */
// Correcting when a saved session happened: typed in from another app, or logged on the wrong
// day. Only its place in history moves — the sets, the volume and the notes are the record, and
// the session keeps the length it had. The PR badges of the exercises it trained are worked out
// again, because "this was a record" is a claim about the sessions before it.
function WorkoutDateEdit({ w, onDone, close }) {
  const [date, setDate] = useState(w.d)
  const [time, setTime] = useState(startTimeOf(w))
  // Today where the workout was done: further east it can already be tomorrow's date here.
  const today = todayIn(w.tz), last = w.d > today ? w.d : today
  const save = () => {
    if (!date || date > last) { toast(t('Pick a day up to today')); return }
    // Nothing to do, and nothing to push: a no-op save and a workout deleted from another
    // sheet both just close.
    if (date === w.d && time === startTimeOf(w)) { close(); return }
    // The record as it is now, which is the one that moves: a sync may have changed it meanwhile.
    const current = (S().workouts || []).find(x => sameWorkout(x, w))
    if (!current) { close(); return }
    // It keeps its length, so the end it would have is what has to be in the past.
    if (endsInFuture(date, time, durationMinOf(current), Date.now(), current.tz)) { toast(t('That’s still in the future. Try an earlier start.')); return }
    update(s => {
      const next = moveWorkout(s.workouts, w, date, time, undefined, undefined, s.exGym)
      if (next) s.workouts = next
    })
    close()
    onDone && onDone()
    toast(t('Workout moved'))
  }
  return <>
    <h3>{t('Change date & time')}</h3>
    <div className="muted small" style={{ marginBottom: 12 }}>{t('The session keeps its length. Personal records are worked out again from the new order.')}</div>
    <Row icon="calendar" title={t('Date')}>
      <DateField compact value={date} max={last} onChange={setDate} label={t('Date')} /></Row>
    <Row icon="clock" title={t('Start time')}>
      <input type="time" className="timef" value={time} onChange={e => setTime(e.target.value)} /></Row>
    <div style={{ height: 18 }} />
    <Button variant="primary" onClick={save}>{t('Save')}</Button>
  </>
}
export const workoutDateSheet = (w, onDone) => ui().openSheet(close => <WorkoutDateEdit w={w} onDone={onDone} close={close} />)

// Correcting how long a saved session ran — mostly the workout nobody ended until they got home
// (Discord). The start stays, the end follows it; the sets, the order of history and the badges
// do not depend on the length and are left alone.
function WorkoutDurationEdit({ w, onDone, close }) {
  const [dur, setDur] = useState(durationMinOf(w))
  // A cleared field reads as 0, and saving that made the session one minute long without a word
  // (QA 1.3.9): it is refused with the reason under the field, and the saved length stays.
  const durInvalid = !(dur >= 1)
  const durTooLong = dur > MAX_DURATION_MIN
  const save = () => {
    if (durInvalid) { toast(t('Enter how long it took (at least 1 minute).')); return }
    if (durTooLong) { toast(t('That’s more than a day. Keep it to 24 hours or less.')); return }
    let changed = false
    update(s => {
      const next = setWorkoutDuration(s.workouts, w, dur)   // at least a minute, however the field was left
      if (next) { s.workouts = next; changed = true }
    })
    close()
    if (!changed) return
    onDone && onDone()
    toast(t('Duration changed'))
  }
  return <>
    <h3>{t('Change duration')}</h3>
    <div className="muted small" style={{ marginBottom: 12 }}>{t('Forgot to finish on time? Set how long the session really took. It keeps its start time and its sets.')}</div>
    {/* min 0, not 1: the stepper would put a cleared field back to 1 as it lost focus to Save. */}
    {/* No max either: one would cut a typo down to a day on blur and save that without a word. */}
    <Stepper label={t('Duration')} unit={t('min')} value={dur} step={5} min={0} decimal={false} clock invalid={durInvalid || durTooLong} onChange={v => setDur(Math.round(v))} />
    {durInvalid && <div className="small" style={{ color: 'var(--red)', marginTop: 6 }}>{t('Enter how long it took (at least 1 minute).')}</div>}
    {durTooLong && <div className="small" style={{ color: 'var(--red)', marginTop: 6 }}>{t('That’s more than a day. Keep it to 24 hours or less.')}</div>}
    <div style={{ height: 18 }} />
    <Button variant="primary" onClick={save}>{t('Save')}</Button>
  </>
}
export const workoutDurationSheet = (w, onDone) => ui().openSheet(close => <WorkoutDurationEdit w={w} onDone={onDone} close={close} />)

function WorkoutDetail({ w, close, again }) {
  const noteRef = useRef(null)
  const onNoteFocus = useSheetKeyboard(noteRef)
  const st = useStore(s => s.S)
  const update = useStore(s => s.update)
  // The session note is editable here rather than only at the finish sheet: what you want to
  // record about a session is often clearer once you have looked at what you actually did.
  const [note, setNote] = useState(w.note || '')
  // A note written here is an edit of the saved workout, stamped for the sync to keep it over an
  // older copy of the same workout (stampWorkout) — and only when it changed, since a stamp
  // outranks what another device wrote since.
  const saveNote = () => update(s => {
    const rec = s.workouts.find(x => sameWorkout(x, w))
    if (!rec) return
    const text = note.trim().slice(0, NOTE_MAX)
    // Not touched here: a note that came in meanwhile (another device, the watch) is not written over.
    if (text === initial.current) return
    initial.current = text
    if (text === (rec.note || '')) return
    if (text) rec.note = text; else delete rec.note
    stampWorkout(rec)
  })
  // onBlur alone loses the note: Escape, the Android back gesture and swipe-to-dismiss all
  // close the sheet without ever moving focus out of the textarea. Flush on unmount too. The
  // ref is what makes that work — a cleanup closes over the note from its own render, which
  // is the empty string this started with.
  const latest = useRef(note)
  latest.current = note
  const initial = useRef(w.note || '')
  useEffect(() => () => {
    const text = latest.current.trim().slice(0, NOTE_MAX)
    if (text === initial.current) return
    update(s => {
      const rec = s.workouts.find(x => sameWorkout(x, w))
      if (!rec || text === (rec.note || '')) return   // deleted from this very sheet, or already saved
      if (text) rec.note = text; else delete rec.note
      stampWorkout(rec)
    })
  }, [])
  const nameOf = e => (EXIDX[e.id] ? exerciseNameFor(EXIDX[e.id]) : (e.n || e.id))
  // The exercises with a record, the same ones the list of workouts counts (#2259).
  const recordIds = recordExercises(st, w)
  // How long each exercise took, from its ticks (lib/exercise-time.js); none for imported history.
  const times = entryTimes(w)
  // Tapping an exercise opens its history (Discord 'Improvement ideas'): from one session to the
  // curve it sits on, which is the question a past workout raises most often.
  // Each set as logged, with its arrow against the same set last time (#907, lib/set-trend.js):
  // last time as the log stood before this workout, so an old one is never held against a later.
  const trendsOn = setTrendOn(st)
  // A per-side hold is one row per side: it says which, as a per-side lift does ("L 15×8 · R 15×7").
  const sideOfHold = s => ((s.side === 'L' || s.side === 'R') && Number(s.sec) > 0 && !(Number(s.r) > 0) && !isSideSet(s) ? s.side : '')
  const detailSets = e => {
    const ve = viewEntry(st, e)
    const last = trendsOn ? lastTimeBefore(st, w, e) : null
    const trends = last ? setTrendsFor(ve, viewEntry(st, { ...last, id: e.id }), { formula: formulaOf(st), unit: exUnitOf(st, e.id), bands: bandsOf(st) }) : []
    // The same trophies the sets earned live (lib/set-records.js), against the workouts before this one.
    const recs = liveRecordsOn(st) ? savedEntryRecords(st, w, e, { as: entryDbLoad(e), formula: formulaOf(st) }) : []
    const unit = exUnitOf(st, e.id)
    const shown = ve.sets.map((s, j) => [s, j]).filter(([s]) => hasCompletedWork(s))
    if (!shown.length) return t('no sets')
    return shown.map(([s, j], k) => <Fragment key={j}>
      {k > 0 && '  ·  '}
      <span className="wd-set">{(sideOfHold(s) ? t(sideOfHold(s)) + ' ' : '') + setLabel(e.id, s, e.target, speedUnitOf(st)) + hrLabel(s)}{trends[j] && <span className={'settrend inline ' + (trends[j].dir > 0 ? 'up' : trends[j].dir < 0 ? 'down' : 'same')} role="img" aria-label={trendLabel(trends[j], unit)} title={trendLabel(trends[j], unit)}>{trendGlyph(trends[j])}</span>}{recs[j]?.length > 0 && <RecordBadge kinds={recs[j]} assisted={isAssisted(e.id)} />}{setNoteOf(s) && <Icon name="note" className="setnote-mark" role="img" aria-hidden="false" aria-label={t('Note: {0}', setNoteOf(s))} />}{setTagOf(s) && <span className="settag" role="img" style={{ '--tag': setTagOf(s).color }} aria-label={t('Colour tag: {0}', setTagName(setTagOf(s).id))}>{setTagOf(s).shape}</span>}</span>
    </Fragment>)
  }
  // Every set's note of an entry, numbered the way the workout numbers its rows (warm-ups apart).
  const setNotesOf = e => (e.sets || []).map((s, i) => ({ i, s })).filter(x => setNoteOf(x.s) && hasCompletedWork(x.s)).map(({ i, s }) => {
    const warm = isWarmupRow(s)
    const n = e.sets.slice(0, i + 1).filter(x => isWarmupRow(x) === warm).length
    return { i, label: warm ? t('Warm-up') + ' ' + n : t('Set {0}', s.side ? Math.ceil(n / 2) : n), note: setNoteOf(s) }
  })
  const entryRow = (e, i) => {
    const ex = EXIDX[e.id]
    // The row is not a button (card dismiss pass): the text opens the history, stretched over the row
    // (.tap-main), and the picture is its own button above it for the exercise's details.
    return <div key={i} className="row wd-ex tap-host" style={{ alignItems: 'flex-start' }}>
      {ex && <button type="button" className="wd-thumb" aria-label={nameIn(exerciseNameText(ex), t('Details'))} aria-haspopup="dialog" onClick={() => exerciseDetailSheet(ex)}><Thumb ex={ex} /></button>}
      <button type="button" className="grow item-open tap-main" aria-haspopup="dialog" onClick={() => exerciseHistorySheet(e.id)}><span className={`tt ${exerciseNameClass(ex)}`} style={{ fontWeight: 600 }}>{nameOf(e)} {recordIds.includes(e.id) && !entryExcluded(w, e) && <span className="pr"><Icon name="trophy" />PR</span>}</span>
        {/* An exercise in a unit of its own (#657) reads in it, and says which. */}
        <span className="ss">{detailSets(e)}{exUnitTag(st, e.id)}</span>
        {times[i] > 0 && <span className="small dim" style={{ marginTop: 3 }}>
          <Icon name="timer" style={{ fontSize: 'var(--fs-caption)', marginInlineEnd: 4, verticalAlign: '-1px' }} />{fmtDur(Math.max(times[i], 60000))}
        </span>}
        {e.note && <span className="small dim" style={{ marginTop: 3 }}>
          {e.notePin && <Icon name="pin" style={{ fontSize: 'var(--fs-caption)', marginInlineEnd: 4, verticalAlign: '-1px', color: 'var(--gold-ink)' }} />}<bdi>{e.note}</bdi>
        </span>}
        {/* Each set's own note (lib/set-notes.js), under the sets: "Set 2: grip slipped". */}
        {setNotesOf(e).map(n => <span key={n.i} className="small dim setnote-hist"><Icon name="note" />{n.label}: <bdi>{n.note}</bdi></span>)}</button>
      <Icon name="chevronRight" className="chev" style={{ alignSelf: 'center' }} />
    </div>
  }
  // Exercises done as a superset stay together under a "Superset" label and one bar, the way the
  // routine editor shows them (Discord: "supersets aren't shown at all"). Adjacent entries with
  // the same tag, as in the workout itself; a workout finished before the tag was kept has none.
  const entryRows = units => units.map(unit => {
    if (unit.length < 2) return entryRow(w.entries[unit[0]], unit[0])
    return <div key={'ss' + unit[0]} className="wd-ss">
      <div className="ss-label"><Icon name="link" />{t('Superset')}</div>
      {unit.map(i => entryRow(w.entries[i], i))}
    </div>
  })
  // Copied with the note as it stands in the box, which may not be saved yet.
  const copyAsText = async () => {
    const rec = { ...(st.workouts.find(x => sameWorkout(x, w)) || w), note: note.trim() }
    toast(await copyText(workoutText(rec, { unit: st.unit, nameOf, speedUnit: speedUnitOf(st), warmups: countsWarmups(st), state: st })) ? t('Copied') : t('Could not copy'))
  }
  // A Garmin .fit activity (#447) of the saved record, for Garmin Connect's Import Data.
  const exportFit = () => {
    const rec = st.workouts.find(x => sameWorkout(x, w)) || w
    let bytes
    try { bytes = workoutFit(rec, { unit: st.unit, version: __APP_VERSION__ }) }
    catch (e) { toast(t('Could not create the file')); return }
    saveFitFile(new Blob([bytes], { type: 'application/vnd.ant.fit' }), fitFileName(rec))
  }
  const saveAsPdf = () => {
    saveNote()
    const rec = { ...(st.workouts.find(x => sameWorkout(x, w)) || w), note: note.trim() }
    const user = useStore.getState().user
    const userId = user?.id ?? null
    const owner = user?.name || ''
    import('./lib/report-print.js').then(m => {
      if ((useStore.getState().user?.id ?? null) !== userId) return
      m.printWorkout(st, rec, { owner })
    }).catch(() => toast(t('Could not create the file')))
  }
  const shareAsImage = () => shareWorkoutSheet(st.workouts.find(x => sameWorkout(x, w)) || w)
  // A combined session's entries carry a `rid`; group them into per-routine sections in merge
  // order, with each section's supersets paired inside it (sessionSections, which "Copy as text"
  // reads the workout through too). A legacy single-routine workout (one routineIds, or no rid
  // anywhere) renders flat.
  // The note lives in a textarea that only writes on blur, and moving the workout re-keys a
  // legacy record — so whatever leaves this sheet flushes it first and stops the unmount hook
  // writing it a second time.
  const flushNote = () => {
    saveNote()
    initial.current = latest.current.trim().slice(0, NOTE_MAX)
  }
  const saveAsRoutine = () => confirmSheet({
    title: t('Save as routine?'),
    message: t('Create an independent routine from these exercise targets. Your workout history is kept.'),
    confirmText: t('Save'),
    onConfirm: () => {
      let id
      try { update(s => { id = saveSessionAsRoutine(s, w, w.name) }) }
      catch (e) { toast(t(e.message)); return }
      close()
      nav('/plan/r/' + id)
    }
  })
  // "Do the workout I just did": the session as a routine (the one Save as routine makes, never
  // saved here) behind a link (components/RoutineShare.jsx).
  const shareWithFriend = () => {
    let routine
    try { routine = routineFromSession(w, w.name, st.routines) } catch { toast(t('Nothing to share in this one.')); return }
    shareRoutineSheet(routine)
  }
  // Matched the way the edits above are, not by id: a workout from before ids has none, and
  // filtering on `x.id !== undefined` took every other one of them with it.
  const deleteWorkout = () => confirmSheet({ title: t('Delete workout?'), message: t('This removes it from your history for good.') + mediaGoesToo(S().workouts.find(x => sameWorkout(x, w))), confirmText: t('Delete'), danger: true, onConfirm: () => { update(s => { deleteSavedWorkout(s, s.workouts.find(x => sameWorkout(x, w))) }); close(); toast(t('Workout deleted')) } })
  // The once-in-a-while things, in one menu over this sheet: when it happened, keeping it as a
  // routine, getting it out of the app (on paper: the browser's print dialog or the phone's
  // print sheet; .fit for Garmin Connect), and Delete on its own at the end.
  const openOptions = () => {
    flushNote()
    menuSheet({
      title: w.name,
      sections: [
        { items: [
          { icon: 'calendar', label: t('Change date & time'), onClick: () => workoutDateSheet(w, close) },
          { icon: 'stopwatch', label: t('Change duration'), onClick: () => workoutDurationSheet(w, close) },
          { icon: 'plus', label: t('Save as routine'), onClick: saveAsRoutine },
        ] },
        { title: t('Share'), items: [
          { icon: 'person', label: t('Share with a friend'), sub: t('As a routine they can do too'), onClick: shareWithFriend },
          // A picture of the workout is a way to share it like the others, not Motivation's
          // (Discord): it stays with the module off, only its streak line goes (ShareWorkout).
          { icon: 'share', label: t('Share as image'), onClick: shareAsImage },
          { icon: 'copy', label: t('Copy as text'), onClick: copyAsText },
          { icon: 'note', label: t('Save as PDF'), onClick: saveAsPdf },
          { icon: 'download', label: t('Export as .fit file'), onClick: exportFit },
        ] },
        { items: [
          { icon: 'trash', label: t('Delete workout'), danger: true, onClick: deleteWorkout },
        ] },
      ],
    })
  }
  const groups = sessionSections(w.entries)
  const grouped = groups.length > 1 || (groups[0] && groups[0].rid && (w.routineIds || []).length > 1)
  const kcal = workoutKcal(st, w)
  return <>
    <h3>{w.name}</h3>
    {/* The estimated active energy (lib/active-energy.js, #1368): the number Apple Health and Health
        Connect get, marked as an estimate with ≈ since no watch measured it. The body weight it used
        follows in brackets unless it is the workout's own, which the line already shows. */}
    <div className="muted small" style={{ marginBottom: 12 }}>{[fmtDate(w.d, true), ...(workoutGymLabel(st, w) ? [workoutGymLabel(st, w)] : []), ...durPart(w.end - w.start), ...volPart(w, st), ...(w.bw ? [fmtWeight(w.bw, st.unit)] : []), ...(kcal ? [kcal.fromWorkout ? t('≈ {0} kcal', fmtNum(kcal.kcal)) : t('≈ {0} kcal ({1})', fmtNum(kcal.kcal), fmtWeight(kcal.weight, st.unit))] : [])].join(' · ')}</div>
    {/* Ended by itself (lib/forgotten-workout.js): said so, with Reopen for 24 hours. */}
    <AutoEndedNote w={w} close={close} />
    {/* Circuits, AMRAPs, EMOMs and intervals: the score and the round times (lib/circuit.js). */}
    <CircuitResults w={w} />
    {grouped ? groups.map(g => {
      const r = g.rid ? st.routines.find(x => x.id === g.rid) : null
      const items = g.items.map(i => w.entries[i])
      const setN = items.reduce((n, e) => n + e.sets.filter(s => s.done && !isWarmupRow(s)).length, 0)
      const vol = workoutVolume({ entries: items }, { warmups: countsWarmups(st), bands: bandCountOf(st) })
      return <div key={g.rid || '__none'}>
        <div className="row between" style={{ margin: '2px 0 8px', paddingBottom: 6, borderBottom: '1px solid var(--sep)' }}>
          <div className="row" style={{ gap: 7, fontWeight: 600 }}>
            {r && <Icon name={glyphOf(r.emoji)} />}{r ? r.name : t('Freestyle')}
          </div>
          <div className="small dim">{setCount(setN)}{vol > 0 && <> · {fmtVol(vol, st.unit)}</>}</div>
        </div>
        {entryRows(g.units)}
      </div>
    }) : entryRows(groups[0]?.units || [])}
    {/* Progress photos and form-check videos: added and removed right here, on the saved record. */}
    <WorkoutMediaSection w={w} />
    <div className="small muted" style={{ margin: '4px 0 6px' }}>{t('Session note')}</div>
    <textarea ref={noteRef} className="input" rows={2} maxLength={NOTE_MAX} value={note} data-tour="wd-note"
      placeholder={t('How the session went as a whole.')}
      onFocus={onNoteFocus} onChange={e => setNote(e.target.value)} onBlur={saveNote} />
    <div style={{ height: 14 }} />
    {st.active && <p className="small muted">{t('Finish the current workout first.')}</p>}
    {/* Opened from Home's today row once today is done (Discord): the routine again, as a second
        session, the way a tap on that row used to start it straight away. */}
    {again && !st.active && <><Button icon="play" onClick={() => { flushNote(); close(); again() }}>{t('Start another session')}</Button>
      <div style={{ height: 8 }} /></>}
    {/* The editor starts from the record as it is, so a note typed here goes in first — the same
        flush the date row does, and the unmount hook then has nothing left to write over it. */}
    <Button icon="pencil" data-tour="wd-edit" disabled={!!st.active} onClick={() => {
      flushNote()
      try { update(state => { editCompletedSession(state, w) }); closeThenNav(close, '/workout') }
      catch (error) { toast(t(error.message)) }
    }}>{t('Edit workout')}</Button>
    <div style={{ height: 8 }} />
    {/* The same exercises again, today, as a new session (#58): the rows read what was logged
        in this workout. The record itself stays as it is. */}
    <Button icon="reset" disabled={!!st.active} onClick={() => {
      flushNote()
      repeatWorkout(w, close)
    }}>{t('Repeat today')}</Button>
    <div style={{ height: 10 }} />
    {/* Everything else a past workout can do, once in a while each, behind one row (v1.4.4): it
        used to be eight more buttons down the sheet. */}
    <div className="list menu-list">
      <div className="item menu-item menu-more" data-tour="wd-options" aria-haspopup="dialog" {...tappable(openOptions)}>
        <span className="lrow-i"><Icon name="more" /></span>
        <div className="grow"><div className="tt">{t('Workout options')}</div>
          <div className="ss">{t('Date, duration, share, export, delete')}</div></div>
        <Icon name="chevronRight" className="menu-chev" />
      </div>
    </div>
  </>
}
// The workout as a picture (#453, redone in 1.4.5): "Share" on the finish summary and "Share as
// image" in a past workout's options open components/ShareWorkout.jsx: four templates, your own
// photo, a switch per element, story, 4:5 or square.
export const shareWorkoutSheet = w => ui().openSheet(close => <ShareWorkout w={w} close={close} />)
// The .fit file goes out the way a backup does: the share sheet in the phone app (Files, Drive,
// Garmin Connect itself), a download in the browser.
async function saveFitFile(blob, name) {
  if (MOBILE) { try { await shareExportBlob(blob, name) } catch (e) { /* share sheet dismissed */ } return }
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name; a.click(); URL.revokeObjectURL(a.href)
  toast(t('Saved. Garmin Connect can take it from here.'))
}
// The sentence a workout's Delete adds when its photos and videos go with it — every file the
// record lists, shown or not. Empty when it has none.
function mediaGoesToo(rec) {
  // Its sets' form videos too (lib/set-videos.js): they go with their sets.
  const n = workoutMediaOf(rec, Infinity).length + workoutSetVideos(rec).length
  return n ? ' ' + tn('Its photo or video is deleted with it.', 'Its {0} photos or videos are deleted with it.', n) : ''
}
// `again`, from Home's today row: a Start another session button that runs it after closing.
export const workoutDetailSheet = (w, { again } = {}) => ui().openSheet(close => <WorkoutDetail w={w} close={close} again={again} />)

/* ============================ calendar ============================ */
function Calendar({ start, close, help = false }) {
  const st = useStore(s => s.S)
  // The streak's week by week (components/StreakCalendar.jsx), with Motivation on and a workout
  // to count: a mark at the end of each row, the frozen weeks washed, one tapped week explained.
  const streakOn = isOn(st, 'motivation') && st.workouts.length > 0
  const weeks = useMemo(() => (streakOn ? streakWeeks(st) : null), [streakOn, st.workouts, st.weekStart, st.streakRule, st.recoverySessions, st.recoveryStreak, st.activities, st.activityStreak]) // eslint-disable-line react-hooks/exhaustive-deps
  // Days with a sauna, an ice bath, a massage (lib/recovery-sessions.js): a teal dot of their own.
  const recDays = useMemo(() => recoveryDays(st), [st.recoverySessions]) // eslint-disable-line react-hooks/exhaustive-deps
  // Days with a run or a match (lib/activities.js): a blue dot of their own.
  const actDays = useMemo(() => activityDays(st), [st.activities]) // eslint-disable-line react-hooks/exhaustive-deps
  const [selWk, setSelWkRaw] = useState(null)
  // A tapped missed planned day (its line in WeekNote); a week and a day are never both picked.
  const [selDay, setSelDay] = useState(null)
  const setSelWk = wk => { setSelDay(null); setSelWkRaw(wk) }
  // Dots, or each workout's name on its day (#1713): a choice of this device.
  const [names, setNames] = useState(calendarNames)
  const today = todayISO()
  // A day as 'YYYY-MM-DD' is read at local noon: new Date('2026-09-01') is UTC midnight, which is
  // still August west of UTC, so a tap on the 1st in Stats opened the month before (found by the
  // weekly run in America/Los_Angeles, .github/workflows/audit.yml).
  const [cur, setCur] = useState(() => { const d = start ? new Date(/^\d{4}-\d{2}-\d{2}$/.test(start) ? start + 'T12:00:00' : start) : new Date(); d.setDate(1); return d })
  const y = cur.getFullYear(), mo = cur.getMonth()
  const byDay = {}
  st.workouts.forEach(w => {
    const day = workoutDay(w)
    if (day) (byDay[day] = byDay[day] || []).push(w)
  })
  // Which column the 1st sits in, and therefore how many blanks come before it.
  const ws = weekStartOf(st)
  const startOffset = weekDayOffset(new Date(y, mo, 1).getDay(), ws)
  const daysIn = new Date(y, mo + 1, 0).getDate()
  const monthWs = st.workouts.filter(w => workoutDay(w)?.startsWith(y + '-' + String(mo + 1).padStart(2, '0')))
  const monthVol = monthWs.reduce((a, w) => a + sessionVolume(w, st), 0)
  const monthMs = monthWs.reduce((a, w) => a + Math.max(0, (w.end || w.start) - w.start), 0)
  const [grid, room] = useDayRoom(names, y + '-' + mo)
  const cells = []
  for (let i = 0; i < startOffset; i++) cells.push(<div key={'e' + i} />)
  for (let d = 1; d <= daysIn; d++) {
    const iso = y + '-' + String(mo + 1).padStart(2, '0') + '-' + String(d).padStart(2, '0')
    // A fulfilled pin (a coach session pinned here and since done) reads as no override, as it does everywhere else.
    const ws = byDay[iso], planned = effectiveRoutineIds(st, iso).length > 0, ovr = dayOverridden(st, iso, todayISO())
    // A day off with a note on it (#261) shows the note's dot instead of the plan's, and its
    // note as the tooltip; tapping it opens the day sheet, where the note is.
    const note = !ws && dayNoteOf(st, iso)
    // A planned day gone by without a workout is missed, not still planned (Discord 11-04: it
    // looked like a day still to come). Only the week counts for the streak; the day says so.
    const missed = !ws && !note && planned && iso < today
    // A trained day that was moved keeps a hint of the orange (index.css .cal-d i.moved).
    const moved = !!ws && ovr && st.dayPlan[iso] !== 'rest'
    const rec = !ws && recDays.has(iso)
    const act = !ws && actDays.has(iso)
    const dotCls = ws ? (moved ? 'done moved' : 'done') : note ? 'noted' : act ? 'sport' : rec ? 'recov' : missed ? 'miss' : ovr && planned ? 'ovr' : planned ? 'plan' : ''
    const wkOf = weeks ? weekKey(iso, weekStartOf(st)) : null
    const frozenDay = !!wkOf && weeks.log.get(wkOf)?.s === 'frozen'
    const excusedDay = !!wkOf && weeks.log.get(wkOf)?.s === 'excused'
    cells.push(<button key={d} className={'cal-d' + (ws ? ' has' : '') + (note ? ' noted' : '') + (missed ? ' missed' : '') + (selDay === iso ? ' sel-day' : '') + (frozenDay ? ' wk-frozen' : '') + (excusedDay ? ' wk-excused' : '') + (iso === today ? ' today' : '')}
      title={note ? dayNoteLine(note, t) : ws && names ? dayWorkoutsLabel(iso, ws, st) : undefined} aria-pressed={missed && weeks ? selDay === iso : undefined}
      aria-label={missed ? fmtDate(iso, true) + ': ' + t('Missed plan') : ws && names ? dayWorkoutsLabel(iso, ws, st) : undefined} onClick={() => {
      // With the streak shown, a missed planned day first says what it meant; its line has the way in.
      if (missed && weeks) { setSelWkRaw(null); setSelDay(selDay === iso ? null : iso); return }
      if (!ws) { close(); dayOverrideSheet(iso); return }
      if (ws.length === 1) { close(); workoutDetailSheet(ws[0]); return }
      close(); ui().openSheet(c2 => <><h3>{fmtDate(iso, true)}</h3><div className="list">{ws.map(w => <WorkoutRow key={w.id} w={w} onClick={() => { c2(); workoutDetailSheet(w) }} />)}</div></>)
    }}><span>{d}</span>{ws && names && <DayNames ws={ws} {...room} />}{(!ws || !names || moved) && <i className={dotCls} />}</button>)
    // The week's mark closes its row (the last row too, short as it may be: it sits in column 8).
    if (weeks && ((startOffset + d) % 7 === 0 || d === daysIn)) {
      cells.push(<WeekMark key={'w' + wkOf} wk={wkOf} entry={weeks.log.get(wkOf)} selected={selWk === wkOf} onSelect={setSelWk} />)
    }
  }
  return <>
    {weeks && <StreakSummary info={weeks.info} help={help} />}
    <div className="row between" style={{ marginBottom: 2 }}>
      <button className="iconbtn" onClick={() => setCur(new Date(y, mo - 1, 1))} aria-label={t('Previous month')}><Icon name="chevronLeft" /></button>
      <h3 style={{ margin: 0 }}>{monthLong(mo)} {y}</h3>
      <button className="iconbtn" onClick={() => setCur(new Date(y, mo + 1, 1))} aria-label={t('Next month')}><Icon name="chevronRight" /></button>
    </div>
    <div className="small muted" style={{ textAlign: 'center' }}>{monthWs.length ? `${tn('{0} workout', '{0} workouts', monthWs.length)} · ${fmtDur(monthMs)} · ${fmtVol(monthVol, st.unit)}` : t('No workouts this month')}</div>
    {st.workouts.length > 0 && <Segmented className="cal-style" value={names ? 'names' : 'dots'} onChange={v => { setCalendarNames(v === 'names'); setNames(v === 'names') }}
      options={[{ value: 'dots', label: t('Dots') }, { value: 'names', label: t('Names') }]} />}
    <div ref={grid} className={'cal-grid' + (weeks ? ' with-wk' : '') + (names ? ' names' : '')}>{weekOrder(ws).map(d => <div key={d} className="cal-h">{dayHead(d)}</div>)}{weeks && <div className="cal-h" aria-hidden="true" />}{cells}</div>
    <div className="cal-legend">
      <span><i style={{ background: 'var(--acc)' }} />{t('Trained')}</span>
      <span><i style={{ background: 'var(--label-3)' }} />{t('Planned')}</span>
      <span><i style={{ background: 'var(--orange)' }} />{t('Rescheduled')}</span>
      <span><i className="miss" />{t('Missed plan')}</span>
      {Object.keys(st.dayNotes || {}).some(k => k.startsWith(y + '-' + String(mo + 1).padStart(2, '0')) && dayNoteOf(st, k)) &&
        <span><i style={{ background: 'var(--indigo)' }} />{t('Day note')}</span>}
      {[...recDays].some(k => k.startsWith(y + '-' + String(mo + 1).padStart(2, '0'))) &&
        <span><i style={{ background: 'var(--teal)' }} />{t('Recovery')}</span>}
      {[...actDays].some(k => k.startsWith(y + '-' + String(mo + 1).padStart(2, '0'))) &&
        <span><i style={{ background: 'var(--blue)' }} />{t('Sport')}</span>}
    </div>
    {weeks && <><StreakLegend /><WeekNote wk={selWk} day={selDay}
      entry={selDay ? weeks.log.get(weekKey(selDay, weekStartOf(st))) : selWk ? weeks.log.get(selWk) : null}
      onOpenDay={iso => { close(); dayOverrideSheet(iso) }} /></>}
    <div className="small dim" style={{ textAlign: 'center', marginTop: 10 }}>{t('Tap a trained day for details · tap any other day to plan a session')}</div>
  </>
}
// `help` opens the streak's how-to even after "Got it" (Stats → the streak card's link).
export const calendarSheet = (start, { help = false } = {}) => ui().openSheet(close => <Calendar start={start} close={close} help={help} />)

// The weight moved, for a line that joins its parts: a run or a plank session has none, and "0 kg" is
// no news.
const volPart = (w, st) => { const v = sessionVolume(w, st); return v > 0 ? [fmtVol(v, st.unit)] : [] }

/* shared small workout row (used in lists) */
export function WorkoutRow({ w, onClick, tour }) {
  const st = useStore(s => s.S)
  const glyph = glyphOf((st.routines.find(r => r.id === w.routineId) || {}).emoji)
  const mediaN = workoutMediaCount(w)
  // The gym it was done at, with two gyms or more (#1097): the same house as the workout's gym chip.
  const gym = workoutGymLabel(st, w)
  // Every exercise with a record, as the workout itself marks them (#2259).
  const prs = recordExercises(st, w).length
  return <div className={'item' + (mediaN > 0 || prs > 0 ? ' wrow-tagged' : '')} data-tour={tour} {...tappable(onClick)}>
    <span className="lrow-i" style={{ width: 34, height: 34, borderRadius: 8, fontSize: 19 }}><Icon name={glyph} /></span>
    <div className="grow"><div className="tt">{w.name}</div>
      <div className="ss">{[fmtDate(w.d, true), ...durPart(w.end - w.start), tn('{0} set', '{0} sets', setsDone(w)), ...volPart(w, st)].join(' · ')}</div>
      {gym && <div className="ss wrow-gym"><Icon name="house" />{gym}</div>}</div>
    {(mediaN > 0 || prs > 0) && <span className="wrow-tags">{mediaN > 0 && <span className="wrow-media" title={tn('{0} photo or video', '{0} photos or videos', mediaN)} aria-label={tn('{0} photo or video', '{0} photos or videos', mediaN)}><Icon name="image" />{mediaN}</span>}
      {prs > 0 && <span className="pr"><Icon name="trophy" />{tn('{0} PR', '{0} PRs', prs)}</span>}</span>}
    <Icon name="chevronRight" className="chev" />
  </div>
}

/* a day off with a note (#261), as History lists it between the workouts */
export function DayNoteRow({ iso, note }) {
  return <div className="item day-note-row" {...tappable(() => dayNoteSheet(iso))}>
    <span className="lrow-i" style={{ width: 34, height: 34, borderRadius: 8, fontSize: 19, background: 'var(--surface-3)' }}><Icon name={note.tag ? DAY_NOTE_ICON[note.tag] : 'note'} /></span>
    <div className="grow"><div className="tt">{note.tag ? t(DAY_NOTE_LABEL[note.tag]) : t('Day note')}</div>
      <div className="ss">{[fmtDate(iso, true), note.text && isoRun(note.text)].filter(Boolean).join(' · ')}</div></div>
    <Icon name="chevronRight" className="chev" />
  </div>
}

/* ============================ workout lifecycle ============================ */
// `routineIds` accepts `string | string[] | null` — `[r.id]` for one routine,
// `effectiveRoutineIds(...)` for today's planned session, `[]` / null for explicit freestyle.
// `opts.lead`: exercises a last session did not get to (lib/leftovers.js, #985), done first.
// `opts.gymAsked`: the gym was picked already (components/AskGym.jsx, #2014).
export function startFlow(routineIds, opts = {}) {
  if (!opts.gymAsked && askGymFirst(() => startFlow(routineIds, { ...opts, gymAsked: true }))) return
  // The daily-form check-in comes first (v1.4.5, lib/daily-form.js): only when switched on
  // (Settings → Workout), never with the Health module off, once a day.
  if (!opts.checked && checkinMode(S(), todayISO())) { dailyCheckinSheet(routineIds, opts); return }
  weighInFirst(bw => beginWorkout(routineIds, bw, opts), { gymAsked: opts.gymAsked === true })
}
// The weigh-in before a workout, for every way one starts: asked once a day. `go` gets the body
// weight, or null. Off (Settings → Workout, issue #137, or the Body module) it is null at once,
// same as "Start without weighing in"; with a reading for today already, that one is used.
// `close`: the sheet the start came from, closed before the weigh-in opens (else `go` closes it).
function weighInFirst(go, { gymAsked = false, close } = {}) {
  const st = S()
  if (st.weighIn === false || !isOn(st, 'body')) { go(null); return }
  const today = weightOn(st, todayISO())
  if (today) { go(today); return }
  if (close) close()
  bwSheet({ required: true, gymAsked, onDone: go })
}
function dailyCheckinSheet(routineIds, opts) {
  const st = S()
  const today = todayISO()
  // Which ways of going lighter this session can take, worked out on the entries it will start with.
  const preview = { entries: buildCombinedEntries(st, routineIds, { day: today }).entries }
  const lighter = LIGHTER_KINDS.filter(k => canGoLighter(preview, k))
  // Last night's sleep from the phone's health store, when its vitals are read (lib/vitals.js) and
  // this build may read them at all (lib/health-caps.ts: not the Play build).
  const sleep = MOBILE ? Promise.all([loadHealth(), nativePlatform(), healthCaps()])
    .then(([h, platform, caps]) => (h?.readVitals && vitalsReadable(caps) ? { hours: sleepHoursOn(h.vitals, today), platform } : null)).catch(() => null) : null
  const go = more => startFlow(routineIds, { ...opts, checked: true, ...more })
  ui().openSheet(close => <DailyCheckin lighter={lighter} sleep={sleep}
    onDone={({ form, lighter: kind }) => {
      close()
      if (readForm(form)) update(s => { s.dayForm = withForm(s.dayForm, today, { ...form, lighter: kind }) })
      go(kind ? { lighter: kind } : {})
    }}
    onSkip={() => { close(); go({}) }} />)
}
// `opts` from the Apple Watch (lib/watch-sync.js): a session started there keeps the watch's id,
// so the sets ticked on it find it, and its start time, however late the phone hears of it.
export function beginWorkout(routineIds, bw, { id = null, start = null, lead = null, lighter = null, gymAsked = false } = {}) {
  const st = S()
  // A start from the preview, the check-in or the weigh-in can land after another one began (the
  // watch, a second tap): resume that one, never replace it. A watch start carries its own id.
  if (st.active && !id) { navToWorkout(); return }
  // "Full Body loaded · Undo" from a moment ago would lie over the first set, and would take away the
  // plan being trained. A watch start (`id`) leaves the phone's screen alone.
  if (!id) useUI.getState().dismissToast()
  const startAt = Number.isFinite(start) && start > 0 ? start : Date.now()
  const day = id && start ? isoOf(new Date(startAt)) : todayISO()
  // A routine edited for this date only (lib/day-edit.ts) starts as edited.
  const built = buildCombinedEntries(st, routineIds, { day })
  const { routineIds: rids, routines } = built
  // The leftovers keep their own routine's `rid`, so the history reads them back per routine;
  // the session stays today's (routineIds), so the plan and the queue count today only.
  const first = leadEntries(st, lead)
  const entries = first.length ? [...first, ...built.entries] : built.entries
  update(s => {
    s.active = {
      id: id || uid(), d: day, start: startAt, tz: deviceZone(),
      // A session tracks its routines as a list; per-entry `rid` carries which one each
      // exercise came from. No top-level `excludeFromProgression` — per-entry `noProg` does it.
      routineIds: rids,
      name: routines.length ? deriveSessionName(routines.map(r => r.name)) : first.length ? deriveSessionName(lead.routines.map(r => r.name)) : t('Freestyle'),
      bw: bw || null, cur: 0, entries,
      // Snapshot the layout at start so the header ⋮ can change it for this session only —
      // changing the saved default (Settings → Workout view) mid-session leaves it alone.
      workoutView: st.workoutView || 'cards',
    }
  })
  // "Go lighter" from the check-in (lib/daily-form.js): today's numbers only, said so.
  if (lighter) {
    let n = 0
    update(s => { n = goLighter(s, lighter) })
    if (n) toast(lighter === 'load' ? t('Lighter day: 10% off the weights. Progression sits this one out.') : t('Lighter day: one set fewer per exercise. Progression sits this one out.'))
  }
  useUI.getState().stopRest()
  navToWorkout()
  // Started inside a gym reminder place linked to an equipment profile: that gym's (#808), unless
  // you just said where you are.
  if (!gymAsked) autoGymHere()
  // Today's rows from a coach or planner that did not fit this routine (#972): said, not applied.
  const refused = refusalsFor(st, routines, todayISO(), { modeOf, isPerSide })
  if (refused.length) toast(t('Today’s planned rows for {0} didn’t fit, so the routine’s own are up: {1}', refused[0].routine, refused[0].errors[0]))
}

// "Repeat today" (#58): a saved workout's exercises as a new freestyle session dated today, each
// seeded from what that workout logged (lib/session-repeat.js). The weigh-in asks first, the
// way starting any workout does.
export function repeatWorkout(w, close, { gymAsked = false } = {}) {
  const st = S()
  if (st.active) { toast(t('Finish the current workout first.')); return }
  const { entries, skipped } = repeatSessionEntries(st, w)
  if (!entries.length) { toast(t('Nothing to repeat. Its exercises no longer exist.')); return }
  if (!gymAsked && askGymFirst(() => repeatWorkout(w, null, { gymAsked: true }), close)) return
  const go = bw => {
    if (S().active) { toast(t('Finish the current workout first.')); return }
    update(s => {
      s.active = {
        id: uid(), d: todayISO(), start: Date.now(), tz: deviceZone(), routineIds: [],
        name: w.name || t('Freestyle'), bw: bw || null, cur: 0, entries,
        workoutView: s.workoutView || 'cards',
      }
    })
    useUI.getState().stopRest()
    if (close) closeThenNav(close, '/workout'); else navToWorkout()
    if (!gymAsked) autoGymHere()
    if (skipped) toast(tn('{0} exercise no longer exists and was left out.', '{0} exercises no longer exist and were left out.', skipped))
  }
  weighInFirst(go, { gymAsked, close })
}

// A built session (components/SessionBuilder.jsx, lib/session-builder.js) as a freestyle workout
// dated today: each exercise built the way one added to a running session is (buildSessionEntry),
// so it opens at last time's numbers, or the pick's own sets and reps for an exercise new to you.
export function startBuiltSession(cfgs, name, close, { gymAsked = false } = {}) {
  const st = S()
  if (st.active) { toast(t('Finish the current workout first.')); return }
  if (!gymAsked && askGymFirst(() => startBuiltSession(cfgs, name, null, { gymAsked: true }), close)) return
  const go = bw => {
    if (S().active) { toast(t('Finish the current workout first.')); return }
    const now = S()
    const entries = cfgs.map(c => ({ id: c.id, ...buildSessionEntry(now, c.id, c, null, null, { onPlates: true }) }))
    update(s => {
      s.active = {
        id: uid(), d: todayISO(), start: Date.now(), tz: deviceZone(), routineIds: [],
        name: name || t('Freestyle'), bw: bw || null, cur: 0, entries,
        workoutView: s.workoutView || 'cards',
      }
    })
    useUI.getState().stopRest()
    if (close) closeThenNav(close, '/workout'); else navToWorkout()
    if (!gymAsked) autoGymHere()
  }
  weighInFirst(go, { gymAsked, close })
}

/* ============================ log a past workout ============================ */
// The same screen as a live session, pointed at another day. `backfill` on the active
// session is what tells the workout screen to drop the clock and the rest timers, and tells
// the finish path to file the workout where its date belongs instead of at the end.
// `initial` is a missed day of the plan (#284): its date, and the routines planned for it. A
// combined day is offered as the one session it plans, next to each routine on its own.
const PLANNED_DAY = '__planned-day'
function LogPastWorkout({ initial, close }) {
  useEffect(() => { TypedWorkout.load().catch(() => {}) }, [])   // for "Type it out instead" below
  const st = useStore(s => s.S)
  const yesterday = new Date(); yesterday.setDate(yesterday.getDate() - 1)
  const planned = [].concat(initial?.routineIds || []).map(id => st.routines.find(r => r.id === id)).filter(Boolean)
  const [date, setDate] = useState(initial?.iso || isoOf(yesterday))
  const [routineId, setRoutineId] = useState(planned.length > 1 ? PLANNED_DAY : planned[0]?.id || '')
  const routineIds = routineId === PLANNED_DAY ? planned.map(r => r.id) : routineId ? [routineId] : []
  // When you usually train and for how long, from your last timed workouts (lib/session-length.ts):
  // the chosen routine's own where it has some. What you set yourself stays when the routine changes.
  const usual = useMemo(() => usualSlot(st, routineIds), [st.workouts, routineId]) // eslint-disable-line react-hooks/exhaustive-deps
  const [ownTime, setTime] = useState(null)
  const [ownDur, setDur] = useState(null)
  const time = ownTime ?? usual?.time ?? '18:00'
  const dur = ownDur ?? usual?.min ?? 60
  const today = todayISO()
  const plannedName = planned.length > 1 ? deriveSessionName(planned.map(r => r.name)) : ''
  const routineName = routineId === PLANNED_DAY ? plannedName : st.routines.find(r => r.id === routineId)?.name || t('Freestyle')

  const go = replaceId => {
    close()
    beginBackfill({ iso: date, time, durationMin: Math.max(1, dur), routineIds, replaceId })
  }
  const submit = () => {
    if (!date || date > today) { toast(t('Pick a day up to today')); return }
    if (!(dur >= 1)) { toast(t('Enter how long it took (at least 1 minute).')); return }
    if (dur > MAX_DURATION_MIN) { toast(t('That’s more than a day. Keep it to 24 hours or less.')); return }
    if (endsInFuture(date, time, dur)) { toast(t('That’s still in the future. Try an earlier start.')); return }
    const existing = workoutsOn(st, date)
    if (!existing.length) { go(null); return }
    ui().openSheet(c => <SameDayChoice iso={date} existing={existing} close={c}
      onReplace={id => { c(); go(id) }} onAdd={() => { c(); go(null) }} />, { kind: 'center' })
  }

  return <>
    <h3>{t('Log a past workout')}</h3>
    <div className="muted small" style={{ marginBottom: 12 }}>{t('Logged on the usual workout screen, without timers.')}</div>
    <Row icon="calendar" title={t('Date')}>
      <DateField compact value={date} max={today} onChange={setDate} label={t('Date')} /></Row>
    <Row icon="clock" title={t('Start time')}>
      <input type="time" className="timef" value={time} onChange={e => setTime(e.target.value)} /></Row>
    <Stepper label={t('Duration')} unit={t('min')} value={dur} step={5} min={0} decimal={false} clock invalid={!(dur >= 1) || dur > MAX_DURATION_MIN} onChange={v => setDur(Math.round(v))} />
    {!(dur >= 1) && <div className="small" style={{ color: 'var(--red)', marginTop: 6 }}>{t('Enter how long it took (at least 1 minute).')}</div>}
    {dur > MAX_DURATION_MIN && <div className="small" style={{ color: 'var(--red)', marginTop: 6 }}>{t('That’s more than a day. Keep it to 24 hours or less.')}</div>}
    <div style={{ height: 8 }} />
    <Row icon="dumbbell" title={t('Routine')} value={routineName} accessory="chevron"
      onClick={() => ui().openSheet(c => <PastRoutinePick value={routineId} plannedName={plannedName} onPick={id => { c(); setRoutineId(id) }} />)} />
    <div style={{ height: 18 }} />
    <Button variant="primary" onClick={submit}>{t('Continue')}</Button>
    {/* The same day written out as text instead (components/TypedWorkoutSheet.jsx). */}
    <div style={{ height: 8 }} />
    <Button variant="ghost" icon="pencil" data-typed-open onClick={() => { close(); typedWorkoutSheet({ date, time, dur }) }}>{t('Type it out instead')}</Button>
  </>
}
// Which routine it was: the list every sheet offers routines in (components/RoutineGroups.jsx), with
// its folders, stars and search, after freestyle and the day's own plan.
function PastRoutinePick({ value, plannedName, onPick }) {
  const routines = useStore(s => s.S.routines)
  const row = (id, icon, title, subtitle) => <Row key={id} icon={icon} title={title} subtitle={subtitle}
    accessory={id === value ? 'check' : 'none'} onClick={() => onPick(id)} />
  return <>
    <h3>{t('Routine')}</h3>
    <div className="list menu-list" style={{ marginBottom: 14 }}>
      {plannedName && row(PLANNED_DAY, 'calendar', plannedName)}
      {row('', 'shuffle', t('Freestyle'))}
    </div>
    {routines.length > 0 && <RoutineGroups routines={routines} chosen={[value]} listClass="list menu-list"
      row={(r, folder) => row(r.id, glyphOf(r.emoji), <RoutineName r={r} />, [exCount((r.ex || []).length), folder].filter(Boolean).join(' · '))} />}
  </>
}
// Three ways out when the day already has a workout. Replacing with several on that day means
// picking which one; the rest of the day is left alone. A workout with photos or videos says
// they come along.
function SameDayChoice({ iso, existing, onReplace, onAdd, close }) {
  return <div style={{ textAlign: 'center', padding: '4px 0' }}>
    <h3 style={{ marginBottom: 8 }}>{fmtDate(iso, true)}</h3>
    <div className="muted" style={{ marginBottom: 18, lineHeight: 1.5 }}>{t('There is already a workout on that day.')}</div>
    {existing.map(w => {
      // Replacing re-logs the sets; the photos and videos move to the new record (completeBackfill).
      const n = workoutMediaOf(w, Infinity).length
      return <div key={w.id} style={{ marginBottom: 8 }}>
        <button className="btn danger" onClick={() => onReplace(w.id)}>{existing.length > 1 ? t('Replace') + ' · ' + w.name : t('Replace')}</button>
        {n > 0 && <div className="small dim samed-media" style={{ marginTop: 4 }}>{tn('Its photo or video moves to the new workout.', 'Its {0} photos or videos move to the new workout.', n)}</div>}
      </div>
    })}
    <button className="btn primary" onClick={onAdd}>{t('Add as second workout')}</button>
    <div style={{ height: 8 }} />
    <Button variant="ghost" className="dim" onClick={close}>{t('Cancel')}</Button>
  </div>
}
// History's button hands this its click event; only a day from the plan counts as `initial`.
export function logPastWorkoutSheet(initial) {
  if (S().active) { toast(t('Finish the current workout first.')); return }
  const from = typeof initial?.iso === 'string' ? initial : null
  ui().openSheet(close => <LogPastWorkout initial={from} close={close} />)
}
// The same sheet's "Type it out instead": one exercise per line, filed through lib/log-workout.js.
export function typedWorkoutSheet(initial) {
  if (S().active) { toast(t('Finish the current workout first.')); return }
  const pickExercise = (onPick, opts) => { const picker = exercisePicker(ex => { picker.close(); onPick(ex) }, opts) }
  ui().openSheet(close => <SheetErrorBoundary close={close}><TypedWorkout initial={initial} close={close} pickExercise={pickExercise} /></SheetErrorBoundary>)
}
// A backfilled session is built the way a live one is (buildCombinedEntries → buildPlannedEntry),
// so its entries carry the same stamps: the routine list, per-entry rid and the plan, no
// top-level routineId. One routine from the picker, or every routine of a missed combined day.
// Only from the history before that day (historyAsOf): a session logged later must not hand its
// progression back to the day it skipped.
function beginBackfill({ iso, time, durationMin, routineIds, replaceId }) {
  const st = S()
  const start = backfillStart(iso, time)
  const past = historyAsOf(st, { d: iso, start, replaceId })
  const { entries, routineIds: rids, routines } = buildCombinedEntries(past, routineIds || [], { day: iso })
  update(s => {
    s.active = {
      id: uid(), d: iso, start, tz: deviceZone(),
      routineIds: rids,
      name: routines.length ? deriveSessionName(routines.map(r => r.name)) : t('Freestyle'),
      bw: null, cur: 0, entries,
      backfill: { durationMin, replaceId: replaceId || null },
      // Same layout snapshot as a live session (see beginWorkout).
      workoutView: st.workoutView || 'cards',
    }
  })
  useUI.getState().stopRest()
  navToWorkout()
}

/* ============================ add a routine mid-session ============================ */
// The workout header ⋮ → Add routine. Single-pick: a routine already in the session, or one
// with no exercises, is shown disabled and tagged. Picking one appends its entries (each
// stamped with its `rid`), extends `s.active.routineIds`, and re-derives the session name.
// `s.active.cur` is left where it is — the appended block is reached by scrolling / Next.
// `stretch`: the stretch block (lib/stretch-routines.ts), the same append from the stretching
// routines only, so a workout ends with its holds.
function AddRoutineToSession({ close, stretch = false }) {
  const st = useStore(s => s.S)
  const active = st.active
  if (!active) return null
  const inSession = new Set([].concat(active.routineIds || []))
  const shown = stretch ? stretchBlockChoices(st.routines, active.routineIds) : st.routines
  const add = r => {
    // As edited for the session's day, when it was (lib/day-edit.ts), like every other start.
    const { entries } = buildCombinedEntries(sessionHistory(st), [r.id], { day: active.d })
    update(s => {
      if (!s.active) return
      // A session kept out of progression as a whole (the header ⋮) keeps the routine's
      // exercises out too, the same as an exercise added on its own.
      // With everything before it done, what was added is what comes next: a stretch block after the
      // last set opens on its first hold. Mid-workout you stay where you are.
      if (entries.length && s.active.entries.every(e => e.sets.length > 0 && e.sets.every(x => x.done))) s.active.cur = s.active.entries.length
      s.active.entries.push(...entries.map(e => joinSessionNoProg(s.active, e)))
      s.active.routineIds = [...[].concat(s.active.routineIds || []), r.id]
      if (!s.active.customName) {
        s.active.name = deriveSessionName(s.active.routineIds.map(id => s.routines.find(x => x.id === id)?.name).filter(Boolean))
      }
    })
    close()
    toast(t('{0} added ({1})', r.name, exCount(entries.length)))
  }
  return <>
    <h3>{stretch ? t('Add a stretch block') : t('Add routine')}</h3>
    {stretch && <p className="muted small">{t('Its holds go after your last exercise.')}</p>}
    <RoutineGroups routines={shown} row={(r, folder) => {
      const already = inSession.has(r.id)
      const count = (routineOnDay(st, r, active.d).ex || []).length
      const empty = !count
      const disabled = already || empty
      return <div key={r.id} className={'item' + (disabled ? ' disabled' : '')} aria-disabled={disabled || undefined}
        {...tappable(disabled ? null : () => add(r))}>
        <span className="lrow-i"><Icon name={glyphOf(r.emoji)} /></span>
        <div className="grow"><div className="tt"><RoutineName r={r} /></div><div className="ss">{[exCount(count), folder].filter(Boolean).join(' · ')}</div></div>
        {already ? <span className="tag">{capFirst(t('already added'))}</span> : empty ? <span className="tag">{capFirst(t('no exercises'))}</span> : <Icon name="chevronRight" className="chev" />}
      </div>
    }} />
  </>
}
export function addRoutineToSessionSheet() {
  if (!S().active) return
  ui().openSheet(close => <AddRoutineToSession close={close} />)
}
export function addStretchBlockSheet() {
  if (!canAddStretchBlock(S())) return
  ui().openSheet(close => <AddRoutineToSession close={close} stretch />)
}

/* ============================ exercise notes ============================
   Two notes, one sheet, because from the user's side it is one question — "what do I want to
   remember about this exercise?" — with two different lifetimes:

     · today's note belongs to this session and is stored on the workout entry. It is history:
       what happened, how it felt. The PIN is the user saying "this one is for next time", which
       only they can know at the moment of writing — see pinnedNoteFor.
     · the standing note belongs to the exercise itself and lives in S.exNotes. Seat height, pin
       position, a form cue. True every session, so it is shown every session and never expires.

   A routine's own `note` (a plan's instruction for this exercise) is edited in the config sheet
   and is deliberately not here: it belongs to the plan, not to the day or to the movement. */
function ExerciseNote({ entryIdx, close }) {
  const noteRef = useRef(null)
  const onNoteFocus = useSheetKeyboard(noteRef)
  const st = useStore(s => s.S)
  const update = useStore(s => s.update)
  const A = st.active
  const editing = !!A?.editingWorkoutId
  const entry = A ? A.entries[entryIdx] : null
  const ex = entry ? exOr(entry.id) : null
  const [note, setNote] = useState(entry?.note || '')
  const [pin, setPin] = useState(!!entry?.notePin)
  const [standing, setStanding] = useState(entry ? (st.exNotes?.[entry.id] || '') : '')
  // Only true at one gym ("seat 4" on that brand of machine): pinned at the active gym (lib/journal.js).
  const gym = !editing ? activeGym(st) : null
  const [atGym, setAtGym] = useState(gym && entry ? gymNoteText(st, gym.id, entry.id) : '')
  useEffect(() => { if (!entry) close() }, [!entry])
  if (!entry) return null

  const save = () => {
    const today = note.trim().slice(0, NOTE_MAX)
    const always = standing.trim().slice(0, NOTE_MAX)
    update(s => {
      const e = s.active?.entries?.[entryIdx]
      if (e) {
        if (today) { e.note = today; if (pin) e.notePin = true; else delete e.notePin }
        else { delete e.note; delete e.notePin }
      }
      if (!editing) {
        s.exNotes = s.exNotes || {}
        if (always) s.exNotes[entry.id] = always
        else delete s.exNotes[entry.id]
      }
      if (gym && atGym.trim() !== gymNoteText(st, gym.id, entry.id)) s.gymNotes = withGymNote(s.gymNotes, gym.id, entry.id, atGym)
    })
    close()
  }

  return <>
    <h3 className={exerciseNameClass(ex)}>{exerciseNameFor(ex)}</h3>
    <div className="small muted" style={{ marginBottom: 6 }}>{t('This session')}</div>
    <textarea ref={noteRef} className="input" rows={3} maxLength={NOTE_MAX} value={note}
      placeholder={t('How it went, what to change. Saved with today’s workout.')}
      onFocus={onNoteFocus} onChange={e => setNote(e.target.value)} />
    <div style={{ height: 10 }} />
    <div className="sect-b">
      <Row icon="pin" iconTint="var(--yellow)" title={t('Show this next time')}
        subtitle={t('Brings it up again the next time you train this exercise.')}>
        <Switch checked={pin} onChange={setPin} disabled={!note.trim()} />
      </Row>
    </div>
    {!editing && <>
      <div style={{ height: 18 }} />
      <div className="small muted" style={{ marginBottom: 6 }}>{t('Always for this exercise')}</div>
      <textarea className="input" rows={2} maxLength={NOTE_MAX} value={standing}
        placeholder={t('Seat height, pin position, a form cue. Shown every session.')}
        onChange={e => setStanding(e.target.value)} />
    </>}
    {gym && <>
      <div style={{ height: 18 }} />
      <div className="small muted" style={{ marginBottom: 6 }}><Icon name="mapPin" style={{ marginInlineEnd: 4, verticalAlign: '-2px' }} />{t('Only at {0}', gymLabel(gym))}</div>
      <textarea className="input" rows={2} maxLength={NOTE_MAX} value={atGym}
        placeholder={t('The machine here, the rack you like. Shown when you train at this gym.')}
        onChange={e => setAtGym(e.target.value)} />
    </>}
    <SaveFoot><Button variant="primary" onClick={save}>{t('Save')}</Button></SaveFoot>
  </>
}
export const exerciseNoteSheet = entryIdx => ui().openSheet(close => <ExerciseNote entryIdx={entryIdx} close={close} />)

// A note on one set (lib/set-notes.js): the set menu's Note, or a tap on the note under the row.
// Saved on the row, so it goes with the workout when it is finished, and with the set when the
// set is removed.
function SetNote({ entryIdx, setIdx, title, close }) {
  const noteRef = useRef(null)
  const onNoteFocus = useSheetKeyboard(noteRef)
  const row = useStore(s => s.S.active?.entries?.[entryIdx]?.sets?.[setIdx])
  const update = useStore(s => s.update)
  const [had] = useState(() => setNoteOf(row))
  const [note, setNote] = useState(had)

  useEffect(() => { if (!row) close() }, [!row])
  if (!row) return null

  const save = text => {
    update(s => {
      const rows = s.active?.entries?.[entryIdx]?.sets
      if (rows?.[setIdx]) rows[setIdx] = withSetNote(rows[setIdx], text)
    }, true)
    close()
  }

  return <>
    <h3>{title || t('Set note')}</h3>
    <textarea ref={noteRef} className="input" rows={2} maxLength={SET_NOTE_MAX} value={note}
      placeholder={t('Grip slipped, a little twinge, felt easy…')} aria-label={t('Set note')}
      onFocus={onNoteFocus} onChange={event => setNote(event.target.value)} />
    <SaveFoot><Button variant="primary" onClick={() => save(note)}>{t('Save')}</Button></SaveFoot>
    {had && <><div style={{ height: 8 }} /><Button variant="ghost" className="dim" icon="trash" onClick={() => save('')}>{t('Remove note')}</Button></>}
  </>
}

export const setNoteSheet = (entryIdx, setIdx, title) =>
  ui().openSheet(close => <SetNote entryIdx={entryIdx} setIdx={setIdx} title={title} close={close} />)

/* The session note: how the whole workout went, as opposed to how one exercise went. It lives
   on the active session, so buildCompletedWorkout carries it onto the finished workout and it
   shows up again in history — where it stays editable. Written here rather than only after the
   fact because "notes you can write during a workout" is the point; a note you can only add
   once the session is filed is a different, smaller feature. */
function SessionNote({ close }) {
  const noteRef = useRef(null)
  const onNoteFocus = useSheetKeyboard(noteRef)
  const st = useStore(s => s.S)
  const update = useStore(s => s.update)
  const A = st.active
  const [note, setNote] = useState(A?.note || '')
  useEffect(() => { if (!A) close() }, [!A])
  if (!A) return null

  const save = () => {
    const text = note.trim().slice(0, NOTE_MAX)
    update(s => { if (!s.active) return; if (text) s.active.note = text; else delete s.active.note })
    close()
  }

  return <>
    <h3>{t('Session note')}</h3>
    <textarea ref={noteRef} className="input" rows={4} maxLength={NOTE_MAX} value={note}
      placeholder={t('How the session went as a whole.')}
      onFocus={onNoteFocus} onChange={e => setNote(e.target.value)} />
    <SaveFoot><Button variant="primary" onClick={save}>{t('Save')}</Button></SaveFoot>
  </>
}
export const sessionNoteSheet = () => ui().openSheet(close => <SessionNote close={close} />)

function RenameWorkout({ close }) {
  const inputRef = useRef(null)
  const onFocus = useSheetKeyboard(inputRef)
  const st = useStore(s => s.S)
  const update = useStore(s => s.update)
  const A = st.active
  const [name, setName] = useState(A?.name || '')
  useEffect(() => { if (!A) close() }, [!A])
  if (!A) return null

  const trimmed = name.trim().slice(0, 60)
  const canSave = trimmed.length > 0

  const save = () => {
    if (!canSave) return
    update(s => {
      if (!s.active) return
      s.active.name = trimmed
      s.active.customName = true
    })
    close()
  }

  return <>
    <h3>{t('Rename workout')}</h3>
    <input ref={inputRef} className="input" type="text" autoFocus maxLength={60} value={name}
      placeholder={t('Workout title')}
      onFocus={onFocus} onChange={e => setName(e.target.value)}
      onKeyDown={e => { if (e.key === 'Enter' && canSave) save() }} />
    <SaveFoot><Button variant="primary" disabled={!canSave} onClick={save}>{t('Save')}</Button></SaveFoot>
  </>
}
export const renameWorkoutSheet = () => ui().openSheet(close => <RenameWorkout close={close} />)

// A superset's own name and rest between rounds (#292), from the routine editor.
// A group's settings: its name, and how it is done (lib/circuit.js). A superset at your own pace,
// or on the clock: a circuit, an AMRAP, an EMOM, intervals or the run/walk program. Each type shows
// only what it needs, so an EMOM asks for two numbers and nothing else.
const CIRCUIT_TYPES = ['superset', 'circuit', 'amrap', 'emom', 'intervals', 'runwalk']
const typeOf = c => (!c ? 'superset' : c.program === 'runwalk' ? 'runwalk' : c.mode)
function SupersetSettings({ meta, onSave, close, single = false }) {
  const inputRef = useRef(null)
  const onFocus = useSheetKeyboard(inputRef)
  const [name, setName] = useState(meta.name || '')
  const [rest, setRest] = useState(meta.rest || 0)
  // A short rest between the members inside a round (#1656), off by default. Only a superset
  // has one: a circuit has its own rest between stations.
  const [gap, setGap] = useState(meta.gap || 0)
  const [circuit, setCircuitCfg] = useState(cleanCircuit(meta.circuit))
  const type = typeOf(circuit)
  const patch = p => setCircuitCfg(c => cleanCircuit({ ...c, ...p }))
  const save = () => { onSave({ name: name.trim().slice(0, SG_NAME_MAX), rest, gap: type === 'superset' ? gap : 0, circuit }); close() }
  const pick = v => setCircuitCfg(v === 'superset' ? null : defaultCircuit(v))
  const typeName = v => (v === 'superset' ? t('Superset') : modeName(v === 'runwalk' ? { program: 'runwalk' } : { mode: v }))
  const timeRow = (icon, title, field, { min = 0, max = REST_MAX, off = null } = {}) => <Row icon={icon} iconTint="var(--orange)" title={title}
    value={fmtDuration(circuit[field], off ? { off } : {})} accessory="chevron"
    onClick={() => durationSheet({ title, value: circuit[field], min, max, off, onDone: v => patch({ [field]: v }) })} />
  const countRow = (icon, title, field, min, max) => <Row icon={icon} title={title}>
    <Stepper value={circuit[field]} min={min} max={max} decimal={false} ariaLabel={title} onChange={v => patch({ [field]: v })} />
  </Row>
  // A superset without a round rest of its own rests as long as its longest exercise rest. Said
  // under the title rather than beside it: as the value it left the title a word wide at 390,
  // "Rest after each round" on four lines (QA 1.4.7).
  const longest = rest > 0 || type !== 'superset' ? null : t('Longest exercise rest')
  const roundRest = <Row icon="timer" iconTint="var(--orange)" title={t('Rest after each round')} subtitle={longest}
    value={rest > 0 ? fmtRest(rest) : longest ? null : t('Off')} accessory="chevron"
    onClick={() => durationSheet({ title: t('Rest after each round'), value: rest, max: REST_MAX, off: type === 'superset' ? t('Longest exercise rest') : t('Off'),
      footer: type === 'superset' ? t('Without one, the superset rests as long as its longest exercise rest.') : null, onDone: setRest })} />
  return <>
    <h3>{type === 'superset' ? t('Superset') : typeName(type)}</h3>
    <input ref={inputRef} className="input" type="text" maxLength={SG_NAME_MAX} value={name}
      placeholder={t('Name, e.g. Arm finisher')} onFocus={onFocus} onChange={e => setName(e.target.value)}
      onKeyDown={e => { if (e.key === 'Enter') save() }} />
    <div style={{ height: 12 }} />
    <div className="list">
      <SelectRow icon="stopwatch" title={t('How it runs')} sheetTitle={t('How it runs')} value={type} onChange={pick}
        options={CIRCUIT_TYPES.filter(v => !(single && v === 'superset')).map(v => ({ value: v, label: typeName(v), subtitle: t(MODE_HINT[v]) }))} />
    </div>
    {circuit && <div className="small dim" style={{ margin: '6px 2px 0' }}>{t(MODE_HINT[type])}</div>}
    <div style={{ height: 12 }} />
    <div className="list">
      {type === 'superset' && <>
        <Row icon="timer" iconTint="var(--orange)" title={t('Rest between exercises')}
          value={gap > 0 ? fmtRest(gap) : t('Off')} accessory="chevron"
          onClick={() => durationSheet({ title: t('Rest between exercises'), value: gap, max: REST_MAX, off: t('Off'), onDone: setGap })} />
        {roundRest}
      </>}
      {type === 'circuit' && <>{countRow('repeat', t('Rounds'), 'rounds', 1, 50)}{timeRow('timer', t('Rest between stations'), 'gap', { max: 300, off: t('Off') })}{roundRest}</>}
      {type === 'amrap' && timeRow('stopwatch', t('Time cap'), 'cap', { min: 60, max: 3600 })}
      {type === 'emom' && <>{timeRow('stopwatch', t('A new interval every'), 'every', { min: 10, max: 600 })}{countRow('repeat', t('Intervals'), 'count', 1, 99)}</>}
      {type === 'intervals' && <>{timeRow('bolt', t('Work'), 'work', { min: 5, max: 3600 })}{timeRow('timer', t('Rest'), 'rest', { max: 600, off: t('Off') })}{countRow('repeat', t('Rounds'), 'rounds', 1, 50)}{roundRest}</>}
      {type === 'runwalk' && <>{countRow('figureRun', t('Level'), 'level', 1, RUNWALK.length)}
        <Row icon="info" title={t('Run {0}, walk {1}, {2} times', fmtDuration(circuit.work), fmtDuration(circuit.rest), circuit.rounds)} subtitle={t('After a {0} warm-up walk.', fmtDuration(RUNWALK_WARM))} /></>}
    </div>
    {circuit && <div className="small dim" style={{ margin: '6px 2px 0' }}>{t('Each exercise is a station. Its own reps and weight are what one round asks for.')}</div>}
    <div style={{ height: 18 }} />
    <Button variant="primary" onClick={save}>{t('Save')}</Button>
  </>
}
export const supersetSheet = (meta, onSave, opts = {}) => ui().openSheet(close => <SupersetSettings meta={meta} onSave={onSave} close={close} single={!!opts.single} />)

/* Drop-set drops and rest-pause bursts are edited inline on the set row itself (Workout.jsx) —
   no sheet, no timer. A planned exercise (see the "Intensifier" config below) arrives with them
   already computed via applyIntensifierPlan; an unplanned straight set can still grow one live
   by tapping "+ Drop"/"+ Burst", which appends with the same suggested-next-value math. */

// Shown when the last exercise's last set is checked — finish, or keep going.
function WorkoutComplete({ close }) {
  const stretch = canAddStretchBlock(S())
  return <div style={{ textAlign: 'center', padding: '8px 0' }}>
    <div style={{ fontSize: '2.75rem', display: 'flex', justifyContent: 'center', color: 'var(--acc-ink)' }}><Icon name="checkCircle" /></div>
    <h3 style={{ margin: '8px 0' }}>{t("That's the whole workout!")}</h3>
    <div className="muted small" style={{ marginBottom: 16 }}>{t('All exercises done. Nice work! Finish up, or add another one if you’ve got more in you.')}</div>
    <Button variant="primary" icon="flag" onClick={() => { close(); finishWorkout() }}>{t('Finish workout')}</Button>
    <div style={{ height: 8 }} />
    <Button onClick={() => { close(); useUI.getState().toast(t('Keep going: tap “+ Add exercise” below')) }}>{t('Continue workout')}</Button>
    {/* A stretching routine to end on (lib/stretch-routines.ts), when there is one to add. */}
    {stretch && <><div style={{ height: 8 }} /><Button icon="stretch" onClick={() => { close(); addStretchBlockSheet() }}>{t('Add a stretch block')}</Button></>}
  </div>
}
export const workoutCompleteSheet = () => ui().openSheet(close => <WorkoutComplete close={close} />, { kind: 'center' })

export function saveWorkoutEdits(onExit = () => nav('/history')) {
  // A save decision left open after the editor already closed (a second prompt from a route
  // exit that raced the first save) has nothing to save or delete: it only finishes leaving.
  if (!S().active?.editingWorkoutId) { onExit(); return }
  // An edit that unticked or removed every set would save a workout with nothing in it, which
  // the history would still list and count as a training day. Deleting it is what that edit
  // means; Keep editing goes back to the sets.
  if (editLeftEmpty(S().active)) {
    confirmSheet({
      title: t('Delete workout?'),
      message: t('No sets are left in this workout, so there is nothing to save. Delete it from your history?') + mediaGoesToo(editedRecord(S())),
      confirmText: t('Delete workout'), cancelText: t('Keep editing'), danger: true,
      onConfirm: () => {
        useStore.getState().deleteHistoryEdit()
        useUI.getState().stopRest()
        useUI.getState().stopWork()
        useStore.getState().autoBackupNow()
        toast(t('Workout deleted'))
        onExit()
      },
    })
    return
  }
  try {
    useStore.getState().saveHistoryEdit()
    useUI.getState().stopRest()
    useUI.getState().stopWork()
    useStore.getState().autoBackupNow()
    toast(t('Workout updated'))
    onExit()
  } catch (error) { toast(t(error.message)) }
}

// The one save prompt that may be open: { id, onExit }. Closing the editor and a route exit
// can both ask in the same moment (the X, then the route change its tap set off); a second
// prompt stacked under the first came back after Save changes and asked all over again
// (QA 10-06). The second ask now joins the open prompt and only says where to go after it.
let savePrompt = null
const promptOpen = () => !!savePrompt && useUI.getState().sheets.some(x => x.id === savePrompt.id)

export function exitWorkoutEdit(onExit = () => nav('/history')) {
  if (!S().active?.editingWorkoutId) { onExit(); return }
  if (promptOpen()) { savePrompt.onExit = onExit; return }
  const prompt = { id: null, onExit }
  const done = () => prompt.onExit()
  const leave = () => {
    // A stale prompt's Don't save must not throw away whatever is in S.active by now.
    if (!S().active?.editingWorkoutId) { done(); return }
    useStore.getState().discardHistoryEdit()
    useUI.getState().stopRest()
    useUI.getState().stopWork()
    done()
  }
  // Nothing to save: closing just closes, as it does for a workout only looked at.
  if (editChangesNothing(S())) { leave(); return }
  prompt.id = ui().openSheet(close => <>
    <h3>{t('Save workout changes?')}</h3>
    <p className="muted">{t('Save your edits to this workout, or keep the original record.')}</p>
    <Button variant="primary" onClick={() => { close(); saveWorkoutEdits(done) }}>{t('Save changes')}</Button>
    <div style={{ height: 8 }} />
    <Button onClick={() => { close(); leave() }}>{t("Don't save")}</Button>
    <div style={{ height: 8 }} />
    <Button variant="ghost" className="dim" onClick={close}>{t('Keep editing')}</Button>
  </>, { kind: 'center' })?.id
  savePrompt = prompt
}

// "60 kg × 5, 5, 4", or "60×5 · 62.5×5" when the weight changed between sets; a bodyweight lift
// without load is just its reps. A set taken to failure keeps its "F", as it does in the history,
// and a band set its colours, "12 × Red".
// In a right-to-left language every set is an isolate of its own, its numbers a left-to-right run
// inside it: a Hebrew "כ" (F) loose in the run of numbers turned the list round (QA 1.4.7).
// Elsewhere isoRun and ltrRun hand the text back as it is.
// A rest-pause set reads as its bursts, "60 kg × 8+4+2+1+1", and a drop set with its drops,
// "100 kg × 8 ↘ 80×6", the way the set labels write them (finish-compare.js `rt` and `drops`).
// Per-side sets say what one side did (#2065): "20 kg × 10, 10 · per side" while both sides were the
// same, else each side by itself, "L 20 kg × 10, 10  ·  R 20 kg × 9, 8", as per-side holds do.
export function setsLine(sets, unit) {
  const sided = sets.filter(s => s.sides)
  if (sided.length) {
    const even = sided.every(({ sides: { L, R } }) => L.done && R.done && JSON.stringify(L) === JSON.stringify(R))
    const plain = sets.filter(s => !s.sides)
    return [
      ...(plain.length ? [setsLine(plain, unit)] : []),
      ...(even ? [isoRun(setsLine(sided.map(s => s.sides.L), unit) + ' · ' + t('per side'))]
        : ['L', 'R'].map(k => [k, sided.map(s => s.sides[k]).filter(x => x.done)]).filter(g => g[1].length).map(([k, list]) => isoRun(t(k) + ' ' + setsLine(list, unit)))),
    ].join('  ·  ')
  }
  const ws = new Set(sets.map(s => s.w))
  const tail = s => (s.drops?.length ? s.drops.map(d => ' ↘ ' + (d.w > 0 ? fmtNum(d.w) + '×' : '') + d.r).join('') : '')
    + (s.bands?.length ? ' × ' + bandText(s.bands) : '') + (s.f ? ' ' + t('F') : '')
  const one = (s, nums) => (tail(s) ? isoRun(ltrRun(nums) + tail(s)) : isoRun(nums))
  const reps = s => s.rt || String(s.r)
  if (ws.size === 1) {
    const w0 = sets[0].w
    return isoRun((w0 > 0 ? fmtNum(w0) + ' ' + unit + ' × ' : '') + sets.map(s => one(s, reps(s))).join(', '))
  }
  return sets.map(s => one(s, (s.w > 0 ? fmtNum(s.w) + '×' : '') + reps(s))).join(' · ')
}
// The holds of a session the same way: "0:45, 0:45, 0:45", "10 kg × 1:00, 1:00" with weight added,
// and a per-side hold side by side, "L 0:30, 0:30  ·  R 0:30, 0:25". Each hold isolated as above.
export function holdsLine(sets, unit) {
  const time = (s, nums) => isoRun(s.f ? ltrRun(nums) + ' ' + t('F') : nums)
  const one = list => {
    if (new Set(list.map(s => s.w)).size === 1) return (list[0].w > 0 ? fmtNum(list[0].w) + ' ' + unit + ' × ' : '') + list.map(s => time(s, fmtSec(s.sec))).join(', ')
    return list.map(s => time(s, (s.w > 0 ? fmtNum(s.w) + '×' : '') + fmtSec(s.sec))).join(' · ')
  }
  const groups = [['', sets.filter(s => !s.side)], ['L', sets.filter(s => s.side === 'L')], ['R', sets.filter(s => s.side === 'R')]].filter(g => g[1].length)
  return groups.map(([k, list]) => isoRun(k ? t(k) + ' ' + isoRun(one(list)) : one(list))).join('  ·  ')
}
// What the next session opens at: "62.5 kg × 5", "3 × 8" when a set is added, "60 kg × 5 · 2 sets" in a
// deload week, "20 kg × 10 · per side", or both sides where they differ. `shown` turns a stored
// weight into the exercise's own unit.
export function nextLine(next, unit, shown = w => w) {
  const { L, R } = next.sides || {}
  const uneven = !!L && (L.r !== R.r || (next.w != null && L.w !== R.w))
  const inline = next.showSets && next.w == null && !uneven
  const one = (w, r) => (w != null ? fmtNum(shown(w)) + ' ' + unit : '') + (w != null && r != null ? ' × ' : '')
    + (r != null ? (inline ? next.sets + ' × ' : '') + r + (next.amrap ? '+' : '') : '') + (next.bands ? ' × ' + bandText(next.bands) : '')
  const side = (k, s) => isoRun(t(k) + ' ' + isoRun(one(next.w != null ? s.w : null, s.r)))
  return (uneven ? side('L', L) + '  ·  ' + side('R', R) : isoRun(one(next.w, L ? L.r : next.r)) + (L ? ' · ' + t('per side') : ''))
    + (next.showSets && !inline ? ' · ' + tn('{0} set', '{0} sets', next.sets) : '')
}
const TREND = { 1: ['arrowUp', 'var(--green)'], 0: ['minus', 'var(--text-2)'], [-1]: ['arrowDown', 'var(--orange)'] }
function LastAndNext({ st, w }) {
  const rows = finishCompare(st, w)
  if (!rows.length) return null
  const nextWord = { up: t('step up'), hold: t('same again'), down: t('lighter'), deload: t('deload'), shorter: t('shorter') }
  // One line for what was lifted and what was held: an exercise done both ways shows both.
  const line = (id, sets, holds) => [sets?.length ? setsLine(sets.map(x => viewRow(st, id, x)), exUnitOf(st, id)) : '', holds?.length ? holdsLine(holds.map(x => viewRow(st, id, x)), exUnitOf(st, id)) : ''].filter(Boolean).join('  ·  ')
  return <div style={{ textAlign: 'start', marginBottom: 14 }}>
    <h4 className="sec">{t('Last time and next time')}</h4>
    <div className="list">{rows.map(row => {
      const ex = EXIDX[row.id]
      const tr = row.trend == null ? null : TREND[row.trend]
      return <div key={row.id} className="item" style={{ display: 'block' }}>
        <div className="row between" style={{ gap: 8 }}>
          <span className={'tt ' + exerciseNameClass(ex)} style={{ fontWeight: 600 }}>{ex ? exerciseNameFor(ex) : row.id}</span>
          {tr ? <span style={{ color: tr[1], display: 'inline-flex' }} aria-label={row.trend > 0 ? t('Up on last time') : row.trend < 0 ? t('Down on last time') : t('Same as last time')}><Icon name={tr[0]} /></span>
            : !row.last && !row.lastHolds && <span className="tag nocap" style={{ flex: 'none', whiteSpace: 'nowrap' }}>{t('First time')}</span>}
        </div>
        <div className="small">{t('Today')}: {line(row.id, row.today, row.holds)}</div>
        {(row.last || row.lastHolds) && <div className="small dim">{t('Last time')}: {line(row.id, row.last, row.lastHolds)}</div>}
        {row.next && <div className="small accent">{t('Next time')}: {nextLine(row.next, exUnitOf(st, row.id), v => shownWeight(st, row.id, v))} · {nextWord[row.next.kind]}</div>}
        {row.nextHold && <div className="small accent">{t('Next time')}: {isoRun((row.nextHold.w != null ? fmtNum(shownWeight(st, row.id, row.nextHold.w)) + ' ' + exUnitOf(st, row.id) + ' × ' : '') + fmtSec(row.nextHold.sec))}{row.nextHold.side ? ' · ' + t('per side') : ''} · {nextWord[row.nextHold.kind]}</div>}
      </div>
    })}</div>
  </div>
}

// The cardio of the session, which "Last time and next time" leaves out: minutes, speed and the
// treadmill's incline as they were logged.
function CardioDone({ st, w }) {
  const rows = finishCardio(w)
  if (!rows.length) return null
  return <div style={{ textAlign: 'start', marginBottom: 14 }}>
    <h4 className="sec">{t('Cardio')}</h4>
    <div className="list">{rows.map((row, i) => {
      const ex = EXIDX[row.id]
      return <div key={i} className="item" style={{ display: 'block' }}>
        <span className={'tt ' + exerciseNameClass(ex)} style={{ fontWeight: 600 }}>{ex ? exerciseNameFor(ex) : row.id}</span>
        <div className="small">{row.sets.map(x => keepRun(setLabel(row.id, x, row.target, speedUnitOf(st))) + hrLabel(x)).join('  ·  ')}</div>
      </div>
    })}</div>
  </div>
}

// Exercises added during a routine's session, offered to that routine for next time (#592). One
// tap adds them with today's setup; leaving the summary without it changes nothing.
function KeepInRoutine({ additions }) {
  const [added, setAdded] = useState({})
  if (!additions?.length) return null
  const keep = a => {
    let n = 0
    update(s => { n = addToRoutine(s.routines.find(r => r.id === a.routineId), a.ex) })
    setAdded(x => ({ ...x, [a.routineId]: true }))
    if (n) ui().toast(t('Routine updated'))
  }
  return <div style={{ textAlign: 'start', marginBottom: 14 }} data-keep-in-routine>
    <h4 className="sec">{t('New in this workout')}</h4>
    {additions.map(a => <div key={a.routineId} style={{ marginBottom: 8 }}>
      <div className="small dim" style={{ marginBottom: 6 }}>{a.ex.map(cfg => EXIDX[cfg.id] ? exerciseNameText(EXIDX[cfg.id]) : cfg.id).join(', ')}</div>
      {added[a.routineId]
        ? <div className="small accent row" style={{ gap: 6 }}><Icon name="checkCircle" /><span>{t('Added to “{0}”', a.name)}</span></div>
        : <Button icon="plusCircle" onClick={() => keep(a)}>{tn('Add it to “{1}”', 'Add them to “{1}”', a.ex.length, a.name)}</Button>}
    </div>)}
  </div>
}

// "Update <routine>" (#1705): a workout started from a routine that ended up different from it
// offers the differences to that routine (lib/routine-update.ts). Every part but a rest is ticked
// and can be unticked; "Not now" or leaving the summary changes nothing, and the workout stays as logged.
const exNameOf = id => (EXIDX[id] ? exerciseNameText(EXIDX[id]) : id)
function routineChangeLine(st, c) {
  if (c.kind === 'swap') return t('Swap {0} for {1}', exNameOf(c.from), exNameOf(c.to))
  if (c.kind === 'remove') return t('Remove {0} from the routine', exNameOf(c.id))
  if (c.kind === 'add') return t('Add {0}', exNameOf(c.id))
  if (c.kind === 'order') return t('Do them in today’s order')
  if (c.kind === 'sets') return t('{0}: {1} → {2} sets', exNameOf(c.id), c.from, c.to)
  if (c.kind === 'weight') {
    const w = v => isoRun(fmtNum(shownWeight(st, c.id, v)) + ' ' + exUnitOf(st, c.id))
    return t('{0}: {1} → {2}', exNameOf(c.id), w(c.from), w(c.to))
  }
  if (c.kind === 'rest') {
    const rest = v => (v == null ? t('Default ({0})', fmtRest(st.restSec)) : v > 0 ? fmtRest(v) : t('No timer'))
    return t('{0}: {1} → {2} rest', exNameOf(c.id), rest(c.from), rest(c.to))
  }
  if (c.to.sec != null) return t('{0}: {1} → {2}', exNameOf(c.id), fmtSec(c.from.sec || 0), fmtSec(c.to.sec))
  if (c.to.m != null) return t('{0}: {1} → {2}', exNameOf(c.id), fmtMetres(c.from.m || 0), fmtMetres(c.to.m))
  const reps = p => isoRun(p.repsMin ? `${p.repsMin}–${p.reps}` : String(p.reps ?? '–'))
  return t('{0}: {1} → {2} reps', exNameOf(c.id), reps(c.from), reps(c.to))
}
// A swap takes over the slot the way a planned backup does in a session when it is one of the
// slot's backups (the old exercise becomes the first backup), else the way the editor's Replace
// does. `s` is the store draft, with this workout already saved: the swapped-in exercise's weight
// comes from its own history, today included.
const offerSwap = (s, rid) => (slot, id) => (Array.isArray(slot.subs) && slot.subs.includes(id)
  ? backupSlotConfig(slot, id, s, rid, x => !!EXIDX[x])
  : replaceSlotExercise(slot, id, s, rid))

function UpdateRoutine({ offers }) {
  const st = useStore(s => s.S)
  // A rest is often only today's, so it waits for a tick of its own (#2057).
  const [picked, setPicked] = useState(() => Object.fromEntries((offers || []).map(o => [o.routineId, o.changes.filter(c => c.kind !== 'rest').map(c => c.key)])))
  const [shut, setShut] = useState({})
  if (!offers?.length) return null
  const toggle = (rid, key) => setPicked(p => ({ ...p, [rid]: p[rid].includes(key) ? p[rid].filter(k => k !== key) : [...p[rid], key] }))
  const keep = o => {
    const keys = picked[o.routineId] || []
    let applied = null, gone = false, before = null, after = null
    update(s => {
      const r = s.routines.find(x => x.id === o.routineId)
      if (!r) { gone = true; return }
      before = JSON.parse(JSON.stringify(r.ex))
      applied = applyRoutineOffer(r, o, keys, { swapSlot: offerSwap(s, r.id) })
      if (applied) after = JSON.stringify(r.ex)
    })
    if (gone || !applied) {
      ui().toast(gone ? t('That routine is gone, so there is nothing to update.') : t('“{0}” changed on another device meanwhile, so it stays as it is.', o.name))
      setShut(x => ({ ...x, [o.routineId]: 'gone' }))
      return
    }
    setShut(x => ({ ...x, [o.routineId]: 'done' }))
    // Undo puts the exercises back, as long as nothing has changed them since.
    ui().toast(t('Routine updated'), { action: t('Undo'), onAction: () => update(s => {
      const r = s.routines.find(x => x.id === o.routineId)
      if (r && JSON.stringify(r.ex) === after) r.ex = before
    }) })
  }
  return <div style={{ textAlign: 'start', marginBottom: 14 }} data-update-routine>
    {offers.map(o => {
      if (shut[o.routineId] === 'gone') return null
      if (shut[o.routineId] === 'done') return <div key={o.routineId} className="small accent row" style={{ gap: 6, marginBottom: 8 }}><Icon name="checkCircle" /><span>{t('“{0}” is up to date', o.name)}</span></div>
      const on = picked[o.routineId] || []
      return <div key={o.routineId} style={{ marginBottom: 10 }} data-offer={o.routineId}>
        <h4 className="sec">{t('Different from “{0}”', o.name)}</h4>
        <div className="small dim" style={{ marginBottom: 6 }}>{t('Keep any of it for next time? This workout stays as you logged it.')}</div>
        <div className="list">{o.changes.map(c => {
          const line = routineChangeLine(st, c)
          return <div key={c.key} className="item" data-change={c.key}>
            <span className="grow">{line}</span>
            <Check checked={on.includes(c.key)} onChange={() => toggle(o.routineId, c.key)} label={line} />
          </div>
        })}</div>
        <div className="row" style={{ gap: 8, marginTop: 8, flexWrap: 'wrap' }}>
          <Button variant="tinted" icon="check" disabled={!on.length} onClick={() => keep(o)}>{tn('Keep {0} change', 'Keep {0} changes', on.length)}</Button>
          <Button variant="ghost" onClick={() => setShut(x => ({ ...x, [o.routineId]: 'gone' }))}>{t('Not now')}</Button>
        </div>
      </div>
    })}
  </div>
}

// "Next up: Full Body C on Friday" (lib/next-up.ts): the plan's next session, for a workout of today.
function NextUp({ st, w }) {
  const n = w.d === todayISO() ? nextUpAfter(st, w.d) : null
  if (!n) return null
  return <p className="fin-next small">{n.today ? t('Next: {0}, today', n.name) : n.weekday == null ? t('Next: {0}', n.name) : t('Next up: {0} on {1}', n.name, weekdayInText(n.weekday))}</p>
}

// The last planned workout of the week (lib/week-left.js weekDoneBy): its dots fill one after another,
// once, with one line. Records have their own moment, so with one of those this stays quiet.
function WeekDone({ of }) {
  return <div className="fin-week">
    <span className="fin-dots" aria-hidden="true">{Array.from({ length: of }, (_, i) => <i key={i} style={{ '--i': i }} />)}</span>
    <p>{t('Week done. The couch is yours.')}</p>
  </div>
}
function FinishSummary({ w, prs, e1prs = [], additions = [], offers = [], first = false, close }) {
  const st = useStore(s => s.S)
  const [weekOf] = useState(() => !prs.length && !e1prs.length && isOn(st, 'motivation') ? weekDoneBy(st, w) : 0)
  const trained = loadOfWorkouts([w])
  const vol = sessionVolume(w, st)
  return <div style={{ textAlign: 'center', padding: '8px 0' }}>
    {/* Sticky, so the summary can be left from the top however far it has been scrolled. */}
    <div className="fin-x"><button type="button" className="iconbtn" aria-label={t('Close')} onClick={() => closeThenNav(close, '/home')}><Icon name="xmark" /></button></div>
    <div style={{ fontSize: '2.75rem', display: 'flex', justifyContent: 'center', color: 'var(--acc-ink)', position: 'relative' }}><Icon name="trophy" /><SeasonDeco spot="finish" workout /></div>
    <h3 style={{ margin: '8px 0' }}>{t('Workout complete!')}</h3>
    {/* The very first workout beats nothing: every weight in it would read as a record. */}
    {first && <p className="fin-first">{t('First one done. These are your starting numbers.')}</p>}
    <AutoEndedNote w={w} />
    <div className="tiles fin" style={{ textAlign: 'start' }}>
      <div className="tile"><div className="l">{t('Duration')}</div><div className="v v-sm">{fmtDur(w.end - w.start)}</div></div>
      {vol > 0 && <div className="tile"><div className="l">{t('Volume')}</div><div className="v v-sm">{fmtVol(vol, st.unit)}</div></div>}
      <div className={'tile' + (vol > 0 ? ' wide' + (first ? ' all' : '') : '')}><div className="l">{t('Sets')}</div><div className="v v-sm">{setsWorkCount(setsDone(w), workSetsDone(w))}</div></div>
      {!first && (vol > 0 || prs.length > 0) && <div className={'tile ' + (vol > 0 ? 'narrow' : 'wide all')}><div className="l">{t('PRs')}</div><div className="v v-sm">{prs.length || '–'}</div></div>}
    </div>
    {!first && (prs.length > 0 || e1prs.length > 0) && <div style={{ textAlign: 'start', marginBottom: 12 }}>
      {prs.map(id => <div key={id} className="small accent row" style={{ gap: 6, alignItems: 'flex-start' }}><Icon name="trophy" style={{ fontSize: 'var(--fs-footnote)', marginTop: 2, flex: 'none' }} /><span>{t('New PR:')} <span className={exerciseNameClass(EXIDX[id])}>{EXIDX[id] ? exerciseNameFor(EXIDX[id]) : id}</span></span></div>)}
      {e1prs.map(p => <div key={p.id} className="small accent row" style={{ gap: 6, alignItems: 'flex-start' }}><Icon name="chartLine" style={{ fontSize: 'var(--fs-footnote)', marginTop: 2, flex: 'none' }} /><span>{t('Best estimated 1RM:')} <span className={exerciseNameClass(EXIDX[p.id])}>{EXIDX[p.id] ? exerciseNameFor(EXIDX[p.id]) : p.id}</span> · {fmtNum(p.est)} {st.unit}</span></div>)}
    </div>}
    <CircuitResults w={w} />
    {weekOf > 0 && <WeekDone of={weekOf} />}
    <NextUp st={st} w={w} />
    {/* Done is one tap away right under the numbers: the body map, what's next and the photo
        corner sit below it for whoever wants them, nobody has to scroll to leave (Discord). */}
    <div className="fin-actions">
      <Button variant="primary" onClick={() => closeThenNav(close, '/home')}>{t('Nice!')}</Button>
      {/* The workout as a picture for a Story or a chat (components/ShareCard.jsx), the same
          card History's Share as image makes. */}
      {isOn(st, 'motivation') && <Button variant="tinted" icon="share" data-fin-share onClick={() => shareWorkoutSheet(S().workouts.find(x => x.id === w.id) || w)}>{t('Share')}</Button>}
    </div>
    <div style={{ height: 14 }} />
    <h4 className="sec" style={{ textAlign: 'start' }}>{t('What you just trained')}</h4>
    <BodyMap load={trained} body={st.body} hits={rankOf(trained).worked} />
    <div style={{ height: 14 }} />
    <LastAndNext st={st} w={w} />
    <CardioDone st={st} w={w} />
    <UpdateRoutine offers={offers} />
    <KeepInRoutine additions={additions} />
    {/* The moment for a progress photo or the clip of a set: the workout is already saved, so
        what is added here goes straight onto its record. */}
    <div style={{ textAlign: 'start' }}><WorkoutMediaSection w={w} hint /></div>
  </div>
}
export function finishWorkout() {
  if (S().active?.editingWorkoutId) { saveWorkoutEdits(); return }
  const A = S().active
  if (!A) return
  const done = setsDoneActive(A)
  const total = setUnitsTotal(A.entries)
  if (!done) { confirmSheet({ title: t('Nothing logged yet'), message: t('You haven’t checked off any sets. Finish the workout anyway?'), confirmText: t('Finish anyway'), onConfirm: doFinishWorkout }); return }
  if (done < total) { confirmSheet({ title: t('Finish early?'), message: tn('{0} set still unchecked. Finish the workout now?', '{0} sets still unchecked. Finish the workout now?', total - done), confirmText: t('Finish workout'), onConfirm: doFinishWorkout }); return }
  doFinishWorkout()
}
// The workout screen's Finish pill (v1.3.11): one sheet with both ways out, Finish and save or
// Discard. It says what finishWorkout's confirm would have said about sets still unchecked, so
// the save needs no second question. `onDiscard` is the screen's own discard, with its confirm.
// The editor of a saved workout still saves at once.
export function finishWorkoutSheet({ onDiscard } = {}) {
  if (S().active?.editingWorkoutId) { saveWorkoutEdits(); return }
  const A = S().active
  if (!A) return
  const done = setsDoneActive(A)
  const total = setUnitsTotal(A.entries)
  menuSheet({
    title: !done ? t('Nothing logged yet') : done < total ? t('Finish early?') : t('Finish workout?'),
    subtitle: !done ? t('You haven’t checked off any sets. Finish the workout anyway?')
      : done < total ? tn('{0} set still unchecked. Finish the workout now?', '{0} sets still unchecked. Finish the workout now?', total - done) : null,
    sections: [
      { items: [{ icon: 'flag', accent: true, label: t('Finish and save'), onClick: doFinishWorkout }] },
      // The way back for a thumb that hit Finish by accident, between the two that end the workout.
      { items: [(!done || done < total) && { icon: 'play', label: t('Keep going') }] },
      { items: [onDiscard && { icon: 'trash', danger: true, label: t('Discard workout'), onClick: onDiscard }] },
    ],
  })
}
// Finish and save without a question: the Apple Watch's Finish (lib/watch-sync.js) runs exactly
// what the phone's Finish and save runs.
// `end` and `auto` (lib/forgotten-workout.js): a workout that ended by itself is saved ending at
// its last set plus the usual rest, marked as such, and can be reopened for 24 hours.
export const finishWorkoutNow = (opts) => doFinishWorkout(opts && typeof opts === 'object' && !opts.nativeEvent ? opts : undefined)
function doFinishWorkout({ end: endAt, auto, kcal } = {}) {
  // A circuit's clock still running (store/useCircuit.js) stops first, so its result is saved too.
  useCircuit.getState().wrapUp()
  const st = S()
  const A = st.active
  if (!A) return
  const past = !!A.backfill
  // A workout logged into the past is held against the history before it, the way an edit of a
  // saved one is (rebuildPrHistory, below): it gains a badge it leads with, and a later session
  // it outdoes loses its own. It used to report none at all while the editor's Save awarded them
  // (QA 1.3.9). The confirmed weights are left alone either way.
  // The decision itself is lib/finish-workout.js sessionPrs, shared with the live trophy.
  const { prs, e1prs } = past ? { prs: [], e1prs: [] } : sessionPrs(st, A.entries)
  const autoEnd = !past && auto && Number(endAt) > 0 ? Math.max(Number(A.start) || 0, Math.min(Date.now(), Number(endAt))) : null
  // Finish tapped on a watch at `endAt` and heard of later (no `auto`): the workout ended as if
  // Finish had been tapped here at that moment, never before its last set.
  const lastTick = Math.max(0, ...(A.entries || []).flatMap(e => e.sets || []).map(x => (x && x.done && Number.isFinite(x.at) ? x.at : 0)))
  const tappedAt = !past && !auto && Number(endAt) > 0 ? Math.max(Number(A.start) || 0, lastTick, Math.min(Date.now(), Number(endAt))) : null
  const w = buildCompletedWorkout(A, {
    end: past ? backfillEnd(A) : autoEnd || (tappedAt ? sessionEnd(A, tappedAt) : sessionEnd(A)),
    prs,
    snapshotFor: e => isCustomEx(EXIDX[e.id]) ? exerciseMuscleSnapshot(EXIDX[e.id]) : null,
    brandFor: id => (isGymSplit(st, id) ? brandAt(st, id, A.gym?.id) : ''),
    tz: deviceZone(),
    nameFor: ids => deriveSessionName(ids.map(id => (st.routines || []).find(r => r && r.id === id)?.name).filter(Boolean)),
  })
  w.vol = workoutVolume(w)
  // A run/walk session's step up its ladder was only noted when the run ended (store/useCircuit.js);
  // it is taken below, with the save, and the saved workout does not carry it.
  if (Array.isArray(w.circuits)) w.circuits = withoutAdvances(w.circuits)
  // Ended by itself: said on the summary and in History, and Reopen kept here for 24 hours.
  if (autoEnd) { w.autoEnded = auto === 'left' ? 'left' : 'idle'; saveReopen(reopenRecord(st, A, w, { reason: w.autoEnded })) }
  // The calories a Wear OS watch measured (lib/watch-sync.js): Health Connect gets them, not the estimate.
  if (Number(kcal) > 0) w.kcal = Math.round(Number(kcal))
  // Read before the session is gone: the summary offers these to their routines (#592).
  const additions = past ? [] : routineAdditions(A, st.routines)
  let shown = w
  update(s => {
    if (past) {
      // Its start and end are in the past; the stamp says when it was logged, which is what a
      // merge after a reset elsewhere asks of it (lib/sync-merge.js sinceReset).
      stampWorkout(w)
      const replaced = A.backfill.replaceId ? s.workouts.find(x => x.id === A.backfill.replaceId) : null
      const touched = [...new Set([...(replaced?.entries || []), ...w.entries].map(e => e?.id).filter(id => id != null))]
      s.workouts = rebuildPrHistory(completeBackfill(s.workouts, A, w), touched, w, s.exGym)
      shown = s.workouts.find(x => x === w || (w.id != null && x.id === w.id)) || w
      prs.push(...[...(shown.prs || [])])
    } else {
      w.entries.forEach(e => {
        // A day edited to other numbers is no load to start the next session from (trainedApart).
        const mx = trainedApart(e) ? 0 : bestWeightForEntry(e)
        if (mx > 0 && beatsWeight(e.id, mx, (s.exWeights[e.id] || {}).w || 0)) s.exWeights[e.id] = { w: mx, d: w.d }
      })
      s.workouts.push(w)
    }
    // The run/walk ladder moves up now that the session is saved (lib/circuit.js).
    applyProgramAdvances(s.routines, A.circuits)
    // A session target (#972) is for one workout: this one, now saved, has used it.
    if (!past) s.sessionTargets = markUsed(s.sessionTargets, A.entries, w.id)
    s.active = null
    // A rotation pass this app manages starts its next pass the moment the last session lands
    // (lib/rotation.js). A planner's queue is left alone: it completes and waits for its writer.
    // A session redone first starts the pass over from it.
    restartOnRedo(s, w)
    refillAfter(s, w)
  })
  useStore.getState().autoBackupNow()
  useUI.getState().stopRest()
  // A hold still counting (a plank left unchecked, then Finish early) goes with the workout, as
  // on Discard: its bar is app-wide and would chime over the summary, and its callback writes
  // into s.active, which is gone. What it held is not logged, like any set left unchecked.
  useUI.getState().stopWork()
  beep(snd(), 880, 0.15); beep(snd(), 1100, 0.15, 0.18); beep(snd(), 1320, 0.3, 0.36)
  // The workout is saved: a sheet still open about it (the watch's Finish lands while "That's the
  // whole workout!" shows) would ask to finish it again once the summary closes.
  useUI.getState().closeAll()
  // What differs from the routines it was started from (#1705), read against the routines as
  // finishing left them. A routine offered there takes its additions along, so "New in this
  // workout" leaves that routine out.
  const offers = past ? [] : routineOffers(A, S().routines, { fromLast: startsFromLast(st), restSec: st.restSec, addedSlot: slotFromEntry, dayEdit: rid => dayEditOf(st, A.d, rid) }).filter(offersMoreThanAdditions)
  const kept = additions.filter(a => !offers.some(o => o.routineId === a.routineId))
  // Read once here: another device's workouts may sync in while the summary is open.
  const first = S().workouts.length === 1
  ui().openSheet(close => <FinishSummary w={shown} prs={prs} e1prs={e1prs} additions={kept} offers={offers} first={first} close={close} />, { kind: 'center', locked: true, wide: true })
}

/**
 * Reopen (lib/forgotten-workout.js): a workout that ended by itself goes back to running, as it
 * was, within 24 hours and on the device that ended it. False when that is no longer possible.
 */
export function reopenWorkout(wid) {
  const rec = readReopen()
  if (!rec || rec.wid !== wid || S().active) {
    if (S().active) toast(t('Finish the workout you’re on first, then reopen this one.'))
    return false
  }
  let ok = false
  update(s => { ok = applyReopen(s, rec) })
  if (!ok) return false
  saveReopen(null)
  useUI.getState().closeAll()
  nav('/workout')
  toast(t('Back in the workout. Pick up where you left off.'))
  return true
}

// "Ended by itself" on the summary and in History, with Reopen while it can be.
function AutoEndedNote({ w, close }) {
  const [rec] = useState(() => readReopen())
  if (!w?.autoEnded) return null
  const when = fmtClock(w.end)
  return <div className="auto-ended" data-auto-ended>
    <Icon name="clock" className="auto-ended-i" />
    <div className="auto-ended-m">
      <div className="auto-ended-t">{w.autoEnded === 'left' ? t('Ended by itself when you left the gym') : t('Ended by itself after a quiet spell')}</div>
      <div className="auto-ended-s">{t('Saved as ending at {0}, after your last set and its rest.', when)}</div>
    </div>
    {canReopen(w, rec) && <Button size="sm" variant="tinted" onClick={() => { close?.(); reopenWorkout(w.id) }}>{t('Reopen workout')}</Button>}
  </div>
}
