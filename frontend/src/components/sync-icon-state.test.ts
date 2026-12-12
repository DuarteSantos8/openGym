// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest'
import { syncIconState } from './sync-icon-state.ts'

const base = { online: true, waited: false, busyShown: false, user: { id: 'u' }, guest: false, demo: false, onboarding: false, mobile: false }
const sync = (status: string, extra = {}) => ({ status, pending: false, lastError: null, busy: false, ...extra })
const st = (status: string, o = {}, extra = {}) => syncIconState(sync(status, extra), { ...base, ...o })

describe('syncIconState', () => {
  it('ok: cloud, ok tone, no spin, label is the view line', () => {
    const s = st('ok')
    expect(s).toMatchObject({ icon: 'cloud', tone: 'ok', spin: false, label: 'All synced' })
    expect(s?.label).toBe(s?.view?.line)
  })
  it('pending past the grace: reset, wait', () => {
    expect(st('pending', { waited: true })).toMatchObject({ icon: 'reset', tone: 'wait', spin: false })
  })
  it('held: reset, wait, no grace needed', () => {
    expect(st('held')).toMatchObject({ icon: 'reset', tone: 'wait' })
  })
  it('offline (server): cloudSlash, off', () => {
    expect(st('offline')).toMatchObject({ icon: 'cloudSlash', tone: 'off' })
  })
  it('error: warning, bad', () => {
    expect(st('error', {}, { lastError: { status: 500 } })).toMatchObject({ icon: 'warning', tone: 'bad' })
  })
  it('auth: lock, bad', () => {
    expect(st('auth')).toMatchObject({ icon: 'lock', tone: 'bad' })
  })
  it('auth shows with no user: the session ended', () => {
    expect(st('auth', { user: null })).toMatchObject({ icon: 'lock', tone: 'bad' })
  })
  it('a guest in a browser: lock, tone quiet', () => {
    expect(st('local', { user: null, guest: true })).toMatchObject({ icon: 'lock', tone: 'quiet' })
  })
  it('returns null for a phone kept local, the demo, onboarding, and nobody signed in', () => {
    expect(st('local', { mobile: true, user: null, guest: true })).toBeNull()
    expect(st('ok', { demo: true })).toBeNull()
    expect(st('ok', { onboarding: true })).toBeNull()
    expect(st('local', { user: null })).toBeNull()
    expect(syncIconState(null, base)).toBeNull()
  })
  it('status pending before the grace reads as ok: cloud, grey', () => {
    expect(st('pending')).toMatchObject({ icon: 'cloud', tone: 'ok', label: 'All synced' })
  })
  it('busy under 400 ms does not change the icon', () => {
    expect(st('ok', { busyShown: false }, { busy: true })).toMatchObject({ icon: 'cloud', tone: 'ok', spin: false })
    expect(st('pending', { busyShown: false }, { busy: true })).toMatchObject({ icon: 'cloud', tone: 'ok', spin: false })
  })
  it('busy shown while ok or pending: reset, tone busy, spin true, label "Syncing…"', () => {
    for (const status of ['ok', 'pending']) {
      expect(st(status, { busyShown: true }, { busy: true })).toMatchObject({ icon: 'reset', tone: 'busy', spin: true, label: 'Syncing…' })
    }
    expect(st('pending', { busyShown: true, waited: true })).toMatchObject({ tone: 'busy', spin: true })
  })
  it("busy shown while offline, error or auth keeps that state's icon, spin false", () => {
    expect(st('offline', { busyShown: true })).toMatchObject({ icon: 'cloudSlash', spin: false })
    expect(st('error', { busyShown: true })).toMatchObject({ icon: 'warning', spin: false })
    expect(st('auth', { busyShown: true })).toMatchObject({ icon: 'lock', spin: false })
    expect(st('held', { busyShown: true })).toMatchObject({ tone: 'wait', spin: false })
  })
  it('device offline wins over a stale ok, and over busy', () => {
    expect(st('ok', { online: false })).toMatchObject({ icon: 'cloudSlash', tone: 'off' })
    expect(st('ok', { online: false, busyShown: true })).toMatchObject({ icon: 'cloudSlash', spin: false })
    expect(st('pending', { online: false })).toMatchObject({ icon: 'cloudSlash', tone: 'off' })
  })
})

