// The web image's Content-Security-Policy runs the one inline script in index.html by its hash.
// Change that script and the hash in web/Dockerfile has to change with it, or the app loads
// without its first-paint language and direction. Read off the files themselves.
import { readFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

const root = join(dirname(fileURLToPath(import.meta.url)), '../../..')
const read = p => readFileSync(join(root, p), 'utf8')
const policy = read('web/Dockerfile').match(/^ENV CONTENT_SECURITY_POLICY="([^"]*)"$/m)?.[1] || ''
const directive = name => policy.split(';').map(d => d.trim().split(/\s+/)).find(d => d[0] === name)?.slice(1) || []

describe('web Content-Security-Policy', () => {
  it('allows every inline script in index.html by its hash, and nothing inline beyond that', () => {
    const html = read('frontend/index.html')
    const inline = [...html.matchAll(/<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/g)].map(m => m[1])
    expect(inline.length).toBeGreaterThan(0)
    const scripts = directive('script-src')
    for (const body of inline) expect(scripts).toContain(`'sha256-${createHash('sha256').update(body).digest('base64')}'`)
    expect(scripts).not.toContain("'unsafe-inline'")
    expect(scripts).not.toContain("'unsafe-eval'")
  })
  it('lets WebAssembly compile (the 3D body, the photo pose reader) without allowing eval', () => {
    // Without it Chromium refuses WebAssembly.instantiate and the 3D muscle map shows
    // "The 3D body could not load." (seen under the enforced policy, 2026-11-28).
    expect(directive('script-src')).toContain("'wasm-unsafe-eval'")
  })
  it('keeps what the app needs: blob: media, narrow video frames, no embedding or plugins', () => {
    expect(directive('img-src')).toContain('blob:')
    expect(directive('media-src')).toContain('blob:')
    // Only YouTube's privacy-enhanced player (components/YouTubeVideo.jsx), not even this origin.
    expect(directive('frame-src')).toEqual(['https://www.youtube-nocookie.com'])
    expect(directive('frame-ancestors')).toEqual(["'none'"])
    expect(directive('object-src')).toEqual(["'none'"])
  })
  it('is sent from every block of the template that sets headers of its own', () => {
    const conf = read('web/nginx.conf.template')
    const sets = conf.split('\n').filter(l => /^\s*add_header X-Frame-Options/.test(l)).length
    const csp = conf.split('\n').filter(l => /^\s*add_header Content-Security-Policy "\$\{CONTENT_SECURITY_POLICY\}" always;/.test(l)).length
    expect(csp).toBe(sets)
  })
})

// The hosted build (frontend/vercel.json) sends the same policy as the web image, report-only
// first: a browser reports what it would have blocked and blocks nothing. There is no
// report-uri/report-to collector (review finding M4), so "no reports" can never be observed and
// is not the exit criterion. Enforcing stays a separate change behind a documented manual
// DevTools console review of the main hosted flows — sign-in, plan, workout logging, the Coach
// and media — showing no CSP violations on each.
describe('hosted (Vercel) Content-Security-Policy-Report-Only', () => {
  const vercel = JSON.parse(read('frontend/vercel.json'))
  const everyPage = vercel.headers.find(h => h.source === '/(.*)')?.headers || []
  const reportOnly = everyPage.find(h => h.key === 'Content-Security-Policy-Report-Only')?.value || ''
  it('is sent on every page, and nothing enforces a policy there yet', () => {
    expect(reportOnly).not.toBe('')
    for (const block of vercel.headers) {
      expect(block.headers.map(h => h.key.toLowerCase())).not.toContain('content-security-policy')
    }
  })
  it('is the web image\'s policy, so the hash of index.html\'s inline script stays in one place', () => {
    expect(reportOnly).toBe(policy)
  })
})
