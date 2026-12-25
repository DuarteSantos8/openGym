// Stretching and mobility routines (1.4.8, Discord: daviron26, "a place to store stretching
// routines, track progress, maybe add stretching at the end of workouts"). A routine marks itself
// with `stretch: true`, an optional field written only when on: Plan lists such routines on their
// own, and a running workout can take one as a stretch block at the end (its holds appended the
// way "Add routine" appends a routine). An app from before it shows them as ordinary routines.

type RoutineLike = { id?: unknown; stretch?: unknown; ex?: unknown[] | null } | null | undefined

/** Whether a routine is a stretching / mobility routine. */
export const isStretchRoutine = (r: RoutineLike): boolean => !!r && typeof r === 'object' && r.stretch === true

/**
 * The stretching routines a running workout can take as a stretch block: marked, with exercises,
 * and not in the session already (`inSession`, its routineIds). In Plan's order.
 */
export function stretchBlockChoices<R extends NonNullable<RoutineLike>>(routines: R[] | null | undefined, inSession: unknown = []): R[] {
  const already = new Set(([] as unknown[]).concat(inSession ?? []))
  return (Array.isArray(routines) ? routines : []).filter(r => isStretchRoutine(r) && Array.isArray(r.ex) && r.ex.length > 0 && !already.has(r.id))
}

/**
 * Plan's groups with the stretching routines taken out of the loose ones into a section of their
 * own (`stretch: true` on the group). A stretching routine in a folder stays in its folder: the
 * folder is the place you chose for it. Groups that end up empty are left for the caller to skip.
 */
export function withStretchSection<R extends NonNullable<RoutineLike>, G extends { folder: string; routines: R[] }>(groups: G[]): (G | { folder: string; stretch: true; routines: R[] })[] {
  const out: (G | { folder: string; stretch: true; routines: R[] })[] = []
  let stretch: R[] = []
  for (const g of groups) {
    if (g.folder) { out.push(g); continue }
    stretch = g.routines.filter(isStretchRoutine)
    out.push({ ...g, routines: g.routines.filter(r => !isStretchRoutine(r)) })
  }
  // After the loose routines, before the folders: the order Plan reads top to bottom.
  if (stretch.length) out.splice(out.findIndex(g => !g.folder) + 1, 0, { folder: '', stretch: true, routines: stretch })
  return out
}

/** Whether a running workout (not one being edited) can take a stretch block now. */
export function canAddStretchBlock(st: { active?: { editingWorkoutId?: unknown; routineIds?: unknown } | null; routines?: NonNullable<RoutineLike>[] } | null | undefined): boolean {
  const A = st?.active
  return !!A && !A.editingWorkoutId && stretchBlockChoices(st!.routines, A.routineIds).length > 0
}
