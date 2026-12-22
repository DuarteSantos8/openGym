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
import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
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
]

const trackerMarkersIn = text => TRACKERS.filter(marker => text.toLowerCase().includes(marker))

const htmlCacheRule = (headersText, rule) => {
  const match = new RegExp(`^${rule.replace('/', '\\/')}\\n((?:  .+\\n?)+)`, 'm').exec(headersText)
  return (match?.[1] || '').split('\n').map(line => line.trim()).filter(Boolean)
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

  it('the headers file never allows a known tracker host in its CSP', () => {
    const csp = /Content-Security-Policy: (.+)/.exec(headersFile)?.[1] || ''
    expect(trackerMarkersIn(csp)).toEqual([])
  })

  it('a synthetic CSP that allows the beacon host is flagged, not passed', () => {
    const fixture = "default-src 'self'; script-src 'self' https://static.cloudflareinsights.com/beacon.min.js"
    expect(trackerMarkersIn(fixture)).toEqual(['cloudflareinsights.com', 'beacon.min.js'])
  })

  it('the HTML cache rules opt out of edge payload rewrites (no beacon injection)', () => {
    for (const rule of ['/', '/index.html']) {
      const lines = htmlCacheRule(headersFile, rule)
      expect(lines, rule).toContain('Cache-Control: no-cache, must-revalidate, no-transform')
    }
  })

  it('a synthetic headers file without the opt-out fails the same check', () => {
    const fixture = '/index.html\n  Cache-Control: no-cache, must-revalidate\n'
    expect(htmlCacheRule(fixture, '/index.html')).not.toContain('Cache-Control: no-cache, must-revalidate, no-transform')
  })
})
