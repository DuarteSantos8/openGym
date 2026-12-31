// @vitest-environment happy-dom
// Stats keeps what it worked out from the log between renders (1.4.9). A page left open must then
// read exactly like one opened fresh after every kind of change: a set, the plan, the settings,
// your own exercises, the language, the next day. And a tap on a range must not work it out again.
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

const calls = vi.hoisted(() => ({ volume: 0, streak: 0, currents: 0, effort: 0, heat: 0 }))
vi.mock('../lib/exercise-current.ts', async orig => { const m = await orig(); return { ...m, exerciseCurrents: (...a) => { calls.currents++; return m.exerciseCurrents(...a) } } })
vi.mock('../lib/streak.ts', async orig => { const m = await orig(); return { ...m, streakInfo: (...a) => { calls.streak++; return m.streakInfo(...a) } } })
vi.mock('../components/LineChart.jsx', () => ({ default: p => <pre>{JSON.stringify([p.unit, p.points, p.series])}</pre> }))
vi.mock('../components/Heatmap.jsx', async orig => { const m = await orig(); return { ...m, default: p => { calls.heat++; return m.default(p) } } })

import { DEF, useStore } from '../store/useStore.js'
import { useStatsPick } from '../lib/stats-pick.ts'
import { registerCustom } from '../lib/exercises.ts'
import { setLang } from '../lib/i18n.js'
import Stats from './Stats.jsx'

globalThis.IS_REACT_ACT_ENVIRONMENT = true
vi.setConfig({ testTimeout: 60000 })
const DAY = 86400000
const NOW = Date.parse('2026-12-16T12:00:00Z')   // a Wednesday
const day = t => new Date(t).toISOString().slice(0, 10)
const sets = (w, r, extra) => [0, 1, 2].map(i => ({ w, r: r - i, rir: 2, done: true, at: 0, ...extra }))
const W = (ago, w, more = []) => {
  const start = NOW - ago * DAY - 7200000
  return { id: 'w' + ago, name: 'Push', d: day(start), start, end: start + 3600000, prs: [], bw: 80,
    entries: [{ id: '0025', target: { id: '0025', sets: 3, reps: 8 }, sets: sets(w, 8) }, { id: '0294', target: { id: '0294', sets: 3, reps: 10, dbLoad: 'each' }, sets: sets(12, 10) }, ...more] }
}
const BIKE = { id: '2138', target: { id: '2138', sets: 1, min: 20, speed: 8 }, sets: [{ min: 20, speed: 16.09, done: true }] }
const base = () => ({ ...JSON.parse(JSON.stringify(DEF)), body: 'male', unit: 'kg', effort: 'rir', birthYear: 1995,
  bodyweight: [{ d: day(NOW - 40 * DAY), w: 82 }, { d: day(NOW - 5 * DAY), w: 80 }],
  routines: [{ id: 'push', name: 'Push', ex: [{ id: '0025', sets: 3, reps: 8 }] }], week: { 1: ['push'], 3: ['push'] },
  workouts: [W(30, 60), W(16, 65, [BIKE]), W(9, 70), W(2, 72.5)] })

const html = host => host.innerHTML.replace(/[_«:]r[0-9a-z_]+[_»:]|\bflr[0-9a-z]+/g, 'ID')
// Where they part, not 200 KB of page twice.
function same(live, fresh, what = '') {
  const a = html(live), b = html(fresh)
  let i = 0
  while (i < a.length && a[i] === b[i]) i++
  expect(a === b ? '' : what + ' open: ' + a.slice(Math.max(0, i - 80), i + 120) + '\nfresh: ' + b.slice(Math.max(0, i - 80), i + 120)).toBe('')
}
const open = []
// Out of season: in December Stats would start loading the theme's decorations, and one that
// arrives after the last test fails the whole run.
const offSeason = () => localStorage.setItem('og_season_clock', '2026-06-15')
function mount() {
  const host = document.body.appendChild(document.createElement('div')), root = createRoot(host)
  open.push(() => { act(() => root.unmount()); host.remove() })
  act(() => root.render(<MemoryRouter><Stats /></MemoryRouter>))
  return host
}
const update = fn => act(() => useStore.getState().update(fn))

// The body map's shapes come in their own chunk: here before the first page is compared.
beforeAll(async () => {
  offSeason()
  useStore.setState({ S: base(), user: null })
  const host = mount()
  for (let i = 0; i < 100 && !host.querySelector('.bm-m'); i++) await act(() => new Promise(r => setTimeout(r, 20)))
  open.pop()()
}, 60000)
beforeEach(async () => {
  offSeason()
  vi.useFakeTimers({ now: NOW, toFake: ['Date'] })
  await setLang('en')
  registerCustom([])
  useStatsPick.getState().reset()
  useStore.setState({ S: base(), user: null })
  for (const k in calls) calls[k] = 0
})
afterEach(() => { window.location.hash = ''; for (const end of open.splice(0)) end(); vi.useRealTimers() })

const CHANGES = {
  'a new workout': s => { s.workouts = [...s.workouts, W(0, 90)] },
  'a workout corrected': s => { s.workouts = s.workouts.map((w, i) => (i === 3 ? W(2, 100) : w)) },
  'a workout deleted': s => { s.workouts = s.workouts.slice(0, -1) },
  'a workout kept out of progression': s => { s.workouts = s.workouts.map((w, i) => (i === 3 ? { ...w, excludeFromProgression: true } : w)) },
  'the weekly plan': s => { s.week = { 1: ['push'], 2: ['push'], 3: ['push'], 5: ['push'] } },
  'a routine': s => { s.routines = [{ ...s.routines[0], ex: [{ id: '0025', sets: 9, reps: 8 }] }] },
  'the effort scale': s => { s.effort = 'rpe' },
  'the unit': s => { s.unit = 'lb' },
  "one exercise's unit": s => { s.exUnit = { '0025': { unit: 'lb', _ts: 1 } } },
  'how dumbbells are read': s => { s.dbLoad = { '0294': { mode: 'total', _ts: 1 } } },
  'a weigh-in': s => { s.bodyweight = [...s.bodyweight, { d: day(NOW), w: 95 }] },
  'the body': s => { s.body = 'female' },
  'the heatmap': s => { s.heatmapMetric = 'vol' },
  'the key lifts': s => { s.keyLifts = ['0294'] },
  'an exercise renamed': s => { s.exAliases = { '0025': ['My bench'] }; s.exShownName = { '0025': 'My bench' } },
  'the week starting on Sunday': s => { s.weekStart = 0 },
  'a card hidden': s => { s.layout = { stats: { hidden: ['activity'] } } },
}

describe('Stats left open reads like Stats opened fresh', () => {
  for (const [name, change] of Object.entries(CHANGES)) {
    it('after ' + name, () => {
      // The plan is on the Muscles card's Planned side, which this link opens it on.
      if (/plan$|routine$/.test(name)) window.location.hash = '#/stats?focus=weekly-volume'
      if (/dumbbells/.test(name)) useStatsPick.getState().pick({ id: '0294' })
      const live = mount(), before = html(live)
      update(change)
      same(live, mount())
      expect(html(live)).not.toBe(before)
    })
  }
  it('after your own exercise is renamed', () => {
    const own = n => [{ id: 'mine', n, bp: 'chest', tg: 'pectorals', eq: 'barbell' }]
    update(s => { s.customEx = own('Garage press'); registerCustom(s.customEx); s.workouts = [...s.workouts, W(1, 60, [{ id: 'mine', target: { sets: 3, reps: 8 }, sets: sets(200, 8) }])] })
    const live = mount()
    expect(live.textContent).toContain('Garage press')
    act(() => { registerCustom(own('Shed press')); useStore.getState().update(s => { s.customEx = own('Shed press') }) })
    expect(live.textContent).toContain('Shed press')
    same(live, mount())
  })
  it('after the language changes', async () => {
    const live = mount(), before = live.textContent
    await act(async () => { await setLang('de') })
    expect(live.textContent).not.toBe(before)
    same(live, mount())
  })
  it('on the next day, week and month', () => {
    const live = mount()
    for (const t of [NOW + DAY, NOW + 6 * DAY, NOW + 20 * DAY]) {
      vi.setSystemTime(t)
      const before = html(live)
      act(() => useStatsPick.getState().pick({ range: useStatsPick.getState().range === 0 ? 365 : 0 }))
      expect(html(live)).not.toBe(before)
      expect(live.textContent).toBe(mount().textContent)
    }
  })
  it('for every exercise and chart that can be picked', () => {
    const live = mount()
    for (const id of ['0294', '2138', '0025']) for (const metric of ['top', 'sets', 'e1rm', 'effort', 'bodyweight']) {
      act(() => useStatsPick.getState().pick({ id, metric }))
      same(live, mount(), id + ' ' + metric)
    }
  })
})

it('a tap on a range works nothing out again and leaves the other cards alone', () => {
  const live = mount(), was = { ...calls }
  expect(was).toMatchObject({ currents: 1, streak: 1 })
  act(() => useStatsPick.getState().pick({ range: 30 }))
  act(() => useStatsPick.getState().pick({ range: 90 }))
  expect(live.textContent).not.toBe('')
  expect(calls).toEqual(was)
})
