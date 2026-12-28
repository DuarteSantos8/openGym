// Pure helpers over the state object S (ported 1:1 from the vanilla app).
// Split by concern into lib/history/ when it moved to TypeScript; this file keeps every name it
// always exported, so its importers did not change. New code can import the module directly.
export { modeOf, isTimed, isBw, isPerSide, sideReps, repStep, setsFromRows, fmtMetres, fmtSec } from './history/modes.ts'
export { EFFORT, stepEffort, capEffort, effortOf, warmupEffortOn } from './history/effort.ts'
export { setLabel, sidedSetLabel, setsRepsOf, exLine, entryPlan, holdTail, burstRepsOf } from './history/labels.ts'
export { defaultConfig, lastLoggedShape, pickedExerciseConfig, NEW_EX_DEFAULTS, newExDefaultsOf } from './history/new-exercise.ts'
export { cleanupSg, pairAdjacent, unpairSuperset, supersetUnits, sessionSections, moveSupersetUnit, moveRoutineEntry, unitOf } from './history/supersets.ts'
export { workoutAt, entryExcluded, trainedApart, entryRoutineId, lastAcrossRoutines, lastEntryFor, NOTE_MAX, pinnedNoteFor, exNoteFor, freestyleConfig, bestWeightFor, bestWeights } from './history/lookups.ts'
export { effectiveRoutineIds, effectiveRoutines, effectiveRoutineId, effectiveRoutine, nextTrainingDay, dayOverridden, weeklyRoutineIds, dayPickFor } from './history/day-plan.ts'
export { buildSets, bandClimbReps, seedBands, MAX_PLANNED_WARMUPS, barFloor, dropsOnLast, restPauseOnLast, restPauseWhole, applyIntensifierPlan, applyFailurePlan, restPauseGoal } from './history/build-sets.ts'
export { workoutVolume, bandCountOf, countsBodyweight, countsWarmups, sessionVolume, lifetimeVolume, workoutDay, workoutDuration, setUnits, doneUnits, setUnitsTotal, setsDone, setsDoneActive, lastBW, workSetsDone } from './history/volume.ts'
export { cascadeWeight, setSpanAt, plannedSetsOf, copySpanAt, copyRowAt, insertRowAt, removeRowAt, removeLastSet } from './history/row-edit.ts'
export { rerampWarmups, liveReramp, insertWarmupRow, canBeWarmup, makeWarmupAt, makeWorkAt } from './history/warmups.ts'
export { metricRowsForEntry, metricModeForEntry, entriesForExercise, metricEntriesForExercise, completedRepsOf, bestWeightForEntry } from './history/metrics.ts'

// The week streak, with its freezes and badges, lives in lib/streak.js.
export { streakWeeks } from './streak.ts'
