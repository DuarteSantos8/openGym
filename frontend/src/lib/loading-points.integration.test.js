// @vitest-environment happy-dom
import { expect, it } from 'vitest'
import { applyAdapt, markAdaptStale } from './coach-adapt.js'
import { lighterChanges } from './daily-form.js'
import { reRoundOpenSets } from './gym-inventory.ts'
import { applyAdjust, applyWarmToggle, buildLiveActivity } from './live-activity.js'
import { adjustFor, withNumbers } from './live-adjust.js'
import { addWatchSet, ensureWatchSet, patchSetIn } from './watch-sync.ts'
import { loggerSet } from './widget-logger.js'

const exId = '0576'
const where = { wid: 'one', exId, entryIdx: 0, setIdx: 0 }
function session() {
  const row = { r: 8, w: 30, done: false, points: [{ id: 'a', label: 'Start', w: 20 }, { id: 'b', label: 'End', w: 10 }] }
  const entry = { id: exId, target: { mode: 'reps', bodyweight: false }, sets: [row] }
  const active = { id: 'one', d: '2026-12-30', entries: [entry] }
  return { unit: 'kg', active, workouts: [], loadKind: { [exId]: { kind: 'single' } }, plates: { kg: { 25: 1, _ts: 1 } } }
}

it('keeps derived totals intact when changing gym or reducing the load', () => {
  const s = session()
  const p = { kind: 'adapt', activeId: 'one', changes: [{ id: 'a', type: 'weight', entry: 0, exId, pct: -20 }] }
  expect(lighterChanges(s.active, 'load')).toEqual([])
  expect(markAdaptStale(s, p)[0].stale).toBe(true)
  expect(reRoundOpenSets(s)).toBe(0)
  s.active.entries[0].sets.push({ w: 50, r: 8, done: false })
  applyAdapt(s, p, ['a'])
  const [split, plain] = s.active.entries[0].sets
  expect(split.w).toBe(30)
  expect(plain.w).toBeLessThan(50)
})

it('allows rep edits but ignores stale weight controls on live and home widgets', () => {
  const s = session()
  const live = buildLiveActivity({ ...s, liveWidget: { buttons: { adjust: true } } }).state.cur
  expect(live.b).toContain('rUp')
  expect(live.b).not.toContain('wUp')
  expect(live.b).not.toContain('wDown')
  for (const controls of [adjustFor(s, s.active, 0, 0, ['w', 'r']), loggerSet(s, s.active, where)]) {
    expect(controls.w).toBeUndefined()
    expect(controls.r).toBeDefined()
  }
  expect(applyAdjust(s, 0, 0, 'w', 35)).toBe(false)
  expect(applyAdjust(s, 0, 0, 'r', 9)).toBe(true)
  expect(withNumbers(s.active.entries[0].sets[0], { w: 35, r: 10 })).toMatchObject({ w: 30, r: 10 })
})

it('applies delayed watch totals in order, never making a point negative', () => {
  const { active, ...s } = session()
  s.workouts.push(active)
  for (const [w, a, b] of [[35, 25, 10], [35, 25, 10], [5, 0, 5], [0, 0, 0]]) {
    expect(patchSetIn(s, where, { w, r: 7, done: true })).toBe(true)
    expect(active.entries[0].sets[0]).toMatchObject({ w, r: 7, points: [{ w: a }, { w: b }] })
  }
})

const renamed = [{ id: 'b', label: 'Middle' }, { id: 'c', label: 'New' }]

it('seeds new watch rows from the current layout without changing completed snapshots', () => {
  const s = session()
  const rows = s.active.entries[0].sets
  rows[0].done = true
  s.loadKind[exId].points = renamed
  expect(addWatchSet(s, { ...where, sid: 'from-watch', w: 25 })).toBe(true)
  expect(rows[1]).toMatchObject({ w: 25, points: [{ ...renamed[0], w: 25 }, { ...renamed[1], w: 0 }] })
  s.loadKind[exId].points = renamed.slice().reverse()
  expect(ensureWatchSet(s, { ...where, setIdx: 2 }, null)).toBe(true)
  expect(rows[2].points.map(p => p.id)).toEqual(['c', 'b'])
  expect(rows[0].points.map(p => p.label)).toEqual(['Start', 'End'])
})

it('promotes a scalar warm-up with its total and keeps an existing point snapshot', () => {
  const s = session()
  s.loadKind[exId].points = renamed
  const e = s.active.entries[0]
  e.sets.unshift({ phase: 'warmup', warmup: true, w: 15, r: 5, done: false })
  expect(applyWarmToggle(s, 0, 0)).toBe(true)
  expect(e.sets[0]).toMatchObject({ w: 15, points: [{ ...renamed[0], w: 15 }, { ...renamed[1], w: 0 }] })
  expect(applyWarmToggle(s, 0, 1)).toBe(true)
  expect(applyWarmToggle(s, 0, 0)).toBe(true)
  expect(e.sets[0].points.map(p => p.label)).toEqual(['Start', 'End'])
})
