// @vitest-environment happy-dom
// Dark animations (index.css html[data-media="dark"] ... .cat): only the catalogue's own pictures
// carry .cat, wherever they show (the big picture and the list thumbnails), so the inversion never
// reaches a photo or video of the user's own.
import { readFileSync } from 'node:fs'
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import Media, { Thumb } from './Media.jsx'

globalThis.IS_REACT_ACT_ENVIRONMENT = true

const mocks = vi.hoisted(() => {
  const state = { S: { gifSize: 'full' } }
  state.snapshot = () => ({ S: state.S, update: mut => { const n = structuredClone(state.S); mut(n); state.S = n } })
  return state
})
vi.mock('../store/useStore.js', () => {
  const useStore = selector => selector(mocks.snapshot())
  useStore.getState = mocks.snapshot
  return { useStore }
})

const EX = { id: 'bench', n: 'bench press', gif: 'bench.gif', img: 'bench.jpg' }
const OWN = { id: 'c-1', custom: true, n: 'my move' }

let host, root
beforeEach(() => {
  window.happyDOM.settings.disableIframePageLoading = true
  mocks.S = { gifSize: 'full' }
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
})
afterEach(() => {
  act(() => root.unmount())
  host.remove()
})

describe('catalogue media is marked for Dark animations', () => {
  it('the exercise picture (sheet, workout, preview)', () => {
    act(() => root.render(<Media ex={EX} />))
    expect(host.querySelector('.exmedia.cat img')).not.toBeNull()
  })
  it('the compact and minimizable pictures too', () => {
    act(() => root.render(<><Media ex={EX} compact /><Media ex={EX} minimizable /></>))
    expect(host.querySelectorAll('.exmedia.cat')).toHaveLength(2)
  })
  it('the list thumbnail', () => {
    act(() => root.render(<Thumb ex={EX} />))
    expect(host.querySelector('img.thumb.cat')).not.toBeNull()
  })
  it('the inverted element is white itself, so what it paints comes out as the dark tile', () => {
    const css = readFileSync('src/index.css', 'utf8')
    const rules = [...css.matchAll(/((?::root\[data-media="dark"\][^,{]+,?\s*)+)\{([^}]*)\}/g)].map(m => [m[1], m[2]])
    const inverted = rules.filter(([, body]) => body.includes('invert(')).map(([sel]) => sel).join()
    expect(inverted).toContain('img.thumb.cat')
    const dark = rules.filter(([, body]) => body.includes('background:#1a1a1a')).map(([sel]) => sel).join()
    expect(dark).toContain('.exmedia.cat')
    expect(dark).not.toMatch(/thumb|cat video/)
  })
  it('never a custom exercise of your own', () => {
    act(() => root.render(<><Thumb ex={OWN} /><Media ex={OWN} /></>))
    expect(host.querySelector('.cat')).toBeNull()
  })
})
