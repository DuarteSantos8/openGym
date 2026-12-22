// @vitest-environment happy-dom
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useUI } from '../store/useUI.js'
import { useStore } from '../store/useStore.js'
import { fitCells } from '../components/PhotoCompare.jsx'
import { openProgressCompare, PhotoView } from './ProgressPhotos.jsx'

const drawn = vi.hoisted(() => ({ opts: null }))
vi.mock('../lib/compare-image.js', () => ({ renderCompare: async o => { drawn.opts = o; return null } }))
vi.mock('../components/CustomMedia.jsx', async orig => ({ ...(await orig()), useMediaUrl: () => ({ url: 'blob:x' }) }))

globalThis.IS_REACT_ACT_ENVIRONMENT = true

const photo = (d, n) => ({ d, key: 'k' + n, m: { kind: 'image', hash: String(n).padStart(64, '0'), mime: 'image/jpeg', width: 3, height: 4 } })

describe('before/after compare in a right-to-left language', () => {
  let root, host
  afterEach(() => {
    act(() => root?.unmount())
    host?.remove()
    document.documentElement.removeAttribute('dir')
    useUI.getState().closeAll()
  })

  it('keeps the stage left-to-right so the handle follows the finger and "before" sits on the before photo', () => {
    document.documentElement.setAttribute('dir', 'rtl')
    openProgressCompare(photo('2026-01-01', 1), photo('2026-03-01', 2))
    const sheet = useUI.getState().sheets.at(-1)
    host = document.createElement('div')
    document.body.appendChild(host)
    root = createRoot(host)
    act(() => root.render(sheet.render(() => {})))
    const stage = host.querySelector('.pcmp-stage')
    expect(stage).not.toBeNull()
    expect(stage.getAttribute('dir')).toBe('ltr')
  })
})

describe('comparing more than two (#950)', () => {
  let root, host
  afterEach(() => { act(() => root?.unmount()); host?.remove(); useUI.getState().closeAll() })
  const mount = () => {
    const sheet = useUI.getState().sheets.at(-1)
    host = document.createElement('div'); document.body.appendChild(host); root = createRoot(host)
    act(() => root.render(sheet.render(() => {})))
  }
  it('takes up to nine, oldest first, with no slider choice past two', () => {
    const list = Array.from({ length: 11 }, (_, i) => photo('2026-0' + (9 - (i % 9)) + '-01', i + 1))
    openProgressCompare(list)
    mount()
    expect(host.textContent).not.toContain('Slider')
    expect(host.querySelector('[aria-label="Share as image"]')).not.toBeNull()
    expect(host.textContent).toContain('Drag a photo to move what shows, pinch to zoom.')   // #1315
  })
  it('two photos offer the slider and side by side', () => {
    openProgressCompare(photo('2026-03-01', 2), photo('2026-01-01', 1))
    mount()
    expect(host.textContent).toContain('Slider')
    expect(host.textContent).toContain('Side by side')
    expect(host.textContent).toContain('59 days apart')
    expect(host.textContent).not.toContain('pinch to zoom')          // the slider has no zoom
    act(() => [...host.querySelectorAll('button')].find(b => b.textContent === 'Side by side').click())
    expect(host.textContent).toContain('pinch to zoom')
  })
  it('one photo opens nothing', () => {
    const before = useUI.getState().sheets.length
    openProgressCompare([photo('2026-03-01', 2)])
    expect(useUI.getState().sheets.length).toBe(before)
  })
})

describe('the day’s weight and body fat beside a photo (#2015)', () => {
  let root, host, before, size
  beforeEach(() => {
    localStorage.clear()
    before = useStore.getState().S
    useStore.setState({ S: { ...before, unit: 'kg', bodyweight: [{ d: '2026-01-01', w: 82.4 }, { d: '2026-03-01', w: 80 }], measurements: [{ d: '2026-03-01', bodyFat: 17.8 }] } })
    // the stage has no size without a layout, and nothing is drawn into a stage of none
    size = ['clientWidth', 'clientHeight'].map(k => [k, Object.getOwnPropertyDescriptor(HTMLElement.prototype, k)])
    for (const [k] of size) Object.defineProperty(HTMLElement.prototype, k, { configurable: true, get: () => 320 })
  })
  afterEach(() => {
    act(() => root?.unmount()); host?.remove(); useUI.getState().closeAll()
    for (const [k, d] of size) { if (d) Object.defineProperty(HTMLElement.prototype, k, d); else delete HTMLElement.prototype[k] }
    useStore.setState({ S: before })
  })
  const mount = el => { host = document.createElement('div'); document.body.appendChild(host); root = createRoot(host); act(() => root.render(el)) }
  const toggle = () => host.querySelector('[aria-label="Weight and body fat"]')
  const pills = () => [...host.querySelectorAll('.pp-pill')].map(p => [...p.querySelectorAll('.pp-stat')].map(x => x.textContent))

  const caps = () => [...host.querySelectorAll('.pcmp-cap')].map(p => [...p.querySelectorAll('.pp-stat')].map(x => x.textContent))

  it('is shorter in three columns, and the photos leave room for it', () => {
    openProgressCompare([photo('2026-01-01', 1), photo('2026-02-01', 3), photo('2026-03-01', 2)])
    mount(useUI.getState().sheets.at(-1).render(() => {}))
    expect(caps()).toEqual([['82.4 kg'], [], ['80 kg', '17.8%']])
    expect([...host.querySelectorAll('.pcmp-cap b')]).toHaveLength(3)
    expect(fitCells([3], 0.75, 320, 100, 40).h).toBeCloseTo(60)
    expect(fitCells([1, 1], 1, 900, 206, 20).h).toBeCloseTo(80)
  })

  it('stands under each date in the comparison, goes with the button, and stays gone', () => {
    openProgressCompare(photo('2026-01-01', 1), photo('2026-03-01', 2))
    mount(useUI.getState().sheets.at(-1).render(() => {}))
    expect(pills()).toEqual([['82.4 kg'], ['80 kg', 'Body fat 17.8%']])
    act(() => [...host.querySelectorAll('button')].find(b => b.textContent === 'Side by side').click())
    // side by side they stand under the photos, not on them (QA 1.4.8), the date with them
    expect(pills()).toEqual([])
    expect(caps()).toEqual([['82.4 kg'], ['80 kg', 'Body fat 17.8%']])
    expect(host.querySelector('.pcmp-cap').closest('.pcmp-cell')).toBeNull()
    act(() => toggle().click())
    expect(toggle().getAttribute('aria-pressed')).toBe('false')
    expect(caps()).toEqual([])
    expect(pills()).toEqual([[], []])
    act(() => root.unmount()); host.remove()
    mount(<PhotoView p={photo('2026-03-01', 2)} close={() => {}} />)
    expect(host.querySelector('.pp-stats')).toBeNull()
  })

  it('is never in the picture that is shared', async () => {
    openProgressCompare(photo('2026-01-01', 1), photo('2026-03-01', 2))
    mount(useUI.getState().sheets.at(-1).render(() => {}))
    await act(async () => { host.querySelector('[aria-label="Share as image"]').click(); await new Promise(r => setTimeout(r, 50)) })
    await vi.waitFor(() => expect(drawn.opts).not.toBeNull())
    expect(JSON.stringify(drawn.opts)).not.toMatch(/kg|%|82|17\.8/)
  })

  it('is a line under a photo seen on its own, and no button when the day has neither', () => {
    mount(<PhotoView p={photo('2026-03-01', 2)} close={() => {}} />)
    expect(host.querySelector('.pp-stats').textContent).toBe('80 kg · Body fat 17.8%')
    act(() => root.unmount()); host.remove()
    mount(<PhotoView p={photo('2026-02-01', 3)} close={() => {}} />)
    expect(host.querySelector('.pp-stats')).toBeNull()
    expect(toggle()).toBeNull()
  })
})
