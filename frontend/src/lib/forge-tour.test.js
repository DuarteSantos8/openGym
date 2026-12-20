// @vitest-environment happy-dom
// frontend/public/forge/tour.js against a stand-in page. The public tour page reads its
// preferences live: the motion switch lives in localStorage, which another tab can change, and
// the browser can turn the data saver on while the page is open. A video that must not play is
// taken out of the page, so it stops loading and seeking.
import { beforeAll, describe, expect, it, vi } from 'vitest'

let connection, listeners

// The stand-in page. The script reads the sections, the signs and the header when it loads, and
// it only starts the flight when the signs are there and fixed on the screen. The signs are
// fixed by a stylesheet, as flight.css does it: an inline style would be swept away by the
// flight's own clean-up.
const page = `
<style>.gantry{position:fixed;top:41%;left:50%}</style>
<header><strong>IRONVANE</strong><a href="../#/home">Open IronVane</a></header>
<div aria-hidden="true" class="gantry">01 / STRENGTH</div>
<div aria-hidden="true" class="gantry">02 / REP BUDDY</div>
<main>
<section><h1>Own your next set.</h1><p>Plan your sessions.</p><a href="#strength">Explore the gym</a></section>
<section id="strength"><h2>Find your lift.</h2><p>Browse exercises.</p><a href="../#/library">Exercise library</a></section>
<section><h2>Watch your reps.</h2><p>Open Rep Buddy.</p><a href="../#/tools?repbuddy=1">Open Rep Buddy</a></section>
<section><h2>See the whole week.</h2><p>Review your training history.</p><a href="../#/forge/enable">Enter Forge</a></section>
</main>`

// The media queries the script listens to. A page cannot turn itself, so the test turns the
// phone: the viewport swaps and the query the script registered goes out.
const queries = new Map()
const realMatchMedia = window.matchMedia.bind(window)
window.matchMedia = query => {
  const list = realMatchMedia(query)
  return {
    media: query,
    get matches() { return list.matches },
    addListener(fn) {
      list.addListener(fn)
      if (!queries.has(query)) queries.set(query, [])
      queries.get(query).push(fn)
    },
    removeListener(fn) { list.removeListener(fn) },
  }
}
// The orientation query the script listens to, the way the browser sends it.
const turnPhone = () => {
  for (const fn of queries.get('(max-aspect-ratio:4/5)') || []) fn({ matches: true })
}

beforeAll(async () => {
  document.body.innerHTML = page
  // The connection stand-in has to be in place before the script loads: the script subscribes to
  // it as it loads, and a subscription made afterwards would never fire.
  listeners = {}
  connection = {
    saveData: false,
    effectiveType: '4g',
    addEventListener: (type, fn) => { (listeners[type] = listeners[type] || []).push(fn) },
    removeEventListener: (type, fn) => { listeners[type] = (listeners[type] || []).filter(f => f !== fn) },
  }
  Object.defineProperty(globalThis.navigator, 'connection', { value: connection, configurable: true, writable: true })
  // The script registers its listeners as it loads, so it is loaded once, here.
  await import('../../public/forge/tour.js')
})

// A connection event, the way the browser sends one: the connection changes first, then the
// event goes out.
const connectionChange = patch => {
  Object.assign(connection, patch)
  for (const fn of listeners.change || []) fn({ target: connection })
}

const sections = () => [...document.querySelectorAll('section')]
// The flight starts when the media is ready. The stand-in page has no real media, so the event
// is dispatched by hand: the script only listens for it.
const engage = () => {
  const video = document.querySelector('video')
  video.dispatchEvent(new Event('loadeddata'))
  return video
}
// A fresh flight: the video is put back, the media is announced ready and the scroll starts at
// the top. Every case below needs one of its own, because the flight keeps its state.
const fly = () => {
  scrollTo(0, 0)
  window.dispatchEvent(new StorageEvent('storage', { key: 'iv_forge_static', newValue: null }))
  return engage()
}
// The position the flight is on, read off the timeline the script publishes.
const position = () => Number(document.body.style.getPropertyValue('--travel')) * 9.8
// The scroll the flight is on. The stand-in page has no layout, so the whole scroll range is
// one unit: the position is the scroll times 9.8.
const scroll = (stop) => { scrollTo(0, stop / 9.8); window.dispatchEvent(new Event('scroll')) }
// The flight eases towards the scroll, so the position is only the destination once it has
// caught up with it. The script snaps the last step, so the wait ends on the exact number.
const settle = async (stop) => {
  scroll(stop)
  await vi.waitFor(() => expect(position()).toBeCloseTo(stop, 4), { timeout: 4000, interval: 20 })
}

describe('the public tour page reads its preferences live', () => {
  it('plays the video while the motion is on', () => {
    expect(document.querySelector('video')).toBeTruthy()
  })

  it('another tab turning the motion off removes the video', () => {
    localStorage.setItem('iv_forge_static', '1')
    window.dispatchEvent(new StorageEvent('storage', { key: 'iv_forge_static', newValue: '1' }))
    expect(document.querySelector('video')).toBeNull()
  })

  it('the motion coming back puts the video in the page again', () => {
    localStorage.removeItem('iv_forge_static')
    window.dispatchEvent(new StorageEvent('storage', { key: 'iv_forge_static', newValue: null }))
    expect(document.querySelector('video')).toBeTruthy()
  })
})

describe('the public tour page watches the data saver, and not the connection', () => {
  it('a network-quality change leaves the video alone', () => {
    const video = document.querySelector('video')
    expect(video).toBeTruthy()
    // The data saver is still off; only the quality of the connection changed.
    connectionChange({ effectiveType: '3g' })
    expect(connection.saveData).toBe(false)
    // The same element: the video was not taken out of the page and put back.
    expect(document.querySelector('video')).toBe(video)
  })

  it('the data saver turning on takes the video out of the page', () => {
    connectionChange({ saveData: true })
    expect(document.querySelector('video')).toBeNull()
  })

  it('the data saver turning off puts the video back', () => {
    connectionChange({ saveData: false })
    expect(document.querySelector('video')).toBeTruthy()
  })
})

describe('the cinematic flight', () => {
  it('a link that cannot be seen is not interactive', async () => {
    fly()
    // A scroll in the middle of a section's entrance: the section is opaque enough to be
    // interactive, but its link has not come out of the fade yet.
    await settle(4.06)
    const section = sections()[1]
    const link = section.querySelector('a')
    expect(Number(section.style.opacity)).toBeCloseTo(0.45, 2)
    expect(Number(link.style.opacity)).toBe(0)
    // The section is interactive, so the invisible link inside it would be a click that goes
    // nowhere the reader can see.
    expect(section.inert).toBe(false)
    expect(link.inert).toBe(true)
  })

  it('a hash that names a scene lands on that scene', () => {
    location.hash = '#strength'
    fly()
    // The strength scene, not the document position of the section the fragment points at:
    // in the cinematic layout the sections are fixed on the screen and the page is one long
    // scroll, so the fragment's own position means nothing.
    expect(scrollY).toBeCloseTo(4.65 / 9.8, 5)
    location.hash = ''
  })

  it('the arrow keys step from the scroll destination', async () => {
    fly()
    await settle(0)
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight' }))
    // The second press, right after the first: the eased position is still catching up with
    // the scroll, so the stops must not be searched from it.
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight' }))
    expect(scrollY).toBeCloseTo(6.55 / 9.8, 5)
  })

  it('the wheel over the button pauses, and the button\'s own press does not', () => {
    fly()
    const play = document.querySelector('header button')
    play.click()
    expect(play.textContent).toBe('Pause')
    // The press that starts the playback is the button's own: it must not pause it again.
    play.dispatchEvent(new Event('pointerdown', { bubbles: true }))
    expect(play.textContent).toBe('Pause')
    // A wheel aimed at the button is the reader scrolling: the playback stops.
    play.dispatchEvent(new WheelEvent('wheel', { bubbles: true }))
    expect(play.textContent).toBe('Play tour')
    // A scroll key aimed at the button is the reader scrolling as well.
    play.click()
    expect(play.textContent).toBe('Pause')
    play.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }))
    expect(play.textContent).toBe('Play tour')
  })

  it('a drag that starts on the button pauses the playback', () => {
    fly()
    const play = document.querySelector('header button')
    play.click()
    expect(play.textContent).toBe('Pause')
    // The press starts on the button: on its own it is the button's activation, and it must
    // not pause the playback it is about to toggle.
    play.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, clientX: 100, clientY: 100 }))
    expect(play.textContent).toBe('Pause')
    // The press moves: it is a drag, and the reader is scrolling.
    window.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, clientX: 100, clientY: 200 }))
    expect(play.textContent).toBe('Play tour')
    // The drag is not a click either: the button does not take the playback back.
    play.click()
    expect(play.textContent).toBe('Play tour')
  })

  it('a scroll the flight did not ask for pauses the playback', () => {
    fly()
    const play = document.querySelector('header button')
    play.click()
    expect(play.textContent).toBe('Pause')
    // The reader scrolls: the page moves, and the flight is not the one that moved it.
    scrollTo(0, 50)
    window.dispatchEvent(new Event('scroll'))
    expect(play.textContent).toBe('Play tour')
  })

  it('a turn of the phone brings the flight back to the scene the reader was on', async () => {
    fly()
    // The reader is on the strength scene.
    await settle(4.65)
    expect(position()).toBeCloseTo(4.65, 3)
    // The phone turns: the viewport swaps, and the page's height goes with it, so the scroll
    // the flight was on does not mean the same place any more. The unit page has no layout,
    // so the test moves the scroll the way a shorter page does.
    const width = innerWidth, height = innerHeight
    innerWidth = height
    innerHeight = width
    scrollTo(0, 0)
    turnPhone()
    // The flight is new: the film is put back and the media is announced ready.
    engage()
    // The same scene, and not the scroll the shorter page left behind.
    expect(scrollY).toBeCloseTo(4.65 / 9.8, 5)
    await vi.waitFor(() => expect(position()).toBeCloseTo(4.65, 3), { timeout: 4000, interval: 20 })
    innerWidth = width
    innerHeight = height
  })

  it('leaving the flight restores the ordinary page', async () => {
    fly()
    await settle(4.06)
    const section = sections()[1]
    const link = section.querySelector('a')
    const para = section.querySelector('p')
    expect(Number(link.style.opacity)).toBe(0)
    // The motion is turned off, so the flight is left and the ordinary page takes over.
    localStorage.setItem('iv_forge_static', '1')
    window.dispatchEvent(new StorageEvent('storage', { key: 'iv_forge_static', newValue: '1' }))
    expect(document.body.classList.contains('flight')).toBe(false)
    expect(section.getAttribute('style')).toBeNull()
    // The children go with it: a link that kept its opacity of 0 hid the call to action, and a
    // paragraph that kept its translate stayed out of place.
    expect(link.style.opacity).toBe('')
    expect(para.style.transform).toBe('')
    expect(link.inert).toBe(false)
    localStorage.removeItem('iv_forge_static')
  })
})
