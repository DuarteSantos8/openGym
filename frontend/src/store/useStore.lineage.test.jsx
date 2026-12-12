// @vitest-environment happy-dom

/* The choice the person makes about a session two devices logged differently.
 *
 * The choice is ONE change (resolveReplacementConflict), and the merge reads the record it
 * leaves behind: the version the person chose is the only active one, on this device and on
 * every device that still holds another version. The claims of the versions that were not
 * chosen stay in the map: a claim says what was filed, the record says which version won, and
 * a claim that is deleted here comes back from the copy that still holds it.
 *
 * The times here are in the past on purpose: the store stamps a change with the wall clock, and
 * a resolution is only later than the claims it settles when the clock agrees.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('../lib/api.js', () => ({ api: vi.fn(), setRemoteAuth: vi.fn() }))
const { toast } = vi.hoisted(() => ({ toast: vi.fn() }))
vi.mock('./useUI.js', () => ({ useUI: { getState: () => ({ toast }) } }))

import { DEF, useStore } from './useStore.js'
import { mergeStates } from '../lib/sync-merge.js'

const T = 1_700_000_000_000
const clone = v => JSON.parse(JSON.stringify(v))
const ids = list => list.map(w => w.id).sort()
const set = (w, r, done = true) => ({ w, r, done })
const bench = (weight, reps) => [{ id: '0028', sets: [set(weight, reps)] }]
const session = (id, over = {}) => ({
  id, d: '2026-03-03', start: T, end: T + 3600000, name: 'Bench',
  entries: bench(100, 5), _ts: T, ...over,
})
const device = (workouts, lineage = {}, deleted = {}, ts = T) => ({
  _ts: ts, unit: 'kg', workouts, replaceLineage: lineage, deleted: { workouts: deleted },
})
const claim = (by, replaces, at) => ({ [by]: { replaces, at } })

// A device that met the two replacements of one original: both versions are there and the
// record says they disagree.
const conflictState = () => ({
  ...clone(DEF),
  ...mergeStates(
    device([session('B', { entries: bench(100, 5), _ts: T + 1000 })], claim('B', 'A', T + 1000), { A: T + 1000 }, T + 1000),
    device([session('C', { entries: bench(80, 3), _ts: T + 2000 })], claim('C', 'A', T + 2000), { A: T + 2000 }, T + 2000)),
})

beforeEach(() => {
  localStorage.clear()
  useStore.setState({ S: clone(DEF), user: null, ready: false })
})

// Review of PR #269: a choice a later replacement superseded could not be made again, because
// the action answered "already chosen" while the history held another version.
describe('a superseded choice can be made again', () => {
  const superseded = () => ({
    ...clone(DEF),
    _ts: T + 30000,
    workouts: [session('D', { entries: bench(90, 5), _ts: T + 30000 })],
    replaceLineage: { B: { replaces: 'A', at: T + 1000 }, D: { replaces: 'B', at: T + 30000 } },
    replaceConflicts: { A: { target: 'A', at: T + 1000, winner: 'B', kept: 'B', resolvedAt: T + 5000,
      versions: [{ key: 'B', at: T + 1000, workout: session('B', { entries: bench(100, 5), _ts: T + 1000 }) }] } },
    deleted: { workouts: { A: T + 1000 } },
  })

  it('restores the version and moves the resolution on', () => {
    useStore.setState({ S: superseded() })
    expect(useStore.getState().resolveReplacementConflict('A', 'B')).toBe(true)
    const after = useStore.getState().S
    expect(ids(after.workouts)).toEqual(['B'])
    expect(after.replaceConflicts.A.kept).toBe('B')
    expect(after.replaceConflicts.A.resolvedAt).toBeGreaterThan(T + 30000)
  })

  it('rebuilds badges after removing a live descendant outside the old conflict snapshots', () => {
    const state = conflictState()
    state.replaceLineage.D = { replaces: 'B', at: T + 5000 }
    state.replaceConflicts.A.kept = 'B'
    state.replaceConflicts.A.resolvedAt = T + 3000
    state.workouts = [session('D', {
      d: '2026-03-02', start: T - 86400000, entries: bench(120, 5), _ts: T + 5000,
    })]
    useStore.setState({ S: state })

    expect(useStore.getState().resolveReplacementConflict('A', 'C')).toBe(true)

    const after = useStore.getState().S
    expect(ids(after.workouts)).toEqual(['C'])
    expect(after.workouts[0].prs).toEqual(['0028'])
    expect(after.replaceConflicts.A.versions.some(v => v.key === 'D')).toBe(true)
  })

  it('still answers "already chosen" while the choice stands', () => {
    const standing = conflictState()
    useStore.setState({ S: standing })
    expect(useStore.getState().resolveReplacementConflict('A', 'B')).toBe(true)
    const before = JSON.stringify(useStore.getState().S)
    expect(useStore.getState().resolveReplacementConflict('A', 'B')).toBe(true)
    expect(JSON.stringify(useStore.getState().S)).toBe(before)
  })
})

it('reconciles a newer archived edit when the person chooses the already selected workout', () => {
  const state = conflictState()
  const live = session('B', { entries: bench(100, 5), _ts: T + 1000 })
  const archived = session('B', { entries: bench(120, 5), _ts: T + 4000 })
  state.workouts = [live]
  state.exWeights = { '0028': { w: 100, d: live.d } }
  state.replaceConflicts.A.kept = 'B'
  state.replaceConflicts.A.resolvedAt = T + 3000
  state.replaceConflicts.A.versions.push({ key: 'B', at: T + 4000, workout: archived })
  useStore.setState({ S: state })

  expect(useStore.getState().resolveReplacementConflict('A', 'B')).toBe(true)
  const after = useStore.getState().S
  expect(after.workouts[0].entries).toEqual(archived.entries)
  expect(after.exWeights['0028']).toEqual({ w: 120, d: archived.d })
  expect(after.replaceConflicts.A.versions.filter(v => v.key === 'B').map(v => v.workout.entries)).toEqual([live.entries, archived.entries])
})

it('restores a previously kept workout only when the person explicitly chooses it again', () => {
  useStore.setState({ S: conflictState() })
  expect(useStore.getState().resolveReplacementConflict('A', 'B')).toBe(true)
  useStore.getState().update(state => { state.workouts = [] })
  const deleted = useStore.getState().S
  expect(deleted.deleted.workouts.B).toBeGreaterThan(deleted.replaceConflicts.A.resolvedAt)

  expect(useStore.getState().resolveReplacementConflict('A', 'B')).toBe(true)

  const after = useStore.getState().S
  expect(ids(after.workouts)).toEqual(['B'])
  expect(after.replaceConflicts.A.resolvedAt).toBeGreaterThan(deleted.deleted.workouts.B)
})

describe('the version the person chose is the one that stays', () => {
  it('choosing the older rival leaves it as the only active version', () => {
    useStore.setState({ S: conflictState() })
    expect(useStore.getState().resolveReplacementConflict('A', 'B')).toBe(true)
    const after = useStore.getState().S
    expect(ids(after.workouts)).toEqual(['B'])
    expect(after.replaceConflicts.A.kept).toBe('B')
    // The claim of the version that was not chosen is still there: it says what was filed.
    expect(after.replaceLineage.C).toEqual({ replaces: 'A', at: T + 2000 })
    // A device that still holds the other version cannot bring it back.
    const stale = device([session('C', { entries: bench(80, 3), _ts: T + 2000 })], claim('C', 'A', T + 2000), { A: T + 2000 }, T + 2000)
    for (const merged of [mergeStates(stale, after), mergeStates(after, stale)]) {
      expect(ids(merged.workouts)).toEqual(['B'])
      expect(merged.replaceConflicts.A.kept).toBe('B')
    }
  })

  it('uses the selected history instead of the discarded version for the kept load', () => {
    const state = conflictState()
    const conflict = state.replaceConflicts.A
    const heavy = conflict.versions.find(v => v.key === 'B').workout
    heavy.entries = bench(200, 5)
    state.exWeights = { '0028': { w: 80, d: heavy.d } }
    useStore.setState({ S: state })

    expect(useStore.getState().resolveReplacementConflict('A', 'B')).toBe(true)
    expect(useStore.getState().S.exWeights['0028']).toEqual({ w: 200, d: heavy.d })
    expect(useStore.getState().resolveReplacementConflict('A', 'C')).toBe(true)
    expect(useStore.getState().S.exWeights['0028']).toEqual({ w: 80, d: heavy.d })
  })

  it('does not restore a deleted workout from an unrelated replacement family', () => {
    const state = conflictState()
    const removed = session('Y', { _ts: T + 1000 })
    state.replaceLineage.Y = { replaces: 'X', at: T + 1000 }
    state.replaceConflicts.X = {
      target: 'X', winner: 'Y', kept: 'Y', at: T + 1000, resolvedAt: T + 3000,
      versions: [{ key: 'Y', at: T + 1000, workout: removed }],
    }
    state.deleted.workouts.Y = T + 4000
    useStore.setState({ S: state })

    expect(useStore.getState().resolveReplacementConflict('A', 'B')).toBe(true)

    const after = useStore.getState().S
    expect(ids(after.workouts)).toEqual(['B'])
    expect(after.deleted.workouts.Y).toBe(T + 4000)
    expect(after.replaceConflicts.X.versions).toContainEqual({ key: 'Y', at: T + 1000, workout: removed })
  })

  it('follows exercise merges and rebuilds records when restoring a snapshot', () => {
    const state = conflictState()
    state.workouts = [session('D', {
      d: '2026-03-05', start: T + 2 * 86400000, entries: bench(90, 5), prs: ['0028'],
    })]
    const version = state.replaceConflicts.A.versions.find(v => v.key === 'B')
    version.workout.entries[0].id = 'custom-retired'
    version.workout.entries[0].n = 'Retired exercise'
    state.exMerged = { 'custom-retired': { into: '0028', at: T + 4000 } }
    useStore.setState({ S: state })

    expect(useStore.getState().resolveReplacementConflict('A', 'B')).toBe(true)

    const after = useStore.getState().S
    const restored = after.workouts.find(w => w.id === 'B')
    expect(restored.entries[0]).toEqual(bench(100, 5)[0])
    expect(restored.prs).toEqual(['0028'])
    expect(after.workouts.find(w => w.id === 'D').prs).toEqual([])
    expect(after.replaceConflicts.A.versions).toContainEqual(version)
  })

  it('choosing the original leaves the original as the only active version', () => {
    // The original is in the record: a device that had it edited it, and the replacement came
    // after, so the record holds both and the person can take the original back.
    const withOriginal = {
      ...clone(DEF),
      ...mergeStates(
        // A device that had been away edited the original after the replacement was filed: the
        // edit is later than the removal, so the original is in the history and in the record.
        device([session('A', { entries: bench(100, 5), _ts: T + 9000 })], {}, {}, T + 9000),
        device([session('B', { entries: bench(80, 3), _ts: T + 2000 })], claim('B', 'A', T + 2000), { A: T + 1000 }, T + 2000)),
    }
    useStore.setState({ S: withOriginal })
    expect(withOriginal.replaceConflicts.A.versions.map(v => v.key).sort()).toEqual(['A', 'B'])
    expect(useStore.getState().resolveReplacementConflict('A', 'A')).toBe(true)
    const after = useStore.getState().S
    expect(ids(after.workouts)).toEqual(['A'])
    expect(after.replaceConflicts.A.kept).toBe('A')
    // A device that still holds the replacement cannot bring it back.
    const stale = device([session('B', { entries: bench(80, 3), _ts: T + 2000 })], claim('B', 'A', T + 2000), { A: T + 2000 }, T + 2000)
    for (const merged of [mergeStates(stale, after), mergeStates(after, stale)]) {
      expect(ids(merged.workouts)).toEqual(['A'])
      expect(merged.replaceConflicts.A.kept).toBe('A')
    }
  })

  it('two devices that chose differently settle on the same answer', () => {
    useStore.setState({ S: conflictState() })
    useStore.getState().resolveReplacementConflict('A', 'B')
    const mine = useStore.getState().S
    useStore.setState({ S: conflictState() })
    useStore.getState().resolveReplacementConflict('A', 'C')
    const theirs = useStore.getState().S
    expect(mine.replaceConflicts.A.kept).toBe('B')
    expect(theirs.replaceConflicts.A.kept).toBe('C')
    // The later resolution wins, and a tie goes to the greater key: C either way. The answer is
    // the same whichever of the two the copies meet first.
    for (const merged of [mergeStates(mine, theirs), mergeStates(theirs, mine)]) {
      expect(merged.replaceConflicts.A.kept).toBe('C')
      expect(ids(merged.workouts)).toEqual(['C'])
    }
  })

  it('a replacement filed after the choice is the one that stays', () => {
    useStore.setState({ S: conflictState() })
    useStore.getState().resolveReplacementConflict('A', 'B')
    const after = useStore.getState().S
    // The person logs a new session that replaces the one they kept: a genuinely new
    // replacement, filed after the choice, and it is the one that stays.
    const at = Date.now() + 60000
    const newer = {
      ...clone(after),
      workouts: [...after.workouts, session('D', { entries: bench(60, 2), _ts: at })],
      replaceLineage: { ...after.replaceLineage, D: { replaces: 'B', at } },
    }
    const merged = mergeStates(newer, after)
    expect(ids(merged.workouts)).toEqual(['D'])
    // The version the person chose is still there, recoverable.
    expect(merged.replaceConflicts.A.versions.map(v => v.key)).toContain('B')
  })

  it('keeps the edit made to a version it takes out of the history', () => {
    // The version C was edited here (120 kg). The record still holds the 80 kg the merge saw,
    // and taking the version out of the history must not lose the edit: the record takes it
    // first, so choosing the version again brings the edit back.
    useStore.setState({
      S: {
        ...clone(DEF),
        _ts: T + 3000,
        workouts: [session('C', { entries: bench(120, 5), _ts: T + 3000 })],
        replaceLineage: { C: { replaces: 'A', at: T + 2000 } },
        replaceConflicts: {
          A: {
            target: 'A', at: T + 2000, winner: 'C', kept: null, resolvedAt: null,
            versions: [
              { key: 'B', at: T + 1000, workout: session('B', { entries: bench(100, 5) }) },
              { key: 'C', at: T + 2000, workout: session('C', { entries: bench(80, 3) }) },
            ],
          },
        },
      },
    })
    expect(useStore.getState().resolveReplacementConflict('A', 'B')).toBe(true)
    const after = useStore.getState().S
    // The edit made here is a version of its own, beside the one the merge had seen: both are
    // kept, so nothing is lost.
    const cs = after.replaceConflicts.A.versions.filter(v => v.key === 'C')
    expect(cs.map(v => v.workout.entries[0].sets[0].w).sort((a, b) => a - b)).toEqual([80, 120])
    // Choosing the version again brings the edit back, not the one the merge had seen.
    useStore.setState({ S: clone(after) })
    expect(useStore.getState().resolveReplacementConflict('A', 'C')).toBe(true)
    const again = useStore.getState().S
    expect(again.workouts.find(w => w.id === 'C').entries[0].sets[0].w).toBe(120)
  })

  it('keeps the edits the record already held when the version is edited again here', () => {
    // The record holds two edits of the version C (the merge kept the one before the last one)
    // and the history holds a third. The record takes the third and keeps the two.
    useStore.setState({
      S: {
        ...clone(DEF),
        _ts: T + 4000,
        workouts: [session('C', { entries: bench(130, 5), _ts: T + 4000 })],
        replaceLineage: { C: { replaces: 'A', at: T + 2000 } },
        replaceConflicts: {
          A: {
            target: 'A', at: T + 3000, winner: 'C', kept: null, resolvedAt: null,
            versions: [
              { key: 'B', at: T + 1000, workout: session('B', { entries: bench(100, 5) }) },
              { key: 'C', at: T + 2000, workout: session('C', { entries: bench(80, 3) }) },
              { key: 'C', at: T + 3000, workout: session('C', { entries: bench(90, 4) }) },
            ],
          },
        },
      },
    })
    expect(useStore.getState().resolveReplacementConflict('A', 'B')).toBe(true)
    const after = useStore.getState().S
    const cs = after.replaceConflicts.A.versions.filter(v => v.key === 'C')
    expect(cs.map(v => v.workout.entries[0].sets[0].w).sort((a, b) => a - b)).toEqual([80, 90, 130])
  })

  it('is never older than the resolution this device has already seen', () => {
    // This device saw the other device's resolution (at T+10000) and its own clock says T+5000.
    // The answer the person gives here is the later one, whatever the clock says.
    const seen = {
      ...clone(DEF),
      _ts: T + 10000,
      workouts: [session('B', { entries: bench(100, 5), _ts: T + 1000 })],
      replaceLineage: { B: { replaces: 'A', at: T + 1000 } },
      replaceConflicts: {
        A: {
          target: 'A', at: T + 10000, winner: 'C', kept: 'C', resolvedAt: T + 10000,
          versions: [
            { key: 'B', at: T + 1000, workout: session('B', { entries: bench(100, 5) }) },
            { key: 'C', at: T + 2000, workout: session('C', { entries: bench(80, 3) }) },
          ],
        },
      },
    }
    useStore.setState({ S: seen })
    const clock = vi.spyOn(Date, 'now').mockReturnValue(T + 5000)
    try {
      expect(useStore.getState().resolveReplacementConflict('A', 'B')).toBe(true)
    } finally {
      clock.mockRestore()
    }
    const mine = useStore.getState().S
    expect(mine.replaceConflicts.A.kept).toBe('B')
    expect(mine.replaceConflicts.A.resolvedAt).toBeGreaterThan(T + 10000)
    // The other device's answer is the earlier one, so this device's choice is the one that holds.
    for (const merged of [mergeStates(mine, seen), mergeStates(seen, mine)]) {
      expect(merged.replaceConflicts.A.kept).toBe('B')
    }
  })

  it('rebuilds the badges of the exercises the versions trained', () => {
    // The kept version (120 kg, on the earlier day) leads now, so the badge the later record
    // holds is stale. Every other edit of a session rebuilds them (lib/workout-date.js).
    const later = { ...session('Y', { entries: bench(100, 5), prs: ['0028'] }), d: '2026-03-05', start: T + 4 * 86400000, end: T + 4 * 86400000 + 3600000, _ts: T + 3000 }
    const keptVersion = { ...session('X', { entries: bench(120, 5) }), d: '2026-03-01', start: T, end: T + 3600000, _ts: T + 1000 }
    const otherVersion = { ...session('Z', { entries: bench(80, 3) }), d: '2026-03-02', start: T + 86400000, end: T + 86400000 + 3600000, _ts: T + 2000 }
    useStore.setState({
      S: {
        ...clone(DEF),
        _ts: T + 3000,
        workouts: [later],
        replaceLineage: {},
        replaceConflicts: {
          A: {
            target: 'A', at: T + 2000, winner: 'X', kept: null, resolvedAt: null,
            versions: [
              { key: 'X', at: T + 1000, workout: keptVersion },
              { key: 'Z', at: T + 2000, workout: otherVersion },
            ],
          },
        },
      },
    })
    expect(useStore.getState().resolveReplacementConflict('A', 'X')).toBe(true)
    const after = useStore.getState().S
    // The badge the later record held is stale: the kept version leads now.
    expect(after.workouts.find(w => w.id === 'Y').prs).toEqual([])
    expect(after.workouts.find(w => w.id === 'X').prs).toEqual(['0028'])
  })

  it('choosing the same version again changes nothing', () => {
    useStore.setState({ S: conflictState() })
    useStore.getState().resolveReplacementConflict('A', 'B')
    const after = useStore.getState().S
    useStore.setState({ S: clone(after) })
    expect(useStore.getState().resolveReplacementConflict('A', 'B')).toBe(true)
    const again = useStore.getState().S
    expect(ids(again.workouts)).toEqual(ids(after.workouts))
    expect(again.replaceConflicts.A.kept).toBe(after.replaceConflicts.A.kept)
  })
})
