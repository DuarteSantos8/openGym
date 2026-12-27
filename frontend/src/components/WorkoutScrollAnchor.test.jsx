import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { parseHTML } from 'linkedom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import WorkoutScrollAnchor from './WorkoutScrollAnchor.jsx'

let root, container, dom, scrollY, pageHeight
const height = () => pageHeight + (parseFloat(container.firstChild?.style.paddingBottom) || 0)
const tileTop = key => container.querySelector(`[data-unit-key="${key}"]`).getBoundingClientRect().top

beforeEach(() => {
  dom = parseHTML('<html><body><div id="root"></div></body></html>').window
  globalThis.window = dom
  globalThis.document = dom.document
  for (const key of ['HTMLElement', 'Node', 'Element', 'Event']) globalThis[key] = dom[key]
  globalThis.IS_REACT_ACT_ENVIRONMENT = true
  scrollY = 800; pageHeight = 2400
  dom.innerHeight = 600; dom.scrollX = 0
  Object.defineProperty(dom, 'scrollY', { configurable: true, get: () => Math.min(scrollY, Math.max(0, height() - 600)) })
  Object.defineProperty(document.body, 'scrollHeight', { configurable: true, get: height })
  Object.defineProperty(document.documentElement, 'scrollHeight', { configurable: true, get: height })
  dom.scrollTo = vi.fn(({ top }) => { scrollY = top })
  dom.Element.prototype.getBoundingClientRect = function () {
    if (this.className === 'whdr') return { top: 0, bottom: 80 }
    const offset = document.body.style.position === 'fixed' ? parseFloat(document.body.style.top) : -window.scrollY
    const top = Number(this.dataset.top || 0) + offset + (parseFloat(this.style.marginTop) || 0)
    return { top, bottom: top + Number(this.dataset.height || 0) }
  }
  container = document.getElementById('root')
  root = createRoot(container)
})

afterEach(async () => { await act(async () => { root.unmount() }) })

async function render(collapsed, tiles, nextHeight = pageHeight) {
  // Changing height during commit models the browser clamping scrollY when the page shrinks.
  const committed = el => { if (el) pageHeight = nextHeight }
  await act(async () => {
    root.render(<WorkoutScrollAnchor collapsed={collapsed}>
      <div className="whdr" />
      <div className="workout-list" ref={committed}>
        {tiles.map(([key, top, height]) => <section className="wl-unit" key={key} data-unit-key={key} data-top={top} data-height={height} />)}
      </div>
    </WorkoutScrollAnchor>)
  })
}

it('keeps the visible tile at the same pixel when a completed tile above it collapses', async () => {
  await render('', [['0', 100, 700], ['1', 800, 650]])
  const top = tileTop('1')
  await render('0', [['0', 100, 200], ['1', 300, 650]])
  expect(tileTop('1')).toBe(top)
  expect(window.scrollTo).toHaveBeenLastCalledWith({ top: 300, left: 0, behavior: 'instant' })
})

it('keeps a folding tile in view under the header and moves the next tile up (#642)', async () => {
  scrollY = 600
  await render('', [['0', 100, 700], ['1', 800, 650]])
  await render('0', [['0', 100, 200], ['1', 300, 650]])
  expect(tileTop('0')).toBe(80)
  expect(tileTop('1')).toBe(280)
})

it('keeps a folding tile at its own pixel when its top was visible (#642)', async () => {
  scrollY = 0
  await render('', [['0', 100, 700], ['1', 800, 650]])
  await render('0', [['0', 100, 120], ['1', 220, 650]])
  expect(tileTop('0')).toBe(100)
  expect(tileTop('1')).toBe(220)
  expect(container.querySelector('[data-unit-key="1"]').style.marginTop).toBe('')
})

it('reserves only enough space to avoid a page-end clamp, then reclaims it on expansion', async () => {
  await render('', [['0', 100, 700], ['1', 800, 400]], 1400)
  const top = tileTop('1')
  await render('0', [['0', 100, 100], ['1', 200, 400]], 700)
  expect(tileTop('1')).toBe(top)
  expect(container.firstChild.style.paddingBottom).toBe('100px')
  await render('', [['0', 100, 700], ['1', 800, 400]], 1400)
  expect(tileTop('1')).toBe(top)
  expect(container.firstChild.style.paddingBottom).toBe('')
})

it('never leaves a gap before the next tile at the page start (#642)', async () => {
  scrollY = 400
  await render('', [['0', 100, 700], ['1', 800, 650]])
  await render('0', [['0', 100, 100], ['1', 200, 650]])
  expect(window.scrollY).toBe(20)
  expect(tileTop('1')).toBe(tileTop('0') + 100)
  expect(container.querySelector('[data-unit-key="1"]').style.marginTop).toBe('')
})

it('updates the locked body offset while the Layout sheet is open', async () => {
  document.body.style.position = 'fixed'; document.body.style.top = '-800px'
  await render('', [['0', 100, 700], ['1', 800, 650]])
  const top = tileTop('1')
  await render('0', [['0', 100, 200], ['1', 300, 650]])
  expect(tileTop('1')).toBe(top)
  expect(document.body.style.top).toBe('-300px')
  expect(window.scrollTo).not.toHaveBeenCalled()
})

it('does not scroll when a collapse below the viewport leaves its top unchanged', async () => {
  await render('', [['0', 100, 700], ['1', 800, 650], ['2', 1500, 700]])
  await render('2', [['0', 100, 700], ['1', 800, 650], ['2', 1500, 100]])
  expect(window.scrollTo).not.toHaveBeenCalled()
})

it('ignores unrelated updates and mounting a restored collapsed session', async () => {
  await render('0', [['0', 100, 100], ['1', 200, 1000]])
  await render('0', [['0', 100, 100], ['1', 200, 1000]])
  expect(window.scrollTo).not.toHaveBeenCalled()
})

it('cancels an older sheet correction when restoring the workout anchor', async () => {
  const cancel = vi.fn()
  window.addEventListener('workout-scroll-anchor', cancel)
  await render('', [['0', 100, 700], ['1', 800, 650]])
  await render('0', [['0', 100, 200], ['1', 300, 650]])
  expect(cancel).toHaveBeenCalledOnce()
})

it('leaves no blank strip when a tile at the page end folds while scrolled to the bottom (Discord)', async () => {
  // Scrolled all the way down, a finished exercise at the end of the list folds. Holding its top
  // would need trailing space under it; letting the page settle keeps its summary in view instead.
  scrollY = 1800
  await render('', [['0', 100, 700], ['1', 800, 700], ['2', 1500, 900]])
  await render('2', [['0', 100, 700], ['1', 800, 700], ['2', 1500, 100]], 1600)
  expect(container.firstChild.style.paddingBottom).toBe('')
  expect(window.scrollY).toBe(1000)
  expect(tileTop('2')).toBe(500)
  expect(tileTop('2') + 100).toBeLessThanOrEqual(window.innerHeight)
})

// Animation size is one setting for every exercise: a tap on one grows or shrinks all of them.
describe('a tap that resizes every animation (#2253)', () => {
  // [key, top, height, height of its big animation or 0]
  async function show(gifSize, tiles, nextHeight) {
    await act(async () => {
      root.render(<WorkoutScrollAnchor collapsed="" gifSize={gifSize}>
        <div className="whdr" />
        <div ref={el => { if (el) pageHeight = nextHeight }}>
          {tiles.map(([key, top, height, big]) => <section className="wl-unit" key={key} data-unit-key={key} data-top={top} data-height={height}>
            {big ? <div className="exmedia" data-top={top} data-height={big}><button className="giftoggle" /></div> : <button className="wthumb" />}
          </section>)}
        </div>
      </WorkoutScrollAnchor>)
    })
  }
  const tap = key => act(async () => { container.querySelector(`[data-unit-key="${key}"] button`).dispatchEvent(new dom.Event('click', { bubbles: true })) })
  const small = [['0', 100, 700, 0], ['1', 800, 700, 0], ['2', 1500, 700, 0]]
  const big = [['0', 100, 1000, 300], ['1', 1100, 1000, 300], ['2', 2100, 1000, 300]]

  it('leaves the tapped exercise where it is, big and small again', async () => {
    scrollY = 1350
    await show('mini', small, 2400)
    await tap('2')
    await show('full', big, 3300)
    expect(tileTop('2')).toBe(150)
    await tap('2')
    await show('mini', small, 2400)
    expect(tileTop('2')).toBe(150)
  })

  it('lifts a card low on the screen just enough to show its animation', async () => {
    scrollY = 1050
    await show('mini', small, 2400)
    expect(tileTop('2')).toBe(450)
    await tap('2')
    await show('full', big, 3300)
    expect(tileTop('2')).toBe(300)   // 600 high, 300 of animation
  })

  it('brings a card half under the header out from under it', async () => {
    scrollY = 1480
    await show('mini', small, 2400)
    await tap('2')
    await show('full', big, 3300)
    expect(tileTop('2')).toBe(80)
  })

  it('changed in the settings instead, the first exercise on screen holds still', async () => {
    scrollY = 1000
    await show('mini', small, 2400)
    const top = tileTop('1')
    await show('full', big, 3300)
    expect(tileTop('1')).toBe(top)
  })

  it('shrunk from the Layout sheet near the page end, it leaves no blank strip', async () => {
    scrollY = 2500
    await show('full', big, 3300)
    await show('off', small, 2400)
    expect(container.querySelector('.narrow').style.paddingBottom || '').toBe('')
    expect(window.scrollTo).toHaveBeenLastCalledWith({ top: 2400 - window.innerHeight, left: 0, behavior: 'instant' })
  })
})
