// @vitest-environment happy-dom
// components/TokenActivity.jsx: the activity log of one token, or of all of them (GET
// /api/tokens/activity), a few lines at a time. The views that hold it (ApiTokens, Assistants) test
// what the lines say; this is how it loads, pages, fails and folds.
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

globalThis.IS_REACT_ACT_ENVIRONMENT = true

const mocks = vi.hoisted(() => ({ calls: [], answers: {} }))
vi.mock('../lib/api.js', () => ({
  api: vi.fn(async path => {
    mocks.calls.push(path)
    const a = mocks.answers[path]
    return typeof a === 'function' ? a() : a ?? {}
  }),
  appBase: () => '/',
  remoteAuth: () => null,
}))

const { default: TokenActivity } = await import('./TokenActivity.jsx')

let host, root
const render = async el => { await act(async () => { root.render(el) }); await act(async () => {}) }
const click = async el => { await act(async () => { el.click() }); await act(async () => {}) }
const titles = () => [...host.querySelectorAll('.lrow-t')].map(e => e.textContent)
const byTitle = title => [...host.querySelectorAll('.lrow')].find(r => r.querySelector('.lrow-t')?.textContent === title)
const line = (id, ts, o = {}) => ({ id, ts, ev: 'write', tokenId: 't_1', tokenName: 'Claude', categories: ['plans'], keys: ['routines'], ...o })
const gate = () => { let go; const p = new Promise(r => { go = r }); return { p, go } }

beforeEach(() => {
  host = document.createElement('div'); document.body.appendChild(host); root = createRoot(host)
  mocks.calls = []; mocks.answers = {}
})
afterEach(() => { act(() => root.unmount()); document.body.innerHTML = '' })

describe('TokenActivity', () => {
  it('says it is loading until the lines come, then lists them under a heading', async () => {
    const g = gate()
    mocks.answers['/api/tokens/activity?id=t_1'] = () => g.p
    await render(<TokenActivity id="t_1" />)
    expect(titles()).toEqual(['Loading…'])
    expect(host.querySelector('.sect-t').textContent).toBe('Recent activity')
    await act(async () => { g.go({ entries: [line('a_1', 5000)], nextBefore: null }) })
    expect(titles()).toEqual(['Changed Plans & routines'])
  })

  it('takes the heading away when asked, for a sheet that has its own', async () => {
    mocks.answers['/api/tokens/activity?id=t_1'] = { entries: [], nextBefore: null }
    await render(<TokenActivity id="t_1" title={null} />)
    expect(host.querySelector('.sect-t')).toBeNull()
    expect(titles()).toEqual(['Nothing yet.'])
  })

  it('asks for every token\'s lines when it is given no id, and names whose each is', async () => {
    mocks.answers['/api/tokens/activity'] = { entries: [line('a_1', 5000, { tokenName: 'Planner' })], nextBefore: null }
    await render(<TokenActivity />)
    expect(mocks.calls).toEqual(['/api/tokens/activity'])
    expect(host.querySelector('.lrow-s').textContent).toContain('Planner')
  })

  it('pages from the cursor the server gave, else from its time, and shows a repeated line once', async () => {
    mocks.answers['/api/tokens/activity?id=t_1'] = { entries: [line('a_3', 3000), line('a_2', 2000)], nextBefore: 2000, next: '2000.a_2' }
    // the cursor may repeat a line of the millisecond it ends in (api/token-activity.js list)
    mocks.answers['/api/tokens/activity?id=t_1&before=2000.a_2'] = { entries: [line('a_2', 2000), line('a_1', 1000, { ev: 'revoke' })], nextBefore: 1000, next: '1000.a_1' }
    mocks.answers['/api/tokens/activity?id=t_1&before=1000.a_1'] = { entries: [line('a_0', 500, { ev: 'revoke' })], nextBefore: null, next: null }
    await render(<TokenActivity id="t_1" />)
    expect(titles()).toEqual(['Changed Plans & routines', 'Changed Plans & routines', 'Show more'])
    await click(byTitle('Show more'))
    expect(titles()).toEqual(['Changed Plans & routines', 'Changed Plans & routines', 'Ended', 'Show more'])
    await click(byTitle('Show more'))
    expect(titles()).toEqual(['Changed Plans & routines', 'Changed Plans & routines', 'Ended', 'Ended'])
    expect(mocks.calls).toEqual(['/api/tokens/activity?id=t_1', '/api/tokens/activity?id=t_1&before=2000.a_2', '/api/tokens/activity?id=t_1&before=1000.a_1'])
  })

  it('pages by time against a server that sends no cursor', async () => {
    mocks.answers['/api/tokens/activity?id=t_1'] = { entries: [line('a_1', 3000)], nextBefore: 3000 }
    mocks.answers['/api/tokens/activity?id=t_1&before=3000'] = { entries: [line('a_0', 2000)], nextBefore: null }
    await render(<TokenActivity id="t_1" />)
    await click(byTitle('Show more'))
    expect(titles()).toEqual(['Changed Plans & routines', 'Changed Plans & routines'])
  })

  it('keeps what it has when the next page fails, and tries that page again on a tap', async () => {
    let tries = 0
    mocks.answers['/api/tokens/activity?id=t_1'] = { entries: [line('a_2', 2000)], nextBefore: 2000 }
    mocks.answers['/api/tokens/activity?id=t_1&before=2000'] = () => { if (!tries++) throw new Error('offline'); return { entries: [line('a_1', 1000)], nextBefore: null } }
    await render(<TokenActivity id="t_1" />)
    await click(byTitle('Show more'))
    expect(titles()).toEqual(['Changed Plans & routines', 'Could not reach your server'])
    await click(byTitle('Could not reach your server'))
    expect(titles()).toEqual(['Changed Plans & routines', 'Changed Plans & routines'])
    expect(tries).toBe(2)
  })

  it('does not ask twice while a page is on its way', async () => {
    const g = gate()
    mocks.answers['/api/tokens/activity?id=t_1'] = { entries: [line('a_2', 2000)], nextBefore: 2000 }
    mocks.answers['/api/tokens/activity?id=t_1&before=2000'] = () => g.p
    await render(<TokenActivity id="t_1" />)
    await click(byTitle('Show more'))
    expect(titles()).toEqual(['Changed Plans & routines', 'Loading…'])
    await click(byTitle('Loading…'))
    expect(mocks.calls.filter(c => c.includes('before=2000'))).toHaveLength(1)
    await act(async () => { g.go({ entries: [line('a_1', 1000)], nextBefore: null }) })
    expect(titles()).toEqual(['Changed Plans & routines', 'Changed Plans & routines'])
  })

  it('shows another token\'s lines when the id changes, and drops a late answer for the old one', async () => {
    const late = gate()
    mocks.answers['/api/tokens/activity?id=t_1'] = () => late.p
    mocks.answers['/api/tokens/activity?id=t_2'] = { entries: [line('b_1', 4000, { tokenId: 't_2', ev: 'create', scopes: { workouts: 'view' } })], nextBefore: null }
    await render(<TokenActivity id="t_1" />)
    await render(<TokenActivity id="t_2" />)
    expect(titles()).toEqual(['Made'])
    await act(async () => { late.go({ entries: [line('a_9', 9000)], nextBefore: null }) })
    expect(titles()).toEqual(['Made'])
  })

  it('does not break on a line it does not know, one that is not a line, or an answer with no entries', async () => {
    mocks.answers['/api/tokens/activity?id=t_1'] = { entries: [{ id: 'x_1', ts: 1000, ev: 'something-new' }, null, 'junk', { ts: 5, ev: 'write' }], nextBefore: null }
    await render(<TokenActivity id="t_1" />)
    expect(titles()).toEqual(['something-new'])
    expect(host.textContent).not.toContain('undefined')
    mocks.answers['/api/tokens/activity?id=t_2'] = {}
    await render(<TokenActivity id="t_2" />)
    expect(titles()).toEqual(['Nothing yet.'])
  })
})

describe('TokenActivity folded away', () => {
  it('shows only a row that opens it, and asks the server only once it is opened', async () => {
    mocks.answers['/api/tokens/activity?id=t_1'] = { entries: [line('a_1', 1000)], nextBefore: null }
    await render(<TokenActivity id="t_1" collapsible />)
    const toggle = host.querySelector('button')
    expect(toggle.textContent).toContain('Recent activity')
    expect(toggle.getAttribute('aria-expanded')).toBe('false')
    expect(host.querySelector('.sect-t')).toBeNull()   // the caller's list holds it, no section of its own
    expect(mocks.calls).toEqual([])
    await click(toggle)
    expect(toggle.getAttribute('aria-expanded')).toBe('true')
    expect(titles()).toEqual(['Recent activity', 'Changed Plans & routines'])
    await click(toggle)
    expect(titles()).toEqual(['Recent activity'])
    // opened again it reads the log again: what it shows is what is there now
    await click(toggle)
    expect(mocks.calls).toEqual(['/api/tokens/activity?id=t_1', '/api/tokens/activity?id=t_1'])
  })
})
