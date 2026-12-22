// The fork's charter is "no telemetry" (AGENTS.md): no third-party tracker
// may ship in IronVane's own pages. 2026-12-22: production HTML was observed
// carrying an edge-injected Cloudflare Web Analytics beacon (never in any
// commit; the zone injects it). The CSP already blocks the beacon script,
// and no-transform on the HTML cache rules opts out of the injection itself
// (cloudflare/ironvane-preview/SECURITY-HEADERS.md). This check keeps our
// own source from ever carrying a tracker again: the build entry HTML, and
// the headers file the platform serves asset hits with.
//
// A denylist catches the known tracker names; the CSP stays the real
// runtime boundary. Both are pinned here so neither regresses silently.
import { describe, expect, it, vi } from 'vitest'
import { readFileSync, readdirSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const headersFile = readFileSync(new URL('../public/_headers', import.meta.url), 'utf8').replaceAll('\r\n', '\n')
const entryHtml = readFileSync(fileURLToPath(new URL('../index.html', import.meta.url)), 'utf8')

// Markers of third-party trackers in page markup or a CSP host list.
const TRACKERS = [
  'cloudflareinsights.com',
  'data-cf-beacon',
  'beacon.min.js',
  'googletagmanager.com',
  'google-analytics.com',
  'connect.facebook.net',
  'hotjar.com',
  'mixpanel.com',
  'clarity.ms',
  'data-website-id',
]

const trackerMarkersIn = text => TRACKERS.filter(marker => text.toLowerCase().includes(marker))

const htmlCacheRule = (headersText, rule) => {
  const match = new RegExp(`^${rule.replace('/', '\\/')}\\n((?:  .+\\n?)+)`, 'm').exec(headersText)
  return (match?.[1] || '').split('\n').map(line => line.trim()).filter(Boolean)
}

// Every HTML page shipped from public/ (the build also emits index.html,
// served as / and /index.html — covered separately below).
const publicHtmlPages = () => {
  const walk = dir => readdirSync(dir, { withFileTypes: true }).flatMap(entry => {
    const path = `${dir}/${entry.name}`
    return entry.isDirectory() ? walk(path) : (entry.name.endsWith('.html') ? [path] : [])
  })
  return walk(fileURLToPath(new URL('../public', import.meta.url))).map(p => p.replace(/^.*\/public/, '').replaceAll('\\', '/'))
}

describe('no third-party tracker in IronVane pages', () => {
  it('the build entry HTML ships no tracker markup', () => {
    expect(trackerMarkersIn(entryHtml)).toEqual([])
  })

  it('a synthetic page carrying the Web Analytics beacon is flagged, not passed', () => {
    const fixture = [
      '<!DOCTYPE html><html><head></head><body>',
      '<script type="module" src="https://static.cloudflareinsights.com/beacon.min.js/v84a" data-cf-beacon=\'{"token":"x"}\'></script>',
      '</body></html>',
    ].join('\n')
    expect(trackerMarkersIn(fixture)).toEqual(['cloudflareinsights.com', 'data-cf-beacon', 'beacon.min.js'])
  })

  it('the umami build-time opt-in would be flagged, and stays off by default', async () => {
    // Upstream's vite.config.js ships an optional Umami transform that injects
    // a script only when VITE_UMAMI_SRC and VITE_UMAMI_ID are both set at
    // build time. This fork's charter is no telemetry, so pin both directions:
    // a build made with the vars set must fail the denylist, and the default
    // build (no vars) must inject nothing.
    const restore = { src: process.env.VITE_UMAMI_SRC, id: process.env.VITE_UMAMI_ID }
    try {
      const umamiPlugin = async () => {
        vi.resetModules()
        const { default: config } = await import('../vite.config.js')
        return config.plugins.find(plugin => plugin.name === 'opengym-umami')
      }
      process.env.VITE_UMAMI_SRC = 'https://stats.example/script.js'
      process.env.VITE_UMAMI_ID = '00000000-0000-0000-0000-000000000000'
      const injected = (await umamiPlugin()).transformIndexHtml()
      expect(injected.length).toBeGreaterThan(0) // the transform really injects…
      expect(trackerMarkersIn(JSON.stringify(injected))).toContain('data-website-id') // …and the denylist catches it

      delete process.env.VITE_UMAMI_SRC
      delete process.env.VITE_UMAMI_ID
      expect((await umamiPlugin()).transformIndexHtml()).toBeUndefined()
    } finally {
      for (const [key, value] of Object.entries(restore)) {
        if (value === undefined) delete process.env[key]
        else process.env[key] = value
      }
    }
  })

  it('the headers file never allows a known tracker host in its CSP', () => {
    const csp = /Content-Security-Policy: (.+)/.exec(headersFile)?.[1] || ''
    expect(trackerMarkersIn(csp)).toEqual([])
  })

  it('a synthetic CSP that allows the beacon host is flagged, not passed', () => {
    const fixture = "default-src 'self'; script-src 'self' https://static.cloudflareinsights.com/beacon.min.js"
    expect(trackerMarkersIn(fixture)).toEqual(['cloudflareinsights.com', 'beacon.min.js'])
  })

  it('the CSP is present and its script-src is not broad', () => {
    const csp = /Content-Security-Policy: (.+)/.exec(headersFile)?.[1] || ''
    expect(csp.length).toBeGreaterThan(0)
    const scriptSrc = /script-src ([^;]+)/.exec(csp)?.[1] || ''
    expect(scriptSrc.length).toBeGreaterThan(0)
    // Scheme sources and * would allow the beacon host or any future tracker.
    expect(scriptSrc).not.toMatch(/(^|\s)(https?:|\*|\*\.)/)
  })

  it('the HTML cache rules opt out of edge payload rewrites (no beacon injection)', () => {
    for (const rule of ['/', '/index.html']) {
      const lines = htmlCacheRule(headersFile, rule)
      expect(lines, rule).toContain('Cache-Control: no-cache, must-revalidate, no-transform')
    }
    // Every secondary HTML page shipped from public/ needs the same rule —
    // the entry rules above do not cover it (found in review: /forge did not
    // have it). Enumerated from the filesystem so a page added without the
    // opt-out fails here instead of staying injectable.
    for (const page of publicHtmlPages()) {
      const lines = htmlCacheRule(headersFile, page)
      expect(lines, page).toContain('Cache-Control: no-cache, must-revalidate, no-transform')
    }
  })

  it('a synthetic headers file without the opt-out fails the same check', () => {
    const fixture = '/index.html\n  Cache-Control: no-cache, must-revalidate\n\n/forge/index.html\n  Cache-Control: no-cache, must-revalidate\n'
    expect(htmlCacheRule(fixture, '/index.html')).not.toContain('Cache-Control: no-cache, must-revalidate, no-transform')
    expect(htmlCacheRule(fixture, '/forge/index.html')).not.toContain('Cache-Control: no-cache, must-revalidate, no-transform')
  })
})
