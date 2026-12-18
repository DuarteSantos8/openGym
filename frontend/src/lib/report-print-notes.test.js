import { describe, it, expect } from 'vitest'
import { reportPrintHTML, workoutPrintHTML } from './report-print.js'

// A note on paper is plain text: the markers (**bold**, - list) never print.
const at = (iso, h = 18) => new Date(iso + `T${String(h).padStart(2, '0')}:00:00`).getTime()
const w = {
  id: 'w1', d: '2026-10-09', start: at('2026-10-09'), end: at('2026-10-09') + 3600000, name: 'Push',
  note: '**left** side\n- a',
  entries: [{ id: '0025', note: '*slow* reps', sets: [{ w: 100, r: 5, done: true }] }],
}
const S = { unit: 'kg', weekStart: 1, routines: [], week: {}, workouts: [w], bodyweight: [] }

describe('printed notes carry no markers', () => {
  it('the single-workout page: session note and exercise note', () => {
    const html = workoutPrintHTML(S, w, { owner: 'Ana' })
    expect(html).toContain('<div class="session-note">left side\n- a</div>')
    expect(html).toContain('<div class="wx-note">slow reps</div>')
    expect(html).not.toContain('**')
  })
  it('the report table: session note', () => {
    const html = reportPrintHTML(S, { range: '4w', today: '2026-10-15' })
    expect(html).toContain('left side\n- a')
    expect(html).not.toContain('**')
  })
})
