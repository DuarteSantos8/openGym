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
  })
  it('knows the private ranges', () => {
    for (const h of ['10.0.0.2', '172.20.1.1', '127.0.0.1', '100.101.1.2', 'nas', '[::1]']) expect(privateHost(h)).toBe(true)
    for (const h of ['8.8.8.8', '172.32.0.1', 'opengym.ch']) expect(privateHost(h)).toBe(false)
  })
})
