// @vitest-environment happy-dom
// The search words of 5,600 exercises are built when the search field is tapped, not each time the
// Exercises tab opens (1.4.9): a third of the tab's work, for nothing when nobody searches.
import React, { act } from 'react'
import { expect, it, vi } from 'vitest'
import { createRoot } from 'react-dom/client'
import { MemoryRouter } from 'react-router-dom'

const warm = vi.hoisted(() => vi.fn())
vi.mock('../lib/exercises.ts', async orig => ({ ...(await orig()), warmSearch: warm }))
import { DEF, useStore } from '../store/useStore.js'
import { CATALOGUE, normalizeStr } from '../lib/exercises.ts'
import Library from './Library.jsx'

globalThis.IS_REACT_ACT_ENVIRONMENT = true
it('waits for the search field', () => {
  useStore.setState({ S: { ...JSON.parse(JSON.stringify(DEF)), customEx: [{ id: 'mine', n: 'Garage press', bp: 'chest', tg: 'pectorals', eq: 'barbell' }] }, user: null })
  const host = document.body.appendChild(document.createElement('div')), root = createRoot(host)
  act(() => root.render(<MemoryRouter><Library /></MemoryRouter>))
  expect(warm).not.toHaveBeenCalled()
  act(() => host.querySelector('.search input').focus())
  expect(warm).toHaveBeenCalledTimes(1)
  // Everything that can be found, your own exercises too.
  expect(warm.mock.calls[0][0].length).toBeGreaterThan(5000)
  expect(warm.mock.calls[0][0].some(e => e.id === 'mine')).toBe(true)
  act(() => root.unmount())
  host.remove()
}, 60000)
it('a name made ready for the search once is ready (the words of an exercise lean on it)', () => {
  expect(CATALOGUE.filter(e => normalizeStr(normalizeStr(e.n)) !== normalizeStr(e.n))).toEqual([])
})
