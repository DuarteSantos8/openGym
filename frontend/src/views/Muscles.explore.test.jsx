// @vitest-environment happy-dom
import React, { act } from 'react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { createRoot } from 'react-dom/client'
import { MemoryRouter } from 'react-router-dom'
import { freshState, useStore } from '../store/useStore.js'
import { createAnatomyScene } from '../lib/anatomy-scene.js'
import Muscles from './Muscles.jsx'

vi.mock('../lib/anatomy-scene.js', () => ({ createAnatomyScene: vi.fn() }))

let host, root, scene
const mount = url => act(async () => {
  root.render(<MemoryRouter initialEntries={[url]}><Muscles /></MemoryRouter>)
})
const button = name => [...host.querySelectorAll('button')].find(b => b.textContent.startsWith(name))
beforeEach(() => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true
  useStore.setState({ S: freshState(), user: null })
  scene = { setLevels: vi.fn(), highlight: vi.fn(), setView: vi.fn(), dispose: vi.fn() }
  createAnatomyScene.mockReset().mockResolvedValue(scene)
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
})
afterEach(() => { act(() => root.unmount()); host.remove() })

it('opens the model on request and shares the same muscle selection with the exercise finder', async () => {
  await mount('/muscles?view=3d')
  expect(createAnatomyScene).toHaveBeenCalledTimes(1)
  const { onPick } = createAnatomyScene.mock.calls[0][1]
  await act(async () => onPick({ id: 'quadriceps' }))
  expect(button('Quads').getAttribute('aria-pressed')).toBe('true')
  expect(host.textContent).toContain('Exercises for Quads')
  const jump = host.querySelector('.iv-mx-jump')
  expect(jump).toBeTruthy()
  expect(jump.textContent).toMatch(/\d.+Quads/)
  await act(async () => jump.click())
  expect(document.activeElement.textContent).toBe('Exercises for Quads')
  expect(host.querySelector('input[aria-label="Search"]')).toBeTruthy()
  expect(host.querySelector('.mx-build')).toBeTruthy()
  await act(async () => button('Calves').click())
  expect(scene.setLevels).toHaveBeenLastCalledWith({ quadriceps: 4, calves: 4 })
  expect(createAnatomyScene).toHaveBeenCalledTimes(1)
  await act(async () => button('Close 3D').click())
  expect(scene.dispose).toHaveBeenCalledTimes(1)
  expect(host.querySelector('.bodymap.tappable')).toBeTruthy()
  expect(host.textContent).toContain('Exercises for Quads + Calves')
})

it('keeps the interactive map, keyboard list and session builder if WebGL fails', async () => {
  createAnatomyScene.mockRejectedValueOnce(Object.assign(new Error(), { code: 'webgl' }))
  await mount('/muscles?m=calves')
  expect(createAnatomyScene).not.toHaveBeenCalled()
  expect(host.textContent).toContain('Exercises for Calves')
  await act(async () => button('Show in 3D').click())
  expect(host.querySelector('[role="alert"]').textContent).toMatch(/cannot show 3D/)
  expect(host.querySelector('.bodymap.tappable')).toBeTruthy()
  await act(async () => button('Quads').click())
  expect(host.textContent).toContain('Exercises for Calves + Quads')
  await act(async () => host.querySelector('.iv-mx-jump').click())
  expect(document.activeElement.textContent).toBe('Exercises for Calves + Quads')
  expect(host.querySelector('.mx-build')).toBeTruthy()
})
