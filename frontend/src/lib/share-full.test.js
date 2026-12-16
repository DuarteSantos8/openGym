// "Full workout" on the share sheet (#1698): every finished set, grouped and labelled the way the
// detail sheet shows them, and the long layout that grows with the workout and stops at a cap.
import { describe, expect, it } from 'vitest'
import { fullWorkoutSets, fullExerciseCount } from './share-full.ts'
import { layoutShareCard, shownElements, shareCardModel, FULL_MAX_HEIGHT, FULL_MIN_HEIGHT } from './share-card.js'

const S = (w, r, extra = {}) => ({ w, r, done: true, ...extra })
const names = { a: 'Bench press', b: 'Cable row', c: 'Pull-up', d: 'Plank', e: 'Treadmill', f: 'Lunge' }
const nameOf = e => names[e.id] || e.id
const plain = s => String(s).replace(/[⁦-⁩‎‏]/g, '')
const workout = (over = {}) => ({
  id: 'w', d: '2026-12-03', start: 0, end: 65 * 60000, name: 'Push Day', prs: ['a'],
  entries: [
    { id: 'a', target: { mode: 'reps' }, sets: [S(40, 10, { phase: 'warmup' }), S(60, 10), S(80, 8), S(90, 8, { done: false })] },
    { id: 'b', sg: 'g1', target: { mode: 'reps' }, sets: [S(70, 10)] },
    { id: 'c', sg: 'g1', target: { mode: 'reps', bodyweight: true }, sets: [S(0, 12), S(10, 6)] },
    { id: 'd', target: { mode: 'time' }, sets: [{ sec: 45, done: true }, { sec: 75, done: true }] },
    { id: 'e', target: { mode: 'cardio' }, sets: [{ min: 20, speed: 8, done: true }] },
  ],
  ...over,
})
const texts = sets => sets.map(s => plain(s.text))

describe('fullWorkoutSets', () => {
  it('lists every finished work set, numbered, weight with its unit', () => {
    const g = fullWorkoutSets(workout(), { unit: 'kg', nameOf })
    const bench = g[0].exercises[0]
    expect(bench).toMatchObject({ id: 'a', name: 'Bench Press', pr: true })
    expect(bench.sets.map(s => s.n)).toEqual([1, 2])
    expect(texts(bench.sets)).toEqual(['60 kg × 10', '80 kg × 8'])
  })

  it('writes holds in seconds and cardio as time and speed', () => {
    const g = fullWorkoutSets(workout(), { unit: 'kg', nameOf, speedUnit: 'kmh' })
    const plank = g.find(x => x.exercises[0].id === 'd').exercises[0]
    expect(texts(plank.sets)).toEqual(['0:45', '1:15'])
    const run = g.find(x => x.exercises[0].id === 'e').exercises[0]
    expect(texts(run.sets)[0]).toMatch(/^20 min @ 8/)
    expect(texts(fullWorkoutSets(workout(), { unit: 'kg', nameOf, speedUnit: 'mph' }).at(-1).exercises[0].sets)[0]).toMatch(/mph/)
  })

  it('keeps a superset together and reads added weight on a body-weight lift', () => {
    const g = fullWorkoutSets(workout(), { unit: 'lb', nameOf })
    expect(g.map(x => [x.superset, x.exercises.map(e => e.id)])).toEqual([[false, ['a']], [true, ['b', 'c']], [false, ['d']], [false, ['e']]])
    expect(texts(g[1].exercises[1].sets)).toEqual(['12', '+10 lb × 6'])
    expect(fullExerciseCount(g)).toBe(5)
  })

  it('a superset whose partner was skipped reads as a plain exercise', () => {
    const w = workout()
    w.entries[2].sets.forEach(s => { s.done = false })
    const g = fullWorkoutSets(w, { unit: 'kg', nameOf })
    expect(g[1]).toMatchObject({ superset: false, exercises: [{ id: 'b' }] })
  })

  it('writes a per-side set as L and R, a per-side hold with its side, and a drop-set with its drops', () => {
    const w = workout({
      entries: [
        { id: 'f', target: { mode: 'reps', side: true }, sets: [{ w: 20, r: 15, done: true, sides: { L: { w: 20, r: 8, done: true }, R: { w: 20, r: 7, done: true } } }] },
        { id: 'd', target: { mode: 'time', side: true }, sets: [{ sec: 30, side: 'L', done: true }, { sec: 30, side: 'R', done: true }] },
        { id: 'a', target: { mode: 'reps' }, sets: [S(100, 8, { type: 'dropset', drops: [{ w: 80, r: 6 }] })] },
      ],
    })
    const g = fullWorkoutSets(w, { unit: 'kg', nameOf })
    expect(texts(g[0].exercises[0].sets)[0]).toBe('L 20 kg × 8 · R 20 kg × 7')
    expect(texts(g[1].exercises[0].sets)).toEqual(['L 0:30', 'R 0:30'])
    expect(g[1].exercises[0].sets.map(s => s.n)).toEqual([1, 1])
    expect(texts(g[2].exercises[0].sets)[0]).toBe('100 kg × 8 ↘ 80 kg × 6')
  })

  it('leaves warm-ups out, or marks them without a number when asked', () => {
    expect(fullWorkoutSets(workout(), { unit: 'kg', nameOf })[0].exercises[0].sets.some(s => s.warmup)).toBe(false)
    const sets = fullWorkoutSets(workout(), { unit: 'kg', nameOf, warmups: true })[0].exercises[0].sets
    expect(sets.map(s => [s.n, s.warmup])).toEqual([[null, true], [1, false], [2, false]])
  })

  it('writes an exercise pinned to its own unit in that unit', () => {
    const state = { unit: 'kg', exUnit: { a: { unit: 'lb', _ts: 1 } } }
    const w = workout({ entries: [{ id: 'a', target: { mode: 'reps' }, sets: [S(20.4117, 5)] }] })
    expect(texts(fullWorkoutSets(w, { unit: 'kg', nameOf, state })[0].exercises[0].sets)).toEqual(['45 lb × 5'])
  })

  it('marks the sets that set a record', () => {
    const recordsOf = e => (e.id === 'a' ? [[], [], ['weight'], []] : [])
    const sets = fullWorkoutSets(workout(), { unit: 'kg', nameOf, recordsOf })[0].exercises[0].sets
    expect(sets.map(s => s.pr)).toEqual([false, true])
  })
})

// Half the font size per character, as the other card tests measure.
const measure = (text, weight, size) => String(text).length * size * 0.5
const layoutOf = (w, over = {}) => {
  const model = shareCardModel(w, { unit: 'kg', nameOf })
  return layoutShareCard(model, { template: 'full', show: shownElements(), measure, full: fullWorkoutSets(w, { unit: 'kg', nameOf }), ...over })
}
const itemTexts = l => l.items.filter(i => i.kind === 'text').map(i => plain(i.text))

describe('full layout', () => {
  it('has the title, the date, every set and the superset, and a trophy for the record', () => {
    const l = layoutOf(workout())
    const all = itemTexts(l)
    expect(all).toContain('Push Day')
    expect(all).toContain('60 kg × 10')
    expect(all).toContain('Superset')
    expect(all).toContain('1:15')
    expect(l.items.some(i => i.kind === 'trophy')).toBe(true)
    expect(l.items.some(i => i.kind === 'brand')).toBe(true)
    expect(l.more).toBe(0)
    expect(l.width).toBe(1080)
    expect(l.height).toBeGreaterThanOrEqual(FULL_MIN_HEIGHT)
  })

  it('grows with the workout', () => {
    const many = n => workout({ entries: Array.from({ length: n }, (_, i) => ({ id: 'x' + i, target: { mode: 'reps' }, sets: [S(50, 10), S(55, 8), S(60, 6)] })) })
    expect(layoutOf(many(8)).height).toBeGreaterThan(layoutOf(many(4)).height)
  })

  it('stops at the cap and says how many more', () => {
    const w = workout({ entries: Array.from({ length: 60 }, (_, i) => ({ id: 'x' + i, target: { mode: 'reps' }, sets: [S(50, 10), S(55, 8), S(60, 6), S(60, 6)] })) })
    const l = layoutOf(w)
    expect(l.height).toBeLessThanOrEqual(FULL_MAX_HEIGHT)
    expect(l.more).toBeGreaterThan(0)
    expect(itemTexts(l)).toContain(`and ${l.more} more`)
    // Nothing drawn past the bottom.
    expect(l.items.filter(i => i.kind === 'text').every(i => i.y <= l.height)).toBe(true)
  })

  it('counts the last sets of one exercise longer than the picture', () => {
    const w = workout({ entries: [{ id: 'a', target: { mode: 'reps' }, sets: Array.from({ length: 200 }, () => S(60, 5)) }] })
    const l = layoutOf(w)
    expect(l.height).toBeLessThanOrEqual(FULL_MAX_HEIGHT)
    const more = itemTexts(l).find(s => /^and \d+ more$/.test(s))
    expect(more).toBeTruthy()
    expect(l.sets + Number(more.match(/\d+/)[0])).toBe(200)
  })

  it('mirrors for right-to-left languages', () => {
    const l = layoutOf(workout(), { rtl: true })
    expect(l.rtl).toBe(true)
    const title = l.items.find(i => i.kind === 'text' && i.text === 'Push Day')
    expect(title.x).toBe(1080 - 96)
    const at = l.items.findIndex(i => i.kind === 'text' && plain(i.text) === '60 kg × 10')
    const set = l.items[at], num = l.items[at - 1]
    expect(num.text).toBe('1')
    expect(set.x).toBeLessThan(num.x)
  })
})
