// @vitest-environment happy-dom
// The Forge's film: a media that fails takes its watcher and its tween with it, and a media
// that stops progressing must not keep the page waiting for a frame that is not coming.
import React, { act } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createRoot } from 'react-dom/client'
import { DEF, useStore } from '../store/useStore.js'
import { filmPosition } from '../lib/forge.js'

vi.mock('react-router-dom', () => ({ useNavigate: () => vi.fn() }))
vi.mock('../components/StartSheets.jsx', () => ({ startPickerSheet: vi.fn() }))

import Forge from './Forge.jsx'

let host, root
beforeEach(() => {
  useStore.setState({ S: structuredClone(DEF), user: null, config: null })
  globalThis.IS_REACT_ACT_ENVIRONMENT = true
  localStorage.removeItem('iv_forge_static')
  Object.defineProperty(globalThis.navigator, 'connection', {
    value: { saveData: false, addEventListener: () => {}, removeEventListener: () => {} },
    configurable: true, writable: true,
  })
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
})
afterEach(() => { act(() => root.unmount()); host.remove() })

const mount = () => act(() => root.render(<Forge />))
// A station of the Forge: the film has a frame of its own, and the film goes to it.
const station = name => {
  for (const b of host.querySelectorAll('nav button')) {
    if (b.textContent.trim() === name) { act(() => b.click()); return }
  }
  throw new Error('no station ' + name)
}
// The film of the stage, with a length the stand-in media does not have on its own.
const film = () => {
  const video = host.querySelector('video')
  Object.defineProperty(video, 'duration', { value: 10, configurable: true })
  return video
}

describe('the film of the Forge', () => {
  it('a media error takes the watcher and the tween with it', async () => {
    mount()
    const video = film()
    station('Strength')
    act(() => video.dispatchEvent(new Event('loadedmetadata')))
    // The film plays on towards the frame of the station.
    await vi.waitFor(() => expect(video.paused).toBe(false))
    // The media fails: the video leaves the page, and what it was doing goes with it. The
    // watcher would keep asking for frames against a video that is no longer there.
    act(() => video.dispatchEvent(new Event('error')))
    await vi.waitFor(() => expect(host.querySelector('video')).toBe(null))
    expect(video.paused).toBe(true)
  })

  it('a media error kills the tween that moves the film backwards', async () => {
    mount()
    const video = film()
    // The film is ahead of the frame of the station, so the tween moves it back.
    video.currentTime = 5
    station('Strength')
    act(() => video.dispatchEvent(new Event('loadedmetadata')))
    await vi.waitFor(() => expect(video.currentTime).toBeLessThan(5))
    act(() => video.dispatchEvent(new Event('error')))
    await vi.waitFor(() => expect(host.querySelector('video')).toBe(null))
    const at = video.currentTime
    await new Promise(resolve => setTimeout(resolve, 200))
    // The tween is dead: the film is not moving any more.
    expect(video.currentTime).toBe(at)
  })

  it('a media that stops progressing does not keep the page waiting', async () => {
    mount()
    const video = film()
    station('Strength')
    act(() => video.dispatchEvent(new Event('loadedmetadata')))
    // The media clock does not move: the request is still pending, and the watcher would keep
    // asking for frames for ever. The stall is three seconds, and the still frame is the
    // answer then, the same one a media error gets.
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 4000)) })
    expect(host.querySelector('video')).toBe(null)
    expect(host.querySelector('img')).toBeTruthy()
  })

  it('a play promise that never settles does not keep the page waiting', async () => {
    mount()
    const video = film()
    // The browser accepts the playback and then never settles the promise: the request is
    // still pending, and no media error is coming.
    video.play = () => new Promise(() => {})
    station('Strength')
    act(() => video.dispatchEvent(new Event('loadedmetadata')))
    // The watchdog starts when the playback is asked for, so the stall is caught even though
    // the play promise never settles. The start has a budget of its own, and the still
    // frame is the answer when it runs out: the same one a media error gets.
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 10000)) })
    expect(host.querySelector('video')).toBe(null)
    expect(host.querySelector('img')).toBeTruthy()
  })

  it('a start that takes a while is not a media that stopped', async () => {
    mount()
    const video = film()
    // The media clock: the stand-in media does not move on its own, so the test moves it.
    let time = 0
    Object.defineProperty(video, 'currentTime', {
      get: () => time,
      set: (value) => { time = value },
      configurable: true,
    })
    // The browser needs a while to begin the playback: the promise settles late, and the
    // media clock moves from there on.
    let ticker = null
    video.play = () => new Promise(resolve => setTimeout(() => {
      ticker = setInterval(() => { time += .2 }, 100)
      resolve()
    }, 4000))
    station('Strength')
    act(() => video.dispatchEvent(new Event('loadedmetadata')))
    // The start takes longer than the stall timeout, and the media clock does not move: a
    // start that is only slow is not a media that stopped, and the film must not be taken
    // away for it.
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 3500)) })
    expect(host.querySelector('video')).toBe(video)
    // The playback begins, and the film plays on.
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 1500)) })
    expect(host.querySelector('video')).toBe(video)
    expect(time).toBeGreaterThan(0)
    clearInterval(ticker)
  })

  it('a reverse seek that never lands does not keep the page waiting', async () => {
    mount()
    const video = film()
    // The film is ahead of the frame of the station, so the station has to move it back. The
    // seek never lands: the request is pending, and the tween would write the time for ever
    // without the media ever getting there.
    video.currentTime = 5
    Object.defineProperty(video, 'seeking', { value: true, configurable: true })
    station('Strength')
    act(() => video.dispatchEvent(new Event('loadedmetadata')))
    // The seek path has the same watchdog as the forward one: the still frame is the answer
    // when the seek never lands, the same one a media error gets.
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 4000)) })
    expect(host.querySelector('video')).toBe(null)
    expect(host.querySelector('img')).toBeTruthy()
  })

  it('a reverse seek that reports the target but never lands falls back to the still frame', async () => {
    mount()
    const video = film()
    // The film is ahead of the frame of the station, so the station has to move it back. The
    // seek never lands: the request is pending, and the media is stuck while it decodes.
    video.currentTime = 5
    Object.defineProperty(video, 'seeking', { value: true, configurable: true })
    station('Strength')
    act(() => video.dispatchEvent(new Event('loadedmetadata')))
    // The media reports the position it was asked for: the request was made, not that it was
    // honoured, and the frame under the station is still the one it came from.
    video.currentTime = .36 * (10 - .045)
    // The watchdog keeps running while the seek is pending: a seek that never lands is the
    // media that is not going anywhere, and the still frame is the answer then, the same one
    // a media error gets.
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 4000)) })
    expect(host.querySelector('video')).toBe(null)
    expect(host.querySelector('img')).toBeTruthy()
  })

  it('a final seek that never lands falls back to the still frame', async () => {
    mount()
    const video = film()
    // The media clock: the stand-in media does not move on its own, so the test moves it.
    let time = 0
    // A write to the clock starts a seek. The seek of the forward path never lands here: the
    // media is stuck while it decodes, so the clock stays where it was and the media says it
    // is still seeking.
    let seeking = false
    Object.defineProperty(video, 'currentTime', {
      get: () => time,
      set: () => { seeking = true },
      configurable: true,
    })
    Object.defineProperty(video, 'seeking', { get: () => seeking, configurable: true })
    // The media plays on towards the frame of the station, and the playback is fine. A paused
    // media does not move its clock, so the ticker stops with it.
    let paused = true
    Object.defineProperty(video, 'paused', { get: () => paused, configurable: true })
    const realPause = video.pause.bind(video)
    video.pause = () => { paused = true; realPause() }
    let ticker = null
    video.play = () => {
      paused = false
      ticker = setInterval(() => { if (!paused) time += .2 }, 100)
      return Promise.resolve()
    }
    station('Strength')
    act(() => video.dispatchEvent(new Event('loadedmetadata')))
    // The film reaches the frame of the station: it is paused there, and the last seek is
    // asked for so the frame under the station is the right one.
    await vi.waitFor(() => expect(paused).toBe(true), { timeout: 8000, interval: 50 })
    // That last seek never lands: the media is stuck while it decodes, and it says so with
    // a seeking flag that never comes down.
    expect(seeking).toBe(true)
    // The watchdog keeps running while the final seek is in flight: a final seek that never
    // lands is a media that is not going anywhere, and the still frame is the answer then,
    // the same one a media error gets.
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 4000)) })
    clearInterval(ticker)
    expect(host.querySelector('video')).toBe(null)
    expect(host.querySelector('img')).toBeTruthy()
  })

  it('a tab that was in the background is not told the media stalled', async () => {
    mount()
    const video = film()
    station('Strength')
    act(() => video.dispatchEvent(new Event('loadedmetadata')))
    // The reader leaves the tab: the media is in the background and the clock does not move.
    Object.defineProperty(document, 'hidden', { value: true, configurable: true })
    document.dispatchEvent(new Event('visibilitychange'))
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 4000)) })
    // The reader comes back to the tab they left.
    Object.defineProperty(document, 'hidden', { value: false, configurable: true })
    document.dispatchEvent(new Event('visibilitychange'))
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 200)) })
    // The time they spent away is not the media's fault: the film is still there.
    expect(host.querySelector('video')).toBe(video)
    expect(host.querySelector('img')).toBeTruthy()
  })

  it('a tab that comes back without the event is not told the media stalled', async () => {
    mount()
    const video = film()
    station('Strength')
    // The frames the film asks for are held: the tab is in the background, and the browser
    // does not run them there.
    const frames = []
    const realRaf = globalThis.requestAnimationFrame
    const realCancel = globalThis.cancelAnimationFrame
    globalThis.requestAnimationFrame = cb => { frames.push(cb); return frames.length }
    globalThis.cancelAnimationFrame = () => {}
    try {
      act(() => video.dispatchEvent(new Event('loadedmetadata')))
      // The playback is asked for, and the promise settles: the stall clock runs from here.
      await act(async () => { await new Promise(resolve => setTimeout(resolve, 0)) })
      // The frame that is waiting runs: the flight is on its way.
      act(() => { for (const cb of frames.splice(0)) cb(performance.now()) })
      // The reader leaves the tab: the frames stop, and the visibility change is not
      // delivered to the page.
      Object.defineProperty(document, 'hidden', { value: true, configurable: true })
      await act(async () => { await new Promise(resolve => setTimeout(resolve, 4000)) })
      // The reader comes back to the tab they left.
      Object.defineProperty(document, 'hidden', { value: false, configurable: true })
      // The frame that comes after the return: it is far away from the one before it.
      act(() => { for (const cb of frames.splice(0)) cb(performance.now()) })
      // The time they spent away is not the media's fault, and the frame loop knows it was
      // not running: the film is still there.
      expect(host.querySelector('video')).toBe(video)
      expect(host.querySelector('img')).toBeTruthy()
    } finally {
      globalThis.requestAnimationFrame = realRaf
      globalThis.cancelAnimationFrame = realCancel
      Object.defineProperty(document, 'hidden', { value: false, configurable: true })
    }
  })

  it('a reverse seek that lands short of the target is asked for again', async () => {
    mount()
    const video = film()
    // The film is ahead of the frame of the station, so the station has to move it back.
    video.currentTime = 5
    // The media is decoding: it reports that it is seeking for a while, and the writes the
    // tween makes do not take.
    const until = performance.now() + 1500
    Object.defineProperty(video, 'seeking', { get: () => performance.now() < until, configurable: true })
    station('Strength')
    act(() => video.dispatchEvent(new Event('loadedmetadata')))
    // The tween is still running and the media is not taking its writes: the film is still
    // on the frame it came from.
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 1200)) })
    expect(video.currentTime).toBeCloseTo(5, 1)
    // The seek lands short of the target: the tween finished while the media was seeking, so
    // the target was never written. The station asks for the rest of the distance instead of
    // waiting for ever over the frame it came from.
    const target = filmPosition(.36) * (10 - .045)
    await vi.waitFor(() => expect(video.currentTime).toBeCloseTo(target, 1), { timeout: 5000, interval: 50 })
    // The film is still there: the station arrived, and it did not fall back to the still
    // frame.
    expect(host.querySelector('video')).toBe(video)
    expect(host.querySelector('img')).toBeTruthy()
  })

  it('a reverse seek that lands short of the target before the tween ends keeps the watchdog', async () => {
    mount()
    const video = film()
    const target = filmPosition(.36) * (10 - .045)
    // The media: the clock the reader sees, and the seek that is in flight. A write to the
    // clock is a request, and the request is not the position until it lands.
    let time = 5
    let seeking = false
    Object.defineProperty(video, 'currentTime', {
      get: () => time,
      set: (value) => {
        // The tween's last write asks for the final destination, and that seek never
        // lands: the media is stuck while it decodes.
        if (value === target) seeking = true
      },
      configurable: true,
    })
    Object.defineProperty(video, 'seeking', { get: () => seeking, configurable: true })
    // The film is ahead of the frame of the station, so the station has to move it back.
    station('Strength')
    act(() => video.dispatchEvent(new Event('loadedmetadata')))
    // The tween is running: it is not over, and its own last write has not been made.
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 200)) })
    // An intermediate seek lands within the tolerance of the target, while the tween is
    // still running.
    time = target - .017
    // The tween finishes, and its last write asks for the final destination: that seek
    // never lands.
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 5000)) })
    // The final seek never lands, and the watchdog was still watching: the still frame is
    // the answer then, the same one a media error gets.
    expect(host.querySelector('video')).toBe(null)
    expect(host.querySelector('img')).toBeTruthy()
  })
})
