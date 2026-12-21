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
// A turn of the phone that changes the height of the viewport as well: the height query goes
// out with the orientation one, and the flight is asked to come apart twice.
const turnPhoneAndResize = () => {
  turnPhone()
  for (const fn of queries.get('(min-height:340px)') || []) fn({ matches: false })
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
// A finger on the screen. The identifier says which finger it is, and the coordinates are
// where it is.
const finger = (id,x,y,target) => new Touch({identifier:id, target, clientX:x, clientY:y})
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
    // A pointer click from the drag does not take the playback back.
    play.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1 }))
    expect(play.textContent).toBe('Play tour')
  })

  it('another pointer does not turn the press into a drag', () => {
    fly()
    const play = document.querySelector('header button')
    play.click()
    expect(play.textContent).toBe('Pause')
    // The press starts on the button with the first pointer.
    play.dispatchEvent(new PointerEvent('pointerdown', {bubbles:true, pointerId:1, clientX:100, clientY:100}))
    expect(play.textContent).toBe('Pause')
    // A second pointer lands on the button and moves: it is another finger, and it is not a
    // drag of the press that started on the button.
    play.dispatchEvent(new PointerEvent('pointerdown', {bubbles:true, pointerId:2, clientX:300, clientY:300}))
    window.dispatchEvent(new PointerEvent('pointermove', {bubbles:true, pointerId:2, clientX:300, clientY:400}))
    expect(play.textContent).toBe('Pause')
    // Its release does not end the press that is not its own either.
    window.dispatchEvent(new PointerEvent('pointerup', {bubbles:true, pointerId:2}))
    // The first pointer moves: the press is still watched, and the movement is the drag.
    window.dispatchEvent(new PointerEvent('pointermove', {bubbles:true, pointerId:1, clientX:100, clientY:200}))
    expect(play.textContent).toBe('Play tour')
  })

  it('another finger does not turn the press into a drag', () => {
    fly()
    const play = document.querySelector('header button')
    play.click()
    expect(play.textContent).toBe('Pause')
    // One finger is already on the screen, and the press starts on the button with another.
    const other=finger(0,300,300,play)
    const own=finger(1,100,100,play)
    play.dispatchEvent(new TouchEvent('touchstart', {bubbles:true, touches:[other,own], changedTouches:[own]}))
    expect(play.textContent).toBe('Pause')
    // The other finger moves: it is the reader's other hand, and it is not a drag of the
    // press that started on the button.
    const moved=finger(0,300,400,play)
    play.dispatchEvent(new TouchEvent('touchmove', {bubbles:true, touches:[moved,own], changedTouches:[moved]}))
    expect(play.textContent).toBe('Pause')
    // And the finger that started the press is the one that drags it.
    const dragged=finger(1,100,200,play)
    play.dispatchEvent(new TouchEvent('touchmove', {bubbles:true, touches:[moved,dragged], changedTouches:[dragged]}))
    expect(play.textContent).toBe('Play tour')
  })

  it('a drag that ends without a click does not swallow the next activation', () => {
    fly()
    const play = document.querySelector('header button')
    // The press starts on the button and moves: it is a drag, and the flight lets go of the
    // page.
    play.dispatchEvent(new PointerEvent('pointerdown', {bubbles:true, pointerId:1, clientX:100, clientY:100}))
    window.dispatchEvent(new PointerEvent('pointermove', {bubbles:true, pointerId:1, clientX:100, clientY:200}))
    // The reader lets go of the button away from it, and the browser sends no click.
    window.dispatchEvent(new PointerEvent('pointerup', {bubbles:true, pointerId:1, clientX:100, clientY:200}))
    // The reader activates the button with the keyboard, and the browser sends the click.
    play.dispatchEvent(new KeyboardEvent('keydown', {key:'Enter', bubbles:true}))
    play.click()
    // The activation took effect: the flight is the reader's again.
    expect(play.textContent).toBe('Pause')
  })

  it('a drag that ends without a click does not swallow the next press', () => {
    fly()
    const play = document.querySelector('header button')
    // The press starts on the button and moves: it is a drag, and the browser sends no
    // click for it.
    play.dispatchEvent(new PointerEvent('pointerdown', {bubbles:true, pointerId:1, clientX:100, clientY:100}))
    window.dispatchEvent(new PointerEvent('pointermove', {bubbles:true, pointerId:1, clientX:100, clientY:200}))
    window.dispatchEvent(new PointerEvent('pointerup', {bubbles:true, pointerId:1, clientX:100, clientY:200}))
    // The reader presses the button again, and the browser sends the click for that press.
    play.dispatchEvent(new PointerEvent('pointerdown', {bubbles:true, pointerId:2, clientX:100, clientY:100}))
    play.dispatchEvent(new PointerEvent('pointerup', {bubbles:true, pointerId:2, clientX:100, clientY:100}))
    play.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1 }))
    // The activation took effect: the flight is the reader's again.
    expect(play.textContent).toBe('Pause')
  })

  it('a drag that ends without a click does not swallow an assistive technology\'s activation', () => {
    fly()
    const play = document.querySelector('header button')
    // The press starts on the button and moves: it is a drag, and the browser sends no
    // click for it.
    play.dispatchEvent(new PointerEvent('pointerdown', {bubbles:true, pointerId:1, clientX:100, clientY:100}))
    window.dispatchEvent(new PointerEvent('pointermove', {bubbles:true, pointerId:1, clientX:100, clientY:200}))
    window.dispatchEvent(new PointerEvent('pointerup', {bubbles:true, pointerId:1, clientX:100, clientY:200}))
    // The assistive technology moves the focus to the button and activates it: the drag
    // that came before is over, and this activation is the reader's own.
    play.focus()
    play.click()
    expect(play.textContent).toBe('Pause')
  })

  it('the first click-only activation works after a touch drag ends without a click', () => {
    fly()
    const play = document.querySelector('header button')
    const down = finger(1, 100, 100, play)
    const dragged = finger(1, 100, 200, play)
    play.dispatchEvent(new TouchEvent('touchstart', { bubbles: true, touches: [down], changedTouches: [down] }))
    play.dispatchEvent(new TouchEvent('touchmove', { bubbles: true, touches: [dragged], changedTouches: [dragged] }))
    // Touchend still targets the element where the touch began, even after leaving it.
    play.dispatchEvent(new TouchEvent('touchend', { bubbles: true, changedTouches: [dragged] }))
    expect(play.textContent).toBe('Play tour')
    play.focus()
    expect(document.activeElement).toBe(play)
    play.click()
    expect(play.textContent).toBe('Pause')
  })

  it('a drag that ends on the button is not an activation', () => {
    fly()
    const play = document.querySelector('header button')
    play.click()
    expect(play.textContent).toBe('Pause')
    // The press starts on the button and moves: it is a drag, and the reader is scrolling.
    play.dispatchEvent(new PointerEvent('pointerdown', {bubbles:true, pointerId:1, clientX:100, clientY:100}))
    window.dispatchEvent(new PointerEvent('pointermove', {bubbles:true, pointerId:1, clientX:100, clientY:200}))
    expect(play.textContent).toBe('Play tour')
    // The reader lets go of the button on the button, and the browser sends the click
    // that belongs to that gesture.
    play.dispatchEvent(new PointerEvent('pointerup', {bubbles:true, pointerId:1, clientX:100, clientY:200}))
    play.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1 }))
    // The release is not an activation: the flight the drag paused stays paused.
    expect(play.textContent).toBe('Play tour')
  })

  it('the activation after that drag works the first time', () => {
    fly()
    const play = document.querySelector('header button')
    // The drag: the press starts on the button, moves, and ends on the button.
    play.dispatchEvent(new PointerEvent('pointerdown', {bubbles:true, pointerId:1, clientX:100, clientY:100}))
    window.dispatchEvent(new PointerEvent('pointermove', {bubbles:true, pointerId:1, clientX:100, clientY:200}))
    window.dispatchEvent(new PointerEvent('pointerup', {bubbles:true, pointerId:1, clientX:100, clientY:200}))
    // The browser sends the click for that release, and it is the drag's own.
    play.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1 }))
    expect(play.textContent).toBe('Play tour')
    // The reader's next activation is their own, and it works the first time.
    play.click()
    expect(play.textContent).toBe('Pause')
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

// A flight that is built again, and the reads that go with it: the place the reader was on,
// the playback that starts, the media that stops, and the hash that names a scene.
describe('a flight that is built again', () => {
  it('comes back to the scene the reader was on', async () => {
    fly()
    await settle(6.55)
    expect(position()).toBeCloseTo(6.55, 3)
    // The flight comes apart: its class comes off, the page gets shorter and the browser
    // clamps the scroll the reader was on.
    scrollTo(0, 0)
    window.dispatchEvent(new StorageEvent('storage', { key: null, newValue: null }))
    // The flight is built again, and the media is announced ready.
    engage()
    // The same scene, and not the scroll the shorter page left behind.
    expect(scrollY).toBeCloseTo(6.55 / 9.8, 5)
    await vi.waitFor(() => expect(position()).toBeCloseTo(6.55, 3), { timeout: 4000, interval: 20 })
  })

  it('does not start the playback from an older frame while a seek is in flight', async () => {
    fly()
    const video = document.querySelector('video')
    Object.defineProperty(video, 'duration', { value: 9.8, configurable: true })
    await settle(4.65)
    // The scrub left a seek in flight: the media is still on the old frame.
    video.currentTime = 1
    Object.defineProperty(video, 'seeking', { value: true, configurable: true })
    const started = []
    video.play = () => { started.push(video.currentTime); return Promise.resolve() }
    document.querySelector('header button').click()
    // The playback does not start on the old frame: it waits for the seek to land, or the
    // camera snaps back to it the moment the flight is running.
    expect(started).toEqual([])
    // The media is settled on the place the reader left the flight at.
    expect(video.currentTime).toBeCloseTo(4.65 * (9.8 - 1 / 48) / 9.8, 3)
    // The seek lands, and the playback starts there.
    Object.defineProperty(video, 'seeking', { value: false, configurable: true })
    video.dispatchEvent(new Event('seeked'))
    expect(started.length).toBe(1)
    // The flight is the reader's again.
    document.querySelector('header button').click()
  })

  it('does not end the tour when an older play attempt is rejected', async () => {
    fly()
    const video = document.querySelector('video')
    const rejects = []
    video.play = () => new Promise((_, reject) => { rejects.push(reject) })
    const button = document.querySelector('header button')
    button.click()   // the first attempt, still pending
    button.click()   // the reader pauses
    button.click()   // and starts again: a newer attempt is on
    expect(rejects.length).toBe(2)
    // The older attempt is rejected now. The tour the reader is watching must not end: the
    // rejection belongs to a playback that is not running any more.
    rejects[0](new Error('AbortError'))
    await new Promise(resolve => setTimeout(resolve, 0))
    expect(document.querySelector('video')).toBeTruthy()
    expect(document.body.classList.contains('flight')).toBe(true)
  })

  it('stops the playback with a status when the media stops progressing', async () => {
    fly()
    const video = document.querySelector('video')
    Object.defineProperty(video, 'duration', { value: 9.8, configurable: true })
    video.play = () => Promise.resolve()
    document.querySelector('header button').click()
    // The media clock does not move: the request is still pending, and the flight would wait
    // for it for ever.
    await vi.waitFor(() => expect(document.querySelector('.flight-status')).toBeTruthy(),
      { timeout: 8000, interval: 50 })
    expect(document.querySelector('.flight-status').textContent).toContain('stalled')
    // The playback stopped, and the button is the reader's again.
    expect(document.querySelector('header button').textContent).toBe('Play tour')
  })

  it('stops with a status when a seek never lands', async () => {
    fly()
    const video = document.querySelector('video')
    // The seek never lands: the request is pending, and the flight would ask for frames for
    // ever.
    Object.defineProperty(video, 'seeking', { value: true, configurable: true })
    await settle(4.65)
    await vi.waitFor(() => expect(document.querySelector('.flight-status')).toBeTruthy(),
      { timeout: 8000, interval: 50 })
    expect(document.querySelector('.flight-status').textContent).toContain('stalled')
  })

  it('a seek that takes longer than the stall timeout still starts the flight', async () => {
    const video = fly()
    Object.defineProperty(video, 'duration', { value: 9.8, configurable: true })
    await settle(4.65)
    // The media is not settled where the reader left the flight: the press waits for the seek
    // to land before the playback starts.
    video.currentTime = 1
    const started = []
    video.play = () => { started.push(video.currentTime); return Promise.resolve() }
    document.querySelector('header button').click()
    expect(started).toEqual([])
    // The seek takes longer than the stall timeout. The flight is waiting for the media to
    // settle, and that wait is not stall time: the clock is not expected to move while a
    // seek is in flight.
    await new Promise(resolve => setTimeout(resolve, 3400))
    // The seek lands, and the reader's press still starts the flight.
    video.dispatchEvent(new Event('seeked'))
    expect(started.length).toBe(1)
    expect(document.querySelector('header button').textContent).toBe('Pause')
  })

  it('a seek that lands from an earlier seek does not start the flight', async () => {
    const video = fly()
    Object.defineProperty(video, 'duration', { value: 9.8, configurable: true })
    await settle(4.65)
    // The media clock: the stand-in media does not move on its own, so the test moves it.
    let time = 0
    Object.defineProperty(video, 'currentTime', {
      get: () => time,
      set: (value) => { time = value },
      configurable: true,
    })
    const started = []
    video.play = () => { started.push(time); return Promise.resolve() }
    // The media is not settled where the reader left the flight: the press asks for the
    // seek that settles it there, and waits for it to land.
    time = 1
    document.querySelector('header button').click()
    expect(started).toEqual([])
    // The press asked for the frame the reader left the flight at.
    expect(time).toBeCloseTo(4.65 * (9.8 - 1 / 48) / 9.8, 3)
    // An older seek lands now. Its `seeked` is the event the press is waiting for, but it
    // is not the seek the press asked for: the media is on another frame, and the press's
    // own seek is still on its way. The playback must not start on the wrong frame.
    Object.defineProperty(video, 'seeking', { value: false, configurable: true })
    video.currentTime = 2
    video.dispatchEvent(new Event('seeked'))
    expect(started).toEqual([])
    // The press's own seek lands now, on the frame the reader left the flight at.
    Object.defineProperty(video, 'seeking', { value: true, configurable: true })
    video.currentTime = 4.65 * (9.8 - 1 / 48) / 9.8
    Object.defineProperty(video, 'seeking', { value: false, configurable: true })
    video.dispatchEvent(new Event('seeked'))
    expect(started.length).toBe(1)
    expect(started[0]).toBeCloseTo(4.65 * (9.8 - 1 / 48) / 9.8, 3)
  })

  it('a flight that is put in the background comes back when the reader returns', async () => {
    const video = fly()
    Object.defineProperty(video, 'duration', { value: 9.8, configurable: true })
    // The media clock: the stand-in media does not move on its own, so the test moves it.
    let time = 0
    Object.defineProperty(video, 'currentTime', {
      get: () => time,
      set: (value) => { time = value },
      configurable: true,
    })
    const started = []
    video.play = () => { started.push(time); return Promise.resolve() }
    await settle(4.65)
    document.querySelector('header button').click()
    expect(started.length).toBe(1)
    // The tab goes into the background. The frames stop there, and the event that says so
    // is not delivered to the page.
    Object.defineProperty(document, 'hidden', { value: true, configurable: true })
    await new Promise(resolve => setTimeout(resolve, 120))
    // The reader comes back.
    Object.defineProperty(document, 'hidden', { value: false, configurable: true })
    // The media moves on, and the flight follows it: the flight was not left frozen by the
    // frames that stopped while the reader was away.
    time = 5
    await vi.waitFor(() => expect(position()).toBeGreaterThan(4.9), { timeout: 4000, interval: 20 })
    // The time the reader spent away is not the media's fault: the flight is not stopped
    // with a message about a stalled video.
    expect(document.querySelector('.flight-status')).toBeFalsy()
    expect(document.querySelector('header button').textContent).toBe('Pause')
  })

  it('a flight that comes back from the background is not told the media stalled', async () => {
    const video = fly()
    Object.defineProperty(video, 'duration', { value: 9.8, configurable: true })
    // The media clock: the stand-in media does not move on its own, so the test moves it.
    let time = 0
    Object.defineProperty(video, 'currentTime', {
      get: () => time,
      set: (value) => { time = value },
      configurable: true,
    })
    const started = []
    video.play = () => { started.push(time); return Promise.resolve() }
    await settle(4.65)
    document.querySelector('header button').click()
    expect(started.length).toBe(1)
    // The frames the flight asks for are held: the tab is in the background, and the browser
    // does not run them there.
    const frames = []
    const realRaf = globalThis.requestAnimationFrame
    const realCancel = globalThis.cancelAnimationFrame
    globalThis.requestAnimationFrame = cb => { frames.push(cb); return frames.length }
    globalThis.cancelAnimationFrame = () => {}
    try {
      // The reader is away for a while: no frame runs, and the media clock does not move.
      await new Promise(resolve => setTimeout(resolve, 4000))
      // The reader comes back: the frame that runs now is far away from the one before it.
      for (const cb of frames.splice(0)) cb(performance.now())
      await new Promise(resolve => setTimeout(resolve, 60))
      // The time the reader spent away is not the media's fault, and the gap in the frames
      // is the evidence of it: the flight is not stopped with a message about a stalled
      // video.
      expect(document.querySelector('.flight-status')).toBeFalsy()
      expect(document.querySelector('header button').textContent).toBe('Pause')
    } finally {
      globalThis.requestAnimationFrame = realRaf
      globalThis.cancelAnimationFrame = realCancel
    }
  })

  it('a seek that lands after the flight stopped still follows the media', async () => {
    const video = fly()
    Object.defineProperty(video, 'duration', { value: 9.8, configurable: true })
    // The media clock: the stand-in media does not move on its own, so the test moves it.
    let time = 0
    Object.defineProperty(video, 'currentTime', {
      get: () => time,
      set: (value) => { time = value },
      configurable: true,
    })
    await settle(4.65)
    // The media is not settled where the reader left the flight: the press waits for the seek
    // to land before the playback starts.
    time = 1
    let ticker = null
    const started = []
    video.play = () => {
      started.push(time)
      ticker = setInterval(() => { time += .2 }, 100)
      return Promise.resolve()
    }
    try {
      document.querySelector('header button').click()
      expect(started).toEqual([])
      // The settle takes longer than the stall timeout: the flight stops with a word about
      // it, and the frame loop stops with it.
      await new Promise(resolve => setTimeout(resolve, 3400))
      expect(document.querySelector('.flight-status')).toBeTruthy()
      // The seek lands late, and the reader's press still starts the flight.
      video.dispatchEvent(new Event('seeked'))
      expect(started.length).toBe(1)
      // And the flight follows the media: the page, the scene and the stall check live in the
      // animation frame, and a playback that starts has to be followed.
      await vi.waitFor(() => expect(position()).toBeGreaterThan(4.65),
        { timeout: 4000, interval: 20 })
    } finally {
      clearInterval(ticker)
    }
  })

  it('a playback that starts late keeps following the media', async () => {
    const video = fly()
    Object.defineProperty(video, 'duration', { value: 9.8, configurable: true })
    // The media clock: the stand-in media does not move on its own, so the test moves it.
    let time = 0
    Object.defineProperty(video, 'currentTime', {
      get: () => time,
      set: (value) => { time = value },
      configurable: true,
    })
    await settle(4.65)
    expect(position()).toBeCloseTo(4.65, 3)
    // The media is not settled where the reader left the flight: the press waits for the
    // seek to land before the playback starts.
    time = 1
    const started = []
    let ticker = null
    video.play = () => {
      started.push(time)
      ticker = setInterval(() => { time += .05 }, 50)
      return Promise.resolve()
    }
    try {
      document.querySelector('header button').click()
      expect(started).toEqual([])
      // The settle takes longer than the stall timeout: the flight stops with a word about
      // it, and the frame loop stops with it.
      await new Promise(resolve => setTimeout(resolve, 3400))
      expect(document.querySelector('.flight-status')).toBeTruthy()
      // The seek lands late, and the reader's press still starts the flight.
      video.dispatchEvent(new Event('seeked'))
      expect(started.length).toBe(1)
      // The published travel is the media's own clock: the flight follows the media while the
      // playback runs, and a frame that is not asked for is a flight that does not move.
      await vi.waitFor(() => expect(position()).toBeCloseTo(time, 0), { timeout: 4000, interval: 20 })
      const followed = position()
      // And it keeps moving with it.
      await new Promise(resolve => setTimeout(resolve, 400))
      expect(position()).toBeGreaterThan(followed)
    } finally {
      clearInterval(ticker)
    }
  })

  it('a flight that stopped on its own does not start again after the reader scrolls', async () => {
    const video = fly()
    Object.defineProperty(video, 'duration', { value: 9.8, configurable: true })
    await settle(4.65)
    // The media is not settled where the reader left the flight: the press waits for the seek
    // to land before the playback starts.
    video.currentTime = 1
    const started = []
    video.play = () => { started.push(video.currentTime); return Promise.resolve() }
    document.querySelector('header button').click()
    expect(started).toEqual([])
    // The settle takes longer than the stall timeout: the flight stops with a word about it.
    await new Promise(resolve => setTimeout(resolve, 3400))
    expect(document.querySelector('.flight-status')).toBeTruthy()
    // The reader scrolls on: the flight has let go of the page.
    scrollTo(0, 50)
    window.dispatchEvent(new Event('scroll'))
    // The seek lands now. The reader has moved on, and the flight must not start again under
    // them: the reader's own scroll ends the claim.
    video.dispatchEvent(new Event('seeked'))
    expect(started).toEqual([])
    expect(document.querySelector('header button').textContent).toBe('Play tour')
  })

  it('a flight that stalled comes back when the reader presses play', async () => {
    const video = fly()
    Object.defineProperty(video, 'duration', { value: 9.8, configurable: true })
    // The seek never lands: the request is pending, and the flight would ask for frames for
    // ever.
    Object.defineProperty(video, 'seeking', { value: true, configurable: true })
    await settle(4.65)
    await vi.waitFor(() => expect(document.querySelector('.flight-status')).toBeTruthy(),
      { timeout: 8000, interval: 50 })
    // The reader presses play: the flight starts again, from a clean state.
    Object.defineProperty(video, 'seeking', { value: false, configurable: true })
    const started = []
    video.play = () => { started.push(video.currentTime); return Promise.resolve() }
    const play = document.querySelector('header button')
    play.click()
    // The media is settled on the place the reader left the flight at, and the playback
    // starts there.
    expect(video.currentTime).toBeCloseTo(4.65 * (9.8 - 1 / 48) / 9.8, 3)
    video.dispatchEvent(new Event('seeked'))
    expect(started.length).toBe(1)
    // The reader pauses and scrolls: the flight asks the media for the frames again, instead
    // of leaving it on the frame it was paused on.
    play.click()
    expect(play.textContent).toBe('Play tour')
    await settle(6.55)
    expect(video.currentTime).toBeCloseTo(6.55 * (9.8 - 1 / 48) / 9.8, 1)
  })

  it('a seek that lands after the reader paused does not start the flight again', async () => {
    const video = fly()
    Object.defineProperty(video, 'duration', { value: 9.8, configurable: true })
    await settle(4.65)
    const started = []
    video.play = () => { started.push(video.currentTime); return Promise.resolve() }
    const play = document.querySelector('header button')
    // The media is not settled where the reader left the flight: the press waits for the seek
    // to land before the playback starts.
    video.currentTime = 1
    play.click()
    expect(started).toEqual([])
    // The reader pauses before the seek lands.
    play.click()
    expect(play.textContent).toBe('Play tour')
    // The reader presses again: the media is settled now, so the playback starts at once.
    play.click()
    expect(started.length).toBe(1)
    // The seek lands now. The handler belongs to the claim the reader paused, so it must not
    // start a playback of its own, and the attempt counter must not move.
    video.dispatchEvent(new Event('seeked'))
    expect(started.length).toBe(1)
    expect(play.textContent).toBe('Pause')
  })

  it('puts the strength scene in the address when the reader goes to it', async () => {
    fly()
    sections()[0].querySelector('a').click()
    // The hash names the scene, so a reload or the history finds it again.
    expect(location.hash).toBe('#strength')
    // And the flight is on that scene.
    expect(scrollY).toBeCloseTo(4.65 / 9.8, 5)
    location.hash = ''
  })

  it('does not pull the reader back to the hash after they have moved on', async () => {
    fly()
    sections()[0].querySelector('a').click()
    await settle(6.55)
    // The flight is built again. The hash has been honoured already, and the reader is on
    // the scene they moved to.
    scrollTo(0, 0)
    window.dispatchEvent(new StorageEvent('storage', { key: null, newValue: null }))
    engage()
    expect(scrollY).toBeCloseTo(6.55 / 9.8, 5)
    location.hash = ''
  })

  it('does not move a reader that the rebuild left where they were', async () => {
    fly()
    // The reader is between two scenes, on the strength one.
    await settle(5.2)
    expect(position()).toBeCloseTo(5.2, 3)
    const where=scrollY
    // The flight is built again, and the page under it is the same page: the scroll the
    // reader was on still means the same place, and the rebuild does not move them.
    window.dispatchEvent(new StorageEvent('storage', { key: null, newValue: null }))
    engage()
    expect(scrollY).toBeCloseTo(where, 5)
    await vi.waitFor(() => expect(position()).toBeCloseTo(5.2, 3), { timeout: 4000, interval: 20 })
  })

  it('comes back to the scene after a turn of the phone that asks for two rebuilds', async () => {
    fly()
    await settle(4.65)
    expect(position()).toBeCloseTo(4.65, 3)
    // The phone turns: the viewport swaps and its height goes with it, so the orientation
    // query and the height query go out, and the flight is asked to come apart twice.
    const width = innerWidth, height = innerHeight
    innerWidth = height
    innerHeight = width
    scrollTo(0, 0)
    turnPhoneAndResize()
    // The flight is new: the film is put back and the media is announced ready.
    engage()
    // The same scene: the second rebuild must not lose the scene the first one remembered.
    expect(scrollY).toBeCloseTo(4.65 / 9.8, 5)
    await vi.waitFor(() => expect(position()).toBeCloseTo(4.65, 3), { timeout: 4000, interval: 20 })
    innerWidth = width
    innerHeight = height
  })

  it('keeps the scene through the rebuilds that come before the flight is ready', async () => {
    fly()
    await settle(4.65)
    expect(position()).toBeCloseTo(4.65, 3)
    // The flight comes apart twice, and the new film is still loading both times: the scene
    // the reader was on is waiting for the flight that will honour it.
    scrollTo(0, 0)
    window.dispatchEvent(new StorageEvent('storage', { key: null, newValue: null }))
    window.dispatchEvent(new StorageEvent('storage', { key: null, newValue: null }))
    // The flight is built again, and the media is announced ready.
    engage()
    // The same scene, and not the scroll the shorter page left behind.
    expect(scrollY).toBeCloseTo(4.65 / 9.8, 5)
    await vi.waitFor(() => expect(position()).toBeCloseTo(4.65, 3), { timeout: 4000, interval: 20 })
  })

  it('keeps the scene when the viewport is too short for the flight', async () => {
    fly()
    // The reader is on the strength scene.
    await settle(4.65)
    expect(position()).toBeCloseTo(4.65, 3)
    // The viewport is too short for the flight: the flight cannot run right now, but it can.
    const real = window.matchMedia
    window.matchMedia = query => query === '(min-height:340px)'
      ? { media: query, get matches() { return false }, addListener() {}, removeListener() {} }
      : real(query)
    for (const fn of queries.get('(min-height:340px)') || []) fn({ matches: false })
    window.matchMedia = real
    // The flight is gone, and the page under it is shorter: the browser clamps the scroll the
    // reader was on.
    expect(document.querySelector('video')).toBeNull()
    scrollTo(0, 0)
    // The viewport is tall enough again: the flight is built again, and the media is
    // announced ready.
    for (const fn of queries.get('(min-height:340px)') || []) fn({ matches: true })
    engage()
    // The reader comes back to the place they were on, and not to the clamped scroll: the
    // place survives a viewport that is too short, because the height can come back.
    expect(scrollY).toBeCloseTo(4.65 / 9.8, 5)
  })

  it('a rebuild that takes the flight away for good leaves no stale restore behind', async () => {
    fly()
    await settle(4.65)
    expect(position()).toBeCloseTo(4.65, 3)
    // The motion is turned off: the flight is taken away for good, and the scene it was
    // remembering is not waiting for a flight any more.
    localStorage.setItem('iv_forge_static', '1')
    window.dispatchEvent(new StorageEvent('storage', { key: 'iv_forge_static', newValue: '1' }))
    expect(document.querySelector('video')).toBeNull()
    // The page gets shorter without the flight, and the browser clamps the scroll the reader
    // was on.
    scrollTo(0, 0)
    // The motion comes back: the flight is built again, and the media is announced ready.
    localStorage.removeItem('iv_forge_static')
    window.dispatchEvent(new StorageEvent('storage', { key: 'iv_forge_static', newValue: null }))
    engage()
    // The reader is where the ordinary page left them, and not pulled back to a scene the
    // flight never came back to.
    expect(scrollY).toBeCloseTo(0, 5)
  })

  it('a media error leaves no stale restore behind', async () => {
    fly()
    await settle(4.65)
    expect(position()).toBeCloseTo(4.65, 3)
    // The flight comes apart and is built again: the scene the reader was on is waiting for
    // the flight that will honour it.
    scrollTo(0, 0)
    window.dispatchEvent(new StorageEvent('storage', { key: null, newValue: null }))
    // The media of the new flight fails: the flight is gone for good, and the scene it was
    // remembering is not waiting for a flight any more.
    document.querySelector('video').dispatchEvent(new Event('error'))
    // The flight is built again, and the media is announced ready.
    window.dispatchEvent(new StorageEvent('storage', { key: null, newValue: null }))
    engage()
    // The reader is where the ordinary page left them, and not pulled back to a scene the
    // flight never came back to.
    expect(scrollY).toBeCloseTo(0, 5)
  })

  it('does not report a stall when the reader resumes after a long pause', async () => {
    const video = fly()
    Object.defineProperty(video, 'duration', { value: 9.8, configurable: true })
    // The media never advances: the request that would bring the frames stays pending, and
    // the clock stands where it started.
    let time = 0
    Object.defineProperty(video, 'currentTime', {
      get: () => time,
      set: (value) => { time = value },
      configurable: true,
    })
    video.play = () => Promise.resolve()
    document.querySelector('header button').click()
    expect(document.querySelector('header button').textContent).toBe('Pause')
    // The flight ticks, so the media clock has been read at least once.
    await new Promise(resolve => setTimeout(resolve, 200))
    // The reader pauses and waits longer than the stall timeout.
    document.querySelector('header button').click()
    expect(document.querySelector('header button').textContent).toBe('Play tour')
    await new Promise(resolve => setTimeout(resolve, 3400))
    // The reader resumes. The time they spent paused must not count toward the stall
    // timeout, so the flight plays on instead of reporting a stall.
    document.querySelector('header button').click()
    expect(document.querySelector('header button').textContent).toBe('Pause')
    // The flight keeps playing: no stall is reported for the time the reader was paused.
    await new Promise(resolve => setTimeout(resolve, 500))
    expect(document.querySelector('.flight-status')).toBeFalsy()
    expect(document.querySelector('header button').textContent).toBe('Pause')
  })
})

// The places the flight leaves behind, and the flag that belongs to a gesture. A flight that
// is gone for good leaves nothing behind: the ordinary page has taken over, and the reader's
// scroll is theirs now.
describe('a flight that is gone for good', () => {
  it('a refused playback leaves no place behind', async () => {
    const video = fly()
    Object.defineProperty(video, 'duration', { value: 9.8, configurable: true })
    await settle(4.65)
    expect(position()).toBeCloseTo(4.65, 3)
    // The browser refuses to play: the flight is gone for good, and the ordinary page takes
    // over.
    video.play = () => Promise.reject(new Error('NotAllowedError'))
    document.querySelector('header button').click()
    await new Promise(resolve => setTimeout(resolve, 0))
    expect(document.querySelector('video')).toBeNull()
    // The reader scrolls on the ordinary page.
    scrollTo(0, 0)
    // The flight is built again, and the media is announced ready.
    window.dispatchEvent(new StorageEvent('storage', { key: null, newValue: null }))
    engage()
    // The reader is where the ordinary page left them, and not pulled back to a place the
    // flight never came back to.
    expect(scrollY).toBeCloseTo(0, 5)
  })

  it('a short viewport does not leave a restore behind', async () => {
    fly()
    await settle(4.65)
    expect(position()).toBeCloseTo(4.65, 3)
    // The viewport is too short for the flight: the flight cannot run right now, but it can.
    const real = window.matchMedia
    window.matchMedia = query => query === '(min-height:340px)'
      ? { media: query, get matches() { return false }, addListener() {}, removeListener() {} }
      : real(query)
    for (const fn of queries.get('(min-height:340px)') || []) fn({ matches: false })
    window.matchMedia = real
    // The flight is gone, and the page under it is shorter: the browser clamps the scroll the
    // reader was on.
    expect(document.querySelector('video')).toBeNull()
    scrollTo(0, 0)
    // The motion is turned off: the flight is taken away for good, and the place it was
    // remembering is not waiting for a flight any more.
    localStorage.setItem('iv_forge_static', '1')
    window.dispatchEvent(new StorageEvent('storage', { key: 'iv_forge_static', newValue: '1' }))
    expect(document.querySelector('video')).toBeNull()
    // The motion comes back: the flight is built again, and the media is announced ready.
    localStorage.removeItem('iv_forge_static')
    window.dispatchEvent(new StorageEvent('storage', { key: 'iv_forge_static', newValue: null }))
    engage()
    // The reader is where the ordinary page left them, and not pulled back to a place the
    // flight never came back to.
    expect(scrollY).toBeCloseTo(0, 5)
  })
})

// The drag flag belongs to the gesture that made it, and the click that comes with the
// gesture is the gesture's own.
describe('the drag and the click that belongs to it', () => {
  it('focus before a compatibility click does not turn a touch drag into an activation', () => {
    fly()
    const play = document.querySelector('header button')
    play.click()
    expect(play.textContent).toBe('Pause')
    const down = finger(1, 100, 100, play)
    const dragged = finger(1, 118, 100, play)
    play.dispatchEvent(new TouchEvent('touchstart', { bubbles: true, touches: [down], changedTouches: [down] }))
    play.dispatchEvent(new TouchEvent('touchmove', { bubbles: true, touches: [dragged], changedTouches: [dragged] }))
    expect(play.textContent).toBe('Play tour')
    play.dispatchEvent(new TouchEvent('touchend', { bubbles: true, changedTouches: [dragged] }))
    play.focus()
    play.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1 }))
    expect(play.textContent).toBe('Play tour')
  })
})

// The stall clock belongs to a playback that has begun. A request for playback is not a
// playback: the media clock is not expected to move before the media starts, and a start
// that takes a while is not a media that stopped.
describe('a playback that takes its time to begin', () => {
  it('a slow start is not told the media stalled', async () => {
    const video = fly()
    Object.defineProperty(video, 'duration', { value: 9.8, configurable: true })
    // The media clock: the stand-in media does not move on its own, so the test moves it.
    let time = 0
    Object.defineProperty(video, 'currentTime', {
      get: () => time,
      set: (value) => { time = value },
      configurable: true,
    })
    await settle(4.65)
    // The media is settled where the reader left the flight, so the press starts the
    // playback at once: there is no seek to wait for.
    time = 4.65 * (9.8 - 1 / 48) / 9.8
    // The browser needs a while to begin the playback: the request stays pending, and the
    // media clock does not move until the media starts.
    let begun = null
    video.play = () => new Promise(resolve => { begun = resolve })
    document.querySelector('header button').click()
    expect(document.querySelector('header button').textContent).toBe('Pause')
    // The playback is asked for, and the media takes its time before it begins: the clock
    // does not move for longer than the stall timeout, because the playback has not begun.
    await new Promise(resolve => setTimeout(resolve, 3400))
    // The media is not stalled: the playback was still starting, and the flight says so
    // with nothing.
    expect(document.querySelector('.flight-status')).toBeFalsy()
    expect(document.querySelector('header button').textContent).toBe('Pause')
    // The playback begins, and the flight follows the media from there.
    time = 5
    begun()
    await vi.waitFor(() => expect(position()).toBeGreaterThan(4.9), { timeout: 4000, interval: 20 })
  })
})

// The flight is not the only thing that can ask the media to play. A rejection belongs to
// the claim that asked for it, and a claim the reader has moved on from is not the flight
// they are watching.
describe('a play rejection that belongs to an older claim', () => {
  it('does not take the flight down while a newer claim is seeking', async () => {
    const video = fly()
    Object.defineProperty(video, 'duration', { value: 9.8, configurable: true })
    Object.defineProperty(video, 'seeking', { value: false, configurable: true, writable: true })
    // The media is settled where the reader left the flight, so the press starts the
    // playback at once: there is no seek to wait for.
    await settle(4.65)
    const rejects = []
    video.play = () => new Promise((_, reject) => { rejects.push(reject) })
    const button = document.querySelector('header button')
    button.click()   // the first claim: the playback is asked for and stays pending
    expect(rejects.length).toBe(1)
    button.click()   // the reader pauses
    // The reader scrubs, and the seek that follows is still in flight: the next claim is
    // live, but its playback has not started yet.
    Object.defineProperty(video, 'seeking', { value: true, configurable: true, writable: true })
    button.click()   // and starts again
    expect(rejects.length).toBe(1)
    // The older claim is rejected now. The flight the reader is watching must not end:
    // the rejection belongs to a playback that is not running any more.
    rejects[0](new Error('AbortError'))
    await new Promise(resolve => setTimeout(resolve, 0))
    expect(document.querySelector('video')).toBeTruthy()
    expect(document.body.classList.contains('flight')).toBe(true)
  })
})

// The browser does not always give the flight the scroll it asked for. A page that is
// shorter than the flight thinks clamps the scroll at its end, and a viewport that changes
// moves the end with it. The flight is at the scroll it was given.
describe('a scroll the browser clamps', () => {
  it('does not stop the flight that drove the scroll', async () => {
    const video = fly()
    Object.defineProperty(video, 'duration', { value: 9.8, configurable: true })
    Object.defineProperty(video, 'seeking', { value: false, configurable: true, writable: true })
    // The media clock: the stand-in media does not move on its own, so the test moves it.
    let time = 0
    Object.defineProperty(video, 'currentTime', {
      get: () => time,
      set: (value) => { time = value },
      configurable: true,
    })
    await settle(4.65)
    // The media is settled where the reader left the flight, so the press starts the
    // playback at once: there is no seek to wait for.
    time = 4.65 * (9.8 - 1 / 48) / 9.8
    video.play = () => Promise.resolve()
    document.querySelector('header button').click()
    // The page is taller than the flight thinks, and the browser clamps the scroll it is
    // given: the flight asks for a scroll far down the page and gets a short one.
    Object.defineProperty(document.documentElement, 'scrollHeight', { value: 5000, configurable: true })
    const realScrollTo = globalThis.scrollTo
    globalThis.scrollTo = (x, y) => realScrollTo(x, Math.min(y, 100))
    const ticker = setInterval(() => { time += .05 }, 50)
    try {
      await vi.waitFor(() => expect(scrollY).toBeCloseTo(100, 0), { timeout: 4000, interval: 20 })
      // The scroll the browser sends for its own scroll: the flight is at the scroll it was
      // given, and it does not take that for the reader taking over.
      window.dispatchEvent(new Event('scroll'))
      expect(document.querySelector('header button').textContent).toBe('Pause')
    } finally {
      clearInterval(ticker)
      globalThis.scrollTo = realScrollTo
      delete document.documentElement.scrollHeight
    }
  })
})

// The time the reader spends away is not the media's fault. Every clock the flight keeps
// waiting on the media has to be given that time back.
describe('a manual seek that outlives the reader being away', () => {
  it('a seek still in flight when the frames come back is not told the media stalled', async () => {
    const video = fly()
    Object.defineProperty(video, 'duration', { value: 9.8, configurable: true })
    // The media clock: the stand-in media does not move on its own, so the test moves it.
    let time = 0
    let pending = false
    Object.defineProperty(video, 'currentTime', {
      get: () => time,
      set: (value) => { time = value },
      configurable: true,
    })
    Object.defineProperty(video, 'seeking', { get: () => pending, configurable: true })
    await settle(4.65)
    // The reader scrubs, and the seek that follows is still in flight: the media has not
    // said that it landed.
    pending = true
    time = 1
    // The flight is at rest, so it asks for no frames of its own: a scroll wakes it, and
    // the frame that follows sees the seek and arms the manual seek clock.
    window.dispatchEvent(new Event('scroll'))
    await new Promise(resolve => setTimeout(resolve, 120))
    // The frames the flight asks for are held: the tab is in the background, and the
    // browser does not run them there. The event that says so is not delivered.
    const frames = []
    const realRaf = globalThis.requestAnimationFrame
    const realCancel = globalThis.cancelAnimationFrame
    globalThis.requestAnimationFrame = cb => { frames.push(cb); return frames.length }
    globalThis.cancelAnimationFrame = () => {}
    try {
      await new Promise(resolve => setTimeout(resolve, 4000))
      // The reader comes back: the frame that runs now is far away from the one before it.
      for (const cb of frames.splice(0)) cb(performance.now())
      await new Promise(resolve => setTimeout(resolve, 60))
      // The time the reader spent away is not the media's fault: the seek is still in
      // flight, and the media is not stalled.
      expect(document.querySelector('.flight-status')).toBeFalsy()
    } finally {
      globalThis.requestAnimationFrame = realRaf
      globalThis.cancelAnimationFrame = realCancel
    }
  })



  it('a seek still in flight when the tab is hidden is not told the media stalled', async () => {
    const video = fly()
    Object.defineProperty(video, 'duration', { value: 9.8, configurable: true })
    let time = 0
    let pending = false
    Object.defineProperty(video, 'currentTime', {
      get: () => time,
      set: (value) => { time = value },
      configurable: true,
    })
    Object.defineProperty(video, 'seeking', { get: () => pending, configurable: true })
    await settle(4.65)
    // The reader scrubs, and the seek that follows is still in flight.
    pending = true
    time = 1
    // The flight is at rest, so it asks for no frames of its own: a scroll wakes it, and
    // the frame that follows sees the seek and arms the manual seek clock.
    window.dispatchEvent(new Event('scroll'))
    await new Promise(resolve => setTimeout(resolve, 120))
    // The tab goes into the background: the frames still run there, and the event that
    // says the reader is back is not delivered to the page.
    Object.defineProperty(document, 'hidden', { value: true, configurable: true })
    await new Promise(resolve => setTimeout(resolve, 4000))
    Object.defineProperty(document, 'hidden', { value: false, configurable: true })
    await new Promise(resolve => setTimeout(resolve, 120))
    // The time the reader spent away is not the media's fault: the seek is still in
    // flight, and the media is not stalled.
    expect(document.querySelector('.flight-status')).toBeFalsy()
  })
})
