// Builds the menuSheet config for the dedicated Workout header Swap button.
// Same button and bottom sheet on every exercise: planned backups first when
// configured, built-in gym-matched suggestions otherwise, and a door to the
// full swap picker at the bottom.
import { t } from './i18n.js'
import { capFirst, exerciseNameText } from './format.ts'
import { exLine } from './history.ts'
import { MUSCLE_NAME } from './muscles.ts'
import { exUnitOf, viewTarget } from './ex-unit.js'
import type { Entry, State } from '../types/model.ts'
import type { ExerciseCfg } from '../types/training.ts'

export interface SwapMenuExercise {
  id: string
  n?: string
  bp?: string
  eq?: string
  tg?: string
  custom?: boolean
  [key: string]: unknown
}

export interface SwapMenuItem {
  icon: string
  label: string
  sub?: string
  chevron?: boolean
  disabled?: boolean
  onClick: () => void
}

export interface SwapMenuSection {
  title?: string
  items: SwapMenuItem[]
}

export interface BuildSwapMenuArgs {
  S: Partial<State>
  entry?: Entry | null
  ex: SwapMenuExercise
  backups?: SwapMenuExercise[]
  suggested?: SwapMenuExercise[]
  speedUnit?: string | null
  onSwap?: (() => void) | null
  onSwapBackup?: ((id: string) => void) | null
  onSwapQuick?: ((id: string) => void) | null
  busy?: boolean
}

export function buildSwapMenu({
  S,
  entry,
  ex,
  backups = [],
  suggested = [],
  speedUnit = null,
  onSwap,
  onSwapBackup,
  onSwapQuick,
  busy = false,
}: BuildSwapMenuArgs): { title: string; subtitle: string; sections: SwapMenuSection[] } {
  const sections: SwapMenuSection[] = []
  const subCfg = (entry?.target as (ExerciseCfg & { subCfg?: Record<string, ExerciseCfg> }) | undefined)?.subCfg

  if (backups.length > 0 && onSwapBackup) {
    sections.push({
      title: t('Your backups'),
      items: backups.map(b => {
        const own = subCfg?.[b.id]
        const ownLine = own ? exLine(viewTarget(S, b.id, { ...own, id: b.id }), exUnitOf(S, b.id), speedUnit) : ''
        return {
          icon: 'swap',
          label: exerciseNameText(b),
          sub: own
            ? (ownLine ? `${t('Planned backup, with its own plan')} · ${ownLine}` : t('Planned backup, with its own plan'))
            : t('Planned backup, same sets and reps'),
          chevron: true,
          disabled: !!busy,
          onClick: () => onSwapBackup(b.id),
        }
      }),
    })
  } else if (suggested.length > 0 && onSwapQuick) {
    sections.push({
      title: t('Suggested substitutes'),
      items: suggested.map(b => ({
        icon: 'swap',
        label: exerciseNameText(b),
        sub: [b.eq ? capFirst(t(b.eq)) : '', b.tg ? capFirst(t((MUSCLE_NAME as Record<string, string>)[b.tg] || b.tg)) : ''].filter(Boolean).join(' · ') || undefined,
        chevron: true,
        disabled: !!busy,
        onClick: () => onSwapQuick(b.id),
      })),
    })
  }

  if (onSwap) {
    sections.push({
      items: [{
        icon: 'dumbbell',
        label: t('All other exercises'),
        sub: t('Swap exercise'),
        chevron: true,
        disabled: !!busy,
        onClick: onSwap,
      }],
    })
  }

  return {
    title: t('Swap exercise'),
    subtitle: exerciseNameText(ex),
    sections,
  }
}
