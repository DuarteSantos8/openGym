import { describe, expect, it } from 'vitest'
import { SITE, drawBrand, siteFor } from './card-draw.js'

describe('siteFor: the address a card names (#2087)', () => {
  it('names the server it was opened from', () => {
    expect(siteFor('opengym.myselfhosting.org')).toBe('opengym.myselfhosting.org')
    expect(siteFor('gym.example.com')).toBe('gym.example.com')
    expect(siteFor('myhost.tail1234.ts.net')).toBe('myhost.tail1234.ts.net')
    expect(siteFor('opengym.ch')).toBe('opengym.ch')
  })

  it('drops a leading www. and a trailing dot, whatever the case', () => {
    expect(siteFor('WWW.Gym.Example.com.')).toBe('gym.example.com')
  })

  it('keeps opengym.ch where there is no address worth printing', () => {
    for (const h of ['localhost', 'app.localhost', '127.0.0.1', '192.168.1.20', '::1', '[::1]', 'fe80::1', 'nas', 'nas.local', '', undefined, null])
      expect(siteFor(h), String(h)).toBe(SITE)
  })

  it('keeps opengym.ch in the phone apps, whose page runs at localhost whatever server they sync with', () => {
    expect(siteFor('gym.example.com', true)).toBe(SITE)
  })
})

// A canvas stand-in that records the footer's text and measures every character as half the font.
// Any other drawing call is a no-op.
function fakeCtx() {
  const state = {
    texts: [], font: '', fillStyle: '', textAlign: 'left', direction: 'ltr',
    measureText: s => ({ width: s.length * (parseFloat(/(\d+(\.\d+)?)px/.exec(state.font)?.[1]) || 10) / 2 }),
    fillText: (s, x) => { state.texts.push({ s, x, font: state.font }) },
  }
  return new Proxy(state, { get: (o, k) => (k in o ? o[k] : () => {}) })
}
const colors = { bg: '#000000', light: false, label2: '#999' }
const footer = (site, width = 960) => {
  const ctx = fakeCtx()
  drawBrand(ctx, { x: 60, y: 1000, width, colors, family: 'x', size: 40, site })
  return ctx.texts.at(-1)
}

describe('drawBrand: the site at the end of the footer', () => {
  it('prints the site it is given at its usual size', () => {
    expect(footer('opengym.ch')).toMatchObject({ s: 'opengym.ch', x: 1020 })
    expect(footer('opengym.ch').font).toContain('29px')
  })

  it('shrinks a long address to fit beside the logo', () => {
    const long = 'my-very-own-opengym-instance.some-family-name.example.org'
    const t = footer(long)
    expect(t.font).not.toContain('29px')
    expect(t.s).toBe(long)
  })

  it('cuts the front of an address that is too long even at half the size', () => {
    const t = footer('my-very-own-opengym-instance.some-family-name.example.org', 500)
    expect(t.font).toContain('14px')
    expect(t.s.startsWith('…')).toBe(true)
    expect(t.s.endsWith('example.org')).toBe(true)
  })

  it('uses the page\'s own address when not told one', () => {
    const ctx = fakeCtx()
    drawBrand(ctx, { x: 60, y: 1000, width: 960, colors, family: 'x', size: 40 })
    expect(ctx.texts.at(-1).s).toBe(siteFor(globalThis.location?.hostname))
  })
})
