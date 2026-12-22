// @vitest-environment happy-dom
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, describe, expect, it, vi } from 'vitest'
import Legal from './Legal.jsx'
import LegalLinks from './LegalLinks.jsx'
import AboutLinks from './AboutLinks.jsx'

globalThis.IS_REACT_ACT_ENVIRONMENT = true
let root, host
const mount = async el => {
  host = document.createElement('div'); document.body.appendChild(host); root = createRoot(host)
  await act(async () => { root.render(<MemoryRouter>{el}</MemoryRouter>) })
}
afterEach(() => { act(() => root.unmount()); host.remove(); vi.unstubAllEnvs() })

describe('Legal', () => {
  it('as a draft, says so and marks what is open', async () => {
    await mount(<Legal page="terms" state={{ draft: true }} />)
    expect(host.querySelector('h1').textContent).toBe('Terms of service')
    expect(host.querySelector('.iv-legal-date').textContent).toBe('Draft for review. Not in force.')
    expect(host.querySelector('mark').textContent).toContain('LAWYER')
  })
  it('in force, gives its date', async () => {
    await mount(<Legal page="privacy" state={{ date: '2027-01-31' }} />)
    expect(host.querySelector('.iv-legal-date').textContent).toBe('Effective date: 2027-01-31')
    expect(host.querySelectorAll('table').length).toBe(3)
  })
  it('shows no text while the pages are not out, or for an unknown address', async () => {
    await mount(<><Legal page="privacy" state={null} /><Legal page="constructor" state={{ draft: true }} /></>)
    expect(host.querySelector('h1')).toBe(null)
    expect(host.textContent).toBe('')
  })
})

describe('the links', () => {
  it('are missing until the pages are out; the contact is always there', async () => {
    await mount(<><LegalLinks /><AboutLinks nav={() => {}} /></>)
    expect(host.querySelector('a')).toBe(null)
    expect(host.textContent).not.toContain('Privacy policy')
    expect(host.textContent).toContain('Contact')
  })
  it('lead to all three pages once they are', async () => {
    vi.stubEnv('VITE_LEGAL_EFFECTIVE', 'draft')
    const nav = vi.fn()
    await mount(<><LegalLinks /><AboutLinks nav={nav} /></>)
    expect([...host.querySelectorAll('a')].map(a => a.getAttribute('href'))).toEqual(['#/legal/privacy', '#/legal/terms', '#/legal/health'])
    await act(async () => { [...host.querySelectorAll('.lrow')].find(r => r.textContent.includes('Health data policy')).click() })
    expect(nav).toHaveBeenCalledWith('/legal/health')
  })
})
