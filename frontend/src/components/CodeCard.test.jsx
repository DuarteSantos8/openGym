// @vitest-environment happy-dom
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

globalThis.IS_REACT_ACT_ENVIRONMENT = true

const mocks = vi.hoisted(() => ({
  mobile: true,
  toasts: [],
  share: vi.fn(),
  copyText: vi.fn(),
}))

vi.mock('../lib/mobile.js', async orig => ({ ...(await orig()), get MOBILE() { return mocks.mobile } }))
vi.mock('../lib/clipboard.js', () => ({ copyText: (...a) => mocks.copyText(...a) }))
vi.mock('../lib/qr.js', () => ({ renderQrToCanvas: vi.fn().mockResolvedValue(21) }))
vi.mock('@capacitor/share', () => ({ Share: { share: (...a) => mocks.share(...a) } }))
vi.mock('../store/useUI.js', () => {
  const ui = { toast: msg => mocks.toasts.push(msg) }
  const useUI = sel => (sel ? sel(ui) : ui)
  useUI.getState = () => ui
  return { useUI }
})

import { CodeCard } from './TrainerSheets.jsx'

let host, root
beforeEach(() => {
  mocks.mobile = true
  mocks.toasts = []
  vi.clearAllMocks()
  mocks.share.mockResolvedValue({})
  mocks.copyText.mockResolvedValue(true)
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
})
afterEach(() => { act(() => root.unmount()); host.remove() })

describe('CodeCard mobile share and copy', () => {
  it('uses @capacitor/share with url on mobile and ignores cancel dismissal', async () => {
    await act(async () => {
      root.render(<CodeCard code="FR-ABCDE-23456" link="https://gym.example.com/#/friends?code=FR-ABCDE-23456" expires={Date.now() + 86400000} uses={1} />)
    })
    const shareBtn = [...host.querySelectorAll('button')].find(b => b.textContent.includes('Share link'))
    await act(async () => { shareBtn.click() })
    expect(mocks.share).toHaveBeenCalledWith({ url: 'https://gym.example.com/#/friends?code=FR-ABCDE-23456' })
    expect(mocks.copyText).not.toHaveBeenCalled()

    // Dismissing the native share sheet must NOT fall back to copy or show an error toast
    mocks.share.mockRejectedValueOnce(new Error('Share canceled'))
    await act(async () => { shareBtn.click() })
    expect(mocks.copyText).not.toHaveBeenCalled()
    expect(mocks.toasts).toEqual([])

    // Copy code uses lib/clipboard.js helper
    const copyBtn = [...host.querySelectorAll('button')].find(b => b.textContent.includes('Copy code'))
    await act(async () => { copyBtn.click() })
    expect(mocks.copyText).toHaveBeenCalledWith('FR-ABCDE-23456')
    expect(mocks.toasts).toEqual(['Copied'])
  })
})
