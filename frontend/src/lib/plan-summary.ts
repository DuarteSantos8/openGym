// An exercise's plan in two short lines, for the settings (sheets.jsx ExConfig). What matters comes
// first and there is a limit to it: `main` is the sets, reps and weight, always one line; `extra` at
// most two more things, the ones that change most how the sets feel. Everything else is on the
// picture and in the categories.
import { t, tn } from './i18n-core.ts'
import { fmtNum } from './format.ts'
import type { ChartRow, Technique } from './set-chart.ts'

export interface PlanWords { main: string; extra: string }
export interface PlanWordsOptions {
  /** "s", "m", "min" after the number of a hold, a carry or a cardio block; nothing for reps. */
  unit?: string
  weightUnit?: string
  sign?: string
  /** Stands where the weight would where there is none: "9 km/h". */
  text?: string
  side?: boolean
  technique?: Technique | null
}

interface Group { count: number; label: string; w: number }
const TECH: Record<Technique['type'], string> = { dropset: 'Drop-set', restpause: 'Rest-pause', cluster: 'Cluster' }
/** How many different sets are still listed one by one. */
const LISTED = 5
/** Longer than this and the sets are counted instead: it has to fit one line of a 320 px phone. */
export const MAIN_MAX = 40

export function planWords(rows: ChartRow[], { unit = '', weightUnit = 'kg', sign = '', text = '', side = false, technique = null }: PlanWordsOptions = {}): PlanWords {
  const work = rows.filter(r => !r.warm)
  if (!work.length) return { main: '', extra: '' }
  // "2×10" is how the chart writes a side; in words it is "10 … per side".
  const plain = (s: string): string => s.replace(/^2×/, '') + (unit ? ' ' + unit : '')
  const groups: Group[] = []
  for (const r of work) {
    const last = groups[groups.length - 1], label = plain(r.label)
    if (last && last.label === label && last.w === r.w) last.count++
    else groups.push({ count: 1, label, w: r.w })
  }
  const weights = work.map(r => r.w), low = Math.min(...weights), high = Math.max(...weights)
  const kg = (a: number, b = a): string => !(b > 0) ? text : sign + (a === b ? fmtNum(a) : fmtNum(a) + '–' + fmtNum(b)) + ' ' + weightUnit
  const sets = (g: Group): string => `${g.count} × ${g.label}`
  const labels = new Set(groups.map(g => g.label))
  let main: string
  if (groups.length === 1) main = [sets(groups[0]!), kg(high)].filter(Boolean).join(' · ')
  else if (groups.length === 2) {
    const [a, b] = groups as [Group, Group]
    main = low === high ? [`${sets(a)}, ${sets(b)}`, kg(high)].filter(Boolean).join(' · ')
      : `${sets(a)} · ${kg(a.w)}, ${sets(b)} · ${kg(b.w)}`
  } else if (labels.size === 1) main = `${work.length} × ${groups[0]!.label} · ${kg(low, high)}`
  else if (work.length <= LISTED && !unit) main = [work.map(r => plain(r.label)).join('-'), kg(low, high)].filter(Boolean).join(' · ')
  else main = ''
  if (!main || main.length > MAIN_MAX) main = [tn('{0} set', '{0} sets', work.length), kg(low, high)].filter(Boolean).join(' · ')

  const failing = work.filter(r => r.fail).length, warm = rows.length - work.length
  const extra = [
    side && t('per side'),
    technique && t(TECH[technique.type]),
    failing > 0 && t('Sets to failure') + ': ' + failing,
    warm > 0 && t('Warm-ups') + ': ' + warm,
  ].filter(Boolean).slice(0, 2).join(' · ')
  return { main, extra }
}
