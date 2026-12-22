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
interface Opening { routine: Routine | null; config: (S: State) => Config; lighter: boolean; rows: SetRow[][] }

const isMap = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)
// The same content whatever order the keys were written in.
const text = (v: unknown): string => JSON.stringify(v, (_key, x) => (isMap(x) ? Object.fromEntries(Object.entries(x).sort(([a], [b]) => (a < b ? -1 : 1))) : x)) ?? ''
const same = (a: unknown, b: unknown): boolean => text(a) === text(b)
// A running row carries an id the watch ticks it by (lib/watch-sync.ts `sid`): no part of what it
// opened with, and it stays on the row when its numbers change.
const bare = (row: SetRow | undefined): SetRow | undefined => { if (!row) return row; const { sid: _sid, ...rest } = row; return rest }
const keepId = (row: SetRow, was: SetRow | undefined): SetRow => ({ ...row, ...(was?.sid != null ? { sid: was.sid } : {}) })

/** The entry as "Go lighter" leaves it on such a day (lib/daily-form.js). */
function lightened(S: State, entry: Entry): Entry {
  if (!S.active?.lighter) return entry
  // On its own list of sets: goLighter writes into the one it is given.
  const day = { ...S, active: { ...S.active, entries: [{ ...entry, sets: [...entry.sets] }] } }
  goLighter(day, S.active.lighter)
  return day.active.entries[0]!
}

/** The entry as a session at S's gym opens it, made `lighter` or not. */
function openAt(S: State, e: Entry, routine: Routine | null, config: Config, lighter: boolean): Entry {
  const entry: Entry = { ...e, ...buildSessionEntry(S, e.id, config, routine, e) }
  return lighter ? lightened(S, entry) : entry
}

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

/** The row of `rows` in the place `list[i]` has: the same warm-up or work set, a hold's own side, else the last such. */
function rowAt(rows: SetRow[], list: SetRow[], i: number): SetRow | undefined {
  const alike = (r: SetRow) => isWarmupRow(r) === isWarmupRow(list[i]) && r.side === list[i]?.side
  const kind = rows.filter(alike)
  return kind[list.slice(0, i).filter(alike).length] ?? kind.at(-1)
}

const untouched = (o: Opening, sets: SetRow[], i: number, held?: number): boolean => i !== held && !hasCompletedWork(sets[i]) && o.rows.some(rows => same(bare(rowAt(rows, sets, i)), bare(sets[i])))

/** A target without the numbers the plan moves from the history: what those were asked to be is `planned`. */
const settingsOf = (target: Config | null | undefined): Config => { const { weight: _w, sets: _s, reps: _r, sec: _sec, ...rest } = target || {}; return rest }

/** How a split exercise was opened at the gym S is at, or null when none of its sets is as it was. */
function openingOf(S: State, e: Entry, i: number, held?: number): Opening | null {
  if (!e || !Array.isArray(e.sets) || e.sessionTarget || !isGymSplit(S, e.id)) return null
  const routine = (e.rid && (S.routines || []).find(r => r.id === e.rid)) || null
  // An exercise added after "Go lighter" was not made lighter with the rest.
  // The one more sets are as it left them is how it opened: a set typed at the other's weight is not.
  const days = S.active?.lighter ? [true, false] : [false]
  const likeliest = (openings: Opening[]): Opening | null => {
    let best: Opening | null = null
    let most = 0
    for (const o of openings) {
      const n = e.sets.filter((_, k) => untouched(o, e.sets, k, held)).length
      if (n > most) { best = o; most = n }
    }
    return best
  }
  for (const config of configsOf(S, e, i, routine)) {
    const o = likeliest(days.flatMap(lighter => {
      const was = openAt(S, e, routine, config(S), lighter)
      return same(was.target, e.target) ? [{ routine, config, lighter, rows: [was.sets, rounded(S, was)] }] : []
    }))
    if (o) return o
  }
  // The history was corrected since it was opened (a sync), so a planned exercise opens at another
  // weight now: its rows are then held against the numbers its own target says it opened at.
  if (!routine || !e.planned) return null
  const { sets } = buildPlannedEntry(sessionHistory(S), { ...e.target, id: e.id }, routine, { noProg: true })
  const said = days.map(lighter => {
    const was = lighter ? lightened(S, { ...e, sets }) : { ...e, sets }
    return { lighter, rows: [was.sets, rounded(S, was)] }
  })
  for (const config of configsOf(S, e, i, routine)) {
    const now = openAt(S, e, routine, config(S), false)
    if (!same(now.planned, e.planned) || !same(settingsOf(now.target), settingsOf(e.target))) continue
    const o = likeliest(said.map(day => ({ routine, config, ...day })))
    if (o) return o
  }
  return null
}

/**
 * The entry with the sets left alone, its target and its plan as they open at S's gym. `held`: the
 * row a hold is running on. Its timer writes to that row when it ends, so no row may go from under it.
 */
function reopen(S: State, e: Entry, o: Opening, held?: number): Entry {
  const { sets: rows, target, plan, planned, carried } = openAt(S, e, o.routine, o.config(S), o.lighter)
  const whole = o.rows.some(old => old.length === e.sets.length) && e.sets.every((_, i) => untouched(o, e.sets, i, held))
  const sets = whole ? rows.map((row, i) => keepId(row, e.sets[i]))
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
