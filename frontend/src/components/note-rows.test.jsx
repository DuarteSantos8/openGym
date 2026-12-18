// @vitest-environment happy-dom
// List rows that join a date, a length and a note with " · ": a plain note reads exactly as before,
// a formatted one shows its bold, and a calendar tooltip stays plain text.
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, describe, expect, it } from 'vitest'
import { RecoveryRow } from './RecoverySheet.jsx'
import { ActivityRow } from './ActivitySheet.jsx'
import { DayNoteRow } from '../sheets.jsx'
import { dayNoteLine } from '../lib/day-notes.js'
import { fmtDate } from '../lib/format.ts'
import { t } from '../lib/i18n.js'

globalThis.IS_REACT_ACT_ENVIRONMENT = true
let root, host
afterEach(() => { act(() => root?.unmount()); host?.remove() })
const ss = el => {
  host = document.createElement('div'); document.body.appendChild(host); root = createRoot(host)
  act(() => root.render(el))
  return host.querySelector('.ss')
}

describe('rows with a note after " · "', () => {
  it('a plain note reads exactly as the old joined string', () => {
    expect(ss(<RecoveryRow r={{ id: 'r', kind: 'sauna', d: '2026-10-09', min: 20, note: 'felt good' }} />).textContent)
      .toBe([fmtDate('2026-10-09', true), t('{0} min', 20), 'felt good'].join(' · '))
    act(() => root.unmount()); host.remove()
    expect(ss(<ActivityRow a={{ id: 'a', sport: 'run', d: '2026-10-09', min: 30, note: 'easy' }} />).textContent)
      .toBe([fmtDate('2026-10-09', true), t('{0} min', 30), 'easy'].join(' · '))
    act(() => root.unmount()); host.remove()
    expect(ss(<DayNoteRow iso="2026-10-09" note={{ text: 'Lisbon' }} />).textContent)
      .toBe([fmtDate('2026-10-09', true), 'Lisbon'].join(' · '))
  })
  it('no note adds no separator', () => {
    expect(ss(<RecoveryRow r={{ id: 'r', kind: 'sauna', d: '2026-10-09', min: 20 }} showDate={false} />).textContent)
      .toBe(t('{0} min', 20))
  })
  it('a formatted note shows bold in each row', () => {
    expect(ss(<RecoveryRow r={{ id: 'r', kind: 'sauna', d: '2026-10-09', min: 20, note: '**hot**' }} />).querySelector('strong').textContent).toBe('hot')
    act(() => root.unmount()); host.remove()
    expect(ss(<ActivityRow a={{ id: 'a', sport: 'run', d: '2026-10-09', min: 30, note: '**fast**' }} />).querySelector('strong').textContent).toBe('fast')
    act(() => root.unmount()); host.remove()
    expect(ss(<DayNoteRow iso="2026-10-09" note={{ text: '**trip**' }} />).querySelector('strong').textContent).toBe('trip')
  })
})

describe('the day note tooltip', () => {
  it('has no markers', () => {
    expect(dayNoteLine({ tag: null, text: '**Wedding**\n- a' })).toBe('Wedding\n- a')
  })
})
