// @vitest-environment happy-dom
import React, { act } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createRoot } from 'react-dom/client'
import { DEF, useStore } from '../store/useStore.js'
import { activitiesOf, withActivity } from '../lib/activities.js'

const mocks = vi.hoisted(() => ({
  MOBILE: true,
  readDayWorkouts: vi.fn(),
  toast: vi.fn(),
}))

vi.mock('../lib/mobile.js', async importOriginal => {
  const actual = await importOriginal()
  return {
    ...actual,
    get MOBILE() { return mocks.MOBILE },
  }
})
vi.mock('../lib/health-sync.js', async importOriginal => {
  const actual = await importOriginal()
  return {
    ...actual,
    readDayWorkouts: (...args) => mocks.readDayWorkouts(...args),
  }
})
vi.mock('../store/useUI.js', () => {
  const snap = () => ({ toast: mocks.toast, openSheet: vi.fn() })
  const useUI = selector => (selector ? selector(snap()) : snap())
  useUI.getState = snap
  return { useUI }
})

import { ActivityLog, ActivityRow } from './ActivitySheet.jsx'

globalThis.IS_REACT_ACT_ENVIRONMENT = true

const clone = v => JSON.parse(JSON.stringify(v))
const at = (iso, h, m = 0) => new Date(`${iso}T${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:00`).getTime()

let host, root, close
const flush = async () => {
  await act(async () => { await Promise.resolve(); await Promise.resolve() })
}
const mount = async (props = {}) => {
  await act(async () => { root.render(<ActivityLog day="2026-11-21" close={close} {...props} />) })
  await flush()
}
const sportBtn = label => [...host.querySelectorAll('.rec-kinds button')].find(b => b.textContent.includes(label))
const chipBtn = label => [...host.querySelectorAll('button.chip')].find(b => b.textContent.trim() === label)
const saveBtn = () => [...host.querySelectorAll('button')].find(b => b.textContent.trim() === 'Save' || b.textContent.trim().startsWith('Log '))

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(at('2026-11-21', 20, 0))
  mocks.MOBILE = true
  mocks.readDayWorkouts.mockReset()
  mocks.toast.mockReset()
  close = vi.fn()
  const S = clone(DEF)
  S.unit = 'lb'
  S.activities = {}
  S.recoverySessions = {}
  S.workouts = []
  useStore.setState({ S, user: null })
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
})

afterEach(() => {
  act(() => root.unmount())
  host.remove()
  vi.useRealTimers()
})

describe('ActivitySheet: Rucking & Health Connect auto-detection', () => {
  it('pre-fetches all day workouts, detects Garmin Rucking with full details, allows pack weight selection, and saves cleanly', async () => {
    let resolveWorkouts
    mocks.readDayWorkouts.mockImplementation(() => new Promise(res => { resolveWorkouts = res }))

    await mount()
    expect(mocks.readDayWorkouts).toHaveBeenCalledTimes(1)
    expect(mocks.readDayWorkouts).toHaveBeenCalledWith('2026-11-21', expect.any(Object), { sports: null })
    expect(host.querySelector('.rec-checking')).toBeTruthy()
    expect(host.textContent).toContain('Checking…')

    await act(async () => { sportBtn('Rucking').click() })
    expect(host.textContent).toContain('Pack weight (optional)')
    expect(chipBtn('20 lb')).toBeTruthy()

    await act(async () => {
      resolveWorkouts({
        src: 'hc',
        records: [
          {
            id: 'garmin-ruck-1', sport: 'other', start: at('2026-11-21', 7, 15), end: at('2026-11-21', 8, 0),
            title: 'Tampa Rucking', notes: 'Weighted vest loop', origin: 'com.garmin.android.apps.connectmobile',
            km: 4.83, kcal: 420, steps: 5840, hrAvg: 134, hrMin: 96, hrMax: 158,
            elev: 64, speedAvg: 6.4, speedMax: 7.6, cadence: 124, floors: 6,
            laps: [{ sec: 900, km: 1.61 }, { sec: 910, km: 1.61 }],
          },
          {
            id: 'garmin-hike-1', sport: 'hike', start: at('2026-11-21', 15, 0), end: at('2026-11-21', 15, 40),
            origin: 'com.garmin.android.apps.connectmobile', km: 3.5, kcal: 280,
          },
        ],
      })
    })
    await flush()

    expect(host.querySelector('.rec-checking')).toBeNull()
    expect(host.textContent).toContain('From Health Connect')
    const picks = [...host.querySelectorAll('.rec-pick')]
    expect(picks).toHaveLength(2)
    // Titled Rucking session appears first, generic untitled Hike shows 'Hike' fallback label.
    expect(picks[0].textContent).toContain('Tampa Rucking')
    expect(picks[0].textContent).toContain('Garmin Connect')
    expect(picks[0].textContent).toContain('45 min')
    expect(picks[0].textContent).toContain('3 mi')
    expect(picks[0].textContent).toContain('134 bpm')
    expect(picks[1].textContent).toContain('Hike')

    // Select the Garmin Rucking session and pick 20 lb pack weight.
    await act(async () => { picks[0].click() })
    await act(async () => { chipBtn('20 lb').click() })
    expect(host.textContent).toContain('Pack weight')
    expect(host.textContent).toContain('20 lb')
    expect(host.textContent).toContain('Distance')
    expect(host.textContent).toContain('Heart rate')
    expect(host.textContent).toContain('Splits')
    expect(host.querySelector('textarea').value).toBe('Weighted vest loop')

    await act(async () => { saveBtn().click() })
    expect(close).toHaveBeenCalledTimes(1)
    const saved = activitiesOf(useStore.getState().S)
    expect(saved).toHaveLength(1)
    expect(saved[0]).toMatchObject({
      d: '2026-11-21', sport: 'ruck', min: 45, packKg: 9.072,
      km: 4.83, kcal: 420, steps: 5840, hr: { avg: 134, min: 96, max: 158 },
      elev: 64, speed: { avg: 6.4, max: 7.6 }, cadence: 124, floors: 6,
      laps: [{ sec: 900, km: 1.61 }, { sec: 910, km: 1.61 }],
      src: 'hc', srcId: 'garmin-ruck-1', app: 'Garmin Connect',
      title: 'Tampa Rucking', note: 'Weighted vest loop',
    })
    expect(saved[0].id).toMatch(/^hc/)

    // ActivityRow displays the saved pack weight and metrics cleanly.
    await act(async () => { root.render(<ActivityRow a={saved[0]} showDate={false} />) })
    expect(host.textContent).toContain('Tampa Rucking')
    expect(host.textContent).toContain('45 min')
    expect(host.textContent).toContain('3 mi')
    expect(host.textContent).toContain('20 lb pack')
    expect(host.textContent).toContain('134 bpm')
    expect(host.textContent).toContain('Garmin Connect')
  })

  it('supports multi-select batch logging with shared pack weight and deduplicates near-start sessions', async () => {
    mocks.readDayWorkouts.mockResolvedValue({
      src: 'hc',
      records: [
        { id: 'r1', sport: 'other', title: 'Ruck 1', start: at('2026-11-21', 7, 0), end: at('2026-11-21', 7, 30), km: 3.2 },
        { id: 'r2', sport: 'other', title: 'Ruck 2', start: at('2026-11-21', 17, 0), end: at('2026-11-21', 17, 40), km: 4.0 },
        { id: 'r2-dup', sport: 'hike', title: 'Ruck 2 dup', start: at('2026-11-21', 17, 0) + 20e3, end: at('2026-11-21', 17, 40) + 20e3, km: 4.0 },
      ],
    })
    await mount()
    await act(async () => { sportBtn('Rucking').click() })
    await act(async () => { host.querySelector('.rec-select-all').click() })
    await act(async () => { chipBtn('30 lb').click() })
    expect(saveBtn().textContent).toContain('Log 3 sessions')

    await act(async () => { saveBtn().click() })
    const saved = activitiesOf(useStore.getState().S)
    expect(saved).toHaveLength(2)
    expect(saved.every(a => a.sport === 'ruck' && a.packKg === 13.608)).toBe(true)
    expect(mocks.toast).toHaveBeenCalledWith('2 activities logged. Your legs have opinions.')
  })

  it('allows converting an existing Hike to Rucking with pack weight while preserving its recorded metrics', async () => {
    const S = useStore.getState().S
    S.activities = withActivity({}, 'hc-existing', {
      d: '2026-11-21', sport: 'hike', min: 50, km: 5.0, kcal: 390, hr: { avg: 128 },
      at: at('2026-11-21', 9, 0), src: 'hc', srcId: 'g-hike-9', app: 'Garmin Connect',
    })
    useStore.setState({ S: { ...S } })

    await mount({ id: 'hc-existing' })
    expect(mocks.readDayWorkouts).not.toHaveBeenCalled()
    expect(host.textContent).toContain('Garmin Connect')
    expect(host.textContent).toContain('128 bpm')

    await act(async () => { sportBtn('Rucking').click() })
    await act(async () => { chipBtn('20 lb').click() })
    await act(async () => { saveBtn().click() })

    const saved = activitiesOf(useStore.getState().S)
    expect(saved).toHaveLength(1)
    expect(saved[0]).toMatchObject({
      id: 'hc-existing', sport: 'ruck', min: 50, packKg: 9.072, km: 5, kcal: 390,
      hr: { avg: 128 }, src: 'hc', srcId: 'g-hike-9', app: 'Garmin Connect',
    })
  })

  it('surfaces an auto-imported Health Connect "other" Workout under Rucking and upgrades it in place without duplicating', async () => {
    const start = at('2026-12-02', 14, 17)
    const S = useStore.getState().S
    // Simulate v1.4.5 Read sport auto-import of Garmin EXERCISE_TYPE_OTHER_WORKOUT (no srcId, no rich metrics).
    S.activities = withActivity({}, 'hc-legacy-dec2', {
      d: '2026-12-02', sport: 'other', min: 45, at: start, src: 'hc',
    })
    useStore.setState({ S: { ...S } })
    vi.setSystemTime(at('2026-12-08', 8, 30))

    mocks.readDayWorkouts.mockResolvedValue({
      src: 'hc',
      records: [
        {
          id: 'hc-uuid-dec2', sport: 'other', title: 'Workout',
          start, end: start + 45 * 60e3, origin: 'com.garmin.android.apps.connectmobile',
          km: 4.9, kcal: 410, steps: 5900, hrAvg: 131, elev: 55,
        },
      ],
    })

    await mount({ day: '2026-12-02' })
    await act(async () => { sportBtn('Rucking').click() })
    const picks = [...host.querySelectorAll('.rec-pick')]
    expect(picks).toHaveLength(1)
    expect(picks[0].textContent).toContain('Garmin Connect')
    expect(picks[0].textContent).toContain('45 min')
    expect(picks[0].textContent).toContain('131 bpm')

    await act(async () => { picks[0].click() })
    await act(async () => { chipBtn('20 lb').click() })
    await act(async () => { saveBtn().click() })

    const saved = activitiesOf(useStore.getState().S)
    expect(saved).toHaveLength(1)
    expect(saved[0]).toMatchObject({
      id: 'hc-legacy-dec2', sport: 'ruck', min: 45, packKg: 9.072,
      km: 4.9, kcal: 410, steps: 5900, hr: { avg: 131 }, elev: 55,
      src: 'hc', srcId: 'hc-uuid-dec2', app: 'Garmin Connect',
    })
    // Generic "Workout" title is stripped so History displays "Rucking".
    expect(saved[0].title).toBeUndefined()
  })

  it('pre-fills pack weight from the most recent logged Ruck when selecting Rucking', async () => {
    const S = useStore.getState().S
    S.activities = withActivity({}, 'prev-ruck', {
      d: '2026-11-18', sport: 'ruck', min: 40, packKg: 13.608, src: 'manual',
    })
    useStore.setState({ S: { ...S } })
    mocks.readDayWorkouts.mockResolvedValue({ src: 'hc', records: [] })

    await mount({ day: '2026-11-21' })
    await act(async () => { sportBtn('Rucking').click() })
    expect(chipBtn('30 lb')?.getAttribute('aria-pressed')).toBe('true')
  })

  it('preserves an existing user note when replacing a Health Connect hike as Rucking, and clears generic Hike title on edit', async () => {
    const start = at('2026-12-02', 9, 0)
    const S = useStore.getState().S
    S.activities = withActivity({}, 'hc-hike-note', {
      d: '2026-12-02', sport: 'hike', min: 50, at: start, src: 'hc', srcId: 'hc-uuid-hike',
      title: 'Hike', note: 'Heavy trail pack',
    })
    useStore.setState({ S: { ...S } })
    vi.setSystemTime(at('2026-12-08', 8, 30))

    mocks.readDayWorkouts.mockResolvedValue({
      src: 'hc',
      records: [
        {
          id: 'hc-uuid-hike', sport: 'hike', title: 'Hike',
          start, end: start + 50 * 60e3, origin: 'com.garmin.android.apps.connectmobile',
          km: 5.0, kcal: 380, hrAvg: 126,
        },
      ],
    })

    // 1. Replacing via fresh Log an activity -> Rucking preserves the existing user note and strips "Hike".
    await mount({ day: '2026-12-02' })
    await act(async () => { sportBtn('Rucking').click() })
    await act(async () => { host.querySelector('.rec-pick').click() })
    await act(async () => { chipBtn('20 lb').click() })
    await act(async () => { saveBtn().click() })

    let saved = activitiesOf(useStore.getState().S)
    expect(saved).toHaveLength(1)
    expect(saved[0]).toMatchObject({ id: 'hc-hike-note', sport: 'ruck', note: 'Heavy trail pack', packKg: 9.072 })
    expect(saved[0].title).toBeUndefined()

    // 2. Editing a manual pack-only ruck still displays the Pack weight spec cell.
    useStore.setState(st => ({
      S: {
        ...st.S,
        activities: withActivity(st.S.activities, 'manual-pack', {
          d: '2026-11-21', sport: 'ruck', min: 40, packKg: 13.608, src: 'manual',
        }),
      },
    }))
    await mount({ id: 'manual-pack' })
    expect(host.textContent).toContain('Pack weight')
    expect(host.textContent).toContain('30 lb')
  })
})
