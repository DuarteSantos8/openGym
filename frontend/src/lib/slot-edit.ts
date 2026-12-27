// A routine slot edited in the exercise sheet (sheets.jsx ExConfig) comes back as the fields that
// sheet manages, and nothing else. Written over the slot as it was, every field the sheet does not
// know was lost: a field a newer app version added (a training max, a failure plan) vanished the
// first time an older phone changed the reps. So the edit starts from the slot as it was, drops
// what the sheet manages (it may clear any of those on purpose: a default it no longer writes, a
// switch turned off, a mode left behind) and puts the sheet's fields on top.

/** Every slot field the exercise sheet writes, or clears by leaving it out. */
export const EDITOR_KEYS: readonly string[] = [
  // what is planned
  'sets', 'reps', 'repsMin', 'repsMax', 'setsMax', 'sec', 'secMin', 'm', 'min', 'speed', 'incline', 'level',
  'weight', 'mode', 'bodyweight', 'side', 'dbLoad', 'bands', 'tempo', 'repHold',
  'pyramid', 'pyramidRest', 'pyramidWeight', 'pyramidDraft', 'intensifier', 'backoff', 'lastToFailure',
  // progression
  'prog', 'inc', 'deloadFactor', 'restMin',
  // training max, % back-off and sets to failure (engine port, 1.4.7)
  'tm', 'tmU', 'tmInc', 'accPct', 'intSets', 'intReps', 'intPct', 'intWins', 'backoffPct', 'backoffReps', 'failureSets',
  // warm-ups and rests
  'warmup', 'warmupRows', 'warmupSets', 'restSec', 'restOff', 'warmupRestSec', 'warmupRestOff',
  'nextRestSec', 'nextRestOff', 'sideRestSec', 'sideRestOff', 'autoHold',
  // the rest of the sheet
  'note', 'subs', 'subCfg',
]

type Slot = Record<string, unknown>

/** The slot `original` after the sheet saved `cfg`: unknown fields kept, managed ones as the sheet says. */
export function mergeSlotEdit<T extends Slot>(original: T | null | undefined, cfg: Slot, managed: readonly string[] = EDITOR_KEYS): Slot {
  const kept: Slot = { ...(original || {}) }
  for (const key of managed) delete kept[key]
  return { ...kept, ...cfg }
}

// What a change leaves alone in the rest of the plan: the number of sets, the weight, the rests, the
// warm-ups, a set taken to failure and what is only written down.
const ALONE = new Set(['sets', 'weight', 'inc', 'note', 'subs', 'subCfg', 'autoHold', 'bands', 'tempo', 'repHold', 'lastToFailure', 'failureSets'])
const isAlone = (k: string): boolean => ALONE.has(k) || k.startsWith('warmup') || /rest/i.test(k)

// Fields that say one thing between them, one winning over another left beside it (an older app adds
// its own next to one it does not know). With one of them edited the others are not put back: a
// last set to failure behind the picked sets would return once those are taken off.
const TOGETHER: readonly (readonly string[])[] = [
  ['lastToFailure', 'failureSets'], ['warmup', 'warmupRows', 'warmupSets'], ['restSec', 'restOff'],
  ['warmupRestSec', 'warmupRestOff'], ['nextRestSec', 'nextRestOff'], ['sideRestSec', 'sideRestOff'], ['subs', 'subCfg'],
]

/**
 * What the sheet saves (`cfg`), with every field the edit did not touch as `slot` had it. `opened` is
 * what the sheet would have saved unchanged: where the two agree nobody edited the field, and what
 * the sheet does to it on the way (a range written out, a set ceiling or a deload share left out
 * under another rule, a meaning that repeats the default) is no edit either. "Edit for today"
 * and the next session read such a field as another plan, and the session did not count (#2287).
 *
 * Only while the plan's shape stands: with the reps, the mode or the rule changed the sheet has
 * worked the fields out together, and they stay as it says. So does the number of sets, always.
 */
export function keepUntouched(slot: Slot | null | undefined, cfg: Slot, opened: Slot | null | undefined, managed: readonly string[] = EDITOR_KEYS): Slot {
  if (!slot || !opened) return cfg
  const touched = (k: string): boolean => JSON.stringify(cfg[k]) !== JSON.stringify(opened[k])
  if (managed.some(k => touched(k) && !isAlone(k))) return cfg
  const out: Slot = { ...cfg }
  for (const k of managed) {
    if (k === 'sets' || (TOGETHER.find(g => g.includes(k)) || [k]).some(touched)) continue
    if (slot[k] !== undefined) out[k] = slot[k]
    else delete out[k]
  }
  return out
}
