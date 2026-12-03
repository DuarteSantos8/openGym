// @vitest-environment happy-dom
// ActivityPreview confirm-to-import (pack Task 3.2): preview, then an explicit Add to history
// saves a cardio activity into S.activities; re-import is idempotent; the file never uploads.
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

globalThis.IS_REACT_ACT_ENVIRONMENT = true
const mocks = vi.hoisted(() => ({ S: null, preview: null }))
vi.mock('../store/useStore.js', async () => {
  const React = await import('react')
  const listeners = new Set()
  const update = mut => { const S = structuredClone(mocks.S); mut(S); mocks.S = S; listeners.forEach(f => f()) }
  const useStore = selector => {
    const [, tick] = React.useReducer(x => x + 1, 0)
    React.useEffect(() => { listeners.add(tick); return () => listeners.delete(tick) }, [])
    return selector({ S: mocks.S })
  }
  useStore.getState = () => ({ S: mocks.S, update })
  return { useStore }
})
vi.mock('../lib/addon-activity.js', async original => ({ ...await original(), previewActivityFile: vi.fn(async () => mocks.preview) }))
import { ActivityPreview } from './Addons.jsx'
import { activitiesOf } from '../lib/activities.js'

let host, root
beforeEach(() => {
  mocks.S = { workouts: [], unit: 'kg' }
  mocks.preview = { kind: 'FIT', filename: 'watch.fit', distanceM: 5000, durationS: 1800, startedAt: Date.parse('2026-11-10T10:00:00Z'), sport: 'run', distanceKm: 5, durationMinutes: 30, localOnly: true }
  host = document.createElement('div'); document.body.append(host); root = createRoot(host)
})
afterEach(() => { act(() => root.unmount()); host.remove() })
const mount = async () => act(async () => root.render(<ActivityPreview />))
const pickFile = async () => {
  const input = host.querySelector('input[type="file"]')
  Object.defineProperty(input, 'files', { value: [{ name: 'watch.fit', size: 10 }], configurable: true })
  await act(async () => input.dispatchEvent(new Event('change', { bubbles: true })))
}
const click = async text => act(async () => [...host.querySelectorAll('button')].find(b => b.textContent === text).click())

describe('ActivityPreview import', () => {
  it('previews without saving, then Add to history saves one activity', async () => {
    await mount()
    await pickFile()
    expect(host.textContent).toContain('watch.fit')
    expect(activitiesOf(mocks.S)).toHaveLength(0)   // preview alone writes nothing
    await click('Add to history')
    const acts = activitiesOf(mocks.S)
    expect(acts).toHaveLength(1)
    expect(acts[0]).toMatchObject({ sport: 'run', min: 30, km: 5, src: 'import' })
    expect(host.textContent).toContain('Added to history.')
  })
  it('a second Add to history does not duplicate', async () => {
    await mount()
    await pickFile()
    await click('Add to history')
    await click('Add to history')
    expect(activitiesOf(mocks.S)).toHaveLength(1)
    expect(host.textContent).toContain('Already in your history.')
  })
  it('a sub-minute activity shows no Add to history button', async () => {
    mocks.preview = { ...mocks.preview, durationS: 20, durationMinutes: 0.3 }
    await mount()
    await pickFile()
    expect([...host.querySelectorAll('button')].some(b => b.textContent === 'Add to history')).toBe(false)
  })
  it('keeps an unsupported preview visible and does not offer to save it', async () => {
    mocks.preview = { ...mocks.preview, distanceM: 1_200_000, distanceKm: 1200 }
    await mount()
    await pickFile()
    expect(host.textContent).toContain('watch.fit')
    expect(host.querySelector('[role="status"]')?.textContent).toBe('Unsupported entry')
    expect([...host.querySelectorAll('button')].some(b => b.textContent === 'Add to history')).toBe(false)
    expect(activitiesOf(mocks.S)).toHaveLength(0)
  })
  it('a file with several activities says only the first is added', async () => {
    mocks.preview = { ...mocks.preview, activityCount: 3 }
    await mount()
    await pickFile()
    expect(host.querySelector('[data-activity-count]').textContent).toBe('3 activities found. Only the first one is added to your history.')
    mocks.preview = { ...mocks.preview, activityCount: 1 }
    await pickFile()
    expect(host.querySelector('[data-activity-count]')).toBeNull()
  })
})
