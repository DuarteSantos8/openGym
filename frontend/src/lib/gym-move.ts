// A running session taken to another gym: from the workout's header, from Settings, or by the
// phone's own place (lib/gym-auto.js).
//
// switchGym (lib/gym-inventory.ts) swaps the plates, dumbbells, bars and stacks, and
// reRoundOpenSets puts the sets not done yet on them. A lift every gym shares needs no more. An
// exercise kept per gym (#988, lib/gym-split.js) does: it opened at the numbers of the gym the
// session was started at, and rounding 30 kg to the other gym's stack is still 30 kg, where you
// do 20. So it is opened again, the way a session started there opens it.
//
// Only what you left alone moves. What the exercise opened with at the old gym is built once more
// and held against what is on the screen: a set done, a number you typed, a row the Coach set or
// settings changed for today are not what the session opened with, and stay. So does the set a hold
// is running on. A number you typed still ends on a weight the new gym can load, as it does for
// every lift: 27.5 kg on a stack that goes 19, 26 is 26.
import { switchGym, reRoundOpenSets } from './gym-inventory.ts'
import { isGymSplit, currentGymId } from './gym-split.js'
import { buildSessionEntry, buildPlannedEntry, plannedConfigOf } from './session-start.js'
import { freestyleConfig, pickedExerciseConfig } from './history.ts'
import { sessionHistory } from './backfill.js'
import { routineSlotIndex } from './routines.ts'
import { sessionsFor } from './progression.ts'
import { goLighter } from './daily-form.js'
import { hasCompletedWork, isWarmupRow } from './workout-model.ts'
import type { Entry, Routine, SetRow, State } from '../types/model.ts'
import type { GymDoc } from '../types/sync.ts'

type Config = Record<string, unknown>
/** How an exercise was opened: its settings, read again from the state it is opened in. */
interface Opening { routine: Routine | null; config: (S: State) => Config; rows: SetRow[][] }

const isMap = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)
// The same content whatever order the keys were written in.
const text = (v: unknown): string => JSON.stringify(v, (_key, x) => (isMap(x) ? Object.fromEntries(Object.entries(x).sort(([a], [b]) => (a < b ? -1 : 1))) : x)) ?? ''
const same = (a: unknown, b: unknown): boolean => text(a) === text(b)
// A running row carries an id the watch ticks it by (lib/watch-sync.ts `sid`): no part of what it
// opened with, and it stays on the row when its numbers change.
const bare = (row: SetRow | undefined): SetRow | undefined => { if (!row) return row; const { sid: _sid, ...rest } = row; return rest }
const keepId = (row: SetRow, was: SetRow | undefined): SetRow => ({ ...row, ...(was?.sid != null ? { sid: was.sid } : {}) })

/** The entry as "Go lighter" leaves it, when that was picked with it in the session (lib/daily-form.js). */
function lightened(S: State, entry: Entry): Entry {
  // One begun before each exercise said so (`lighterEach`) says it for all of them.
  const kind = entry.lighter || (S.active?.lighterEach ? null : S.active?.lighter)
  if (!kind) return entry
  // On its own list of sets: goLighter writes into the one it is given.
  const day = { ...S, active: { ...S.active, entries: [{ ...entry, sets: [...entry.sets] }] } }
  goLighter(day, kind)
  return day.active.entries[0]!
}

/** The entry as a session at S's gym opens it. */
const openAt = (S: State, e: Entry, routine: Routine | null, config: Config): Entry => lightened(S, { ...e, ...buildSessionEntry(S, e.id, config, routine, e) })

/** The rows of `rows` once this gym's plates and stacks have rounded them, as a switch leaves them. */
function rounded(S: State, e: Entry): SetRow[] {
  const s = { ...S, active: { ...S.active!, entries: [e] } }
  reRoundOpenSets(s as unknown as GymDoc)
  return s.active.entries[0]!.sets
}

/**
 * `own` for an exercise with no slot in the routine. Its weight is the gym's it came into the session
 * at, so anywhere else the last session there was planned at stands in, the way a swap picks it
 * (lib/routines.ts replaceSlotExercise). Nowhere yet: the weight it came with is all there is.
 */
function carriedConfig(S: State, e: Entry, own: Config): (S: State) => Config {
  const from = currentGymId(S)
  return s => {
    if (currentGymId(s) === from) return own
    const last = sessionsFor(s, e.id, own, e.rid).at(-1)
    const weight = last ? last.planned?.weight ?? last.weight : null
    return weight != null ? { ...own, weight } : own
  }
}

/** The settings an entry may have been opened from, the likeliest first. */
function configsOf(S: State, e: Entry, i: number, routine: Routine | null): ((S: State) => Config)[] {
  if (!routine) {
    return [
      s => freestyleConfig(sessionHistory(s), { id: e.id, ...pickedExerciseConfig(e.id, undefined, s) }) as Config,
      carriedConfig(S, e, { ...(e.target || {}) }),
    ]
  }
  // The routine's own slot, or what the entry says it was planned at: one added or swapped in, or
  // whose settings were changed for today.
  const slot = routine.ex[routineSlotIndex(routine, S.active!.entries, i)]
  const weight = e.planned?.weight
  const own: Config = { ...plannedConfigOf(e), ...(weight != null ? { weight } : {}) }
  return slot ? [() => ({ ...slot }), () => own] : [carriedConfig(S, e, own)]
}

/** The row of `rows` in the place `list[i]` has: the same warm-up or work set, a hold's own side. None there: the last such, or with `exact` nothing. */
function rowAt(rows: SetRow[], list: SetRow[], i: number, exact = false): SetRow | undefined {
  const alike = (r: SetRow) => isWarmupRow(r) === isWarmupRow(list[i]) && r.side === list[i]?.side
  const kind = rows.filter(alike)
  return kind[list.slice(0, i).filter(alike).length] ?? (exact ? undefined : kind.at(-1))
}

const untouched = (o: Opening, sets: SetRow[], i: number, held?: number): boolean => i !== held && !hasCompletedWork(sets[i]) && o.rows.some(rows => same(bare(rowAt(rows, sets, i)), bare(sets[i])))

/** A target without the numbers the plan moves from the history: what those were asked to be is `planned`. */
const settingsOf = (target: Config | null | undefined): Config => { const { weight: _w, sets: _s, reps: _r, sec: _sec, ...rest } = target || {}; return rest }

/** How a split exercise was opened at the gym S is at, or null when none of its sets is as it was. */
function openingOf(S: State, e: Entry, i: number, held?: number): Opening | null {
  if (!e || !Array.isArray(e.sets) || e.sessionTarget || !isGymSplit(S, e.id)) return null
  const routine = (e.rid && (S.routines || []).find(r => r.id === e.rid)) || null
  for (const config of configsOf(S, e, i, routine)) {
    const was = openAt(S, e, routine, config(S))
    if (!same(was.target, e.target)) continue
    const o: Opening = { routine, config, rows: [was.sets, rounded(S, was)] }
    if (e.sets.some((_, k) => untouched(o, e.sets, k, held))) return o
  }
  // The history was corrected since it was opened (a sync), so a planned exercise opens at another
  // weight now: its rows are then held against the numbers its own target says it opened at.
  if (!routine || !e.planned) return null
  const { sets } = buildPlannedEntry(sessionHistory(S), { ...e.target, id: e.id }, routine, { noProg: true })
  const said = lightened(S, { ...e, sets })
  const rows = [said.sets, rounded(S, said)]
  for (const config of configsOf(S, e, i, routine)) {
    const now = openAt(S, e, routine, config(S))
    if (!same(now.planned, e.planned) || !same(settingsOf(now.target), settingsOf(e.target))) continue
    const o: Opening = { routine, config, rows }
    if (e.sets.some((_, k) => untouched(o, e.sets, k, held))) return o
  }
  return null
}

/**
 * The entry with the sets left alone, its target and its plan as they open at S's gym. `held`: the
 * row a hold is running on. Its timer writes to that row when it ends, so no row may go from under it.
 */
function reopen(S: State, e: Entry, o: Opening, held?: number): Entry {
  const { sets: rows, target, plan, planned, carried } = openAt(S, e, o.routine, o.config(S))
  const whole = o.rows.some(old => old.length === e.sets.length) && e.sets.every((_, i) => untouched(o, e.sets, i, held))
  // By the set's own place, not the row's: a tick from the watch for the first work set stays its own
  // when this gym has fewer warm-ups before it.
  const sets = whole ? rows.map((row, i) => keepId(row, rowAt(e.sets, rows, i, true)))
    : e.sets.map((s, i) => { const row = untouched(o, e.sets, i, held) ? rowAt(rows, e.sets, i) : null; return row ? keepId(row, s) : s })
  const { planned: _planned, carried: _carried, ...rest } = e
  return { ...rest, target, plan, sets, ...(planned ? { planned } : {}), ...(carried ? { carried } : {}) }
}

/**
 * Makes gym `id` the active one and takes the running session along: the sets not done yet move
 * onto its plates, dumbbells and stacks, and an exercise kept per gym onto its numbers there. A
 * saved workout being corrected, or one logged into the past, stays as it is. Mutates S (inside
 * an update). False when there is no such gym or it is active already.
 * `holding`: the set a hold is running on (useUI `work.owner`), which stays as it is.
 */
export function moveSessionToGym(S: GymDoc, id: unknown, { now = Date.now(), holding = null }: { now?: number; holding?: { idx: number; i: number } | null } = {}): boolean {
  const a = S.active
  const heldIn = (i: number) => (holding?.idx === i ? holding.i : undefined)
  const live = isMap(a) && Array.isArray(a.entries) && !a.editingWorkoutId && !a.backfill
  const openings = live ? a.entries.map((e, i) => openingOf(S as unknown as State, e, i, heldIn(i))) : []
  if (!switchGym(S, id, now)) return false
  if (!live) return true
  const st = S as unknown as State
  if (openings.some(Boolean)) S.active = { ...S.active!, entries: S.active!.entries.map((e, i) => (openings[i] ? reopen(st, e, openings[i]!, heldIn(i)) : e)) }
  reRoundOpenSets(S)
  return true
}
