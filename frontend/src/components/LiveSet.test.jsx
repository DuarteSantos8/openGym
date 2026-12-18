// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { it, vi, expect, afterEach } from 'vitest'
import { useStore, DEF } from '../store/useStore.js'
import LiveSet from './LiveSet.jsx'
import * as i18n from '../lib/i18n.js'

globalThis.IS_REACT_ACT_ENVIRONMENT = true
let root, emit, signal
vi.mock('../lib/pose-session.js', () => ({
  async startPoseSession(opts) {
    emit = opts.onFrame
    signal = opts.signal
    Object.defineProperties(opts.video, {
      videoWidth: { value:640 }, videoHeight: { value:640 },
      srcObject: { value:{ getVideoTracks:() => [new EventTarget()] } }
    })
  }
}))
afterEach(() => {
  act(() => root.unmount())
  vi.useRealTimers()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  localStorage.clear()
})

it.each([true,false])('ends after inactivity and respects auto-log %s', async auto => {
  vi.useFakeTimers()
  vi.spyOn(navigator, "locks", "get").mockReturnValue({ request: async (_name, fn) => fn() })
  useStore.setState({ S:structuredClone(DEF), ready:true, user:null })
  const voices = []
  const synth = Object.assign(new EventTarget(), { getVoices: () => voices, speak: vi.fn() })
  vi.stubGlobal('speechSynthesis', synth)
  vi.stubGlobal('SpeechSynthesisUtterance', class { constructor(text) { this.text = text } })
  vi.spyOn(i18n, 'getLang').mockReturnValue('de')
  const host = document.createElement('div')
  root = createRoot(host)
  await act(async () => root.render(<LiveSet mode="row" name="Row" id="0861" />))
  const click = label => act(async () => [...host.querySelectorAll('button')].find(b => b.textContent === label).click())
  const weight = host.querySelector('input[type=number]')
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(weight,'15')
    weight.dispatchEvent(new Event('input',{bubbles:true}))
    if (auto) {
      host.querySelectorAll('input[type=checkbox]')[2].click()
      host.querySelectorAll('input[type=checkbox]')[3].click()
    }
  })
  await click('Start camera')
  for (const x of [.8,.5,.8]) {
    const landmarks = []
    landmarks[11] = {x:.2,y:.5}
    landmarks[13] = {x:.5,y:.5}
    landmarks[15] = {x,y:x === .5 ? .8 : .5}
    act(() => { vi.advanceTimersByTime(300); emit({landmarks}) })
  }
  if (auto) {
    expect(synth.speak).not.toHaveBeenCalled()
    expect(host.textContent).not.toContain('No local voice')
    voices.push({lang:'en',localService:true}, {lang:'de-DE',localService:true})
    act(() => synth.dispatchEvent(new Event('voiceschanged')))
    expect(synth.speak).toHaveBeenCalledWith(expect.objectContaining({text:'1',voice:voices[1]}))
  }
  expect(useStore.getState().S.active).toBeNull()
  await act(async () => vi.advanceTimersByTime(10250))
  expect(signal.aborted).toBe(true)
  expect(host.textContent).toContain('Rest · 80s')
  if (!auto) {
    expect(useStore.getState().S.active).toBeNull()
    await click('Add to workout')
  }
  expect(host.textContent).toContain('Set added')
  expect(useStore.getState().S.active.entries[0].sets).toEqual([{w:15,r:1,done:true,at:expect.any(Number),liveSetId:expect.any(String)}])
})
