// @vitest-environment happy-dom
// #930: Start can pick which workout, today's first; #976: a planned session can open on a preview
// with Start at its foot. Neither starts anything on its own.
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DEF, useStore } from '../store/useStore.js'
import { useUI } from '../store/useUI.js'
import { bindUI } from './ui.jsx'
import { todayISO } from '../lib/format.ts'

const started = vi.hoisted(() => [])
const menus = vi.hoisted(() => [])
vi.mock('../sheets.jsx', () => ({ startFlow: (ids, opts) => started.push(opts?.lead ? { ids, lead: opts.lead.ex.map(x => x.id) } : opts?.gymAsked ? { ids, gymAsked: true } : ids), menuSheet: m => menus.push(m), logPastWorkoutSheet: (...a) => logged.push(['past', ...a]) }))
const logged = vi.hoisted(() => [])
vi.mock('./ActivitySheet.jsx', () => ({ activitySheet: o => logged.push(['activity', o]) }))
vi.mock('./RecoverySheet.jsx', () => ({ recoverySheet: o => logged.push(['recovery', o]) }))
import { startPickerSheet, startOrPreview, previewSheet } from './StartSheets.jsx'
import TabBar, { START_HOLD_MS } from './TabBar.jsx'

const navs = vi.hoisted(() => [])
vi.mock('../lib/nav.js', () => ({ navToWorkout: () => navs.push('/workout'), nav: to => navs.push(to), closeThenNav: (close, to) => { close(); navs.push(to) } }))
vi.mock('react-router-dom', () => ({ useNavigate: () => () => {}, useLocation: () => ({ pathname: '/home' }) }))

bindUI(useUI)
globalThis.IS_REACT_ACT_ENVIRONMENT = true
let host, root
const wd = new Date(todayISO() + 'T12:00:00').getDay()
beforeEach(() => {
  started.length = 0
  menus.length = 0
  logged.length = 0
  const S = structuredClone(DEF)
  S.routines = [
    { id: 'push', name: 'Push', emoji: null, ex: [{ id: '0025', sets: 3, reps: 8, w: 60 }] },
    { id: 'pull', name: 'Pull', emoji: null, ex: [{ id: '0027', sets: 3, reps: 10 }] },
    { id: 'mob', name: 'Morning mobility', emoji: null, ex: [{ id: '1162', sets: 2, reps: 12 }] },
  ]
  S.week = { [wd]: ['push'], [(wd + 1) % 7]: ['pull'] }
  S.weighIn = false
  useStore.setState({ S, user: { id: 1, name: 'x' } })
  useUI.setState({ sheets: [], toastMsg: '' })
  host = document.createElement('div'); document.body.append(host); root = createRoot(host)
})
afterEach(() => { act(() => root.unmount()); host.remove() })
const renderTop = () => { const sh = useUI.getState().sheets.at(-1); act(() => root.render(sh.render(() => useUI.getState().closeSheet(sh.id)))) }
const rowTitles = sel => [...host.querySelectorAll(sel + ' .lrow-t')].map(e => e.textContent)
const click = text => act(() => [...host.querySelectorAll('button')].find(b => b.textContent.trim() === text || b.querySelector('.lrow-t')?.textContent === text).click())

describe('the start picker (#930)', () => {
  it('has today first, then every other routine (unscheduled ones too), then freestyle', () => {
    startPickerSheet(); renderTop()
    expect(rowTitles('.start-today')).toEqual(['Push'])
    const all = rowTitles('.menu-list')
    expect(all).toEqual(['Push', 'Pull', 'Morning mobility', 'Freestyle workout (pick as you go)', 'Log an activity', 'Log recovery', 'Log a past workout'])
    click('Morning mobility')
    expect(started).toEqual([['mob']])
    expect(useUI.getState().sheets).toHaveLength(0)
  })
  it('logs an activity or recovery for today (#1545), so a rotation reaches them from Home too', () => {
    act(() => useStore.getState().update(s => { s.scheduleMode = 'rotation' }))
    startPickerSheet(); renderTop()
    expect(rowTitles('.start-log')).toEqual(['Log an activity', 'Log recovery', 'Log a past workout'])
    click('Log an activity')
    expect(logged).toEqual([['activity', { day: todayISO() }]])
    expect(useUI.getState().sheets).toHaveLength(0)
    startPickerSheet(); renderTop()
    click('Log recovery')
    expect(logged.at(-1)).toEqual(['recovery', { day: todayISO() }])
    expect(useUI.getState().sheets).toHaveLength(0)
    startPickerSheet(); renderTop()
    click('Log a past workout')
    expect(logged.at(-1)).toEqual(['past'])
    expect(useUI.getState().sheets).toHaveLength(0)
    expect(started).toEqual([])
  })
  it('the Start tab: a tap starts today, a long press opens the picker, "Let me pick" asks every time', () => {
    vi.useFakeTimers()
    try {
      const onStart = vi.fn(), onPick = vi.fn()
      const btn = () => host.querySelector('[data-tour="start"]')
      act(() => root.render(<TabBar onStart={onStart} onPick={onPick} />))
      act(() => btn().click())
      expect(onStart).toHaveBeenCalledWith(['push'])
      act(() => btn().dispatchEvent(new PointerEvent('pointerdown', { bubbles: true })))
      act(() => vi.advanceTimersByTime(START_HOLD_MS + 10))
      expect(onPick).toHaveBeenCalledTimes(1)
      act(() => btn().dispatchEvent(new PointerEvent('pointerup', { bubbles: true })))
      act(() => btn().click())   // the release of the hold starts nothing
      expect(onStart).toHaveBeenCalledTimes(1)
      act(() => useStore.getState().update(s => { s.startPick = 'ask' }))
      act(() => btn().click())
      expect(onPick).toHaveBeenCalledTimes(2)
      expect(onStart).toHaveBeenCalledTimes(1)
    } finally { vi.useRealTimers() }
  })
})

describe('the preview (#976)', () => {
  it('starts at once with the setting off, and previews with it on', () => {
    startOrPreview(['push'])
    expect(started).toEqual([['push']])
    act(() => useStore.getState().update(s => { s.previewStart = true }))
    startOrPreview(['push'])
    expect(started).toHaveLength(1)
    renderTop()
    expect(host.querySelector('h3').textContent).toBe('Push')
    const items = [...host.querySelectorAll('.preview-list li')]
    expect(items).toHaveLength(1)
    expect(items[0].querySelector('.lrow-s').textContent).toMatch(/^3 sets · /)
    click('Start Push')
    expect(started).toEqual([['push'], ['push']])
  })
  // #1856: each exercise with its picture, as the library shows it; an unknown one the plain tile.
  it('shows each exercise’s picture beside it, and the plain tile for one without', () => {
    act(() => useStore.getState().update(s => {
      s.routines.push({ id: 'mix', name: 'Mix', emoji: null, ex: [{ id: '0025', sets: 3, reps: 8 }, { id: 'no-such-exercise', sets: 1, reps: 5 }] })
    }))
    previewSheet(['mix']); renderTop()
    const items = [...host.querySelectorAll('.preview-list li')]
    expect(items).toHaveLength(2)
    for (const li of items) expect(li.querySelectorAll(':scope > .thumb')).toHaveLength(1)
    expect(items[0].querySelector('img.thumb').getAttribute('alt')).toBe('')
    expect(items[1].querySelector('.thumb.thumb-x')).not.toBeNull()
    expect(items[1].querySelector('.lrow-s').textContent).toMatch(/^1 set · /)
    expect(items[0].querySelector('button')).toBeNull()
  })
  // QA 1.4.7 (build 86): "6 sets · 0:45" for a hold planned 3 × 0:45 per side.
  it('counts a per-side hold by its sets, not its left and right rows', () => {
    act(() => useStore.getState().update(s => {
      s.routines.push({ id: 'hold', name: 'Hold', emoji: null, ex: [{ id: '0464', mode: 'time', side: true, sets: 3, sec: 45 }] })
    }))
    previewSheet(['hold']); renderTop()
    const line = host.querySelector('.preview-list li .lrow-s').textContent
    expect(line).toMatch(/^3 sets · 0:45 · per side/)
  })
  it('says how long it takes: the plan’s estimate, then your own last sessions (1.4.9)', () => {
    const time = () => host.querySelector('.preview-time').textContent
    previewSheet(['push']); renderTop()
    expect(time()).toBe(' · About 5 min')
    const w = (n, min) => ({ id: 'w' + n, d: '2026-11-0' + n, start: Date.parse(`2026-11-0${n}T17:00:00Z`), end: Date.parse(`2026-11-0${n}T17:00:00Z`) + min * 60000, routineIds: ['push'], entries: [] })
    act(() => useStore.setState(st => ({ S: { ...st.S, workouts: [w(1, 50), w(2, 52), w(3, 70)] } })))
    renderTop()
    expect(time()).toBe(' · Usually 52 min')
    previewSheet(['pull']); renderTop()
    expect(time()).toMatch(/^ · About/)
  })
  it('marks the exercises of a superset', () => {
    act(() => useStore.getState().update(s => {
      s.routines.push({ id: 'ss', name: 'Pairs', emoji: null, ex: [{ id: '0025', sets: 3, reps: 8, sg: 'g1' }, { id: '0652', sets: 3, reps: 8, sg: 'g1' }, { id: '0334', sets: 3, reps: 8 }] })
    }))
    previewSheet(['ss']); renderTop()
    const lines = [...host.querySelectorAll('.preview-list li .lrow-s')].map(x => x.textContent)
    expect(lines[0]).toMatch(/^Superset · 3 sets/)
    expect(lines[1]).toMatch(/^Superset · 3 sets/)
    expect(lines[2]).toMatch(/^3 sets/)
  })
  it('Start resumes a workout that began while the preview was open, instead of replacing it', () => {
    started.length = 0; navs.length = 0
    previewSheet(['push']); renderTop()
    useStore.setState(st => ({ S: { ...st.S, active: { id: 'w', name: 'Watch', start: 1, cur: 0, entries: [] } } }))
    click('Start Push')
    expect(started).toEqual([])
    expect(navs).toEqual(['/workout'])
  })
  it('can swap to another workout from the preview', () => {
    previewSheet(['pull']); renderTop()
    click('Choose a different workout')
    renderTop()
    expect(host.querySelector('h3').textContent).toBe('What are we training?')
  })
})

describe('Edit for today from the preview (1.4.8, lib/day-edit.ts)', () => {
  const editToday = (rid, ex) => useStore.setState(st => ({ S: { ...st.S, dayEdits: { [todayISO()]: { [rid]: { ex, at: 1 } } } } }))
  it('shows the day\'s edited exercises with the marker, and Start starts that routine', () => {
    editToday('push', [{ id: '0027', sets: 4, reps: 6 }, { id: '0025', sets: 2, reps: 5 }])
    previewSheet(['push']); renderTop()
    expect(host.querySelectorAll('.preview-list li')).toHaveLength(2)
    expect(host.querySelector('.day-edited').textContent).toContain('edited for today')
    click('Start Push')
    expect(started).toEqual([['push']])
  })
  it('no marker without an edit; Edit for today opens the routine\'s day editor', () => {
    navs.length = 0
    previewSheet(['push']); renderTop()
    expect(host.querySelector('.day-edited')).toBeNull()
    click('Edit for today')
    expect(navs).toEqual([`/plan/r/push/day/${todayISO()}`])
    expect(useUI.getState().sheets).toHaveLength(0)
  })
  it('a combined session asks which routine first', () => {
    navs.length = 0
    editToday('pull', [{ id: '0027' }])
    previewSheet(['push', 'pull']); renderTop()
    click('Edit for today')
    expect(menus).toHaveLength(1)
    expect(menus[0].items.map(i => i.label)).toEqual(['Push', 'Pull'])
    expect(menus[0].items[1].sub).toContain('edited for today')
    // `to` rather than a nav of its own: the menu closes and hands its history entry over (ui-3).
    expect(menus[0].items[1].to).toBe(`/plan/r/pull/day/${todayISO()}`)
  })
})

describe('the exercises you didn’t get to (#985)', () => {
  const yesterday = () => { const d = new Date(todayISO() + 'T12:00:00'); d.setDate(d.getDate() - 1); return d.toISOString().slice(0, 10) }
  const leftPull = () => useStore.setState(st => ({ S: { ...st.S,
    routines: st.S.routines.map(r => (r.id === 'pull' ? { ...r, ex: [{ id: '0027' }, { id: '0029' }, { id: '0031' }] } : r)),
    workouts: [{ id: 'w9', d: yesterday(), start: 1, routineIds: ['pull'], entries: [{ id: '0027', rid: 'pull', sets: [{ w: 40, r: 10, done: true }] }] }] } }))

  it('Start asks once: with them first, then today; the answer is remembered', () => {
    leftPull()
    startOrPreview(['push'])
    expect(started).toEqual([])
    const m = menus.at(-1)
    expect(m.title).toBe('You didn’t get to 2 exercises last time')
    expect(m.items[0].label).toBe('Start with the 2 exercises you didn’t get to')
    m.items[0].onClick()
    expect(started).toEqual([{ ids: ['push'], lead: ['0029', '0031'] }])
    expect(useStore.getState().S.leftoverSeen).toBe('w9')
    startOrPreview(['push'])
    expect(started.at(-1)).toEqual(['push'])                 // no second ask
    expect(menus).toHaveLength(1)
  })

  it('"Just today’s plan" lets them go, and today’s own routine is never offered twice', () => {
    leftPull()
    startOrPreview(['pull'])                                    // the same routine again: it has them anyway
    expect(menus).toHaveLength(0)
    expect(started).toEqual([['pull']])
    startOrPreview(['push'])
    menus.at(-1).items[1].onClick()
    expect(started.at(-1)).toEqual(['push'])
    expect(useStore.getState().S.leftoverSeen).toBe('w9')
  })

  it('the picker offers them on top, then today', () => {
    leftPull()
    startPickerSheet(); renderTop()
    expect(host.textContent).toContain('Start with the 2 exercises you didn’t get to')
    expect(host.textContent).toContain('then Push')
    click('Start with the 2 exercises you didn’t get to')
    expect(started).toEqual([{ ids: ['push'], lead: ['0029', '0031'] }])
  })
})

describe('ask which gym when I start (#2014)', () => {
  const gyms = (n = 2) => act(() => useStore.getState().update(s => {
    s.askGym = true
    s.equipProfiles = [{ id: 'g1', name: 'Home', equipment: [], plates: {} }, { id: 'g2', name: 'Big gym', equipment: [], plates: { kg: { 25: 3 } } }].slice(0, n)
    s.activeEquipId = 'g1'; s.invGym = 'g1'
  }))
  const gymRow = name => [...host.querySelectorAll('.ask-gym')].find(b => b.textContent === name)

  it('asks before the preview, switches to the answer and goes on, once', () => {
    gyms()
    act(() => useStore.getState().update(s => { s.previewStart = true }))
    startOrPreview(['push'])
    renderTop()
    expect(host.querySelector('h3').textContent).toBe('Where are you training?')
    expect(gymRow('Home').getAttribute('aria-current')).toBe('true')
    act(() => gymRow('Big gym').click())
    expect(useStore.getState().S.activeEquipId).toBe('g2')
    expect(useStore.getState().S.plates.kg[25]).toBe(3)
    expect(started).toEqual([])
    renderTop()                                                // the preview, built for that gym
    click('Start Push')
    expect(started).toEqual([{ ids: ['push'], gymAsked: true }])
  })
  it('"Choose a different workout" on the preview does not ask again', () => {
    gyms()
    act(() => useStore.getState().update(s => { s.previewStart = true }))
    previewSheet(['push'], { gymAsked: true }); renderTop()
    click('Choose a different workout'); renderTop()
    click('Freestyle workout (pick as you go)')
    expect(started).toEqual([{ ids: [], gymAsked: true }])
  })
  it('Cancel starts nothing and changes nothing', () => {
    gyms()
    startOrPreview(['push']); renderTop()
    click('Cancel')
    expect(started).toEqual([])
    expect(useUI.getState().sheets).toHaveLength(0)
    expect(useStore.getState().S.activeEquipId).toBe('g1')
  })
  it('stays out of the way with one gym, or with the switch off', () => {
    gyms(1)
    startOrPreview(['push'])
    gyms()
    act(() => useStore.getState().update(s => { delete s.askGym }))
    startOrPreview(['pull'])
    expect(started).toEqual([['push'], ['pull']])
  })
})

it('the start picker keeps folders together, the archive last and folded (#2091)', () => {
  act(() => useStore.getState().update(s => { s.routines[1].folder = 'Archive'; s.routines[2].folder = 'Feel good' }))
  startPickerSheet(); renderTop()
  expect([...host.querySelectorAll('.plan-folder .grow')].map(e => e.textContent)).toEqual(['Feel good', 'Archive'])
  expect(rowTitles('.rgroups')).toEqual(['Morning mobility'])
})
