import { snapWeight, weightIncrement } from './progression.js'
import { modeOf } from './history.js'

/**
 * Generic percentage-based periodized program engine.
 *
 * Community templates can be added to `PERCENTAGE_TEMPLATES` without touching
 * the UI or routine-application logic.
 */
export const PERCENTAGE_TEMPLATES = [
  {
    id: '531',
    name: '5/3/1 (Wendler)',
    description: '4-week percentage wave based on Training Max (90% of 1RM) with AMRAP top sets.',
    defaultBaseType: 'tm',
    defaultTmPercent: 90,
    weeks: [
      {
        id: 'w1',
        label: 'Week 1 (5s)',
        sets: [
          { pct: 65, reps: 5, amrap: false },
          { pct: 75, reps: 5, amrap: false },
          { pct: 85, reps: 5, amrap: true },
        ],
      },
      {
        id: 'w2',
        label: 'Week 2 (3s)',
        sets: [
          { pct: 70, reps: 3, amrap: false },
          { pct: 80, reps: 3, amrap: false },
          { pct: 90, reps: 3, amrap: true },
        ],
      },
      {
        id: 'w3',
        label: 'Week 3 (5/3/1)',
        sets: [
          { pct: 75, reps: 5, amrap: false },
          { pct: 85, reps: 3, amrap: false },
          { pct: 95, reps: 1, amrap: true },
        ],
      },
      {
        id: 'w4',
        label: 'Week 4 (Deload)',
        sets: [
          { pct: 40, reps: 5, amrap: false },
          { pct: 50, reps: 5, amrap: false },
          { pct: 60, reps: 5, amrap: false },
        ],
      },
    ],
  },
  {
    id: 'custom',
    name: 'Custom Percentages',
    description: 'Define your own percentage sets, reps, and AMRAP flags.',
    defaultBaseType: 'tm',
    defaultTmPercent: 90,
    weeks: [
      {
        id: 'custom-w1',
        label: 'Week 1',
        sets: [
          { pct: 70, reps: 5, amrap: false },
          { pct: 80, reps: 5, amrap: false },
          { pct: 85, reps: 5, amrap: true },
        ],
      },
    ],
  },
]

export function getPercentageTemplate(templateId) {
  return PERCENTAGE_TEMPLATES.find(t => t.id === templateId) || PERCENTAGE_TEMPLATES[0]
}

/**
 * Compute effective Training Max from a base lift weight.
 * When `baseType === '1rm'`, scales by `tmPercent` (default 90%).
 */
export function effectiveTrainingMax(baseWeight, baseType = 'tm', tmPercent = 90) {
  const w = Number(baseWeight) || 0
  if (w <= 0) return 0
  if (baseType === '1rm') {
    const pct = Math.max(1, Math.min(100, Number(tmPercent) || 90))
    return (w * pct) / 100
  }
  return w
}

/**
 * Compute target sets (weight, reps, amrap, pct) for a single exercise in a given week.
 */
export function computeSetTargets({
  baseWeight,
  baseType = 'tm',
  tmPercent = 90,
  weekSets = [],
  step = 2.5,
}) {
  const max = effectiveTrainingMax(baseWeight, baseType, tmPercent)
  if (max <= 0 || !Array.isArray(weekSets) || weekSets.length === 0) return []
  return weekSets.map(s => {
    const pct = Math.max(1, Math.min(200, Number(s.pct) || 0))
    const raw = (max * pct) / 100
    const weight = snapWeight(raw, step)
    const reps = Math.max(1, Math.round(Number(s.reps) || 1))
    return {
      pct,
      weight,
      reps,
      amrap: Boolean(s.amrap),
    }
  })
}

/**
 * Resolve the active week object for a template + customWeeks override.
 */
export function resolveWeek(templateId, weekIndex = 0, customWeeks = null) {
  if (templateId === 'custom' && Array.isArray(customWeeks) && customWeeks.length > 0) {
    const idx = Math.max(0, Math.min(customWeeks.length - 1, Number(weekIndex) || 0))
    return customWeeks[idx]
  }
  const tpl = getPercentageTemplate(templateId)
  const idx = Math.max(0, Math.min(tpl.weeks.length - 1, Number(weekIndex) || 0))
  return tpl.weeks[idx]
}

/**
 * Apply a percentage program week to a routine's exercises in-place (returning a new routine object).
 * Auto-fills `sets`, `weight`, `reps`, `pyramid` (per-set weights/reps), and `lastToFailure` (AMRAP flag).
 */
export function applyPercentageWeekToRoutine(routine, config, unit = 'kg') {
  if (!routine || !Array.isArray(routine.ex)) return routine
  const {
    templateId = '531',
    weekIndex = 0,
    baseType = 'tm',
    tmPercent = 90,
    baseLifts = {},
    selectedIds = null,
    customWeeks = null,
  } = config || {}

  const week = resolveWeek(templateId, weekIndex, customWeeks)
  const weekSets = week?.sets || []

  const nextEx = routine.ex.map(entry => {
    const isSelected = !Array.isArray(selectedIds) || selectedIds.includes(entry.id)
    const isReps = modeOf(entry) === 'reps'
    const baseWeight = Number(baseLifts[entry.id]) || 0
    if (!isSelected || !isReps || baseWeight <= 0 || weekSets.length === 0) return entry

    const step = weightIncrement(entry, unit)
    const targets = computeSetTargets({
      baseWeight,
      baseType,
      tmPercent,
      weekSets,
      step,
    })
    if (targets.length === 0) return entry

    const topSet = targets[targets.length - 1]

    return {
      ...entry,
      sets: targets.length,
      weight: topSet.weight,
      reps: topSet.reps,
      lastToFailure: topSet.amrap ? true : undefined,
      pyramid: targets.map(t => t.reps),
      pyramidWeight: targets.map(t => t.weight),
    }
  })

  return {
    ...routine,
    prog: 'percentage',
    percentageProgram: {
      templateId,
      weekIndex,
      baseType,
      tmPercent,
      baseLifts: { ...baseLifts },
      selectedIds: Array.isArray(selectedIds) ? [...selectedIds] : routine.ex.map(e => e.id),
      ...(templateId === 'custom' && Array.isArray(customWeeks) ? { customWeeks } : {}),
    },
    ex: nextEx,
  }
}
