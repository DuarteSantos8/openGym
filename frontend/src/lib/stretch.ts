import { t } from './i18n-core.ts'
import { fmtNum, uid } from './format.ts'
import { joinSessionNoProg } from './session-noprog.js'
import { isWarmupRow } from './workout-model.ts'
import type { Entry, SetRow, Workout } from '../types/model.ts'
import type { Exercise } from '../types/library.ts'

export type StretchRatings = { depth?: number; entry?: number; hold?: number; intensity?: number }
export type StretchPlan = {
  key: string
  sets: number
  sec: number
  restSec: number
  side: boolean
  warmup: boolean
  depth: 'scale' | 'milestone' | 'cm' | 'deg' | 'off'
  labels: string[]
}
export type StretchOption = { id?: string; name: string; plan: StretchPlan; saved: boolean }
type Profile = { customEx?: Exercise[]; active?: Workout | null }
export const MAX_STRETCH_SETS = 20
export const MAX_STRETCH_SECONDS = 3600
export const anchorValues = [1, 5, 8, 10] as const

// Saved exercises can also come from an import. Bound the number of rows
// before using a preset to allocate sets or render its reference controls.
function validPreset(plan: StretchPlan | undefined): plan is StretchPlan {
  return !!plan && typeof plan.key === 'string' && Array.isArray(plan.labels) &&
    plan.labels.length <= 10 && plan.labels.every(v => typeof v === 'string') &&
    Number.isInteger(plan.sets) && plan.sets > 0 && plan.sets <= MAX_STRETCH_SETS &&
    Number.isInteger(plan.sec) && plan.sec > 0 && plan.sec <= MAX_STRETCH_SECONDS &&
    Number.isInteger(plan.restSec) && plan.restSec >= 0 && plan.restSec <= MAX_STRETCH_SECONDS
}

export function stretchPlan(entry: Entry): StretchPlan | undefined {
  const plan = entry.target?.stretch as StretchPlan | undefined
  return entry.target?.mode === 'time' && validPreset(plan) ? plan : undefined
}

export function sameDepth(a: StretchPlan, b: StretchPlan): boolean {
  return a.depth !== 'off' && a.depth === b.depth &&
    (a.depth === 'cm' || a.depth === 'deg' || JSON.stringify(a.labels) === JSON.stringify(b.labels))
}

export function depthText(plan: StretchPlan, value: number): string {
  const n = fmtNum(value)
  switch (plan.depth) {
    case 'scale': return n + '/10'
    case 'milestone': return plan.labels[value - 1] || '–'
    case 'cm': return n + ' cm'
    case 'deg': return n + '°'
    default: return '–'
  }
}

export function references(key: string, depth: StretchPlan['depth']): string[] {
  if (depth === 'milestone' && key === 'pike') return [t('Ankles'), t('Toes'), t('Past toes'), t('Chest to thighs')]
  if (depth === 'milestone' && key === 'pancake') return [t('Upright'), t('Hands forward'), t('Forearms down'), t('Chest on floor')]
  if (depth !== 'scale' && depth !== 'milestone') return []
  return key === 'middle' || key === 'front'
    ? [t('Starting position'), t('Halfway'), t('Near the floor'), t('Full split')]
    : [t('Starting position'), t('Comfortable reach'), t('Deep stretch'), t('Goal position')]
}

function preset(key: string, name: string, depth: StretchPlan['depth'] = 'scale', side = false, warmup = false): StretchOption {
  return { name, saved: false, plan: { key, depth, side, warmup, labels: references(key, depth),
    sets: warmup ? 1 : 2, sec: warmup ? 20 : 30, restSec: warmup ? 30 : 120 } }
}

const snapshot = (plan: StretchPlan): StretchPlan => ({ ...plan, labels: [...plan.labels] })

// A template only creates an exercise when it is used or customized. Keep its
// profile id across renames and store a separate plan with every workout.
export function stretchOptions(s: Profile): StretchOption[] {
  const options = [
    preset('bent', t('Bent-knee middle split'), 'off', false, true),
    preset('opening', t('Floor leg openings'), 'off', false, true),
    preset('front', t('Front split'), 'scale', true),
    preset('middle', t('Middle split')),
    preset('pancake', t('Pancake'), 'milestone'),
    preset('pike', t('Pike'), 'milestone'),
    preset('butterfly', t('Butterfly stretch')),
    preset('hip', t('Hip flexor stretch'), 'scale', true),
    preset('dynamic', t('Dynamic warm-up'), 'off', false, true),
  ]
  for (const ex of s.customEx || []) {
    const plan = ex.stretch as StretchPlan | undefined
    if (!validPreset(plan) || !ex.n) continue
    const option = { id: ex.id, name: ex.n, plan: snapshot(plan), saved: ex.inStretchBlock === true }
    const idx = options.findIndex(x => x.plan.key === plan.key)
    if (idx === -1) options.push(option)
    else options[idx] = option
  }
  return [...options, preset('custom', t('Custom stretch'))]
}

export function stretchBlock(s: Profile): StretchOption[] {
  const all = stretchOptions(s)
  return ['bent', 'opening', 'front', 'middle', 'pancake', 'pike'].map(key => all.find(x => x.plan.key === key)!)
}

export function saveStretch(s: Profile, option: StretchOption, saved: boolean): string {
  const exercises = s.customEx ??= []
  const plan = snapshot(option.plan)
  const existing = option.id ? exercises.find(x => x.id === option.id)
    : exercises.find(x => (x.stretch as StretchPlan | undefined)?.key === plan.key)
  const id = existing?.id || 'c' + uid()
  if (plan.key === 'custom') plan.key = id
  const fields = { n: option.name.trim(), stretch: plan, inStretchBlock: saved }
  if (existing) Object.assign(existing, fields)
  else exercises.push({ id, ...fields, custom: true, cat: 'stretching', hd: true, bp: 'upper legs', eq: 'body weight', tg: '', sm: [] })
  return id
}

function stretchTarget(plan: StretchPlan) {
  const { sets, sec, restSec, side } = plan
  return { mode: 'time' as const, bodyweight: true, weight: 0, sets, sec, side, restSec,
    restOff: !restSec, warmupRestSec: restSec, warmupRestOff: !restSec, autoHold: false, stretch: snapshot(plan) }
}

export function savedStretchTarget(exercises: unknown, id: string | undefined) {
  if (!id || !Array.isArray(exercises)) return
  const plan = exercises.find(ex => ex?.id === id)?.stretch
  return validPreset(plan) ? stretchTarget(plan) : undefined
}

export function addStretches(s: Profile, options: StretchOption[]): void {
  const active = s.active
  if (!active || !options.length) return
  active.cur = active.entries.length
  for (const option of options) {
    const id = saveStretch(s, option, option.saved)
    const plan = snapshot(option.plan)
    if (plan.key === 'custom') plan.key = id
    const { sets, sec, side, warmup } = plan
    const target = { id, ...stretchTarget(plan) }
    const rows = Array.from({ length: sets * (side ? 2 : 1) }, (_, i) => ({
      sec, w: 0, done: false, ...(side && { side: i % 2 ? 'R' : 'L' }),
      ...(warmup && { phase: 'warmup', warmup: true, edited: true }),
    }))
    active.entries.push(joinSessionNoProg(active, { id, target, sets: rows }))
  }
}

// Match the ordinal before filtering incomplete holds, so a skipped left
// hold never shifts a later one into its place. Backfills may arrive last.
export function previousHold(workouts: Workout[], entry: Entry, index: number, earlier: Entry[] = [], lastDay?: string): SetRow | undefined {
  const plan = stretchPlan(entry)
  const row = entry.sets[index]
  if (!plan || !row || isWarmupRow(row)) return
  const matches = (r: SetRow) => !isWarmupRow(r) && r.side === row.side
  const ordinal = earlier.reduce((n, e) => n + (e.id === entry.id && stretchPlan(e) ? e.sets.filter(matches).length : 0), 0)
    + entry.sets.slice(0, index).filter(matches).length
  let latest: Workout | undefined
  // Select the session first. A skipped hold stays blank under that date.
  for (const w of workouts) {
    if (lastDay && w.d !== lastDay) continue
    if (latest && (w.d < latest.d || (w.d === latest.d && (w.start || 0) < (latest.start || 0)))) continue
    if (w.entries?.some(e => e.id === entry.id && e.sets.some(r => r.done && !isWarmupRow(r)))) latest = w
  }
  let offset = ordinal
  for (const e of latest?.entries || []) {
    if (e.id !== entry.id) continue
    const prior = stretchPlan(e)
    if (!prior) continue
    const rows = e.sets.filter(matches)
    if (offset >= rows.length) { offset -= rows.length; continue }
    const hold = rows[offset]
    if (!hold?.done) return
    if (!hold.stretch || sameDepth(plan, prior)) return hold
    const { depth, ...ratings } = hold.stretch
    return { ...hold, stretch: ratings }
  }
}
