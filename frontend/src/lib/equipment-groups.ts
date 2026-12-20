// Equipment by kind, for a list of equipment chips that would otherwise be one block of 35 in the
// catalogue's order (most used first): "Roller" beside "Sled machine", the four barbells apart.
// Each group keeps the order it is given, so the most used still comes first inside it. Equipment
// this map does not know (a new catalogue value, an import's own) goes in Other, never away.

export type EquipmentGroupId = 'body' | 'free' | 'machines' | 'cardio' | 'balls' | 'other'

/** The groups in the order they are shown. Their headings are the caller's, through t(). */
export const EQUIPMENT_GROUPS: EquipmentGroupId[] = ['body', 'free', 'machines', 'cardio', 'balls', 'other']

const GROUP_OF: Record<string, EquipmentGroupId> = {
  'body weight': 'body', weighted: 'body', assisted: 'body', band: 'body', 'resistance band': 'body',
  'suspension trainer': 'body', rope: 'body', 'pull-up bar': 'body',
  dumbbell: 'free', barbell: 'free', 'ez barbell': 'free', 'olympic barbell': 'free', 'trap bar': 'free',
  kettlebell: 'free', 'weight plate': 'free', 'medicine ball': 'free', sandbag: 'free', macebell: 'free',
  clubbell: 'free', hammer: 'free', tire: 'free',
  cable: 'machines', 'leverage machine': 'machines', 'smith machine': 'machines', 'sled machine': 'machines',
  landmine: 'machines', bench: 'machines', 'adjustable bench': 'machines',
  'stationary bike': 'cardio', 'elliptical machine': 'cardio', 'skierg machine': 'cardio',
  'stepmill machine': 'cardio', 'upper body ergometer': 'cardio',
  'stability ball': 'balls', 'bosu ball': 'balls', roller: 'balls', 'wheel roller': 'balls', 'massage ball': 'balls',
}

// A Map, so only the keys above count: "constructor" or "toString" is unknown, not Object's.
const GROUP_MAP = new Map(Object.entries(GROUP_OF))

/** The group a piece of equipment belongs to; anything unknown is 'other'. */
export const equipmentGroupOf = (eq: string): EquipmentGroupId =>
  GROUP_MAP.get(String(eq || '').trim().toLowerCase()) ?? 'other'

/**
 * `opts` split into the groups that have any of it, in EQUIPMENT_GROUPS order, each keeping the
 * order `opts` had. Every option lands in exactly one group.
 */
export function groupEquipment(opts: string[]): { id: EquipmentGroupId; items: string[] }[] {
  const by = new Map<EquipmentGroupId, string[]>()
  for (const eq of opts) {
    const id = equipmentGroupOf(eq)
    const items = by.get(id)
    if (items) items.push(eq)
    else by.set(id, [eq])
  }
  return EQUIPMENT_GROUPS.filter(id => by.has(id)).map(id => ({ id, items: by.get(id) || [] }))
}
