import { tempoSheet } from './components/Tempo.jsx'
import { useCircuit } from './store/useCircuit.js'
import { CircuitResults } from './components/CircuitCard.jsx'
import { normalizeTempo, repSec } from './lib/tempo.js'
import { Fragment, Suspense, lazy, useDeferredValue, useEffect, useMemo, useRef, useState } from 'react'
import { useStore } from './store/useStore.js'
import { exView, exUnitPin, exUnitOf, exUnitTag, withExUnit, profileUnit, viewTarget, storedTarget, storedBar, viewEntry, viewRow, shownWeight, storedWeight } from './lib/ex-unit.js'
import { useUI } from './store/useUI.js'
import { EXIDX, BODYPARTS, isCardio, isBodyweightEq, allExercises, equipmentOf, byCategory, smOf, searchExercises, similarExercises, exOr, isAssisted, beatsWeight, isCustomEx, staplesFirst } from './lib/exercises.js'
import { activeProfile, exAvailable, ALL_EQUIPMENT, newProfile, profileEquipment, ACC_V, kitOf, knownKit } from './lib/equipment.js'
import { MACHINE_EQ, profileMachines, machinesOf, machineFields, machinesSummary } from './lib/machine-kinds.js'
import { machinePickerSheet, NotHereButton } from './components/MachinePicker.jsx'
import { activeGym, gymsOf, gymLabel, copyInventory, gymHasStack } from './lib/gym-inventory.js'
import { withDayApart } from './lib/day-sessions.js'
import { isoRun } from './lib/bidi.js'
import { fmtDate, fmtClock, fmtDateRange, fmtNum, fmtPlate, exerciseNameText, fmtVol, fmtWeight, fmtDur, durPart, todayISO, isoOf, uid, exCount, routineCount, setsWorkCount, DAYN, DAYS, weekOrder, weekStartOf, weekKey, weekDayOffset, MONTHS_LONG } from './lib/format.js'
import { fmtSec, lastEntryFor, bestWeightFor, bestWeightForEntry, effectiveRoutineIds, workoutDay, workoutVolume, sessionVolume, countsWarmups, setsDone, setsDoneActive, setUnitsTotal, lastBW, sessionSections, setLabel, defaultConfig, pickedExerciseConfig, freestyleConfig, cleanupSg, modeOf, effortOf, EFFORT, capEffort, stepEffort, isBw, isPerSide, sideReps, workSetsDone, MAX_PLANNED_WARMUPS, NOTE_MAX, exLine, setsRepsOf } from './lib/history.js'
import { usesBar, hasBarOverride, isNoBar, barTypeWeight, ownBarDefault, barPicks, withBarDefault, withStandardBars, defaultBarWeight, BAR_TYPES } from './lib/bar.js'
import { plateSizesFor, isPlateSize, isStandardPlate, withoutPlateSize, DEFAULT_PAIRS, pairsOf, ownsPlates, withPlatePairs, withStandardPlates, withLoadKind, loadKindFor, baseWeightFor } from './lib/plates.js'
import { toScale, rirOf, EFFORT_PRESETS, effortColor } from './lib/effort.js'
import { cue } from './lib/feedback.js'
import { t, tn, dateLocale, instrFor, instrTranslated, descFor, exerciseNameFor, exerciseNameClass, getLang, useLang } from './lib/i18n.js'
import { nameIn } from './lib/a11y-name.js'
import { nav, closeThenNav, navToWorkout } from './lib/nav.js'
import { buildStarterPlan, starterPlanDays, starterPlanOptions, AWAY_PLANS } from './lib/starter.js'
import OwnExerciseMedia from './components/OwnExerciseMedia.jsx'
import Media, { Thumb } from './components/Media.jsx'
import ExercisePictures, { useDemoMedia } from './components/ExercisePictures.jsx'
import CustomMediaField from './components/CustomMediaField.jsx'
import WorkoutMediaSection, { workoutMediaCount } from './components/WorkoutMedia.jsx'
import { FormVideosSection } from './components/SetVideo.jsx'
import { workoutSetVideos } from './lib/set-videos.js'
import { mediaOf, normalizeMediaRef, cleanUrl, workoutMediaOf } from './lib/media-refs.js'
import { syncMedia } from './lib/media-sync.js'
import LineChart from './components/LineChart.jsx'
import Stepper from './components/Stepper.jsx'
import DateField from './components/DateField.jsx'
import { durationSheet } from './components/DurationWheel.jsx'
import { cleanBackups, cleanBackupConfigs, withBackups, MAX_BACKUPS, backupSlotConfig } from './lib/routine-backups.js'
import { replaceSlotExercise } from './lib/routines.js'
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
import { useNfcSupported, nfcExerciseSheet, addExerciseToSession } from './components/Nfc.jsx'
import { exMediaOf, setExMediaShow } from './lib/ex-media.js'
import { usesBands, withBandEx, setBandsOf, toggleSetBand, bandText } from './lib/bands.js'
import { BandChips } from './components/Bands.jsx'
import { Button, Slider, Switch, Segmented, SelectRow, Row, TextField, NumberField, MultiSelectRow } from './components/ui.jsx'
import { glyphOf, GLYPH_GROUPS, DEFAULT_GLYPH } from './lib/glyphs.js'
import BodyMap from './components/BodyMap.jsx'
import MuscleExplorer from './components/MuscleExplorer.jsx'
import GymHiddenLine from './components/GymHiddenLine.jsx'
import ExerciseViewToggle from './components/ExerciseViewToggle.jsx'
import { sameMuscleFirst, swapMuscleOf } from './lib/similar-exercises.js'
import { suggestedSubstitutes, relatedSubstitutes } from './lib/exercise-substitutes.js'
import { backupSuggestions } from './lib/backup-suggestions.js'
import { refusalsFor, markUsed } from './lib/session-targets.js'
import { isGymSplit, brandAt, withExGym, currentGymId, cleanBrand, BRAND_MAX, placesOf, onlyPlace } from './lib/gym-split.js'
import { exerciseMuscleSnapshot, loadOfWorkouts, MUSCLES, MUSCLE_NAME, muscleWeightsOf, muscleGroupsOf, hasExplicitMuscleMetadata, inMuscleOrder, canonicalMuscle, MUSCLE_MODEL } from './lib/muscles.js'
import { mergeImport, importHasWeighIn } from './lib/import-csv.js'
import { addWeighIn, editWeighIn, removeWeighIn, restoreWeighIn, readingsOf, readingTime, allReadings, defaultTimeFor, cleanTime, timeOf, dailyModeOf, DEFAULT_TIME } from './lib/weigh-ins.js'
import { parseImportFile, mergeImportedRoutines, freshRoutines } from './lib/import-apps.js'
import { importHevyData, parseHevyAccount, HevyApiError, HEVY_DEV_SETTINGS, mergeHevyRoutines, hevySummaryCounts } from './lib/import-hevy.js'
import { aliasMatches, choiceOpts, combineNames, rememberPicks } from './lib/import-choices.js'
import ImportChoices, { freshChoices, choicesChanged } from './components/ImportChoices.jsx'
import { buildPlanBundle, buildProgrammeBundle, parsePlan, mergePlan } from './lib/plan-share.js'
import PrintPlanSheet from './components/PrintPlanSheet.jsx'
import { printWorkout } from './lib/report-print.js'
import { estimate1RM, best1RM, REP_CAP, formulaOf, FORMULA_NAMES } from './lib/onerm.js'
import { setTrendOn, setTrendsFor, lastTimeBefore, trendGlyph, trendLabel } from './lib/set-trend.js'
import { mergeExercise, undoMerge, mergePreview, mergeBlocked } from './lib/exercise-merge.js'
import { setNoteOf, withSetNote, SET_NOTE_MAX } from './lib/set-notes.js'
import { setTagOf, setTagName } from './lib/set-tags.js'
import { StrengthLevelBlock } from './components/StrengthLevel.jsx'
import { exerciseHistory } from './lib/exercise-history.js'
import { relativeSeries } from './lib/relative-strength.js'
import { isBellEx, dbLoadOf, dbLoadFor, withDbLoad, entryDbLoad, currentDbLoad, isOneArm, dumbbellsOf, withDumbbells, ownsNoDumbbells, withNoDumbbells, presetWeights, cleanWeights, canHaveStack, stackOf, withStack, stackFromStep, parseWeightList, namedStacksOf, namedStackOf, withNamedStack, withoutNamedStack, stackRefOf, withStackRef, exercisesOnStack, STACK_NAME_MAX } from './lib/dumbbells.js'
import { nextStep } from './lib/weight-step.js'
import { policyFor, profileRule, defaultIncrement, POLICIES_FOR, POLICY_NAME, POLICY_DESC, MAX_BW_SETS, MAX_TRIPLE_SETS, DENSITY_FLOOR, dupReps, maxRpeOf, MAX_RPE_MIN, MAX_RPE_MAX, waveWeeksOf, waveSettingsOf, sumTargetOf, stagesOf, stageSettingsOf, STAGE_SCHEMES } from './lib/progression.js'
import { previewLine } from './lib/rule-preview.js'
import { layoffGapOf, LAYOFF_GAP_DEFAULT, LAYOFF_GAP_MIN, LAYOFF_GAP_MAX } from './lib/layoff.js'
import { normalizeRepRange } from './lib/rep-range.js'
import { isBackoff, backoffWeights } from './lib/backoff.js'
import { isPyramid, normalizePyramid, normalizePyramidRest, normalizePyramidWeight, pyramidFromFlat, flatFromPyramid, pyramidLabel, PYRAMID_MAX, MAX_PYRAMID_SETS, PYRAMID_PRESETS } from './lib/pyramid.js'
import { speedUnitOf, toSpeed, fromSpeed } from './lib/speed.js'
import { mUnitOf, toLen, fromLen, lenLabel, distanceStepOf, M_PER_YD } from './lib/distance.js'
import { clampIncline, inclineFits, INCLINE_MAX, INCLINE_STEP, clampLevel, levelFits, LEVEL_MAX } from './lib/incline.js'
import { savedEntryRecords, repRecordTable, liveRecordsOn, sessionRank, sessionRankText } from './lib/set-records.js'
import { goalOf, withExGoal, goalProgress } from './lib/ex-goals.js'
import { isStatsExcluded, withStatsOff, statsPrs } from './lib/stats-exclude.js'
import { goalLineText } from './components/ExGoalLine.jsx'
import { RecordBadge, recordKindLabel } from './components/SetRecord.jsx'
import { motionRecordList, motionRecordValue } from './lib/motion-records.js'
import { sessionPrs, buildCompletedWorkout, sessionEnd } from './lib/finish-workout.js'
import { refillAfter } from './lib/rotation.js'
import { isWarmupRow, hasCompletedWork, isSideSet, blockOf } from './lib/workout-model.js'
import { BLOCKS, BLOCK_NAME } from './lib/routine-blocks.js'
import { ownExerciseRest } from './lib/supersetFlow.js'
import { entryTimes } from './lib/exercise-time.js'
import { saveSessionAsRoutine, routineFromSession, routineAdditions, addToRoutine } from './lib/session-routines.js'
import { shareRoutineSheet } from './components/RoutineShare.jsx'
import { youtubeSearchUrl } from './lib/youtube.js'
import { openExternal } from './components/CustomMedia.jsx'
import { repeatSessionEntries } from './lib/session-repeat.js'
import { swapActiveExercise } from './lib/active-exercise-swap.js'
import WarmupConfig from './components/WarmupConfig.jsx'
import { warmupModeOf, ownRowsOf } from './lib/warmup-ramp.js'
import { useSheetKeyboard, useRevealActiveChip, tappable } from './lib/use-sheet-keyboard.js'
import { useAutoMore } from './lib/use-auto-more.js'
import { isFav, toggleFav, sortFavouritesFirst, sortYoursFirst } from './lib/favourites.js'
import { buildSessionEntries, buildSessionEntry, plannedConfigOf } from './lib/session-start.js'
import { finishCompare, finishCardio } from './lib/finish-compare.js'
import { workoutFit, fitFileName } from './lib/fit-export.js'
import { joinSessionNoProg } from './lib/session-noprog.js'
import { buildCombinedEntries, deriveSessionName } from './lib/session-merge.js'
import { BASE_VARIANT, hasVariants, nextVariant, routineAs, variantOf, variantsOf } from './lib/routine-variants.js'
import { leadEntries } from './lib/leftovers.js'
import { workoutsOn, backfillStart, backfillEnd, completeBackfill, historyAsOf, sessionHistory } from './lib/backfill.js'
import { replacementClaim, claimTime } from './lib/replacement-lineage.js'
import { logTextEntries } from './lib/log-text.js'
import { saveLogTextSessions } from './lib/log-text-sessions.js'
import { createRegistry, reconcileSessions, recordDecision, markSaved, markFailed, sameSessionContent, wouldWriteTwice } from './lib/log-text-reconcile.js'
import LogFromText from './components/LogFromText.jsx'
import { moveWorkout, sameWorkout, startTimeOf, durationMinOf, setWorkoutDuration, rebuildPrHistory, MAX_DURATION_MIN, endsInFuture } from './lib/workout-date.js'
import { editCompletedSession, editLeftEmpty, editedRecord, editChangesNothing } from './lib/session-edit.js'
import { stampWorkout } from './lib/sync-merge.js'
import { workoutGear } from './lib/gear-totals.js'
import { GearChips } from './components/Gear.jsx'
import { hrLabel } from './lib/heart-rate.js'
import { weeklyWeights } from './lib/bodyweight.js'
import { unusualReadings } from './lib/weigh-insights.js'
import { workoutText } from './lib/workout-text.js'
import ShareWorkout from './components/ShareWorkout.jsx'
import { streakWeeks } from './lib/streak-explain.js'
import { gymNoteText, withGymNote } from './lib/journal.js'
import { recoveryDays, recoveryOn } from './lib/recovery-sessions.js'
import { recoverySheet, RecoveryRow } from './components/RecoverySheet.jsx'
import { activityDays, activitiesOn } from './lib/activities.js'
import { activitySheet, ActivityRow } from './components/ActivitySheet.jsx'
import { StreakSummary, StreakLegend, WeekMark, WeekNote } from './components/StreakCalendar.jsx'
import { copyText } from './lib/clipboard.js'
import { queueRemaining, pinState } from './lib/queue.js'
import { DAY_NOTE_TAGS, DAY_NOTE_LABEL, DAY_NOTE_ICON, dayNoteOf, dayNoteLine, canNoteDay, withDayNote } from './lib/day-notes.js'
import { isOn } from './lib/modules.js'
import { checkinMode, withForm, readForm, goLighter, canGoLighter, LIGHTER_KINDS } from './lib/daily-form.js'
import DailyCheckin from './components/DailyCheckin.jsx'

const S = () => useStore.getState().S
const update = (...a) => useStore.getState().update(...a)
const ui = () => useUI.getState()
const toast = m => ui().toast(m)

/* ============================ custom confirm dialog ============================ */
// `noCancel`: one button only, for an explainer that must lead straight to the phone's own
// permission dialog (App Review 5.1.1(iv)); pass `locked` with it so the sheet can't be swiped away.
function ConfirmDialog({ title, message, confirmText, cancelText, danger, noCancel, onConfirm, onCancel, close, choices }) {
  // `choices` ([{ key, label }]): what the confirmation would change, a switch each and all on, so
  // the user keeps only the ones they want (N8, Update routine). onConfirm gets the keys left on;
  // with every switch off there is nothing to confirm.
  const list = Array.isArray(choices) && choices.length ? choices : null
  const [on, setOn] = useState(() => (list ? list.map(c => c.key) : null))
  const picked = list ? list.map(c => c.key).filter(k => on.includes(k)) : null
  return <div style={{ textAlign: 'center', padding: '4px 0' }}>
    {title && <h3 style={{ marginBottom: 8 }}>{title}</h3>}
    <div className="muted" style={{ marginBottom: 18, lineHeight: 1.5 }}>{message}</div>
    {list && <div className="list confirm-choices" style={{ textAlign: 'start', marginBottom: 14 }}>
      {list.map(c => <Row key={c.key} title={c.label}>
        <Switch aria-label={c.label} checked={on.includes(c.key)} onChange={v => setOn(xs => (v ? [...xs, c.key] : xs.filter(k => k !== c.key)))} />
      </Row>)}
    </div>}
    <button className={'btn ' + (danger ? 'danger' : 'primary')} disabled={!!list && !picked.length}
      onClick={() => { close(); onConfirm && (list ? onConfirm(picked) : onConfirm()) }}>{confirmText || t('Confirm')}</button>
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
  // Water logs live in the nutrition diary, so they count as its entries in the question.
  const diary = (Number(extras.nutritionEntries) || 0) + (Number(extras.hydrationEntries) || 0)
  return new Promise(resolve => confirmSheet({
    title: diary ? t('Add this device’s data to your profile?') : logged ? t('Add this device\'s workouts to your profile?') : t('Add this device\'s plan to your profile?'),
    message: diary ? t('This device has {0} nutrition entries logged while signed out. Add them and any other local entries, or keep the profile as it is on the server.', diary) : logged ? addDeviceDataMessage(extras.workouts, extras.bodyweight) : addDeviceSetupMessage(extras.routines),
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
    groups.push({ items: [{ icon: 'more', label: g.label || t('More'), sub: all.map(x => x.label).join(', '),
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
          {...tappable(it.disabled ? null : it.fold ? it.onClick : () => { close(); it.onClick && it.onClick() })}>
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

/* ============================ starter plan ============================ */
// Plan names and blurbs live here, not in lib/starter.js: check-source-strings.mjs only finds
// string literals written inside a t() call, so copy parked in the catalog and passed in as a
// variable is invisible to it — it would quietly stay English in every language.
const PLAN_COPY = {
  ppl: () => ({ name: t('Push / Pull / Legs'), goal: t('Build muscle'), level: t('Intermediate'), kit: t('Full gym') }),
  'upper-lower': () => ({ name: t('Upper / Lower'), goal: t('Build muscle'), level: t('Intermediate'), kit: t('Full gym') }),
  'full-body': () => ({ name: t('Full Body'), goal: t('General fitness'), level: t('Beginner'), kit: t('Full gym') }),
  '5x5': () => ({ name: t('5×5'), goal: t('Get stronger'), level: t('Beginner'), kit: t('Full gym') }),
  'home-bw': () => ({ name: t('No equipment'), goal: t('General fitness'), level: t('Beginner'), kit: t('Your body and the floor. A table for rows, that’s it.') }),
  dumbbells: () => ({ name: t('Dumbbells only'), goal: t('General fitness'), level: t('Beginner'), kit: t('One pair of dumbbells, no bench needed.') }),
  bands: () => ({ name: t('Resistance bands'), goal: t('General fitness'), level: t('Beginner'), kit: t('A set of bands and a door to anchor them.') }),
  hotel: () => ({ name: t('Hotel room'), goal: t('General fitness'), level: t('Beginner'), kit: t('Two chairs') })
}

// A plan Find my plan generated (lib/planner.js planFor) is named by its split.
const GENERATED_NAME = {
  full: () => t('Full Body'),
  'upper-lower': () => t('Upper / Lower'),
  ppl: () => t('Upper / Lower and Push / Pull / Legs'),
}

/** A plan's name in the language on screen, or '' for an unknown id (views/Onboarding.jsx). A generated plan passes itself for its split. */
export const starterPlanName = (id, plan) => (id === 'generated' ? GENERATED_NAME[plan?.split]?.() || '' : PLAN_COPY[id]?.().name || '')

// Adds the plan's routines (reusing one you already have under the same name) and puts them on
// its weekdays. Existing routines are never touched
// and only the weekdays the plan asks for are reassigned; an id with no plan behind it changes
// nothing at all. planId is deliberately required — a default invites `onClick={loadStarterPlan}`,
// which hands the click event in as the plan and silently loads nothing.
export function loadStarterPlan(planId, profile) {
  const plan = buildStarterPlan(planId, profile ? profileEquipment(profile) : undefined, profileMachines(profile))
  if (!plan) return false
  update(st => {
    // Loading the same plan again reuses the routines it added last time (same name, same
    // exercises) for the weekdays instead of a second Upper A, Lower A, ... under the same names.
    // A plan fitted to different equipment has other exercises, so it is added alongside.
    const idOf = {}
    const sameLift = (a, b) => a.ex.length === b.ex.length && a.ex.every((e, i) => e.id === b.ex[i].id)
    plan.routines.forEach(r => {
      const have = st.routines.find(x => x.name === r.name && sameLift(x, r))
      if (have) idOf[r.id] = have.id
      else { st.routines.push(r); idOf[r.id] = r.id }
    })
    plan.schedule.forEach(({ day, routineId }) => { st.week[day] = [idOf[routineId]] })
  })
  if (plan.fit) toast(t('{0} loaded, fitted to "{1}": {2} swapped, {3} dropped', PLAN_COPY[planId]().name, profile.name, plan.fit.swapped, plan.fit.dropped))
  else toast(t('{0} loaded', PLAN_COPY[planId]().name))
  return true
}

// Intl joins the days the way each language does it — "and" vs "und", "、" in Chinese.
const dayList = days => new Intl.ListFormat(dateLocale()).format(days.map(d => t(DAYN[d])))

function StarterPlanChooser({ close }) {
  const week = useStore(s => s.S.week)
  const routines = useStore(s => s.S.routines)
  const profiles = useStore(s => s.S.equipProfiles) || []
  // Fitting starts on for the profile you already filter by; '' leaves the plan as written.
  const [fitId, setFitId] = useState(() => activeProfile(useStore.getState().S)?.id || '')
  const fit = profiles.find(p => p.id === fitId) || null
  const options = useMemo(() => starterPlanOptions(fit && profileEquipment(fit), profileMachines(fit)), [fit])
  const choose = (id, name) => {
    const days = starterPlanDays(id)
    close()
    // A confirmation is only worth showing when one of those days is actually occupied — by a
    // routine that still exists, not by a stale id the Plan already shows as "Rest".
    const taken = day => [].concat(week[day] || []).some(id => routines.some(r => r.id === id))
    if (!days.some(taken)) { loadStarterPlan(id, fit); return }
    confirmSheet({
      title: t('Load {0}?', name),
      message: t('The new plan goes on {0}. Your existing routines stay; only those days of the weekly plan change.', dayList(days)),
      confirmText: t('Load plan'),
      onConfirm: () => loadStarterPlan(id, fit)
    })
  }
  return <>
    <h3>{t('Choose starter plan')}</h3>
    {/* Not sure which? The quiz picks one from six answers (EP22, views/Onboarding.jsx). */}
    <div className="list" style={{ marginBottom: 10 }}>
      <button type="button" className="item" data-start="quiz" onClick={() => closeThenNav(close, '/start')}>
        <div className="lrow-i" aria-hidden="true" style={{ '--tint': 'var(--green)' }}><Icon name="sparkles" /></div>
        <div className="grow"><div className="tt">{t('Find my plan')}</div><div className="ss">{t('Six questions, then a plan that fits')}</div></div>
        <Icon name="chevronRight" className="chev" />
      </button>
    </div>
    {profiles.length > 0
      ? <div className="chips" style={{ margin: '0 0 10px' }}>
          <div className="small dim" style={{ width: '100%' }}>{t('Fit to my equipment')}</div>
          <button className={'chip nocap' + (!fit ? ' on' : '')} onClick={() => setFitId('')}>{t('As written')}</button>
          {profiles.map(p => <button key={p.id} className={'chip nocap' + (fit?.id === p.id ? ' on' : '')} onClick={() => setFitId(p.id)}>{p.name}</button>)}
        </div>
      : <div className="small dim" style={{ margin: '0 0 10px' }}>{t('Add an equipment profile in Settings to fit a plan to what you own.')}</div>}
    {[options.filter(o => !AWAY_PLANS.includes(o.id)), options.filter(o => AWAY_PLANS.includes(o.id))].map((list, gi) => <Fragment key={gi}>
      {gi === 1 && <h4 className="sec" style={{ marginTop: 16 }}>{t('Away from the gym')}</h4>}
      <div className="list">
        {list.map(({ id, days, minutes, kit }) => {
          const { name, goal, level, kit: writtenKit } = PLAN_COPY[id]()
          const equipment = kit ? new Intl.ListFormat(dateLocale()).format(kit.map(k => t(k))) : writtenKit
          return <div key={id} className="item" data-plan={id} {...tappable(() => choose(id, name))}>
            <span className="lrow-i" style={{ background: 'var(--surface-3)' }}><Icon name={gi ? (id === 'hotel' ? 'bed' : id === 'dumbbells' ? 'dumbbell' : 'house') : 'clipboard'} /></span>
            <div className="grow">
              <div className="tt">{goal} · {t('{0} days per week', days)}</div>
              <div className="ss">{name}</div>
              <div className="ss">{t('{0} min per session', minutes)} · {level} · {equipment || t('No equipment')}</div>
            </div>
            <Icon name="chevronRight" className="chev" />
          </div>
        })}
      </div>
    </Fragment>)}
  </>
}

export const starterPlanSheet = () => ui().openSheet(close => <StarterPlanChooser close={close} />)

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
const bwTooHeavy = (n, unit) => {
  if (n <= bwMax(unit)) return false
  toast(t('That looks too heavy. Keep it at {0} or less.', fmtNum(bwMax(unit)) + ' ' + unit))
  return true
}
function WeightInput({ value, setValue, unit }) {
  const W_HI = wHi(unit)
  const clamp = x => Math.max(W_LO, Math.min(W_HI, Math.round((x || 0) * 10) / 10))
  const sv = Math.max(W_LO, Math.min(W_HI, value))
  const onSlide = v => setValue(clamp(v))
  const onType = v => setValue(v)

  return <>
    <div className="bwstep">
      <button className="bw-pm" onClick={() => onSlide(value - 0.1)} aria-label={t('Decrease by {0}', fmtNum(0.1))}><Icon name="minus" /></button>
      <label className="bw-read">
        <NumberField fit value={value} onChange={onType} aria-label={t('Weight ({0})', unit)} enterKeyHint="done"
          onKeyDown={e => { if (e.key === 'Enter') e.currentTarget.blur() }} />
        <span className="u"> {unit}</span>
      </label>
      <button className="bw-pm" onClick={() => onSlide(value + 0.1)} aria-label={t('Increase by {0}', fmtNum(0.1))}><Icon name="plus" /></button>
    </div>
    <div className="chips fit" style={{ justifyContent: 'center', margin: '8px 0' }}>
      <button className="chip" onClick={() => onSlide(value - 1)}>−1</button>
      <button className="chip" onClick={() => onSlide(value - 0.5)}>−{fmtNum(0.5)}</button>
      <button className="chip" onClick={() => onSlide(value + 0.5)}>+{fmtNum(0.5)}</button>
      <button className="chip" onClick={() => onSlide(value + 1)}>+1</button>
    </div>
    <Slider value={sv} min={W_LO} max={W_HI} step={0.5} onChange={onSlide} ariaLabel={t('Weight ({0})', unit)} />
  </>
}

/* ============================ body weight ============================ */
// A weigh-in has a time (#859): a day can hold several, and the profile's daily value
// (Settings → Units, lib/weigh-ins.js) picks the one the charts and the trend use. `edit` opens
// one weigh-in ({ d, id }) to change; `initial` is a weight an assistant heard (lib/voice.js).
function BwSheet({ required, onDone, close, initial, edit }) {
  const st = useStore(s => s.S)
  const unit = st.unit
  const bw = lastBW(st)
  const editing = useMemo(() => (edit ? readingsOf(st.bodyweight.find(b => b.d === edit.d)).find(r => r.id === String(edit.id)) || null : null), []) // eslint-disable-line react-hooks/exhaustive-deps
  const [v, setV] = useState(editing ? editing.w : Number(initial) > 0 ? Math.round(Number(initial) * 10) / 10 : bw ? bw.w : 70)
  const [date, setDate] = useState(editing ? edit.d : todayISO())
  // Now for today; another day starts on the time of its first weigh-in, or 08:00. Once picked
  // by hand, the time stays when the date changes.
  const [time, setTime] = useState(editing ? (editing.at || DEFAULT_TIME) : timeOf(Date.now()))
  const [timeSet, setTimeSet] = useState(!!editing)
  const pickDate = d => { setDate(d); if (!timeSet) setTime(defaultTimeFor(st, d, todayISO())) }
  const save = () => {
    const n = Math.round((v || 0) * 10) / 10
    if (!n || n <= 0) { toast(t('Enter a valid weight')); return }
    if (bwTooHeavy(n, unit)) return
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || date > todayISO()) { toast(t('Choose a valid date')); return }
    // The check-in before a workout is now; a weigh-in at the same time of a day corrects it.
    const at = required ? timeOf(Date.now()) : cleanTime(time) || (date === todayISO() ? timeOf(Date.now()) : DEFAULT_TIME)
    update(s => {
      if (editing) editWeighIn(s, edit.d, edit.id, { d: date, at, w: n })
      else addWeighIn(s, { d: date, at, w: n })
    })
    close()
    if (onDone) onDone(n); else toast(editing ? t('Weigh-in updated') : t('Weight saved'))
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
      ? <div className="muted small">{t('Slide or tap to set your weight. We ask before every workout so your curve stays honest.')}</div>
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
    <WeightInput value={v} setValue={setV} unit={unit} />
    <div style={{ height: 14 }} />
    <Button variant="primary" onClick={save}>{required ? t('Save & start workout') : t('Save')}</Button>
    {required && <>
      <div style={{ height: 8 }} /><Button variant="ghost" className="dim" onClick={() => { close(); onDone && onDone(null) }}>{t('Start without weighing in')}</Button>
      <div style={{ height: 2 }} /><Button variant="ghost" className="dim" icon="swap" onClick={() => closeThenNav(close, '/workout')}>{t('Choose a different workout')}</Button>
    </>}
    {!required && !editing && recent.length > 0 && <>
      <h4 className="sec">{t('Recent weigh-ins')}</h4>
      <div className="list" style={{ gap: 0 }}>
        {recent.map(r => <WeighInRow key={r.d + '|' + r.id} d={r.d} r={r} unit={unit} />)}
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
// `odd` marks a weigh-in far from the weeks before it (N17, lib/weigh-insights.js).
function WeighInRow({ d, r, unit, confirm = false, dayShown = true, odd = false }) {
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
  const when = [dayShown ? fmtDate(d, true) : '', time].filter(Boolean).join(' · ') || fmtDate(d, true)
  // For a screen reader the day is always said (P4): a day's second weigh-in shows only its time,
  // and "Delete weigh-in, 06:30" would be the name of one button per day.
  const whenSaid = [fmtDate(d, true), time].filter(Boolean).join(' · ')
  const ask = () => confirmSheet({
    title: t('Delete weigh-in?'), message: `${[fmtDate(d, true), time].filter(Boolean).join(' · ')} · ${fmtNum(r.w)} ${unit}`,
    confirmText: t('Delete'), danger: true, onConfirm: delEntry,
  })
  return <div className={'row between bw-row' + (dayShown ? '' : ' bw-sub')} data-reading={r.id}>
    <button type="button" className="bw-when-btn small muted" onClick={() => bwSheet({ edit: { d, id: r.id } })} aria-label={t('Edit weigh-in') + ', ' + whenSaid}>
      {when}{r.src && r.src !== 'import' && <Icon name="heart" className="bw-src" />}
    </button>
    <span className="row" style={{ gap: 12 }}>{odd && <OddTag />}<b>{fmtNum(r.w)} {unit}</b>
      <button className="iconbtn" data-tour="weighin-del" style={{ width: 32, height: 30, borderRadius: 8, fontSize: 'var(--fs-subhead)', color: 'var(--red)' }} onClick={confirm ? ask : delEntry} aria-label={t('Delete weigh-in') + ', ' + whenSaid}><Icon name="trash" /></button></span>
  </div>
}

/* ============================ weigh-ins ============================ */
// Every weigh-in, week by week (Discord 'Weight'): each week under its mean and how far that
// moved from the week before, the numbers behind the curve on the card. The chart plots the
// weekly means, since the swing from one morning to the next is what makes a single weigh-in
// hard to read. The weeks start on the profile's first day of the week. A day with several
// weigh-ins (#859) lists them all with their times, under the day's value. A day whose value sits
// far from the weeks before it carries an "Unusual" tag (N17): worth a look for a typo.
const OddTag = () => <span className="tag nocap bw-odd">{t('Unusual')}</span>
function WeighIns() {
  const st = useStore(s => s.S)
  const ws = weekStartOf(st)
  const weeks = useMemo(() => weeklyWeights(st.bodyweight, ws), [st.bodyweight, ws])
  const points = useMemo(() => [...weeks].reverse()
    .map(w => ({ t: new Date(w.key + 'T12:00:00').getTime(), y: Math.round(w.avg * 100) / 100, d: w.key })), [weeks])
  const n = useMemo(() => allReadings(st.bodyweight).length, [st.bodyweight])
  const odd = useMemo(() => new Set(unusualReadings(st.bodyweight).map(x => x.d)), [st.bodyweight])
  const mode = dailyModeOf(st)
  if (!n) return <>
    <h3>{t('Weigh-ins')}</h3>
    <div className="empty"><div className="ico"><Icon name="scale" /></div>{t('No weigh-ins yet. Log your weight to start the curve.')}</div>
  </>
  return <>
    <h3 style={{ marginBottom: 2 }}>{t('Weigh-ins')}</h3>
    <div className="muted small" style={{ marginBottom: 10 }}>{tn('{0} weigh-in', '{0} weigh-ins', n)}</div>
    {odd.size > 0 && <div className="small dim" style={{ marginBottom: 10 }}>{t('Unusual means far from your weigh-ins of the weeks before. Worth a look for a typo, clothes or another scale.')}</div>}
    <div className="chart"><LineChart points={points} h={140} unit={st.unit} goal={st.targetW} /></div>
    <div className="small dim" style={{ marginTop: 6 }}>{t('Weekly average')}</div>
    {weeks.map(w => {
      // Only a change the display can show: at one decimal, 0.02 kg is "0", and an arrow over a
      // zero says something moved when, as far as the screen goes, nothing did.
      const moved = w.delta != null && fmtNum(Math.abs(w.delta)) !== fmtNum(0)
      return <div key={w.key} data-week={w.key}>
        <div className="row between" style={{ margin: '16px 2px 4px', gap: 8 }}>
          <span className="small" style={{ fontWeight: 600 }}>{t('Week of {0}', fmtDate(w.key))}</span>
          <span className="small row" style={{ gap: 8 }}>
            {moved && <span className="row" style={{ gap: 2, fontWeight: 500, color: bwDeltaColor(w.delta, w.avg, true) }}>
              <Icon name={w.delta > 0 ? 'arrowUp' : 'arrowDown'} style={{ fontSize: 'var(--fs-caption)' }} />{fmtNum(Math.abs(w.delta))}
            </span>}
            <span className="muted" style={{ whiteSpace: 'nowrap' }}>{t('Average {0}', fmtNum(w.avg) + ' ' + st.unit)}</span>
          </span>
        </div>
        <div className="list" style={{ gap: 0 }}>{w.entries.map(b => {
          const rs = readingsOf(b)
          if (rs.length <= 1) return rs.map(r => <WeighInRow key={b.d + '|' + r.id} d={b.d} r={r} unit={st.unit} confirm odd={odd.has(b.d)} />)
          return <div key={b.d} data-day={b.d}>
            <div className="row between bw-day">
              <span className="small muted">{fmtDate(b.d, true)}</span>
              <span className="small dim row" style={{ gap: 8 }}>{odd.has(b.d) && <OddTag />}{dailyLabel(mode, fmtNum(b.w) + ' ' + st.unit)}</span>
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
// "12 sets bring an RPE with them": the file rated its sets. The column is off by default, so
// with it off the line says where to switch it on.
const effortLine = (effort, n, scale) => effort === 'none'
  ? tn('{0} set brings an {1} with it. Switch on Effort per set in Settings to see it.', '{0} sets bring an {1} with them. Switch on Effort per set in Settings to see it.', n, scale)
  : tn('{0} set brings an {1} with it.', '{0} sets bring an {1} with them.', n, scale)
// Shows what a parsed export would actually do before anything is written. An import is
// the one action where "just try it" is expensive — it's someone's entire training
// history — so the numbers, the unit conversion and the exercises we couldn't recognise
// are all on screen before the confirm button.
function ImportSummary({ parsed: initial, read, close }) {
  const st = useStore(s => s.S)
  // What you chose under "Check and choose" (#931, #849): the file is read again with it, so the
  // tiles and lines below show what Import will do. Nothing is written before Import.
  const [choices, setChoices] = useState(freshChoices)
  const parsed = useMemo(() => {
    if (read == null || !choicesChanged(choices)) return initial
    try {
      const p = read(choiceOpts(S(), choices))
      return p && !p.error ? p : initial
    } catch { return initial }
  }, [read, choices, initial])
  const isBW = parsed.kind === 'bodyweight'
  // Our own body CSV brings measurement check-ins along (#718); a day that has one keeps it.
  const checkIns = isBW ? parsed.measurements || [] : []
  const haveM = checkIns.filter(m => (st.measurements || []).some(x => x.d === m.d)).length
  const have = (isBW
    ? parsed.bodyweight.filter(b => importHasWeighIn(st, b)).length
    : parsed.workouts.filter(w => st.workouts.some(x => x.d === w.d)).length) + haveM
  // Liftosaur and Liftoff bring plans as well (lib/import-apps.js); one already imported stays as it is.
  const plans = !isBW && parsed.routines?.routines?.length ? parsed.routines : null
  const newPlans = plans ? freshRoutines(st, plans) : 0
  // Activities from an Apple Health export (lib/activities.js): one already here is not new.
  const newActs = (parsed.activities || []).filter(a => !Object.hasOwn(st.activities || {}, a.id)).length
  const fresh = (isBW ? parsed.bodyweight.length + checkIns.length : parsed.workouts.length) - have + newPlans + newActs
  const hasWorkouts = isBW || parsed.workouts.length > 0
  const unmatched = [...new Set([...(isBW ? [] : parsed.unmatchedNames), ...(plans?.unmatchedNames || [])])].sort()

  const doImport = () => {
    let res, planRes
    update(s => {
      res = mergeImport(s, parsed)
      if (plans) planRes = mergeImportedRoutines(s, plans)
      rememberPicks(s, choices.picks)
    })
    close()
    const measured = res.measurements ? tn('{0} measurement check-in imported', '{0} measurement check-ins imported', res.measurements) : ''
    const routinesLine = planRes?.added ? tn('{0} routine imported', '{0} routines imported', planRes.added) : ''
    // Runs and matches (lib/activities.js): the export's workouts, or sessions that were only sport.
    const sportLine = res.activities ? tn('{0} activity imported', '{0} activities imported', res.activities) : ''
    toast(isBW
      ? [res.added || (!measured && !sportLine) ? tn('{0} weigh-in imported', '{0} weigh-ins imported', res.added) : '', measured, sportLine].filter(Boolean).join(' · ')
      : [res.added || (!routinesLine && !sportLine) ? tn('{0} workout imported', '{0} workouts imported', res.added) : '', routinesLine, sportLine].filter(Boolean).join(' · '))
  }

  return <>
    <h3>{parsed.source ? t('Import from {0}', parsed.source) : t('Import history')}</h3>
    <div className="muted small" style={{ marginBottom: 12 }}>
      {hasWorkouts && fmtDateRange(parsed.from, parsed.to, true)}
    </div>

    <div className="tiles" style={{ textAlign: 'start' }}>
      {isBW ? <>
        <div className="tile"><div className="l">{t('Weigh-ins')}</div><div className="v v-sm">{parsed.bodyweight.length}</div></div>
        {parsed.activities?.length > 0 && <div className="tile"><div className="l">{t('Activities')}</div><div className="v v-sm">{parsed.activities.length}</div></div>}
        {checkIns.length > 0 && <div className="tile"><div className="l">{t('Body measurements')}</div><div className="v v-sm">{checkIns.length}</div></div>}
        <div className="tile"><div className="l">{t('New')}</div><div className="v v-sm">{fresh}</div></div>
      </> : <>
        {hasWorkouts && <>
          <div className="tile"><div className="l">{t('Workouts')}</div><div className="v v-sm">{parsed.workouts.length}</div></div>
          <div className="tile"><div className="l">{t('Sets')}</div><div className="v v-sm">{parsed.sets}</div></div>
        </>}
        {plans && <div className="tile"><div className="l">{t('Routines')}</div><div className="v v-sm">{plans.routines.length}</div></div>}
        <div className="tile"><div className="l">{t('Exercises matched')}</div><div className="v v-sm">{plans ? new Set([...(parsed.matchedIds || []), ...plans.matchedIds]).size : parsed.matched}</div></div>
        <div className="tile"><div className="l">{t('Added as your own')}</div><div className="v v-sm">{plans ? unmatched.length : parsed.created}</div></div>
      </>}
    </div>

    {parsed.mixedUnits ? <div className="small" style={{ color: 'var(--gold-ink)', marginBottom: 10 }}>
      {t('The file mixes kg and lb, so each set is converted to {0}.', st.unit)}
    </div> : parsed.converted ? <div className="small" style={{ color: 'var(--gold-ink)', marginBottom: 10 }}>
      {t('The file is in {0} and your profile is in {1}, so weights get converted.', parsed.fileUnit, st.unit)}
    </div> : null}
    {hasWorkouts && !isBW && !parsed.fileUnit && !parsed.mixedUnits && <div className="small dim" style={{ marginBottom: 10 }}>
      {t('The file doesn’t say which unit it uses, so numbers are imported as they are.')}
    </div>}
    {have > 0 && <div className="small dim" style={{ marginBottom: 10 }}>
      {t('{0} days already have data here and will be left alone.', have)}
    </div>}
    {/* The file rated its sets. Say so: the column is off by default, so the ratings would
        otherwise arrive invisibly and look like they had been dropped. */}
    {!isBW && (parsed.rirSets + parsed.rpeSets) > 0 && <div className="small dim" style={{ marginBottom: 10 }}>
      {effortLine(effortOf(st), parsed.rirSets || parsed.rpeSets, parsed.rirSets ? 'RIR' : 'RPE')}
    </div>}
    {/* Rows the parser could not use (no date or name, nothing measured, impossible numbers)
        are left out; say how many, so a short history does not look like a lost one. */}
    {!isBW && parsed.skipped > 0 && <div className="small dim" style={{ marginBottom: 10 }}>
      {tn('{0} row skipped (couldn’t read it)', '{0} rows skipped (couldn’t read them)', parsed.skipped)}
    </div>}
    {/* A Liftosaur plan's progression is a script; it arrives as a note on each exercise. */}
    {plans?.scripted > 0 && <div className="small dim" style={{ marginBottom: 10 }}>
      {t('Liftoscript progressions come along as notes on the exercises. openGym doesn’t run them.')}
    </div>}
    {plans && newPlans < plans.routines.length && <div className="small dim" style={{ marginBottom: 10 }}>
      {tn('{0} routine is already here and will be left alone.', '{0} routines are already here and will be left alone.', plans.routines.length - newPlans)}
    </div>}
    {!isBW && unmatched.length > 0 && <>
      <h4 className="sec">{t('Not in the library, so they’re added as your own exercises')}</h4>
      <div className="mchips" style={{ marginBottom: 12 }}>
        {unmatched.slice(0, 12).map(n => <span key={n} className="mchip capitalize">{n}</span>)}
        {unmatched.length > 12 && <span className="mchip">+{unmatched.length - 12}</span>}
      </div>
    </>}
    {!isBW && <ImportChoicesFor parsed={parsed} plans={plans} bounds={initial} choices={choices} setChoices={setChoices} st={st} />}

    <Button variant="primary" onClick={doImport} disabled={!fresh}>
      {fresh ? t('Import') : t('Nothing new to import')}
    </Button>
    <div style={{ height: 8 }} />
    <Button variant="ghost" className="dim" onClick={close}>{t('Cancel')}</Button>
  </>
}

// The summaries' "Check and choose", for a parse: its names with the plans' beside them.
function ImportChoicesFor({ parsed, plans, bounds, choices, setChoices, st, extraNames }) {
  const names = combineNames(parsed.names, plans?.names, extraNames)
  const remembered = useMemo(() => new Set(aliasMatches(st).keys()), [st.exAliases, st.customEx]) // eslint-disable-line react-hooks/exhaustive-deps
  if (!names.length) return null
  return <ImportChoices names={names} choices={choices} setChoices={setChoices}
    remembered={new Set(names.filter(n => remembered.has(n.key)).map(n => n.key))}
    bounds={{ from: bounds?.from || '', to: bounds?.to || '' }}
    notesSeen={parsed.notesSeen || 0} effortSeen={parsed.effortSeen || 0}
    onMenu={menuSheet}
    onLibrary={cb => { const picker = exercisePicker(ex => { picker.close(); cb(ex) }, { title: t('Pick from the library'), actionIcon: 'check' }) }} />
}

/** Read a CSV/XML/JSON export or a Garmin .fit activity, then show what it would do. */
export function importFromApp(file, onDone) {
  if (/\.fit$/i.test(file?.name || '')) { importFitFile(file, onDone); return }
  const rd = new FileReader()
  rd.onload = () => {
    const text = String(rd.result)
    showImport(opts => parseImportFile(text, opts), onDone)
  }
  rd.onerror = () => toast(t('Could not read that file'))
  rd.readAsText(file)
}

// A .fit file is binary: decoded once (lib/import-fit.js, loaded only now), then read like the
// others whenever "Check and choose" changes.
function importFitFile(file, onDone) {
  const rd = new FileReader()
  rd.onload = async () => {
    let fit, parseFit
    try {
      const mod = await import('./lib/import-fit.js')
      parseFit = mod.parseFit
      fit = await mod.readFitFile(rd.result)
    } catch { toast(t('Could not read that file')); return }
    if (fit?.error) { toast(t('Could not read that file')); return }
    showImport(opts => parseFit(fit, opts), onDone)
  }
  rd.onerror = () => toast(t('Could not read that file'))
  rd.readAsArrayBuffer(file)
}

// `read(opts)` parses the file with the given choices; the summary calls it again as they change.
function showImport(read, onDone) {
  let parsed
  // Read with the names you already gave exercises, so a pick made on an earlier import holds.
  try { parsed = read(choiceOpts(S(), freshChoices())) }
  catch (e) { toast(t('Could not read that file')); return }
  if (parsed.error === 'empty') { toast(t('That file is empty')); return }
  // It looks like that app's export but does not read as one: say so rather than guess.
  if (parsed.error === 'format') { toast(t('This looks like a {0} export, but we couldn’t read it. Nothing was imported.', parsed.app)); return }
  if (parsed.error === 'opengym') { toast(t('That’s an openGym backup or plan file. Use Import backup, or import it on the Plan screen.')); return }
  if (parsed.error) { toast(t("We don't recognise that file's columns. Check the docs for supported apps.")); return }
  if (parsed.kind === 'bodyweight' ? !parsed.bodyweight.length && !parsed.measurements?.length : !parsed.workouts.length && !parsed.routines?.routines?.length) {
    toast(t('Nothing to import from that file')); return
  }
  ui().openSheet(close => <ImportSummary parsed={parsed} read={read} close={close} />)
  onDone && onDone()
}

/* ============================ import from Hevy API ============================ */
// The key lives in React state for this sheet only — dismissed with the sheet, never
// written to the store / localStorage / the server. After a successful fetch the user
// picks workouts and/or weigh-ins before anything is merged.

export function importFromHevy() {
  ui().openSheet(close => <HevyImportSheet close={close} />)
}

function hevyProgressLabel(p) {
  if (!p) return t('Fetching from Hevy…')
  if (p.stage === 'templates') return t('Fetching exercises… ({0}/{1})', p.page, p.pageCount)
  if (p.stage === 'workouts') return t('Fetching workouts… ({0}/{1})', p.page, p.pageCount)
  if (p.stage === 'routines') return t('Fetching routines… ({0}/{1})', p.page, p.pageCount)
  if (p.stage === 'body') return t('Fetching weigh-ins… ({0}/{1})', p.page, p.pageCount)
  if (p.stage === 'parse') return t('Matching exercises…')
  return t('Fetching from Hevy…')
}

function HevyImportSheet({ close }) {
  const st = useStore(s => s.S)
  const [apiKey, setApiKey] = useState('')
  const [busy, setBusy] = useState(false)
  const [progress, setProgress] = useState(null)
  const [payload, setPayload] = useState(null) // { workouts, routines, bodyweight, raw }
  const [choices, setChoices] = useState(freshChoices)
  // Read again from what Hevy sent when a choice changes (#931, #849); the key is long gone.
  const view = useMemo(() => {
    if (!payload || !choicesChanged(choices)) return payload
    try { return parseHevyAccount(payload.raw, choiceOpts(S(), choices)) } catch { return payload }
  }, [payload, choices])
  const [wantWorkouts, setWantWorkouts] = useState(true)
  const [wantRoutines, setWantRoutines] = useState(true)
  const [wantBody, setWantBody] = useState(true)
  const keyRef = useRef(null)

  // Drop the key from memory when the sheet goes away (unmount or successful import).
  useEffect(() => () => { setApiKey('') }, [])

  const wipeKey = () => { setApiKey(''); if (keyRef.current) keyRef.current.value = '' }

  const fetchAccount = async () => {
    const key = apiKey.trim()
    if (!key) { toast(t('Paste your Hevy API key first')); return }
    setBusy(true)
    setProgress({ stage: 'templates', page: 1, pageCount: 1 })
    setPayload(null)
    try {
      const data = await importHevyData(key, { ...choiceOpts(S(), freshChoices()), onProgress: setProgress })
      wipeKey()
      const empty = !data.workouts.workouts.length && !data.routines.routines.length && !data.bodyweight.bodyweight.length
      if (empty) {
        toast(t('Nothing to import from Hevy'))
        return
      }
      setWantWorkouts(!!data.workouts.workouts.length)
      setWantRoutines(!!data.routines.routines.length)
      setWantBody(!!data.bodyweight.bodyweight.length)
      setChoices(freshChoices())
      setPayload(data)
    } catch (e) {
      if (e instanceof HevyApiError && e.message === 'auth') toast(t('That Hevy API key was refused'))
      else if (e instanceof HevyApiError && e.message === 'rate-limit') toast(t('Hevy is rate-limiting requests. Wait a minute and try again'))
      else if (e instanceof HevyApiError && e.message === 'empty') toast(t('Paste your Hevy API key first'))
      else toast(t('Couldn’t reach Hevy. Check the key and try again'))
    } finally {
      setBusy(false)
      setProgress(null)
    }
  }

  const doImport = () => {
    if (!view) return
    const payload = view
    const parts = []
    let addedW = 0, addedR = 0, addedB = 0
    update(s => {
      if (wantWorkouts && payload.workouts.workouts.length) {
        const res = mergeImport(s, payload.workouts)
        addedW = res.added
        parts.push(tn('{0} workout imported', '{0} workouts imported', res.added))
      }
      if (wantRoutines && payload.routines.routines.length) {
        const res = mergeHevyRoutines(s, payload.routines)
        addedR = res.added
        parts.push(tn('{0} routine imported', '{0} routines imported', res.added))
      }
      if (wantBody && payload.bodyweight.bodyweight.length) {
        const res = mergeImport(s, payload.bodyweight)
        addedB = res.added
        parts.push(tn('{0} weigh-in imported', '{0} weigh-ins imported', res.added))
      }
      rememberPicks(s, choices.picks)
    })
    close()
    if (!addedW && !addedR && !addedB) toast(t('Nothing new to import'))
    else toast(parts.join(' · '))
  }

  if (!payload) {
    return <>
      <h3>{t('Import from Hevy')}</h3>
      <div className="muted small" style={{ marginBottom: 14, lineHeight: 1.5 }}>
        {t('Pull your history with a Hevy Pro API key. The key is only used for this import and is not saved.')}
      </div>
      <label className="small dim" style={{ display: 'block', marginBottom: 6 }}>{t('Hevy API key')}</label>
      <TextField
        ref={keyRef}
        type="password"
        autoComplete="off"
        spellCheck={false}
        placeholder="xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx"
        value={apiKey}
        disabled={busy}
        onChange={e => setApiKey(e.target.value)}
        onKeyDown={e => { if (e.key === 'Enter' && !busy) fetchAccount() }}
      />
      <div className="small" style={{ margin: '10px 0 16px', lineHeight: 1.45 }}>
        <a href={HEVY_DEV_SETTINGS} target="_blank" rel="noopener noreferrer">{t('Get your API key')}</a>
        <span className="dim"> · {t('Hevy → Settings → Developer')}</span>
      </div>
      {busy && <div className="small dim" style={{ marginBottom: 12 }}>{hevyProgressLabel(progress)}</div>}
      <Button variant="primary" onClick={fetchAccount} disabled={busy || !apiKey.trim()}>
        {busy ? t('Fetching from Hevy…') : t('Fetch from Hevy')}
      </Button>
      <div style={{ height: 8 }} />
      <Button variant="ghost" className="dim" onClick={close} disabled={busy}>{t('Cancel')}</Button>
    </>
  }

  const w = view.workouts
  const r = view.routines
  const b = view.bodyweight
  const haveW = w.workouts.filter(x => st.workouts.some(y => y.d === x.d)).length
  const freshW = w.workouts.length - haveW
  const haveB = b.bodyweight.filter(x => importHasWeighIn(st, x)).length
  const freshB = b.bodyweight.length - haveB
  // Routines are always added as new copies (same as plan import).
  const freshR = r.routines.length
  const canImport = (wantWorkouts && freshW > 0) || (wantRoutines && freshR > 0) || (wantBody && freshB > 0)
  const unmatched = [...new Set([
    ...(wantWorkouts ? w.unmatchedNames : []),
    ...(wantRoutines ? r.unmatchedNames : []),
  ])].sort()
  const counts = hevySummaryCounts(w, r, { workouts: wantWorkouts, routines: wantRoutines })

  return <>
    <h3>{t('Import from Hevy')}</h3>
    <div className="muted small" style={{ marginBottom: 12 }}>
      {w.from && (w.from === w.to ? fmtDate(w.from, true) : fmtDate(w.from, true) + ' – ' + fmtDate(w.to, true))}
      {!w.from && b.from && (b.from === b.to ? fmtDate(b.from, true) : fmtDate(b.from, true) + ' – ' + fmtDate(b.to, true))}
    </div>

    <div className="tiles" style={{ textAlign: 'start' }}>
      <div className="tile"><div className="l">{t('Workouts')}</div><div className="v v-sm">{w.workouts.length}</div></div>
      <div className="tile"><div className="l">{t('Routines')}</div><div className="v v-sm">{r.routines.length}</div></div>
      <div className="tile"><div className="l">{t('Exercises matched')}</div><div className="v v-sm">{counts.matched}</div></div>
      <div className="tile"><div className="l">{t('Added as your own')}</div><div className="v v-sm">{counts.created}</div></div>
    </div>

    {w.workouts.length > 0 && <div className="row between" style={{ padding: '10px 2px', borderTop: '1px solid var(--sep)', gap: 12 }}>
      <div>
        <div className="tt" style={{ fontSize: 'var(--fs-subhead)' }}>{t('Import workouts')}</div>
        <div className="small dim">{t('{0} new · {1} days already here', freshW, haveW)}</div>
      </div>
      <Switch checked={wantWorkouts} onChange={setWantWorkouts} />
    </div>}
    {r.routines.length > 0 && <div className="row between" style={{ padding: '10px 2px', borderTop: '1px solid var(--sep)', gap: 12 }}>
      <div>
        <div className="tt" style={{ fontSize: 'var(--fs-subhead)' }}>{t('Import routines')}</div>
        <div className="small dim">{t('{0} routines · {1} exercises, added as new plans', freshR, r.exerciseCount)}</div>
      </div>
      <Switch checked={wantRoutines} onChange={setWantRoutines} />
    </div>}
    {b.bodyweight.length > 0 && <div className="row between" style={{ padding: '10px 2px', borderTop: '1px solid var(--sep)', borderBottom: '1px solid var(--sep)', gap: 12, marginBottom: 8 }}>
      <div>
        <div className="tt" style={{ fontSize: 'var(--fs-subhead)' }}>{t('Import weigh-ins')}</div>
        <div className="small dim">{t('{0} new · {1} days already here', freshB, haveB)}</div>
      </div>
      <Switch checked={wantBody} onChange={setWantBody} />
    </div>}
    {!b.bodyweight.length && <div style={{ borderBottom: '1px solid var(--sep)', marginBottom: 8 }} />}

    {(w.converted || r.converted) && <div className="small" style={{ color: 'var(--gold-ink)', marginBottom: 10 }}>
      {t('Hevy stores weights in kg, so they’ll be converted to {0}.', st.unit)}
    </div>}
    {wantWorkouts && (w.rirSets + w.rpeSets) > 0 && <div className="small dim" style={{ marginBottom: 10 }}>
      {effortLine(effortOf(st), w.rirSets || w.rpeSets, w.rirSets ? 'RIR' : 'RPE')}
    </div>}
    {unmatched.length > 0 && <>
      <h4 className="sec">{t('Not in the library, so they’re added as your own exercises')}</h4>
      <div className="mchips" style={{ marginBottom: 12 }}>
        {unmatched.slice(0, 12).map(n => <span key={n} className="mchip capitalize">{n}</span>)}
        {unmatched.length > 12 && <span className="mchip">+{unmatched.length - 12}</span>}
      </div>
    </>}
    {(wantWorkouts || wantRoutines) && <ImportChoicesFor parsed={wantWorkouts ? w : { names: [] }} plans={wantRoutines ? r : null}
      bounds={payload.workouts} choices={choices} setChoices={setChoices} st={st} />}

    <Button variant="primary" onClick={doImport} disabled={!canImport}>
      {canImport ? t('Import') : t('Nothing new to import')}
    </Button>
    <div style={{ height: 8 }} />
    <Button variant="ghost" className="dim" onClick={() => { setPayload(null); wipeKey() }}>{t('Back')}</Button>
  </>
}

/* ============================ target weight ============================ */
// `ink`: the text-safe pair (--acc-ink / --red-ink, 4.5:1 on the light theme) for small text.
export function bwDeltaColor(delta, currentW, ink = false) {
  if (!delta) return 'var(--label-2)'
  if (!S().targetW) return 'var(--label)'
  const up = S().targetW > currentW
  return (delta > 0) === up ? (ink ? 'var(--acc-ink)' : 'var(--acc)') : (ink ? 'var(--red-ink)' : 'var(--red)')
}
function GoalSheet({ close }) {
  const st = S()
  const bw = lastBW(st)
  const [v, setV] = useState(st.targetW || (bw ? bw.w : 70))
  return <>
    <h3>{t('Target weight')}</h3>
    <div className="muted small">{t('Your goal is drawn as a line through the weight charts, and gains/losses are colored by whether they move toward it.')}</div>
    <WeightInput value={v} setValue={setV} unit={st.unit} />
    <div style={{ height: 14 }} />
    <Button variant="primary" onClick={() => {
      const n = Math.round((v || 0) * 10) / 10
      if (!n || n <= 0) { toast(t('Enter a valid weight')); return }
      if (bwTooHeavy(n, st.unit)) return
      update(s => { s.targetW = n }); close()
      const b = lastBW(S()); toast(t('Goal set: {0}', fmtNum(n) + ' ' + st.unit) + (b ? ' (' + t('{0} to go', fmtNum(Math.abs(n - b.w))) + ')' : ''))
    }}>{t('Save goal')}</Button>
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

/* ============================ left out of statistics (R10) ============================ */
// A test lift, a rehab movement or a one-off class that would skew the charts (lib/stats-exclude.js).
// Per exercise, not per plan, so it writes straight to S.exStatsOff like the weight unit below.
function StatsOffRow({ ex }) {
  const st = useStore(s => s.S)
  const on = isStatsExcluded(st, ex.id)
  return <div className="sect-b" style={{ margin: '8px 0 18px' }}>
    <Row icon="chart" iconTint="var(--orange)" title={t('Leave out of statistics')}
      subtitle={t('Its sets stay in History and still move your weights. Records, rankings and statistics skip them; coaching and trainers still see the work.')}>
      <Switch checked={on} aria-label={t('Leave out of statistics')} onChange={v => update(s => { s.exStatsOff = withStatsOff(s.exStatsOff, ex.id, v) })} />
    </Row>
  </div>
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
  return <>
    <Segmented className="seg-inline" value={value} onChange={onChange}
      options={[{ value: 'as', label: t('As entered') }, { value: 'each', label: t('Each') }, { value: 'total', label: t('Both') }]} />
    <div className="small dim" style={{ margin: '8px 0 18px' }}>
      {value === 'each' ? (one ? t('The weight of the one you hold. One arm, so it counts once.') : t('The weight of one, so 20 means 20 in each hand. Volume counts both.'))
        : value === 'total' ? t('Both together, so 40 means two 20s.')
          : t('Counted as you type it, the way it always was.')}
    </div>
  </>
}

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
    <textarea className="input" rows={4} autoFocus inputMode="decimal" value={text} onChange={e => setText(e.target.value)}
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
//
// A machine can also use one of the gym's shared stacks (N22, lib/dumbbells.js): a cable tower set
// up once in Settings, Equipment. While it is picked here the exercise steps through that stack,
// shown read-only, and its own list waits underneath for the day the link goes.
function StackEditor({ ex }) {
  // Listed in the exercise's own unit (#657), and kept in it: the stack carries its unit.
  const st = exView(useStore(s => s.S), ex.id)
  const unit = st.unit === 'lb' ? 'lb' : 'kg'
  const list = stackOf(st, ex.id)
  const named = namedStacksOf(st)
  const ref = stackRefOf(st, ex.id)
  const shared = ref ? named.find(n => n.id === ref) : null
  const save = ws => update(s => { s.stackWeights = withStack({ unit, stackWeights: s.stackWeights }, ex.id, ws) })
  const link = id => update(s => { s.stackWeights = withStackRef(s, ex.id, id || null) })
  // This list, made into a shared stack this exercise is on: the quick way to the second exercise.
  const share = () => {
    const id = 'st-' + uid()
    update(s => {
      s.stacks = withNamedStack({ unit, stacks: s.stacks }, id, { name: t('Stack {0}', named.length + 1), weights: list })
      s.stackWeights = withStackRef(s, ex.id, id)
    })
    sharedStackSheet(id)
  }
  return <>
    <GymOfList kind="stackWeights" exId={ex.id} />
    {named.length > 0 && <div className="list menu-list" style={{ marginBottom: 10 }}>
      <SelectRow icon="list" title={t('Shared stacks')} sheetTitle={t('Shared stacks')} value={ref || ''} onChange={link}
        options={[{ value: '', label: t('Its own list') }, ...named.map(n => ({ value: n.id, label: stackName(n) }))]} />
    </div>}
    {shared
      ? <>
        <div className="small dim" style={{ marginBottom: 10 }}>{t('From {0}. A change there applies to every exercise on it.', stackName(shared))}</div>
        <div className="chips" style={{ flexWrap: 'wrap', overflow: 'visible', touchAction: 'auto', marginBottom: 12 }}>
          {shared.weights.map(w => <span key={w} className="chip on nocap">{fmtPlate(w)}</span>)}
        </div>
        {!shared.weights.length && <div className="small dim" style={{ marginBottom: 12 }}>{t('No weights yet, so the exercises on it step by their increment as usual.')}</div>}
        <Button icon="pencil" onClick={() => sharedStackSheet(shared.id)} style={{ marginBottom: 8 }}>{t('Edit')}</Button>
        <div style={{ height: 10 }} />
      </>
      : <>
        <StackWeightsEditor list={list} unit={unit} save={save} />
        {list.length > 0 && <Button icon="list" onClick={share} style={{ marginBottom: 8 }}>{t('Share this list with other exercises')}</Button>}
        <div style={{ height: 10 }} />
      </>}
  </>
}

// What a shared stack is called: its name, else "Weight stack".
const stackName = n => (n?.name || t('Weight stack'))

// The list editor of a stack (#688, #926): the chips, one weight at a time, several pasted at once,
// and the quick fill. For an exercise's own list and for a shared stack alike; `save` stores, and
// `empty` is the line shown while there are no weights.
function StackWeightsEditor({ list, unit, save, empty }) {
  const [draft, setDraft] = useState(null)
  const [first, setFirst] = useState(null)
  const [step, setStep] = useState(null)
  const [count, setCount] = useState(null)
  const add = () => {
    const w = cleanWeights([draft])[0]
    if (!w) { toast(t('Enter a valid weight')); return }
    save([...list, w])
    setDraft(null)
  }
  // The quick fill stays after the first block (#926): a stack with a second, finer run on top
  // (LifeFitness and friends) is two fills, the second one added to the first.
  const fill = () => {
    const ws = stackFromStep(first, step, count || 10)
    if (!ws.length) { toast(t('Enter a valid weight')); return }
    save(list.length ? [...list, ...ws] : ws)
    if (list.length) { setFirst(null); setStep(null); setCount(null) }
  }
  return <>
    <div className="small dim" style={{ marginBottom: 10 }}>
      {t('The weights this machine really has, odd steps and all. Progression, deloads, warm-ups and the + and − buttons land only on these.')}
    </div>
    {list.length > 0
      ? <div className="chips" style={{ flexWrap: 'wrap', overflow: 'visible', touchAction: 'auto', marginBottom: 12 }}>
        {list.map(w => <button key={w} className="chip on nocap" aria-label={t('Remove {0}', fmtPlate(w) + ' ' + unit)}
          onClick={() => save(list.filter(x => x !== w))}>{fmtPlate(w)} <Icon name="xmark" /></button>)}
      </div>
      : <div className="small dim" style={{ marginBottom: 12 }}>{empty || t('No list yet, so this exercise steps by its increment as usual.')}</div>}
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
    {list.length > 0 && <div className="small dim" style={{ margin: '6px 0 8px' }}>{t('Add an even run on top:')}</div>}
    <>
      <div className="row" style={{ gap: 8, marginBottom: 8 }}>
        <NumberField className="input" decimal value={first ?? ''} onChange={setFirst} aria-label={nameIn(t('Weight stack'), t('First ({0})', unit))} placeholder={t('First ({0})', unit)} />
        <NumberField className="input" decimal value={step ?? ''} onChange={setStep} aria-label={nameIn(t('Weight stack'), t('Step ({0})', unit))} placeholder={t('Step ({0})', unit)} />
      </div>
      <div className="row" style={{ gap: 8, marginBottom: 8 }}>
        <NumberField className="input" value={count ?? ''} onChange={setCount} aria-label={t('How many')} placeholder={t('How many')} />
        <Button onClick={fill} style={{ flex: '0 0 auto', width: 'auto' }}>{list.length ? t('Add these') : t('Fill in')}</Button>
      </div>
    </>
    {list.length > 0 && <Button variant="danger" onClick={() => save([])} style={{ marginBottom: 8 }}>{t('Clear the list')}</Button>}
  </>
}

// Settings, Equipment, Shared stacks (N22, lib/dumbbells.js): the active gym's named stacks, one
// cable tower set up once for every exercise on it. Each is opened to name it, edit its weights
// and see which exercises use it; the exercises pick it under their Weight stack.
function SharedStacksSheet({ close }) {
  const S = useStore(s => s.S)
  const unit = S.unit === 'lb' ? 'lb' : 'kg'
  const named = namedStacksOf(S)
  const add = () => {
    const id = 'st-' + uid()
    update(s => { s.stacks = withNamedStack(s, id, { name: t('Stack {0}', named.length + 1), weights: [] }) })
    sharedStackSheet(id)
  }
  return <>
    <h3>{t('Shared stacks')}</h3>
    <GymOfList kind="stacks" copy={false} />
    <div className="muted small" style={{ marginBottom: 14 }}>
      {t('Set up a stack once, then pick it on each exercise that uses it. Change it here and they all follow.')}
    </div>
    {named.length > 0 && <div className="list menu-list" style={{ marginBottom: 12 }}>
      {named.map(n => <Row key={n.id} icon="list" title={stackName(n)} accessory="chevron" onClick={() => sharedStackSheet(n.id)}
        subtitle={[n.weights.length ? n.weights.map(fmtPlate).join(' · ') + ' ' + unit : '', exCount(exercisesOnStack(S, n.id).length)].filter(Boolean).join(' · ')} />)}
    </div>}
    <Button icon="plus" onClick={add} style={{ marginBottom: 8 }}>{t('New stack')}</Button>
    <Button variant="primary" onClick={close}>{t('Done')}</Button>
  </>
}
export const sharedStacksSheet = () => ui().openSheet(close => <SharedStacksSheet close={close} />)

// One shared stack: its name, its weights (the same editor as a machine's own list) and the
// exercises on it, each of which can be taken off. Deleting it sends them back to their own lists.
function SharedStackSheet({ id, close }) {
  const S = useStore(s => s.S)
  const unit = S.unit === 'lb' ? 'lb' : 'kg'
  const n = namedStackOf(S, id)
  const [name, setName] = useState(null)
  if (!n) return <><h3>{t('Shared stacks')}</h3><Button variant="primary" onClick={close}>{t('Done')}</Button></>
  const save = ws => update(s => { s.stacks = withNamedStack(s, id, { weights: ws }) })
  const rename = v => update(s => { s.stacks = withNamedStack(s, id, { name: v }) })
  const users = exercisesOnStack(S, id)
  const remove = () => confirmSheet({
    title: t('Delete “{0}”?', stackName(n)), message: t('Exercises on it go back to their own lists.'), confirmText: t('Delete'), danger: true,
    onConfirm: () => { update(s => { s.stacks = withoutNamedStack(s, id) }); close() },
  })
  return <>
    <h3>{stackName(n)}</h3>
    <TextField className="input" value={name ?? n.name} maxLength={STACK_NAME_MAX} aria-label={t('Name')} placeholder={t('Name')}
      onChange={e => { setName(e.target.value); if (e.target.value.trim()) rename(e.target.value) }} onBlur={() => setName(null)} style={{ marginBottom: 12 }} />
    <StackWeightsEditor list={n.weights} unit={unit} save={save}
      empty={t('No weights yet, so the exercises on it step by their increment as usual.')} />
    <h4 className="sec">{t('Used by')}</h4>
    {users.length > 0
      ? <div className="chips" style={{ flexWrap: 'wrap', overflow: 'visible', touchAction: 'auto', marginBottom: 12 }}>
        {users.map(exId => <button key={exId} className="chip nocap" aria-label={t('Remove {0}', exerciseNameText(exOr(exId)))}
          onClick={() => update(s => { s.stackWeights = withStackRef(s, exId, null) })}>{exerciseNameText(exOr(exId))} <Icon name="xmark" /></button>)}
      </div>
      : <div className="small dim" style={{ marginBottom: 12 }}>{t('No exercise uses it yet. Pick it under Weight stack on an exercise.')}</div>}
    <Button variant="danger" icon="trash" onClick={remove} style={{ marginBottom: 8 }}>{t('Delete')}</Button>
    <Button variant="primary" onClick={close}>{t('Done')}</Button>
  </>
}
const sharedStackSheet = id => ui().openSheet(close => <SharedStackSheet id={id} close={close} />)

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
// exercise's machine stack, offered only from a gym that has one. `copy` false shows the gym only:
// the shared stacks (N22) are not copied whole, since this gym's exercises link to its own by id.
function GymOfList({ kind, exId = null, copy: canCopy = true }) {
  const S = useStore(s => s.S)
  const gym = activeGym(S)
  if (!gym) return null
  const others = canCopy ? gymsOf(S).filter(p => p.id !== gym.id && (exId == null || gymHasStack(S, p.id, exId))) : []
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
  const [w, setW] = useState(best ? best.w : (st.exWeights[ex.id] || {}).w || 20)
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
    out.push({ key: out.length, label, ...extra })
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
        other: rest.map(m => ({ slug: m.slug, label: m.label, pct: pctOf(m.slug) })),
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

// Last time's top set: the heaviest work set, more reps breaking a tie (a warm-up never speaks
// for the session). Read as the log reads it (setLabel), so a run or a hold says itself.
function lastTopSet(exId, last, st) {
  const work = (last?.sets || []).filter(x => !isWarmupRow(x))
  if (!work.length) return ''
  const top = work.reduce((a, x) => ((+x.w || 0) > (+a.w || 0) || ((+x.w || 0) === (+a.w || 0) && (+x.r || 0) > (+a.r || 0)) ? x : a))
  return setLabel(exId, top, last.target, speedUnitOf(st))
}

// The picture at the top, and which one shows: Video (a demonstration clip), Steps (photos of the
// movement, start to end), the catalogue's Animation, and Yours (your own photo or video, lib/ex-media.js).
// Only what the exercise has is offered; with one there is no switch. Video and Steps come from
// catalogue/demos and catalogue/photos (components/ExercisePictures.jsx), free licences, credited
// under each file. Animation / Yours is the same choice the flip on the picture made, and is kept
// (setExMediaShow); Video / Steps hold for the session, so the next sheet opens on them too.
let demoPick = null
function ExerciseMediaSwitch({ ex }) {
  const entry = useStore(s => (ex && !isCustomEx(ex) ? s.S.exMedia?.[ex.id] : undefined))
  const own = !isCustomEx(ex) && entry ? exMediaOf({ exMedia: { [ex.id]: entry } }, ex.id) : null
  const demo = useDemoMedia(ex)
  const hasSteps = !!demo && (demo.sequences.length > 0 || demo.steps.length > 0)
  const [pick, setPick] = useState(demoPick)
  const segs = [
    demo?.video && { value: 'video', label: t('Video') },
    hasSteps && { value: 'steps', label: t('Steps') },
    ex.gif && { value: 'stock', label: t('Animation') },
    own && { value: 'own', label: t('Yours') },
  ].filter(Boolean)
  const picture = own && (own.show === 'own' || !ex.gif) ? 'own' : 'stock'
  const showing = segs.some(sg => sg.value === pick) ? pick : picture
  const choose = v => {
    if (v === 'video' || v === 'steps') { demoPick = v; setPick(v); return }
    demoPick = null; setPick(null)
    update(s => { setExMediaShow(s, ex.id, v) })
  }
  return <>
    {segs.length > 1 && <Segmented className="ex-media-seg" options={segs} value={showing} onChange={choose} />}
    {showing === 'video' || showing === 'steps'
      ? <ExercisePictures ex={ex} only={showing} media={demo} />
      : <Media ex={ex} noFlip />}
  </>
}

// The exercise sheet (Ironvane redesign, step 4): learn it, see your numbers, then act. The name
// and its tags; the picture; Last · Best · estimated 1RM; one block for how to do it (the
// description, the steps and the YouTube search together, where they were two blocks far apart);
// Add to this workout and Add to my plan as the main buttons; everything you set once for the
// exercise folded under "Setup for this exercise"; Merge and Delete at the very end, apart (P6).
// The form guidance and its text (EP23), fetched the first time an exercise sheet opens. It
// renders nothing for an exercise without a guide.
const ExerciseGuide = lazy(() => import('./components/ExerciseGuide.jsx'))

function ExerciseDetail({ ex, close }) {
  useLang() // the description and steps arrive in their own chunk the first time a sheet asks
  // The best and last time in the exercise's own weight unit (#657).
  const st = exView(useStore(s => s.S), ex.id)
  const last = lastEntryFor(st, ex.id)
  const best = bestWeightFor(st, ex.id, currentDbLoad(st, ex.id))
  const active = useStore(s => s.S.active)
  const inWorkout = !!active && (active.entries || []).some(e => e?.id === ex.id)
  const nfcOK = useNfcSupported()
  // Merge into… is offered for your own exercise, or a catalogue one with something logged or
  // planned to move.
  const canMerge = !ex.missing && (isCustomEx(ex) || (() => { const p = mergePreview(st, ex.id, null); return p.workouts + p.routines > 0 })())
  const [showOther, setShowOther] = useState(false)
  const [setup, setSetup] = useState(false)
  const [calc, setCalc] = useState(false)
  // No one-rep max on an assistance machine: the load is the help you were given, so the
  // calculator would answer "your 1RM is 23 kg" about a number that gets smaller as you get
  // stronger (issue #232). Cardio has none for the same kind of reason.
  const hasOrm = !isCardio(ex) && !isAssisted(ex)
  const orm = hasOrm ? best1RM(st, ex.id) : null
  const lastVal = last ? lastTopSet(ex.id, last, st) : ''
  const reps = modeOf({ id: ex.id }) === 'reps'
  const steps = instrFor(ex)
  const desc = descFor(ex)
  const yt = youtubeSearchUrl(ex)
  const addHere = () => {
    if (!useStore.getState().S.active) return
    if (addExerciseToSession(ex.id) < 0) return
    closeThenNav(close, '/workout')
    toast(t('“{0}” added', exerciseNameText(ex)))
  }
  const startWith = () => {
    const now = S()
    startBuiltSession([freestyleConfig(sessionHistory(now), { id: ex.id, ...pickedExerciseConfig(ex.id, undefined, now) })], null, close)
  }
  return <>
    <div className="row between" style={{ gap: 8, alignItems: 'flex-start' }}>
      <h3 className={'exdetail-name ' + exerciseNameClass(ex)}>{exerciseNameFor(ex)}</h3>
      <FavButton id={ex.id} />
    </div>
    <div className="row" style={{ gap: 6, flexWrap: 'wrap', margin: '2px 0 10px' }}>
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
    <ExerciseMediaSwitch ex={ex} />
    {/* Your numbers, one tile each. Last opens the history; the estimated 1RM opens the
        calculator for a set you have not done (issue #18), so it is there before any history.
        Each button's name starts with the words on it and then says where it leads, so someone
        speaking the words they see reaches it (WCAG 2.5.3; axe label-content-name-mismatch). */}
    {(last || best > 0 || hasOrm) && <div className="ex-nums" style={{ '--n': hasOrm ? 3 : 2 }}>
      <button type="button" className="ex-num" disabled={!last} aria-label={nameIn(t('Last') + ' ' + (lastVal || '–'), t('History'))}
        onClick={() => exerciseHistorySheet(ex.id)}>
        <span className="ex-num-l">{t('Last')}{last && <Icon name="chevronRight" />}</span>
        <bdi dir="ltr" className="ex-num-v">{lastVal || '–'}</bdi>
      </button>
      <div className="ex-num">
        <span className="ex-num-l">{t('Best')}</span>
        <bdi dir="ltr" className="ex-num-v">{best > 0 ? fmtWeight(best, st.unit) : '–'}</bdi>
      </div>
      {hasOrm && <button type="button" className={'ex-num' + (calc ? ' on' : '')} aria-expanded={calc}
        aria-label={nameIn(t('Est. 1RM') + ' ' + (orm ? fmtNum(orm.est) + ' ' + st.unit : '–'), t('Estimated 1RM'))} onClick={() => setCalc(c => !c)}>
        <span className="ex-num-l">{t('Est. 1RM')}<Icon name={calc ? 'chevronUp' : 'chevronDown'} /></span>
        <bdi dir="ltr" className="ex-num-v">{orm ? fmtNum(orm.est) + ' ' + st.unit : '–'}</bdi>
      </button>}
    </div>}
    {hasOrm && calc && <div className="ex-calc"><OneRM ex={ex} /></div>}
    {/* Beginner to Elite for the main lifts, from the best estimated 1RM against body weight
        (lib/strength-level.js). Hidden without a weigh-in. */}
    <StrengthLevelBlock exId={ex.id} />
    {/* How to do it, in one place: what the exercise is, its steps, and a YouTube search opened
        after the tap and only then (lib/youtube.js). */}
    {(desc || steps.length > 0 || yt) && <div className="ex-learn">
      <h4 className="sec">{t('How to')}{steps.length > 0 && getLang() !== 'en' && !instrTranslated(ex) && <span className="dim" style={{ textTransform: 'none', letterSpacing: 0 }}> · {t('instructions in English')}</span>}</h4>
      {desc && <div className="exnote">{desc}</div>}
      {steps.length > 0 && <ol className="steps-list">{steps.map((x, i) => <li key={i}>{x}</li>)}</ol>}
      {/* Form guidance for the exercises that have it (EP23): cues, common mistakes, where to
          feel it, and the way to an easier or harder version. Its text arrives on demand. */}
      <Suspense fallback={null}>
        <ExerciseGuide ex={ex} onOpen={other => { close(); exerciseDetailSheet(other) }} />
      </Suspense>
      {yt && <Button variant="ghost" icon="play" className="ex-yt" onClick={() => openExternal(yt)}>{t('Watch on YouTube')}</Button>}
    </div>}
    {/* The main actions. In a workout that already has it, there is nothing to add: the plan is. */}
    <div className={'ex-acts' + (inWorkout ? ' one' : '')}>
      {!inWorkout && (active
        ? <Button variant="primary" onClick={addHere}>{t('Add to this workout')}</Button>
        : <Button variant="primary" onClick={startWith}>{t('Start workout')}</Button>)}
      <Button variant={inWorkout ? 'primary' : 'tinted'} onClick={() => addToRoutineSheet(ex)}>{t('Add to my plan')}</Button>
    </div>
    <FormVideosSection exId={ex.id} />
    {/* The community library: where a copy came from, and tips from people on this server. */}
    <CommunityBits ex={ex} />
    {/* Left out of statistics and records (R10): every kind of exercise, a class or a run too.
        In view, not folded under Setup: people looking for it did not think to open that. */}
    {!ex.missing && <StatsOffRow ex={ex} />}
    {/* What you set once for this exercise, folded: it was most of the sheet. The tour's
        "its own page" stop points here (lib/tour.js, c-unit). */}
    <div className="ex-setup" data-tour="ex-unit">
      <button type="button" className="ex-setup-h" aria-expanded={setup} onClick={() => setSetup(o => !o)}>
        <span className="ex-setup-m"><span className="ex-setup-t">{t('Setup for this exercise')}</span>
          <span className="ex-setup-s">{t('Weight unit, plates and bar, other names, your media')}</span></span>
        <Icon name={setup ? 'chevronUp' : 'chevronDown'} />
      </button>
      {setup && <div className="ex-setup-b">
        {isCustomEx(ex) && <Button icon="pencil" style={{ marginBottom: 8 }} onClick={() => { close(); customExSheet(ex) }}>{t('Edit')}</Button>}
        {reps && <>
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
        <ExerciseAliasesEditor key={ex.id} ex={ex} />
        {/* Your own photo or video on a built-in exercise (#259, #534): shown instead of the
            animation or beside it, private to your account (components/OwnExerciseMedia.jsx). */}
        <OwnExerciseMedia ex={ex} />
        {/* A sticker on the machine that jumps to this exercise in a workout (components/Nfc.jsx). */}
        {nfcOK && !ex.missing && <Button icon="nfc" style={{ marginTop: 8 }} onClick={() => nfcExerciseSheet(ex)}>{t('Write NFC sticker for this exercise')}</Button>}
      </div>}
    </div>
    {/* The catalogue is community-edited (catalogue/README.md): a wrong muscle, a clumsy step or a
        missing translation is one tap from an issue that already names the exercise. */}
    {!isCustomEx(ex) && !ex.missing && <a className="small dim exfix-link" target="_blank" rel="noopener"
      href={'https://github.com/DuarteSantos8/openGym/issues/new?template=exercise.yml&exercise=' + encodeURIComponent(ex.id + ', ' + ex.n)}>
      <Icon name="pencil" /> {t('Suggest a fix for this exercise')}</a>}
    {/* The end of the sheet: what makes this exercise go away. Merge into… (#656,
        lib/exercise-merge.js) moves its history and plans onto another and then deletes or hides
        it, so it sits here with Delete, above it (1.4.5 features pass). Delete stays the last
        row, red and on its own (P6). Both ask. */}
    {canMerge && <div className="sect-b ex-del">
      <button type="button" className="lrow tap" onClick={() => mergeExerciseFlow(ex, close)}>
        <Icon name="merge" className="ex-del-i ex-merge-i" /><span className="lrow-m"><span className="lrow-t">{t('Merge into…')}</span></span>
      </button>
    </div>}
    {isCustomEx(ex) && <div className="sect-b ex-del">
      <button type="button" className="lrow tap danger" onClick={() => deleteCustomEx(ex, close)}>
        <Icon name="trash" className="ex-del-i" /><span className="lrow-m"><span className="lrow-t">{t('Delete exercise')}</span></span>
      </button>
    </div>}
  </>
}
export const exerciseDetailSheet = ex => ui().openSheet(close => <ExerciseDetail ex={ex} close={close} />)

/* ============================ exercise history ============================ */
// What you did on this exercise before, reachable mid-workout (issue #43): the curve first,
// then the last sessions set by set, so the question "what did I do last month" is answered
// without leaving the workout for Stats. Derived once per log change — the sheet re-renders on
// every store tick while a session runs, and LineChart drops its hover whenever `points`
// changes identity, so a series rebuilt per render would lose the tooltip under your finger.
function ExerciseHistory({ exId }) {
  // The exercise's sets, chart, best and 1RM in its own weight unit (#657); the volume line of a
  // session is this exercise's own, so it follows the same unit.
  const raw = useStore(s => s.S)
  const full = exView(raw, exId)
  // An exercise kept per gym (#988) can show one gym or brand at a time, or all of them.
  const places = useMemo(() => (isGymSplit(full, exId) ? placesOf(full, exId) : []), [full.workouts, full.exGym, exId])
  const [place, setPlace] = useState('')
  const placeOn = places.some(p => p.key === place) ? place : ''
  const st = useMemo(() => onlyPlace(full, exId, placeOn), [full, exId, placeOn])
  const ex = exOr(exId)
  const h = useMemo(() => exerciseHistory(st, exId), [st.workouts, exId, st.volumeWarmups])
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
  // Its own records stay (B11, KEEP-LOCAL); they are only labelled as left out of statistics,
  // here and beside each records block below.
  const excluded = isStatsExcluded(raw, exId)
  // The records of a hold, a carry or cardio (R4, lib/motion-records.js): the longest hold, the
  // longest distance and duration and the best pace, each with the day it was first reached.
  const motionList = motionRecordList(st, exId)
  const motionCfg = h.sessions.find(s => s.mode === 'distance')?.target
  // The trophies each set of a session earned, against the sessions before it: rep work, and
  // holds, carries and cardio (R4) alike. The block goes along, wherever the session stored it,
  // so a mobility or cool-down block (N19) earns none.
  const recsOf = s => {
    if (!liveRecordsOn(st)) return []
    const wk = st.workouts.find(x => x.id != null && x.id === s.id)
    return wk ? savedEntryRecords(st, wk, { id: exId, ...(s.target ? { target: s.target } : {}), ...(s.block ? { block: s.block } : {}), sets: s.sets }, { as: currentDbLoad(st, exId), formula }) : []
  }
  const tail = s => [
    s.volume > 0 && t('Volume') + ' ' + fmtVol(s.volume, st.unit),
    s.e1rm != null && t('Est. 1RM') + ' ' + fmtNum(s.e1rm) + ' ' + st.unit,
  ].filter(Boolean).join(' · ')
  return <>
    <h3 className={exerciseNameClass(ex)} style={{ marginBottom: 2 }}>{exerciseNameFor(ex)}</h3>
    <div className="muted small" style={{ marginBottom: 10 }}>{t('Exercise history')} · {tn('{0} session', '{0} sessions', h.total)}</div>
    {/* Its own history shows every set; it only says the statistics leave them out (R10). */}
    {isStatsExcluded(raw, exId) && <div className="noprog stats-off"><Icon name="chart" /><span>{t('Left out of statistics')}</span></div>}
    {/* Only reps work with a load produces an estimate, so the toggle is absent for the rest. */}
    {places.length > 1 && <div className="chips" style={{ marginBottom: 8 }}>
      <button type="button" className={'chip nocap' + (!placeOn ? ' on' : '')} aria-pressed={!placeOn} onClick={() => setPlace('')}>{t('All gyms')}</button>
      {places.map(p => <button key={p.key} type="button" className={'chip nocap' + (placeOn === p.key ? ' on' : '')} aria-pressed={placeOn === p.key} onClick={() => setPlace(p.key)}>
        <Icon name="mapPin" />{p.label || t('My gym')}</button>)}
    </div>}
    {curveOpts.length > 1 && <Segmented className="seg-range" value={onRel ? 'bodyweight' : onE1 ? 'e1rm' : 'top'} onChange={setCurve} options={curveOpts} />}
    <div className="chart" style={{ marginTop: 8 }}>
      <LineChart points={onRel ? rel : onE1 ? h.e1rmPoints : h.points} h={140} unit={onRel ? '% BW' : onE1 ? st.unit : unit} color="var(--blue)" />
    </div>
    <div className="small row" style={{ margin: '6px 0 4px', gap: 5 }}>
      <Icon name="trophy" style={{ fontSize: 14, color: 'var(--gold-ink)' }} />
      {t('Best:')} <b className="accent">{onRel ? fmtNum(relBest) + ' % BW' : fmtNum(onE1 ? e1Best : h.best) + ' ' + (onE1 ? st.unit : unit)}</b>
    </div>
    {/* A weight for reps to aim at (N3, lib/ex-goals.js), read from the stored state in profile units. */}
    {h.metric === 'weight' && <ExGoalRow S={raw} exId={exId} />}
    {onRel && <div className="small dim">{relTop ? t('Heaviest set as a share of body weight, per workout') : t('Estimated 1RM as a share of body weight, per workout')}</div>}
    {repTable.length > 0 && <RepRecords rows={repTable} unit={st.unit} assisted={isAssisted(exId)} excluded={excluded} />}
    {motionList.length > 0 && <MotionRecords rows={motionList} st={st} cfg={motionCfg} excluded={excluded} />}
    <FormVideosSection exId={exId} />
    <h4 className="sec">{h.sessions.length < h.total ? t('Last {0} sessions', h.sessions.length) : t('Sessions')}</h4>
    <div className="list">
      {h.sessions.map(s => <div key={s.id} className="item" style={{ alignItems: 'flex-start' }}>
        <div className="grow">
          <div className="tt">{fmtDate(s.d, true)} {s.pr && <span className="pr"><Icon name="trophy" />PR</span>}</div>
          <div className="ss">{(recs => s.sets.map((x, j) => <Fragment key={j}>{j > 0 && '  ·  '}{setLabel(exId, x, s.target, speedUnitOf(st))}{recs[j]?.length > 0 && <RecordBadge kinds={recs[j]} assisted={isAssisted(exId)} />}</Fragment>))(recsOf(s))}</div>
          {tail(s) && <div className="small dim" style={{ marginTop: 3 }}>{tail(s)}</div>}
        </div>
        {s.value != null && s.value > 0 && <b className="accent nocap" style={{ whiteSpace: 'nowrap' }}>{fmtNum(s.value)} {unit}</b>}
      </div>)}
    </div>
  </>
}
// The rep-record table of the history sheet. Rows with nothing logged and nothing estimated stay
// out; "possible" is shown only where it is more than what you have done.
function RepRecords({ rows, unit, assisted, excluded }) {
  const shown = rows.filter(r => r.best || r.possible)
  if (!shown.length) return null
  return <>
    <h4 className="sec">{t('Rep records')}</h4>
    {excluded && <div className="small dim" data-records-excluded>{t('Left out of statistics')}</div>}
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
// The records of a hold, a carry or cardio in the history sheet (R4): what, how much, and when.
function MotionRecords({ rows, st, cfg, excluded }) {
  return <>
    <h4 className="sec">{t('Records')}</h4>
    {excluded && <div className="small dim" data-records-excluded>{t('Left out of statistics')}</div>}
    <table className="reptable motion-recs">
      <tbody>{rows.map(r => <tr key={r.mode + r.kind}>
        <th scope="row">{recordKindLabel(r.kind)}</th>
        <td><b className="nocap">{motionRecordValue(r, st, cfg)}</b> <span className="dim">{fmtDate(r.d, true)}</span></td>
      </tr>)}</tbody>
    </table>
  </>
}
// The goal line of the history sheet, or a way to set one; either opens the editor.
function ExGoalRow({ S: st, exId }) {
  const p = useMemo(() => goalProgress(st, exId), [st.workouts, st.exGoals, st.exUnit, st.dbLoad, st.unit, exId])
  if (!p) return <Button size="sm" variant="ghost" icon="target" className="ex-goal-set" onClick={() => exGoalSheet(exId)}>{t('Set a goal')}</Button>
  return <button type="button" className={'ex-goal-line small row' + (p.done ? ' done' : '')} aria-haspopup="dialog" onClick={() => exGoalSheet(exId)}>
    <Icon name="target" style={{ fontSize: 14 }} /><span>{goalLineText(st, exId, p)}</span>
  </button>
}

// Set, change or remove an exercise's goal (N3): a weight for a number of reps, by a date if you
// like. Typed in the exercise's own unit; stored in the profile's, as every weight is.
function ExGoalSheet({ exId, close }) {
  const st = S()
  const ex = exOr(exId)
  const unit = exUnitOf(st, exId)
  const inc = defaultIncrement(exId, unit)
  const cur = goalOf(st, exId)
  const start = () => {
    if (cur) return shownWeight(st, exId, cur.w)
    // The best done for 5 reps so far, one step up; nothing logged, one step.
    const best = repRecordTable(st, exId, { as: currentDbLoad(st, exId), formula: formulaOf(st), max: 5 })[4]?.best?.w
    return best > 0 ? Math.round((shownWeight(st, exId, best) + (isAssisted(exId) ? -inc : inc)) * 100) / 100 : inc
  }
  const [w, setW] = useState(start)
  const [r, setR] = useState(cur?.r || 5)
  const [by, setBy] = useState(cur?.by || '')
  const save = () => {
    if (!(w > 0) || !(r >= 1)) { toast(t('Enter a valid weight')); return }
    const shownBefore = cur ? shownWeight(st, exId, cur.w) : null
    const stored = cur && w === shownBefore ? cur.w : storedWeight(st, exId, w, cur?.w)
    // An existing goal keeps the dumbbell meaning it was set in: the editor shows its weight as
    // stored, so taking today's meaning would turn 30 each into 30 total. A new goal takes today's.
    const as = cur ? cur.as || 'as' : currentDbLoad(st, exId)
    update(s => { s.exGoals = withExGoal(s.exGoals, exId, { w: stored, r, ...(by ? { by } : {}), ...(as !== 'as' ? { as } : {}) }) })
    close()
    toast(t('Goal set: {0}', fmtWeight(w, unit) + ' × ' + r))
  }
  return <>
    <h3 className={exerciseNameClass(ex)} style={{ marginBottom: 2 }}>{exerciseNameFor(ex)}</h3>
    <div className="muted small" style={{ marginBottom: 12 }}>{t('A weight to lift for a number of reps. Its progress shows in this exercise\'s history, and on Home for a favourite.')}</div>
    <Stepper label={t('Weight ({0})', unit)} value={w} step={inc} onChange={setW} />
    <Stepper label={t('Reps')} value={r} step={1} min={1} max={100} decimal={false} onChange={setR} />
    <div className="row" style={{ gap: 8, margin: '10px 0 14px', alignItems: 'center' }}>
      <DateField value={by} min={todayISO()} onChange={setBy} label={t('By a date (optional)')} />
      {by && <Button size="sm" variant="ghost" onClick={() => setBy('')}>{t('No date')}</Button>}
    </div>
    <Button variant="primary" onClick={save}>{t('Save goal')}</Button>
    {cur && <><div style={{ height: 8 }} /><Button variant="danger" onClick={() => {
      update(s => { s.exGoals = withExGoal(s.exGoals, exId, null) }); close(); toast(t('Goal removed'))
    }}>{t('Remove goal')}</Button></>}
  </>
}
export const exGoalSheet = exId => ui().openSheet(close => <ExGoalSheet exId={exId} close={close} />)
export const exerciseHistorySheet = exId => ui().openSheet(close => <ExerciseHistory exId={exId} close={close} />)

/* ============================ add to routine ============================ */
// One exercise, or several picked together in Library: the routine is chosen once, then each
// exercise gets its own sets, reps and weight in turn. Closing one of those stops there; the ones
// already confirmed stay added.
function AddToRoutine({ ex, close }) {
  const st = useStore(s => s.S)
  const list = Array.isArray(ex) ? ex : [ex]
  const names = list.map(e => exerciseNameText(e)).join(', ')
  const pick = rid => {
    close()
    const isNew = rid === '_new'
    const routineId = isNew ? uid() : rid
    const added = []
    const done = () => {
      const r = S().routines.find(x => x.id === routineId)
      toast(t('“{0}” added to {1}', added.map(e => exerciseNameText(e)).join(', '), r ? r.name : t('routine')))
      if (isNew && r) nav('/plan/r/' + r.id)
    }
    const step = i => {
      if (i >= list.length) { done(); return }
      const e = list[i]
      exConfigSheet(e, null, cfg => {
        update(s => {
          let r = s.routines.find(x => x.id === routineId)
          if (!r && isNew) { r = { id: routineId, name: t('New routine'), emoji: DEFAULT_GLYPH, ex: [] }; s.routines.push(r) }
          if (r) r.ex.push({ id: e.id, ...cfg })
        })
        added.push(e)
        // The next exercise's sheet opens once this one has closed.
        if (i + 1 < list.length) setTimeout(() => step(i + 1), 0)
        else done()
      }, null, isNew ? null : st.routines.find(x => x.id === rid))
    }
    step(0)
  }
  const one = list.length === 1
  return <>
    <h3 className={one ? exerciseNameClass(list[0]) : ''}>{t('Add “{0}”', one ? exerciseNameFor(list[0]) : names)}</h3>
    <div className="muted small" style={{ marginBottom: 12 }}>{t('Pick a routine. Sets, reps and weight come next.')}</div>
    <div className="list">
      {st.routines.map(r => <div key={r.id} className="item" {...tappable(() => pick(r.id))}>
        <span className="lrow-i"><Icon name={glyphOf(r.emoji)} /></span>
        <div className="grow"><div className="tt">{r.name}</div><div className="ss">{exCount(r.ex.length)}</div></div>
        {list.some(e => r.ex.some(x => x.id === e.id)) && <span className="tag">{t('already in')}</span>}<Icon name="plus" className="chev" />
      </div>)}
      <div className="item" {...tappable(() => pick('_new'))}><span className="lrow-i" style={{ background: 'var(--surface-3)' }}><Icon name="plusCircle" /></span>
        <div className="grow"><div className="tt">{t('New routine')}</div><div className="ss">{t('Create one and start with this exercise')}</div></div><Icon name="plus" className="chev" /></div>
    </div>
  </>
}
export const addToRoutineSheet = ex => ui().openSheet(close => <AddToRoutine ex={ex} close={close} />)

/* ============================ custom exercises (issue #11) ============================ */
// Name + body part is all it takes — the exercise then behaves like any built-in one
// (planning, logging, PRs, stats). A photo, GIF or video of your own, and a link to a video or
// guide, are optional (components/CustomMediaField.jsx): the state keeps a small reference to the
// file, never the file itself, and the link is cleaned on save and again whenever it is opened.
function CustomExForm({ existing, prefill, onDone, close }) {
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
    <h3>{existing ? t('Edit custom exercise') : t('Create your own exercise')}</h3>
    <div className="muted small" style={{ marginBottom: 12 }}>{t('Name it and pick a body part. It works just like any other exercise.')}</div>
    <input ref={nameRef} className="input" data-tour="cx-name" placeholder={t('Exercise name')} maxLength={80} value={n} onFocus={onNameFocus} onChange={e => setN(e.target.value)} />
    {aliasesOpen ? <ExerciseAliasesField value={aliases} onChange={setAliases} autoFocus />
      : <div><ExerciseAliasesLink names={normalizeAliases(aliases)} onOpen={() => setAliasesOpen(true)} /></div>}
    <div className="chips" data-tour="cx-bp" style={{ margin: '12px 0' }}>
      {BODYPARTS.map(b => <button key={b} className={'chip' + (bp === b ? ' on' : '')} onClick={() => setBp(b)}>{t(b)}</button>)}
    </div>
    <div className="chips" data-tour="cx-eq" style={{ margin: '12px 0' }}>
      {ALL_EQUIPMENT.map(k => (<button key={k} className={'chip' + (eq === k ? ' on' : '')} onClick={() => setEq(k)}>{t(k)}</button>))}
      {/* An imported exercise can carry equipment the list does not have (`custom` from a CSV or
          Hevy import). It stays a chip of its own, picked, so Save does not stop on "Pick equipment". */}
      {storedEq && <button key={storedEq} className={'chip' + (eq === storedEq ? ' on' : '')} onClick={() => setEq(storedEq)}>{t(storedEq)}</button>}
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
export const customExSheet = (existing, onDone, prefill) => ui().openSheet(close => <CustomExForm existing={existing} prefill={prefill} onDone={onDone} close={close} />)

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
// Exercises already used in your routines or past workouts (for the "Chosen" filter + a marker).
function usageMap(st) {
  const u = {}
  st.routines.forEach(r => r.ex.forEach(e => { u[e.id] = (u[e.id] || 0) + 1 }))
  st.workouts.forEach(w => w.entries.forEach(e => { u[e.id] = (u[e.id] || 0) + 1 }))
  return u
}
// The swap pickers' own scope (#473): exercises sharing the swapped exercise's target muscle.
const SAME = '≈'
function ExercisePicker({ onPick, title, close, like, actionIcon, backups, askCoach }) {
  const st = useStore(s => s.S)
  const isSwap = !!like || title === t('Swap exercise') || title === t('Replace exercise') || title === 'Swap exercise' || title === 'Replace exercise'
  const quickIcon = actionIcon || (isSwap ? 'swap' : 'plus')
  const quickLabel = e => isSwap
    ? (title ? `${title}: ${exerciseNameText(e)}` : `${t('Swap exercise')}: ${exerciseNameText(e)}`)
    : t('Add “{0}”', exerciseNameText(e))
  const usage = usageMap(st)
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
  const [eq, setEq] = useState('')          // '' = any equipment
  const [cat, setCat] = useState('')        // '' = any type
  const [showAll, setShowAll] = useState(false)
  // The gym a swap's list is filtered for (#674): null follows the active gym from Settings, ''
  // is all equipment, else a profile's id. Picking one here only filters this list. Switching
  // the gym for real stays in Settings, so a swap at a friend's gym never changes what your
  // own sessions, Home and the gym reminder think you have.
  const [gym, setGym] = useState(null)
  const [shown, setShown] = useState(50)
  const [byMuscle, setByMuscle] = useState(false)
  const searchRef = useRef(null)
  const bpStrip = useRef(null), eqStrip = useRef(null), catStrip = useRef(null)
  const onSearchFocus = useSheetKeyboard(searchRef)
  const moreRef = useAutoMore(() => setShown(s => s + 50))
  const all = allExercises(st).filter(e => e.id !== like)
  const gymS = gym == null ? st : { ...st, equipFilterOn: !!gym, activeEquipId: gym || st.activeEquipId }
  const profile = activeProfile(gymS)
  const profiles = st.equipProfiles || []
  const inScope = e => bp === '★' ? usage[e.id] : bp === '☆' ? isFav(st, e.id) : (!bp || e.bp === bp)
  let inPart = searchExercises(bp === SAME ? sameMuscleFirst(all, likeEx) : all.filter(inScope), q)
  if (bp === '★') inPart = [...inPart].sort((a, b) => (usage[b.id] - usage[a.id]) || exerciseNameFor(a).localeCompare(exerciseNameFor(b)))
  // The Library's Type row (issue #521), with its fallback: a type the search or muscle group
  // narrowed away is ignored for this view, not forgotten.
  const { opts: catOpts, on: catOn, list: base } = byCategory(inPart, cat)
  const eqFiltered = (profile && !showAll) ? base.filter(e => exAvailable(gymS, e)) : base
  // What a search found that the gym leaves out, counted under the results.
  const gymHidden = q.trim() ? base.length - eqFiltered.length : 0
  const eqOpts = equipmentOf(eqFiltered)
  // Drop the equipment filter if the search narrowed it away, so you never hit a dead end.
  const eqOn = eqOpts.includes(eq) ? eq : ''
  // Favourites float to the top of whatever the filters left (issue #6), the rest keeps its order.
  // On the same-muscle list the equipment order wins: what is on the same kit comes first,
  // favourites leading within each half.
  // While searching, what you have logged or planned follows right after them.
  const narrowedList = eqOn ? eqFiltered.filter(e => e.eq === eqOn) : eqFiltered
  // Someone who has not trained or planned anything yet sees the common lifts first, not A to Z;
  // favourites still lead (release pass).
  const fresh = !q.trim() && !like && !Object.keys(usage).length
  const baseList = fresh ? staplesFirst(narrowedList) : narrowedList
  const ranked = q.trim() ? sortYoursFirst(baseList, st, usage) : sortFavouritesFirst(baseList, st)
  const f = bp === SAME ? sameMuscleFirst(ranked, likeEx) : ranked
  const showSuggestions = !!like && !q.trim() && bp !== '★' && bp !== '☆'
  // A planned backup is already listed first, so it is not suggested a second time.
  const pool = backupList.length && !q.trim() ? f.filter(e => !backupList.includes(e)) : f
  const closeMatches = showSuggestions ? suggestedSubstitutes(pool, likeEx) : []
  const suggested = closeMatches.length ? closeMatches : showSuggestions ? relatedSubstitutes(pool, likeEx) : []
  const remaining = f.filter(e => !suggested.includes(e))
  const chosenCount = Object.keys(usage).length
  const favCount = (st.favEx || []).length
  const special = bp === '★' || bp === '☆'
  // The Library's live result count (GitLab !31), for the same reason: how many are left.
  const narrowed = !!(q.trim() || bp || eqOn || catOn)
  useRevealActiveChip(bpStrip, bp)
  useRevealActiveChip(eqStrip, eqOn)
  useRevealActiveChip(catStrip, catOn)
  // Close but not exact (a typo too many, most of the words, a similar name), listed under the
  // results once you have scrolled to their end, so a search almost never ends on nothing.
  // Worked out a beat behind the typing (useDeferredValue): the list itself never waits for it.
  const qLate = useDeferredValue(q)
  const similar = q.trim() && qLate === q && !special && f.length <= shown
    ? similarExercises((profile && !showAll ? all.filter(e => exAvailable(gymS, e)) : all).filter(e => bp === SAME || !bp || e.bp === bp), q, f, f.length ? 12 : 30)
    : []
  // The name opens the config sheet, stretched over the row; the quick add is its sibling (card dismiss pass).
  const pickRow = e => <div key={e.id} className="item tap-host">
        <Thumb ex={e} /><button type="button" className="grow item-open tap-main" onClick={() => onPick(e)}><span className={`tt ${exerciseNameClass(e)}`}>{isFav(st, e.id) && <Icon name="starFill" className="fav-star" />}{exerciseNameFor(e)}</span><span className="ss capitalize">{t(MUSCLE_NAME[e.tg] || e.tg || e.bp)} · {t(e.eq)}</span></button>
        {/* Accent tag = already in a routine/log ("Chosen"); the yellow star by the name = favourite. */}
        {usage[e.id] && <span className="tag acc"><Icon name="starFill" /></span>}
        {/* "Not at my gym" (#923): takes this machine out of the gym the list is filtered for. */}
        {profile && !showAll && <NotHereButton profile={profile} ex={e} />}
        {/* A "+" or "swap" glyph reads as "commit this now" — it used to just open the same detail sheet as
            tapping the row, so it added nothing until you'd scrolled past the sets/reps config
            and found the real button. Now it does what it looks like: commits with the default
            config right away. In a swap or replace flow (#561), the opposed-arrows glyph makes it clear
            this replaces the chosen exercise rather than adding a new one. Tapping the row itself still
            opens the detail/config sheet, for when you want to set sets/reps before committing. */}
        <button type="button" className="iconbtn chev" aria-label={quickLabel(e)} style={{ padding: 8, margin: -8 }}
          onClick={() => onPick(e, true)}><Icon name={quickIcon} /></button>
      </div>
  if (byMuscle) return <>
    <div className="row between" style={{ marginBottom: 10 }}><h3>{title || t('Add exercise')}</h3>
      <Button size="sm" variant="ghost" onClick={() => setByMuscle(false)}>{t('All')}</Button>
    </div>
    <MuscleExplorer onPick={onPick} pickIcon={quickIcon} />
  </>

  return <>
    <div className="row between" style={{ marginBottom: 10 }}><h3>{title || t('Add exercise')}</h3>
      <Button size="sm" variant="tinted" icon="figureStrength" onClick={() => setByMuscle(true)}>{t('By muscle')}</Button>
    </div>
    {likeEx && <p className="small dim" style={{ margin: '0 0 12px' }}>{t('Replacing {0}', exerciseNameFor(likeEx))}</p>}
    {like && profiles.length > 0 && <div className="sect-b" style={{ marginBottom: 12 }}>
      <SelectRow icon="house" title={t('Gym')} value={profiles.some(p => p.id === profile?.id) ? profile.id : ''}
        options={[{ value: '', label: t('All equipment') }, ...profiles.map(p => ({ value: p.id, label: p.name }))]}
        onChange={id => { setGym(id); setShowAll(false); setEq(''); setCat(''); setShown(50) }} />
      <p className="small dim" style={{ margin: '6px 4px 0' }}>{t('Just for this list. Your gym in Settings stays put.')}</p>
    </div>}
    {/* .picker-search is what index.css keys the keyboard-aware sheet layout on: the sheet
        lifts above the keys and the search stays put while the list scrolls under it. */}
    <div className="picker-search"><div className="search-row"><div className={'search' + (narrowed ? ' has-count' : '') + (q ? ' has-clear' : '')}><svg viewBox="0 0 24 24"><circle cx="11" cy="11" r="7" /><path d="m21 21-4.3-4.3" /></svg>
      <input ref={searchRef} className="input" placeholder={t('Search {0} exercises…', all.length)} value={q} onFocus={onSearchFocus} onChange={e => { setQ(e.target.value); setShown(50) }} />
      {narrowed && <span className="search-count" role="status" aria-label={exCount(f.length)}>{fmtNum(f.length)}</span>}
      {q && <button className="clear" onClick={() => { setQ(''); setShown(50) }} aria-label={t('Clear')}><Icon name="xmark" /></button>}</div>
      <ExerciseViewToggle /></div></div>
    {profile && !(like && profiles.length) && <div className="small dim row" style={{ margin: '8px 0 2px', gap: 6, alignItems: 'center' }}>
      <Icon name="kettlebell" style={{ fontSize: 'var(--fs-footnote)' }} />
      {showAll ? t('Showing all equipment') : t('Showing what you have in "{0}"', profile.name)}
      <button className="chip nocap" style={{ marginInlineStart: 'auto', padding: '3px 10px', fontSize: 'var(--fs-caption)' }} onClick={() => setShowAll(v => !v)}>
        {showAll ? t('Filter by "{0}"', profile.name) : t('Show all equipment')}
      </button>
    </div>}
    {/* Changing muscle group keeps the equipment filter: if it still has exercises under the new
        group the filter stays applied, and if not the eqOn fallback above drops it for this view
        without forgetting the choice (issue #71). The favourites/chosen chips still clear it —
        those are cross-body-part views where a stale equipment filter would be confusing. */}
    <div className="chips" ref={bpStrip} style={{ margin: eqOpts.length > 1 || catOpts.length > 1 ? '10px 0 6px' : '10px 0' }}>
      {likeTg && <button className={'chip nocap' + (bp === SAME ? ' on' : '')} onClick={() => { setBp(SAME); setShown(50) }}><Icon name="figureStrength" style={{ fontSize: 'var(--fs-caption)', display: 'inline-block', marginInlineEnd: 4, verticalAlign: '-1px' }} />{t('Same muscle: {0}', t(MUSCLE_NAME[likeTg] || likeTg))}</button>}
      {favCount > 0 && <button className={'chip' + (bp === '☆' ? ' on' : '')} onClick={() => { setBp('☆'); setEq(''); setShown(50) }}><Icon name="starFill" className="fav-star" />{t('Favourites')} ({favCount})</button>}
      {chosenCount > 0 && <button className={'chip' + (bp === '★' ? ' on' : '')} onClick={() => { setBp('★'); setEq(''); setShown(50) }}><Icon name="starFill" style={{ fontSize: 'var(--fs-caption)', display: 'inline-block', marginInlineEnd: 4, verticalAlign: '-1px' }} />{t('Chosen')} ({chosenCount})</button>}
      <button className={'chip nocap' + (!bp ? ' on' : '')} onClick={() => { setBp(''); setShown(50) }}>{t('All')}</button>
      {BODYPARTS.map(b => <button key={b} className={'chip' + (bp === b ? ' on' : '')} onClick={() => { setBp(b); setShown(50) }}>{t(b)}</button>)}
    </div>
    {catOpts.length > 1 && <div className="chips" ref={catStrip} style={{ marginBottom: eqOpts.length > 1 ? 6 : 10 }}>
      <button className={'chip nocap' + (!catOn ? ' on' : '')} onClick={() => { setCat(''); setShown(50) }}>{t('Any type')}</button>
      {catOpts.map(x => <button key={x} className={'chip' + (catOn === x ? ' on' : '')} aria-label={nameIn(t('Exercise type'), t(x))} onClick={() => { setCat(x); setShown(50) }}>{t(x)}</button>)}
    </div>}
    {eqOpts.length > 1 && <div className="chips" ref={eqStrip} style={{ marginBottom: 10 }}>
      <button className={'chip nocap' + (!eqOn ? ' on' : '')} onClick={() => { setEq(''); setShown(50) }}>{t('Any equipment')}</button>
      {eqOpts.map(x => <button key={x} className={'chip' + (eqOn === x ? ' on' : '')} onClick={() => { setEq(x); setShown(50) }}>{t(x)}</button>)}
    </div>}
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
      {!special && <div className="item ex-new" {...tappable(() => customExSheet(null, ex => onPick(ex), q.trim()))}>
        <div className="thumb thumb-x"><Icon name="plusCircle" /></div>
        <div className="grow"><div className="tt">{t('Create your own exercise')}</div><div className="ss">{t('name + body part, and a photo or video if you like')}</div></div><Icon name="plus" className="chev" />
      </div>}
      {remaining.slice(0, shown).map(pickRow)}
      {f.length === 0 && !special && <div className="empty">{t('No matches. Try another search or equipment profile.')}</div>}
      {f.length === 0 && bp === '★' && <div className="empty">{t('Nothing picked yet. Add some exercises and they’ll show up here.')}</div>}
      {f.length === 0 && bp === '☆' && <div className="empty">{t('No favourites yet. Tap the star on an exercise to add one.')}</div>}
      {remaining.length <= shown && <GymHiddenLine count={gymHidden} profile={profile} onShowAll={() => setShowAll(true)} />}
      {similar.length > 0 && <h4 className="sec similar-label">{f.length ? t('Similar exercises') : t('No exact match. These come close:')}</h4>}
      {similar.map(pickRow)}
    </div>
    {remaining.length > shown && <><div style={{ height: 8 }} /><Button ref={moreRef} onClick={() => setShown(s => s + 50)}>{t('Show more')}</Button></>}
  </>
}
// `title` names what the pick is for when it is not an add — the routine editor's Replace (#110).
// `like` is the exercise a swap or a replace is away from: the picker then opens on the ones that
// train the same muscle, same equipment first (#473), with suggested substitutes on top and a gym
// choice that filters only this list (#674).
// `backups`: the slot's planned substitutes (lib/routine-backups.js), listed first in a swap.
export const exercisePicker = (onPick, { title, like, actionIcon, backups, askCoach } = {}) => ui().openSheet(close => <ExercisePicker onPick={onPick} title={title} like={like} actionIcon={actionIcon} backups={backups} askCoach={askCoach} close={close} />)

/** Start a safe swap for one exact active-workout occurrence. */
// `opts.askCoach`: offered at the top of the picker when the Coach can answer (#1003).
export function swapActiveWorkoutExercise(index, { askCoach } = {}) {
  const active = S().active
  if (!active?.entries?.[index]) return

  // The "+" on a picker row commits with the default config, exactly as it does in the add
  // flows; tapping the row still opens the config sheet first.
  // Worded for the session, not the routine: a swap changes today's workout only.
  // One of the slot's planned backups opens at its plan (its own, #978, else the slot's), the way
  // the ⋯ menu's one-tap swap does; anything else at its defaults.
  const asBackup = ex => {
    const cur = S().active?.entries?.[index]
    return cur && (cur.target?.subs || []).includes(ex.id)
      ? backupSlotConfig({ ...plannedConfigOf(cur), id: cur.id }, ex.id, S(), cur.rid, id => !!EXIDX[id])
      : null
  }
  const picker = exercisePicker((ex, quick) => quick ? swapTo(ex, asBackup(ex) || pickedExerciseConfig(ex.id, undefined, S())) : exConfigSheet(ex, null, cfg => swapTo(ex, cfg), null, null, asBackup(ex), null, t('Use in this workout'), { freestyle: (S().routines || []).some(r => r.id === active.entries[index].rid) ? false : 'add' }), { title: t('Swap exercise'), like: active.entries[index].id, backups: active.entries[index].target?.subs, askCoach })
  function swapTo(ex, cfg) {
    // The picker is a chooser here, not a stack you keep adding from: one swap, then back to
    // the workout. (The add flow deliberately leaves it open.)
    picker.close()
    commitActiveSwap(index, ex, cfg)
  }
}

/**
 * One tap from the exercise's ⋯ menu (#649): a planned backup takes the slot with the slot's own
 * plan, and the exercise it replaces becomes its first backup (backupSlotConfig).
 */
export function swapActiveWorkoutToBackup(index, backupId, onSwapped) {
  const st = S()
  const current = st.active?.entries?.[index]
  const ex = EXIDX[backupId]
  if (!current || !ex || backupId === current.id) return
  const cfg = backupSlotConfig({ ...plannedConfigOf(current), id: current.id }, backupId, st, current.rid, id => !!EXIDX[id])
  commitActiveSwap(index, ex, cfg, onSwapped)
}

function commitActiveSwap(index, ex, cfg, onSwapped) {
  const st = S()
  const current = st.active?.entries?.[index]
  if (!current) return
  // A swap is an in-place substitution — routine identity is unchanged, so the replacement
  // keeps the slot's own `rid` and reads its prescription from that routine (not a
  // session-wide one). A slot with no `rid` is freestyle.
  const slotRoutine = current.rid ? st.routines.find(r => r.id === current.rid) : null
  // A swap stays in the slot's mobility or cool-down block (N19): built as one, kept out as one.
  const block = blockOf(current) || blockOf(current.target)
  // Same rows the add flow builds (buildSessionEntry).
  const built = buildSessionEntry(st, ex.id, block ? { ...cfg, block } : cfg, slotRoutine, current)
  const replacement = {
    id: ex.id,
    ...built,
    ...(current.rid ? { rid: current.rid } : {}),
    // A slot kept out of progression stays out once swapped. Replaced in place the entry keeps
    // it anyway; inserted beside logged sets, the replacement would otherwise count as a
    // regular session of the new exercise. Only a deload or rehab slot is built without a
    // prescription (above): one kept out by hand keeps the marker and its Undo on the card,
    // and an Undo must leave numbers that are right to count.
    ...(current.noProg === true ? { noProg: true } : {}),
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
    if (swapped && rest && rest.forIdx != null) {
      if (swapped.inserted && rest.forIdx >= swapped.index) useUI.setState({ timer: { ...rest, forIdx: rest.forIdx + 1 } })
      else if (!swapped.inserted && rest.forIdx === swapped.index && rest.forSet != null) {
        const { forSet, ...kept } = rest
        useUI.setState({ timer: kept })
      }
    }
    if (swapped) onSwapped?.()
  }
  const logged = (current.sets || []).some(set => set.done === true)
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
        <button key={k} className={'chip' + (checked.has(k) ? ' on' : '')} onClick={() => toggle(k)}>{t(k)}</button>
      ))}
    </div>
    <div className="sect-b" style={{ marginTop: 14 }}>
      <Row icon="machine" iconTint="var(--indigo)" title={t('Machines')} subtitle={summaryOf} accessory="chevron" onClick={openMachines} />
    </div>
    <h4 className="sec" style={{ marginTop: 16 }}>{t('Your own kit')}</h4>
    <KitChips value={kit} onChange={setKit} known={known}
      label={t('Things the list has no word for. Your own exercises that need them show only here.')} />
    <div className="dim small" style={{ marginTop: 10 }}>
      {t('Body-weight exercises are always available, unless they need a pull-up bar, dip bars or a bench.')}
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
// A carry's step is in metres, 5 m or 5 yd unless set (lib/distance.js distanceStepOf, N18).
const progressionStepOf = (c, mode, ex, unit) =>
  c.inc >= 0 ? c.inc : (mode === 'time' ? 5 : mode === 'distance' ? distanceStepOf(c) : defaultIncrement(ex.id, unit))
// Back-off sets step down by the same Step, so a plan using them needs one even with no rule.
// Bodyweight reps with nothing added (#583) have no load to step: they climb in reps, then sets
// (lib/progression.js climbsReps), so no step is asked for there.
const progressionStepIsValid = (step, policy, backoff = false, weightless = false) =>
  weightless || (policy === 'off' && !backoff) || (Number.isFinite(step) && step > 0)
const weightlessOf = (c, mode, bw) => mode === 'reps' && bw && !(Number(c.weight) > 0)
// Back-off sets (lib/backoff.js) are offered where there is a load to step down: rep work on a
// loaded exercise, not a pyramid (it owns each set), not a rest-pause (one work set), not an
// assistance machine (less load is harder there).
// "Lighter after a break" (lib/layoff.js) where progression.js withLayoff acts: rep work with a
// load, a weighted bodyweight lift included, and not an assistance machine (more help is lighter).
const layoffOffered = (c, mode, ex, bw) => mode === 'reps' && !weightlessOf(c, mode, bw) && !isAssisted({ ...c, id: ex.id })
const backoffOffered = (c, mode, ex, bw) => mode === 'reps' && !bw && !isAssisted({ ...c, id: ex.id })
  && !(Array.isArray(c.pyramid) && c.pyramid.length) && c.intensifier?.type !== 'restpause'

// Double and triple progression both climb a rep range (`repsMin`..`reps`), so the sheet keeps it
// normalised for either.
const climbsRange = policy => policy === 'double' || policy === 'steady' || policy === 'triple'
// Stages on a miss (progression.js stagesOf): the GZCLP T1 and T2 schemes to pick from, named the
// way the program names them. A slot of 6 reps or more starts on T2, the volume one.
const STAGE_CHOICES = ['t1', 't2']
const stagesLabel = list => list.map(s => `${s.sets} × ${s.reps}`).join(', ')
const stageKeyOf = c => STAGE_CHOICES.find(k => JSON.stringify(STAGE_SCHEMES[k]) === JSON.stringify(stagesOf(c))) || 'own'
// The schemes picked, the slot's sets and reps with them: the first scheme is what it opens with.
const withStages = (c, list, stride) => ({ ...c, stages: list.map(s => ({ ...s })), sets: list[0].sets, reps: list[0].reps * stride })
// Triple progression's set ceiling while it is being edited: never below the starting sets.
const setsMaxOf = c => Math.max(Math.max(1, Math.round(c.sets) || 1), Math.min(MAX_TRIPLE_SETS, Math.round(c.setsMax) || 0))

function ProgressionFields({ ex, mode, c, setC, routine, unit, perSide, bw, fallback, freestyle }) {
  // Triple progression adds sets and then load. Bodyweight work with nothing added already climbs
  // reps and then sets on its own (the rep ceiling below), and has no load to finish the cycle
  // with, so it is not offered there.
  // Undulating days, the wave and shorter rests move a load too, so the same holds for them.
  const LOADED_ONLY = ['triple', 'undulating', 'wave', 'density']
  const options = (POLICIES_FOR[mode] || ['off']).filter(p => !LOADED_ONLY.includes(p) || !bw || c.weight > 0 || c.prog === p)
  const inherited = policyFor({ id: ex.id }, routine, mode, fallback)
  // Freestyle has no routine to follow (#910). An exercise added there opens at what you did last
  // time (#50, lib/session-start.js buildSessionEntry) whatever rule it says, so the add and swap
  // sheets (`freestyle: 'add'`) offer no rule. A freestyle exercise's own settings mid-workout
  // (`'edit'`) rebuild its rows: with no rule at the numbers saved, with one picked by that rule
  // (Workout.jsx openProgressionSettings). It said "Follow the routine (Linear progression)".
  const active = freestyle === 'add' || (freestyle && !c.prog) ? 'off' : policyFor({ ...c, id: ex.id }, routine, mode, fallback)
  const inc = progressionStepOf(c, mode, ex, unit)
  // A wave climbs its sets by percentage of the training max, so it has no back-off sets.
  const canBackoff = backoffOffered(c, mode, ex, bw) && active !== 'wave'
  const backoff = canBackoff && c.backoff === true
  const weightless = weightlessOf(c, mode, bw)
  const invalid = !progressionStepIsValid(inc, active, backoff, weightless)
  // "26 → 24 → 22 kg": what the sets will open at, from the weight and step typed above.
  const preview = backoff && c.weight > 0 && inc > 0
    ? backoffWeights(c.weight, Math.max(1, Math.round(c.sets) || 1), inc).map(fmtNum).join(' → ') + ' ' + unit
    : ''
  const stride = mode === 'reps' && perSide ? 2 : 1
  const range = climbsRange(active) ? normalizeRepRange(c.reps, c.repsMin, stride) : null
  const epleyEligible = mode === 'reps' && !isBw({ ...c, id: ex.id }) && (active === 'linear' || climbsRange(active))
  // What is typed is shown as typed, 0 for an emptied field included: shown as the default 90
  // instead, the field could not be emptied to type a new percentage.
  const layoffGap = layoffGapOf(c)
  // On while the switch is: a value being retyped ('' or out of range) keeps the field open.
  const capRpe = c.maxRpe != null ? (maxRpeOf(c) ?? c.maxRpe) : null
  const capInRir = useStore(st => effortOf(st.S)) === 'rir'
  // What the rule does over the next sessions if every rep is done (N10, lib/rule-preview.js),
  // from your own history and the draft as it stands, before anything is saved. The draft is in
  // the exercise's unit (exView above), the store and its history in the profile's.
  const S = useStore(st => st.S)
  const nextUp = useMemo(() => (freestyle || active === 'off' || (mode !== 'reps' && mode !== 'distance')
    ? ''
    : previewLine(S, { ...c, id: ex.id, mode, prog: c.prog || undefined }, routine)), [S, c, ex.id, mode, routine, freestyle, active])
  // After every hook, so a sheet that switches to a mode with no rule to pick keeps their order.
  if (options.length < 2) return null
  const deloadPercent = Math.round((c.deloadFactor != null && Number.isFinite(Number(c.deloadFactor)) ? Number(c.deloadFactor) : 0.9) * 100)
  const setRule = v => setC(x => {
    const next = { ...x, prog: v || undefined }
    // Greyskull's final set is taken to failure by design, so choosing it here switches "Last set
    // to failure" on too, unless it was already decided. Only the sheet's draft: nothing is
    // written until Save, and a plan saved before stays what it was.
    if (v === 'greyskull' && next.lastToFailure == null) next.lastToFailure = true
    const picked = policyFor({ ...next, id: ex.id }, routine, mode, fallback)
    // Triple progression opens with room for two more sets, the usual 3 to 5.
    if (picked === 'triple' && !(next.setsMax > 0)) next.setsMax = Math.min(MAX_TRIPLE_SETS, Math.max(1, Math.round(next.sets) || 1) + 2)
    // Stages run their own sets and reps: the slot's own schemes, else T1, or T2 on a slot of 6 reps
    // or more, and the sets and reps follow the first one.
    if (picked === 'stages' && mode === 'reps') {
      const own = stageSettingsOf(next) || (Array.isArray(next.stages) && stagesOf(next))
      const list = own || ((Math.round(next.reps) || 0) / stride >= 6 ? STAGE_SCHEMES.t2 : STAGE_SCHEMES.t1)
      return withStages(next, list, stride)
    }
    return climbsRange(picked)
      ? { ...next, ...normalizeRepRange(next.reps, next.repsMin, stride) }
      : next
  })
  return <>
    <h4 className="sec">{t('Progression')}</h4>
    {freestyle === 'add'
      ? <div className="small dim" style={{ marginBottom: 18 }}>{t('Freestyle repeats what you did last time, with no progression rule. Rules apply to exercises in a routine.')}</div>
      : <>
        <div className="sect-b" style={{ marginBottom: 8 }}>
          <SelectRow title={t('Rule')} sheetTitle={t('Progression')} value={c.prog || ''} onChange={setRule}
            options={[{ value: '', label: freestyle ? t('No rule (freestyle)') : t('Follow the routine ({0})', t(POLICY_NAME[inherited])) },
              ...options.map(p => ({ value: p, label: t(POLICY_NAME[p]) }))]} />
        </div>
        <div className="small dim" style={{ marginBottom: active === 'off' ? 18 : 10 }}>
          {freestyle && !c.prog ? t('Freestyle keeps the numbers you set. A rule picked here applies to this workout only.') : t(POLICY_DESC[active])}
        </div>
        {nextUp && <div className="small dim" style={{ marginTop: -4, marginBottom: 12 }}>{mode === 'distance' ? t('If every set covers the distance: {0}', nextUp) : t('If every rep is done: {0}', nextUp)}</div>}
      </>}
    {/* Double progression on a weighted exercise fills this row with four steppers; `cfgrow-4`
        lets it wrap into two pairs on phones, where four abreast left the inputs a few px wide. */}
    {weightless && active !== 'off' && <div className="small dim" style={{ marginBottom: 12 }}>{t('Nothing to add in weight here: it goes up in reps, then sets.')}</div>}
    {(active !== 'off' || backoff) && (!weightless || climbsRange(active) || active === 'triple') && <div className={'row cfgrow' + ((active === 'double' && epleyEligible) || active === 'triple' ? ' cfgrow-4' : '')} style={{ marginBottom: 18 }}>
      {/* A carry's step (N18): typed in the unit its distance is shown in, kept in metres. */}
      {mode === 'distance' && <Stepper label={t('Step ({0})', lenLabel(mUnitOf(c)))} value={toLen(inc, mUnitOf(c))}
        step={5} decimal={false} invalid={invalid} className={invalid ? 'invalid' : ''}
        onChange={v => setC(x => ({ ...x, inc: fromLen(v, mUnitOf(x)) }))} />}
      {!weightless && mode !== 'distance' && <Stepper label={mode === 'time' ? t('Step (seconds)') : t('Step ({0})', unit)} value={inc}
        step={mode === 'time' ? 5 : 1.25} decimal={mode !== 'time'} invalid={invalid} className={invalid ? 'invalid' : ''}
        onStep={mode === 'time' ? undefined : (v, _s, dir) => nextStep(v, dir, unit)}
        onChange={v => setC(x => ({ ...x, inc: v }))} />}
      {climbsRange(active) && <>
        {/* The draft stays as typed: normalising on every keystroke turned "12" into 92 (the
            "1" was pulled above the lower bound first). Save and the engine normalise anyway. */}
        <Stepper label={t('Reps from')} value={c.repsMin ?? range.repsMin} step={stride} decimal={false}
          onChange={v => setC(x => ({ ...x, repsMin: v }))} />
        <Stepper label={t('Reps up to')} value={c.reps ?? range.reps} step={stride} decimal={false}
          onChange={v => setC(x => ({ ...x, reps: v }))} />
      </>}
      {/* Where triple progression stops adding sets; the Sets above are where it starts. */}
      {/* The total a sum-of-reps rule aims at; sets × reps until another is typed. */}
      {active === 'sum' && mode === 'reps' && <Stepper label={t('Total reps')} value={c.sumReps ?? sumTargetOf(c)} step={1} min={1} max={500} decimal={false}
        onChange={v => setC(x => ({ ...x, sumReps: v }))} />}
      {active === 'triple' && <Stepper label={t('Sets up to')} value={c.setsMax ?? setsMaxOf(c)} step={1} decimal={false}
        onChange={v => setC(x => ({ ...x, setsMax: v }))} />}
      {epleyEligible && <Stepper label={t('Deload 1RM (%)')} value={deloadPercent} step={5} min={50} max={95} decimal={false}
        onChange={v => setC(x => ({ ...x, deloadFactor: Number(v) / 100 }))} />}
      {/* Shorter rests stop at this floor; the start is the exercise's own rest (or the default). */}
      {active === 'density' && <Stepper label={t('Rest down to (s)')} value={c.restMin ?? DENSITY_FLOOR} step={15} min={15} max={600} decimal={false}
        onChange={v => setC(x => ({ ...x, restMin: v }))} />}
      {/* The wave's training max (progression.js wavePrescription); empty starts from the estimated max. */}
      {active === 'wave' && mode === 'reps' && <Stepper label={t('Training max ({0})', unit)} value={c.tm ?? ''} step={inc > 0 ? inc : 2.5} min={0} decimal
        onChange={v => setC(x => ({ ...x, tm: v }))} />}
    </div>}
    {/* What the three undulating days ask for, from the reps above. */}
    {active === 'undulating' && mode === 'reps' && <div className="small dim" style={{ marginTop: -8, marginBottom: 18 }}>
      {t('Medium {0} reps · heavy {1} · light {2}', dupReps({ ...c, id: ex.id }, 'medium'), dupReps({ ...c, id: ex.id }, 'heavy'), dupReps({ ...c, id: ex.id }, 'light'))}
    </div>}
    {/* The set schemes stages run through (progression.js stagesOf). */}
    {active === 'stages' && mode === 'reps' && <div className="sect-b" style={{ marginTop: -8, marginBottom: 18 }}>
      <SelectRow title={t('Stages')} value={stageKeyOf(c)} stackedValue
        onChange={k => setC(x => withStages(x, STAGE_SCHEMES[k] || stagesOf(x), stride))}
        options={[...STAGE_CHOICES.map(k => ({ value: k, label: `${k.toUpperCase()}: ${stagesLabel(STAGE_SCHEMES[k])}` })),
          ...(stageKeyOf(c) === 'own' ? [{ value: 'own', label: stagesLabel(stagesOf(c)) }] : [])]} />
    </div>}
    {/* The wave's weeks, and its optional lighter week. */}
    {active === 'wave' && mode === 'reps' && <>
      <div className="small dim" style={{ marginTop: -8, marginBottom: 12 }}>
        {t('Weeks: {0}', waveWeeksOf(c).map(w => `${w.pct.join('/')}% × ${new Set(w.reps).size === 1 ? w.reps[0] : w.reps.join('/')}`).join(' · '))}
        {!(Number(c.tm) > 0) && <> {t('Empty training max: the wave starts at 90% of your estimated max.')}</>}
      </div>
      <div className="sect-b" style={{ marginBottom: 18 }}>
        <Row icon="calendar" iconTint="var(--acc)" title={t('Deload week')}
          subtitle={t('A lighter week at 40, 50 and 60% before the next wave starts.')}>
          <Switch checked={c.wave?.deload === true} onChange={v => setC(x => ({ ...x, wave: { ...(x.wave || {}), deload: v || undefined } }))} />
        </Row>
      </div>
    </>}
    {invalid && <div className="small" role="alert" style={{ color: 'var(--red)', marginTop: -10, marginBottom: 18 }}>
      {t('Enter a positive step to use this progression rule.')}
    </div>}
    {/* Off by default and only written when on, so every plan saved before it stays the shape
        it was. The step is the one above: the gear's own increment, set once per exercise. */}
    {canBackoff && <>
      <div className="sect-b" style={{ marginBottom: 8 }}>
        <Row icon="steps" iconTint="var(--acc)" title={t('Back-off sets')}
          subtitle={t('Each set one step lighter than the one before. The weight above is the first set.')}>
          <Switch checked={backoff} onChange={v => setC(x => ({ ...x, backoff: v || undefined }))} />
        </Row>
      </div>
      <div className="small dim" style={{ marginBottom: 18 }}>
        {backoff
          ? (preview ? t('Sets open at {0}. The first set goes up when every set reaches its reps, and the rest follow it.', preview) : t('The first set goes up when every set reaches its reps, and the rest follow it.'))
          : t('All sets at the same weight.')}
      </div>
    </>}
    {/* Lighter after a break (lib/layoff.js): off by default and written only when on. Loaded
        rep work with a rule; bodyweight and timed work have no weight to take off. */}
    {layoffOffered(c, mode, ex, bw) && active !== 'off' && freestyle !== 'add' && <>
      <div className="sect-b" style={{ marginBottom: layoffGap ? 8 : 18 }}>
        <Row icon="calendar" iconTint="var(--acc)" title={t('Lighter after a break')}
          subtitle={layoffGap ? t('More than {0} days away: the next session starts at 95% of last time, 90% after twice that, 80% after four times.', layoffGap) : t('Start lighter when it has been a while since you last did this.')}>
          <Switch checked={!!layoffGap} onChange={v => setC(x => ({ ...x, layoff: v ? { gapDays: LAYOFF_GAP_DEFAULT } : undefined }))} />
        </Row>
      </div>
      {!!layoffGap && <div className="row cfgrow" style={{ marginBottom: 18 }}>
        <Stepper label={t('Days away before it starts lighter')} value={c.layoff.gapDays ?? LAYOFF_GAP_DEFAULT} step={1} min={LAYOFF_GAP_MIN} max={LAYOFF_GAP_MAX} decimal={false}
          onChange={v => setC(x => ({ ...x, layoff: { gapDays: v } }))} />
      </div>}
    </>}
    {/* The RPE ceiling (#120, progression.js maxRpeOf): off by default, written only when on.
        Stored as RPE; a profile that logs RIR sees and types the same limit as RIR. */}
    {active !== 'off' && active !== 'undulating' && active !== 'wave' && freestyle !== 'add' && <>
      <div className="sect-b" style={{ marginBottom: capRpe != null ? 8 : 18 }}>
        <Row icon="gauge" iconTint="var(--purple)" title={t('Hold progress after a hard session')}
          subtitle={t('Keep the same target when a work set was rated above your limit. Unrated sets never hold it back.')}>
          <Switch checked={capRpe != null} onChange={v => setC(x => ({ ...x, maxRpe: v ? 9 : undefined }))} />
        </Row>
      </div>
      {capRpe != null && <div className="row cfgrow" style={{ marginBottom: 18 }}>
        {capInRir
          ? <Stepper label={t('Fewest reps in reserve')} value={c.maxRpe === '' ? '' : 10 - (Number(c.maxRpe) || 9)} step={0.5} min={10 - MAX_RPE_MAX} max={10 - MAX_RPE_MIN} decimal
            onChange={v => setC(x => ({ ...x, maxRpe: v === '' ? '' : 10 - Number(v) }))} />
          : <Stepper label={t('Highest RPE')} value={c.maxRpe} step={0.5} min={MAX_RPE_MIN} max={MAX_RPE_MAX} decimal
            onChange={v => setC(x => ({ ...x, maxRpe: v }))} />}
      </div>}
    </>}
  </>
}

// The drop-set and rest-pause fields take what is typed and are held to their minimums once left
// (Stepper `min`). A sheet saved from a field still being typed in is held to them here: an
// emptied weight drop would otherwise plan drops at the same weight.
const intensifierToSave = x => (x.type === 'dropset'
  ? (({ on, ...rest }) => ({ ...rest, count: Math.max(1, Math.round(x.count) || 0), pct: Math.max(5, Number(x.pct) || 0), ...(on === 'last' ? { on: 'last' } : {}) }))(x)
  : x.type === 'restpause'
    ? { ...x, totalReps: Math.max(1, Math.round(x.totalReps) || 0), restSec: Math.max(5, Number(x.restSec) || 0) }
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
    exConfigSheet(b, start, cfg => set(latest.current.subs, { ...latest.current.configs, [b.id]: cfg }), null, routine)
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
function ExConfig({ ex, existing, onSave, onDelete, onReplace, close, routine, initial, saveLabel, backupsEditable, freestyle }) {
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
  const [c, setC] = useState(() => {
    const cfg = { ...seed }
    // A session's target carries the meaning of its dumbbell weight as a stamp (lib/dumbbells.js);
    // one that only repeats the exercise's own default is not the slot's choice, so it is not kept.
    if (cfg.dbLoad != null && dbLoadOf(cfg.dbLoad) === dbLoadFor(st, ex.id)) delete cfg.dbLoad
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
  const [showOther, setShowOther] = useState(false)
  // Both default from the dataset and are then whatever the config says — see isBw.
  const bw = !cardio && isBw({ ...c, id: ex.id })
  const perSide = isPerSide(c)
  // Bands per set (lib/bands.js): the exercise's own say lives in S.bandEx, for every slot of it.
  const bandsByEq = usesBands({}, ex.id)
  const bandsOn = mode === 'reps' && usesBands(live, ex.id)
  const setBandsOn = on => update(s => { s.bandEx = withBandEx(s.bandEx, ex.id, on, bandsByEq) })
  // What a warm-up rests without one of its own, for its wheel to open on (#735): the profile's,
  // else the work sets' (lib/supersetFlow.js warmupRestSecFor).
  const warmApplies = warmAll !== null ? warmAll : ownExerciseRest(c) ?? st.restSec
  // Pyramid sets: one rep target per set, in place of the flat Sets × Reps (CONTEXT.md).
  const pyramid = mode === 'reps' && isPyramid({ ...c, mode })
  const setPyramidAt = (i, v) => setC(x => ({ ...x, pyramid: x.pyramid.map((p, j) => (j === i ? v : p)) }))
  // Freestyle follows no rule unless one is picked on the exercise mid-workout (ProgressionFields, #910).
  const ruleless = !routine && (freestyle === 'add' || (freestyle === 'edit' && !c.prog))
  const progressionPolicy = ruleless ? 'off' : policyFor({ ...c, id: ex.id }, routine, mode, profileRule(st))
  const progressionStepInvalid = !progressionStepIsValid(progressionStepOf(c, mode, ex, st.unit), progressionPolicy, c.backoff === true && backoffOffered(c, mode, ex, bw), weightlessOf(c, mode, bw))
  const activePolicy = progressionPolicy
  // Both climb a range: the flat Reps stepper gives way to "Reps from" / "Reps up to".
  const ranged = mode === 'reps' && climbsRange(activePolicy)
  const triple = mode === 'reps' && activePolicy === 'triple'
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
  // A carry switched between metres and yards (N18) lands on a whole number of the new unit, its
  // own step too: 40 m becomes 44 yd, not 43.7.
  const setMUnit = u => setC(x => {
    if (u === mUnitOf(x)) return x
    const snap = v => (Number(v) > 0 ? fromLen(Math.max(1, Math.round(toLen(Number(v), u))), u) : v)
    const { mUnit: _was, ...rest } = x
    return { ...rest, ...(u === 'yd' ? { mUnit: 'yd' } : {}), m: snap(x.m), ...(x.inc > 0 ? { inc: snap(x.inc) } : {}) }
  })
  // Back in the profile's unit, a number shown and left alone kept exactly as it was stored.
  // The slot's mobility or cool-down block (N19) is kept whichever sheet saves it, the way its
  // backups are, so an edit in a running session never moves it back into the main work.
  const saveAs = out => {
    const { block: _block, ...rest } = out
    const block = blockOf(c)
    onSave(storedTarget(useStore.getState().S, ex.id, block ? { ...rest, block } : rest, seedStored))
  }
  const save = () => {
    if (progressionStepInvalid) return
    close()
    const sets = Math.min(PLAN_MAX_SETS, Math.max(1, Math.round(c.sets) || (cardio ? 1 : 3)))
    // Only carry progression settings that differ from the inherited default, so a plan file
    // stays readable and "follow the routine" keeps meaning exactly that.
    const prog = {}
    if (c.prog) prog.prog = c.prog
    if (c.inc > 0) prog.inc = c.inc
    // Epley deloading is configurable per occurrence, but the default stays omitted so older
    // plans retain their compact shape and keep the existing 90% behaviour.
    if (mode === 'reps' && !bw && (activePolicy === 'linear' || climbsRange(activePolicy))) {
      const deloadFactor = Math.max(0.5, Math.min(0.95, Number(c.deloadFactor) || 0.9))
      if (deloadFactor !== 0.9) prog.deloadFactor = deloadFactor
    }
    // Lighter after a break (lib/layoff.js): only when on, the gap kept in range, and only where
    // the switch is offered (layoffOffered).
    if (layoffOffered(c, mode, ex, bw) && activePolicy !== 'off' && layoffGapOf(c) != null) prog.layoff = { gapDays: layoffGapOf(c) }
    // The RPE ceiling: only when on, held to 7 to 9.5 in half steps.
    if (c.maxRpe != null && c.maxRpe !== '' && activePolicy !== 'off' && activePolicy !== 'undulating' && activePolicy !== 'wave') prog.maxRpe = Math.min(MAX_RPE_MAX, Math.max(MAX_RPE_MIN, Math.round((Number(c.maxRpe) || 9) * 2) / 2))
    // The wave: its training max when one is typed, and its deload week or weeks of your own.
    if (mode === 'reps' && activePolicy === 'wave') {
      if (Number(c.tm) > 0) prog.tm = Math.min(2000, Number(c.tm))
      if (waveSettingsOf(c)) prog.wave = waveSettingsOf(c)
    }
    // Shorter rests: the floor, only when it is not the default.
    if (mode === 'reps' && activePolicy === 'density') {
      const restMin = Math.max(15, Math.min(600, Math.round(Number(c.restMin)) || DENSITY_FLOOR))
      if (restMin !== DENSITY_FLOOR) prog.restMin = restMin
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
    // "Last set to failure": written only when on, so a plan that never asked keeps its shape.
    const withFailure = c.lastToFailure === true ? { lastToFailure: true } : {}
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
        : perSide && c.sideRestSec > 0 ? { sideRestSec: Math.round(c.sideRestSec) } : {}),
      // Holds that start by themselves, this exercise's own say (lib/auto-holds.js autoHoldsFor):
      // written only when picked, so every other hold follows Settings.
      ...(mode === 'time' && typeof c.autoHold === 'boolean' ? { autoHold: c.autoHold } : {}),
    }
    // The treadmill's grade, only when it has one, so a flat slot keeps the shape it had.
    const incline = clampIncline(c.incline)
    const level = clampLevel(c.level)
    if (cardio) saveAs({ sets, min: Math.max(1, Math.round(c.min) || 20), speed: Math.max(0, c.speed || 8), ...(incline > 0 ? { incline } : {}), ...(level > 0 ? { level } : {}), ...withNote, ...withRest, ...withNext, ...withSubs })
    else if (mode === 'distance') {
      // In yards (N18) the metres are kept to four places, so 20 yd stays 18.288 m and reads 20.
      const yd = mUnitOf(c) === 'yd'
      const m = yd ? Math.max(M_PER_YD, Math.round((Number(c.m) || fromLen(20, 'yd')) * 10000) / 10000) : Math.max(1, Math.round(c.m) || 20)
      saveAs({ sets, mode: 'distance', m, ...(yd ? { mUnit: 'yd' } : {}), weight: Math.max(0, c.weight || 0), ...flags, ...prog, ...withNote, ...withWarmups, ...withRest, ...withSetRests, ...withMeant, ...withFailure, ...withSubs })
    }
    else if (mode === 'time') saveAs({ sets, mode: 'time', sec: Math.max(1, Math.round(c.sec) || 45), weight: Math.max(0, c.weight || 0), ...flags, ...(perSide ? { side: true } : {}), ...prog, ...withNote, ...withWarmups, ...withRest, ...withSetRests, ...withMeant, ...withFailure, ...withSubs })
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
      const planBands = bandsOn && !perSide ? setBandsOf({ bands: c.bands }) : []
      const out = { sets, mode: 'reps', reps, weight: Math.max(0, c.weight || 0), ...flags, ...(perSide ? { side: true } : {}), ...prog, ...withNote, ...withWarmups, ...withRest, ...withSetRests, ...withMeant, ...withSubs, ...(planBands.length ? { bands: planBands } : {}) }
      const tempo = normalizeTempo(c.tempo)
      if (tempo) out.tempo = tempo
      // The list is the prescription; sets and reps follow it, so everything that reads the
      // flat target (a config sheet reopened with the toggle off, older builds) still makes sense.
      const list = pyramid ? normalizePyramid(c.pyramid, stride) : []
      if (list.length) Object.assign(out, flatFromPyramid(list), { pyramid: list })
      const pyramidRest = list.length ? normalizePyramidRest(c.pyramidRest, list.length) : []
      if (pyramidRest.length) out.pyramidRest = pyramidRest
      const pyramidWeight = list.length && !bw ? normalizePyramidWeight(c.pyramidWeight, list.length) : []
      if (pyramidWeight.length) out.pyramidWeight = pyramidWeight
      if (ranged) out.repsMin = range.repsMin
      // Triple progression's set ceiling, written only when it is above the starting sets: at the
      // same number it would add nothing, and the plan keeps the shape it had.
      if (triple && !list.length && setsMaxOf(c) > sets) out.setsMax = setsMaxOf(c)
      // Sum of reps' total, written only when it is not sets × reps, the total it aims at anyway.
      // Stages' own schemes, written only when they are not the T1 default the rule runs anyway.
      if (activePolicy === 'stages' && !list.length && stageSettingsOf(c)) out.stages = stageSettingsOf(c)
      if (activePolicy === 'sum' && !list.length && Math.round(Number(c.sumReps)) > 0 && Math.round(Number(c.sumReps)) !== sets * reps) out.sumReps = Math.min(500, Math.round(Number(c.sumReps)))
      // A ceiling below the working reps would tell you to add a set on day one.
      if (bw && !(out.weight > 0) && c.repsMax > 0) out.repsMax = Math.max(reps, Math.round(c.repsMax))
      // Every set in this exercise becomes a drop-set/rest-pause (buildSets stamps the rows) —
      // decided here, in the plan, not re-decided live each time you train it.
      if (!list.length && activePolicy !== 'wave' && c.intensifier && c.intensifier.type) out.intensifier = intensifierToSave(c.intensifier)
      // Back-off sets: written only when on, and only where the sheet offered them.
      if (c.backoff === true && activePolicy !== 'wave' && backoffOffered(out, 'reps', ex, bw) && isBackoff({ ...out, backoff: true })) out.backoff = true
      // A pyramid has its own Max set for this, so the flag is not offered (or kept) there.
      if (!list.length) Object.assign(out, withFailure)
      saveAs(out)
    }
  }
  return <>
    {ex.missing ? <h3 className={exerciseNameClass(ex)}>{exerciseNameFor(ex)}</h3>
      : <div className="row between" style={{ gap: 8, alignItems: 'flex-start' }}>
          <h3 className={exerciseNameClass(ex)}>{exerciseNameFor(ex)}</h3>
          <FavButton id={ex.id} />
        </div>}
    <Media ex={ex} notes={c.notes} />
    {/* The same tags the exercise detail sheet shows, secondaries included: choosing what goes
        into a plan is exactly when "what else does this hit" matters, and until now that was
        only visible from the Exercises tab, after the fact. Custom exercises and the newer
        metadata name muscles by the map's ids ("forearm", "gluteal"), which only MUSCLE_NAME
        turns into a translatable label. */}
    <div className="row" style={{ gap: 6, flexWrap: 'wrap', margin: '10px 0 14px' }}>
      {detailTags(ex).map(tg => {
        if (tg.other) {
          if (!showOther) return <button key={tg.key} type="button" className="tag" onClick={() => setShowOther(true)}>{tg.label}</button>
          return [
            ...tg.other.map((m, i) => <span key={tg.key + '-o-' + i} className="tag dim">{m.label} {m.pct}</span>),
            <button key={tg.key + '-close'} type="button" className="tag" onClick={() => setShowOther(false)} aria-label={t('Close')}>×</button>,
          ]
        }
        return <span key={tg.key} className={'tag' + (tg.acc ? ' acc' : '')}>{tg.icon && <Icon name={tg.icon} />}{tg.label}</span>
      })}
    </div>
    {descFor(ex) && <div className="exnote">{descFor(ex)}</div>}
    <div style={{ marginBottom: 14 }}>
      <Segmented className="seg-range" value={mode} onChange={setMode}
        options={[...(cardioEx ? [{ value: 'cardio', label: t('Cardio') }] : []), { value: 'reps', label: t('Reps') }, { value: 'time', label: t('Time') }, { value: 'distance', label: t('Distance') }]} />
    </div>
    {/* Metres or yards for a carry or a sled (N18). The plan stays in metres either way. */}
    {mode === 'distance' && <div style={{ marginBottom: 14 }}>
      <Segmented className="seg-inline" value={mUnitOf(c)} onChange={setMUnit}
        options={[{ value: 'm', label: t('Metres') }, { value: 'yd', label: t('Yards') }]} />
    </div>}
    <div className="row cfgrow" style={{ marginBottom: mode === 'time' ? 8 : 18 }}>
      {cardio ? <>
        <Stepper label={t('Intervals')} value={c.sets} step={1} decimal={false} onChange={v => setC(x => ({ ...x, sets: v }))} />
        <Stepper label={t('Minutes')} value={c.min} step={1} decimal={false} onChange={v => setC(x => ({ ...x, min: v }))} />
        {/* Typed and stepped in the profile's unit, kept in km/h (lib/speed.js). */}
        <Stepper label={speedUnit === 'mph' ? t('Speed (mph)') : t('Speed (km/h)')} value={toSpeed(c.speed, speedUnit)} step={0.5}
          onChange={v => setC(x => ({ ...x, speed: fromSpeed(v, speedUnit) }))} />
        {/* The grade it starts at, where the exercise has one (lib/incline.js); the workout rows
            take it from here when last time had none. */}
        {(inclineFits(ex) || c.incline > 0) && <Stepper label={t('Incline (%)')} value={c.incline || 0} step={INCLINE_STEP} max={INCLINE_MAX}
          onChange={v => setC(x => ({ ...x, incline: clampIncline(v) }))} />}
        {/* The resistance level it starts at on a bike, a rower or a cross trainer. */}
        {(levelFits(ex) || c.level > 0) && <Stepper label={t('Level')} value={c.level || 0} step={1} decimal={false} max={LEVEL_MAX}
          onChange={v => setC(x => ({ ...x, level: clampLevel(v) }))} />}
      </> : mode === 'distance' ? <>
        {/* A carry or a sled (Reddit, #1011): metres per set, and the load. Yards (N18) are the
            same metres typed and shown in yards. */}
        <Stepper label={t('Sets')} value={c.sets} step={1} min={1} max={PLAN_MAX_SETS} decimal={false} onChange={v => setC(x => ({ ...x, sets: v }))} />
        <Stepper label={mUnitOf(c) === 'yd' ? t('Yards') : t('Metres')} value={toLen(c.m, mUnitOf(c))} step={5} decimal={false}
          onChange={v => setC(x => ({ ...x, m: fromLen(v, mUnitOf(x)) }))} />
        {!bw && <Stepper label={t('Weight ({0})', st.unit)} value={c.weight} step={2.5} onChange={v => setC(x => ({ ...x, weight: v }))} />}
      </> : mode === 'time' ? <>
        <Stepper label={t('Sets')} value={c.sets} step={1} min={1} max={PLAN_MAX_SETS} decimal={false} onChange={v => setC(x => ({ ...x, sets: v }))} />
        <Stepper label={t('Seconds')} value={c.sec} step={5} decimal={false} onChange={v => setC(x => ({ ...x, sec: v }))} />
        {/* A bodyweight hold's load is the "Added" row below — showing both put two fields on
            one value. */}
        {!bw && <Stepper label={t('Weight ({0})', st.unit)} value={c.weight} step={2.5} onChange={v => setC(x => ({ ...x, weight: v }))} />}
      </> : <>
        {/* Rest-pause always trains as exactly two rows — a warm-up at this rep count, then one
            rest-pause work set — so "Sets" has nothing left to mean and only invites a mismatch. */}
        {c.intensifier?.type !== 'restpause' && !pyramid &&
          <Stepper label={triple ? t('Sets from') : t('Sets')} value={c.sets} step={1} min={1} max={PLAN_MAX_SETS} decimal={false} onChange={v => setC(x => ({ ...x, sets: v }))} />}
        {!ranged && !pyramid && <Stepper label={t('Reps')} value={c.reps} step={perSide ? 2 : 1} max={PLAN_MAX_REPS} decimal={false} onChange={v => setC(x => ({ ...x, reps: v }))} />}
        {/* On bodyweight work the weight stepper is the click #32 is about, so it is not here
            until there is a belt to describe — see the added-weight row below. */}
        {!bw && !pyramid && <Stepper label={t('Weight ({0})', st.unit)} value={c.weight} step={2.5} onChange={v => setC(x => ({ ...x, weight: v }))} />}
      </>}
    </div>
    {/* Pyramid sets: a row per set, each with its own reps or Max, rest and weight. A set left
        at 0 weight starts from that same set last time (buildSets). */}
    {pyramid && <div style={{ marginTop: -10, marginBottom: 18 }}>
      {/* Presets replace the list (and its rests and weights) in one tap; the sheet is not saved
          until Save. */}
      <div className="chips" style={{ marginBottom: 10 }}>
        {PYRAMID_PRESETS.map((preset, k) => <button key={k} type="button" className="chip"
          onClick={() => setC(x => ({ ...x, pyramid: [...preset], pyramidRest: undefined, pyramidWeight: undefined }))}>{pyramidLabel(preset)}</button>)}
      </div>
      {c.pyramid.map((p, i) => <div key={i} style={{ marginBottom: 10 }}>
        <div className="row cfgrow" style={{ marginBottom: 4 }}>
          {p === PYRAMID_MAX
            ? <div className="small"><strong>{t('Set {0}', i + 1)}</strong> · {t('Max: as many reps as you can')}</div>
            : <Stepper label={t('Set {0}', i + 1)} value={p} step={perSide ? 2 : 1} min={1} decimal={false} onChange={v => setPyramidAt(i, v)} />}
          <Stepper label={t('Rest (s)')} of={t('Set {0}', i + 1)} value={(c.pyramidRest || [])[i] || 0} step={15} decimal={false}
            onChange={v => setC(x => {
              const rest = Array.from({ length: x.pyramid.length }, (_, j) => (x.pyramidRest || [])[j] || 0)
              rest[i] = v
              return { ...x, pyramidRest: rest }
            })} />
        </div>
        {/* Bodyweight work has its one "Added" load below instead. */}
        {!bw && <div className="row cfgrow" style={{ marginBottom: 4 }}>
          <Stepper label={t('Weight ({0})', st.unit)} of={t('Set {0}', i + 1)} value={(c.pyramidWeight || [])[i] || 0} step={2.5}
            onChange={v => setC(x => {
              const weight = Array.from({ length: x.pyramid.length }, (_, j) => (x.pyramidWeight || [])[j] || 0)
              weight[i] = v
              return { ...x, pyramidWeight: weight }
            })} />
        </div>}
        <div className="row" style={{ justifyContent: 'flex-end', gap: 8 }}>
          <Button size="sm" variant={p === PYRAMID_MAX ? 'primary' : 'plain'} aria-pressed={p === PYRAMID_MAX} aria-label={nameIn(t('Set {0}', i + 1), t('Max'))}
            onClick={() => setPyramidAt(i, p === PYRAMID_MAX ? (c.reps || 10) : PYRAMID_MAX)}>{t('Max')}</Button>
          {c.pyramid.length > 1 && <Button size="sm" icon="trash" aria-label={nameIn(t('Set {0}', i + 1), t('Remove set'))} title={t('Remove set')}
            onClick={() => setC(x => ({ ...x, pyramid: x.pyramid.filter((_, j) => j !== i), pyramidRest: x.pyramidRest?.filter((_, j) => j !== i), pyramidWeight: x.pyramidWeight?.filter((_, j) => j !== i) }))} />}
        </div>
      </div>)}
      <Button size="sm" icon="plus" disabled={c.pyramid.length >= MAX_PYRAMID_SETS}
        onClick={() => setC(x => ({
          ...x,
          pyramid: [...x.pyramid, x.pyramid[x.pyramid.length - 1]],
          // The new set copies the last one's rest too, like its target.
          pyramidRest: x.pyramidRest?.length ? [...x.pyramid.map((_, j) => x.pyramidRest[j] || 0), x.pyramidRest[x.pyramid.length - 1] || 0] : x.pyramidRest,
          pyramidWeight: x.pyramidWeight?.length ? [...x.pyramid.map((_, j) => x.pyramidWeight[j] || 0), x.pyramidWeight[x.pyramid.length - 1] || 0] : x.pyramidWeight,
        }))}>{t('Add set')}</Button>
      <div className="small dim" style={{ marginTop: 8 }}>{t('A set left at 0 rest uses the exercise’s rest.')}</div>
      {!bw && <div className="small dim" style={{ marginTop: 4 }}>{t('A set left at 0 weight starts from that set’s weight last time.')}</div>}
    </div>}
    {c.intensifier?.type === 'restpause' && <div className="small dim" style={{ marginTop: -10, marginBottom: 18 }}>
      {t('Rest-pause always trains as one warm-up set at this rep count, then one rest-pause work set. "Sets" isn’t used here.')}
    </div>}
    {/* Planned warm-ups: the session used to start at the work weight and you added every
        warm-up by hand, every time. Rest-pause is excluded because it builds its own warm-up
        row, and cardio because an interval plan has no load to ramp. */}
    {!cardio && c.intensifier?.type !== 'restpause' && <WarmupConfig st={st} ex={ex} c={c} setC={setC} />}
    {mode === 'time' && !bw && <div className="small dim" style={{ marginBottom: 18 }}>
      {t('A timer runs while you hold the set. Leave the weight at 0 for bodyweight holds.')}
    </div>}
    {/* Per-exercise rest (issue #10). Its own full-width row, like the other steppers with an
        explanation under them, and outside every mode branch because a heavy triple, a plank
        and a cardio interval all rest — they just do not all want the same break. */}
    {/* The default rest, no timer, or a time of its own: the warm-ups' three choices. The wheel
        opens on the rest that applies now (#735), and 0:00 on it is no timer. */}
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
    {/* The rest after this exercise's last set, into the next one (D#487). */}
    {<>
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
    </>}
    {/* The warm-ups' own rest: the profile's or like the work sets (no field, as always), no timer,
        or a time of their own. The last warm-up still rests the full work rest before the first work set. */}
    {!cardio && <>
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
    </>}
    {/* The break between the two sides of a per-side set. Without one: none for reps, the short
        switch pause for a hold, as before. */}
    {!cardio && perSide && <>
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
    {/* Its part of the session (N19, lib/routine-blocks.js), in the routine editor: the main work, or
        a mobility block before it or a cool-down after it, which count as neither volume nor records. */}
    {backupsEditable && <>
      <div className="sect-b" style={{ marginBottom: 6 }}>
        <SelectRow icon="stretch" iconTint="var(--teal)" title={t('Part of the session')} sheetTitle={t('Part of the session')}
          value={blockOf(c) || 'main'}
          onChange={v => setC(x => { const { block: _b, ...rest } = x; return BLOCKS.includes(v) ? { ...rest, block: v } : rest })}
          options={[{ value: 'main', label: t('Main work') }, ...BLOCKS.map(b => ({ value: b, label: t(BLOCK_NAME[b]) }))]} />
      </div>
      <div className="small dim" style={{ marginBottom: 18 }}>
        {t('Mobility and cool-down don’t count toward volume, records or progression.')}
      </div>
    </>}
    {/* Planned substitutes for this slot, in the routine editor: what the swap sheet offers first
        when the machine is taken. */}
    {backupsEditable && <>
      <div className="sect-b" style={{ marginBottom: 6 }}>
        <Row icon="swap" iconTint="var(--teal)" title={t('Backups')} accessory="chevron"
          value={(c.subs || []).length ? String((c.subs || []).filter(id => EXIDX[id]).length) : t('None')}
          subtitle={(c.subs || []).map(id => EXIDX[id]).filter(Boolean).map(exerciseNameFor).join(', ') || undefined}
          onClick={() => ui().openSheet(done => <BackupsSheet ex={ex} slot={c} routine={routine} subs={c.subs || []} configs={c.subCfg} onChange={(subs, subCfg) => setC(x => ({ ...x, subs, subCfg }))} close={done} />)} />
      </div>
      <div className="small dim" style={{ marginBottom: 18 }}>
        {t('Machine taken? Pick what you’d do instead, and a swap mid-workout offers these first.')}
      </div>
    </>}
    {/* ---------- bodyweight + per side (issues #31/#32/#33) ---------- */}
    {!cardio && <div className="sect-b" style={{ marginBottom: 8 }}>
      <Row icon="figureStrength" iconTint="var(--acc)" title={t('Bodyweight')}
        subtitle={bw ? (mode === 'time' ? t('No weight to enter. Just time the hold.') : t('No weight to enter. Just log the reps.')) : t('Ask for a weight on every set.')}>
        <Switch checked={bw} onChange={v => setC(x => ({ ...x, bodyweight: v, weight: v ? 0 : x.weight }))} />
      </Row>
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
          return climbsRange(policyFor({ ...next, id: ex.id }, routine, 'reps', profileRule(st)))
            ? { ...next, ...normalizeRepRange(next.reps, next.repsMin, v ? 2 : 1) }
            : next
        })} />
      </Row>}
      {/* Resistance bands (Reddit): chips under every set, and the bands each set starts with. */}
      {mode === 'reps' && <Row icon="kettlebell" iconTint="var(--pink)" title={t('Log with bands')}
        subtitle={bandsOn ? t('Each set gets band chips. Pick the ones it starts with below.') : t('Pick the band colour per set, "15 × Red".')}>
        <Switch checked={bandsOn} onChange={setBandsOn} />
      </Row>}
      {bandsOn && !perSide && <div style={{ padding: '4px 12px 10px' }}>
        <BandChips className="plan" label={t('Bands every set starts with')} value={setBandsOf({ bands: c.bands })}
          onToggle={id => setC(x => ({ ...x, bands: toggleSetBand({ bands: x.bands }, id).bands }))} />
      </div>}
      {/* Off keeps the list as `pyramidDraft`, so a stray tap does not lose it before Save
          (save writes neither field unless the toggle is on). */}
      {/* The last work set of every session is marked as taken to failure, like Greyskull's
          final AMRAP set (workout-model isFailureSet, history.js applyFailurePlan). A pyramid
          already has its Max set for that. */}
      {!pyramid && <Row icon="gauge" iconTint="var(--purple)" title={t('Last set to failure')}
        subtitle={c.lastToFailure ? t('The plan reads {0}: the last set goes past the target until nothing is left, and counts as all-out effort unless you rate it.', setsRepsOf({ ...c, mode })) : t('Plan the final set as an all-out one.')}>
        <Switch checked={c.lastToFailure === true} onChange={v => setC(x => ({ ...x, lastToFailure: v || undefined }))} />
      </Row>}
      {mode === 'reps' && <Row icon="steps" iconTint="var(--acc)" title={t('Pyramid sets')}
        subtitle={t('A different rep target for each set, e.g. 12 · 8 · 6 · Max · 12.')}>
        <Switch checked={pyramid} onChange={v => setC(x => (v
          ? { ...x, pyramid: x.pyramidDraft || pyramidFromFlat(x), intensifier: undefined }
          : { ...x, ...flatFromPyramid(x.pyramid), pyramidDraft: x.pyramid, pyramid: undefined }))} />
      </Row>}
      {/* Tempo (#572): seconds down, pause, up, squeeze, shown on the exercise in every workout
          with a guide that counts it. Written only when set, so a slot without keeps its shape. */}
      {mode === 'reps' && <Row icon="stopwatch" iconTint="var(--teal)" title={t('Tempo')}
        subtitle={normalizeTempo(c.tempo) ? t('{0} s per rep, a guide in the workout counts it for you.', repSec(c.tempo)) : t('Like 3-1-1-0: three seconds down, one at the bottom, one up.')}
        value={normalizeTempo(c.tempo) || t('None')} accessory="chevron"
        onClick={() => tempoSheet({ value: normalizeTempo(c.tempo), onDone: v => setC(x => ({ ...x, tempo: v || undefined })) })} />}
    </div>}
    {/* A stepper is too wide to sit in a list row next to a label — it squeezes the text to
        one word per line — so added weight gets the same full-width treatment as sets and
        reps, with its explanation underneath. */}
    {bw && <>
      <div className="row cfgrow" style={{ marginBottom: 8 }}>
        <Stepper label={t('Added ({0})', st.unit)} value={c.weight || 0} step={2.5}
          onChange={v => setC(x => ({ ...x, weight: v }))} />
      </div>
      <div className="small dim" style={{ marginBottom: 18 }}>
        {t('For dips or pull-ups with a belt. Progression then follows the weight.')}
      </div>
    </>}
    {/* The rep ceiling only means something when there is no load to add instead. */}
    {mode === 'reps' && bw && !(c.weight > 0) && <div className="row cfgrow" style={{ marginBottom: 18 }}>
      <Stepper label={t('Top of the range')} value={c.repsMax || 0} step={1} decimal={false}
        onChange={v => setC(x => ({ ...x, repsMax: v }))} />
    </div>}
    {mode === 'reps' && bw && !(c.weight > 0) && <div className="small dim" style={{ marginTop: -10, marginBottom: 18 }}>
      {c.repsMax > 0
        ? t('Reps climb to {0}, then a set is added and the reps start over. At {1} sets it asks you to add weight instead.', c.repsMax, MAX_BW_SETS)
        : t('Reps climb by one whenever every set was clean. Set a ceiling to add sets instead of reps forever.')}
    </div>}
    {/* A pyramid already shapes every set; a drop-set or rest-pause would reshape them again. */}
    {/* A wave's sets are its own too (progression.js wavePrescription). */}
    {mode === 'reps' && !pyramid && activePolicy !== 'wave' && <>
      <h4 className="sec">{t('Set type')}</h4>
      <div className="sect-b" style={{ marginBottom: 8 }}>
        <SelectRow title={t('Intensifier')} sheetTitle={t('Intensifier')} value={c.intensifier?.type || ''}
          onChange={v => setC(x => ({
            ...x,
            intensifier: !v ? undefined : v === 'dropset'
              ? { type: 'dropset', count: x.intensifier?.count || 1, pct: x.intensifier?.pct || 20 }
              // The activation set's own reps are whatever "Reps" above already says — a
              // rest-pause plan only adds two new numbers: the total extra reps wanted past
              // it, and the rest between the bursts that total gets split into.
              : v === 'cluster'
                // A cluster set keeps the sets and reps above and cuts each set into mini-sets.
                ? { type: 'cluster', size: x.intensifier?.size || Math.min(3, Math.max(1, Math.round((x.reps || 9) / 3))), restSec: x.intensifier?.type === 'cluster' ? x.intensifier.restSec : 20 }
                : { type: 'restpause', totalReps: x.intensifier?.totalReps || x.reps || 8, restSec: x.intensifier?.restSec || st.restPauseSec || 15 },
          }))}
          options={[
            { value: '', label: t('None') },
            { value: 'dropset', label: t('Drop-set') },
            { value: 'restpause', label: t('Rest-pause') },
            { value: 'cluster', label: t('Cluster') },
          ]} />
      </div>
      {c.intensifier?.type === 'dropset' && <>
        {/* Reddit: drops on the last set only, planned once instead of added every session. */}
        <Segmented className="seg-drops" value={c.intensifier.on === 'last' ? 'last' : 'all'}
          onChange={v => setC(x => ({ ...x, intensifier: { ...x.intensifier, on: v === 'last' ? 'last' : undefined } }))}
          options={[{ value: 'all', label: t('Every set') }, { value: 'last', label: t('Last set only') }]} />
        <div className="row cfgrow" style={{ marginBottom: 8, marginTop: 8 }}>
          <Stepper label={t('Drops')} value={c.intensifier.count} step={1} min={1} decimal={false}
            onChange={v => setC(x => ({ ...x, intensifier: { ...x.intensifier, count: v } }))} />
          <Stepper label={t('Weight drop (%)')} value={c.intensifier.pct} step={5} min={5} decimal={false}
            onChange={v => setC(x => ({ ...x, intensifier: { ...x.intensifier, pct: v } }))} />
        </div>
      </>}
      {c.intensifier?.type === 'restpause' && <div className="row cfgrow" style={{ marginBottom: 8 }}>
        <Stepper label={t('Rest-pause reps')} value={c.intensifier.totalReps} step={1} min={1} decimal={false}
          onChange={v => setC(x => ({ ...x, intensifier: { ...x.intensifier, totalReps: v } }))} />
        <Stepper label={t('Rest (s)')} value={c.intensifier.restSec} step={5} min={5} decimal={false}
          onChange={v => setC(x => ({ ...x, intensifier: { ...x.intensifier, restSec: v } }))} />
      </div>}
      {c.intensifier?.type === 'cluster' && <div className="row cfgrow" style={{ marginBottom: 8 }}>
        <Stepper label={t('Reps per mini-set')} value={c.intensifier.size} step={1} min={1} decimal={false}
          onChange={v => setC(x => ({ ...x, intensifier: { ...x.intensifier, size: v } }))} />
        <Stepper label={t('Rest (s)')} value={c.intensifier.restSec} step={5} min={5} decimal={false}
          onChange={v => setC(x => ({ ...x, intensifier: { ...x.intensifier, restSec: v } }))} />
      </div>}
      {c.intensifier?.type && <div className="small dim" style={{ marginTop: -2, marginBottom: 18 }}>
        {c.intensifier.type === 'dropset'
          ? c.intensifier.on === 'last'
            ? t('Your last set becomes a drop-set: after it, {0} drop(s) with no rest, each about {1}% lighter. The other sets stay straight.', c.intensifier.count, c.intensifier.pct)
            : t('Every set becomes a drop-set: after the main set, {0} drop(s) with no rest, each about {1}% lighter.', c.intensifier.count, c.intensifier.pct)
          : c.intensifier.type === 'cluster'
            ? t('Every set becomes a cluster: {0} reps in mini-sets of {1}, {2}s to breathe between them, same weight throughout. Heavy work with fewer ugly last reps.', c.reps || 0, c.intensifier.size, c.intensifier.restSec)
          : t('Every set becomes rest-pause: {0} reps to start, then {1} more split into short bursts, {2}s rest before each, roughly halving each time.', c.reps || 0, c.intensifier.totalReps, c.intensifier.restSec)}
      </div>}
    </>}
    {/* What a dumbbell weight means, for this routine's slot (cfg.dbLoad). Picking what the
        exercise already means drops the key, so the slot follows the exercise's default again. */}
    {isBellEx(ex) && !bw && mode !== 'cardio' && <>
      <h4 className="sec">{t('Weight means')}</h4>
      <DbLoadPicker ex={ex} cfg={c} value={dbLoadFor(st, { ...c, id: ex.id })}
        onChange={v => setC(x => ({ ...x, dbLoad: v === dbLoadFor(st, ex.id) ? undefined : v }))} />
    </>}
    {/* How the weight is plate-loaded and what the bar weighs — per exercise, not per plan, so
        it sits apart from the config fields above and writes straight to S.barWeights/S.loadKind. */}
    {/* What is typed above is held in the unit on screen; a switch converts it with the unit. */}
    {!cardio && <>
      <h4 className="sec">{t('Weight unit')}</h4>
      <ExUnitRow ex={ex} onChange={(before, after) => setC(x => viewTarget(after, ex.id, storedTarget(before, ex.id, x, seedStored)))} />
      <GymSplitRow ex={ex} />
    </>}
    {mode === 'reps' && <>
      <h4 className="sec">{t('Plate loading')}</h4>
      <BarWeightEditor ex={ex} cfg={c} extra={t('Applies to this exercise everywhere, not just this plan.')} />
      {canHaveStack(ex) && !bw && <><h4 className="sec">{t('Weight stack')}</h4><StackEditor ex={ex} /></>}
    </>}
    {pyramid
      ? <div className="small dim" style={{ marginBottom: 18 }}>{t('Weight is up to you: pyramid sets are not progressed automatically.')}</div>
      : <ProgressionFields ex={ex} mode={mode} c={c} setC={setC} routine={routine} unit={st.unit} perSide={perSide} bw={bw} fallback={profileRule(st)} freestyle={routine ? false : freestyle} />}
    <textarea className="input" rows={3} maxLength={500} style={{ marginBottom: 18 }}
      placeholder={t('Note (optional): loading cues, "bar only, then +1 plate/side each set", anything worth remembering')}
      value={c.note || ''} onChange={e => setC(x => ({ ...x, note: e.target.value }))} />
    {/* What saving does, when it is neither of the two usual things: the routine editor's
        Replace (#110) seeds this sheet with the slot it replaces, and saving puts the exercise
        into that slot. */}
    <Button variant="primary" disabled={progressionStepInvalid} onClick={save}>{saveLabel || (existing ? t('Save') : t('Add to routine'))}</Button>
    {isCustomEx(ex) && <><div style={{ height: 8 }} /><Button icon="pencil" onClick={() => { close(); customExSheet(ex) }}>{t('Edit or delete this exercise')}</Button></>}
    {/* The routine editor's counterpart to a workout's Swap (#110): another exercise in this
        slot, with the slot's sets, reps, weight, rule and note kept (lib/routines.js). What was
        changed on this sheet and not saved is left behind, as closing it would. */}
    {onReplace && <><div style={{ height: 8 }} /><Button icon="swap" onClick={() => { close(); onReplace() }}>{t('Replace exercise')}</Button></>}
    {onDelete && <><div style={{ height: 8 }} /><Button variant="danger" onClick={() => { close(); onDelete() }}>{t('Remove from routine')}</Button></>}
  </>
}
// `opts.backups`: the routine editor's sheet, where the slot's planned substitutes are picked.
export const exConfigSheet = (ex, existing, onSave, onDelete, routine, initial, onReplace, saveLabel, opts = {}) => ui().openSheet(close => <ExConfig ex={ex} existing={existing} initial={initial} onSave={onSave} onDelete={onDelete} onReplace={onReplace} routine={routine} saveLabel={saveLabel} backupsEditable={!!opts.backups} freestyle={opts.freestyle === 'add' || opts.freestyle === 'edit' ? opts.freestyle : false} close={close} />)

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
    <h3 style={{ marginBottom: 2 }}>{cardio ? t('How hard did that feel?') : t('How hard was that set?')}</h3>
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
          <button aria-label={t('Decrease')} onClick={() => set(stepEffort(kind, v, -1))}><Icon name="minus" /></button>
          <span className="val"><NumberField decimal nullable value={v ?? ''} placeholder="–"
            onChange={nv => set(capEffort(kind, nv))} /></span>
          <button aria-label={t('Increase')} onClick={() => set(stepEffort(kind, v, 1))}><Icon name="plus" /></button>
        </div>
      </div>
    </div>
    {v != null && <>
      <div style={{ height: 10 }} />
      {/* Only after the exact field has moved the value off what is stored: the preset rows
          close themselves, so this row exists for the one path that does not. */}
      {v !== (value ?? null) && <Button icon="check" onClick={() => commit(v)}>{t('Done')}</Button>}
      <Button variant="ghost" className="dim" icon="xmark" onClick={() => commit(null)}>{t('Clear rating')}</Button>
    </>}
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
  const blob = new Blob([json], { type: 'application/json' })
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name; a.click(); URL.revokeObjectURL(a.href)
  toast(t('Programme file saved. Send it to a friend!'))
}
// The print step (components/PrintPlanSheet.jsx): "With pictures", then the browser's print
// dialog (→ Save as PDF) on the web or the OS print flow via the native Print plugin in the app
// (Android's WebView has no window.print()). Same printable HTML both ways. Without `routineId`
// it is the whole week; with it, that one routine (#282), and `name` names its print job.
export const printPlanSheet = ({ routineId, name } = {}) =>
  ui().openSheet(close => <PrintPlanSheet routineId={routineId} name={name} close={close} />)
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
    update(s => mergePlan(s, bundle, { schedule }))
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
    {bundle.dropped > 0 && <div className="small" style={{ color: 'var(--gold-ink)', marginBottom: 14, lineHeight: 1.4 }}>
      {t(bundle.dropped === 1
        ? '{0} exercise in the file isn’t in your library and was left out.'
        : '{0} exercises in the file aren’t in your library and were left out.', bundle.dropped)}
    </div>}
    {bundle.droppedVariants > 0 && <div className="small" style={{ color: 'var(--gold-ink)', marginBottom: 14, lineHeight: 1.4 }}>
      {t('Some routine variants will be left out.')}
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
  const changed = hasOvr && pinState(st, st.dayPlan[iso]) !== 'done'
  // The plan the day would have without its override — the weekday's routines, and in a coach
  // week the queue's session for the day in front of them, same as the Home row shows.
  const { [iso]: _ovr, ...noOvr } = st.dayPlan
  const weeklyNames = effectiveRoutineIds({ ...st, dayPlan: noOvr }, iso).map(id => st.routines.find(r => r.id === id)?.name).filter(Boolean)
  // A weekday can hold several routines; the per-date override stays single-pick, so picking
  // one here collapses a combined day to it (docs/dev/COMBINE_ROUTINES.md §8). The check marks
  // show everything currently planned for the day.
  const effIds = effectiveRoutineIds(st, iso)
  // A planned day in the past with nothing logged was missed — or trained and never logged,
  // like a run you forgot to start the app for (#284). Logging it opens "Log a past workout" on
  // that date with the day's routines picked, where the time and the duration can still change.
  const missed = iso < todayISO() && effIds.length > 0 && !workoutsOn(st, iso).length
  const logIt = () => { close(); logPastWorkoutSheet({ iso, routineIds: effIds }) }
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
  const pinnedOn = Object.entries(st.dayPlan).filter(([d, id]) => d >= todayISO() && remaining.includes(id)).sort()
    .reduce((m, [d, id]) => (m[id] ? m : { ...m, [id]: d }), {})
  const set = v => {
    update(s => { if (!v) delete s.dayPlan[iso]; else s.dayPlan[iso] = v })
    close()
    toast(v === '' ? t('Back to weekly plan') : v === 'rest' ? t('{0} set to rest', fmtDate(iso)) : t('{0} planned for {1}', (st.routines.find(r => r.id === v) || {}).name, fmtDate(iso)))
  }
  const row = r => <div key={r.id} className="item" {...tappable(() => set(r.id))}>
    <span className="lrow-i"><Icon name={glyphOf(r.emoji)} /></span>
    <div className="grow"><div className="tt">{r.name}</div><div className="ss">{pinnedOn[r.id] && pinnedOn[r.id] !== iso ? fmtDate(pinnedOn[r.id], true) : exCount(r.ex.length)}</div></div>
    {effIds.includes(r.id) && <Icon name="check" className="accent" />}</div>
  return <>
    <h3>{fmtDate(iso, true)}</h3>
    <div className="muted small" style={{ marginBottom: 12 }}>{t('Weekly plan:')} {weeklyNames.length ? deriveSessionName(weeklyNames) : t('Rest')}{changed && <span style={{ color: 'var(--orange-ink)' }}> · {t('changed for this day')}</span>}<br />{t('Sick, missed a day or want a different session? Pick what to train instead.')}</div>
    {missed && <div style={{ marginBottom: 14 }}><Button variant="primary" icon="checkCircle" onClick={logIt}>{t('Log this workout')}</Button></div>}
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
        <span className="lrow-i rec-i" aria-hidden="true"><Icon name="sparkles" /></span>
        <div className="grow"><div className="tt">{t('Log recovery')}</div><div className="ss">{t('Sauna, ice bath, massage, mobility')}</div></div>
        <Icon name="plus" className="chev" />
      </div>}
    </div>}
    {coach.length > 0 && <>
      <h4 className="sec" style={{ marginTop: 0 }}>{ownLoop ? t('Your loop') : t('Coach week')}</h4>
      <div className="list" style={{ marginBottom: 8 }}>{coach.map(row)}</div>
    </>}
    <div className="list">
      {st.routines.filter(r => !remaining.includes(r.id)).map(row)}
      <div className="item" {...tappable(() => set('rest'))}><span className="lrow-i" style={{ background: 'var(--surface-3)' }}><Icon name="moon" /></span><div className="grow"><div className="tt">{t('Rest / skip this day')}</div></div>{effIds.length === 0 && <Icon name="check" className="accent" />}</div>
      {hasOvr && <div className="item" {...tappable(() => set(''))}><span className="lrow-i" style={{ background: 'var(--surface-3)' }}><Icon name="reset" /></span><div className="grow"><div className="tt">{t('Back to weekly plan')}</div></div></div>}
    </div>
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
    <div style={{ height: 18 }} />
    <Button variant="primary" onClick={save}>{t('Save')}</Button>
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
      {st.routines.map(r => {
        const on = cur.includes(r.id)
        return <div key={r.id} className="item menu-item" aria-pressed={on} {...tappable(() => toggle(r.id))}>
          <span className="lrow-i"><Icon name={glyphOf(r.emoji)} /></span>
          <div className="grow"><div className="tt">{r.name}</div><div className="ss">{exCount(r.ex.length)}</div></div>
          <span className={'menu-on' + (on ? ' is-on' : '')}><Icon name="check" /></span>
        </div>
      })}
    </div>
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
  const today = todayISO()
  const save = () => {
    if (!date || date > today) { toast(t('Pick a day up to today')); return }
    // Nothing to do, and nothing to push: a no-op save and a workout deleted from another
    // sheet both just close.
    if (date === w.d && time === startTimeOf(w)) { close(); return }
    if (!(S().workouts || []).some(x => sameWorkout(x, w))) { close(); return }
    // It keeps its length, so the end it would have is what has to be in the past.
    if (endsInFuture(date, time, durationMinOf(w))) { toast(t('That’s still in the future. Try an earlier start.')); return }
    update(s => {
      const next = moveWorkout(s.workouts, w, date, time)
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
      <DateField compact value={date} max={today} onChange={setDate} label={t('Date')} /></Row>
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
    <Stepper label={t('Duration')} unit={t('min')} value={dur} step={5} min={0} decimal={false} invalid={durInvalid || durTooLong} onChange={v => setDur(Math.round(v))} />
    {durInvalid && <div className="small" style={{ color: 'var(--red)', marginTop: 6 }}>{t('Enter how long it took (at least 1 minute).')}</div>}
    {durTooLong && <div className="small" style={{ color: 'var(--red)', marginTop: 6 }}>{t('That’s more than a day. Keep it to 24 hours or less.')}</div>}
    <div style={{ height: 18 }} />
    <Button variant="primary" onClick={save}>{t('Save')}</Button>
  </>
}
export const workoutDurationSheet = (w, onDone) => ui().openSheet(close => <WorkoutDurationEdit w={w} onDone={onDone} close={close} />)

function WorkoutDetail({ w, close }) {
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
  // Linking gear is an edit of the saved workout too, stamped the same way, and only when it changed.
  const setGear = id => update(s => {
    const rec = s.workouts.find(x => sameWorkout(x, w))
    if (!rec || (workoutGear(rec) || null) === (id || null)) return
    if (id) rec.gear = id; else delete rec.gear
    stampWorkout(rec)
  })
  const nameOf = e => (EXIDX[e.id] ? exerciseNameFor(EXIDX[e.id]) : (e.n || e.id))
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
    const trends = last ? setTrendsFor(ve, viewEntry(st, { ...last, id: e.id }), { formula: formulaOf(st) }) : []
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
    // Where this session's best estimate stands among every session of the lift (N4), with the trophies.
    const rankText = liveRecordsOn(st) ? sessionRankText(sessionRank(st, w, e.id, { as: entryDbLoad(e), formula: formulaOf(st) })) : null
    // The row is not a button (card dismiss pass): the text opens the history, stretched over the row
    // (.tap-main), and the picture is its own button above it for the exercise's details.
    return <div key={i} className="row wd-ex tap-host" style={{ alignItems: 'flex-start' }}>
      {ex && <button type="button" className="wd-thumb" aria-label={nameIn(exerciseNameText(ex), t('Details'))} aria-haspopup="dialog" onClick={() => exerciseDetailSheet(ex)}><Thumb ex={ex} /></button>}
      <button type="button" className="grow item-open tap-main" aria-haspopup="dialog" onClick={() => exerciseHistorySheet(e.id)}><span className={`tt ${exerciseNameClass(ex)}`} style={{ fontWeight: 600 }}>{nameOf(e)} {statsPrs(st, w).includes(e.id) && <span className="pr"><Icon name="trophy" />PR</span>}</span>
        {/* An exercise in a unit of its own (#657) reads in it, and says which. */}
        <span className="ss">{detailSets(e)}{exUnitTag(st, e.id)}</span>
        {/* The sets stay in the log; the statistics leave this exercise out (R10, lib/stats-exclude.js). */}
        {isStatsExcluded(st, e.id) && <span className="small dim" style={{ marginTop: 3 }}>
          <Icon name="chart" style={{ fontSize: 'var(--fs-caption)', marginInlineEnd: 4, verticalAlign: '-1px' }} />{t('Left out of statistics')}
        </span>}
        {rankText && <span className="small wd-rank" style={{ marginTop: 3, color: 'var(--gold-ink)' }}>
          <Icon name="trophy" style={{ fontSize: 'var(--fs-caption)', marginInlineEnd: 4, verticalAlign: '-1px' }} />{rankText}
        </span>}
        {times[i] > 0 && <span className="small dim" style={{ marginTop: 3 }}>
          <Icon name="timer" style={{ fontSize: 'var(--fs-caption)', marginInlineEnd: 4, verticalAlign: '-1px' }} />{fmtDur(Math.max(times[i], 60000))}
        </span>}
        {e.note && <span className="small dim" style={{ marginTop: 3 }}>
          {e.notePin && <Icon name="pin" style={{ fontSize: 'var(--fs-caption)', marginInlineEnd: 4, verticalAlign: '-1px', color: 'var(--gold-ink)' }} />}{e.note}
        </span>}
        {/* Each set's own note (lib/set-notes.js), under the sets: "Set 2: grip slipped". */}
        {setNotesOf(e).map(n => <span key={n.i} className="small dim setnote-hist"><Icon name="note" />{n.label}: {n.note}</span>)}</button>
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
    printWorkout(st, rec, { owner: useStore.getState().user?.name || '' })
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
  const deleteWorkout = () => confirmSheet({ title: t('Delete workout?'), message: t('This removes it from your history for good.') + mediaGoesToo(S().workouts.find(x => sameWorkout(x, w))), confirmText: t('Delete'), danger: true, onConfirm: () => { update(s => { s.workouts = s.workouts.filter(x => !sameWorkout(x, w)) }); close(); toast(t('Workout deleted')) } })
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
          // The share card is part of Motivation (Settings → Modules).
          isOn(st, 'motivation') && { icon: 'share', label: t('Share as image'), onClick: shareAsImage },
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
  return <>
    <h3>{w.name}</h3>
    <div className="muted small" style={{ marginBottom: 12 }}>{[fmtDate(w.d, true), ...durPart(w.end - w.start), fmtVol(sessionVolume(w, st), st.unit), ...(w.bw ? [fmtWeight(w.bw, st.unit)] : []), ...trainedVariants(st, w)].join(' · ')}</div>
    {/* Ended by itself: a workout an earlier phone app saved that way still says so. */}
    <AutoEndedNote w={w} />
    {/* Circuits, AMRAPs, EMOMs and intervals: the score and the round times (lib/circuit.js). */}
    <CircuitResults w={w} />
    {grouped ? groups.map(g => {
      const r = g.rid ? st.routines.find(x => x.id === g.rid) : null
      const items = g.items.map(i => w.entries[i])
      const setN = items.reduce((n, e) => n + e.sets.filter(s => s.done && !isWarmupRow(s)).length, 0)
      const vol = workoutVolume({ entries: items }, { warmups: countsWarmups(st) })
      return <div key={g.rid || '__none'}>
        <div className="row between" style={{ margin: '2px 0 8px', paddingBottom: 6, borderBottom: '1px solid var(--sep)' }}>
          <div className="row" style={{ gap: 7, fontWeight: 600 }}>
            {r && <Icon name={glyphOf(r.emoji)} />}{r ? r.name : t('Freestyle')}
          </div>
          <div className="small dim">{t('{0} sets', setN)} · {fmtVol(vol, st.unit)}</div>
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
    {/* The shoes or kit it was done in (R13, lib/gear.js): a treadmill run in the running shoes. */}
    <GearChips value={workoutGear(st.workouts?.find(x => sameWorkout(x, w)))} onChange={setGear} />
    <div style={{ height: 14 }} />
    {st.active && <p className="small muted">{t('Finish the current workout first.')}</p>}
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
export const workoutDetailSheet = w => ui().openSheet(close => <WorkoutDetail w={w} close={close} />)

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
  const cells = []
  for (let i = 0; i < startOffset; i++) cells.push(<div key={'e' + i} />)
  for (let d = 1; d <= daysIn; d++) {
    const iso = y + '-' + String(mo + 1).padStart(2, '0') + '-' + String(d).padStart(2, '0')
    // A fulfilled pin (a coach session pinned here and since done) reads as no override, as it does everywhere else.
    const ws = byDay[iso], planned = effectiveRoutineIds(st, iso).length > 0, ovr = st.dayPlan[iso] !== undefined && pinState(st, st.dayPlan[iso]) !== 'done'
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
      title={note ? dayNoteLine(note, t) : undefined} aria-pressed={missed && weeks ? selDay === iso : undefined}
      aria-label={missed ? fmtDate(iso, true) + ': ' + t('Missed plan') : undefined} onClick={() => {
      // With the streak shown, a missed planned day first says what it meant; its line has the way in.
      if (missed && weeks) { setSelWkRaw(null); setSelDay(selDay === iso ? null : iso); return }
      if (!ws) { close(); dayOverrideSheet(iso); return }
      if (ws.length === 1) { close(); workoutDetailSheet(ws[0]); return }
      close(); ui().openSheet(c2 => <><h3>{fmtDate(iso, true)}</h3><div className="list">{ws.map(w => <WorkoutRow key={w.id} w={w} onClick={() => { c2(); workoutDetailSheet(w) }} />)}</div></>)
    }}><span>{d}</span><i className={dotCls} /></button>)
    // The week's mark closes its row (the last row too, short as it may be: it sits in column 8).
    if (weeks && ((startOffset + d) % 7 === 0 || d === daysIn)) {
      cells.push(<WeekMark key={'w' + wkOf} wk={wkOf} entry={weeks.log.get(wkOf)} selected={selWk === wkOf} onSelect={setSelWk} />)
    }
  }
  return <>
    {weeks && <StreakSummary info={weeks.info} help={help} />}
    <div className="row between" style={{ marginBottom: 2 }}>
      <button className="iconbtn" onClick={() => setCur(new Date(y, mo - 1, 1))} aria-label={t('Previous month')}><Icon name="chevronLeft" /></button>
      <h3 style={{ margin: 0 }}>{t(MONTHS_LONG[mo])} {y}</h3>
      <button className="iconbtn" onClick={() => setCur(new Date(y, mo + 1, 1))} aria-label={t('Next month')}><Icon name="chevronRight" /></button>
    </div>
    <div className="small muted" style={{ textAlign: 'center' }}>{monthWs.length ? `${tn('{0} workout', '{0} workouts', monthWs.length)} · ${fmtDur(monthMs)} · ${fmtVol(monthVol, st.unit)}` : t('No workouts this month')}</div>
    <div className={'cal-grid' + (weeks ? ' with-wk' : '')}>{weekOrder(ws).map(d => <div key={d} className="cal-h">{t(DAYS[d])}</div>)}{weeks && <div className="cal-h" aria-hidden="true" />}{cells}</div>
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

// "Variant B" for each routine of a saved workout that trained a variant other than A
// (lib/routine-variants.js), while that variant still exists to be named.
const trainedVariants = (st, w) => [].concat(w?.routineIds ?? []).map(rid => {
  const vid = variantOf(w, rid)
  if (vid === BASE_VARIANT) return null
  const v = variantsOf((st.routines || []).find(r => r.id === rid)).find(x => x.id === vid)
  return v ? t('Variant {0}', v.name) : null
}).filter(Boolean)

/* shared small workout row (used in lists) */
export function WorkoutRow({ w, onClick, tour }) {
  const st = useStore(s => s.S)
  const glyph = glyphOf((st.routines.find(r => r.id === w.routineId) || {}).emoji)
  const mediaN = workoutMediaCount(w)
  return <div className="item" data-tour={tour} {...tappable(onClick)}>
    <span className="lrow-i" style={{ width: 34, height: 34, borderRadius: 8, fontSize: 19 }}><Icon name={glyph} /></span>
    <div className="grow"><div className="tt">{w.name}</div>
      <div className="ss">{[fmtDate(w.d, true), ...durPart(w.end - w.start), tn('{0} set', '{0} sets', setsDone(w)), fmtVol(sessionVolume(w, st), st.unit)].join(' · ')}</div></div>
    {mediaN > 0 && <span className="wrow-media" title={tn('{0} photo or video', '{0} photos or videos', mediaN)} aria-label={tn('{0} photo or video', '{0} photos or videos', mediaN)}><Icon name="image" />{mediaN}</span>}
    {statsPrs(st, w).length > 0 && <span className="pr"><Icon name="trophy" />{statsPrs(st, w).length} PR</span>}
    <Icon name="chevronRight" className="chev" />
  </div>
}

/* a day off with a note (#261), as History lists it between the workouts */
export function DayNoteRow({ iso, note }) {
  return <div className="item day-note-row" {...tappable(() => dayNoteSheet(iso))}>
    <span className="lrow-i" style={{ width: 34, height: 34, borderRadius: 8, fontSize: 19, background: 'var(--surface-3)' }}><Icon name={note.tag ? DAY_NOTE_ICON[note.tag] : 'note'} /></span>
    <div className="grow"><div className="tt">{note.tag ? t(DAY_NOTE_LABEL[note.tag]) : t('Day note')}</div>
      <div className="ss">{[fmtDate(iso, true), note.text].filter(Boolean).join(' · ')}</div></div>
    <Icon name="chevronRight" className="chev" />
  </div>
}

/* ============================ workout lifecycle ============================ */
// `routineIds` accepts `string | string[] | null` — `[r.id]` for one routine,
// `effectiveRoutineIds(...)` for today's planned session, `[]` / null for explicit freestyle.
// `opts.lead`: exercises a last session did not get to (lib/leftovers.js, #985), done first.
// `opts.variants`: the variant picked for a routine that has them (lib/routine-variants.js).
export function startFlow(routineIds, opts = {}) {
  // A routine with variants asks which one first, the one up next already picked (#1022).
  if (!opts.variants && variantRoutines(S(), routineIds).length) { variantPickSheet(routineIds, opts); return }
  // The daily-form check-in comes first (v1.4.5, lib/daily-form.js): only when switched on
  // (Settings → Workout), never with the Health module off, once a day.
  if (!opts.checked && checkinMode(S(), todayISO())) { dailyCheckinSheet(routineIds, opts); return }
  // The weigh-in is a setting (Settings → During a workout, issue #137): off goes straight
  // into the session with no body weight on it, same as "Start without weighing in".
  // Off in Settings → Workout, or with the Body module (Settings → Modules): straight into the session.
  if (S().weighIn === false || !isOn(S(), 'body')) { beginWorkout(routineIds, null, opts); return }
  bwSheet({ required: true, onDone: bw => beginWorkout(routineIds, bw, opts) })
}
// The routines of a session that have variants (lib/routine-variants.js), in session order.
const variantRoutines = (st, routineIds) => [...new Set([].concat(routineIds ?? []))]
  .map(id => (st.routines || []).find(r => r.id === id)).filter(hasVariants)
// Which variant of each routine this session trains: the one up next, picked already, and one tap
// to train another today. The turn after it goes on from what was trained (nextVariant).
function VariantPick({ routines, onStart, close }) {
  const st = useStore(s => s.S)
  const [picked, setPicked] = useState(() => Object.fromEntries(routines.map(r => [r.id, nextVariant(st, r)])))
  return <>
    <h3 style={{ marginBottom: 2 }}>{t('Which variant?')}</h3>
    <div className="muted small" style={{ marginBottom: 14 }}>{t('Variants take turns each time you train the routine.')}</div>
    {routines.map(r => {
      const next = nextVariant(st, r)
      const vs = variantsOf(r)
      const cur = vs.find(v => v.id === picked[r.id]) || vs[0]
      return <div key={r.id} style={{ marginBottom: 14 }}>
        <h4 className="sec" id={'vpick-' + r.id}>{r.name}</h4>
        <Segmented ariaLabelledby={'vpick-' + r.id} value={cur.id} onChange={v => setPicked(p => ({ ...p, [r.id]: v }))}
          options={vs.map(v => ({ value: v.id, label: v.name }))} />
        <div className="small dim" style={{ marginTop: 6 }}>
          {[cur.id === next ? t('Up next') : '', exCount(cur.ex.length)].filter(Boolean).join(' · ')}</div>
      </div>
    })}
    <Button variant="primary" onClick={() => { close(); onStart(picked) }}>{t('Start')}</Button>
    <div style={{ height: 8 }} />
    <Button variant="ghost" className="dim" onClick={close}>{t('Cancel')}</Button>
  </>
}
function variantPickSheet(routineIds, opts) {
  const routines = variantRoutines(S(), routineIds)
  ui().openSheet(close => <VariantPick routines={routines} close={close}
    onStart={picked => startFlow(routineIds, { ...opts, variants: picked })} />)
}
function dailyCheckinSheet(routineIds, opts) {
  const st = S()
  const today = todayISO()
  // Which ways of going lighter this session can take, worked out on the entries it will start with.
  const preview = { entries: buildCombinedEntries(st, routineIds, { variants: opts.variants }).entries }
  const lighter = LIGHTER_KINDS.filter(k => canGoLighter(preview, k))
  // Last night's sleep from the phone's health store, when its vitals are read (lib/vitals.js).
  const sleep = null
  const go = more => startFlow(routineIds, { ...opts, checked: true, ...more })
  ui().openSheet(close => <DailyCheckin lighter={lighter} sleep={sleep}
    onDone={({ form, lighter: kind }) => {
      close()
      if (readForm(form)) update(s => { s.dayForm = withForm(s.dayForm, today, { ...form, lighter: kind }) })
      go(kind ? { lighter: kind } : {})
    }}
    onSkip={() => { close(); go({}) }} />)
}
export function beginWorkout(routineIds, bw, { lead = null, lighter = null, variants: picked = null } = {}) {
  const st = S()
  const built = buildCombinedEntries(st, routineIds, { variants: picked })
  const { routineIds: rids, routines, variants } = built
  // The leftovers keep their own routine's `rid`, so the history reads them back per routine;
  // the session stays today's (routineIds), so the plan and the queue count today only.
  const first = leadEntries(st, lead)
  const entries = first.length ? [...first, ...built.entries] : built.entries
  update(s => {
    s.active = {
      id: uid(), d: todayISO(), start: Date.now(),
      // A session tracks its routines as a list; per-entry `rid` carries which one each
      // exercise came from. No top-level `excludeFromProgression` — per-entry `noProg` does it.
      routineIds: rids,
      // The variant each routine trains, other than A (lib/routine-variants.js).
      ...(Object.keys(variants).length ? { variants } : {}),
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
  // Today's rows from a coach or planner that did not fit this routine (#972): said, not applied.
  const refused = refusalsFor(st, routines, todayISO(), { modeOf, isPerSide })
  if (refused.length) toast(t('Today’s planned rows for {0} didn’t fit, so the routine’s own are up: {1}', refused[0].routine, refused[0].errors[0]))
}

// "Repeat today" (#58): a saved workout's exercises as a new freestyle session dated today, each
// seeded from what that workout logged (lib/session-repeat.js). The weigh-in asks first, the
// way starting any workout does.
export function repeatWorkout(w, close) {
  const st = S()
  if (st.active) { toast(t('Finish the current workout first.')); return }
  const { entries, skipped } = repeatSessionEntries(st, w)
  if (!entries.length) { toast(t('Nothing to repeat. Its exercises no longer exist.')); return }
  const go = bw => {
    if (S().active) { toast(t('Finish the current workout first.')); return }
    update(s => {
      s.active = {
        id: uid(), d: todayISO(), start: Date.now(), routineIds: [],
        name: w.name || t('Freestyle'), bw: bw || null, cur: 0, entries,
        workoutView: s.workoutView || 'cards',
      }
    })
    useUI.getState().stopRest()
    if (close) closeThenNav(close, '/workout'); else navToWorkout()
    if (skipped) toast(tn('{0} exercise no longer exists and was left out.', '{0} exercises no longer exist and were left out.', skipped))
  }
  if (st.weighIn === false) { go(null); return }
  if (close) close()
  bwSheet({ required: true, onDone: go })
}

// A built session (components/SessionBuilder.jsx, lib/session-builder.js) as a freestyle workout
// dated today: each exercise built the way one added to a running session is (buildSessionEntry),
// so it opens at last time's numbers, or the pick's own sets and reps for an exercise new to you.
export function startBuiltSession(cfgs, name, close) {
  const st = S()
  if (st.active) { toast(t('Finish the current workout first.')); return }
  const go = bw => {
    if (S().active) { toast(t('Finish the current workout first.')); return }
    const now = S()
    const entries = cfgs.map(c => ({ id: c.id, ...buildSessionEntry(now, c.id, c, null) }))
    update(s => {
      s.active = {
        id: uid(), d: todayISO(), start: Date.now(), routineIds: [],
        name: name || t('Freestyle'), bw: bw || null, cur: 0, entries,
        workoutView: s.workoutView || 'cards',
      }
    })
    useUI.getState().stopRest()
    if (close) closeThenNav(close, '/workout'); else navToWorkout()
  }
  if (st.weighIn === false || !isOn(st, 'body')) { go(null); return }
  if (close) close()
  bwSheet({ required: true, onDone: go })
}

/* ============================ log a past workout ============================ */
// The same screen as a live session, pointed at another day. `backfill` on the active
// session is what tells the workout screen to drop the clock and the rest timers, and tells
// the finish path to file the workout where its date belongs instead of at the end.
// `initial` is a missed day of the plan (#284): its date, and the routines planned for it. A
// combined day is offered as the one session it plans, next to each routine on its own.
const PLANNED_DAY = '__planned-day'
function LogPastWorkout({ initial, close }) {
  const st = useStore(s => s.S)
  const yesterday = new Date(); yesterday.setDate(yesterday.getDate() - 1)
  const planned = [].concat(initial?.routineIds || []).map(id => st.routines.find(r => r.id === id)).filter(Boolean)
  const [date, setDate] = useState(initial?.iso || isoOf(yesterday))
  const [time, setTime] = useState('18:00')
  const [dur, setDur] = useState(60)
  const [routineId, setRoutineId] = useState(planned.length > 1 ? PLANNED_DAY : planned[0]?.id || '')
  // The Log all submission lives here, not in the text sheet: the reconcile registry
  // (lib/log-text-reconcile.js) the text review threads through, one decision per row, one
  // outcome per row, the same-day replace picks, the date corrections by Replace anchor,
  // the resolved days of the running submission, whether a submission is running, and the
  // rows of the running submission. Plain refs, read and written imperatively: the sheets
  // render in their own roots, so state would not reach them, and the ids must survive the
  // text sheet being closed and reopened. A clean save closes this sheet, which ends them.
  const regCell = useRef(null)
  if (!regCell.current) regCell.current = { current: createRegistry() }
  const subRef = useRef(null)
  if (!subRef.current) subRef.current = { decisions: {}, outcomes: {}, sameDay: {}, corrections: {}, saving: false, rows: null, sessions: null, finals: null, decisionFor: {}, outcomeFor: {}, sameDayFor: {}, stateFor: {}, revisedSaved: {}, pendingRegistry: null, pendingCorrections: null, pendingSameDay: null, pendingSameDayFor: null }
  const today = todayISO()
  const options = [
    { value: '', label: t('Freestyle') },
    ...(planned.length > 1 ? [{ value: PLANNED_DAY, label: deriveSessionName(planned.map(r => r.name)) }] : []),
    ...st.routines.map(r => ({ value: r.id, label: r.name })),
  ]

  // `fromText`: what Log from text read (lib/log-text.js); its exercises replace the routine's.
  const go = (replaceId, fromText, iso = date) => {
    close()
    const routineIds = fromText ? [] : routineId === PLANNED_DAY ? planned.map(r => r.id) : routineId ? [routineId] : []
    beginBackfill({ iso, time, durationMin: Math.max(1, dur), routineIds, replaceId, fromText })
  }
  const valid = (iso = date) => {
    if (!iso || iso > today) { toast(t('Pick a day up to today')); return false }
    if (!(dur >= 1)) { toast(t('Enter how long it took (at least 1 minute).')); return false }
    if (dur > MAX_DURATION_MIN) { toast(t('That’s more than a day. Keep it to 24 hours or less.')); return false }
    if (endsInFuture(iso, time, dur)) { toast(t('That’s still in the future. Try an earlier start.')); return false }
    return true
  }
  // A03: a day written in the text, once the person confirms it in the preview, is the day the
  // workout is logged on; the picked day stays the default when the text names none. The same
  // checks (up to today, not in the future, already a workout on that day) run against it.
  const submit = (fromText, iso = date) => {
    if (!valid(iso)) return
    const existing = workoutsOn(S(), iso)
    if (!existing.length) { go(null, fromText, iso); return }
    ui().openSheet(c => <SameDayChoice iso={iso} existing={existing} close={c}
      onReplace={id => { c(); go(id, fromText, iso) }} onAdd={() => { c(); go(null, fromText, iso) }} />, { kind: 'center' })
  }
  // R5: the day, start and length as above, the exercises from text. The text sheet opens over
  // this one, so backing out of it comes back here with the date as it was.
  // A05 continuation: Log all hands every reviewed session at once, saved by one submission
  // (lib/log-text-sessions.js) without the workout screen. Each keeps its own day, edits and
  // unit; a day already holding a workout asks per session what to do.
  const fromText = () => {
    if (!valid()) return
    const picked = date
    const startTime = time
    const duration = Math.max(1, dur)
    const sub = subRef.current
    const labelOf = (i, n) => t('Workout {0} of {1}', i + 1, n)
    // A stored decision, outcome or same-day pick counts only for the session it was
    // stored for. Row keys are stable ids, except an ambiguous row's, which is its
    // position: another session can later take it, so each store keeps the session it
    // decided, and the stored session must still be this row's session, compared whole,
    // the way the registry compares.
    const rowOf = key => (sub.rows || []).find(r => r.key === key)
    const storedFor = (kept, key) => {
      const r = rowOf(key)
      return r && kept[key] && sameSessionContent(kept[key], r.session) ? r : null
    }
    // A decision counts only in the state it was made in: one made before a saved session's day
    // was corrected does not answer the corrected submission, one made for a corrected day does
    // not answer a further correction, and one made while the workout its outcome named was
    // there does not answer a submission where it is gone.
    const stateOf = r => (r.obsolete ? 'gone' : r.revised ? finalIsoOf(r.index) : null)
    const decisionOf = key => {
      const r = storedFor(sub.decisionFor, key)
      if (!r) return undefined
      return (sub.stateFor[key] || null) === stateOf(r) ? sub.decisions[key] : undefined
    }
    const outcomeOf = key => (storedFor(sub.outcomeFor, key) ? sub.outcomes[key] : undefined)
    // A same-day answer belongs to the submission that asked it. One given while a submission
    // is still running is held back with the rest of that submission (pendingSameDay), so a
    // question cancelled before the commit cannot answer the next submission in silence and
    // replace a workout nobody was asked about in the submission that did it.
    const sameDayOf = key => {
      if (sub.pendingSameDay && storedFor(sub.pendingSameDayFor, key)) return sub.pendingSameDay[key]
      return storedFor(sub.sameDayFor, key) ? sub.sameDay[key] : undefined
    }
    const dropSameDay = key => {
      delete sub.sameDay[key]
      delete sub.sameDayFor[key]
      if (sub.pendingSameDay) { delete sub.pendingSameDay[key]; delete sub.pendingSameDayFor[key] }
    }
    // The resolved day per row, after the decisions: the preview's held correction for
    // this row when it has one, else the correction stored against this row's Replace
    // anchor (the chosen saved workout's id, stable across edits to sets, names and
    // notes), else the day the preview handed. Matched and New rows keep the preview's
    // day, which is already bound to their registry anchor there; only Replace anchors
    // are stored here, because only the chosen workout survives the session being
    // edited. A held correction never moves: it applies to its own row now, and a
    // stored one only to a row choosing the same workout later, whatever the dates say.
    const resolveDays = () => {
      const rows = sub.rows || []
      const finals = rows.map((r, i) => {
        const s = (sub.sessions || [])[i] || {}
        const key = r.key
        const decision = decisionOf(key)
        const replaceId = (decision && decision.action === 'replace' && decision.replaceId) || sameDayOf(key) || null
        const held = s.heldIso || null
        const anchors = sub.pendingCorrections || sub.corrections
        const stored = replaceId && anchors[replaceId] ? anchors[replaceId] : null
        const final = held || stored || s.iso || null
        // Only a correction the person made is anchored to the workout it replaces: the text's
        // own day is never anchored, so a later change to it is honoured. The anchors are held
        // back with the registry until the submission commits, so a cancelled one leaves none.
        if (replaceId && held) anchors[replaceId] = held
        return final
      })
      sub.finals = finals
      return finals
    }
    const finalIsoOf = i => (sub.finals && sub.finals[i] != null ? sub.finals[i] : (sub.sessions[i] && sub.sessions[i].iso) || null)
    // Two ways a saved row is no longer the submission that was saved. Its resolved day has
    // changed since (revised), or the workout its outcome named is gone (obsolete, after a
    // replacement or a deletion). Either way it is asked about (replace a saved workout, import
    // it as another, or leave it) instead of being reported as already saved.
    const markRows = () => {
      for (let i = 0; i < sub.rows.length; i++) {
        const r = sub.rows[i]
        const saved = r.id != null ? (S().workouts || []).find(w => w.id === r.id) : null
        r.revised = !!saved && finalIsoOf(i) !== saved.d
        const outcome = outcomeOf(r.key)
        r.obsolete = !!outcome && outcome.status === 'saved' && !(S().workouts || []).some(w => w.id === outcome.id)
      }
    }
    // Whether a row is already saved as it now stands: a revised row is not, until it has been
    // saved again on the day it is now resolved to; an obsolete one never is.
    const settled = (r, i) => {
      const outcome = outcomeOf(r.key)
      if (!outcome || outcome.status !== 'saved' || r.obsolete) return false
      return !r.revised || sub.revisedSaved[r.key] === finalIsoOf(i)
    }
    // One submission of every reviewed session, in order: parse, establish identity,
    // resolve every New / Replace / Skip decision, then resolve date corrections and
    // the same-day questions, then validate, then commit. Nothing is written before the
    // commit, and cancelling anywhere before it writes nothing at all. Matched sessions
    // are processed without asking. Nothing here infers which session is which: that is
    // what the registry and the decisions say.
    const handleAll = (sessions, parsed, closeText) => {
      if (sub.saving) return
      if (!Array.isArray(sessions) || !sessions.length) return
      sub.saving = true
      // The reviewed sessions first reconcile against the identities the last submission
      // established, with the saved workouts as the replace candidates, unfiltered. When one
      // of those sessions was saved and is no longer in the text, it was removed or edited:
      // every session that is not identical to a seen one is then a question for the person
      // (the review), never a new workout written beside the record it was edited from.
      // Otherwise, and on the first submission of an import, what was just read is registered
      // first so a session nobody has seen is imported without asking. The registry the
      // reconcile returns is the next submission's to reconcile against, so a retry meets its
      // own ids and writes nothing twice.
      const previous = regCell.current.current
      const reviewed = sessions.map(reconcileSessionOf)
      const workouts = S().workouts || []
      const against = reconcileSessions(previous, reviewed, { workouts })
      const savedIds = new Set(Object.values(sub.outcomes).filter(o => o && o.status === 'saved').map(o => o.id))
      const stillThere = new Set(against.results.filter(r => r.status === 'matched').map(r => r.id))
      const lostSaved = previous.entries.some(e => savedIds.has(e.id) && !stillThere.has(e.id))
      const reconciled = previous.entries.length && lostSaved
        ? against
        : reconcileSessions(reconcileSessions(previous, (Array.isArray(parsed) ? parsed : []).map(reconcileSessionOf)).registry, reviewed, { workouts })
      // The registry this submission would establish is held back until it commits: a review
      // or a same-day question that is cancelled leaves the identities as they were, so the
      // same text asks again instead of importing in silence.
      sub.pendingRegistry = reconciled.registry
      sub.pendingCorrections = { ...sub.corrections }
      sub.pendingSameDay = {}
      sub.pendingSameDayFor = {}
      sub.rows = reconciled.results
      sub.sessions = sessions
      sub.finals = null
      // The days resolve before the review as well, so a saved session whose day was corrected
      // since is known; proceed resolves them again once every decision is made.
      resolveDays()
      markRows()
      const proceed = () => {
        const rows = sub.rows
        const n = rows.length
        // Date corrections resolve here, after every decision and before anything else:
        // the held days the preview kept back, now bound to their anchors.
        resolveDays()
        markRows()
        // Sessions already saved stay saved without another question. A row skipped by an
        // explicit decision stays skipped; only a session with no outcome is asked again.
        const writes = []
        for (let i = 0; i < n; i++) {
          const key = rows[i].key
          if (settled(rows[i], i)) continue
          const decision = decisionOf(key)
          if (decision && decision.action === 'skip') continue
          if (!rows[i].revised && !rows[i].obsolete && rows[i].id != null && (S().workouts || []).some(w => w.id === rows[i].id)) {
            sub.outcomes = markSaved(sub.outcomes, key, rows[i].id)
            sub.outcomeFor[key] = rows[i].session
            continue
          }
          writes.push(i)
        }
        // Two sessions must never write to one workout. An explicit decision claims its workout
        // first; a same-day pick keeps its own only while that workout still exists and nobody
        // else is replacing it. Anything else is stale: the pick is dropped and the question is
        // asked again, rather than refused at the commit with nothing written and the same
        // refusal on every resubmission. The commit validates the combined targets again
        // (doSave), so a conflict that slips through here still writes nothing.
        const claimed = new Set()
        for (const i of writes) {
          const decision = decisionOf(rows[i].key)
          if (decision && decision.action === 'replace' && decision.replaceId) claimed.add(decision.replaceId)
        }
        const need = []
        for (const i of writes) {
          const key = rows[i].key
          const decision = decisionOf(key)
          const explicit = (decision && decision.action === 'replace' && decision.replaceId) || null
          let picked = explicit ? null : (sameDayOf(key) || null)
          if (picked && (claimed.has(picked) || !(S().workouts || []).some(w => w.id === picked))) {
            dropSameDay(key)
            picked = null
          }
          if (picked) claimed.add(picked)
          if (explicit || picked) continue
          if (workoutsOn(S(), finalIsoOf(i)).length > 0) need.push(i)
        }
        if (!need.length) {
          doSave(closeText, false)
          return
        }
        askSameDay(need, 0, closeText, claimed)
      }
      // A decision carried from an earlier attempt still counts only while the workout it
      // replaces is still there: one that is gone is no decision, and is asked again.
      for (const r of sub.rows) {
        const carriedDecision = decisionOf(r.key)
        if (carriedDecision && carriedDecision.action === 'replace' && carriedDecision.replaceId && !(S().workouts || []).some(w => w.id === carriedDecision.replaceId)) {
          const kept = { ...sub.decisions }
          delete kept[r.key]
          sub.decisions = kept
          delete sub.decisionFor[r.key]
        }
      }
      // A decision carried from an earlier attempt still counts; anything else the core
      // reports is asked now, and cancelling writes nothing. The days validate later, at
      // the commit, once corrections resolved what the preview held back.
      const asking = sub.rows.some(r => (r.status === 'unmatched' || r.status === 'ambiguous' || r.revised || r.obsolete) && !decisionOf(r.key))
      if (!asking) {
        proceed()
        return
      }
      const carried = {}
      for (const r of sub.rows) {
        if (decisionOf(r.key)) carried[r.key] = sub.decisions[r.key]
      }
      ui().openSheet(c => <LogTextDecisions rows={sub.rows} decisions={carried} days={sub.finals} onSubmit={decided => {
        try {
          let next = sub.decisions
          for (const r of sub.rows) {
            if (decided[r.key]) {
              next = recordDecision(next, r.key, decided[r.key])
              sub.decisionFor[r.key] = r.session
              sub.stateFor[r.key] = stateOf(r)
            }
          }
          sub.decisions = next
        } catch (err) {
          sub.saving = false
          toast(err && err.message ? err.message : String(err))
          return
        }
        c()
        proceed()
      }} onCancel={() => { c(); sub.saving = false; sub.pendingRegistry = null; sub.pendingCorrections = null; sub.pendingSameDay = null; sub.pendingSameDayFor = null }} />, { kind: 'center', locked: true })
    }
    const askSameDay = (need, pos, closeText, claimed) => {
      if (pos >= need.length) {
        doSave(closeText, false)
        return
      }
      const i = need[pos]
      const key = sub.rows[i].key
      const iso = finalIsoOf(i)
      const onDay = workoutsOn(S(), iso)
      if (!onDay.length) {
        askSameDay(need, pos + 1, closeText, claimed)
        return
      }
      // A workout another session is already replacing is not offered again: nothing is written
      // until every question is answered, so it would still be there to pick a second time.
      const existing = onDay.filter(w => !claimed.has(w.id))
      ui().openSheet(c => <SameDayChoice iso={iso} existing={existing} label={labelOf(i, sub.rows.length)} close={() => {
        // Cancelling before the commit writes nothing at all: no workout, no replaced
        // workout, no session target consumed, no rotation moved. The pasted text stays, and
        // no identity is established.
        c()
        sub.saving = false
        sub.pendingRegistry = null
        sub.pendingCorrections = null
        sub.pendingSameDay = null
        sub.pendingSameDayFor = null
      }} onReplace={id => {
        c()
        sub.pendingSameDay[key] = id
        sub.pendingSameDayFor[key] = sub.rows[i].session
        // The day this answer anchors is held back with the submission too, so a cancelled
        // one leaves no anchor for a later replacement of the same workout.
        const anchors = sub.pendingCorrections || (sub.pendingCorrections = { ...sub.corrections })
        if (id && finalIsoOf(i)) anchors[id] = finalIsoOf(i)
        claimed.add(id)
        askSameDay(need, pos + 1, closeText, claimed)
      }} onAdd={() => {
        c()
        dropSameDay(key)
        askSameDay(need, pos + 1, closeText, claimed)
      }} />, { kind: 'center', locked: true })
    }
    const doSave = (closeText, onlyFailed) => {
      try {
        const rows = sub.rows
        const n = rows.length
        // Validate everything before anything is written: every decision resolved, every
        // replacement target still there, no two rows landing on one workout, and every
        // resolved day valid on its own. Any failure stops the whole commit and writes
        // nothing: no workout, no replaced workout, no target consumed, no rotation moved.
        if (!onlyFailed) {
          const missing = rows.some(r => (r.status === 'unmatched' || r.status === 'ambiguous' || r.revised || r.obsolete) && !decisionOf(r.key))
          if (missing) {
            sub.saving = false
            toast(t('Decide for every workout to continue.'))
            return
          }
        }
        const effective = {}
        for (const r of rows) {
          const decision = decisionOf(r.key)
          if (decision && decision.action === 'skip') effective[r.key] = { action: 'skip' }
          else {
            const replaceId = (decision && decision.action === 'replace' && decision.replaceId) || sameDayOf(r.key) || null
            if (replaceId) effective[r.key] = { action: 'replace', replaceId }
            else if (decision) effective[r.key] = { action: decision.action }
          }
        }
        if (wouldWriteTwice(rows, effective)) {
          sub.saving = false
          toast(t('Two sessions would write to the same workout. Pick different targets.'))
          return
        }
        const targets = new Set((S().workouts || []).map(w => w.id))
        for (let i = 0; i < n; i++) {
          const key = rows[i].key
          if (decisionOf(key) && decisionOf(key).action === 'skip') continue
          const outcome = outcomeOf(key)
          if (settled(rows[i], i)) continue
          if (onlyFailed && (!outcome || outcome.status !== 'failed')) continue
          const replaceId = (decisionOf(key) && decisionOf(key).action === 'replace' && decisionOf(key).replaceId) || sameDayOf(key) || null
          if (replaceId && !targets.has(replaceId)) {
            sub.saving = false
            toast(t('A workout to replace no longer exists. Nothing was written.'))
            return
          }
          const iso = finalIsoOf(i)
          if (!iso || iso > todayISO()) {
            sub.saving = false
            toast(labelOf(i, n) + ': ' + t('Pick a day up to today'))
            return
          }
          if (endsInFuture(iso, startTime, duration)) {
            sub.saving = false
            toast(labelOf(i, n) + ': ' + t('That’s still in the future. Try an earlier start.'))
            return
          }
        }
        // Every question was answered and nothing stands in the way: the identities this
        // submission established count from here.
        regCell.current.current = sub.pendingRegistry || regCell.current.current
        sub.corrections = sub.pendingCorrections || sub.corrections
        sub.pendingCorrections = null
        // The same-day answers this submission collected count from here, and only from here.
        if (sub.pendingSameDay) {
          sub.sameDay = { ...sub.sameDay, ...sub.pendingSameDay }
          sub.sameDayFor = { ...sub.sameDayFor, ...sub.pendingSameDayFor }
        }
        sub.pendingSameDay = null
        sub.pendingSameDayFor = null
        const order = []
        const payloads = []
        for (let i = 0; i < rows.length; i++) {
          const r = rows[i]
          const key = r.key
          const outcome = outcomeOf(key)
          if (settled(r, i)) continue
          const decision = decisionOf(key)
          if (decision && decision.action === 'skip') continue
          if (onlyFailed && (!outcome || outcome.status !== 'failed')) continue
          if (!r.revised && !r.obsolete && r.id != null && (S().workouts || []).some(w => w.id === r.id)) {
            sub.outcomes = markSaved(sub.outcomes, key, r.id)
            sub.outcomeFor[key] = r.session
            continue
          }
          const s = sub.sessions[i]
          order.push(i)
          // A row with no id is ambiguous; the save mints its workout id, which the
          // outcome then records, so a retry meets the same id and writes nothing twice.
          const replaceId = (decision && decision.action === 'replace' && decision.replaceId) || sameDayOf(key) || null
          // A revised or obsolete row is written as its own new record: its old id is the saved
          // workout it was revised from, which the save would otherwise take as proof it is
          // already saved.
          payloads.push({ id: r.id != null && !r.revised && !r.obsolete ? r.id : null, iso: finalIsoOf(i), name: s.name, note: s.note, items: s.items, replaceId })
        }
        if (payloads.length) {
          const savedIds = Object.values(sub.outcomes).filter(o => o && o.status === 'saved').map(o => o.id)
          const out = saveLogTextSessions(S(), payloads, { time: startTime, durationMin: duration, replaceId: null }, { savedIds })
          // Everything the save changed, not only the workouts: finishing a session can refill a
          // completed rotation pass (lib/rotation.js refillAfter), which moves s.queue and
          // s.rotation. Copying a few keys would drop that silently.
          update(s => { Object.assign(s, out.state) })
          out.results.forEach((r, k) => {
            const key = rows[order[k]].key
            // A replaced workout is gone the moment this commit lands, and the day anchored to
            // it would go with it: the anchor moves onto the record this commit wrote, so a
            // later submission replacing that record still lands on the day it was corrected
            // to, whatever the sets say by then.
            if (r.status === 'saved' && r.id != null) {
              const from = (decisionOf(key) && decisionOf(key).action === 'replace' && decisionOf(key).replaceId) || sameDayOf(key) || null
              const day = finalIsoOf(order[k])
              if (from && day && sub.corrections[from] != null) {
                sub.corrections[r.id] = sub.corrections[from]
                delete sub.corrections[from]
              }
            }
            if (r.status === 'saved' || r.status === 'skipped') {
              sub.outcomes = markSaved(sub.outcomes, key, r.id)
              if (rows[order[k]].revised) sub.revisedSaved[key] = finalIsoOf(order[k])
            } else sub.outcomes = markFailed(sub.outcomes, key, r.reason || 'save failed')
            sub.outcomeFor[key] = rows[order[k]].session
          })
        }
      } catch (err) {
        toast(err && err.message ? err.message : String(err))
      }
      sub.saving = false
      showSummary(closeText)
    }
    const showSummary = closeText => {
      const rows = sub.rows
      const total = rows.length
      // What happened by kind: a saved row that replaced a workout is replaced, one that
      // was decided new is new, and the rest were already as they are.
      const snapshot = rows.map((r, i) => {
        const key = r.key
        const outcome = outcomeOf(key)
        const decision = decisionOf(key)
        if (decision && decision.action === 'skip') return { index: i, id: r.id, status: 'skipped' }
        if (outcome && outcome.status === 'saved') {
          const replaceId = (decision && decision.action === 'replace' && decision.replaceId) || sameDayOf(key) || null
          return { index: i, id: outcome.id, status: 'saved', kind: replaceId ? 'replaced' : (decision ? 'new' : 'unchanged') }
        }
        if (outcome && outcome.status === 'failed') return { index: i, id: r.id, status: 'failed', reason: outcome.reason }
        return { index: i, id: r.id, status: 'skipped' }
      })
      ui().openSheet(c => <LogTextSummary results={snapshot} total={total} onRetry={() => {
        if (sub.saving) return
        sub.saving = true
        c()
        doSave(closeText, true)
      }} onDone={() => {
        c()
        // A clean save leaves nothing behind; a failed one keeps the pasted text.
        if (!snapshot.some(r => r && r.status === 'failed')) {
          closeText()
          close()
        }
      }} />, { kind: 'center', locked: true })
    }
    ui().openSheet(c => <LogFromText pickedDate={picked} registryRef={regCell.current} onContinue={read => {
      // The day the text names is only known once it has been read, so it is checked before the
      // preview closes: a day that fails must not throw away what was pasted and corrected there.
      const iso = read?.chosenDate || date
      if (!valid(iso)) return
      c(); submit(read, iso)
    }} onContinueAll={(sessions, parsed) => handleAll(sessions, parsed, c)}
      onPick={cb => { const picker = exercisePicker(ex => { picker.close(); cb(ex) }, { title: t('Choose exercise'), actionIcon: 'check' }) }} />)
  }

  return <>
    <h3>{t('Log a past workout')}</h3>
    <div className="muted small" style={{ marginBottom: 12 }}>{t('Logged on the usual workout screen, without timers.')}</div>
    <Row icon="calendar" title={t('Date')}>
      <DateField compact value={date} max={today} onChange={setDate} label={t('Date')} /></Row>
    <Row icon="clock" title={t('Start time')}>
      <input type="time" className="timef" value={time} onChange={e => setTime(e.target.value)} /></Row>
    <Stepper label={t('Duration')} unit={t('min')} value={dur} step={5} min={0} decimal={false} invalid={!(dur >= 1) || dur > MAX_DURATION_MIN} onChange={v => setDur(Math.round(v))} />
    {!(dur >= 1) && <div className="small" style={{ color: 'var(--red)', marginTop: 6 }}>{t('Enter how long it took (at least 1 minute).')}</div>}
    {dur > MAX_DURATION_MIN && <div className="small" style={{ color: 'var(--red)', marginTop: 6 }}>{t('That’s more than a day. Keep it to 24 hours or less.')}</div>}
    <div style={{ height: 8 }} />
    <SelectRow icon="dumbbell" title={t('Routine')} value={routineId} options={options} onChange={setRoutineId} />
    <div style={{ height: 18 }} />
    <Button variant="primary" onClick={() => submit(null)}>{t('Continue')}</Button>
    <div style={{ height: 8 }} />
    <Button variant="ghost" icon="note" onClick={fromText}>{t('Log from text')}</Button>
  </>
}
// A session as the reconcile registry sees it: line numbers stripped (they move when a
// session above is removed) and superset tags numbered in the order seen within the
// session (they are numbered across the whole text). Only the grouping is content; the
// save still gets the full items.
const reconcileItemOf = (it, groups) => {
  if (!it || typeof it !== 'object') return it
  const { at, ...rest } = it
  if (rest.sg == null) return rest
  let k = groups.indexOf(rest.sg)
  if (k < 0) { groups.push(rest.sg); k = groups.length - 1 }
  return { ...rest, sg: k }
}
const reconcileSessionOf = s => {
  if (!s || typeof s !== 'object' || Array.isArray(s)) return s
  const groups = []
  return { ...s, items: (s.items || []).map(it => reconcileItemOf(it, groups)) }
}
// An exercise's name for the replace comparison: the catalogue's, an exercise of your
// own, or the id when neither knows it.
const decidedExName = id => {
  if (EXIDX[id]) return exerciseNameText(EXIDX[id])
  const own = (S().customEx || []).find(e => e && e.id === id)
  return (own && own.n) || id
}
// The day, the name and the understood exercises of a saved workout or a reviewed
// session, for the replace comparison. Only what would actually be logged is shown.
const decidedLines = session => (session.items || []).filter(it => it && it.kind === 'exercise' && it.id).map(it => decidedExName(it.id))
const decidedWorkoutLines = w => (w.entries || []).map(e => decidedExName(e.id))
// The explicit review before Log all writes anything: every reconciled row the core
// reports as unmatched or ambiguous gets its decision here (new, replace a saved
// workout, or skip), with the existing workout and the edited session side by side for
// a replace. Matched rows are shown as unchanged, without controls. The import stays
// disabled until every row that needs one has a complete decision, and while two rows
// would write to the same workout. `decisions` carries the decisions of an earlier
// attempt; `onSubmit` gets the whole map once it is complete.
// `days` are the days the rows would be logged on, as resolved after the decisions: a
// session's own `iso` is the day the text names, which its identity is kept on, and a correction
// rides along separately. The review shows what will be written, never the other one.
function LogTextDecisions({ rows, decisions, days, onSubmit, onCancel }) {
  const list = Array.isArray(rows) ? rows : []
  const [local, setLocal] = useState(decisions || {})
  const dayOf = i => (Array.isArray(days) && days[i] != null ? days[i] : (list[i] && list[i].session && list[i].session.iso) || null)
  const needs = r => r.status === 'unmatched' || r.status === 'ambiguous' || r.revised === true || r.obsolete === true
  const complete = r => {
    const d = local[r.key]
    if (!d) return false
    if (d.action === 'new' || d.action === 'skip') return true
    return d.action === 'replace' && !!d.replaceId
  }
  const done = list.filter(needs).every(complete)
  const collides = wouldWriteTwice(list, local)
  const setAction = (key, action) => setLocal(u => {
    const prev = u[key]
    if (action === 'replace') return { ...u, [key]: { action, ...(prev && prev.action === 'replace' && prev.replaceId ? { replaceId: prev.replaceId } : {}) } }
    return { ...u, [key]: { action } }
  })
  const setReplace = (key, replaceId) => setLocal(u => ({ ...u, [key]: { action: 'replace', ...(replaceId ? { replaceId } : {}) } }))
  const radio = (r, value, label, hint) => <label className="small" style={{ display: 'flex', gap: 8, alignItems: 'flex-start', marginBottom: 6 }}>
    <input type="radio" name={'ltd-' + r.key} value={value} checked={(local[r.key] || {}).action === value} onChange={() => setAction(r.key, value)} style={{ marginTop: 2 }} />
    <span><b>{label}</b> <span className="dim">{hint}</span></span>
  </label>
  return <div data-log-decisions style={{ padding: '4px 0' }}>
    <h3 style={{ marginBottom: 8 }}>{t('Review the import')}</h3>
    {list.map((r, i) => {
      const session = r.session || {}
      const iso = dayOf(i)
      const title = t('Workout {0} of {1}', i + 1, list.length)
      const sub = [session.name, iso && fmtDate(iso, true, true)].filter(Boolean).join(' · ')
      if (!needs(r)) return <div key={r.key} data-log-decision className="small dim" style={{ marginBottom: 8 }}>{title}{sub ? ` ${sub}` : ''}: {t('Unchanged')}</div>
      const d = local[r.key] || {}
      const picked = (r.candidates || []).find(w => w.id === d.replaceId) || null
      return <fieldset key={r.key} data-log-decision style={{ marginBottom: 12 }}>
        <legend className="small"><b>{title}</b>{sub ? ` ${sub}` : ''}</legend>
        {radio(r, 'new', t('New workout'), t('Import it as a separate workout.'))}
        {radio(r, 'replace', t('Replace existing workout'), t('Pick the saved workout it replaces.'))}
        {d.action === 'replace' && <>
          <div className="small dim" style={{ marginBottom: 6 }}>{t('Replacing re-logs the sets. The replaced workout’s photos, videos and note move onto the new record.')}</div>
          <label className="small" style={{ display: 'flex', gap: 8, alignItems: 'center', marginBottom: 6 }}>
            <span>{t('Workout to replace')}</span>
            <select data-log-replace-pick value={d.replaceId || ''} onChange={e => setReplace(r.key, e.target.value)}>
              <option value="">{t('Choose a workout')}</option>
              {(r.candidates || []).map(w => <option key={w.id} value={w.id}>{`${fmtDate(w.d, true)} · ${w.name}`}</option>)}
            </select>
          </label>
          {picked && <div data-log-replace-compare style={{ display: 'flex', gap: 12, flexWrap: 'wrap', marginTop: 8 }}>
            <div style={{ flex: '1 1 140px' }}>
              <div className="small"><b>{t('Existing workout')}</b></div>
              <div className="small dim">{`${fmtDate(picked.d, true, true)} · ${picked.name}`}</div>
              {decidedWorkoutLines(picked).map((name, k) => <div key={k} className="small">{name}</div>)}
            </div>
            <div style={{ flex: '1 1 140px' }}>
              <div className="small"><b>{t('Edited session')}</b></div>
              <div className="small dim">{`${iso ? fmtDate(iso, true, true) : ''} · ${session.name || t('Freestyle')}`}</div>
              {decidedLines(session).map((name, k) => <div key={k} className="small">{name}</div>)}
            </div>
          </div>}
        </>}
        {radio(r, 'skip', t('Skip'), t('Do not import this session.'))}
      </fieldset>
    })}
    {collides && <div className="small ltx-out" style={{ marginBottom: 8 }}>{t('Two sessions would write to the same workout. Pick different targets.')}</div>}
    {!done && <div className="small dim" style={{ marginBottom: 8 }}>{t('Decide for every workout to continue.')}</div>}
    <Button variant="primary" disabled={!done || collides} onClick={() => onSubmit(local)}>{t('Import')}</Button>
    <div style={{ height: 8 }} />
    <Button variant="ghost" onClick={onCancel}>{t('Cancel')}</Button>
  </div>
}
// Three ways out when the day already has a workout. Replacing with several on that day means
// picking which one; the rest of the day is left alone. A workout with photos or videos says
// they come along. `label` names which reviewed session the question is for (Log all); without
// it the prompt reads exactly as the single-session one does.
function SameDayChoice({ iso, existing, onReplace, onAdd, close, label }) {
  return <div style={{ textAlign: 'center', padding: '4px 0' }}>
    {label && <div className="muted small" style={{ marginBottom: 4 }}>{label}</div>}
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
// The pure save reports failures in English (lib/log-text-sessions.js); the summary shows
// them in the language on screen. Only what the UI can reach is mapped; anything else falls
// back to the raw reason so nothing is ever blank.
const logTextReason = reason => {
  if (reason === 'Cannot log a session with no understood exercises') return t('Nothing understood yet.')
  if (reason === 'Cannot log a session with no day') return t('Pick a day up to today')
  return reason || ''
}
// The report after Log all saved every reviewed session: how many landed, and what
// happened by kind (new, replaced, unchanged and skipped workouts, plus anything that
// failed with its reason), with the failed ones retryable. `results` is one entry per
// session in order; `total` is how many were reviewed. `onRetry` tries the failed ones
// again, `onDone` closes the report.
function LogTextSummary({ results, total, onRetry, onDone }) {
  const list = Array.isArray(results) ? results : []
  const saved = list.filter(r => r && r.status === 'saved').length
  const failed = list.filter(r => r && r.status === 'failed')
  const fresh = list.filter(r => r && r.status === 'saved' && r.kind === 'new')
  const replaced = list.filter(r => r && r.status === 'saved' && r.kind === 'replaced')
  const unchanged = list.filter(r => r && r.status === 'saved' && r.kind !== 'new' && r.kind !== 'replaced')
  const skipped = list.filter(r => r && r.status === 'skipped')
  const nameOf = r => t('Workout {0} of {1}', (r.index != null ? r.index : 0) + 1, total)
  return <div data-log-all-summary style={{ padding: '4px 0' }}>
    <h3 style={{ marginBottom: 8 }}>{t('Workouts logged')}</h3>
    <div className="muted" style={{ marginBottom: 12 }}>{t('Saved {0} of {1}', saved, total)}</div>
    {failed.length > 0 && <div style={{ marginBottom: 12 }}>
      {failed.map(r => <div key={r.index} className="small ltx-out" data-log-all-failed style={{ marginBottom: 4 }}>
        {nameOf(r)}: {logTextReason(r.reason)}
      </div>)}
    </div>}
    {fresh.length > 0 && <div style={{ marginBottom: 12 }}>
      {fresh.map(r => <div key={r.index} className="small" data-log-all-new style={{ marginBottom: 4 }}>
        {nameOf(r)}: {t('New workout')}
      </div>)}
    </div>}
    {replaced.length > 0 && <div style={{ marginBottom: 12 }}>
      {replaced.map(r => <div key={r.index} className="small" data-log-all-replaced style={{ marginBottom: 4 }}>
        {nameOf(r)}: {t('Replaced')}
      </div>)}
    </div>}
    {unchanged.length > 0 && <div style={{ marginBottom: 12 }}>
      {unchanged.map(r => <div key={r.index} className="small dim" data-log-all-unchanged style={{ marginBottom: 4 }}>
        {nameOf(r)}: {t('Unchanged')}
      </div>)}
    </div>}
    {skipped.length > 0 && <div style={{ marginBottom: 12 }}>
      {skipped.map(r => <div key={r.index} className="small dim" data-log-all-skipped style={{ marginBottom: 4 }}>
        {nameOf(r)}: {t('Skipped')}
      </div>)}
    </div>}
    {failed.length > 0 && <>
      <Button variant="primary" onClick={onRetry}>{t('Try again')}</Button>
      <div style={{ height: 8 }} />
    </>}
    <Button variant={failed.length > 0 ? 'ghost' : 'primary'} onClick={onDone}>{t('Done')}</Button>
  </div>
}
// History's button hands this its click event; only a day from the plan counts as `initial`.
export function logPastWorkoutSheet(initial) {
  if (S().active) { toast(t('Finish the current workout first.')); return }
  const from = typeof initial?.iso === 'string' ? initial : null
  ui().openSheet(close => <LogPastWorkout initial={from} close={close} />)
}
// A backfilled session is built the way a live one is (buildCombinedEntries → buildPlannedEntry),
// so its entries carry the same stamps: the routine list, per-entry rid and the plan, no
// top-level routineId. One routine from the picker, or every routine of a missed combined day.
// Only from the history before that day (historyAsOf): a session logged later must not hand its
// progression back to the day it skipped.
// `fromText` (Log from text, R5): the exercises read from the text, each built as a freestyle
// add and every set ticked (lib/log-text.js logTextEntries), with the text's heading as the name
// and its closing lines as the note. Nothing is saved until Finish, as for any session.
function beginBackfill({ iso, time, durationMin, routineIds, replaceId, fromText }) {
  const st = S()
  const start = backfillStart(iso, time)
  const past = historyAsOf(st, { d: iso, start, replaceId })
  // A routine with variants trains the one up next as of that day (lib/routine-variants.js).
  const { entries, routineIds: rids, routines, variants } = fromText
    ? { entries: logTextEntries(past, fromText.items), routineIds: [], routines: [], variants: {} }
    : buildCombinedEntries(past, routineIds || [], { day: iso })
  update(s => {
    s.active = {
      id: uid(), d: iso, start,
      routineIds: rids,
      ...(Object.keys(variants).length ? { variants } : {}),
      name: fromText?.name || (routines.length ? deriveSessionName(routines.map(r => r.name)) : t('Freestyle')),
      ...(fromText?.name ? { customName: true } : {}),
      ...(fromText?.note ? { note: fromText.note } : {}),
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
function AddRoutineToSession({ close }) {
  const st = useStore(s => s.S)
  const active = st.active
  if (!active) return null
  const inSession = new Set([].concat(active.routineIds || []))
  const add = r => {
    // A routine with variants comes in as the one up next (lib/routine-variants.js).
    const vid = nextVariant(st, r)
    const entries = buildSessionEntries(sessionHistory(st), routineAs(r, vid)).map(e => ({ ...e, rid: r.id }))
    update(s => {
      if (!s.active) return
      if (vid !== BASE_VARIANT) s.active.variants = { ...(s.active.variants || {}), [r.id]: vid }
      // A session kept out of progression as a whole (the header ⋮) keeps the routine's
      // exercises out too, the same as an exercise added on its own.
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
    <h3>{t('Add routine')}</h3>
    <div className="list">
      {st.routines.map(r => {
        const already = inSession.has(r.id)
        const empty = !(r.ex || []).length
        const disabled = already || empty
        return <div key={r.id} className={'item' + (disabled ? ' disabled' : '')} aria-disabled={disabled || undefined}
          {...tappable(disabled ? null : () => add(r))}>
          <span className="lrow-i"><Icon name={glyphOf(r.emoji)} /></span>
          <div className="grow"><div className="tt">{r.name}</div><div className="ss">{exCount(r.ex.length)}</div></div>
          {already ? <span className="tag">{t('already added')}</span> : empty ? <span className="tag">{t('no exercises')}</span> : <Icon name="chevronRight" className="chev" />}
        </div>
      })}
    </div>
  </>
}
export function addRoutineToSessionSheet() {
  if (!S().active) return
  ui().openSheet(close => <AddRoutineToSession close={close} />)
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
    <div style={{ height: 18 }} />
    <Button variant="primary" onClick={save}>{t('Save')}</Button>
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
    <div style={{ height: 18 }} />
    <Button variant="primary" onClick={() => save(note)}>{t('Save')}</Button>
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
    <div style={{ height: 18 }} />
    <Button variant="primary" onClick={save}>{t('Save')}</Button>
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
    <div style={{ height: 18 }} />
    <Button variant="primary" disabled={!canSave} onClick={save}>{t('Save')}</Button>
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
  const [circuit, setCircuitCfg] = useState(cleanCircuit(meta.circuit))
  const type = typeOf(circuit)
  const patch = p => setCircuitCfg(c => cleanCircuit({ ...c, ...p }))
  const save = () => { onSave({ name: name.trim().slice(0, SG_NAME_MAX), rest, circuit }); close() }
  const pick = v => setCircuitCfg(v === 'superset' ? null : defaultCircuit(v))
  const typeName = v => (v === 'superset' ? t('Superset') : modeName(v === 'runwalk' ? { program: 'runwalk' } : { mode: v }))
  const timeRow = (icon, title, field, { min = 0, max = REST_MAX, off = null } = {}) => <Row icon={icon} iconTint="var(--orange)" title={title}
    value={fmtDuration(circuit[field], off ? { off } : {})} accessory="chevron"
    onClick={() => durationSheet({ title, value: circuit[field], min, max, off, onDone: v => patch({ [field]: v }) })} />
  const countRow = (icon, title, field, min, max) => <Row icon={icon} title={title}>
    <Stepper value={circuit[field]} min={min} max={max} decimal={false} ariaLabel={title} onChange={v => patch({ [field]: v })} />
  </Row>
  const roundRest = <Row icon="timer" iconTint="var(--orange)" title={t('Rest after each round')}
    value={rest > 0 ? fmtRest(rest) : type === 'superset' ? t('Longest exercise rest') : t('Off')} accessory="chevron"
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
      {type === 'superset' && roundRest}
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
  return <div style={{ textAlign: 'center', padding: '8px 0' }}>
    <div style={{ fontSize: '2.75rem', display: 'flex', justifyContent: 'center', color: 'var(--acc-ink)' }}><Icon name="checkCircle" /></div>
    <h3 style={{ margin: '8px 0' }}>{t("That's the whole workout!")}</h3>
    <div className="muted small" style={{ marginBottom: 16 }}>{t('All exercises done. Nice work! Finish up, or add another one if you’ve got more in you.')}</div>
    <Button variant="primary" icon="flag" onClick={() => { close(); finishWorkout() }}>{t('Finish workout')}</Button>
    <div style={{ height: 8 }} />
    <Button onClick={() => { close(); useUI.getState().toast(t('Keep going: tap “+ Add exercise” below')) }}>{t('Continue workout')}</Button>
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
export function setsLine(sets, unit) {
  const ws = new Set(sets.map(s => s.w))
  const reps = s => s.r + (s.bands?.length ? ' × ' + bandText(s.bands) : '') + (s.f ? ' ' + t('F') : '')
  if (ws.size === 1) {
    const w0 = sets[0].w
    return isoRun((w0 > 0 ? fmtNum(w0) + ' ' + unit + ' × ' : '') + sets.map(reps).join(', '))
  }
  return sets.map(s => isoRun((s.w > 0 ? fmtNum(s.w) + '×' : '') + reps(s))).join(' · ')
}
// The holds of a session the same way: "0:45, 0:45, 0:45", "10 kg × 1:00, 1:00" with weight added,
// and a per-side hold side by side, "L 0:30, 0:30  ·  R 0:30, 0:25".
export function holdsLine(sets, unit) {
  const time = s => fmtSec(s.sec) + (s.f ? ' ' + t('F') : '')
  const one = list => {
    if (new Set(list.map(s => s.w)).size === 1) return (list[0].w > 0 ? fmtNum(list[0].w) + ' ' + unit + ' × ' : '') + list.map(time).join(', ')
    return list.map(s => (s.w > 0 ? fmtNum(s.w) + '×' : '') + time(s)).join(' · ')
  }
  const groups = [['', sets.filter(s => !s.side)], ['L', sets.filter(s => s.side === 'L')], ['R', sets.filter(s => s.side === 'R')]].filter(g => g[1].length)
  return groups.map(([k, list]) => isoRun((k ? t(k) + ' ' : '') + one(list))).join('  ·  ')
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
            : <span className="tag nocap">{t('First time')}</span>}
        </div>
        <div className="small">{t('Today')}: {line(row.id, row.today, row.holds)}</div>
        {(row.last || row.lastHolds) && <div className="small dim">{t('Last time')}: {line(row.id, row.last, row.lastHolds)}</div>}
        {row.next && <div className="small accent">{t('Next time')}: {isoRun((row.next.w != null ? fmtNum(shownWeight(st, row.id, row.next.w)) + ' ' + exUnitOf(st, row.id) : '') + (row.next.w != null && row.next.r != null ? ' × ' : '') + (row.next.r != null ? row.next.r : '') + (row.next.bands ? ' × ' + bandText(row.next.bands) : ''))} · {nextWord[row.next.kind]}</div>}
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
        <div className="small">{row.sets.map(x => setLabel(row.id, x, row.target, speedUnitOf(st)) + hrLabel(x)).join('  ·  ')}</div>
      </div>
    })}</div>
  </div>
}

// Exercises added during a routine's session, offered to that routine for next time (#592). One
// tap adds them with today's setup; leaving the summary without it changes nothing.
function KeepInRoutine({ additions }) {
  const [added, setAdded] = useState({})
  // With two or more added, a switch each, all on: the user picks which ones the routine keeps (N8).
  // Keyed `routineId:index`, so the same exercise added for two routines is two choices.
  const [off, setOff] = useState({})
  if (!additions?.length) return null
  const nameOf = cfg => EXIDX[cfg.id] ? exerciseNameText(EXIDX[cfg.id]) : cfg.id
  const chosen = a => a.ex.filter((_, i) => !off[a.routineId + ':' + i])
  const keep = a => {
    let n = 0
    update(s => { n = addToRoutine(routineAs(s.routines.find(r => r.id === a.routineId), a.variant), chosen(a)) })
    setAdded(x => ({ ...x, [a.routineId]: true }))
    if (n) ui().toast(t('Routine updated'))
  }
  return <div style={{ textAlign: 'start', marginBottom: 14 }} data-keep-in-routine>
    <h4 className="sec">{t('New in this workout')}</h4>
    {additions.map(a => {
      const picked = chosen(a)
      return <div key={a.routineId} style={{ marginBottom: 8 }}>
        {a.ex.length > 1 && !added[a.routineId]
          ? <div className="list" style={{ marginBottom: 6 }}>{a.ex.map((cfg, i) => <Row key={i} title={nameOf(cfg)}>
            <Switch aria-label={nameOf(cfg)} checked={!off[a.routineId + ':' + i]} onChange={v => setOff(x => ({ ...x, [a.routineId + ':' + i]: !v }))} />
          </Row>)}</div>
          : <div className="small dim" style={{ marginBottom: 6 }}>{a.ex.map(nameOf).join(', ')}</div>}
        {added[a.routineId]
          ? <div className="small accent row" style={{ gap: 6 }}><Icon name="checkCircle" /><span>{t('Added to “{0}”', a.name)}</span></div>
          : <Button icon="plusCircle" disabled={!picked.length} onClick={() => keep(a)}>{tn('Add it to “{1}”', 'Add them to “{1}”', picked.length || a.ex.length, a.name)}</Button>}
      </div>
    })}
  </div>
}

function FinishSummary({ w, prs, e1prs = [], additions = [], close }) {
  const st = useStore(s => s.S)
  return <div style={{ textAlign: 'center', padding: '8px 0' }}>
    {/* Sticky, so the summary can be left from the top however far it has been scrolled. */}
    <div className="fin-x"><button type="button" className="iconbtn" aria-label={t('Close')} onClick={() => closeThenNav(close, '/home')}><Icon name="xmark" /></button></div>
    <div style={{ fontSize: '2.75rem', display: 'flex', justifyContent: 'center', color: 'var(--acc-ink)', position: 'relative' }}><Icon name="trophy" /><SeasonDeco spot="finish" workout /></div>
    <h3 style={{ margin: '8px 0' }}>{t('Workout complete!')}</h3>
    <AutoEndedNote w={w} />
    <div className="tiles fin" style={{ textAlign: 'start' }}>
      <div className="tile"><div className="l">{t('Duration')}</div><div className="v v-sm">{fmtDur(w.end - w.start)}</div></div>
      <div className="tile"><div className="l">{t('Volume')}</div><div className="v v-sm">{fmtVol(sessionVolume(w, st), st.unit)}</div></div>
      <div className="tile wide"><div className="l">{t('Sets')}</div><div className="v v-sm">{setsWorkCount(setsDone(w), workSetsDone(w))}</div></div>
      <div className="tile narrow"><div className="l">{t('PRs')}</div><div className="v v-sm">{prs.length || '–'}</div></div>
    </div>
    {(prs.length > 0 || e1prs.length > 0) && <div style={{ textAlign: 'start', marginBottom: 12 }}>
      {prs.map(id => <div key={id} className="small accent row" style={{ gap: 6, alignItems: 'flex-start' }}><Icon name="trophy" style={{ fontSize: 'var(--fs-footnote)', marginTop: 2, flex: 'none' }} /><span>{t('New PR:')} <span className={exerciseNameClass(EXIDX[id])}>{EXIDX[id] ? exerciseNameFor(EXIDX[id]) : id}</span></span></div>)}
      {e1prs.map(p => <div key={p.id} className="small accent row" style={{ gap: 6, alignItems: 'flex-start' }}><Icon name="chartLine" style={{ fontSize: 'var(--fs-footnote)', marginTop: 2, flex: 'none' }} /><span>{t('Best estimated 1RM:')} <span className={exerciseNameClass(EXIDX[p.id])}>{EXIDX[p.id] ? exerciseNameFor(EXIDX[p.id]) : p.id}</span> · {fmtNum(p.est)} {st.unit}</span></div>)}
    </div>}
    <CircuitResults w={w} />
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
    <BodyMap load={loadOfWorkouts([w])} body={st.body} />
    <div style={{ height: 14 }} />
    <LastAndNext st={st} w={w} />
    <CardioDone st={st} w={w} />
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
      { items: [onDiscard && { icon: 'trash', danger: true, label: t('Discard workout'), onClick: onDiscard }] },
    ],
  })
}
// Finish and save without a question is what the finish sheet's "Finish and save" runs. The
// app and the tests of the finish path both go through that sheet now, so no second way into
// the save is left (ADR 0016 took the watch link away).
function doFinishWorkout() {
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
  const w = buildCompletedWorkout(A, {
    end: past ? backfillEnd(A) : sessionEnd(A),
    prs,
    snapshotFor: e => isCustomEx(EXIDX[e.id]) ? exerciseMuscleSnapshot(EXIDX[e.id]) : null,
    brandFor: id => (isGymSplit(st, id) ? brandAt(st, id, A.gym?.id) : ''),
  })
  w.vol = workoutVolume(w)
  // A run/walk session's step up its ladder was only noted when the run ended (store/useCircuit.js);
  // it is taken below, with the save, and the saved workout does not carry it.
  if (Array.isArray(w.circuits)) w.circuits = withoutAdvances(w.circuits)
  // Read before the session is gone: the summary offers these to their routines (#592).
  // A routine with variants keeps them in the variant this session trained (lib/routine-variants.js).
  const additions = past ? [] : routineAdditions(A, st.routines.map(r => routineAs(r, variantOf(A, r.id))))
    .map(a => ({ ...a, variant: variantOf(A, a.routineId) }))
  let shown = w
  update(s => {
    if (past) {
      // Its start and end are in the past; the stamp says when it was logged, which is what a
      // merge after a reset elsewhere asks of it (lib/sync-merge.js sinceReset).
      stampWorkout(w)
      const replaced = A.backfill.replaceId ? s.workouts.find(x => x.id === A.backfill.replaceId) : null
      const touched = [...new Set([...(replaced?.entries || []), ...w.entries].map(e => e?.id).filter(id => id != null))]
      s.workouts = rebuildPrHistory(completeBackfill(s.workouts, A, w), touched, w)
      // What this session replaced, recorded where a merge can read it (lib/replacement-lineage.js).
      // Without it two devices that each re-logged the same day and each chose Replace would
      // both keep their session, and an edit of the original on a device that had been away
      // would bring it back beside the replacement.
      const claim = replacementClaim(replaced, w, claimTime(s))
      if (claim) s.replaceLineage = { ...(s.replaceLineage || {}), [claim.key]: { replaces: claim.replaces, at: claim.at } }
      shown = s.workouts.find(x => x === w || (w.id != null && x.id === w.id)) || w
      // Not the record of an exercise left out of statistics (R10, lib/stats-exclude.js).
      prs.push(...statsPrs(st, shown))
    } else {
      w.entries.forEach(e => {
        const mx = bestWeightForEntry(e)
        if (mx > 0 && beatsWeight(e.id, mx, (s.exWeights[e.id] || {}).w || 0)) s.exWeights[e.id] = { w: mx, d: w.d }
      })
      s.workouts.push(w)
    }
    // The run/walk ladder moves up now that the session is saved (lib/circuit.js).
    // As the variants the session trained (lib/routine-variants.js): each view edits its own exercises.
    applyProgramAdvances(s.routines.map(r => routineAs(r, variantOf(A, r.id))), A.circuits)
    // A session target (#972) is for one workout: this one, now saved, has used it. A backfill too:
    // it builds from its own day (beginBackfill), so it can carry that day's target.
    s.sessionTargets = markUsed(s.sessionTargets, A.entries, w.id)
    s.active = null
    // A rotation pass this app manages starts its next pass the moment the last session lands
    // (lib/rotation.js). A planner's queue is left alone: it completes and waits for its writer.
    refillAfter(s, w)
  })
  useUI.getState().stopRest()
  // A hold still counting (a plank left unchecked, then Finish early) goes with the workout, as
  // on Discard: its bar is app-wide and would chime over the summary, and its callback writes
  // into s.active, which is gone. What it held is not logged, like any set left unchecked.
  useUI.getState().stopWork()
  cue('session-done', st)
  ui().openSheet(close => <FinishSummary w={shown} prs={prs} e1prs={e1prs} additions={additions} close={close} />, { kind: 'center', locked: true, wide: true })
}

// "Ended by itself" on the summary and in History. Nothing ends a workout that way any more
// (the phone app did, ADR 0016); a workout saved with the mark keeps saying so.
function AutoEndedNote({ w }) {
  if (!w?.autoEnded) return null
  const when = fmtClock(w.end)
  return <div className="auto-ended" data-auto-ended>
    <Icon name="clock" className="auto-ended-i" />
    <div className="auto-ended-m">
      <div className="auto-ended-t">{w.autoEnded === 'left' ? t('Ended by itself when you left the gym') : t('Ended by itself after a quiet spell')}</div>
      <div className="auto-ended-s">{t('Saved as ending at {0}, after your last set and its rest.', when)}</div>
    </div>
  </div>
}
