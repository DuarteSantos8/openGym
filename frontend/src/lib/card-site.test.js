import { describe, expect, it } from 'vitest'
import { siteOf, privateHost } from './card-site.js'

describe('the address on a shared picture (#2087)', () => {
  it('a self-hosted web app says its own address', () => {
    expect(siteOf('https://gym.example.org/#/history')).toBe('gym.example.org')
    expect(siteOf('https://www.example.org:8443/')).toBe('example.org')
  })
  it('the phone app says the server it is paired with', () => {
    expect(siteOf('capacitor://localhost/', 'https://gym.example.org')).toBe('gym.example.org')
    expect(siteOf('https://localhost/', 'https://gym.example.org/sub')).toBe('gym.example.org')
  })
  it('an address only the home network knows, or none, keeps opengym.ch', () => {
    expect(siteOf('http://localhost:5173/')).toBe('opengym.ch')
    expect(siteOf('http://192.168.1.20:8080/')).toBe('opengym.ch')
    expect(siteOf('capacitor://localhost/', 'http://nas.local:3000')).toBe('opengym.ch')
    expect(siteOf('capacitor://localhost/', '')).toBe('opengym.ch')
    expect(siteOf('')).toBe('opengym.ch')
    for (const u of ['http://nas.local./', 'http://localhost./', 'http://gym.home.arpa/', 'http://box.lan:3000/', 'http://0.0.0.0:8080/', 'http://[fd00::1]/', 'http://[::ffff:10.0.0.1]/', 'http://[::ffff:127.0.0.1]/'])
      expect(siteOf(u)).toBe('opengym.ch')
  })
  it('a public IPv6 address is an address; a final dot is not printed', () => {
    expect(siteOf('https://[2606:4700:4700::1111]/')).toBe('[2606:4700:4700::1111]')
    expect(siteOf('https://gym.example.org./')).toBe('gym.example.org')
  })
  it('knows the private ranges', () => {
    for (const h of ['10.0.0.2', '172.20.1.1', '127.0.0.1', '100.101.1.2', 'nas', '[::1]']) expect(privateHost(h)).toBe(true)
    for (const h of ['8.8.8.8', '172.32.0.1', 'opengym.ch', '2606:4700::1', '::ffff:8.8.8.8', '::ffff:808:808']) expect(privateHost(h)).toBe(false)
  })
})

describe('fitting the address beside the logo', async () => {
  const { fitLabel } = await import('./card-draw.js')
  // a fake canvas: every character 10 px per 20 px of font
  const ctx = { font: '', measureText(s) { return { width: s.length * (parseInt(this.font.split(' ')[1]) / 2) } } }
  it('keeps a label that fits, shrinks one a little long, cuts one far too long', () => {
    expect(fitLabel(ctx, 'opengym.ch', 200, 20, 'x')).toBe('opengym.ch')
    expect(fitLabel(ctx, 'gym.example.org', 120, 20, 'x')).toBe('gym.example.org')
    expect(ctx.font).toMatch(/^600 16px/)
    const long = fitLabel(ctx, 'a'.repeat(63) + '.example.org', 120, 20, 'x')
    expect(long.endsWith('…')).toBe(true)
    expect(ctx.measureText(long).width).toBeLessThanOrEqual(120)
  })
})
