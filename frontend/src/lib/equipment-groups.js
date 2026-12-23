// Equipment in a few big groups. The catalogue names 33 kinds of equipment, from body weight
// (2,246 exercises) to a stepmill (1), and a strip of 20-odd kinds is long to scroll through.
// A filter shows the groups instead, each opening on its kinds, and filters by a whole group or
// by one kind. A kind no group names (a catalogue update) falls into Other, so nothing is ever
// unreachable.

// Labels are i18n keys (lib/i18n.js), shown with a capital. 'body weight' is the equipment's own
// name: 'Body weight' is the weigh-in, another word in some languages.
export const EQUIP_GROUPS = [
  { id: 'bw', label: 'body weight', kinds: ['body weight', 'weighted', 'suspension trainer'] },
  { id: 'free', label: 'Free weights', kinds: ['dumbbell', 'kettlebell', 'weight plate', 'medicine ball', 'sandbag', 'clubbell', 'macebell'] },
  { id: 'bar', label: 'Barbells', kinds: ['barbell', 'olympic barbell', 'ez barbell', 'trap bar', 'landmine'] },
  { id: 'machine', label: 'Machines', kinds: ['leverage machine', 'smith machine', 'sled machine', 'assisted'] },
  { id: 'cable', label: 'Cables', kinds: ['cable'] },
  { id: 'band', label: 'Bands', kinds: ['band', 'resistance band'] },
  { id: 'ball', label: 'Balls & rollers', kinds: ['stability ball', 'bosu ball', 'roller', 'wheel roller', 'massage ball'] },
  { id: 'cardio', label: 'Cardio machines', kinds: ['stationary bike', 'elliptical machine', 'skierg machine', 'stepmill machine', 'upper body ergometer'] },
  // The accessories an equipment profile ticks (ACCESSORIES in lib/equipment.js): no exercise
  // names them as its equipment, so they only ever show on a profile's checklist.
  { id: 'acc', label: 'Bench & bar', kinds: ['bench', 'adjustable bench', 'pull-up bar'] },
  { id: 'other', label: 'Other', kinds: ['rope', 'tire', 'hammer'] },
]

const NAMED = new Map(EQUIP_GROUPS.flatMap(g => g.kinds.map(k => [k, g.id])))
export const groupOf = kind => NAMED.get(kind) || 'other'

/**
 * `kinds` sorted into the groups, in the groups' order: [{ id, label, kinds }], a group with
 * none of them left out. A group's kinds keep the order they were given in.
 */
export function groupKinds(kinds) {
  const by = new Map(EQUIP_GROUPS.map(g => [g.id, []]))
  for (const k of kinds || []) by.get(groupOf(k)).push(k)
  return EQUIP_GROUPS.map(g => ({ id: g.id, label: g.label, kinds: by.get(g.id) })).filter(g => g.kinds.length)
}

// A filter value for a whole group, beside a kind's own name. No kind starts with it.
const GROUP = 'group:'
export const groupValue = id => GROUP + id
export const groupIdOf = v => (typeof v === 'string' && v.startsWith(GROUP) ? v.slice(GROUP.length) : null)

/** Whether exercise `ex` falls under any of the filter's `picks` (kinds and groups' values; none is any). */
export function eqMatches(picks, ex) {
  if (!picks?.length) return true
  return !!ex?.eq && picks.some(v => (groupIdOf(v) ? groupOf(ex.eq) === groupIdOf(v) : ex.eq === v))
}

/**
 * The filter's `picks` while the list holds `kinds`: those something falls under (issue #71's
 * rule: a pick the list has nothing under is dropped for this view, not forgotten).
 */
export const eqOnAmong = (picks, kinds) =>
  (picks || []).filter(v => (groupIdOf(v) ? (kinds || []).some(k => groupOf(k) === groupIdOf(v)) : (kinds || []).includes(v)))

/**
 * The filter with `v` tapped, the way the muscle filter has it (muscle-filter.js toggleTerm): added,
 * or taken off when it is there. A group takes its own kinds off the list, as it covers them, and a
 * kind tapped inside a chosen group stands for itself from then on.
 */
export function toggleEq(picks, v) {
  const cur = picks || []
  if (cur.includes(v)) return cur.filter(x => x !== v)
  const g = groupIdOf(v)
  return [...cur.filter(x => (g ? groupIdOf(x) || groupOf(x) !== g : x !== groupValue(groupOf(v)))), v]
}
