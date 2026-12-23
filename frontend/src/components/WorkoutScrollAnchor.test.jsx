import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { parseHTML } from 'linkedom'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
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

async function render(collapsed, tiles, nextHeight = pageHeight, gifSize) {
  // Changing height during commit models the browser clamping scrollY when the page shrinks.
  const committed = el => { if (el) pageHeight = nextHeight }
  await act(async () => {
    root.render(<WorkoutScrollAnchor collapsed={collapsed} gifSize={gifSize}>
      <div className="whdr" />
      <div className="workout-list" ref={committed}>
        {tiles.map(([key, top, height, child]) => <section className="wl-unit" key={key} data-unit-key={key} data-top={top} data-height={height}>{child}</section>)}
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

it('brings the exercise that expanded its animation up under the header', async () => {
  // List mode with Small animations: tapping a still grows every exercise's media, not only
  // this one. The tapped exercise must come into view with its animation, not drift off screen.
  scrollY = 1400
  await render('', [['0', 100, 700], ['1', 800, 650], ['2', 1500, 900]], 2400, 'mini')
  const btn = document.createElement('button')
  btn.className = 'wthumb'
  container.querySelector('[data-unit-key="2"]').appendChild(btn)
  await act(async () => { btn.dispatchEvent(new dom.Event('click', { bubbles: true })) })
  expect(tileTop('2')).toBe(100)
  await render('', [['0', 100, 1020], ['1', 1120, 970], ['2', 2090, 1220]], 4000, 'full')
  expect(tileTop('2')).toBe(80)
  expect(window.scrollTo).toHaveBeenLastCalledWith({ top: 1400 + 610, left: 0, behavior: 'instant' })
})

it('moves to a lower exercise whose image was tapped while another card is above it', async () => {
  scrollY = 400
  await render('', [['0', 100, 700], ['1', 800, 650]], 2400, 'mini')
  const btn = document.createElement('button')
  btn.className = 'wthumb'
  container.querySelector('[data-unit-key="1"]').appendChild(btn)
  await act(async () => { btn.dispatchEvent(new dom.Event('click', { bubbles: true })) })
  expect(tileTop('1')).toBe(400)
  await render('', [['0', 100, 1020], ['1', 1120, 970]], 3000, 'full')
  expect(tileTop('1')).toBe(80)
  expect(window.scrollTo).toHaveBeenLastCalledWith({ top: 400 + 640, left: 0, behavior: 'instant' })
})

it('brings a half-scrolled exercise out from under the pinned header when its animation expands', async () => {
  scrollY = 1450
  await render('', [['0', 100, 700], ['1', 800, 650], ['2', 1500, 900]], 2400, 'mini')
  const btn = document.createElement('button')
  btn.className = 'wthumb'
  container.querySelector('[data-unit-key="2"]').appendChild(btn)
  await act(async () => { btn.dispatchEvent(new dom.Event('click', { bubbles: true })) })
  expect(tileTop('2')).toBe(50)
  await render('', [['0', 100, 1020], ['1', 1120, 970], ['2', 2090, 1220]], 4000, 'full')
  expect(tileTop('2')).toBe(80)
  expect(window.scrollTo).toHaveBeenLastCalledWith({ top: 1450 + 560, left: 0, behavior: 'instant' })
})

it('anchors the tapped superset member, not the whole superset unit', async () => {
  scrollY = 1200
  const member = (top, withButton) => <div className="ss-ex" data-top={top} data-height={800}>{withButton && <button className="wthumb" />}</div>
  await render('', [['0', 100, 700], ['1', 800, 650], ['2', 1000, 1800, member(1600, true)]], 2400, 'mini')
  const btn = container.querySelector('.ss-ex .wthumb')
  await act(async () => { btn.dispatchEvent(new dom.Event('click', { bubbles: true })) })
  expect(container.querySelector('.ss-ex').getBoundingClientRect().top).toBe(400)
  await render('', [['0', 100, 1020], ['1', 1120, 970], ['2', 1700, 1800, member(2300, false)]], 5000, 'full')
  expect(container.querySelector('.ss-ex').getBoundingClientRect().top).toBe(80)
  expect(window.scrollTo).toHaveBeenLastCalledWith({ top: 1200 + 1020, left: 0, behavior: 'instant' })
})

it('keeps the exercise in place when Minimize shrinks every animation too', async () => {
  scrollY = 1400
  await render('', [['0', 100, 1020], ['1', 1120, 970], ['2', 2090, 1220]], 4000, 'full')
  const btn = document.createElement('button')
  btn.className = 'giftoggle'
  container.querySelector('[data-unit-key="2"]').appendChild(btn)
  await act(async () => { btn.dispatchEvent(new dom.Event('click', { bubbles: true })) })
  const top = tileTop('2')
  await render('', [['0', 100, 700], ['1', 800, 650], ['2', 1500, 900]], 2400, 'mini')
  expect(tileTop('2')).toBe(top)
  expect(window.scrollTo).toHaveBeenLastCalledWith({ top: 1400 - 590, left: 0, behavior: 'instant' })
})
