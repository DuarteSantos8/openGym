// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { useUI } from '../store/useUI.js'
import { useStore } from '../store/useStore.js'
import HeatBar, { heatOf } from './HeatBar.jsx'

globalThis.IS_REACT_ACT_ENVIRONMENT = true
let host, root
beforeEach(() => { host = document.body.appendChild(document.createElement('div')); root = createRoot(host) })
afterEach(() => { act(() => { root.unmount(); useUI.setState({ timer: null }) }); host.remove() })
const rest = over => ({ id: 1, left: 60, total: 120, endsAt: Date.now() + 60_000, forIdx: 0, ...over })

describe('heatOf', () => {
  it('is the share of the rest that is left', () => {
    expect(heatOf(rest(), 0)).toBe(0.5)
    expect(heatOf(rest({ left: 120 }), 0)).toBe(1)
    expect(heatOf(rest({ left: 135 }), 0)).toBe(1)
  })
  it('keeps the heat of a paused rest', () => { expect(heatOf(rest({ paused: true }), 0)).toBe(0.5) })
  it('is cold without a rest, when ready, for another exercise and between two sides', () => {
    expect(heatOf(null, 0)).toBe(0)
    expect(heatOf(rest({ ready: true, left: 0 }), 0)).toBe(0)
    expect(heatOf(rest(), 1)).toBe(0)
    expect(heatOf(rest({ kind: 'switch' }), 0)).toBe(0)
    expect(heatOf(rest({ total: 0 }), 0)).toBe(0)
  })
})

describe('HeatBar', () => {
  const mount = props => act(() => root.render(<HeatBar entryIdx={0} kind="pairs" plates={[25, 5]} max={25} {...props} />))
  const glow = () => Number(host.querySelector('.iv-heat-glow').style.opacity)
  it('draws the same plates cold and hot, on both sides, hidden from screen readers', () => {
    mount()
    expect(host.querySelectorAll('.cold .iv-sleeve')).toHaveLength(2)
    expect(host.querySelectorAll('.cold i')).toHaveLength(4)
    expect(host.querySelectorAll('.hot i')).toHaveLength(4)
    expect(host.querySelector('.iv-heat').getAttribute('aria-hidden')).toBe('true')
  })
  it('draws one sleeve for a single stack', () => {
    mount({ kind: 'single' })
    expect(host.querySelectorAll('.cold .iv-sleeve')).toHaveLength(1)
  })
  it('in Glass the rest is a level that sinks while its picture stays put', () => {
    const [glowAt, fillAt] = [() => host.querySelector('.iv-heat-glow').style.transform, () => host.querySelector('.iv-heat-glow>div').style.transform]
    mount()
    expect(glowAt()).toBe('translateY(100%)')
    act(() => useUI.setState({ timer: rest({ left: 90 }) }))
    expect([glowAt(), fillAt()]).toEqual(['translateY(25%)', 'translateY(-25%)'])
  })
  it('follows the rest: hot on a logged set, longer with added time, cold on skip', () => {
    act(() => useStore.setState(s => ({ S: { ...s.S, look: 'bold' } })))
    mount()
    expect(glow()).toBe(0)
    act(() => useUI.setState({ timer: rest({ left: 30 }) }))
    expect(glow()).toBe(0.25)
    act(() => useUI.setState({ timer: rest({ left: 90 }) }))
    expect(glow()).toBe(0.75)
    act(() => useUI.setState({ timer: null }))
    expect(glow()).toBe(0)
  })
})
