// @vitest-environment happy-dom
// scanOnce in the app: ML Kit where there is one, the browser's camera sheet in the F-Droid build
// (no ML Kit) and while Google's scanner module is still missing; any other failure is a toast.
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { useUI } from '../store/useUI.js'

const scan = vi.hoisted(() => ({ webScanner: vi.fn(), scanCode: vi.fn() }))
vi.mock('../lib/scan.js', () => ({ MODULE_MISSING: 'module-missing', webScanner: scan.webScanner, scanCode: scan.scanCode }))
const { scanOnce } = await import('./CameraScan.jsx')

beforeEach(() => {
  scan.webScanner.mockReset(); scan.scanCode.mockReset()
  useUI.setState({ sheets: [] })
})

describe('scanOnce (app)', () => {
  it('uses ML Kit and answers its code', async () => {
    scan.webScanner.mockResolvedValue(false)
    scan.scanCode.mockResolvedValue({ value: 'x', fmt: 'qr' })
    expect(await scanOnce()).toEqual({ value: 'x', fmt: 'qr' })
    expect(useUI.getState().sheets).toHaveLength(0)
  })

  it('opens the camera sheet in the build without ML Kit', async () => {
    scan.webScanner.mockResolvedValue(true)
    scanOnce()
    await vi.waitFor(() => expect(useUI.getState().sheets).toHaveLength(1))
    expect(scan.scanCode).not.toHaveBeenCalled()
  })

  it('opens the camera sheet when Google\'s scanner is not there yet', async () => {
    scan.webScanner.mockResolvedValue(false)
    scan.scanCode.mockRejectedValue(new Error('module-missing'))
    scanOnce()
    await vi.waitFor(() => expect(useUI.getState().sheets).toHaveLength(1))
  })

  it('reports any other failure as a toast and answers null', async () => {
    const toast = vi.fn()
    useUI.setState({ toast })
    scan.webScanner.mockResolvedValue(false)
    scan.scanCode.mockRejectedValue(new Error('camera blew up'))
    expect(await scanOnce()).toBeNull()
    expect(toast).toHaveBeenCalledTimes(1)
    expect(useUI.getState().sheets).toHaveLength(0)
  })
})
