/* The gym tools (#69): list_gyms reads the user's gyms, update_gyms creates, renames and switches
   them and sets which exercises are kept per gym, and assign_workouts_gym files past workouts to a
   gym and recomputes their trophies. A gym is an equipment profile (frontend/src/lib/equipment.js),
   the place a session runs at; the split is frontend/src/lib/gym-split.js and the trophy rule
   frontend/src/lib/record-rebuild.js.

   The writes go through write-plan.js like the plan tools. Each change is stamped the way the app
   stamps its own (sync-merge.js stampChange, which covers the profile's `_ts`, `edited.activeEquipId`
   and the exGym entry's `_ts` written by withExGym) so another device's older copy does not win the
   merge; a changed workout gets stampWorkout. */
import { z } from 'zod'
import { getState } from './state.js'
import { isoDate, noState } from './tools.js'
import { writePlan } from './write-plan.js'
import { newProfile } from '../../frontend/src/lib/equipment.js'
import { isGymSplit, withExGym } from '../../frontend/src/lib/gym-split.js'
import { resolveExercise } from '../../frontend/src/lib/log-workout.ts'
import { EXIDX } from '../../frontend/src/lib/exercises.ts'
import { recomputeTrophies } from '../../frontend/src/lib/record-rebuild.js'
import { stampChange, stampWorkout } from '../../frontend/src/lib/sync-merge.ts'

const GYM_NAME_MAX = 40
const list = v => (Array.isArray(v) ? v : [])
const isMap = v => !!v && typeof v === 'object' && !Array.isArray(v)
const gymsOf = S => list(S.equipProfiles).filter(p => p && p.id != null)
const exGymOf = S => (isMap(S.exGym) ? S.exGym : {})
const gymName = (S, id) => gymsOf(S).find(p => p.id === id)?.name ?? null
const gymCandidates = S => gymsOf(S).map(p => ({ id: p.id, name: p.name }))
const nameOfEx = (S, id) => list(S.customEx).find(c => c?.id === id)?.n ?? EXIDX[id]?.n ?? String(id)
const cleanName = v => (typeof v === 'string' ? v.trim() : '')
const nameProblem = (field, name) => {
  if (!name) return { field, problem: 'a gym needs a name (1 to 40 characters)' }
  if (name.length > GYM_NAME_MAX) return { field, problem: `a gym name is at most ${GYM_NAME_MAX} characters` }
  return null
}

/** What list_gyms answers, for a profile: the gyms, the workouts without one, the split exercises. */
export function gymsView(S) {
  const perGym = new Map()
  const undated = []
  for (const w of list(S.workouts)) {
    const id = w?.gym?.id
    if (id == null) { undated.push(w?.d); continue }
    perGym.set(id, (perGym.get(id) || 0) + 1)
  }
  const dated = undated.filter(d => typeof d === 'string').sort()
  return {
    gyms: gymsOf(S).map(p => ({ id: p.id, name: p.name, active: p.id === S.activeEquipId, workouts: perGym.get(p.id) || 0 })),
    unlabelled: { count: undated.length, first: dated[0] ?? null, last: dated.at(-1) ?? null },
    per_gym_exercises: Object.keys(exGymOf(S)).filter(id => isGymSplit(S, id)).map(id => ({
      id,
      name: nameOfEx(S, id),
      brands: Object.fromEntries(Object.entries(isMap(exGymOf(S)[id]?.brands) ? exGymOf(S)[id].brands : {}).map(([gid, brand]) => [gymName(S, gid) ?? gid, brand])),
    })),
    equipment_filter_on: S.equipFilterOn === true,
  }
}

// update_gyms: validates everything first (nothing half-applied), then applies in this order:
// renames, creates, the active gym, the per-gym exercises.
function changeGyms(S, doc, p, now) {
  const problems = []
  const changes = { renamed: [], created: [], active: null, per_gym: 0 }
  for (const r of list(p.rename)) {
    const gym = gymsOf(S).find(g => g.id === r.gym_id)
    const name = cleanName(r.name)
    const bad = nameProblem('rename', name)
    if (!gym) problems.push({ field: 'rename', input: r.gym_id, problem: 'no gym has this id', candidates: gymCandidates(S) })
    else if (bad) problems.push(bad)
    else { gym.name = name; gym._ts = now; changes.renamed.push({ id: gym.id, name }) }
  }
  const fallback = gymsOf(S).find(g => g.id === S.activeEquipId) || gymsOf(S)[0] || null
  for (const c of list(p.create)) {
    const name = cleanName(c.name)
    const bad = nameProblem('create', name)
    const src = c.copy_equipment_from != null ? gymsOf(S).find(g => g.id === c.copy_equipment_from) : fallback
    if (bad) { problems.push(bad); continue }
    if (c.copy_equipment_from != null && !src) { problems.push({ field: 'create', input: c.copy_equipment_from, problem: 'no gym has this id to copy the equipment from', candidates: gymCandidates(S) }); continue }
    // A new gym starts with the equipment of the gym it was copied from (or the active one), so the
    // exercise library is not empty the moment the equipment filter is on.
    const g = newProfile(name)
    g.equipment = [...list(src?.equipment)]
    if (src?.machines) g.machines = structuredClone(src.machines)
    if (src?.kit) g.kit = structuredClone(src.kit)
    g._ts = now
    S.equipProfiles = [...list(S.equipProfiles), g]
    changes.created.push({ id: g.id, name, copied_equipment_from: src ? { id: src.id, name: src.name } : null })
  }
  // A name is unique, case-insensitively, across the gyms once this change is made.
  const names = gymsOf(S)
  for (const c of [...changes.renamed, ...changes.created]) {
    const key = c.name.toLocaleLowerCase()
    if (names.some(g => g.id !== c.id && String(g.name || '').trim().toLocaleLowerCase() === key)) {
      problems.push({ field: 'name', input: c.name, problem: 'another gym has this name already (names are unique, ignoring case)' })
    }
  }
  if (p.set_active != null) {
    const gym = gymsOf(S).find(g => g.id === p.set_active)
    if (!gym) problems.push({ field: 'set_active', input: p.set_active, problem: 'no gym has this id', candidates: gymCandidates(S) })
    else { S.activeEquipId = gym.id; changes.active = gym.id }
  }
  for (const r of list(p.per_gym)) {
    const ex = resolveExercise(S, r.exercise)
    if (ex.problem) { problems.push({ field: 'per_gym', input: r.exercise, problem: ex.problem, ...(ex.candidates ? { candidates: ex.candidates } : {}) }); continue }
    if (r.gym_id != null && !gymsOf(S).some(g => g.id === r.gym_id)) { problems.push({ field: 'per_gym', input: r.gym_id, problem: 'no gym has this id', candidates: gymCandidates(S) }); continue }
    // A brand belongs to a gym: the one named, else the active gym.
    const gymId = r.gym_id ?? S.activeEquipId ?? null
    if (r.brand !== undefined && !gymsOf(S).some(g => g.id === gymId)) { problems.push({ field: 'per_gym', input: r.exercise, problem: 'a brand is kept per gym: pass gym_id, or set an active gym first' }); continue }
    S.exGym = withExGym(S.exGym, ex.id, { split: r.on, brand: r.brand, gymId }, now)
    changes.per_gym++
  }
  if (problems.length) return { problems }
  if (JSON.stringify(S) === JSON.stringify(doc)) return { unchanged: true, what: 'gyms', summary: { ...gymsView(S), changes } }
  stampChange(doc, S, now)
  return { what: 'gyms', summary: { ...gymsView(S), changes } }
}

// assign_workouts_gym: the workouts dated in the range get the gym (w.gym), then the trophies of
// the workouts of the same range are recomputed on the result (unless recompute_trophies is off).
function changeAssign(S, doc, p, now) {
  const gym = gymsOf(S).find(g => g.id === p.gym_id)
  if (!gym) return { problems: [{ field: 'gym_id', input: p.gym_id, problem: 'no gym has this id', candidates: gymCandidates(S) }] }
  if (p.from && p.to && p.from > p.to) return { problems: [{ field: 'from', input: p.from, problem: 'from is after to' }] }
  const onlyUnlabelled = p.only_unlabelled !== false
  const inRange = w => (!p.from || w.d >= p.from) && (!p.to || w.d <= p.to)
  let assigned = 0, skipped = 0
  S.workouts = list(S.workouts).map(w => {
    if (!w || !inRange(w) || w.gym?.id === gym.id) return w
    if (onlyUnlabelled && w.gym?.id != null) { skipped++; return w }
    assigned++
    return stampWorkout({ ...w, gym: { id: gym.id, name: gym.name } }, now)
  })
  const recompute = p.recompute_trophies !== false
  const trophies = recompute ? recomputeTrophies(S, now, { from: p.from, to: p.to }) : null
  if (trophies) S.workouts = trophies.workouts
  const label = id => ({ id, exercise: nameOfEx(S, id) })
  const summary = {
    assigned,
    skipped_with_gym: skipped,
    gym: { id: gym.id, name: gym.name },
    date_range: { from: p.from ?? null, to: p.to ?? null },
    recomputed: recompute,
    trophies: {
      added: (trophies?.added || []).map(t => ({ date: t.date, ...label(t.id) })),
      removed: (trophies?.removed || []).map(t => ({ date: t.date, ...label(t.id) })),
    },
  }
  if (JSON.stringify(S) === JSON.stringify(doc)) return { unchanged: true, what: 'workouts', summary }
  stampChange(doc, S, now)
  return { what: 'workouts', summary }
}

export const listGyms = {
  name: 'list_gyms',
  description: 'List the user\'s gyms (the equipment profiles of the app, the places a session runs at), which one is active, how many logged workouts each holds, how many workouts have no gym yet (and their first and last dates), and the exercises kept per gym with the machine brand at each gym. Read it before assign_workouts_gym or update_gyms.',
  schema: {},
  handler: () => {
    const S = getState()
    if (!S) return noState()
    return gymsView(S)
  },
}

export const updateGymsTool = {
  name: 'update_gyms',
  description: [
    'Create, rename or switch the user\'s gyms, and set which exercises are kept per gym (a cable row at a gym with other pulleys keeps its own numbers, and its brand per gym).',
    '`create` adds gyms; each starts with the equipment of the gym named by copy_equipment_from, else the active gym, so the library is not empty. `rename` and `set_active` take gym ids from list_gyms. `per_gym` sets an exercise to be kept per gym (`on`), and its brand at a gym (`brand`, at gym_id or the active gym; an empty brand removes it). Names are unique, ignoring case.',
    'Call with dry_run: true first, show the user the preview, and save once they agree. Pass expected_revision (from list_gyms) when the user confirmed against what they saw: if the profile moved, nothing is saved.',
  ].join(' '),
  schema: {
    create: z.array(z.object({
      name: z.string().max(GYM_NAME_MAX).describe('The new gym\'s name, 1 to 40 characters.'),
      copy_equipment_from: z.string().min(1).optional().describe('A gym id whose equipment the new gym starts with. Default: the active gym.'),
    })).max(10).optional(),
    rename: z.array(z.object({ gym_id: z.string().min(1), name: z.string().max(GYM_NAME_MAX) })).max(10).optional(),
    set_active: z.string().min(1).optional().describe('The gym id to switch the active gym to.'),
    per_gym: z.array(z.object({
      exercise: z.string().min(1).max(120).describe('Exercise name or library id, as search_exercises gives it.'),
      on: z.boolean().describe('true: keep this exercise per gym; false: one history for all gyms again.'),
      brand: z.string().max(40).optional().describe('The machine brand at the gym. An empty string removes it.'),
      gym_id: z.string().min(1).optional().describe('The gym the brand is for. Default: the active gym.'),
    })).max(200).optional(),
    dry_run: z.boolean().optional(),
    expected_revision: z.number().int().min(0).optional(),
  },
  handler: async (p, { env = process.env, fetchImpl } = {}) => {
    if (!list(p.create).length && !list(p.rename).length && p.set_active == null && !list(p.per_gym).length) {
      return { saved: false, problems: [{ field: 'update_gyms', problem: 'nothing to change: pass create, rename, set_active or per_gym' }] }
    }
    return writePlan({
      env, fetchImpl, dryRun: p.dry_run === true, exact: p.expected_revision ?? null,
      change: (S, doc) => changeGyms(S, doc, p, Date.now()),
      view: (S, out) => out.summary,
    })
  },
}

export const assignWorkoutsGymTool = {
  name: 'assign_workouts_gym',
  description: [
    'File past workouts to a gym (the gym they were done at), by date: `from` and `to` (YYYY-MM-DD, both optional, inclusive). By default only workouts with no gym yet change; a workout that already has one is skipped and counted.',
    'Then the trophies (PRs) of the workouts in the same from/to range (all of them without a range) are recomputed from the history, each workout read at its own gym and at its own time, so a trophy is awarded or taken back where the gym changes the comparison. Workouts outside the range keep their trophies but still count as history. Off with recompute_trophies: false.',
    'Call with dry_run: true first and show the user the preview (the counts and the trophies that would be added or removed), then save once they agree. Pass expected_revision from list_gyms when the user confirmed against what they saw.',
  ].join(' '),
  schema: {
    gym_id: z.string().min(1).describe('The gym id from list_gyms.'),
    from: isoDate().optional().describe('First day, YYYY-MM-DD.'),
    to: isoDate().optional().describe('Last day, YYYY-MM-DD.'),
    only_unlabelled: z.boolean().optional().describe('Default true: keep the gym a workout already has.'),
    recompute_trophies: z.boolean().optional().describe('Default true. Recomputes the trophies of the workouts in from..to (all without a range); earlier workouts still count as history.'),
    dry_run: z.boolean().optional(),
    expected_revision: z.number().int().min(0).optional(),
  },
  handler: async (p, { env = process.env, fetchImpl } = {}) => writePlan({
    env, fetchImpl, dryRun: p.dry_run === true, exact: p.expected_revision ?? null,
    change: (S, doc) => changeAssign(S, doc, p, Date.now()),
    view: (S, out) => out.summary,
  }),
}

export const GYM_TOOLS = [listGyms, updateGymsTool, assignWorkoutsGymTool]
