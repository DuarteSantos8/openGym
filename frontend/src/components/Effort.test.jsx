// @vitest-environment happy-dom
// The finish screen's streak and points card: what the workout just finished earned, found by
// its id in the profile, and nothing at all for a workout with no set done.
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, describe, expect, it } from 'vitest'
import { FinishEffort, streakLine } from './Effort.jsx'
import { todayISO } from '../lib/format.js'

globalThis.IS_REACT_ACT_ENVIRONMENT = true
let root, el
afterEach(() => { act(() => root?.unmount()); el?.remove() })
const render = node => { el = document.createElement('div'); document.body.append(el); root = createRoot(el); act(() => root.render(node)); return el }

describe('FinishEffort', () => {
  it('shows the points the workout earned and the streak', () => {
    const today = todayISO()
    const w = { id: 'w1', d: today, entries: [{ id: '0025', sets: [{ w: 100, r: 5, done: true }, { w: 100, r: 5, done: true }] }] }
    // The profile holds a copy of it, as after a save: found by id.
    const out = render(<FinishEffort S={{ unit: 'kg', workouts: [{ ...w }] }} w={w} />)
    expect(out.textContent).toContain('+16 points') // 10 + 2 sets + 1000 kg / 250
    expect(out.textContent).toContain('1 day streak')
  })
  it('is not there for a workout without a set done', () => {
    const w = { id: 'w1', d: todayISO(), entries: [{ id: '0025', sets: [{ w: 100, r: 5 }] }] }
    expect(render(<FinishEffort S={{ workouts: [w] }} w={w} />).textContent).toBe('')
  })
  it('says what keeps the streak', () => {
    expect(streakLine({ days: 0 }, '2026-12-07')).toBe('No streak right now. A workout starts one.')
    expect(streakLine({ days: 3, until: '2026-12-07' }, '2026-12-07')).toBe('Train today to keep your streak.')
    expect(streakLine({ days: 3, until: '2026-12-09' }, '2026-12-07')).toMatch(/^Train by /)
  })
})
