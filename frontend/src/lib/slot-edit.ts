// A routine slot edited in the exercise sheet (sheets.jsx ExConfig) comes back as the fields that
// sheet manages, and nothing else. Written over the slot as it was, every field the sheet does not
// know was lost: a field a newer app version added (a training max, a failure plan) vanished the
// first time an older phone changed the reps. So the edit starts from the slot as it was, drops
// what the sheet manages (it may clear any of those on purpose: a default it no longer writes, a
// switch turned off, a mode left behind) and puts the sheet's fields on top.

/** Every slot field the exercise sheet writes, or clears by leaving it out. */
export const EDITOR_KEYS: readonly string[] = [
  // what is planned
  'sets', 'reps', 'repsMin', 'repsMax', 'setsMax', 'sec', 'm', 'min', 'speed', 'incline', 'level',
  'weight', 'mode', 'bodyweight', 'side', 'dbLoad', 'bands', 'tempo', 'repHold',
  'pyramid', 'pyramidRest', 'pyramidWeight', 'pyramidDraft', 'intensifier', 'backoff', 'lastToFailure',
  // progression
  'prog', 'inc', 'deloadFactor', 'restMin',
  // training max, % back-off and sets to failure (engine port, 1.4.7)
  'tm', 'tmU', 'tmInc', 'accPct', 'intSets', 'intReps', 'intPct', 'intWins', 'backoffPct', 'backoffReps', 'failureSets',
  // loads as a percentage (lib/load-basis.ts)
  'loadGoal', 'loadStart', 'loadStep', 'loadRef',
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
