// Supersets: pairing and unpairing adjacent exercises, the display units they form, a saved
// session's sections, and moving an exercise or a whole unit up or down.
import { syncSupersetMeta } from '../superset-meta.js'
import type { SessionSection } from '../../types/history.ts'

/** A routine exercise or a workout entry, as far as supersets go: its group id, and its routine. */
export interface Grouped {
  sg?: string | number | null
  /** A one-movement circuit keeps its tag alone (lib/circuit.js). */
  sgCircuit?: unknown
  rid?: string | null
  [key: string]: unknown
}

// Drop superset ids that no longer have an adjacent partner (after unlink/reorder/remove).
export function cleanupSg(ex: Grouped[]): void {
  ex.forEach((e, i) => {
    // A circuit may be one exercise (a one-movement EMOM, lib/circuit.js): its tag stays.
    if (e.sg && !(ex[i - 1]?.sg === e.sg || ex[i + 1]?.sg === e.sg) && !e.sgCircuit) delete e.sg
  })
  // A superset's name and rest (#292) follow its members in and out of the group.
  syncSupersetMeta(ex)
}

/** The longest superset label a described routine or workout may give. */
const SG_LABEL_MAX = 20

/**
 * Superset labels as the MCP tools take them ("A", "b "): per exercise the tidied label, null for
 * none given and '' for an empty one; the runs of neighbours each label stands for; and the indexes
 * where a label comes back after its run had ended, which is a mistake to report, not a superset.
 */
export function labelledSupersets(given: unknown[]): { labels: (string | null)[]; runs: number[][]; misplaced: number[] } {
  const labels = given.map(v => (v == null ? null : String(v).replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, SG_LABEL_MAX).toLowerCase()))
  const runs = new Map<string, number[]>()
  const misplaced: number[] = []
  labels.forEach((l, i) => {
    if (!l) return
    const run = runs.get(l)
    if (!run) runs.set(l, [i])
    else if (run[run.length - 1] === i - 1) run.push(i)
    else misplaced.push(i)
  })
  return { labels, runs: [...runs.values()], misplaced }
}
export const SUPERSET_APART = 'the exercises of one superset go next to each other'

// Return the contiguous run around an entry that shares its superset id. A repeated id in a
// separated part of the list is deliberately not included: the display semantics are adjacent
// entries sharing one id, not every entry that happens to carry that id.
function contiguousSgGroup(items: Grouped[], idx: number): number[] {
  const sg = items[idx]?.sg
  if (!sg) return [idx]
  let first = idx
  let last = idx
  while (first > 0 && items[first - 1]?.sg === sg) first--
  while (last + 1 < items.length && items[last + 1]?.sg === sg) last++
  return Array.from({ length: last - first + 1 }, (_, i) => first + i)
}

function freshSg(items: Grouped[], first: number, second: number): string {
  const base = `sg-${Math.min(first, second)}-${Math.max(first, second)}`
  let sg = base
  let n = 2
  while (items.some(e => e.sg === sg)) sg = `${base}-${n++}`
  return sg
}

// Purely pair two adjacent entries. Existing contiguous groups on either side are merged, so
// pairing the end of one group with the start of another produces one display unit. A caller can
// provide a group id (useful when restoring a known id); otherwise an existing id is preferred,
// with a deterministic unused id for two previously ungrouped entries.
export function pairAdjacent(items: Grouped[], first: number, second: number, groupId?: string | null): Grouped[] {
  if (!Array.isArray(items)) throw new TypeError('Superset entries must be an array')
  if (!Number.isInteger(first) || !Number.isInteger(second) || !items[first] || !items[second]) {
    throw new RangeError('Superset entry indexes are invalid')
  }
  if (Math.abs(first - second) !== 1) throw new RangeError('Superset entries must be adjacent')

  const next = items.map(e => ({ ...e }))
  const left = Math.min(first, second)
  const right = Math.max(first, second)
  const group = groupId || next[left]!.sg || next[right]!.sg || freshSg(next, left, right)
  const members = new Set([...contiguousSgGroup(next, left), ...contiguousSgGroup(next, right)])
  members.forEach(i => { next[i]!.sg = group })
  return next
}

// Remove one entry from its superset and clean any ids that no longer have an adjacent partner.
// This is pure so the active workout can replace its entries atomically through the store.
export function unpairSuperset(items: Grouped[], idx: number): Grouped[] {
  if (!Array.isArray(items)) throw new TypeError('Superset entries must be an array')
  if (!Number.isInteger(idx) || !items[idx]) throw new RangeError('Superset entry index is invalid')
  const next = items.map(e => ({ ...e }))
  delete next[idx]!.sg
  next.forEach((e, i) => {
    if (e.sg && !(next[i - 1]?.sg === e.sg || next[i + 1]?.sg === e.sg)) delete e.sg
  })
  return next
}

// Group consecutive items sharing a superset id (sg) into "units" of indices.
// items may be routine exercises ({sg}) or active-workout entries ({sg}).
export function supersetUnits(items: Grouped[]): number[][] {
  const units: number[][] = []
  items.forEach((e, i) => {
    const prev = items[i - 1]
    if (i > 0 && e.sg && prev && prev.sg && e.sg === prev.sg) units[units.length - 1]!.push(i)
    else units.push([i])
  })
  return units
}

// A saved session's entries in the sections its detail sheet shows: one per routine (by `rid`, in
// the order each first appears), the entries with no routine together, and inside each section its
// superset units. Indexes point into `entries`. A superset never spans two sections — in a combined
// session the last exercise of one routine can be paired with the first of the next, and they are
// read back apart, each under its own routine. The detail sheet and "Copy as text" both group a
// workout through this, so the text never shows a superset the sheet does not.
export function sessionSections(entries: Grouped[] | null | undefined): SessionSection[] {
  const list = Array.isArray(entries) ? entries : []
  const sections: { rid: string | null; items: number[] }[] = []
  list.forEach((e, i) => {
    const rid = e?.rid || null
    let section = sections.find(x => x.rid === rid)
    if (!section) { section = { rid, items: [] }; sections.push(section) }
    section.items.push(i)
  })
  return sections.map(({ rid, items }) => ({
    rid, items, units: supersetUnits(items.map(i => list[i]!)).map(unit => unit.map(k => items[k]!)),
  }))
}

// Move the selected occurrence's complete display unit by one neighbouring unit. Returning a
// new array keeps this helper pure; the caller decides how to persist it. Index identity matters
// here because the same exercise id may appear more than once with different setup.
export function moveSupersetUnit(items: Grouped[], index: number, direction: number): Grouped[] | null {
  if (!Array.isArray(items) || (direction !== -1 && direction !== 1)) return null
  const units = supersetUnits(items)
  const source = units.findIndex(unit => unit.includes(index))
  const target = source + direction
  if (source < 0 || target < 0 || target >= units.length) return null
  const reordered = [...units]
  const selected = reordered[source]
  reordered[source] = reordered[target]!
  reordered[target] = selected!
  return reordered.flat().map(i => items[i]!)
}
// The routine editor's up/down arrows (#377). A member of a superset moves inside it, past the
// next member; at the superset's edge it leaves it — its position kept, its `sg` dropped — so the
// next press moves it on as an exercise of its own. Anything else (a single exercise, a lone
// leftover `sg`) moves as a whole unit, as moveSupersetUnit does: it jumps a superset and never
// joins one (that is the link button's job). Moving a whole superset is left to drag. Returns the
// new list — entries that change are copies, the others keep their identity — or null when the
// press would do nothing. A superset left with one member is dissolved here, like cleanupSg would.
export function moveRoutineEntry(items: Grouped[], index: number, direction: number): Grouped[] | null {
  if (!Array.isArray(items) || (direction !== -1 && direction !== 1)) return null
  if (!Number.isInteger(index) || index < 0 || index >= items.length) return null
  const group = contiguousSgGroup(items, index)
  if (group.length < 2) return moveSupersetUnit(items, index, direction)
  const next = items.slice()
  const other = index + direction
  if (group.includes(other)) {
    next[index] = items[other]!
    next[other] = items[index]!
    return next
  }
  const { sg, ...left } = items[index]!
  next[index] = left
  const rest = group.filter(i => i !== index)
  if (rest.length === 1) {
    const { sg: _gone, ...alone } = items[rest[0]!]!
    next[rest[0]!] = alone
  }
  return next
}
export function unitOf(units: number[][], idx: number): number[] { return units.find(u => u.includes(idx)) || [idx] }
