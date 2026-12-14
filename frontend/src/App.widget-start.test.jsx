// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { widgetLinkDeps } from './App.jsx'
import { startOrPreview } from './components/StartSheets.jsx'
import { parseWidgetLink, runWidgetLink } from './lib/widget-links.js'
import { DEF, useStore } from './store/useStore.js'
import { useUI } from './store/useUI.js'

vi.mock('./lib/api.js', async importOriginal => ({
  ...await importOriginal(), api: vi.fn(() => Promise.resolve({})), beacon: vi.fn(),
}))

let original
const link = (url, over = {}) => runWidgetLink(parseWidgetLink(url), { ...widgetLinkDeps(), ...over })

beforeEach(() => {
  original = useStore.getState()
  window.location.hash = '#/'
  window.scrollTo = vi.fn()
  const S = structuredClone(DEF)
  S.weighIn = false
  S.routines = [{ id: 'push', name: 'Push', ex: [{ id: '0025', sets: 3, reps: 8, w: 60 }] }]
  useStore.setState({ S, user: null, ready: true })
  useUI.setState({ sheets: [] })
})

afterEach(() => { useStore.setState(original) })

const setPreview = on => useStore.setState(st => ({ S: { ...st.S, previewStart: on } }))

it('widget links start through the preview-aware start', () => {
  expect(widgetLinkDeps().start).toBe(startOrPreview)
})

it('with Preview before starting on, a widget start opens the preview and starts nothing', () => {
  setPreview(true)
  link('opengym://start?r=push')
  expect(useUI.getState().sheets.length).toBe(1)
  expect(useStore.getState().S.active).toBeFalsy()
})

it('Siri start (today) opens the preview too', () => {
  setPreview(true)
  link('opengym://start?today=1', { todayIds: () => ['push'] })
  expect(useUI.getState().sheets.length).toBe(1)
  expect(useStore.getState().S.active).toBeFalsy()
})

it('with the setting off, a widget start still begins the workout at once', () => {
  link('opengym://start?r=push')
  expect(useStore.getState().S.active).toBeTruthy()
})
