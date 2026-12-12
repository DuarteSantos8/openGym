// @vitest-environment happy-dom
// N23 step 6, "Watch or health app": pick where the file is from, choose it, see what is new in it,
// import. A CSV first has its columns confirmed; without a date column it cannot go on.
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

globalThis.IS_REACT_ACT_ENVIRONMENT = true

const mocks = vi.hoisted(() => ({ S: null, toast: vi.fn(), sheet: null }))
vi.mock('../store/useStore.js', () => {
  const snap = () => ({ S: mocks.S, update: fn => { fn(mocks.S) } })
  const useStore = selector => (selector ? selector(snap()) : snap())
  useStore.getState = snap
  return { useStore }
})
vi.mock('../store/useUI.js', () => {
  const snap = () => ({ toast: mocks.toast, openSheet: render => { mocks.sheet = render } })
  const useUI = selector => (selector ? selector(snap()) : snap())
  useUI.getState = snap
  return { useUI }
})

const { healthImportSheet } = await import('./HealthImportSheet.jsx')

const GPX = '<?xml version="1.0"?><gpx version="1.1" xmlns="http://www.topografix.com/GPX/1/1"><trk><type>running</type><trkseg>'
  + '<trkpt lat="47" lon="8"><time>2026-11-10T10:00:00Z</time></trkpt>'
  + '<trkpt lat="47.01" lon="8"><time>2026-11-10T10:30:00Z</time></trkpt></trkseg></trk></gpx>'
const file = (name, text) => Object.assign(new Blob([text]), { name })

let root, host, close, chosen
// Reading the file is async; wait until the screen has moved on (a fixed number of ticks is flaky
// under a loaded test run).
const flush = async () => {
  for (let i = 0; i < 200 && host.querySelector('[role="status"]'); i++) {
    await act(async () => { await new Promise(r => setTimeout(r, 10)) })
  }
}
const rowNamed = name => [...host.querySelectorAll('button, [role="button"]')].find(b => b.textContent.includes(name))
const buttonNamed = name => [...host.querySelectorAll('button')].find(b => b.textContent.trim() === name)

beforeEach(async () => {
  localStorage.clear()
  mocks.toast.mockClear()
  mocks.S = { unit: 'kg', workouts: [], bodyweight: [] }
  // The sheet opens a file picker; hand it the file the test chose.
  vi.spyOn(HTMLInputElement.prototype, 'click').mockImplementation(function () {
    Object.defineProperty(this, 'files', { value: [chosen], configurable: true })
    this.onchange()
  })
  close = vi.fn()
  healthImportSheet()
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
  await act(async () => root.render(mocks.sheet(close)))
})
afterEach(() => { act(() => root.unmount()); host.remove(); vi.restoreAllMocks() })

describe('Watch or health app sheet', () => {
  it('lists the sources and says where to find the file once one is chosen', async () => {
    expect(host.textContent).toContain('Garmin')
    expect(host.textContent).toContain('Apple Health')
    expect(host.textContent).not.toContain('Export All Health Data')
    await act(async () => rowNamed('Apple Health').click())
    expect(host.textContent).toContain('Export All Health Data')
  })

  it('reads a GPX run, shows it as new and imports it once', async () => {
    chosen = file('run.gpx', GPX)
    await act(async () => rowNamed('Other watch or bike computer').click())
    await act(async () => buttonNamed('Choose a file').click())
    await flush()
    expect(host.textContent).toContain('What this file holds')
    expect(host.textContent).toContain('1 new of 1')
    await act(async () => buttonNamed('Import').click())
    const acts = Object.values(mocks.S.activities)
    expect(acts).toHaveLength(1)
    // The GPX timestamp is UTC, but the workout is grouped by the device's local day.
    const started = new Date('2026-11-10T10:00:00Z')
    const localDay = [started.getFullYear(), started.getMonth() + 1, started.getDate()]
      .map(value => String(value).padStart(2, '0')).join('-')
    expect(acts[0]).toMatchObject({ d: localDay })
    expect(mocks.toast).toHaveBeenCalledWith('Imported 1 new entry.')
    expect(close).toHaveBeenCalled()
  })

  it('asks which CSV column is which and needs a date column', async () => {
    chosen = file('log.csv', 'when,kg\nyesterday,80\n')
    await act(async () => rowNamed('Spreadsheet (CSV)').click())
    await act(async () => buttonNamed('Choose a file').click())
    await flush()
    expect(host.textContent).toContain('Which column is which?')
    expect(host.textContent).toContain('Choose the date column.')
    expect(buttonNamed('Preview').disabled).toBe(true)
  })

  it('keeps the synced vitals when this device cannot store them on its own', async () => {
    mocks.S.vitals = { '2026-11-10': { steps: 8000, _ts: 1 } }
    const set = Storage.prototype.setItem
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(function (k, v) {
      if (String(k).startsWith('gym_vitals_local_v1')) throw new DOMException('full', 'QuotaExceededError')
      return set.call(this, k, v)
    })
    const sw = host.querySelector('[aria-label="Keep vitals on this device only"]')
    await act(async () => sw.click())
    expect(mocks.S.vitals['2026-11-10']).toEqual({ steps: 8000, _ts: 1 })
    expect(mocks.S.vitalsLocal).not.toBe(true)
    expect(mocks.toast).toHaveBeenCalledWith('Could not save')
  })

  it('says plainly when the file is not one it can read', async () => {
    chosen = file('notes.pdf', 'x')
    await act(async () => rowNamed('Garmin').click())
    await act(async () => buttonNamed('Choose a file').click())
    await flush()
    expect(host.querySelector('[role="alert"]').textContent).toContain('Choose a FIT, GPX, TCX')
  })
})
