// @vitest-environment happy-dom
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, expect, it, vi } from 'vitest'
import App from './App.jsx'
import { languageOptions } from './components/LanguageChip.jsx'
import { dateLocale, getLang, setLang, t, tn } from './lib/i18n.js'
import { fmtNum } from './lib/format.js'
import { DEF, useStore } from './store/useStore.js'
import { useUI } from './store/useUI.js'
import eu from './locales/eu.js'
import es from './locales/es.js'

vi.mock('./lib/api.js', async importOriginal => ({
  ...await importOriginal(), api: vi.fn(() => Promise.resolve({})), beacon: vi.fn(),
}))
vi.mock('./lib/sound.js', () => ({ prepareAudio: vi.fn(),
  setPlayOnSilent: vi.fn(), setVibrate: vi.fn(), setAlarmBuzzer: vi.fn(),
  beep: vi.fn(), chime: vi.fn(), vibrate: vi.fn(), alertBuzz: vi.fn(), unlock: vi.fn(),
}))

const original = useStore.getState()
let root, host
globalThis.IS_REACT_ACT_ENVIRONMENT = true

afterEach(async () => {
  if (root) { await act(async () => root.unmount()); host.remove(); root = null }
  useUI.getState().stopRest()
  useUI.getState().stopWork()
  useStore.setState(original)
  localStorage.clear()
  await setLang('en')
})

const renderApp = async (path, active = null) => {
  localStorage.setItem('gym_guest', '1')
  window.location.hash = `#/${path}`
  window.scrollTo = vi.fn()
  const S = { ...structuredClone(DEF), lang: 'eu', sound: false, active }
  useStore.setState({ S, user: null, ready: true, boot: vi.fn() })
  useUI.setState({ sheets: [], work: null, timer: null })
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
  await act(async () => root.render(<App />))
}

it('offers Euskara, loads its pack and leaves missing strings on the English fallback', async () => {
  expect(languageOptions()).toContainEqual(expect.objectContaining({ value: 'eu', label: 'Euskara' }))
  await setLang('eu')
  expect(getLang()).toBe('eu')
  expect(document.documentElement.lang).toBe('eu')
  expect(document.documentElement.dir).toBe('ltr')
  expect(dateLocale()).toBe('eu-ES')
  expect(fmtNum(12.5)).toBe('12,5')
  expect(tn('{0} set', '{0} sets', 1)).toBe('1 serie')
  expect(tn('{0} set', '{0} sets', 8)).toBe('8 serie')
  expect(t('{0} of {1} left this week', 2, 4)).toBe('4 saioetatik 2 falta dira aste honetan')
  expect(t('Untranslated sentence')).toBe('Untranslated sentence')
})

it('uses only upstream keys and preserves interpolation markers', () => {
  const marks = s => [...s.matchAll(/\{\d+\}/g)].map(m => m[0]).sort()
  for (const [source, target] of Object.entries(eu)) {
    expect(Object.hasOwn(es, source), source).toBe(true)
    expect(target.trim(), source).not.toBe('')
    expect(marks(target), source).toEqual(marks(source))
  }
})

it('renders Home, the navigation and the empty plan in Euskara', async () => {
  await renderApp('home')
  expect(host.querySelector('#tabbar').textContent).toContain('Hasiera')
  expect(host.querySelector('#tabbar').textContent).toContain('Ariketak')
  expect(host.textContent).toContain('Aste honetan')
  await act(async () => host.querySelector('[data-tour="tab-plan"]').click())
  expect(host.querySelector('h1').textContent).toBe('Plana')
  expect(host.textContent).toContain('Oraindik ez dago errutinarik.')
})

it('renders the active workout controls and set headings in Euskara', async () => {
  await renderApp('workout', { id: 'preview', name: 'Entrenamendua', start: Date.now(), cur: 0, entries: [
    { id: '0025', target: { mode: 'reps' }, sets: [{ w: 12.5, r: 8, done: false }] },
  ] })
  expect(host.querySelector('.whdr').textContent).toContain('Amaitu')
  expect(host.textContent).toContain('Errepikapenak')
  expect(host.textContent).toContain('Pisua (kg)')
})
