// @vitest-environment happy-dom
// "Share with a friend": the sheet builds the link and hands it to the share sheet (weights and
// name only when switched on), a routine too big for a link goes as a plan file, and a link that
// comes in opens a preview whose Add puts a new routine next to the ones already there.
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

globalThis.IS_REACT_ACT_ENVIRONMENT = true

const m = vi.hoisted(() => {
  const state = { S: null, sheets: [], toasts: [], navs: [], user: null }
  state.store = () => ({
    S: state.S, user: state.user,
    update: mut => { const next = structuredClone(state.S); mut(next); state.S = next },
  })
  return state
})

vi.mock('../store/useStore.js', () => {
  const useStore = sel => (sel ? sel(m.store()) : m.store())
  useStore.getState = m.store
  return { useStore }
})
vi.mock('../store/useUI.js', () => {
  const ui = { openSheet: render => { m.sheets.push(render); return { close: vi.fn() } }, toast: msg => m.toasts.push(msg) }
  const useUI = sel => (sel ? sel(ui) : ui)
  useUI.getState = () => ui
  return { useUI }
})
vi.mock('../lib/nav.js', () => ({ nav: to => m.navs.push(to) }))

import { shareRoutineSheet, openRoutinePayload, incomingLink, _resetRoutineLinksForTests } from './RoutineShare.jsx'
import { routinePayloadFromUrl, decodePayload, encodePayload, routineLinkBundle } from '../lib/routine-link.js'
import { parsePlan } from '../lib/plan-share.js'
import { EXIDX } from '../lib/exercises.js'

const BENCH = '0025'
let host, root
const flush = () => act(async () => { for (let i = 0; i < 6; i++) await new Promise(r => setTimeout(r, 0)) })
const render = async el => { await act(async () => { root.render(el) }); await flush() }
const openSheet = async () => { const r = m.sheets.at(-1); await render(<>{r(vi.fn())}</>) }
const click = async el => { await act(async () => { el.click() }); await flush() }
const button = text => [...host.querySelectorAll('button')].find(b => b.textContent.includes(text))
const push = { id: 'r1', name: 'Push Day', ex: [{ id: BENCH, sets: 3, reps: 8, weight: 80 }] }

beforeEach(() => {
  m.S = { unit: 'kg', routines: [push], week: {}, customEx: [], workouts: [] }
  m.sheets = []; m.toasts = []; m.navs = []; m.user = { name: 'Alex' }
  _resetRoutineLinksForTests()
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
})
afterEach(() => {
  act(() => root.unmount())
  host.remove()
  delete navigator.share
})

describe('Share with a friend', () => {
  it('shares an opengym.ch/r link with a short text, without weights or name by default', async () => {
    const share = vi.fn(() => Promise.resolve())
    navigator.share = share
    shareRoutineSheet(push)
    await openSheet()
    await click(button('Share link'))
    // The link is compressed (CompressionStream), which can outlast a few ticks on a busy CI
    // runner: wait for the share sheet. A late one would land in the next test's share mock.
    await vi.waitFor(() => expect(share).toHaveBeenCalledTimes(1), { timeout: 5000 })
    const { url, text } = share.mock.calls[0][0]
    expect(text).toBe('Here’s my Push Day on Ironvane 💪')
    expect(url.startsWith('https://opengym.ch/r#1.')).toBe(true)
    const data = await decodePayload(routinePayloadFromUrl(url))
    expect(data.routines[0].ex[0].weight).toBeUndefined()
    expect(data.from).toBeUndefined()
  })

  it('takes the weights and the name along when switched on', async () => {
    const share = vi.fn(() => Promise.resolve())
    navigator.share = share
    shareRoutineSheet(push)
    await openSheet()
    const [weights, name] = host.querySelectorAll('[role="switch"]')
    await click(weights)
    await click(name)
    expect(host.querySelector('input').value).toBe('Alex')
    await click(button('Share link'))
    await vi.waitFor(() => expect(share).toHaveBeenCalledTimes(1), { timeout: 5000 })
    const data = await decodePayload(routinePayloadFromUrl(share.mock.calls[0][0].url))
    expect(data.routines[0].ex[0].weight).toBe(80)
    expect(data.from).toBe('Alex')
  })

  it.each([false, true])('an oversized share respects the Include my weights setting (%s) in the plan file', async weights => {
    const custom = { id: 'share-custom', n: 'Cable carry', bp: 'back', eq: 'cable', desc: 'My cable setup', aliases: ['Carry'] }
    const variant = { id: 'vB', name: 'B', ex: [{ id: custom.id, sets: 2, reps: 12, weight: 40, tm: 55 }] }
    const big = {
      ...push, name: 'Everything',
      ex: [...push.ex, ...Object.keys(EXIDX).slice(0, 120).map(id => ({ id, sets: 3, reps: 8, note: 'a note to make it long ' + id }))],
      variants: [variant],
    }
    m.S.customEx = [custom]
    m.S.exUnit = { [custom.id]: { unit: 'lb' } }
    const share = vi.fn()
    navigator.share = share
    const createURL = vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:x')
    const revokeURL = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {})
    const clicks = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {})
    try {
      shareRoutineSheet(big)
      await openSheet()
      if (weights) await click(host.querySelector('[role="switch"][aria-label="Include my weights"]'))
      await click(button('Share link'))
      await vi.waitFor(() => expect(clicks).toHaveBeenCalledOnce(), { timeout: 5000 })
      expect(share).not.toHaveBeenCalled()
      expect(m.toasts.at(-1)).toMatch(/plan file/)
      const data = JSON.parse(await createURL.mock.calls[0][0].text())
      const plan = parsePlan(data)
      expect(plan.name).toBe('Everything')
      expect(data.exported).toMatch(/^\d{4}-\d{2}-\d{2}$/)
      expect(data.week).toEqual({})
      expect(data.exUnit).toEqual({ [custom.id]: 'lb' })
      expect(plan.customEx[0]).toMatchObject({ n: custom.n, desc: custom.desc, aliases: custom.aliases })
      expect(plan.routines[0].variants[0]).toMatchObject({ id: 'vB', name: 'B', ex: [{ id: custom.id, sets: 2, reps: 12 }] })
      expect(data.routines[0].ex[0].weight).toBe(weights ? 80 : undefined)
      expect(data.routines[0].variants[0].ex[0].weight).toBe(weights ? 40 : undefined)
      expect(data.routines[0].variants[0].ex[0].tm).toBe(weights ? 55 : undefined)
    } finally {
      clicks.mockRestore()
      revokeURL.mockRestore()
      createURL.mockRestore()
    }
  })
})

describe('an incoming routine link', () => {
  it('opens a preview, and Add puts a new routine next to yours', async () => {
    const payload = await encodePayload(routineLinkBundle(m.S, push, { weights: true, from: 'Sam' }))
    expect(await openRoutinePayload(payload)).toBe(true)
    await openSheet()
    expect(host.textContent).toContain('Push Day')
    expect(host.textContent).toContain('From Sam')
    await click(button('Add to my routines'))
    expect(m.S.routines).toHaveLength(2)
    expect(m.S.routines[0]).toEqual(push)
    expect(m.S.routines[1].name).toBe('Push Day (from Sam)')
    expect(m.navs.at(-1)).toBe('/plan/r/' + m.S.routines[1].id)
  })

  it('warns in the preview when a variant in a link cannot be imported', async () => {
    const data = routineLinkBundle(m.S, push)
    data.routines[0].variants = [
      { id: 'base', name: 'Broken', ex: push.ex },
      { id: 'vB', name: 'B', ex: push.ex },
    ]
    expect(await openRoutinePayload(await encodePayload(data))).toBe(true)
    await openSheet()
    expect(host.textContent).toContain('Some routine variants will be left out.')
    await click(button('Add to my routines'))
    expect(m.S.routines.at(-1).variants.map(v => v.id)).toEqual(['vB'])
  })

  it('shows a friend’s own exercise as they typed it, and catalogue names in their casing', async () => {
    m.S.customEx = [{ id: 'c-turm', n: 'am Turm', bp: 'back', eq: 'cable', custom: true }]
    const pull = { id: 'r2', name: 'Pull', ex: [{ id: 'c-turm', sets: 3, reps: 10, weight: 40 }, { id: BENCH, sets: 3, reps: 8, weight: 80 }] }
    const payload = await encodePayload(routineLinkBundle(m.S, pull, { weights: true }))
    m.S.customEx = []
    expect(await openRoutinePayload(payload)).toBe(true)
    await openSheet()
    const names = [...host.querySelectorAll('.item .tt')]
    expect(names.map(n => n.textContent)).toEqual(['am Turm', 'Barbell Bench Press'])
    // no CSS on top that would title-case it again
    expect(names.every(n => !n.classList.contains('capitalize'))).toBe(true)
  })
  it('says why a broken or newer link does not open', async () => {
    expect(await openRoutinePayload('1.j.bm9wZQ')).toBe(false)
    expect(m.toasts.at(-1)).toBe('This routine link is broken or cut off.')
    expect(await openRoutinePayload('9.d.abc')).toBe(false)
    expect(m.toasts.at(-1)).toMatch(/newer Ironvane/)
    expect(m.sheets).toHaveLength(0)
  })
})

describe('links that open the app', () => {
  it('tells a friend’s routine from a whole library routine', () => {
    expect(incomingLink('https://opengym.ch/r#1.j.e30')).toEqual({ payload: '1.j.e30' })
    expect(incomingLink('https://opengym.ch/routines/bar-and-floor/')).toMatchObject({ link: { kind: 'routine', slug: 'bar-and-floor' } })
    expect(incomingLink('https://opengym.ch/routines/submit/')).toMatchObject({ link: { kind: 'page', browserUrl: 'https://opengym.ch/routines/submit/index.html' } })
    expect(incomingLink('https://lib.example/routines/a/')).toBe(null)
    expect(incomingLink('https://lib.example/routines/a/', 'https://lib.example/routines/index.json')).toMatchObject({ link: { slug: 'a' } })
    expect(incomingLink('https://opengym.ch/nfc?do=start')).toBe(null)
  })
})
