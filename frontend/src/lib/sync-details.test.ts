// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest'
import { failureText, syncDetails } from './sync-details.ts'

const base = { version: '1.4.8', environment: 'openGym app on iOS 26.1', online: true, now: Date.UTC(2026, 11, 23, 12) }

describe('the copyable sync details', () => {
  it('name the request, how it failed and since when, and never the server', () => {
    const text = syncDetails({ ...base, probe: 'opengym', sync: { status: 'error', pending: true, lastSynced: Date.UTC(2026, 11, 22), server: 'https://gym.secret-name.example/sub', lastError: { status: 0, code: 'push-blocked', req: 'PUT /api/data', at: Date.UTC(2026, 11, 23, 11), push: true } } })
    expect(text).toContain('Failed: PUT /api/data, no answer could be read (push-blocked), since 2026-12-23T11:00:00Z')
    expect(text).toContain('State: error, changes waiting')
    expect(text).toContain('Last synced: 2026-12-22T00:00:00Z')
    expect(text).toContain('Server over: https')
    expect(text).toContain('Health check just now: openGym answers')
    expect(text).not.toMatch(/secret-name|example/)
  })
  it('say so when nothing is known', () => {
    const text = syncDetails({ ...base, sync: null })
    expect(text).toContain('State: unknown')
    expect(text).toContain('Last synced: never')
    expect(text).not.toContain('Health check')
  })
  it('a failure in words', () => {
    expect(failureText({ status: 403, code: 'bad-response', req: 'PUT /api/data', foreign: true })).toBe("PUT /api/data, HTTP 403, not openGym's answer")
    expect(failureText({ code: 'timeout', req: 'GET /api/data' })).toBe('GET /api/data, no answer in time')
    expect(failureText(null)).toBe('')
  })
})
