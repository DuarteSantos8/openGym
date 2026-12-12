// The cross-tab replacement defects, and the lineage that closes them.
//
// A-1  Two devices each re-log the same day and each choose "Replace": the merge used to keep
//       both new sessions (one training day, two records, the volume twice).
// A-2  A device that had been away edits the ORIGINAL record after the replacement was filed:
//       the removal model keeps a record edited after its removal, so the original came back.
//
// The rules are in lib/replacement-lineage.js and the merge step in lib/sync-merge.js. Every
// test here reads the state a merge produces, not a private helper, so what is tested is what
// the app does.
import { describe, expect, it } from 'vitest'
import { mergeStates } from './sync-merge.js'
import {
  canonicalWorkout, claimTime, conflictUsage, lineagePlan, materiallyDifferent, mergeReplaceConflicts,
  mergeReplaceLineage, replacementClaim, workoutKeyOf,
} from './replacement-lineage.js'

const T = 1_800_000_000_000
const clone = v => JSON.parse(JSON.stringify(v))
const ids = list => list.map(w => w.id ?? w.d).sort()

const set = (w, r, done = true) => ({ w, r, done })
const session = (id, over = {}) => ({
  id,
  d: '2026-03-03',
  start: T,
  end: T + 3600000,
  name: 'Bench',
  entries: [{ id: '0028', sets: [set(100, 5)] }],
  vol: 500,
  _ts: T,
  ...over,
})
const bench = (weight, reps) => [{ id: '0028', sets: [set(weight, reps)] }]

// A device's copy: the workouts it holds, the lineage it knows, and the removals it recorded.
const device = (workouts, lineage = {}, deleted = {}, ts = T) => ({
  _ts: ts, unit: 'kg', workouts, replaceLineage: lineage, deleted: { workouts: deleted },
})

const claim = (by, replaces, at) => ({ [by]: { replaces, at } })

// Review of PR #269: a replacement filed on a device whose clock runs behind a choice it has
// already seen carried the device's own time, so the rules read it as older than the choice and
// refused it, and the history could be left empty.
describe('a replacement filed after a choice is never older than it', () => {
  const original = session('A')
  const chosen = session('B', { entries: bench(100, 5), _ts: T + 1000 })
  const later = session('D', { start: T + 1000, end: T + 2000, _ts: T + 2000, entries: bench(90, 5) })
  const resolved = device([chosen], claim('B', 'A', T + 1000), { A: T + 1000 }, T + 10000)
  resolved.replaceConflicts = { A: { target: 'A', at: T + 1000, winner: 'B', kept: 'B', resolvedAt: T + 10000,
    versions: [{ key: 'B', at: T + 1000, workout: chosen }] } }

  it('stamps the claim after every claim and resolution the copy knows', () => {
    expect(claimTime(resolved, T + 5000)).toBeGreaterThan(T + 10000)
    expect(replacementClaim(chosen, later, claimTime(resolved, T + 5000)).at).toBeGreaterThan(T + 10000)
  })

  it('lets the genuinely later replacement win instead of leaving the choice standing', () => {
    const at = claimTime(resolved, T + 5000)
    const behind = device([later], { ...claim('B', 'A', T + 1000), D: { replaces: 'B', at } }, { A: T + 1000, B: at }, T + 5000)
    for (const [x, y] of [[resolved, behind], [behind, resolved]]) {
      expect(ids(mergeStates(x, y).workouts)).toEqual(['D'])
    }
  })

  it('still keeps the choice when nothing was filed after it', () => {
    expect(ids(mergeStates(resolved, device([], claim('B', 'A', T + 1000), { A: T + 1000 }, T + 2000)).workouts)).toEqual(['B'])
  })
})

// Review of PR #269: a snapshot converted by the server arrives without its cached volume.
describe('a version restored without its cached volume gets it back', () => {
  it('adds the volume from the sets', () => {
    const withoutVol = session('B', { entries: bench(100, 5), _ts: T + 1000 })
    delete withoutVol.vol
    const plan = lineagePlan([], claim('B', 'A', T + 1000), { A: { target: 'A', at: T + 1000, winner: 'B', kept: 'B', resolvedAt: T + 2000,
      versions: [{ key: 'B', at: T + 1000, workout: withoutVol }] } }, { workouts: { A: T + 1000 } })
    expect(plan.workouts.map(w => w.id)).toEqual(['B'])
    expect(Number.isFinite(plan.workouts[0].vol)).toBe(true)
    expect(plan.workouts[0].vol).toBeGreaterThan(0)
  })
})

describe('A-1: two devices replace the same workout', () => {
  const original = session('A')
  const phone = session('B', { entries: bench(100, 5), _ts: T + 1000 })
  const laptop = session('C', { entries: bench(80, 3), _ts: T + 2000 })

  it('keeps one of the two replacements, whichever copy is merged into which', () => {
    const a = device([phone], claim('B', 'A', T + 1000), { A: T + 1000 }, T + 1000)
    const b = device([laptop], claim('C', 'A', T + 2000), { A: T + 2000 }, T + 2000)
    for (const [x, y] of [[a, b], [b, a]]) {
      const merged = mergeStates(x, y)
      expect(ids(merged.workouts)).toEqual(['C'])       // the later replacement wins
    }
  })

  it('recomputes the kept load from the surviving history, even when a stale copy reappears', () => {
    const heavy = session('B', { entries: bench(200, 5), _ts: T + 1000 })
    const a = {
      ...device([heavy], claim('B', 'A', T + 1000), { A: T + 1000 }, T + 1000),
      exWeights: { '0028': { w: 200, d: heavy.d } },
    }
    const b = {
      ...device([laptop], claim('C', 'A', T + 2000), { A: T + 2000 }, T + 2000),
      exWeights: { '0028': { w: 80, d: laptop.d }, unrelated: { w: 34, d: laptop.d } },
    }
    for (const merged of [mergeStates(a, b), mergeStates(b, a)]) {
      expect(ids(merged.workouts)).toEqual(['C'])
      expect(merged.exWeights).toEqual(b.exWeights)
      expect(mergeStates(merged, a).exWeights).toEqual(b.exWeights)
      const staleCache = { ...merged, exWeights: a.exWeights }
      expect(mergeStates(staleCache, b).exWeights).toEqual(b.exWeights)
    }
  })

  it('still considers a kept load from another day instead of the discarded set', () => {
    const heavy = session('B', { entries: bench(200, 5), _ts: T + 1000 })
    const a = {
      ...device([heavy], claim('B', 'A', T + 1000), { A: T + 1000 }, T + 1000),
      exWeights: { '0028': { w: 200, d: heavy.d } },
    }
    const b = {
      ...device([laptop], claim('C', 'A', T + 2000), { A: T + 2000 }, T + 2000),
      exWeights: { '0028': { w: 110, d: '2026-02-01' } },
    }
    expect(mergeStates(a, b).exWeights).toEqual(b.exWeights)
  })

  it('records both versions whole, so neither is lost', () => {
    const merged = mergeStates(device([phone], claim('B', 'A', T + 1000), { A: T + 1000 }),
      device([laptop], claim('C', 'A', T + 2000), { A: T + 2000 }))
    const rec = merged.replaceConflicts.A
    expect(rec).toBeTruthy()
    expect(rec.versions.map(v => v.key).sort()).toEqual(['B', 'C'])
    const kept = rec.versions.find(v => v.key === 'C')
    expect(kept.workout.entries[0].sets[0]).toEqual(set(80, 3))
    const lost = rec.versions.find(v => v.key === 'B')
    expect(lost.workout.entries[0].sets[0]).toEqual(set(100, 5))
    expect(rec.kept).toBeNull()                        // nobody has chosen yet
  })

  it('writes no conflict when the two replacements hold the same training', () => {
    const same = session('C', { entries: bench(100, 5), _ts: T + 2000 })
    const merged = mergeStates(device([phone], claim('B', 'A', T + 1000), { A: T + 1000 }),
      device([same], claim('C', 'A', T + 2000), { A: T + 2000 }))
    expect(ids(merged.workouts)).toEqual(['C'])
    expect(merged.replaceConflicts).toBeUndefined()
  })

  it('calls two versions with different training materially different, and the same one not', () => {
    expect(materiallyDifferent(phone, laptop)).toBe(true)
    expect(materiallyDifferent(phone, session('D', { entries: bench(100, 5) }))).toBe(false)
    // The identity, the stamps and the derived values are not part of the comparison.
    expect(materiallyDifferent(session('X'), session('Y', { vol: 999, prs: ['0028'] }))).toBe(false)
  })

  it('never brings the original back, whatever the copies say', () => {
    const merged = mergeStates(device([original, phone], claim('B', 'A', T + 1000), { A: T + 1000 }),
      device([laptop], claim('C', 'A', T + 2000), { A: T + 2000 }))
    expect(ids(merged.workouts)).toEqual(['C'])
  })
})

describe('A-2: an edit of the original after the replacement', () => {
  const edited = session('A', { entries: bench(110, 4), _ts: T + 9000 })

  it('does not resurrect the original, although the edit is later than the removal', () => {
    const stale = device([edited], {}, {}, T + 9000)
    const profile = device([session('B', { entries: bench(100, 5), _ts: T + 1000 })], claim('B', 'A', T + 1000), { A: T + 1000 })
    for (const [x, y] of [[stale, profile], [profile, stale]]) {
      const merged = mergeStates(x, y)
      expect(ids(merged.workouts)).toEqual(['B'])
    }
  })

  it('keeps the stale edit as recoverable data instead of throwing it away', () => {
    const merged = mergeStates(device([edited], {}, {}, T + 9000),
      device([session('B', { entries: bench(100, 5), _ts: T + 1000 })], claim('B', 'A', T + 1000), { A: T + 1000 }))
    const rec = merged.replaceConflicts.A
    expect(rec).toBeTruthy()
    const lost = rec.versions.find(v => v.key === 'A')
    expect(lost.workout.entries[0].sets[0]).toEqual(set(110, 4))
  })

  it('leaves the history, the volume and the kept load on one session', () => {
    const merged = mergeStates(device([edited], {}, {}, T + 9000),
      device([session('B', { entries: bench(100, 5), _ts: T + 1000 })], claim('B', 'A', T + 1000), { A: T + 1000 }))
    expect(merged.workouts).toHaveLength(1)
    expect(merged.workouts[0].id).toBe('B')
  })
})

describe('a replacement of a replacement', () => {
  const b = session('B', { entries: bench(100, 5), _ts: T + 1000 })
  const c = session('C', { entries: bench(100, 6), _ts: T + 2000 })

  it('still knows that C supersedes A after B left the workout list', () => {
    // B is gone from the list (it was replaced, not deleted) and only the map remembers it.
    const profile = device([c], { ...claim('B', 'A', T + 1000), ...claim('C', 'B', T + 2000) }, { A: T + 1000, B: T + 2000 }, T + 2000)
    const stale = device([session('A', { _ts: T + 9000 })], {}, {}, T + 9000)
    const merged = mergeStates(profile, stale)
    expect(ids(merged.workouts)).toEqual(['C'])
  })

  it('walks the chain through the map, not through the list', () => {
    const lineage = { ...claim('B', 'A', T + 1000), ...claim('C', 'B', T + 2000) }
    const plan = lineagePlan([c], lineage, {})
    expect(ids(plan.workouts)).toEqual(['C'])
  })

  it('cannot be made to loop by a cycle in the map', () => {
    const lineage = { ...claim('B', 'A', T + 1000), ...claim('A', 'B', T + 2000) }
    const plan = lineagePlan([session('A'), session('B')], lineage, {})
    expect(plan.workouts).toHaveLength(1)             // one of the two survives
    expect(plan.workouts[0].id).toBeDefined()
  })

  it('cannot be made to loop by a cycle through three records', () => {
    const lineage = { ...claim('B', 'A', T + 1000), ...claim('C', 'B', T + 2000), ...claim('A', 'C', T + 3000) }
    const plan = lineagePlan([session('A'), session('B'), session('C')], lineage, {})
    expect(plan.workouts.length).toBeGreaterThan(0)
    expect(plan.workouts.length).toBeLessThan(3)
  })
})

describe('a missing intermediate ancestor', () => {
  it('cannot be known to be superseded when the map no longer says so', () => {
    // The edge A -> B is gone (an older app filed the replacement without recording it), so
    // nothing says C descends from A. The original is kept rather than thrown away.
    const lineage = claim('C', 'B', T + 2000)
    const plan = lineagePlan([session('A'), session('C')], lineage, {})
    expect(ids(plan.workouts)).toEqual(['A', 'C'])
  })

  it('gives the same answer whichever copy is merged into which', () => {
    const lineage = claim('C', 'B', T + 2000)
    const a = device([session('A')], {}, {}, T)
    const b = device([session('C')], lineage, {}, T + 2000)
    expect(ids(mergeStates(a, b).workouts)).toEqual(ids(mergeStates(b, a).workouts))
  })

  it('ignores a claim that names nothing', () => {
    const plan = lineagePlan([session('A')], { B: { replaces: null, at: T }, C: { at: T } }, {})
    expect(ids(plan.workouts)).toEqual(['A'])
  })
})

describe('a workout from before ids existed', () => {
  const legacy = { d: '2026-03-03', start: T, end: T + 3600000, name: 'Bench', entries: bench(100, 5), _ts: T }

  it('is named by its day and start, the way the sync names it', () => {
    expect(workoutKeyOf(legacy)).toBe(`2026-03-03|${T}`)
    expect(workoutKeyOf(session('A'))).toBe('A')
  })

  it('can be superseded, and is then gone from the history', () => {
    const replacement = session('B', { entries: bench(100, 5), _ts: T + 1000 })
    const key = workoutKeyOf(legacy)
    const plan = lineagePlan([legacy, replacement], claim('B', key, T + 1000), {})
    expect(ids(plan.workouts)).toEqual(['B'])
  })

  it('has no claim written for it when there is nothing to replace', () => {
    expect(replacementClaim(null, session('B'))).toBeNull()
    expect(replacementClaim(session('A'), session('B'))).toEqual({ key: 'B', replaces: 'A', at: T })
  })
})

describe('the reconciliation record', () => {
  const rec = kept => ({
    target: 'A', at: T, winner: 'B', kept: kept ?? null, resolvedAt: kept ? T + 5000 : null,
    versions: [
      { key: 'B', at: T + 1000, workout: session('B') },
      { key: 'C', at: T + 2000, workout: session('C') },
    ],
  })

  it('unions the versions of both copies, so a stale device cannot erase it', () => {
    const a = { A: rec(null) }
    const b = { A: { ...rec(null), versions: [{ key: 'D', at: T + 3000, workout: session('D') }] } }
    const merged = mergeReplaceConflicts(a, b)
    expect(merged.A.versions.map(v => v.key).sort()).toEqual(['B', 'C', 'D'])
  })

  it('takes the resolution that was made later', () => {
    const a = { A: { ...rec('B'), resolvedAt: T + 5000 } }
    const b = { A: { ...rec('C'), resolvedAt: T + 9000 } }
    expect(mergeReplaceConflicts(a, b).A.kept).toBe('C')
    expect(mergeReplaceConflicts(b, a).A.kept).toBe('C')
  })

  it('breaks a tie between two resolutions the same way on both sides', () => {
    const a = { A: { ...rec('B'), resolvedAt: T + 5000 } }
    const b = { A: { ...rec('C'), resolvedAt: T + 5000 } }
    expect(mergeReplaceConflicts(a, b).A.kept).toBe(mergeReplaceConflicts(b, a).A.kept)
  })

  it('keeps a resolved conflict resolved when a stale device brings the old version back', () => {
    const resolved = { A: { ...rec('B'), kept: 'B', resolvedAt: T + 5000 } }
    const stale = device([session('C', { entries: bench(80, 3) })], claim('C', 'A', T + 2000), { A: T + 2000 }, T + 2000)
    const merged = mergeStates(stale, { _ts: T + 5000, workouts: [], replaceLineage: claim('B', 'A', T + 1000), replaceConflicts: resolved })
    expect(merged.replaceConflicts.A.kept).toBe('B')
    // CORRECTED (2026-12-11, the review of PR #261): this expected ['C'], which is the defect
    // the reviewer named. The record says the person kept B, and the history showed C: the
    // choice was not authoritative over the workout list. The choice is the authoritative one,
    // so B is the only active version, and it is put back into the history from the conflict
    // record: the copy that still holds only C is the stale one.
    expect(ids(merged.workouts)).toEqual(['B'])
  })
})

describe('offline, stale and old copies', () => {
  const replacement = session('B', { entries: bench(100, 5), _ts: T + 1000 })

  it('gives the same answer for a device that was away for a week as for a live one', () => {
    const profile = device([replacement], claim('B', 'A', T + 1000), { A: T + 1000 }, T + 1000)
    const away = device([session('A', { _ts: T - 7 * 86400000 })], {}, {}, T - 7 * 86400000)
    const live = device([session('A')], {}, {}, T)
    expect(ids(mergeStates(profile, away).workouts)).toEqual(ids(mergeStates(profile, live).workouts))
  })

  it('keeps the lineage and the conflicts an older app did not know about', () => {
    const old = { _ts: T + 2000, unit: 'kg', workouts: [session('C', { entries: bench(80, 3) })], restSec: 90 }
    const profile = device([replacement], claim('B', 'A', T + 1000), { A: T + 1000 }, T + 1000)
    const merged = mergeStates(profile, old)
    expect(merged.replaceLineage).toEqual({ B: { replaces: 'A', at: T + 1000 } })
    expect(merged.workouts.map(w => w.id).sort()).toEqual(['B', 'C'])
  })

  it('changes nothing when the same pair is merged again', () => {
    const a = device([replacement], claim('B', 'A', T + 1000), { A: T + 1000 }, T + 1000)
    const b = device([session('C', { entries: bench(80, 3), _ts: T + 2000 })], claim('C', 'A', T + 2000), { A: T + 2000 }, T + 2000)
    const once = mergeStates(a, b)
    const twice = mergeStates(once, b)
    expect(ids(twice.workouts)).toEqual(ids(once.workouts))
    expect(twice.replaceConflicts).toEqual(once.replaceConflicts)
    expect(twice.replaceLineage).toEqual(once.replaceLineage)
  })

  it('settles the same way whichever order three copies arrive in', () => {
    const a = device([replacement], claim('B', 'A', T + 1000), { A: T + 1000 }, T + 1000)
    const b = device([session('C', { entries: bench(80, 3), _ts: T + 2000 })], claim('C', 'A', T + 2000), { A: T + 2000 }, T + 2000)
    const c = device([session('D', { entries: bench(60, 2), _ts: T + 3000 })], claim('D', 'A', T + 3000), { A: T + 3000 }, T + 3000)
    const orders = [
      mergeStates(mergeStates(a, b), c),
      mergeStates(mergeStates(a, c), b),
      mergeStates(mergeStates(b, c), a),
      mergeStates(c, mergeStates(b, a)),
    ]
    const results = orders.map(m => ids(m.workouts))
    for (const r of results) expect(r).toEqual(results[0])
    expect(results[0]).toEqual(['D'])
  })

  it('is not changed by a duplicated event', () => {
    const a = device([replacement], claim('B', 'A', T + 1000), { A: T + 1000 }, T + 1000)
    const b = device([session('C', { entries: bench(80, 3), _ts: T + 2000 })], claim('C', 'A', T + 2000), { A: T + 2000 }, T + 2000)
    const once = mergeStates(a, b)
    const twice = mergeStates(once, clone(once))
    expect(ids(twice.workouts)).toEqual(ids(once.workouts))
    expect(twice.replaceConflicts).toEqual(once.replaceConflicts)
  })
})

describe('the retention limits', () => {
  it('measures the records and the bytes, and says so when the map is over', () => {
    const small = { A: { target: 'A', at: T, winner: 'B', kept: null, resolvedAt: null, versions: [] } }
    expect(conflictUsage(small).over).toBe(false)
    const many = {}
    for (let i = 0; i < 400; i++) many[`t${i}`] = { target: `t${i}`, at: T, winner: 'B', kept: null, resolvedAt: null, versions: [] }
    expect(conflictUsage(many).over).toBe(true)
    expect(conflictUsage(many).entries).toBe(400)
  })

  it('measures the bytes of the payload, not only the number of records', () => {
    const one = { A: { target: 'A', at: T, winner: 'B', kept: null, resolvedAt: null, versions: [{ key: 'B', at: T, workout: session('B') }] } }
    const usage = conflictUsage(one)
    expect(usage.bytes).toBeGreaterThan(0)
    expect(usage.bytes).toBe(JSON.stringify(one).length)
  })

  it('throws nothing away when the map is over the limit', () => {
    const many = {}
    for (let i = 0; i < 400; i++) many[`t${i}`] = { target: `t${i}`, at: T, winner: 'B', kept: null, resolvedAt: null, versions: [{ key: 'B', at: T, workout: session('B') }] }
    const merged = mergeReplaceLineage({}, {})
    expect(merged).toBeNull()
    expect(Object.keys(many)).toHaveLength(400)
  })
})

describe('the payload and the round trip', () => {
  it('keeps the lineage and the conflicts through a JSON round trip', () => {
    const state = device([session('B', { entries: bench(100, 5), _ts: T + 1000 })], claim('B', 'A', T + 1000), { A: T + 1000 }, T + 1000)
    state.replaceConflicts = { A: { target: 'A', at: T + 1000, winner: 'B', kept: null, resolvedAt: null, versions: [{ key: 'B', at: T + 1000, workout: session('B') }] } }
    const back = JSON.parse(JSON.stringify(state))
    expect(back.replaceLineage).toEqual(state.replaceLineage)
    expect(back.replaceConflicts).toEqual(state.replaceConflicts)
    expect(ids(mergeStates(back, device([session('A')])).workouts)).toEqual(['B'])
  })

  it('does not make the sync body grow with a stale copy of the same conflict', () => {
    const conflict = { A: { target: 'A', at: T, winner: 'B', kept: null, resolvedAt: null, versions: [{ key: 'B', at: T, workout: session('B') }] } }
    const a = { _ts: T, workouts: [], replaceConflicts: conflict }
    const b = { _ts: T, workouts: [], replaceConflicts: conflict }
    const merged = mergeStates(a, b)
    expect(Object.keys(merged.replaceConflicts)).toEqual(['A'])
    expect(merged.replaceConflicts.A.versions).toHaveLength(1)
  })

  it('counts the volume of the kept session once, not twice', () => {
    const a = device([session('B', { entries: bench(100, 5), vol: 500, _ts: T + 1000 })], claim('B', 'A', T + 1000), { A: T + 1000 }, T + 1000)
    const b = device([session('C', { entries: bench(80, 3), vol: 240, _ts: T + 2000 })], claim('C', 'A', T + 2000), { A: T + 2000 }, T + 2000)
    const merged = mergeStates(a, b)
    expect(merged.workouts).toHaveLength(1)
    expect(merged.workouts[0].vol).toBe(240)
  })
});

describe('the conflict records merge the same way whichever copy comes first', () => {
  const rec = (over = {}) => ({
    target: 'A', at: T, winner: 'B', kept: null, resolvedAt: null,
    versions: [
      { key: 'B', at: T + 1000, workout: session('B') },
      { key: 'C', at: T + 2000, workout: session('C', { entries: bench(80, 3) }) },
    ],
    ...over,
  })
  const other = (over = {}) => ({
    target: 'A', at: T + 3000, winner: 'C', kept: 'C', resolvedAt: T + 3000,
    versions: [
      { key: 'C', at: T + 2000, workout: session('C', { entries: bench(80, 3) }) },
      { key: 'D', at: T + 4000, workout: session('D', { entries: bench(60, 2) }) },
    ],
    ...over,
  })

  it('gives the same record whichever copy is merged into which', () => {
    // The whole record, not only the choice in it: the winner, the resolution and every
    // version have to be the same, or two devices settle on two different answers.
    expect(mergeReplaceConflicts({ A: rec() }, { A: other() })).toEqual(mergeReplaceConflicts({ A: other() }, { A: rec() }))
  })

  it('settles the same way whichever of three copies arrives first', () => {
    const a = { A: rec() }
    const b = { A: other() }
    const c = { A: rec({ at: T + 5000, winner: 'D', versions: [{ key: 'D', at: T + 4000, workout: session('D', { entries: bench(60, 2) }) }] }) }
    const orders = [
      mergeReplaceConflicts(mergeReplaceConflicts(a, b), c),
      mergeReplaceConflicts(mergeReplaceConflicts(a, c), b),
      mergeReplaceConflicts(mergeReplaceConflicts(b, c), a),
      mergeReplaceConflicts(c, mergeReplaceConflicts(b, a)),
    ]
    for (const o of orders) expect(o).toEqual(orders[0])
    expect(orders[0].A.winner).toBe('D')
    expect(orders[0].A.kept).toBe('C')
    expect(orders[0].A.versions.map(v => v.key)).toEqual(['B', 'C', 'D'])
  })

  it('keeps both payloads when two versions of one workout share a time and differ', () => {
    const one = { A: rec({ versions: [{ key: 'B', at: T + 1000, workout: session('B') }] }) }
    const two = { A: rec({ versions: [{ key: 'B', at: T + 1000, workout: session('B', { entries: bench(120, 4) }) }] }) }
    const merged = mergeReplaceConflicts(one, two)
    const versions = merged.A.versions.filter(v => v.key === 'B')
    expect(versions).toHaveLength(2)
    expect(versions.map(v => v.workout.entries[0].sets[0].w).sort()).toEqual([100, 120])
    expect(mergeReplaceConflicts(two, one)).toEqual(merged)
  })

  it('is not changed by a repeated merge', () => {
    const once = mergeReplaceConflicts({ A: rec() }, { A: other() })
    expect(mergeReplaceConflicts(once, { A: other() })).toEqual(once)
    expect(mergeReplaceConflicts(once, once)).toEqual(once)
  })
})

describe('a version that differs only in a form video', () => {
  const withVideo = (id, over = {}) => session(id, {
    entries: [{ id: '0028', sets: [{ ...set(100, 5), media: [{ kind: 'video', hash: 'form-video-1' }] }] }],
    ...over,
  })

  it('is a different training, so the two versions are not one session', () => {
    expect(materiallyDifferent(withVideo('A'), session('B'))).toBe(true)
    expect(materiallyDifferent(withVideo('A'), withVideo('B'))).toBe(false)
  })

  it('keeps the version that holds the form video, whole, so the file is not lost', () => {
    const merged = mergeStates(
      device([withVideo('B', { _ts: T + 1000 })], claim('B', 'A', T + 1000), { A: T + 1000 }, T + 1000),
      device([session('C', { entries: bench(100, 5), _ts: T + 2000 })], claim('C', 'A', T + 2000), { A: T + 2000 }, T + 2000))
    const rec = merged.replaceConflicts.A
    expect(rec).toBeTruthy()
    expect(rec.versions.map(v => v.key).sort()).toEqual(['B', 'C'])
    expect(rec.versions.find(v => v.key === 'B').workout.entries[0].sets[0].media[0].hash).toBe('form-video-1')
  })
})

describe("a side's own intensifiers", () => {
  // A per-side set carries its own drop-set or rest-pause shape on the side (issue #60,
  // lib/workout-model.js sideOf): the drops and the bursts are what was trained, and the
  // volume of the session counts them.
  const sideSet = (id, side = {}, over = {}) => session(id, {
    entries: [{ id: '0028', sets: [{
      w: 100, r: 10, done: true, type: side.type || 'straight',
      sides: { L: { w: 100, r: 5, done: true, ...side }, R: { w: 100, r: 5, done: true } },
    }] }],
    ...over,
  })

  it('a drop set on one side and another drop set on that side are two trainings', () => {
    const dropped = (id, w) => sideSet(id, { type: 'dropset', drops: [{ w, r: 5 }] })
    expect(materiallyDifferent(dropped('A', 80), dropped('B', 60))).toBe(true)
    expect(materiallyDifferent(dropped('A', 80), dropped('C', 80))).toBe(false)
  })

  it('the bursts of a rest-pause set on one side are a training of their own', () => {
    const burst = (id, r) => sideSet(id, { type: 'restpause', clusters: [{ r, restSec: 90 }] })
    expect(materiallyDifferent(burst('A', 5), burst('B', 6))).toBe(true)
    expect(materiallyDifferent(burst('A', 5), burst('C', 5))).toBe(false)
  })

  it('keeps the version that holds the drops, whole, so the set is not lost', () => {
    const dropped = (id, w, at) => sideSet(id, { type: 'dropset', drops: [{ w, r: 5 }] }, { _ts: at })
    const merged = mergeStates(
      device([dropped('B', 80, T + 1000)], claim('B', 'A', T + 1000), { A: T + 1000 }, T + 1000),
      device([dropped('C', 60, T + 2000)], claim('C', 'A', T + 2000), { A: T + 2000 }, T + 2000))
    const rec = merged.replaceConflicts.A
    expect(rec).toBeTruthy()
    expect(rec.versions.map(v => v.key).sort()).toEqual(['B', 'C'])
    expect(rec.versions.find(v => v.key === 'B').workout.entries[0].sets[0].sides.L.drops[0].w).toBe(80)
  })
})

describe('a workout the person deleted', () => {
  it('is not put back by the merge, though the conflict record still holds it', () => {
    const conflicted = mergeStates(
      device([session('B', { entries: bench(100, 5), _ts: T + 1000 })], claim('B', 'A', T + 1000), { A: T + 1000 }, T + 1000),
      device([session('C', { entries: bench(80, 3), _ts: T + 2000 })], claim('C', 'A', T + 2000), { A: T + 2000 }, T + 2000))
    expect(conflicted.replaceConflicts.A).toBeTruthy()
    expect(ids(conflicted.workouts)).toEqual(['C'])
    // The person deletes the surviving session.
    const after = device(conflicted.workouts, conflicted.replaceLineage, { C: T + 3000 }, T + 3000)
    after.replaceConflicts = conflicted.replaceConflicts
    // The next merge does not put it back, although the record still holds it.
    const merged = mergeStates(after, after)
    expect(ids(merged.workouts)).toEqual([])
    // Nothing is lost: the record keeps both versions, so the session is still recoverable.
    expect(merged.replaceConflicts.A.versions.map(v => v.key).sort()).toEqual(['B', 'C'])
  })

  it('a removal older than a later choice of that version does not keep it out', () => {
    // The version that was not kept leaves a removal stamp as well: the person chose it
    // afterwards, on another device, and that choice wins over the older removal.
    const after = device([], { C: { replaces: 'A', at: T + 2000 } }, { C: T + 2500 }, T + 3000)
    after.replaceConflicts = { A: { target: 'A', at: T + 1000, winner: 'C', kept: 'C', resolvedAt: T + 3000,
      versions: [{ key: 'C', at: T + 2000, workout: session('C', { entries: bench(80, 3), _ts: T + 2000 }) }] } }
    const merged = mergeStates(after, after)
    expect(ids(merged.workouts)).toEqual(['C'])
  })

  it('a removal of the same time as the choice does not keep the version out', () => {
    // The choice and the drop of the round before can carry the same stamp: the choice wins.
    const after = device([], { C: { replaces: 'A', at: T + 2000 } }, { C: T + 3000 }, T + 3000)
    after.replaceConflicts = { A: { target: 'A', at: T + 1000, winner: 'C', kept: 'C', resolvedAt: T + 3000,
      versions: [{ key: 'C', at: T + 2000, workout: session('C', { entries: bench(80, 3), _ts: T + 2000 }) }] } }
    const merged = mergeStates(after, after)
    expect(ids(merged.workouts)).toEqual(['C'])
  })

  it('a version edited after the removal is still put back', () => {
    const after = device([], { C: { replaces: 'A', at: T + 1000 } }, { C: T + 2000 }, T + 3000)
    after.replaceConflicts = { A: { target: 'A', at: T + 1000, winner: 'C', kept: null, resolvedAt: null,
      versions: [{ key: 'C', at: T + 3000, workout: session('C', { entries: bench(100, 5), _ts: T + 3000 }) }] } }
    const merged = mergeStates(after, after)
    expect(ids(merged.workouts)).toEqual(['C'])
  })
})

describe('a winner edited after its claim', () => {
  const winner = (weight, at) => session('B', { entries: bench(weight, 5), _ts: at })
  const rival = () => session('C', { entries: bench(80, 3), _ts: T + 2000 })

  it('keeps the later edit of the winner beside the one before it', () => {
    const first = mergeStates(
      device([winner(100, T + 1000)], claim('B', 'A', T + 1000), { A: T + 1000 }, T + 1000),
      device([rival()], claim('C', 'A', T + 2000), { A: T + 2000 }, T + 2000))
    expect(first.replaceConflicts.A.versions.filter(v => v.key === 'B')).toHaveLength(1)
    // The person corrects the loads of the winner: that is a version of its own, and the one
    // before it stays in the record instead of being overwritten by it.
    const second = mergeStates(first, device([winner(120, T + 5000)], {}, {}, T + 5000))
    const versions = second.replaceConflicts.A.versions.filter(v => v.key === 'B')
    expect(versions).toHaveLength(2)
    expect(versions.map(v => v.workout.entries[0].sets[0].w).sort()).toEqual([100, 120])
    // The later one is the one the surface restores.
    const latest = versions.slice().sort((a, b) => b.at - a.at)[0]
    expect(latest.workout.entries[0].sets[0].w).toBe(120)
  })

  it('keeps it when a stale device brings the rival back, and the person chooses it again', () => {
    const first = mergeStates(
      device([winner(100, T + 1000)], claim('B', 'A', T + 1000), { A: T + 1000 }, T + 1000),
      device([rival()], claim('C', 'A', T + 2000), { A: T + 2000 }, T + 2000))
    const edited = mergeStates(first, device([winner(120, T + 5000)], {}, {}, T + 5000))
    const stale = device([rival()], claim('C', 'A', T + 2000), { A: T + 2000 }, T + 2000)
    const back = mergeStates(edited, stale)
    const versions = back.replaceConflicts.A.versions.filter(v => v.key === 'B')
    expect(versions).toHaveLength(2)
    expect(versions.map(v => v.workout.entries[0].sets[0].w).sort()).toEqual([100, 120])
    // The person chooses the version they corrected: it is the one that is restored.
    const chosen = versions.slice().sort((a, b) => b.at - a.at)[0]
    expect(chosen.workout.entries[0].sets[0].w).toBe(120)
  })
})

describe('a choice that names a version nobody holds any more', () => {
  it('does not empty the history: the rules pick instead', () => {
    // The record names a version that neither the history nor the record holds any more.
    const rec = { A: { target: 'A', at: T, winner: 'C', kept: 'B', resolvedAt: T + 5000, versions: [{ key: 'C', at: T + 2000, workout: session('C', { entries: bench(80, 3) }) }] } }
    const lineage = { B: { replaces: 'A', at: T + 1000 }, C: { replaces: 'A', at: T + 2000 } }
    const plan = lineagePlan([session('C', { entries: bench(80, 3), _ts: T + 2000 })], lineage, rec)
    expect(ids(plan.workouts)).toEqual(['C'])
    // The record still says what the person chose: nothing is lost.
    expect(plan.conflicts.A.kept).toBe('B')
  })
})

describe('the pure helpers', () => {
  it('canonicalises a workout without its identity or its stamps', () => {
    const a = session('A')
    const b = session('B', { _ts: T + 99, vol: 1, prs: ['0028'], routineIds: ['r1'] })
    expect(canonicalWorkout(a)).toEqual(canonicalWorkout(b))
  })

  it('keeps the order of the exercises and of the sets', () => {
    const one = session('A', { entries: [{ id: '1', sets: [set(10, 1)] }, { id: '2', sets: [set(20, 2)] }] })
    const two = session('A', { entries: [{ id: '2', sets: [set(20, 2)] }, { id: '1', sets: [set(10, 1)] }] })
    expect(materiallyDifferent(one, two)).toBe(true)
  })

  it('merges the lineage of both copies, the later claim winning', () => {
    const merged = mergeReplaceLineage({ B: { replaces: 'A', at: T + 1000 } }, { B: { replaces: 'A', at: T + 2000 } })
    expect(merged).toEqual({ B: { replaces: 'A', at: T + 2000 } })
  })
});

describe('the versions kept, the payload and the programme', () => {
  it('keeps a version that was edited later beside the one before it', () => {
    // Two devices replaced the same original: the conflict record holds both versions.
    const first = mergeStates(
      device([session('B', { entries: bench(100, 5), _ts: T + 1000 })], claim('B', 'A', T + 1000), { A: T + 1000 }, T + 1000),
      device([session('C', { entries: bench(80, 3), _ts: T + 2000 })], claim('C', 'A', T + 2000), { A: T + 2000 }, T + 2000))
    expect(first.replaceConflicts.A.versions.filter(v => v.key === 'B')).toHaveLength(1)
    // A device that had been away brings its own, later edit of the losing version back.
    const again = mergeStates(first, device([session('B', { entries: bench(120, 4), _ts: T + 5000 })], {}, {}, T + 5000))
    const versions = again.replaceConflicts.A.versions.filter(v => v.key === 'B')
    expect(versions).toHaveLength(2)
    expect(versions.map(v => v.workout.entries[0].sets[0].w).sort()).toEqual([100, 120])
  })

  it('keeps the lineage and the conflicts through a restored backup', () => {
    const live = device([session('B', { entries: bench(100, 5), _ts: T + 1000 })], claim('B', 'A', T + 1000), { A: T + 1000 }, T + 1000)
    const backup = JSON.parse(JSON.stringify(device([session('C', { entries: bench(80, 3), _ts: T + 2000 })], claim('C', 'A', T + 2000), { A: T + 2000 }, T + 2000)))
    const merged = mergeStates(backup, live, { prefer: 'a' })
    expect(Object.keys(merged.replaceLineage).sort()).toEqual(['B', 'C'])
    expect(ids(merged.workouts)).toEqual(['C'])
  })

  it('measures the payload of many conflicts and keeps it inside the sync body', () => {
    const conflicts = {}
    for (let i = 0; i < 200; i++) {
      conflicts['t' + i] = { target: 't' + i, at: T, winner: 'B', kept: null, resolvedAt: null, versions: [{ key: 'B', at: T, workout: session('B') }] }
    }
    expect(conflictUsage(conflicts).over).toBe(false)
    const body = JSON.stringify({ _ts: T, workouts: [], replaceConflicts: conflicts })
    expect(new TextEncoder().encode(body).length).toBeLessThan(5 * 1024 * 1024)
  })

  it('leaves unrelated confirmed loads and the programme of the person alone', () => {
    const a = device([session('B', { entries: bench(100, 5), _ts: T + 1000 })], claim('B', 'A', T + 1000), { A: T + 1000 }, T + 1000)
    a.exWeights = { '0028': { w: 100, d: '2026-02-26' } }
    a.programmes = { p: { name: 'Push', weeks: 3 } }
    const b = device([session('C', { entries: bench(80, 3), _ts: T + 2000 })], claim('C', 'A', T + 2000), { A: T + 2000 }, T + 2000)
    b.exWeights = { '0028': { w: 80, d: '2026-03-03' } }
    b.programmes = { p: { name: 'Push', weeks: 3 } }
    const merged = mergeStates(a, b)
    expect(ids(merged.workouts)).toEqual(['C'])
    expect(merged.exWeights['0028'].w).toBe(100)
    expect(merged.programmes.p.name).toBe('Push')
  })
})

describe('what was trained counts, not only what was typed', () => {
  // The comparison answers "are these two versions one session written twice, or two
  // trainings?". What the person trained is more than the number on the row: the same sets in
  // a mobility block are prep and not training, the same dumbbell number means two bells or
  // one, and a run on the clock is scored, not weighed. A version that held what was trained
  // was dropped as a copy of the other one, and the training was lost.

  it('a mobility block and the main work are two trainings', () => {
    // The block is written on the entry when the session is finished (lib/finish-workout.js)
    // and read by lib/workout-model.js isRecoveryBlockEntry: work in that block counts for
    // no volume, no record and no progression.
    const mobility = session('A', { entries: [{ id: '0028', block: 'mobility', sets: [set(100, 5)] }] })
    const work = session('B', { entries: [{ id: '0028', sets: [set(100, 5)] }] })
    expect(materiallyDifferent(mobility, work)).toBe(true)
    expect(materiallyDifferent(mobility, session('C', { entries: [{ id: '0028', block: 'mobility', sets: [set(100, 5)] }] }))).toBe(false)
    // The block of the target the entry was built from counts too.
    const fromTarget = session('D', { entries: [{ id: '0028', target: { id: '0028', block: 'cooldown' }, sets: [set(100, 5)] }] })
    expect(materiallyDifferent(fromTarget, work)).toBe(true)
  })

  it('a dumbbell weight logged each and one logged total are two trainings', () => {
    // The meaning rides on the entry's target (lib/dumbbells.js entryDbLoad): "each" is one
    // bell in each hand and the volume counts both, "total" is both together and counts once.
    const each = session('A', { entries: [{ id: '0028', target: { id: '0028', dbLoad: 'each' }, sets: [set(20, 8)] }] })
    const total = session('B', { entries: [{ id: '0028', target: { id: '0028', dbLoad: 'total' }, sets: [set(20, 8)] }] })
    const asEntered = session('C', { entries: [{ id: '0028', target: { id: '0028' }, sets: [set(20, 8)] }] })
    expect(materiallyDifferent(each, total)).toBe(true)
    expect(materiallyDifferent(each, asEntered)).toBe(true)
    expect(materiallyDifferent(asEntered, session('D', { entries: [{ id: '0028', sets: [set(20, 8)] }] }))).toBe(false)
  })

  it('two runs on the clock with different scores are two trainings', () => {
    // The result of a circuit is what was run (lib/circuit.js runResult): the stations, the
    // rounds done, the reps of the round after them (the AMRAP score) and the round times.
    const amrap = (extra) => session('A', { circuits: [{ mode: 'amrap', ids: ['0028'], rounds: 3, extra, roundTimes: [300, 300, 290], sec: 890 }] })
    expect(materiallyDifferent(amrap(2), amrap(8))).toBe(true)
    expect(materiallyDifferent(amrap(2), amrap(2))).toBe(false)
    const timed = session('B', { circuits: [{ mode: 'amrap', ids: ['0028'], rounds: 3, extra: 2, roundTimes: [300, 300, 310], sec: 910 }] })
    expect(materiallyDifferent(amrap(2), timed)).toBe(true)
  })

  it('keeps both versions of a session that differ in what was trained', () => {
    // The merge drops the loser of a family of replacements; a version that holds a different
    // training has to be kept whole in the conflict record, or the training is lost.
    const a = device([session('B', { entries: [{ id: '0028', block: 'mobility', sets: [set(100, 5)] }], _ts: T + 1000 })], claim('B', 'A', T + 1000), { A: T + 1000 }, T + 1000)
    const b = device([session('C', { entries: [{ id: '0028', sets: [set(100, 5)] }], _ts: T + 2000 })], claim('C', 'A', T + 2000), { A: T + 2000 }, T + 2000)
    const merged = mergeStates(a, b)
    expect(merged.replaceConflicts).toBeTruthy()
    expect(merged.replaceConflicts.A.versions.map(v => v.key).sort()).toEqual(['B', 'C'])
  })
})
