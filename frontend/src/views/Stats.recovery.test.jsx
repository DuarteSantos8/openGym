// @vitest-environment happy-dom
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { Window } from 'happy-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { EXIDX } from '../lib/exercises.ts'
import { MUSCLES, levelsOf } from '../lib/muscles.ts'
import { FATIGUE_STATES, STRENGTH_FLOOR, fatigueHalfLifeOf, FATIGUE_SETS_PER_UNIT, resolveSetRir } from '../lib/recovery.ts'
import { fatigueStateOf } from '../lib/recovery-view.js'
import Stats from './Stats.jsx'
import Modals from '../components/Modals.jsx'
import { bindUI } from '../components/ui.jsx'
import { useUI } from '../store/useUI.js'
import { useStore } from '../store/useStore.js'

const DAY = 86400000
const HOUR = 3600000
const BASE_NOW = Date.UTC(2026, 0, 22, 12)
const LEGACY_SNAPSHOT_ID = 'legacy-snapshot-only'

const mocks = vi.hoisted(() => ({
  maps: [],
  charts: [],
  mapMounts: 0,
  exerciseHistorySheet: vi.fn(),
  S: {
    unit: 'kg', body: 'male', effort: 'rir', targetW: null,
    bodyweight: [], routines: [], workouts: [],
  },
}))

// Passed through untouched; the spy only counts how often the Effort card reads a set.
vi.mock('../lib/recovery.ts', async importOriginal => {
  const actual = await importOriginal()
  return { ...actual, resolveSetRir: vi.fn(actual.resolveSetRir) }
})

// A small reactive store: the recovery sheet writes entries and reads them back.
vi.mock('../store/useStore.js', async () => {
  const { useSyncExternalStore } = await import('react')
  const listeners = new Set()
  const state = {
    get S() { return mocks.S },
    get user() { return mocks.user },
    update(fn) {
      const next = structuredClone(mocks.S)
      fn(next)
      mocks.S = next
      listeners.forEach(l => l())
    },
  }
  const useStore = selector => useSyncExternalStore(cb => { listeners.add(cb); return () => listeners.delete(cb) }, () => selector(state))
  useStore.getState = () => state
  return { useStore }
})
vi.mock('react-router-dom', () => ({ useNavigate: () => () => {} }))
vi.mock('../sheets.jsx', () => ({
  bwSheet: () => {}, goalSheet: () => {}, calendarSheet: () => {}, workoutDetailSheet: () => {},
  exerciseHistorySheet: mocks.exerciseHistorySheet,
  WorkoutRow: () => React.createElement('div'), bwDeltaColor: () => 'inherit', weighInsSheet: () => {},
  // The app's confirm dialog, reduced to its two buttons.
  confirmSheet: o => useUI.getState().openSheet(close => React.createElement('div', { 'data-confirm': o.title },
    React.createElement('button', { 'data-keep': true, onClick: () => { close(); o.onConfirm?.() } }, o.confirmText),
    React.createElement('button', { 'data-discard': true, onClick: () => { close(); o.onCancel?.() } }, o.cancelText)), { kind: 'center' }),
}))
vi.mock('../components/LineChart.jsx', () => ({ default: props => {
  mocks.charts.push(props)
  return React.createElement('div')
} }))
vi.mock('../components/Heatmap.jsx', () => ({ default: () => React.createElement('div') }))
vi.mock('../components/Icon.jsx', () => ({ default: props => React.createElement('span', props) }))
vi.mock('../components/BodyMap.jsx', () => ({
  default: props => {
    mocks.maps.push(props)
    React.useEffect(() => {
      mocks.mapMounts += 1
      return () => {}
    }, [])
    return React.createElement(
      'div',
      { 'data-body-map': true, 'data-selected-muscle': props.selected || '' },
      React.createElement('button', {
        'data-muscle': 'chest',
        onClick: () => props.onMuscle?.('chest'),
      }, 'Chest'),
    )
  },
  BodyMapLegend: () => React.createElement('div', { 'data-balance-legend': true }),
}))

bindUI(useUI)

let dom
let root
let container

function iso(timestamp) {
  return new Date(timestamp).toISOString().slice(0, 10)
}

function set(done, extra = {}) {
  return { done, w: 80, r: 8, unit: 'kg', ...extra }
}

function workout(id, start, entries) {
  return { id, d: iso(start), start, unit: 'kg', entries }
}

function entry(id, sets) {
  return { id, sets }
}

function lifecycleWorkouts(now = BASE_NOW) {
  // Six same-load sets on the chest score 6/8 of a full session, amplified by the
  // acute:chronic gain of a lone recent session ((6+4)/(1.5+4)). Position that
  // stimulus 30 seconds before its .5 crossing so the real interval update flips it.
  // (The 30-day-old balance session sits outside the 28-day chronic window.)
  const loneGain = (6 + 4) / (6 / 4 + 4)
  const fatigueEdge = now - (
    fatigueHalfLifeOf('chest') * Math.log2(6 / FATIGUE_SETS_PER_UNIT * loneGain / Math.LN2) - 30000
  )
  const balanceEdge = now - (30 * DAY - 30000)
  const strengthEdge = now - (14 * DAY - 30000)
  return [
    workout('fatigue-edge', fatigueEdge, [entry('1254', Array.from({ length: 6 }, () => set(true, { rir: 0 })))]),
    workout('balance-edge', balanceEdge, [entry('1254', [set(true, { rir: 2 })])]),
    workout('strength-edge', strengthEdge, [entry('1001', [set(true, { rir: 2 })])]),
    workout('abs-completed', now - 20 * DAY, [entry('1002', [set(true, { rir: 2 })])]),
    workout('abs-undone', now - DAY, [entry('1002', [set(false, { rir: 0 })])]),
  ]
}

function allFatiguedWorkout(now = BASE_NOW, wid = 'all-fatigued') {
  const ids = [
    '1018', '1012', '1167', '1013', '3011', '1413', '1399', '1016', '1005',
    '1010', '1003', '1001', '1511', '1494', '1002', '1000', '1396',
  ]
  return workout(
    wid,
    now,
    ids.map(id => entry(id, Array.from({ length: 12 }, () => set(true)))),
  )
}

function allSubfullWorkout(now = BASE_NOW) {
  return workout('all-subfull', now - 15 * DAY, [entry('1254', [set(true)])])
}

function exercisePickerWorkouts(now = BASE_NOW) {
  return [
    workout('bench', now, [entry('0025', [set(true, { w: 80 })])]),
    workout('squat', now - DAY, [entry('0043', [set(true, { w: 60 })])]),
    workout('legacy', now - 2 * DAY, [
      {
        id: LEGACY_SNAPSHOT_ID,
        muscleSnapshot: {
          n: 'Legacy shoulder press',
          bp: 'shoulders',
          primaries: ['deltoids'],
          secondaries: ['triceps'],
          muscleGroups: ['deltoids', 'triceps'],
        },
        sets: [set(true, { w: 50 })],
      },
    ]),
  ]
}

function resetFixture(workouts = lifecycleWorkouts()) {
  mocks.S = { ...mocks.S } // a fresh copy each time: countedS keeps its result per copy of S
  mocks.S.unit = 'kg'
  mocks.S.bodyweight = []
  mocks.S.workouts = workouts
  mocks.maps.length = 0
  mocks.charts.length = 0
  mocks.mapMounts = 0
  mocks.exerciseHistorySheet.mockClear()
  useUI.setState({ sheets: [] })
}

function installDom() {
  dom = new Window({ url: 'http://localhost/' })
  dom.scrollTo = vi.fn()
  globalThis.window = dom
  globalThis.document = dom.document
  Object.defineProperty(globalThis, 'navigator', { configurable: true, value: dom.navigator })
  Object.defineProperty(globalThis, 'location', { configurable: true, value: dom.location })
  Object.defineProperty(globalThis, 'history', { configurable: true, value: dom.history })
  for (const key of ['HTMLElement', 'HTMLIFrameElement', 'Node', 'Element', 'Event', 'MouseEvent']) {
    globalThis[key] = dom[key]
  }
  globalThis.IS_REACT_ACT_ENVIRONMENT = true
  container = document.createElement('div')
  document.body.append(container)
  root = createRoot(container)
}

async function mountStats() {
  installDom()
  await act(async () => { root.render(React.createElement(React.Fragment, null, React.createElement(Stats), React.createElement(Modals))) })
}

async function unmountStats() {
  if (!root) return
  await act(async () => { root.unmount() })
  root = null
  container = null
  dom.close()
  dom = null
}

function muscleCard() {
  return [...container.querySelectorAll('.card')].find(card =>
    [...card.querySelectorAll('.seg button')].some(button =>
      ['Sets', 'Fatigue', 'Strength'].includes(button.textContent.trim())))
}

function buttonWithText(scope, text) {
  return [...scope.querySelectorAll('button')].find(button => button.textContent.trim() === text)
}

function viewButton(text) {
  return buttonWithText(muscleCard(), text)
}

// The period of the Sets view is a menu button since the stats redesign ("Period: Week"); it opens
// the shared picker sheet, mounted here by Modals.
const periodButton = () => [...muscleCard().querySelectorAll('button')].find(b => (b.getAttribute('aria-label') || '').startsWith('Period:'))
async function pickPeriod(text) {
  await click(periodButton())
  await click([...document.querySelector('#modal-root').querySelectorAll('.sect-b button')].find(b => b.textContent.trim() === text))
}
const expectPeriod = text => expect(periodButton()?.getAttribute('aria-label')).toBe('Period: ' + text)

async function click(button) {
  expect(button, `expected a button named ${button?.textContent || 'unknown'}`).toBeTruthy()
  await act(async () => { button.dispatchEvent(new dom.MouseEvent('click', { bubbles: true })) })
}

async function tick(milliseconds) {
  await act(async () => { await vi.advanceTimersByTimeAsync(milliseconds) })
}

const lastMap = () => mocks.maps.at(-1)
const expectPressed = button => expect(button?.getAttribute('aria-pressed')).toBe('true')

beforeEach(() => {
  vi.useFakeTimers()
  vi.setSystemTime(BASE_NOW)
  resetFixture()
})

afterEach(async () => {
  await unmountStats()
  useUI.setState({ sheets: [] })
  vi.useRealTimers()
  vi.restoreAllMocks()
})

describe('Stats muscle recovery view runtime', () => {
  it('dispatches real clicks through Balance, Fatigue, and Strength and preserves selection', async () => {
    await mountStats()
    expectPressed(viewButton('Sets'))
    expectPeriod('Week')

    await pickPeriod('30d')
    await click(buttonWithText(muscleCard(), 'All'))
    await click(muscleCard().querySelector('[data-muscle="chest"]'))
    expect(buttonWithText(muscleCard(), 'Hard')).toBeTruthy()

    await click(viewButton('Fatigue'))
    expectPressed(viewButton('Fatigue'))
    expect(lastMap().thresholds).toBeTruthy()
    expect(container.textContent).toContain('Fatigue shows how recently each muscle was trained. High means rest.')
    // The Fatigue map opens a sheet instead of selecting: the selection stays with Sets and Strength.
    expect(lastMap().selected).toBeUndefined()

    await click(viewButton('Strength'))
    expectPressed(viewButton('Strength'))
    expect(lastMap().thresholds.at(-1)).toEqual({ at: 1, level: 4 })
    expect(container.textContent).toContain('Strength shows retained muscle strength. Train again to reset it.')

    await click(viewButton('Sets'))
    expectPeriod('30d')
    expect(buttonWithText(muscleCard(), 'Hard')).toBeTruthy()
    expect(lastMap().selected).toBe('chest')
    expect(lastMap().load.chest).toBe(7)
  })

  it('updates the rendered Fatigue map and Balance window on the real 60-second interval', async () => {
    await mountStats()
    await pickPeriod('30d')
    await click(viewButton('Fatigue'))
    await click(muscleCard().querySelector('[data-muscle="chest"]'))

    const mountsBeforeTick = mocks.mapMounts
    const beforeTick = lastMap().load.chest
    expect(fatigueStateOf(beforeTick)).toBe(FATIGUE_STATES.FATIGUED)
    expect(container.textContent).toContain('Fatigued')

    await tick(60000)

    const afterTick = lastMap().load.chest
    expect(mocks.mapMounts).toBe(mountsBeforeTick)
    expect(afterTick).toBeLessThan(beforeTick)
    expect(fatigueStateOf(afterTick)).toBe(FATIGUE_STATES.RECOVERING)
    expect(container.textContent).toContain('Recovering')

    await click(viewButton('Strength'))
    expect(lastMap().load.quadriceps).toBeLessThan(1)
    await click(viewButton('Sets'))
    expect(lastMap().load.chest).toBe(6)
  })

  it('opens the muscle sheet with the fatigue bar as a labelled slider with a value marker', async () => {
    await mountStats()
    await click(viewButton('Fatigue'))
    await click(muscleCard().querySelector('[data-muscle="chest"]'))
    const value = lastMap().load.chest
    expect(value).toBeGreaterThan(0.5)
    const pct = Math.round(value * 100)
    const sheet = document.querySelector('.sheet')
    expect(sheet.querySelector('h3').textContent).toBe('Chest')
    const slider = sheet.querySelector('[role="slider"]')
    expect(slider).toBeTruthy()
    expect(slider.getAttribute('aria-label')).toBe('How tired it feels')
    expect(slider.getAttribute('aria-valuenow')).toBe(String(pct))
    expect(slider.getAttribute('aria-valuetext')).toBe(`${pct}% · Fatigued`)
    expect(sheet.querySelector('.fbar .zone.fatigued')).toBeTruthy()
    expect(sheet.querySelector('.knob').getAttribute('style')).toContain(`${pct}%`)
    expect(sheet.querySelector('.fval').textContent).toBe(`${pct}%`)
    expect([...sheet.querySelectorAll('.fends span')].map(el => el.textContent)).toEqual(['0%', '100%'])
    expect([...sheet.querySelectorAll('.fzones .z')].map(el => el.textContent)).toEqual(['Ready', 'Recovering', 'Fatigued'])
    expect(sheet.textContent).toContain('Recovering in')
    expect(sheet.textContent).toContain('Ready in')
    expect(sheet.textContent).toContain('Drag the bar to how tired it feels right now.')
    expect(sheet.textContent).toContain("The app's estimate: ")
    // Nothing is stored just for looking.
    expect(mocks.S.recoveryFeel).toBeUndefined()
  })

  it('lists when each tired muscle is ready again, soonest first, and a tap opens its sheet', async () => {
    await mountStats()
    await click(viewButton('Fatigue'))
    const list = muscleCard().querySelector('[data-recovery-etas]')
    expect(list).toBeTruthy()
    const rows = [...list.querySelectorAll('[data-eta]')]
    expect(rows.length).toBeGreaterThan(0)
    expect(rows.map(r => r.dataset.eta)).toContain('chest')
    expect(rows[0].getAttribute('aria-label')).toMatch(/ready in ~\d+/)
    await click(rows.find(r => r.dataset.eta === 'chest'))
    expect(document.querySelector('.sheet h3').textContent).toBe('Chest')
  })

  it('derives a pound-profile bodyweight in kg and passes it into the rendered Fatigue map', async () => {
    const bodyweightWorkout = workout('bodyweight', BASE_NOW, [
      entry('0001', [{ done: true, w: 0, r: 10 }]),
    ])
    resetFixture([bodyweightWorkout])
    mocks.S.unit = 'lb'
    mocks.S.bodyweight = [{ d: '2026-01-20', w: 180 }, { d: '2026-01-22', w: 220.462262 }]

    await mountStats()
    await click(viewButton('Fatigue'))

    // One unloaded set is one effective set whatever the profile unit or body mass:
    // intensity is session-local and relative, so the 220 lb bodyweight only travels
    // through opts while the score stays 1 - exp(-1/8 x novice gain of 5/4.25).
    expect(lastMap().load.abs).toBeCloseTo(1 - Math.exp(-5 / 34), 6)
    expect(lastMap().thresholds).toBeTruthy()
  })

  it('renders fixed absolute bands through the actual Fatigue and Strength views', async () => {
    // Two back-to-back full sessions: even 0.4-weighted secondary movers accumulate
    // 2 x 12 x 0.4 / 8 = 1.2 raw units, clearing the top band everywhere.
    resetFixture([allFatiguedWorkout(), allFatiguedWorkout(BASE_NOW, 'all-fatigued-2')])
    await mountStats()
    await click(viewButton('Fatigue'))
    const fatigueMap = lastMap()
    expect(Object.keys(fatigueMap.load)).toEqual(MUSCLES)
    expect(Object.values(fatigueMap.load).every(value => value > 0.5)).toBe(true)
    expect(Object.values(levelsOf(fatigueMap.load, fatigueMap.thresholds)).every(level => level === 4)).toBe(true)

    await unmountStats()
    resetFixture([allSubfullWorkout()])
    await mountStats()
    await click(viewButton('Strength'))
    const strengthMap = lastMap()
    expect(Object.values(strengthMap.load).every(value => value < 1)).toBe(true)
    expect(Math.min(...Object.values(strengthMap.load))).toBe(STRENGTH_FLOOR)
    expect(strengthMap.thresholds.at(-1)).toEqual({ at: 1, level: 4 })
  })

  it('keeps zero-weight snapshots out of recovery maps and last-trained recency', async () => {
    resetFixture([workout('zero-mapped', BASE_NOW, [{
      id: 'deleted-zero-mapped',
      muscleSnapshot: { n: 'Zero mapped', muscleWeights: { chest: 1, biceps: 0 } },
      sets: [set(true)],
    }])])
    await mountStats()

    expect(lastMap().load).toEqual({ chest: 1 })
    await click(viewButton('Fatigue'))
    expect(lastMap().load.chest).toBeGreaterThan(0)
    expect(lastMap().load.biceps).toBe(0)
    expect(levelsOf(lastMap().load, lastMap().thresholds).biceps).toBe(0)

    await click(viewButton('Strength'))
    expect(lastMap().load.chest).toBe(1)
    expect(lastMap().load.biceps).toBe(STRENGTH_FLOOR)
    const bicepsRow = [...muscleCard().querySelectorAll('.sbar-row')]
      .find(row => row.querySelector('.sbar-n')?.textContent === 'Biceps')
    expect(bicepsRow.querySelector('.sbar-v').textContent).toContain('not trained')
  })
})

describe('Stats estimated effort', () => {
  const effortHead = () => [...container.querySelectorAll('.card h2')]
    .find(h => h.textContent.trim().startsWith('Effort'))

  it('badges estimated numbers on unrated import history', async () => {
    resetFixture([workout('unrated', BASE_NOW, [
      entry('0025', Array.from({ length: 6 }, () => set(true, { w: 80, r: 8 }))),
    ])])
    await mountStats()
    const head = effortHead()
    expect(head, 'expected an Effort card for estimable history').toBeTruthy()
    // Six self-anchored sets estimate RIR 0: a real average with an honest badge.
    expect(head.textContent).toContain('estimated')
    expect(container.textContent).toContain('0 rated')
  })

  // The summary, the weekly curve and the histogram share one reading per set.
  it('reads each set once for the whole card', async () => {
    resetFixture([workout('unrated', BASE_NOW, [
      entry('0025', Array.from({ length: 6 }, () => set(true, { w: 80, r: 8 }))),
    ])])
    resolveSetRir.mockClear()
    await mountStats()
    expect(effortHead().textContent).toContain('estimated')
    const sets = resolveSetRir.mock.calls.map(c => c[0])
    expect(sets.length).toBeGreaterThan(0)
    expect(new Set(sets).size).toBe(sets.length)
  })

  it('keeps the logged view badge-free on rated history', async () => {
    resetFixture([workout('rated', BASE_NOW, [
      entry('0025', Array.from({ length: 6 }, () => set(true, { w: 80, r: 8, rir: 2 }))),
    ])])
    await mountStats()
    const head = effortHead()
    expect(head, 'expected an Effort card for rated history').toBeTruthy()
    expect(head.textContent).not.toContain('estimated')
  })

  it('estimates the unrated rest when the only ratings are imported failures', async () => {
    // The v1.4.0 import case: six sets taken to failure across six sessions, every
    // other set unrated. Averaging rated sets only would read 0 RIR / 100% hard.
    const day = (ago, w, fw) => workout(`import-${ago}`, BASE_NOW - ago * DAY, [
      entry('0025', [
        set(true, { w, r: 8 }), set(true, { w, r: 8 }),
        set(true, { w: 40, r: 5 }),
        set(true, { w: fw, r: 9, failure: true }),
      ]),
    ])
    resetFixture([
      day(80, 60, 62.5), day(65, 60, 62.5), day(50, 62.5, 65),
      day(35, 62.5, 65), day(15, 65, 67.5), day(5, 65, 67.5),
    ])
    await mountStats()
    const card = effortHead()?.closest('.card')
    expect(card, 'expected an Effort card for failure-marked imports').toBeTruthy()
    expect(effortHead().textContent).toContain('estimated')
    // Six imported failures plus estimates for the eighteen unrated sets.
    expect(card.textContent).toContain('6 rated · 18 estimated of 24 sets')
    // The average speaks for the whole training, not just the failures.
    const avg = card.querySelector('.stat-v').textContent.trim()
    expect(avg).toMatch(/RIR$/)
    expect(parseFloat(avg)).toBeGreaterThan(0)
    expect(card.querySelector('.effort-sub b').textContent).not.toBe('100%')
    // The failures stay a visible share at the hard end of the stacked bar's key.
    const zeroBin = [...card.querySelectorAll('.sstack-legend li')]
      .find(li => li.querySelector('.slegend-l')?.textContent.trim() === 'RIR 0')
    expect(zeroBin?.querySelector('.slegend-v').textContent).toMatch(/^6 · /)

    // The resolver applies on every window, not just the default 90d.
    await click(buttonWithText(card.querySelector('.seg'), '30d'))
    expect(card.textContent).toContain('2 rated · 6 estimated of 8 sets')
  })
})

describe('Stats strength exercise rows', () => {
  // The rows under "Exercises · <muscle>" are presented as buttons (role, tabIndex, pointer
  // cursor) but for a year called a handler that never existed, so every tap threw
  // "onExercise is not defined" and opened nothing (QA C13). A tap now opens the exercise's
  // history sheet — the one place that already draws the Est. 1RM curve the row quotes.
  it('opens the exercise history sheet when a row is tapped instead of throwing', async () => {
    resetFixture(exercisePickerWorkouts())
    await mountStats()
    const thrown = []
    dom.addEventListener('error', e => { thrown.push(e.error || e.message); e.preventDefault() })

    await click(viewButton('Strength'))
    await click(muscleCard().querySelector('[data-muscle="chest"]'))
    expect(muscleCard().textContent).toContain('Exercises · Chest')
    const row = [...muscleCard().querySelectorAll('.sbar-row[role="button"]')].find(el => el.textContent.includes('Est. 1RM'))
    expect(row, 'expected a tappable exercise row for the chest').toBeTruthy()
    expect(row.textContent).toContain('barbell bench press')

    await click(row)
    expect(thrown).toEqual([])
    expect(mocks.exerciseHistorySheet).toHaveBeenCalledTimes(1)
    expect(mocks.exerciseHistorySheet).toHaveBeenCalledWith('0025')

    // The keyboard path of tappable() must land in the same place.
    await act(async () => { row.dispatchEvent(new dom.KeyboardEvent('keydown', { key: 'Enter', bubbles: true })) })
    expect(thrown).toEqual([])
    expect(mocks.exerciseHistorySheet).toHaveBeenCalledTimes(2)
  })

  // The retained-strength bar used a 'to right' gradient, which fills from the left in Arabic too.
  // A width fills from the inline start, the way the detrained rows' bars already did.
  it('fills the retained-strength bar by width, so it follows the text direction', async () => {
    resetFixture([workout('bench-old', BASE_NOW - 20 * DAY, [entry('0025', [set(true, { w: 80 })])])])
    await mountStats()
    await click(viewButton('Strength'))
    await click(muscleCard().querySelector('[data-muscle="chest"]'))
    const row = [...muscleCard().querySelectorAll('.sbar-row[role="button"]')].find(el => el.textContent.includes('Est. 1RM'))
    expect(row).toBeTruthy()
    const pct = row.querySelector('.sbar-v').textContent.match(/(\d+)%/)[1]
    expect(Number(pct)).toBeLessThan(100)
    const fill = row.querySelector('.sbar-f')
    expect(fill.style.width).toBe(pct + '%')
    expect(fill.getAttribute('style')).not.toMatch(/to right|gradient/)
  })
})

describe('Stats exercise progress picker', () => {
  it('keeps a legacy reps record whose load is stored only in topW', async () => {
    resetFixture([workout('legacy-topw', BASE_NOW, [
      { id: '0025', target: { mode: 'reps' }, topW: 70, sets: [] },
    ])])
    await mountStats()

    const card = [...container.querySelectorAll('.card')].find(el => el.querySelector('h2')?.textContent.trim() === 'Exercise progress')
    expect(card.textContent).toContain('70 kg')
    const progressChart = mocks.charts.find(chart => chart.points?.some(point => point.y === 70))
    expect(progressChart?.points).toHaveLength(1)
    expect(progressChart.points[0].y).toBe(70)
  })

  it('keeps the strongest topW across repeated legacy records', async () => {
    resetFixture([workout('legacy-topw-duplicates', BASE_NOW, [
      { id: '0025', target: { mode: 'reps' }, topW: 70, sets: [] },
      { id: '0025', target: { mode: 'reps' }, topW: 60, sets: [] },
    ])])
    await mountStats()

    const card = [...container.querySelectorAll('.card')].find(el => el.querySelector('h2')?.textContent.trim() === 'Exercise progress')
    expect(card.textContent).toContain('70 kg')
    const progressChart = mocks.charts.find(chart => chart.points?.some(point => point.y === 70))
    expect(progressChart?.points).toHaveLength(1)
    expect(progressChart.points[0].y).toBe(70)
  })

  it('keeps a legacy topW when a modern occurrence shares the workout', async () => {
    resetFixture([workout('modern-and-legacy', BASE_NOW, [
      entry('0025', [set(true, { w: 50, r: 5 })]),
      { id: '0025', target: { mode: 'reps' }, topW: 70, sets: [] },
    ])])
    await mountStats()

    const card = [...container.querySelectorAll('.card')].find(el => el.querySelector('h2')?.textContent.trim() === 'Exercise progress')
    expect(card.textContent).toContain('70 kg')
    const progressChart = mocks.charts.find(chart => chart.points?.some(point => point.y === 70))
    expect(progressChart?.points).toHaveLength(1)
    expect(progressChart.points[0].y).toBe(70)
  })

  it('aggregates duplicate exercise occurrences into one progress point', async () => {
    resetFixture([workout('duplicate', BASE_NOW, [
      entry('0025', [set(true, { w: 60, r: 5 })]),
      entry('0025', [set(true, { w: 80, r: 5 })]),
    ])])
    await mountStats()

    const card = [...container.querySelectorAll('.card')].find(el => el.querySelector('h2')?.textContent.trim() === 'Exercise progress')
    expect(card.textContent).toContain('80 kg')
    const progressChart = mocks.charts.find(chart => chart.points?.some(point => point.y === 80))
    expect(progressChart?.points).toHaveLength(1)
    expect(progressChart.points[0].y).toBe(80)
    // the table lists the day once, with its top set (stats redesign)
    const days = card.querySelectorAll('[data-ex-days] .ex-day')
    expect(days).toHaveLength(1)
    expect(days[0].querySelector('.ex-day-s').textContent).toBe('80×5')
  })

  it('aggregates repeated assisted occurrences by the lightest load', async () => {
    resetFixture([workout('assisted-duplicate', BASE_NOW, [
      entry('0017', [set(true, { w: 30, r: 8 })]),
      entry('0017', [set(true, { w: 20, r: 8 })]),
    ])])
    await mountStats()

    const card = [...container.querySelectorAll('.card')].find(el => el.querySelector('h2')?.textContent.trim() === 'Exercise progress')
    expect(card.textContent).toContain('20 kg')
    const progressChart = mocks.charts.find(chart => chart.points?.some(point => point.y === 20))
    expect(progressChart?.points).toHaveLength(1)
    expect(progressChart.points[0].y).toBe(20)
  })

  it('filters with the shared exercise matcher and still selects from the mounted sheet', async () => {
    resetFixture(exercisePickerWorkouts())
    await mountStats()
    expect(EXIDX[LEGACY_SNAPSHOT_ID]).toBeUndefined()

    const card = [...container.querySelectorAll('.card')].find(el => el.querySelector('h2')?.textContent.trim() === 'Exercise progress')
    const selector = [...card.querySelectorAll('button')].find(button => button.querySelector('.lrow-t')?.textContent.trim() === 'Exercise')
    await click(selector)

    const modal = document.querySelector('#modal-root')
    const input = modal.querySelector('input')
    expect(input).toBeTruthy()
    expect(input.getAttribute('aria-label')).toBe('Search…')
    expect(input.getAttribute('placeholder')).toBe('Search…')
    expect(modal.querySelector('.picker-search')).toBeTruthy()
    const optionButtons = () => [...modal.querySelectorAll('.sect-b button')]
    const initialOptionCount = optionButtons().length
    expect(initialOptionCount).toBe(3)
    expect(modal.textContent).toContain('Legacy shoulder press')
    expect(input.compareDocumentPosition(optionButtons()[0]) & globalThis.Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()

    const setter = Object.getOwnPropertyDescriptor(input.constructor.prototype, 'value').set
    const setSearch = async value => act(async () => {
      setter.call(input, value)
      input.dispatchEvent(new Event('input', { bubbles: true }))
      input.dispatchEvent(new Event('change', { bubbles: true }))
    })

    // A focused search can leave a newly narrowed result below the visual viewport. The
    // correction must advance the sheet's own scroll position, not the page behind it.
    const sheet = modal.querySelector('.sheet')
    const firstOption = optionButtons()[0]
    Object.defineProperties(sheet, {
      clientHeight: { configurable: true, value: 400 },
      scrollHeight: { configurable: true, value: 1000 },
    })
    vi.spyOn(sheet, 'getBoundingClientRect').mockReturnValue({ bottom: 600 })
    vi.spyOn(firstOption, 'getBoundingClientRect').mockReturnValue({ bottom: 500 })
    Object.defineProperty(window, 'visualViewport', { configurable: true, value: { height: 300 } })
    input.focus()
    expect(sheet.style.getPropertyValue('--picker-visual-height')).toBe('300px')
    expect(sheet.style.getPropertyValue('--picker-keyboard-bottom')).toBe(`${Math.max(0, window.innerHeight - 300)}px`)
    await setSearch('bench')
    await tick(100)
    expect(sheet.scrollTop).toBeGreaterThan(0)

    await setSearch('no such historical exercise')
    expect(modal.textContent).toContain('No match')
    expect(optionButtons()).toHaveLength(0)

    await click(modal.querySelector('button[aria-label="Clear"]'))
    expect(input.value).toBe('')
    expect(optionButtons()).toHaveLength(initialOptionCount)
    expect(modal.textContent).toContain('Legacy shoulder press')

    await setSearch('legacy shoulder press shoulders deltoids triceps')
    expect(optionButtons()).toHaveLength(1)
    expect(optionButtons()[0].textContent).toContain('Legacy shoulder press')

    await click(modal.querySelector('button[aria-label="Clear"]'))
    await setSearch('squat full bárbell')

    // A catalogue name is title-cased like it is in every list (exerciseNameText); the legacy
    // snapshot above keeps the name as it was typed.
    expect(modal.textContent).toContain('Barbell Full Squat')
    expect(modal.textContent).not.toContain('Barbell Bench Press')

    const matching = [...modal.querySelectorAll('button')].find(button => button.textContent.includes('Barbell Full Squat'))
    await click(matching)

    expect(useUI.getState().sheets).toHaveLength(0)
    expect(card.querySelector('.lrow-v').textContent).toContain('Barbell Full Squat')
  })
})


describe('personal muscle recovery sheet', () => {
  const openChest = async () => {
    await click(viewButton('Fatigue'))
    await click(muscleCard().querySelector('[data-muscle="chest"]'))
  }
  const sheet = () => document.querySelector('.sheet')
  const slider = () => sheet().querySelector('[role="slider"]')
  const entries = () => Object.values(mocks.S.recoveryFeel || {}).filter(e => e.kind === 'feel')
  const key = async (name) => {
    await act(async () => { slider().dispatchEvent(new dom.KeyboardEvent('keydown', { key: name, bubbles: true })) })
  }
  const done = () => click(buttonWithText(sheet(), 'Done'))
  const backdrop = () => click(document.querySelector('.mback'))
  const confirm = () => document.querySelector('[data-confirm]')

  beforeEach(() => { delete mocks.S.recoveryFeel })

  it('keeps a key drag as a draft until Done, then stores one entry the bar landed on', async () => {
    await mountStats()
    await openChest()
    const start = Number(slider().getAttribute('aria-valuenow'))
    await key('ArrowLeft')
    expect(Math.abs(Number(slider().getAttribute('aria-valuenow')) - (start - 5))).toBeLessThanOrEqual(1)
    await key('ArrowLeft')
    await key('ArrowLeft')
    expect(mocks.S.recoveryFeel).toBeUndefined()
    await done()
    expect(sheet()).toBeNull()
    expect(entries()).toHaveLength(1)
    expect(entries()[0]).toMatchObject({ m: 'chest', kind: 'feel', pct: start - 15 })
  })

  it('stores a pointer drag on Done, not on release', async () => {
    await mountStats()
    await openChest()
    const wrap = sheet().querySelector('.fbarwrap')
    wrap.getBoundingClientRect = () => ({ left: 0, top: 0, width: 200, height: 8, right: 200, bottom: 8 })
    const fire = (type, x) => act(async () => { wrap.dispatchEvent(new dom.MouseEvent(type, { bubbles: true, clientX: x, button: 0 })) })
    await fire('pointerdown', 150)
    await fire('pointermove', 60)
    expect(slider().getAttribute('aria-valuenow')).toBe('30')
    await fire('pointerup', 40)
    expect(slider().getAttribute('aria-valuenow')).toBe('30')
    expect(mocks.S.recoveryFeel).toBeUndefined()
    await done()
    expect(entries()).toHaveLength(1)
    expect(entries()[0]).toMatchObject({ kind: 'feel', pct: 30 })
  })

  it('updates the percentage, ready time and average on every move, before release', async () => {
    await mountStats()
    await openChest()
    const wrap = sheet().querySelector('.fbarwrap')
    wrap.getBoundingClientRect = () => ({ left: 0, top: 0, width: 200, height: 8, right: 200, bottom: 8 })
    const fire = (type, x) => act(async () => { wrap.dispatchEvent(new dom.MouseEvent(type, { bubbles: true, clientX: x, button: 0 })) })
    const avg = () => sheet().querySelector('[data-rec-avg]')?.textContent
    const ready = () => sheet().textContent.match(/Ready in [^(]*\(/)?.[0]
    expect(avg()).toBeUndefined()
    const readyBefore = ready()
    await fire('pointerdown', 140)
    await fire('pointermove', 60)
    expect(sheet().querySelector('.fval').textContent).toBe('30%')
    const a1 = avg()
    expect(a1).toMatch(/^Your average: /)
    const r1 = ready()
    expect(r1).not.toBe(readyBefore)
    await fire('pointermove', 150)
    expect(sheet().querySelector('.fval').textContent).toBe('75%')
    expect(avg()).not.toBe(a1)
    // Nothing is stored until Done.
    expect(mocks.S.recoveryFeel).toBeUndefined()
    await fire('pointerup', 150)
    await done()
    expect(entries()).toHaveLength(1)
  })

  it('a word tap is a draft; the last answer of the visit is the one entry', async () => {
    await mountStats()
    await openChest()
    const chip = w => sheet().querySelector(`[data-feel="${w}"]`)
    await click(chip('recovering'))
    await click(chip('ready'))
    await click(chip('ready'))
    expect(mocks.S.recoveryFeel).toBeUndefined()
    await key('ArrowRight')
    await click(chip('ready'))
    await done()
    expect(entries()).toHaveLength(1)
    expect(entries()[0].felt).toBe('ready')
  })

  it('the keys keep stepping down from the percentage that was set, with entries saved already', async () => {
    // Seven earlier entries pull the average, so the bar must follow the selection, not the average.
    mocks.S.recoveryFeel = Object.fromEntries(Array.from({ length: 7 }, (_, i) => [`old${i}`,
      { m: 'chest', at: BASE_NOW - (i + 2) * DAY, kind: 'feel', felt: 'recovering', T: 54, _ts: 1 }]))
    await mountStats()
    await openChest()
    const seen = []
    for (let i = 0; i < 4; i += 1) { await key('ArrowLeft'); seen.push(Number(slider().getAttribute('aria-valuenow'))) }
    for (let i = 1; i < seen.length; i += 1) expect(seen[i]).toBe(seen[i - 1] - 5)
    await done()
    expect(entries().filter(e => e.pct != null)).toHaveLength(1)
  })

  it('presses the word of the percentage that was set, not of the averaged forecast', async () => {
    mocks.S.recoveryFeel = Object.fromEntries(Array.from({ length: 7 }, (_, i) => [`old${i}`,
      { m: 'chest', at: BASE_NOW - (i + 2) * DAY, kind: 'feel', felt: 'recovering', T: 54, _ts: 1 }]))
    await mountStats()
    await openChest()
    const pressed = () => [...sheet().querySelectorAll('[data-feel]')].filter(b => b.getAttribute('aria-pressed') === 'true').map(b => b.dataset.feel)
    await key('Home')
    expect(slider().getAttribute('aria-valuenow')).toBe('0')
    expect(pressed()).toEqual(['ready'])
    await key('End')
    expect(pressed()).toEqual(['fatigued'])
    await click(sheet().querySelector('[data-feel="recovering"]'))
    expect(pressed()).toEqual(['recovering'])
  })

  it('reads the same history as the map: sets kept out of progression do not count in the sheet', async () => {
    resetFixture([workout('np', BASE_NOW - DAY, [{ ...entry('1254', Array.from({ length: 6 }, () => set(true, { rir: 0 }))), noProg: true }]), workout('abs-old', BASE_NOW - 20 * DAY, [entry('1002', [set(true, { rir: 2 })])])])
    await mountStats()
    await click(viewButton('Fatigue'))
    expect(lastMap().load.chest).toBe(0)
    await click(muscleCard().querySelector('[data-muscle="chest"]'))
    expect(slider()).toBeNull()
    expect(sheet().querySelector('.fbar').getAttribute('aria-label')).toBe('Fatigue: 0% · Ready')
  })

  it('has no list of entries, only the average and the estimate', async () => {
    await mountStats()
    await openChest()
    await key('ArrowLeft')
    await done()
    await click(muscleCard().querySelector('[data-muscle="chest"]'))
    expect(sheet().querySelector('[data-rec-entries]')).toBeNull()
    expect(sheet().textContent).not.toContain('Ready again after a hard session')
    expect(sheet().querySelector('[data-rec-avg]').textContent).toMatch(/^Your average: /)
    expect(sheet().querySelector('[data-rec-default]').textContent).toMatch(/^The app's estimate: /)
  })

  it('closes silently from the backdrop when nothing changed', async () => {
    await mountStats()
    await openChest()
    await backdrop()
    expect(confirm()).toBeNull()
    expect(sheet()).toBeNull()
    expect(mocks.S.recoveryFeel).toBeUndefined()
  })

  it('drag, backdrop, Discard stores nothing', async () => {
    await mountStats()
    await openChest()
    await key('ArrowLeft')
    await backdrop()
    expect(confirm().dataset.confirm).toBe('Keep changes?')
    expect(sheet()).toBeTruthy()
    await click(confirm().querySelector('[data-discard]'))
    expect(sheet()).toBeNull()
    expect(mocks.S.recoveryFeel).toBeUndefined()
  })

  it('drops the draft and writes nothing when another account takes over while it is open', async () => {
    await mountStats()
    await openChest()
    await key('ArrowLeft')
    const guard = useUI.getState().sheets.at(-1).guard
    // Another tab signed in: the store now holds account B's copy.
    await act(async () => {
      mocks.user = { id: 'B' }
      useStore.getState().update(s => { s.recoveryFeel = {} })
    })
    try {
      expect(sheet()).toBeNull()
      expect(guard()).toBe(false)
      expect(entries()).toHaveLength(0)
    } finally {
      delete mocks.user
    }
  })

  it('drag, backdrop, Keep stores one entry', async () => {
    await mountStats()
    await openChest()
    await key('ArrowLeft')
    await backdrop()
    await click(confirm().querySelector('[data-keep]'))
    expect(sheet()).toBeNull()
    expect(entries()).toHaveLength(1)
  })

  it('a second visit adds a second entry', async () => {
    await mountStats()
    await openChest()
    await key('ArrowLeft')
    await done()
    await click(muscleCard().querySelector('[data-muscle="chest"]'))
    await key('ArrowLeft')
    await done()
    expect(entries()).toHaveLength(2)
  })

  it('marks the muscle as yours, and Use the default is a draft that Done saves', async () => {
    await mountStats()
    await openChest()
    expect(buttonWithText(sheet(), 'Use the default')).toBeUndefined()
    await key('ArrowLeft')
    await done()
    const row = () => muscleCard().querySelector('[data-eta="chest"]')
    expect(row().querySelector('[data-yours]').textContent).toBe('yours')
    expect(row().getAttribute('aria-label')).toMatch(/yours$/)
    // Reset, then leave through the backdrop and Discard: still yours.
    await click(row())
    await click(buttonWithText(sheet(), 'Use the default'))
    expect(sheet().querySelector('[data-rec-avg]')).toBeNull()
    await backdrop()
    await click(confirm().querySelector('[data-discard]'))
    expect(Object.keys(mocks.S.recoveryFeel).some(k => k.startsWith('reset-'))).toBe(false)
    expect(row().querySelector('[data-yours]')).toBeTruthy()
    // Reset and Done: back to the default.
    await click(row())
    await click(buttonWithText(sheet(), 'Use the default'))
    await done()
    expect(mocks.S.recoveryFeel['reset-chest']).toMatchObject({ m: 'chest' })
    expect(row().querySelector('[data-yours]')).toBeNull()
    // A new change after the reset counts on its own.
    await tick(1000)
    await click(row())
    await key('ArrowLeft')
    expect(sheet().querySelector('[data-rec-avg]')).toBeTruthy()
    await done()
    expect(muscleCard().querySelector('[data-eta="chest"] [data-yours]')).toBeTruthy()
  })

  it('moves the map and the ready time with the personal entry', async () => {
    await mountStats()
    await openChest()
    const before = lastMap().load.chest
    for (let i = 0; i < 6; i += 1) await key('ArrowLeft')
    await done()
    expect(lastMap().load.chest).toBeLessThan(before - 0.1)
  })

  it('does not offer a drag or words for a muscle with nothing recent', async () => {
    await mountStats()
    await click(viewButton('Fatigue'))
    const { muscleRecoverySheet } = await import('../components/MuscleRecoverySheet.jsx')
    await act(async () => { muscleRecoverySheet('calves') })
    expect(sheet().querySelector('[role="slider"]')).toBeNull()
    expect(sheet().querySelector('[data-feel]')).toBeNull()
    expect(sheet().textContent).toContain('Train it first')
    expect(sheet().querySelector('.fbar').getAttribute('aria-label')).toBe('Fatigue: 0% · Ready')
  })

  it('shows ready in green on the Fatigue map, its legend and the bar, and nowhere else', async () => {
    const css = (await import('node:fs')).readFileSync((await import('node:path')).resolve(process.cwd(), 'src/index.css'), 'utf8')
    // Under 25% is Ready (fatigueStateOf), and the map draws 15% to 25% as l1: green as well.
    expect(css).toMatch(/\.hm-fatigue \.bm-m\.l0,\.hm-fatigue \.bm-m\.l1\{fill:var\(--green\)/)
    expect(css).not.toMatch(/\.hm-fatigue \.bm-m\.l1\{[^}]*yellow/)
    expect(css).toMatch(/\.hm-fatigue \.bm-m\.l0,\.hm-fatigue \.bm-m\.l1\{fill:var\(--green\)\}/)
    expect(css).toMatch(/\.hm-fatigue \.hm-c\.l0\{background:var\(--green\)/)
    expect(css).toMatch(/\.fbar \.zone\.ready\{[^}]*var\(--green\)/)
    expect(css).not.toMatch(/\n\.bm-m\.l0\{/)
    await mountStats()
    await click(viewButton('Fatigue'))
    expect(muscleCard().querySelector('.hm-legend.hm-fatigue .hm-c.l0')).toBeTruthy()
  })
})
