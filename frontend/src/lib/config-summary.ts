// The one-line summaries under the categories of an exercise's settings (sheets.jsx ExConfig), and
// which of those categories hold something of the slot's own. Pure: a slot's config in, words out.
//
// A category's line says what is set there without opening it ("Top set, Drop-set"), and says
// "Default" when nothing is. `isCustom` answers from the stored keys, never from the words, so a
// language that words a default differently cannot light up a category nobody touched.
import { t } from './i18n-core.ts'
import { fmtRest } from './duration.js'
import { failureSetsOf } from './failure-selection.ts'
import { normalizeTempo } from './tempo.js'
import { cleanRepHold } from './rep-hold.ts'

export type ConfigGroupId = 'sets' | 'progression' | 'execution' | 'rest'

type Cfg = Record<string, unknown>

/** The slot's keys each category owns. A key named nowhere here belongs to the plan above them. */
export const GROUP_KEYS: Record<ConfigGroupId, readonly string[]> = {
  sets: ['pyramid', 'intensifier', 'lastToFailure', 'failureSets', 'backoff'],
  progression: ['prog'],
  execution: ['side', 'tempo', 'repHold', 'autoHold'],
  rest: ['warmup', 'warmupRows', 'warmupSets', 'restSec', 'restOff', 'nextRestSec', 'nextRestOff',
    'warmupRestSec', 'warmupRestOff', 'sideRestSec', 'sideRestOff'],
}

/**
 * What "Reset" puts back in a category: its own keys and the numbers that only exist because of
 * them, which stand in the plan.
 */
export const RESET_KEYS: Partial<Record<string, readonly string[]>> = {
  ...GROUP_KEYS,
  sets: [...GROUP_KEYS.sets, 'pyramidRest', 'pyramidWeight', 'backoffPct', 'backoffReps'],
}

// Numbers of a set type that is off: the draft keeps them for the way back, Save drops them.
const NEEDS: Record<string, string> = { backoffPct: 'backoff', backoffReps: 'backoff', pyramidRest: 'pyramid', pyramidWeight: 'pyramid' }

/** Kept beside the draft while the sheet is open and never saved, so no change of the user's. */
const DRAFT_ONLY = new Set(['pyramidDraft', 'flatDraft', 'brought'])

/** The slot without what only the open sheet keeps, for another sheet to start from. */
export const withoutDraft = (c: Cfg): Cfg => Object.fromEntries(Object.entries(c).filter(([k]) => !DRAFT_ONLY.has(k) && k !== 'exNote'))

// What a switch turned off leaves behind (`undefined`, false, 0, '', an empty list) is the same
// as never having touched it: none of them is saved.
const isSet = (v: unknown): boolean => Array.isArray(v) ? v.length > 0 : !!v

/** Whether the slot says something of its own in a category. */
export function isCustom(group: ConfigGroupId, c: Cfg): boolean {
  // Two of them mean something when they are off: a hold told not to start by itself.
  return GROUP_KEYS[group].some(k => isSet(c[k]) || (k === 'autoHold' && c[k] === false))
}

const same = (a: unknown, b: unknown): boolean =>
  (!isSet(a) && !isSet(b) && a !== false && b !== false) || JSON.stringify(a) === JSON.stringify(b)

/**
 * How many settings differ from what the sheet opened with, for the Save button. A setting stored
 * in two keys (a rest of its own and "no timer") counts once.
 */
export function changeCount(opened: Cfg, c: Cfg): number {
  const seen = new Set<string>()
  for (const k of new Set([...Object.keys(opened), ...Object.keys(c)])) {
    if (DRAFT_ONLY.has(k) || same(opened[k], c[k])) continue
    const parent = NEEDS[k]
    if (parent && !isSet(opened[parent]) && !isSet(c[parent])) continue
    // The numbers a set type brings along are part of picking it.
    if (parent && !same(opened[parent], c[parent])) { seen.add(parent); continue }
    seen.add(k === 'lastToFailure' ? 'failureSets' : k === 'warmupRows' || k === 'warmupSets' ? 'warmup' : k.replace(/(Sec|Off)$/, ''))
  }
  return seen.size
}

const differs = (a: unknown, b: unknown): boolean => JSON.stringify(a ?? null) !== JSON.stringify(b ?? null)

/** `now` without what one step changed (`before` to `after`), but for what was edited since. */
export function takeBack(before: Cfg, after: Cfg, now: Cfg): Cfg {
  const out = { ...now }
  for (const k of new Set([...Object.keys(before), ...Object.keys(after)])) {
    if (!differs(before[k], after[k]) || differs(now[k], after[k])) continue
    if (before[k] !== undefined) out[k] = before[k]
    else delete out[k]
  }
  return out
}

type Brought = Partial<Record<string, { before: Cfg; after: Cfg }>>

/**
 * `after`, remembering what a choice in a category changed outside of it: per side makes 15 reps
 * 16, a rule sets a range or a last set to failure. Reset takes those back with the choice.
 */
export function noteBrought(group: string, before: Cfg, after: Cfg): Cfg {
  const was = (before.brought as Brought | undefined)?.[group], from: Cfg = { ...was?.before }, to: Cfg = { ...was?.after }
  for (const k of new Set([...Object.keys(before), ...Object.keys(after)])) {
    if (DRAFT_ONLY.has(k) || RESET_KEYS[group]?.includes(k) || !differs(before[k], after[k])) continue
    // A second choice on top of the first still goes back to before both, unless edited between.
    if (!(k in to) || differs(to[k], before[k])) from[k] = before[k]
    to[k] = after[k]
  }
  return { ...after, brought: { ...(before.brought as Brought | undefined), [group]: { before: from, after: to } } }
}

/**
 * Whether Reset has something to do in a category: its own settings differ from what the sheet
 * opened with, or one of them changed something elsewhere that still stands (per side switched on
 * and off again leaves 16 reps of 15).
 */
export function canReset(group: string, opened: Cfg, c: Cfg): boolean {
  if (RESET_KEYS[group]?.some(k => differs(opened[k], c[k]))) return true
  const mine = (c.brought as Brought | undefined)?.[group]
  return !!mine && Object.keys(mine.after).some(k => differs(mine.before[k], mine.after[k]) && !differs(c[k], mine.after[k]))
}

/** The draft with a category back at what the sheet opened with. */
export function resetGroup(group: string, opened: Cfg, c: Cfg): Cfg {
  const { [group]: mine, ...others } = (c.brought as Brought | undefined) || {}
  const out = mine ? takeBack(mine.before, mine.after, c) : { ...c }
  for (const k of RESET_KEYS[group] || []) { if (k in opened) out[k] = opened[k]; else delete out[k] }
  if (c.brought) out.brought = others
  return out
}

/**
 * The draft through `f`, with what Reset remembers about it: a change of the weight unit has to
 * reach the numbers a Reset brings back too, or they return in the old unit.
 */
export function mapDraft(c: Cfg, f: (x: Cfg) => Cfg): Cfg {
  const out = f(c)
  if (!c.brought) return out
  return { ...out, brought: Object.fromEntries(Object.entries(c.brought as Brought).map(([k, v]) => [k, { before: f(v!.before), after: f(v!.after) }])) }
}

const INTENSIFIER: Record<string, string> = { dropset: 'Drop-set', restpause: 'Rest-pause', cluster: 'Cluster' }

/** "Top set + back-off, Drop-set, Last set to failure", or that every set is the same. */
export function setsSummary(c: Cfg, { pyramid = false, backoff = false } = {}): string {
  if (pyramid) return t('Pyramid')
  const out: string[] = []
  if (backoff) out.push(t('Top set + back-off'))
  const kind = INTENSIFIER[String((c.intensifier as { type?: unknown } | undefined)?.type)]
  if (kind) out.push(t(kind))
  const failure = failureSetsOf(c)
  const which = failure === 'last' ? t('Last set') : failure === 'all' ? t('All sets') : failure.join(', ')
  if (which) out.push(t('Sets to failure') + ': ' + which)
  return out.join(' · ') || t('All sets the same')
}

/** "Per side · Tempo 3-1-1-0", or Default. */
export function executionSummary(c: Cfg, mode: string): string {
  const out: string[] = []
  if (c.side && (mode === 'reps' || mode === 'time')) out.push(t('Per side'))
  const tempo = mode === 'reps' ? normalizeTempo(c.tempo) : ''
  if (tempo) out.push(t('Tempo') + ' ' + tempo)
  const hold = mode === 'reps' ? cleanRepHold(c.repHold) : 0
  if (hold) out.push(t('Hold each rep (s)') + ': ' + hold)
  if (mode === 'time' && typeof c.autoHold === 'boolean') out.push(t('Holds start by themselves') + ': ' + t(c.autoHold ? 'On' : 'Off'))
  return out.join(' · ') || t('Default')
}

/** "Rest 2:00 · Warm-ups: Auto". `fallback` is the default rest, `warmups` the choice in words. */
export function restSummary(c: Cfg, { fallback = 0, warmups = '' } = {}): string {
  const own = Number(c.restSec) || 0
  const sec = own > 0 ? own : c.restOff === true ? 0 : fallback
  const out = [t('Rest') + ': ' + (sec > 0 ? fmtRest(sec) : t('No timer'))]
  if (warmups) out.push(t('Warm-ups') + ': ' + warmups)
  return out.join(' · ')
}
