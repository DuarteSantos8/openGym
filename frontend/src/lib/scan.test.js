import { describe, it, expect } from 'vitest'
import { importCodeFromImage } from './scan.js'

// The web app scans with the browser camera sheet (components/CameraScan.jsx); the native ML Kit
// scanner went with the app shells (ADR 0016). The browser decoder has its own round-trip test in
// scan-web.test.js.

describe('scan on the web', () => {
  it('importCodeFromImage takes the browser path and is a no-op without a file', async () => {
    expect(await importCodeFromImage(null)).toBeNull()
  })
})
