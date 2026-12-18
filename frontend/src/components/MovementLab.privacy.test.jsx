// @vitest-environment happy-dom
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { readFileSync } from 'node:fs'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import MovementLab from './MovementLab.jsx'
import { startPoseSession, FRAME_MS } from '../lib/pose-session.js'

// The movement lab's privacy promise (ADR 0006, docs/CAPABILITIES.md): the camera frames are read on
// this device, and neither a frame nor a landmark is sent anywhere or kept. The squat maths and the
// session loop have their own tests (pose-core, pose-session, MovementLab); this file runs the
// whole path, the component, the real session loop and the real rep counter, on a fake camera and a
// fake model, with every way out of the page watched: the network, recorders, a canvas read back,
// and every kind of browser storage. The lab does not even keep its rep count: only sets the
// person logs themselves ever persist, so while it runs nothing may be written at all.
//
// What this cannot see is inside MediaPipe itself; that is the build's telemetry plugin
// (scripts/vite-no-mediapipe-telemetry.mjs, its own test) and the real-browser smoke test in ADR 0006.

globalThis.IS_REACT_ACT_ENVIRONMENT = true

/* ------------------------------ the watch ------------------------------ */

let calls, undo
const note = (what, detail = '') => calls.push(detail === '' ? what : `${what} ${detail}`)
function patch(target, key, value) {
  const prev = Object.getOwnPropertyDescriptor(target, key)
  Object.defineProperty(target, key, { configurable: true, writable: true, enumerable: prev ? prev.enumerable : false, value })
  undo.push(() => { if (prev) Object.defineProperty(target, key, prev); else delete target[key] })
}
const Watched = name => class { constructor(...args) { note(`new ${name}`, typeof args[0] === 'string' ? args[0] : '') } }
const watchedStorage = name => {
  const items = new Map()
  return {
    get length() { return items.size },
    key: i => [...items.keys()][i] ?? null,
    getItem: k => (items.has(String(k)) ? items.get(String(k)) : null),
    setItem: (k, v) => { note(`${name}.setItem`, String(k)); items.set(String(k), String(v)) },
    removeItem: k => { note(`${name}.removeItem`, String(k)); items.delete(String(k)) },
    clear: () => { note(`${name}.clear`); items.clear() }
  }
}

/** Puts a note-taking stand-in on every route a frame or a landmark could leave or be kept by. */
function watchEverything() {
  calls = []
  undo = []
  // The network.
  patch(globalThis, 'fetch', async input => { note('fetch', typeof input === 'string' ? input : input?.url || ''); throw new TypeError('offline') })
  patch(globalThis, 'XMLHttpRequest', Watched('XMLHttpRequest'))
  patch(navigator, 'sendBeacon', url => { note('sendBeacon', String(url)); return false })
  for (const name of ['WebSocket', 'EventSource', 'RTCPeerConnection', 'BroadcastChannel']) patch(globalThis, name, Watched(name))
  // Recording or copying what the camera sees.
  for (const name of ['MediaRecorder', 'ImageCapture', 'MediaStreamTrackProcessor', 'VideoFrame']) patch(globalThis, name, Watched(name))
  patch(globalThis, 'createImageBitmap', async () => { note('createImageBitmap'); return null })
  patch(HTMLMediaElement.prototype, 'captureStream', () => { note('captureStream'); return null })
  patch(URL, 'createObjectURL', () => { note('URL.createObjectURL'); return 'blob:watched' })
  // Reading the overlay canvas back as pixels.
  patch(HTMLCanvasElement.prototype, 'toBlob', () => note('canvas.toBlob'))
  patch(HTMLCanvasElement.prototype, 'toDataURL', () => { note('canvas.toDataURL'); return '' })
  // Keeping anything.
  patch(globalThis, 'localStorage', watchedStorage('localStorage'))
  patch(globalThis, 'sessionStorage', watchedStorage('sessionStorage'))
  patch(globalThis, 'indexedDB', { open: name => { note('indexedDB.open', String(name)); throw new Error('no storage') } })
  patch(globalThis, 'caches', { open: async name => { note('caches.open', String(name)); throw new Error('no storage') } })
  Object.defineProperty(document, 'cookie', { configurable: true, get: () => '', set: v => note('document.cookie', String(v).split('=')[0]) })
  undo.push(() => { delete document.cookie })
  // happy-dom has no 2D context. This one draws lines, as the lab does, and notes a pixel read-back.
  const ctx = {
    clearRect: vi.fn(), beginPath: vi.fn(), moveTo: vi.fn(), lineTo: vi.fn(), stroke: vi.fn(),
    getImageData: () => { note('ctx.getImageData'); return null }
  }
  patch(HTMLCanvasElement.prototype, 'getContext', () => ctx)
  return ctx
}
const stopWatching = () => { while (undo?.length) undo.pop()() }

/* --------------------------- a fake camera and model --------------------------- */

// BlazePose indices 23 hip, 25 knee, 27 ankle: a body whose left knee is bent to `deg`.
const body = (deg, visibility = 0.9) => {
  const lm = Array.from({ length: 33 }, () => ({ x: 0.5, y: 0.5, z: 0, visibility }))
  const phi = (180 - deg) * Math.PI / 180
  lm[23] = { x: 0, y: 0, z: 0, visibility }
  lm[25] = { x: 0, y: 1, z: 0, visibility }
  lm[27] = { x: Math.sin(phi), y: 1 + Math.cos(phi), z: 0, visibility }
  return lm
}
const SQUATS = [170, 95, 90, 165, 170, 95, 170]   // two full reps

/** The real session loop (startPoseSession) on a camera and a model that are made up. */
function fakeDevice({ denied = false, modelFails = false, degrees = SQUATS } = {}) {
  const frames = degrees.map(d => body(d))
  const track = { stop: vi.fn() }
  // A real (empty) MediaStream, because a <video> only takes one as its source; the track is the fake.
  const stream = Object.assign(new MediaStream(), { getTracks: () => [track] })
  const media = { getUserMedia: vi.fn(async () => { if (denied) throw Object.assign(new Error('no'), { name: 'NotAllowedError' }); return stream }) }
  const landmarker = { detectForVideo: vi.fn(() => ({ landmarks: frames.length ? [frames.shift()] : [] })), close: vi.fn() }
  const vision = {
    FilesetResolver: { forVisionTasks: vi.fn(async path => ({ path })) },
    PoseLandmarker: { createFromOptions: vi.fn(async () => { if (modelFails) throw new Error('404'); return landmarker }) }
  }
  const queue = []
  const tick = t => { const f = queue.shift(); if (f) f(t) }
  const startSession = opts => startPoseSession({ ...opts, base: './', media, loadVision: async () => vision, raf: f => queue.push(f) })
  return { track, media, landmarker, vision, queue, tick, startSession }
}

/* -------------------------------- the page -------------------------------- */

let host, root, ctx
beforeEach(() => {
  ctx = watchEverything()
  host = document.createElement('div'); document.body.append(host); root = createRoot(host)
})
afterEach(() => {
  act(() => root.unmount()); host.remove()
  stopWatching()
})

const mount = async startSession => act(async () => { root.render(<MovementLab startSession={startSession} />) })
const button = label => [...host.querySelectorAll('button')].find(b => b.textContent === label)
const click = async label => act(async () => { button(label).click() })
const text = () => host.textContent
const startCamera = async () => {
  await click('Start camera')
  await act(async () => { await vi.waitFor(() => expect(text()).toMatch(/Camera on/)) })
}
const frames = n => { for (let i = 0; i < n; i++) act(() => device.tick(i * FRAME_MS)) }
let device

describe('the movement lab runs on a fake camera and keeps every frame on the device', () => {
  it('a running session counts reps and draws the body, and sends and stores nothing', async () => {
    device = fakeDevice()
    await mount(device.startSession)
    expect(calls).toEqual([])
    await startCamera()
    frames(SQUATS.length)

    // It really ran: the model saw every frame, the rep counter counted two squats, the overlay was drawn.
    expect(device.landmarker.detectForVideo).toHaveBeenCalledTimes(SQUATS.length)
    expect(text()).toMatch(/Reps\s*2/)
    expect(text()).toMatch(/Knee\s*170°/)
    expect(ctx.stroke).toHaveBeenCalled()
    expect(device.media.getUserMedia.mock.calls[0][0]).toMatchObject({ audio: false, video: { facingMode: 'user' } })

    // And nothing left the page or was kept while it did.
    expect(calls).toEqual([])
  })

  it('stopping releases the camera and the model and still sends and stores nothing', async () => {
    device = fakeDevice()
    await mount(device.startSession)
    await startCamera()
    frames(4)
    await click('Stop camera')

    expect(device.track.stop).toHaveBeenCalledTimes(1)
    expect(device.landmarker.close).toHaveBeenCalledTimes(1)
    expect(host.querySelector('video').srcObject).toBeNull()
    expect(text()).toMatch(/Camera off/)
    expect(text()).not.toMatch(/Reps/)         // the count is not kept: it goes with the session
    // A frame the loop still has queued is dropped, not processed.
    const seen = device.landmarker.detectForVideo.mock.calls.length
    act(() => device.tick(100 * FRAME_MS))
    expect(device.landmarker.detectForVideo).toHaveBeenCalledTimes(seen)
    expect(calls).toEqual([])
  })

  it('leaving the page while the camera is on releases it and writes nothing on the way out', async () => {
    device = fakeDevice()
    await mount(device.startSession)
    await startCamera()
    frames(3)
    act(() => root.unmount()); root = createRoot(host)

    expect(device.track.stop).toHaveBeenCalledTimes(1)
    expect(device.landmarker.close).toHaveBeenCalledTimes(1)
    expect(calls).toEqual([])
  })

  it('a camera that is declined sends nothing, not even a report of the refusal', async () => {
    device = fakeDevice({ denied: true })
    await mount(device.startSession)
    await click('Start camera')
    await act(async () => { await vi.waitFor(() => expect(host.querySelector('[role="alert"]')).toBeTruthy()) })
    expect(host.querySelector('[role="alert"]').textContent).toMatch(/declined/)
    expect(device.vision.PoseLandmarker.createFromOptions).not.toHaveBeenCalled()
    expect(calls).toEqual([])
  })

  it('a model that will not load releases the camera and sends nothing, not even the error', async () => {
    device = fakeDevice({ modelFails: true })
    await mount(device.startSession)
    await click('Start camera')
    await act(async () => { await vi.waitFor(() => expect(host.querySelector('[role="alert"]')).toBeTruthy()) })
    expect(host.querySelector('[role="alert"]').textContent).toMatch(/pose model/)
    expect(device.track.stop).toHaveBeenCalledTimes(1)
    expect(calls).toEqual([])
  })

  it('frames without a usable body are measured as such and are not kept either', async () => {
    device = fakeDevice({ degrees: [170, 90, 170] })
    // The second frame is a body the model hardly sees: below the visibility the counter trusts.
    const seeing = device.landmarker.detectForVideo.getMockImplementation()
    let n = 0
    device.landmarker.detectForVideo.mockImplementation((...a) => { const r = seeing(...a); if (++n === 2) r.landmarks = [body(90, 0.1)]; return r })
    await mount(device.startSession)
    await startCamera()
    frames(3)
    expect(text()).toMatch(/Reps\s*0/)
    expect(calls).toEqual([])
  })
})

describe('the watch is not blind', () => {
  // An empty list above only means something if each route it watches would have been written down.
  it('notes every route a frame could leave by or be kept in', async () => {
    await fetch('https://example.test/frames').catch(() => {})
    new XMLHttpRequest()
    navigator.sendBeacon('https://example.test/beacon', 'x')
    for (const C of [WebSocket, EventSource, RTCPeerConnection, BroadcastChannel, MediaRecorder, ImageCapture, MediaStreamTrackProcessor, VideoFrame]) new C('x')
    await createImageBitmap(null)
    document.createElement('video').captureStream()
    URL.createObjectURL(new Blob(['x']))
    const canvas = document.createElement('canvas')
    canvas.toBlob(() => {}); canvas.toDataURL(); canvas.getContext('2d').getImageData(0, 0, 1, 1)
    localStorage.setItem('frame', 'x'); localStorage.removeItem('frame'); localStorage.clear()
    sessionStorage.setItem('landmarks', 'x'); sessionStorage.removeItem('landmarks'); sessionStorage.clear()
    expect(() => indexedDB.open('frames')).toThrow()
    await caches.open('frames').catch(() => {})
    document.cookie = 'landmarks=1'
    expect(calls).toEqual([
      'fetch https://example.test/frames', 'new XMLHttpRequest', 'sendBeacon https://example.test/beacon',
      'new WebSocket x', 'new EventSource x', 'new RTCPeerConnection x', 'new BroadcastChannel x',
      'new MediaRecorder x', 'new ImageCapture x', 'new MediaStreamTrackProcessor x', 'new VideoFrame x',
      'createImageBitmap', 'captureStream', 'URL.createObjectURL',
      'canvas.toBlob', 'canvas.toDataURL', 'ctx.getImageData',
      'localStorage.setItem frame', 'localStorage.removeItem frame', 'localStorage.clear',
      'sessionStorage.setItem landmarks', 'sessionStorage.removeItem landmarks', 'sessionStorage.clear',
      'indexedDB.open frames', 'caches.open frames', 'document.cookie landmarks'
    ])
  })
})

describe('the camera code has no way out in it', () => {
  const read = name => readFileSync(new URL(name, import.meta.url), 'utf8')
  // Code without its comments and the text a person reads, so a comment saying "never sent" is not a send.
  const codeOf = src => src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1')
  const importsOf = src => [...codeOf(src).matchAll(/\bimport\s*(?:[^'"()]*?\bfrom\s*)?['"]([^'"]+)['"]|\bimport\(\s*['"]([^'"]+)['"]\s*\)/g)].map(m => m[1] || m[2]).sort()
  const FILES = {
    '../components/MovementLab.jsx': ['../lib/i18n.js', '../lib/pose-session.js', 'react'],
    '../lib/pose-session.js': ['./pose-core.js', '@mediapipe/tasks-vision'],
    '../lib/pose-core.js': []
  }
  const FORBIDDEN = [
    'fetch', 'XMLHttpRequest', 'sendBeacon', 'WebSocket', 'EventSource', 'RTCPeerConnection', 'BroadcastChannel', 'postMessage',
    'MediaRecorder', 'ImageCapture', 'createImageBitmap', 'captureStream', 'MediaStreamTrackProcessor', 'VideoFrame',
    'toDataURL', 'toBlob', 'getImageData', 'createObjectURL',
    'localStorage', 'sessionStorage', 'indexedDB', 'caches', 'cookie', 'useStore', 'useUI'
  ]
  for (const [file, imports] of Object.entries(FILES)) {
    const name = file.split('/').pop()
    it(`${name} reaches only ${imports.length ? imports.join(', ') : 'itself'}: no store, no api, no network or storage call`, () => {
      const src = read(file)
      expect(importsOf(src)).toEqual(imports)
      const used = FORBIDDEN.filter(word => new RegExp(`\\b${word}\\b`).test(codeOf(src)))
      expect(used).toEqual([])
    })
  }
})
