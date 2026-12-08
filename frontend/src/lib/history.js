// Pure helpers over the state object S (ported 1:1 from the vanilla app).
export { modeOf, isTimed, isBw, isPerSide, sideReps, repStep, setsFromRows, fmtMetres, fmtSec } from './history/modes.ts'
export { EFFORT, stepEffort, capEffort, effortOf, warmupEffortOn } from './history/effort.ts'
export { metricRowsForEntry, metricModeForEntry, entriesForExercise, metricEntriesForExercise, completedRepsOf, bestWeightForEntry } from './history/metrics.ts'
export { workoutAt, entryExcluded, entryRoutineId, lastAcrossRoutines, lastEntryFor, NOTE_MAX, pinnedNoteFor, exNoteFor, freestyleConfig, bestWeightFor } from './history/lookups.ts'
export { cleanupSg, pairAdjacent, unpairSuperset, supersetUnits, sessionSections, moveSupersetUnit, moveRoutineEntry, unitOf } from './history/supersets.ts'
export { effectiveRoutineIds, effectiveRoutines, effectiveRoutineId, effectiveRoutine, nextTrainingDay } from './history/day-plan.ts'
export { workoutVolume, countsWarmups, sessionVolume, lifetimeVolume, workoutDay, workoutDuration, setUnits, doneUnits, setUnitsTotal, setsDone, setsDoneActive, lastBW, workSetsDone, countsBodyweight } from './history/volume.ts'
export { cascadeWeight, setSpanAt, copySpanAt, copyRowAt, insertRowAt, removeRowAt, removeLastSet } from './history/row-edit.ts'
export { rerampWarmups, liveReramp, insertWarmupRow, canBeWarmup, makeWarmupAt, makeWorkAt } from './history/warmups.ts'
export { setLabel, setsRepsOf, exLine } from './history/labels.ts'
export { defaultConfig, lastLoggedShape, pickedExerciseConfig, NEW_EX_DEFAULTS, newExDefaultsOf } from './history/new-exercise.ts'
export { buildSets, bandClimbReps, seedBands, MAX_PLANNED_WARMUPS, barFloor, dropsOnLast, applyIntensifierPlan, applyFailurePlan, restPauseGoal } from './history/build-sets.ts'
import { syncSupersetMeta } from './superset-meta.js'
import { isOn } from './modules.js'
import { todayISO, isoOf, weekKey, weekStartOf, fmtNum } from './format.ts'
import { fmtSpeed, speedUnitOf } from './speed.js'
import { cardioStartSpeed } from './cardio-kind.js'
import { fmtDist, fmtPace } from './distance.js'
import { setBandsOf, bandText, bandsOf, usesBands, withSetBands, nextBandsUp } from './bands.js'
import { hasIncline, inclineFrom, hasLevel, levelFrom } from './incline.js'
import { isCardio, isHold, isDistanceEx, isOneLimb, isBodyweightEq, isAssisted, betterWeight, exerciseOf } from './exercises.ts'
import { barWeightFor } from './bar.ts'
import { phaseForSet, modeForSet, modeForEntry, isWarmupRow, isFailureSet, isDropSet, isRestPauseSet, normalizeMode, completedVolumeOf, hasCompletedWork, nextDropWeight, splitBurstReps, splitClusterReps, makeSideSet, isSideSet, syncSideAggregate, WEIGHT_ORIGIN_MANUAL, dropsOf, clustersOf } from './workout-model.ts'
import { backoffAt, backoffStepOf, backoffWeights } from './backoff.js'
import { dbLoadOf, bellsIn, volumeFactor, historyAs, ownedFloor } from './dumbbells.ts'
import { isRungRow, rungWeight } from './warmup-snap.js'
import { bodyLoadOf, bodyweightFor, countsBodyweight } from './bw-load.js'
// i18n-core, not i18n: this file is imported by mcp/, which is plain Node with no Vite and no
// React. i18n.js is the Vite half — import.meta.glob over the locale packs, useSyncExternalStore
// for the hook — and it re-exports this very `t` from core, so nothing changes here except what
// gets dragged along behind it.
import { t } from './i18n-core.ts'
import { isoRun, ltrRun } from './bidi.js'
import { gymSplitView } from './gym-split.js'
import { queueNext, pinState, queueLiveOn } from './queue.ts'
import { failureSetSelected, failureSuffix, hasFailurePlan } from './failure-selection.ts'
import { isPyramid, pyramidLabel, pyramidTargetAt, pyramidWeightAt, normalizePyramidWeight, PYRAMID_MAX } from './pyramid.js'

// The week streak, with its freezes and badges, lives in lib/streak.js.
export { streakWeeks } from './streak.ts'

