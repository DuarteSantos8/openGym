// @vitest-environment happy-dom
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

globalThis.IS_REACT_ACT_ENVIRONMENT = true

vi.mock('../sheets.jsx', () => ({ confirmSheet: vi.fn(({ onConfirm }) => onConfirm?.()) }))

import BleHrSettingsPage from './BleHrSettings.jsx'
import { createMockBleHrPlugin } from '../lib/ble-hr-mock.js'
import { _setBleHrPluginForTest, _resetBleHrPlugin } from '../lib/ble-hr-plugin.js'
import { _resetBleHrForTest, loadBleHrConfig } from '../lib/ble-hr.js'
import { _resetLiveHr } from '../lib/live-hr.js'
import { pageVisible, pageTrail, WATCH_PAGES } from './settings-pages.js'

let host, root
beforeEach(() => {
  _resetBleHrForTest()
  _resetBleHrPlugin()
  _resetLiveHr()
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
})

afterEach(() => {
  act(() => root.unmount())
  host.remove()
  vi.useRealTimers()
})

describe('BleHrSettingsPage & Settings -> Watches placement', () => {
  it('sits under Settings -> Watches and is visible on iOS (or dev mock mode)', () => {
    expect(WATCH_PAGES).toContain('ble-hr')
    expect(pageTrail('ble-hr')).toBe('Watches › Heart rate sensor')
    expect(pageVisible('ble-hr', { mobile: true, ios: true, demo: false })).toBe(true)
    expect(pageVisible('ble-hr', { mobile: true, ios: false, android: true, demo: false })).toBe(false)
    expect(pageVisible('ble-hr', { mobile: false, ios: false, bleMock: true })).toBe(true)
  })

  it('scans, lists OS-connected Fitbit ahead of advertising Polar, connects, and hides simulator controls when not mock', async () => {
    vi.useFakeTimers()
    const mock = createMockBleHrPlugin()
    _setBleHrPluginForTest(mock, { mock: false }) // simulate real native mode (no mock panel)

    await act(async () => { root.render(<BleHrSettingsPage />) })
    await act(async () => { await vi.advanceTimersByTimeAsync(50) })

    expect(host.textContent).toContain('Bluetooth heart-rate sensor')
    expect(host.textContent).not.toContain('Simulator controls')

    const scanBtn = [...host.querySelectorAll('.lrow')].find(el => el.textContent.includes('Scan for sensors'))
    await act(async () => { scanBtn.click(); await vi.advanceTimersByTimeAsync(700) })

    expect(host.textContent).toContain('Fitbit Charge 6 (Mock)')
    expect(host.textContent).toContain('Connected to iPhone')
    expect(host.textContent).toContain('Polar H10 (Mock)')

    // Pick Fitbit
    const fitbitRow = [...host.querySelectorAll('.lrow')].find(el => el.textContent.includes('Fitbit Charge 6 (Mock)'))
    await act(async () => { fitbitRow.click(); await vi.advanceTimersByTimeAsync(300) })

    expect(await loadBleHrConfig()).toEqual({ enabled: true, device: { id: 'mock-fitbit-charge-6', name: 'Fitbit Charge 6 (Mock)' } })
    expect(host.textContent).toContain('Paired sensor')
    expect(host.textContent).toContain('Forget sensor')

    // Forget sensor
    const forgetRow = [...host.querySelectorAll('.lrow')].find(el => el.textContent.includes('Forget sensor'))
    await act(async () => { forgetRow.click(); await vi.advanceTimersByTimeAsync(50) })
    expect(await loadBleHrConfig()).toEqual({ enabled: false, device: null })
  })

  it('shows simulator fault-injection controls only in mock mode', async () => {
    vi.useFakeTimers()
    const mock = createMockBleHrPlugin()
    _setBleHrPluginForTest(mock, { mock: true })

    await act(async () => { root.render(<BleHrSettingsPage />) })
    await act(async () => { await vi.advanceTimersByTimeAsync(50) })

    expect(host.textContent).toContain('Simulator controls')
    expect(host.textContent).toContain('Simulate drop')
    expect(host.textContent).toContain('Simulate background gap')
  })

  it('disconnects a settings preview link on unmount when no workout is recording, keeping the sensor paired', async () => {
    vi.useFakeTimers()
    const mock = createMockBleHrPlugin()
    const discSpy = vi.spyOn(mock, 'disconnect')
    _setBleHrPluginForTest(mock, { mock: false })

    await act(async () => { root.render(<BleHrSettingsPage />) })
    await act(async () => { await vi.advanceTimersByTimeAsync(50) })

    const scanBtn = [...host.querySelectorAll('.lrow')].find(el => el.textContent.includes('Scan for sensors'))
    await act(async () => { scanBtn.click(); await vi.advanceTimersByTimeAsync(700) })

    const fitbitRow = [...host.querySelectorAll('.lrow')].find(el => el.textContent.includes('Fitbit Charge 6 (Mock)'))
    await act(async () => { fitbitRow.click(); await vi.advanceTimersByTimeAsync(300) })
    expect((await mock.status()).state).toBe('connected')

    await act(async () => { root.unmount(); await vi.advanceTimersByTimeAsync(50) })

    expect(discSpy).toHaveBeenCalledWith({ forget: false })
    expect((await mock.status()).state).toBe('idle')
    expect(await loadBleHrConfig()).toEqual({ enabled: true, device: { id: 'mock-fitbit-charge-6', name: 'Fitbit Charge 6 (Mock)' } })
  })
})
