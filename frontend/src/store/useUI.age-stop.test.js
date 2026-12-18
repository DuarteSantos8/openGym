// @vitest-environment happy-dom
// The under-13 stop (lib/age-policy.js STOP_KEY, App.jsx): kept in this tab's sessionStorage, so a
// reload in the same tab opens on the stop screen again, and never in localStorage, where the
// profile (gym_state_v1) and the device's band live.
import { afterEach, expect, it, vi } from 'vitest'

afterEach(() => { sessionStorage.clear(); localStorage.clear(); vi.resetModules() })

it('a reload in the same tab is still stopped; setting and clearing it touch only sessionStorage', async () => {
  let { useUI } = await import('./useUI.js')
  expect(useUI.getState().ageStop).toBe(false)
  useUI.getState().setAgeStop(true)
  expect(useUI.getState().ageStop).toBe(true)
  expect(sessionStorage.getItem('gym_age_stop')).toBe('1')
  expect(localStorage.length).toBe(0)
  // The page loads again: a fresh store reads the session's answer.
  vi.resetModules()
  ;({ useUI } = await import('./useUI.js'))
  expect(useUI.getState().ageStop).toBe(true)
  useUI.getState().setAgeStop(false)
  expect(sessionStorage.getItem('gym_age_stop')).toBeNull()
  vi.resetModules()
  ;({ useUI } = await import('./useUI.js'))
  expect(useUI.getState().ageStop).toBe(false)
})
