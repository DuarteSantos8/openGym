// @vitest-environment happy-dom
// Log a past workout from text (R5): the sheet where the text is pasted or typed, and the review of
// what each line was read as, before anything is logged.
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useStore } from '../store/useStore.js'
import { fmtDate } from '../lib/format.js'
import LogFromText from './LogFromText.jsx'

const deferredPreview = vi.hoisted(() => ({ frozen: null }))
vi.mock('react', async importOriginal => {
  const actual = await importOriginal()
  return {
    ...actual,
    useDeferredValue(value) {
      const deferred = actual.useDeferredValue(value)
      return deferredPreview.frozen ?? deferred
    },
  }
})

globalThis.IS_REACT_ACT_ENVIRONMENT = true
let root, host
beforeEach(() => {
  useStore.setState(s => ({ S: { ...s.S, unit: 'kg', active: null, routines: [], workouts: [], customEx: [], exAliases: {} } }))
})
afterEach(() => {
  deferredPreview.frozen = null
  act(() => root.unmount())
  host.remove()
})
function render(el) {
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
  act(() => root.render(el))
}
const button = text => [...host.querySelectorAll('button')].find(b => b.textContent.trim() === text)
const type = (el, v) => act(() => {
  Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(el, v)
  el.dispatchEvent(new Event('input', { bubbles: true }))
})
const rows = () => [...host.querySelectorAll('[data-log-text-review] [data-kind]')]

describe('log from text', () => {
  it('shows what each line was read as, and what was left out', () => {
    render(<LogFromText onPick={() => {}} onContinue={() => {}} />)
    expect(button('Continue').disabled).toBe(true)
    type(host.querySelector('textarea'), 'Squat 140x5x3\nBench 80x8, 80x7\nPull-up 10, 8\nhello 3x\nSquat 10')
    const [squat, bench, pull, bad, bare] = rows()
    expect(rows().map(r => r.dataset.kind)).toEqual(['exercise', 'exercise', 'exercise', 'unknown', 'badsets'])
    expect(squat.textContent).toContain('Barbell Full Squat')
    expect(squat.textContent).toContain('140×5, 140×5, 140×5 kg')
    expect(bench.textContent).toContain('80×8, 80×7 kg')
    // bodyweight reads as the reps, with no unit
    expect(pull.textContent).toContain('10, 8')
    expect(pull.textContent).not.toContain('kg')
    expect(bad.textContent).toContain('Not understood. Left out.')
    expect(bare.textContent).toContain('Not understood. Try 100x5 or 100x5x3.')
    expect(button('Continue').disabled).toBe(false)
  })

  it('shows cardio, a date heading and a second workout for what they are', () => {
    render(<LogFromText onPick={() => {}} onContinue={() => {}} />)
    type(host.querySelector('textarea'), '2026-09-03\n\nRun 5 km 25:00\nRun 5 km\n\n2026-09-05\nSquat 100x5')
    const [date, run, noTime, later] = rows()
    expect(rows().map(r => r.dataset.kind)).toEqual(['date', 'exercise', 'badsets', 'later'])
    // A03: this session has a day of its own to confirm, so the row no longer claims the picked
    // day; the chooser under the list is what says which day it will be logged on.
    expect(date.textContent).not.toContain('A date. The workout is logged on the day you picked.')
    expect(host.querySelectorAll('input[name="ltx-date"]').length).toBeGreaterThan(0)
    expect(run.textContent).toContain('25 min · 5 km · 5:00 /km')
    expect(run.textContent).not.toContain('kg')
    expect(noTime.textContent).toContain('Not understood. Try 30 min, or 5 km 25:00.')
    expect(later.textContent).toContain('Another workout starts here. Log it on its own.')
    expect(later.textContent).toContain('Squat 100x5')
  })

  // Review finding on PR #245: a session's chosen day used to be discarded when another tab was
  // opened, so Continue could save on a day the person had rejected.
  it("keeps a session's chosen day when another tab is opened and closed", () => {
    render(<LogFromText onPick={() => {}} onContinue={() => {}} />)
    type(host.querySelector('textarea'), '2026-09-03\n\nSquat 100x5\n\n2026-09-05\nBench 80x8')
    const radios = () => [...host.querySelectorAll('input[name="ltx-date"]')]
    const tabs = () => [...host.querySelectorAll('[role="tab"]')]
    expect(radios()).toHaveLength(2)
    act(() => { radios()[1].click() })
    expect(radios()[1].checked).toBe(true)
    act(() => { tabs()[1].click() })
    act(() => { tabs()[0].click() })
    expect(radios()[1].checked).toBe(true)
  })

  it('says when nothing was understood', () => {
    render(<LogFromText onPick={() => {}} onContinue={() => {}} />)
    type(host.querySelector('textarea'), '80x8')
    expect(host.textContent).toContain('Nothing understood yet.')
    expect(button('Continue').disabled).toBe(true)
  })

  it('lets the person choose the exercise for a name that matched none', () => {
    const onPick = vi.fn()
    render(<LogFromText onPick={onPick} onContinue={() => {}} />)
    type(host.querySelector('textarea'), 'Zzyzx frobnicate 80x8')
    expect(rows()[0].textContent).toContain('No exercise matched “Zzyzx frobnicate”. Choose one or it’s left out.')
    expect(button('Continue').disabled).toBe(true)
    act(() => button('Choose exercise').click())
    expect(onPick).toHaveBeenCalledTimes(1)
    act(() => onPick.mock.calls[0][0]({ id: '0025' }))
    expect(rows()[0].dataset.kind).toBe('exercise')
    expect(rows()[0].textContent).toContain('Barbell Bench Press')
    expect(button('Continue').disabled).toBe(false)
  })

  it('hands on what was read, and logs nothing itself', () => {
    const onContinue = vi.fn()
    render(<LogFromText onPick={() => {}} onContinue={onContinue} />)
    type(host.querySelector('textarea'), 'Push day\n\nSquat 100x5\nfelt good')
    act(() => button('Continue').click())
    const read = onContinue.mock.calls[0][0]
    expect(read.name).toBe('Push day')
    expect(read.items.find(i => i.kind === 'exercise')).toMatchObject({ id: '0043', note: 'felt good' })
    expect(useStore.getState().S.workouts).toEqual([])
    expect(useStore.getState().S.active).toBeNull()
  })
})

describe('the date the text names (A03)', () => {
  const radios = () => [...host.querySelectorAll('[data-log-text-date] input[type=radio]')]

  it('proposes the day the text names, and hands it on with Continue', () => {
    const onContinue = vi.fn()
    render(<LogFromText onPick={() => {}} onContinue={onContinue} />)
    type(host.querySelector('textarea'), '2026-09-03\n\nSquat 100x5')
    expect(host.textContent).toContain(fmtDate('2026-09-03', true, true))
    expect(host.textContent).toContain('the day the text names')
    expect(radios().map(r => r.checked)).toEqual([true, false])
    act(() => button('Continue').click())
    expect(onContinue.mock.calls[0][0]).toMatchObject({ dateChoice: 'text', chosenDate: '2026-09-03' })
    // the day picked stays one tap away
    act(() => { radios()[1].click() })
    act(() => button('Continue').click())
    expect(onContinue.mock.calls[1][0]).toMatchObject({ dateChoice: 'picked', chosenDate: null })
  })

  // Identity-anchored days replaced the days-based choice: editing a session's sets is
  // a new anchor, so the rejected day is held under the old one and the edited session
  // starts undecided. Restoring the sets brings the same anchor, and the held day, back.
  it('holds a rejected day under its anchor when its sets are edited', () => {
    const onContinue = vi.fn()
    render(<LogFromText onPick={() => {}} onContinue={onContinue} />)
    type(host.querySelector('textarea'), '2026-09-03\n\nSquat 100x5')
    expect(radios().map(r => r.checked)).toEqual([true, false])
    act(() => { radios()[1].click() })
    expect(radios()[1].checked).toBe(true)
    type(host.querySelector('textarea'), '2026-09-03\n\nSquat 100x6')
    expect(radios().map(r => r.checked)).toEqual([true, false])
    act(() => button('Continue').click())
    expect(onContinue.mock.calls[0][0]).toMatchObject({ dateChoice: 'text', chosenDate: '2026-09-03' })
    type(host.querySelector('textarea'), '2026-09-03\n\nSquat 100x5')
    expect(radios()[1].checked).toBe(true)
  })

  it('keeps the day picked when the text names none', () => {
    const onContinue = vi.fn()
    render(<LogFromText onPick={() => {}} onContinue={onContinue} />)
    type(host.querySelector('textarea'), 'Squat 100x5')
    expect(host.querySelector('[data-log-text-date]')).toBeNull()
    act(() => button('Continue').click())
    expect(onContinue.mock.calls[0][0]).toMatchObject({ dateChoice: 'picked', chosenDate: null })
  })

  it('proposes nothing for a future day, and says so', () => {
    const onContinue = vi.fn()
    render(<LogFromText onPick={() => {}} onContinue={onContinue} />)
    type(host.querySelector('textarea'), '2199-06-15\n\nSquat 100x5')
    expect(host.textContent).toContain('a day in the future')
    act(() => button('Continue').click())
    expect(onContinue.mock.calls[0][0]).toMatchObject({ dateChoice: 'picked', chosenDate: null })
  })

  it('proposes nothing when the text names two days', () => {
    const onContinue = vi.fn()
    render(<LogFromText onPick={() => {}} onContinue={onContinue} />)
    type(host.querySelector('textarea'), '2026-09-03\n2026-09-05\n\nSquat 100x5')
    expect(host.textContent).toContain('more than one day')
    act(() => button('Continue').click())
    expect(onContinue.mock.calls[0][0]).toMatchObject({ dateChoice: 'picked', chosenDate: null })
  })

  it('lets the proposed day be corrected', async () => {
    const { pickDate } = await import('./DateField.test-util.js')
    const onContinue = vi.fn()
    render(<LogFromText onPick={() => {}} onContinue={onContinue} />)
    type(host.querySelector('textarea'), '2026-09-03\n\nSquat 100x5')
    expect(pickDate(host.querySelector('[data-log-text-date] [data-datefield]'), '2026-09-04')).toBe(true)
    act(() => button('Continue').click())
    expect(onContinue.mock.calls[0][0]).toMatchObject({ dateChoice: 'text', chosenDate: '2026-09-04' })
  })

  it('says when the proposed day already has a workout', () => {
    useStore.setState(s => ({ S: { ...s.S, workouts: [{ id: 'w', d: '2026-09-03', start: 1, entries: [] }] } }))
    render(<LogFromText onPick={() => {}} onContinue={() => {}} />)
    type(host.querySelector('textarea'), '2026-09-03\n\nSquat 100x5')
    expect(host.textContent).toContain('There is already a workout on that day.')
  })
})

describe('holds per side and unfamiliar bands (A04)', () => {
  it('shows a hold per side as its exercise', () => {
    render(<LogFromText onPick={() => {}} onContinue={() => {}} />)
    type(host.querySelector('textarea'), 'Side plank, 30 seconds per side')
    expect(rows()[0].dataset.kind).toBe('exercise')
    expect(rows()[0].textContent).toContain('0:30')
  })

  it('names the unfamiliar band and offers the band editor, creating nothing itself', () => {
    const onEquipment = vi.fn()
    render(<LogFromText onPick={() => {}} onContinue={() => {}} onEquipment={onEquipment} />)
    type(host.querySelector('textarea'), 'Band pull-apart 15 × Purple')
    const row = rows()[0]
    expect(row.dataset.kind).toBe('unknown')
    expect(row.textContent).toContain('Unknown bands: Purple.')
    expect(button('Continue').disabled).toBe(true)
    act(() => button('Add bands').click())
    expect(onEquipment).toHaveBeenCalledTimes(1)
    expect(useStore.getState().S.bands || []).toEqual([])
  })
})

describe('several sessions in one text (A05)', () => {
  const text = '2026-09-03\n\nSquat 100x5\n\n2026-09-05\n\nBench 80x8'
  const tabs = () => [...host.querySelectorAll('[data-log-text-sessions] button')]

  it('cannot submit either action while a two-session preview is still showing the previous text', () => {
    const onContinue = vi.fn(), onContinueAll = vi.fn()
    const sheet = () => <LogFromText onPick={() => {}} onContinue={onContinue} onContinueAll={onContinueAll} />
    render(sheet())
    const input = host.querySelector('textarea')
    type(input, text)
    expect(button('Continue').disabled).toBe(false)
    expect(button('Log all workouts').disabled).toBe(false)

    const updated = '2026-09-02\n\nSquat 120x5\n\n2026-09-02\n\nSquat 120x5'
    deferredPreview.frozen = text
    type(input, updated)
    expect(input.value).toBe(updated)
    expect(tabs()).toHaveLength(2)
    expect(button('Continue').disabled).toBe(true)
    expect(button('Log all workouts').disabled).toBe(true)
    act(() => {
      button('Continue').click()
      button('Log all workouts').click()
    })
    expect(onContinue).not.toHaveBeenCalled()
    expect(onContinueAll).not.toHaveBeenCalled()

    deferredPreview.frozen = null
    act(() => root.render(sheet()))
    expect(button('Continue').disabled).toBe(false)
    expect(button('Log all workouts').disabled).toBe(false)
    act(() => {
      button('Continue').click()
      button('Log all workouts').click()
    })
    expect(onContinue.mock.calls[0][0].chosenDate).toBe('2026-09-02')
    expect(onContinueAll.mock.calls[0][0].map(session => session.iso)).toEqual(['2026-09-02', '2026-09-02'])
  })

  it('shows each session on its own tab, the first as before', () => {
    render(<LogFromText onPick={() => {}} onContinue={() => {}} />)
    type(host.querySelector('textarea'), text)
    expect(tabs()).toHaveLength(2)
    expect(tabs()[0].textContent).toContain('Workout 1 of 2')
    expect(tabs()[1].textContent).toContain('Workout 2 of 2')
    expect(rows().map(r => r.dataset.kind)).toEqual(['date', 'exercise', 'later'])
  })

  it('lets the second session be reviewed and corrected on its own', () => {
    const onPick = vi.fn()
    render(<LogFromText onPick={onPick} onContinue={() => {}} />)
    type(host.querySelector('textarea'), '2026-09-03\n\nSquat 100x5\n\n2026-09-05\n\nZzyzx frobnicate 80x8')
    act(() => { tabs()[1].click() })
    expect(rows().map(r => r.dataset.kind)).toEqual(['date', 'nomatch'])
    act(() => button('Choose exercise').click())
    act(() => onPick.mock.calls[0][0]({ id: '0025' }))
    expect(rows().map(r => r.dataset.kind)).toEqual(['date', 'exercise'])
    expect(rows()[1].textContent).toContain('Barbell Bench Press')
    // the first session is untouched by the correction
    act(() => { tabs()[0].click() })
    expect(rows().map(r => r.dataset.kind)).toEqual(['date', 'exercise', 'later'])
  })

  it('continues with the reviewed session only, never merged', () => {
    const onContinue = vi.fn()
    render(<LogFromText onPick={() => {}} onContinue={onContinue} />)
    type(host.querySelector('textarea'), text)
    act(() => { tabs()[1].click() })
    act(() => button('Continue').click())
    const read = onContinue.mock.calls[0][0]
    expect(read.sessionIndex).toBe(1)
    expect(read.sessions).toHaveLength(2)
    expect(read.items.map(i => i.kind)).toEqual(['date', 'exercise'])
    expect(read.items.find(i => i.kind === 'exercise')).toMatchObject({ id: '0025' })
    expect(read).toMatchObject({ date: '2026-09-05', chosenDate: '2026-09-05', dateChoice: 'text' })
  })

  it('a session with nothing understood in it cannot be continued, and loses nothing', () => {
    render(<LogFromText onPick={() => {}} onContinue={() => {}} />)
    type(host.querySelector('textarea'), '2026-09-03\n\nSquat 100x5\n\n2026-09-05\n\nblah blah 3x')
    act(() => { tabs()[1].click() })
    expect(button('Continue').disabled).toBe(true)
    expect(host.textContent).toContain('Nothing understood yet.')
    act(() => { tabs()[0].click() })
    expect(button('Continue').disabled).toBe(false)
  })

  it('a single session shows no tabs', () => {
    const onContinue = vi.fn()
    render(<LogFromText onPick={() => {}} onContinue={onContinue} />)
    type(host.querySelector('textarea'), 'Squat 100x5')
    expect(host.querySelector('[data-log-text-sessions]')).toBeNull()
    act(() => button('Continue').click())
    expect(onContinue.mock.calls[0][0]).toMatchObject({ sessionIndex: 0 })
    expect(onContinue.mock.calls[0][0].sessions).toHaveLength(1)
  })

  // Open review finding: editing a session's parsed day to match another session's used to
  // inherit that other's correction, because the choice was keyed by the parsed days plus the
  // order among the identical ones. The edited session must start undecided instead.
  it('does not inherit another session’s correction when its parsed day is edited to match', async () => {
    const { pickDate } = await import('./DateField.test-util.js')
    const onContinue = vi.fn()
    render(<LogFromText onPick={() => {}} onContinue={onContinue} />)
    type(host.querySelector('textarea'), '2026-09-03\n\nSquat 100x5\n\n2026-09-05\n\nBench 80x8')
    const tabs = () => [...host.querySelectorAll('[data-log-text-sessions] button')]
    act(() => { tabs()[1].click() })
    expect(pickDate(host.querySelector('[data-log-text-date] [data-datefield]'), '2026-09-04')).toBe(true)
    // The first session's day is edited to the second session's day.
    type(host.querySelector('textarea'), '2026-09-05\n\nSquat 100x5\n\n2026-09-05\n\nBench 80x8')
    act(() => { tabs()[0].click() })
    expect(host.querySelector('[data-log-text-date]').textContent).not.toContain(fmtDate('2026-09-04', true, true))
    act(() => button('Continue').click())
    expect(onContinue.mock.calls[0][0]).toMatchObject({ dateChoice: 'text', chosenDate: '2026-09-05' })
  })

  // Identity-anchored days replaced the days-based survival: editing a session's note,
  // name or picked exercise is a new anchor, so the correction is held under the old one
  // and the edited session starts undecided instead of inheriting it.
  it.each([
    ['its note', '2026-09-03\n\nSquat 100x5\ntired legs', '2026-09-03\n\nSquat 100x5\nfresh legs'],
    ['its name', 'Legs day\n\n2026-09-03\n\nSquat 100x5', 'Legs day two\n\n2026-09-03\n\nSquat 100x5'],
  ])('holds a session’s corrected day under its anchor when %s is edited', async (what, before, after) => {
    const { pickDate } = await import('./DateField.test-util.js')
    const onContinue = vi.fn()
    render(<LogFromText onPick={() => {}} onContinue={onContinue} />)
    void what
    type(host.querySelector('textarea'), before + '\n\n2026-09-05\n\nBench 80x8')
    expect(pickDate(host.querySelector('[data-log-text-date] [data-datefield]'), '2026-09-04')).toBe(true)
    type(host.querySelector('textarea'), after + '\n\n2026-09-05\n\nBench 80x8')
    expect(host.querySelector('[data-log-text-date]').textContent).not.toContain(fmtDate('2026-09-04', true, true))
    act(() => button('Continue').click())
    expect(onContinue.mock.calls[0][0]).toMatchObject({ dateChoice: 'text', chosenDate: '2026-09-03' })
  })

  it('holds a session’s corrected day under its anchor when an exercise is picked for it', async () => {
    const { pickDate } = await import('./DateField.test-util.js')
    const onPick = vi.fn()
    const onContinue = vi.fn()
    render(<LogFromText onPick={onPick} onContinue={onContinue} />)
    type(host.querySelector('textarea'), '2026-09-03\n\nZzyzx frobnicate 80x8')
    expect(pickDate(host.querySelector('[data-log-text-date] [data-datefield]'), '2026-09-04')).toBe(true)
    act(() => button('Choose exercise').click())
    act(() => onPick.mock.calls[0][0]({ id: '0025' }))
    expect(rows()[1].dataset.kind).toBe('exercise')
    expect(host.querySelector('[data-log-text-date]').textContent).not.toContain(fmtDate('2026-09-04', true, true))
    act(() => button('Continue').click())
    expect(onContinue.mock.calls[0][0]).toMatchObject({ dateChoice: 'text', chosenDate: '2026-09-03' })
  })

  // Review finding: correcting a later session's day and then removing an earlier session from
  // the text used to discard the correction, because the choice was looked up by array index.
  it('keeps the second session’s corrected day when the first session is removed from the text', async () => {
    const { pickDate } = await import('./DateField.test-util.js')
    const onContinue = vi.fn()
    render(<LogFromText onPick={() => {}} onContinue={onContinue} />)
    type(host.querySelector('textarea'), '2026-09-03\n\nSquat 100x5\n\n2026-09-05\n\nBench 80x8')
    act(() => { tabs()[1].click() })
    expect(pickDate(host.querySelector('[data-log-text-date] [data-datefield]'), '2026-09-04')).toBe(true)
    type(host.querySelector('textarea'), '2026-09-05\n\nBench 80x8')
    expect(host.textContent).toContain(fmtDate('2026-09-04', true, true))
    act(() => button('Continue').click())
    expect(onContinue.mock.calls[0][0]).toMatchObject({ dateChoice: 'text', chosenDate: '2026-09-04' })
  })
})

describe('several sessions logged at once (A05 continuation)', () => {
  const multi = '2026-09-03\n\nSquat 100x5\n\n2026-09-05\n\nBench 80x8'
  const tabs = () => [...host.querySelectorAll('[data-log-text-sessions] button')]
  const allButton = () => button('Log all workouts')

  it('hands every session with its resolved day when logging them all', () => {
    const onContinueAll = vi.fn()
    render(<LogFromText pickedDate="2020-01-02" onPick={() => {}} onContinue={() => {}} onContinueAll={onContinueAll} />)
    type(host.querySelector('textarea'), multi)
    expect(tabs()).toHaveLength(2)
    expect(allButton()).toBeTruthy()
    expect(allButton().disabled).toBe(false)
    act(() => { allButton().click() })
    expect(onContinueAll).toHaveBeenCalledTimes(1)
    const sessions = onContinueAll.mock.calls[0][0]
    expect(sessions).toHaveLength(2)
    expect(sessions[0]).toMatchObject({ iso: '2026-09-03' })
    expect(sessions[1]).toMatchObject({ iso: '2026-09-05' })
    expect(sessions[0].items.find(i => i.kind === 'exercise')).toMatchObject({ id: '0043' })
    expect(sessions[1].items.find(i => i.kind === 'exercise')).toMatchObject({ id: '0025' })
    expect(sessions[0].items).not.toBe(sessions[1].items)
    expect(useStore.getState().S.workouts).toEqual([])
  })

  it('falls back to the picked day when a session names none', () => {
    const onContinueAll = vi.fn()
    render(<LogFromText pickedDate="2020-01-02" onPick={() => {}} onContinue={() => {}} onContinueAll={onContinueAll} />)
    type(host.querySelector('textarea'), 'Squat 100x5\n\n2026-09-05\n\nBench 80x8')
    act(() => { allButton().click() })
    const sessions = onContinueAll.mock.calls[0][0]
    expect(sessions).toHaveLength(2)
    expect(sessions[0].iso).toBe('2020-01-02')
    expect(sessions[1].iso).toBe('2026-09-05')
  })

  // Identity-anchored days replaced immediate applying: an undecided session's rejected
  // day is held for the workflow to resolve after the decisions, not handed as its day.
  it('holds each undecided session’s own day choice for after the decisions', () => {
    const onContinueAll = vi.fn()
    render(<LogFromText pickedDate="2020-01-02" onPick={() => {}} onContinue={() => {}} onContinueAll={onContinueAll} />)
    type(host.querySelector('textarea'), multi)
    const radios = () => [...host.querySelectorAll('input[name="ltx-date"]')]
    expect(radios()).toHaveLength(2)
    act(() => { radios()[1].click() })
    act(() => { tabs()[1].click() })
    act(() => { allButton().click() })
    const sessions = onContinueAll.mock.calls[0][0]
    expect(sessions[0].iso).toBe('2026-09-03')
    expect(sessions[0].heldIso).toBe('2020-01-02')
    expect(sessions[1].iso).toBe('2026-09-05')
  })

  it('stays enabled when one session has nothing understood, handing both', () => {
    const onContinueAll = vi.fn()
    render(<LogFromText pickedDate="2020-01-02" onPick={() => {}} onContinue={() => {}} onContinueAll={onContinueAll} />)
    type(host.querySelector('textarea'), '2026-09-03\n\nSquat 100x5\n\n2026-09-05\n\nblah blah 3x')
    act(() => { tabs()[1].click() })
    expect(button('Continue').disabled).toBe(true)
    expect(allButton().disabled).toBe(false)
    act(() => { allButton().click() })
    expect(onContinueAll).toHaveBeenCalledTimes(1)
    expect(onContinueAll.mock.calls[0][0]).toHaveLength(2)
  })

  it('keeps single Continue handing only the reviewed session', () => {
    const onContinue = vi.fn()
    const onContinueAll = vi.fn()
    render(<LogFromText pickedDate="2020-01-02" onPick={() => {}} onContinue={onContinue} onContinueAll={onContinueAll} />)
    type(host.querySelector('textarea'), multi)
    act(() => { tabs()[1].click() })
    act(() => { button('Continue').click() })
    expect(onContinue).toHaveBeenCalledTimes(1)
    expect(onContinueAll).not.toHaveBeenCalled()
    const read = onContinue.mock.calls[0][0]
    expect(read.sessionIndex).toBe(1)
    expect(read.items.find(i => i.kind === 'exercise')).toMatchObject({ id: '0025' })
  })

  it('shows no Log all button for a single session', () => {
    render(<LogFromText pickedDate="2020-01-02" onPick={() => {}} onContinue={() => {}} onContinueAll={() => {}} />)
    type(host.querySelector('textarea'), 'Squat 100x5')
    expect(allButton()).toBeFalsy()
  })
})

describe('date corrections bound to identity, not to parsed days', () => {
  it('keeps a matched session’s correction when another session’s sets are edited', async () => {
    const { pickDate } = await import('./DateField.test-util.js')
    const onContinueAll = vi.fn()
    render(<LogFromText pickedDate="2020-01-02" onPick={() => {}} onContinue={() => {}} onContinueAll={onContinueAll} />)
    const first = '2026-09-03\n\nSquat 100x5\n\n2026-09-05\n\nBench 80x8'
    type(host.querySelector('textarea'), first)
    // The same text again establishes the sessions as matched.
    type(host.querySelector('textarea'), first)
    expect(pickDate(host.querySelector('[data-log-text-date] [data-datefield]'), '2026-09-04')).toBe(true)
    // Only the other session's sets change; the corrected session is untouched.
    type(host.querySelector('textarea'), '2026-09-03\n\nSquat 100x5\n\n2026-09-05\n\nBench 80x9')
    expect(host.querySelector('[data-log-text-date]').textContent).toContain(fmtDate('2026-09-04', true, true))
    act(() => { button('Log all workouts').click() })
    // The correction is kept, held against the session's identity (the text day).
    expect(onContinueAll.mock.calls[0][0][0].iso).toBe('2026-09-03')
    expect(onContinueAll.mock.calls[0][0][0].heldIso).toBe('2026-09-04')
  })

  it('never moves a correction when another session’s days come to match', async () => {
    const { pickDate } = await import('./DateField.test-util.js')
    const onContinue = vi.fn()
    render(<LogFromText onPick={() => {}} onContinue={onContinue} />)
    type(host.querySelector('textarea'), '2026-09-03\n\nSquat 100x5\n\n2026-09-05\n\nBench 80x8')
    expect(pickDate(host.querySelector('[data-log-text-date] [data-datefield]'), '2026-09-04')).toBe(true)
    // The squat session is gone; the bench session now names the squat day. Whatever the
    // dates say, the squat correction must not land on the bench session.
    type(host.querySelector('textarea'), '2026-09-03\n\nBench 80x8')
    expect(host.querySelector('[data-log-text-date]').textContent).not.toContain(fmtDate('2026-09-04', true, true))
    act(() => button('Continue').click())
    expect(onContinue.mock.calls[0][0]).toMatchObject({ chosenDate: '2026-09-03' })
  })

  it('holds an undecided session’s correction instead of applying it', async () => {
    const { pickDate } = await import('./DateField.test-util.js')
    const onContinueAll = vi.fn()
    render(<LogFromText pickedDate="2020-01-02" onPick={() => {}} onContinue={() => {}} onContinueAll={onContinueAll} />)
    type(host.querySelector('textarea'), '2026-09-03\n\nSquat 100x5\n\n2026-09-05\n\nBench 80x8')
    expect(pickDate(host.querySelector('[data-log-text-date] [data-datefield]'), '2026-09-04')).toBe(true)
    act(() => { button('Log all workouts').click() })
    const sessions = onContinueAll.mock.calls[0][0]
    // No decision yet, so the correction is held: the day stays the text day.
    expect(sessions[0].iso).toBe('2026-09-03')
    expect(sessions[0].heldIso).toBe('2026-09-04')
    expect(sessions[1].iso).toBe('2026-09-05')
  })
})
