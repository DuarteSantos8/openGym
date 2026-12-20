// Settings → Integrations (v1.4.4): which card shows where, and what it says.
import { describe, expect, it } from 'vitest'
import { cardState, directory, webhookUrlProblem, normalizeWebhookUrl, CARDS, PILL } from './integrations.js'

const web = { user: null, demo: false, health: null, server: null, offered: [] }
const ids = ctx => directory(ctx).flatMap(c => c.cards.map(x => x.id))

describe('the directory', () => {
  it('a guest sees no phone health stores (ADR 0016), and webhooks as needing a server', () => {
    expect(cardState('apple-health', web)).toBeNull()
    expect(cardState('health-connect', web)).toBeNull()
    expect(cardState('webhook', web)).toEqual({ status: 'server', action: null })
    expect(cardState('mcp', web)).toEqual({ status: 'server', action: null })
    expect(ids(web)).not.toContain('coach')   // the AI Coach is gone; no card for it
    expect(directory(web).map(c => c.id)).toEqual(['training', 'backup', 'automation', 'ai', 'sister'])
  })

  it('13 to 15 (lib/age-policy.js): nothing that needs an account is offered, the rest stays', () => {
    const young = { ...web, young: true }
    const needAccount = directory(web).flatMap(c => c.cards).filter(c => c.state.status === 'server').map(c => c.id)
    expect(needAccount).toContain('webhook')
    for (const id of needAccount) expect(ids(young)).not.toContain(id)
    expect(ids(young)).toEqual(ids(web).filter(id => !needAccount.includes(id)))
    expect(ids(young).length).toBeGreaterThan(0)
  })

  it('openNutrition (gm-hooks): this device links itself, no server needed; off until linked, never in the demo', () => {
    expect(cardState('opennutrition', web)).toEqual({ status: 'off', action: 'connect' })
    expect(cardState('opennutrition', { ...web, nutrition: { url: 'https://n.example', at: 1 } })).toEqual({ status: 'connected', action: 'manage' })
    expect(cardState('opennutrition', { ...web, nutrition: { url: 'https://n.example', error: 'revoked' } })).toEqual({ status: 'attention', action: 'manage' })
    expect(cardState('opennutrition', { ...web, demo: true })).toBeNull()
    expect(ids({ ...web, mod: id => id !== 'integrations' })).not.toContain('opennutrition')
  })

  it('webhooks: hidden where the server does not offer them, except to its admin', () => {
    const user = { ...web, user: { id: 'u1' } }
    expect(cardState('webhook', user)).toBeNull()
    expect(cardState('webhook', { ...user, admin: true })).toEqual({ status: 'off', action: 'open' })
    const on = { ...user, offered: ['webhook'], server: { providers: [{ id: 'webhook' }], connections: [] } }
    expect(cardState('webhook', on)).toEqual({ status: 'off', action: 'connect' })
    const conn = s => ({ ...on, server: { connections: [{ provider: 'webhook', status: s, paused: s === 'paused' }] } })
    expect(cardState('webhook', conn('connected'))).toEqual({ status: 'connected', action: 'manage' })
    expect(cardState('webhook', conn('attention'))).toEqual({ status: 'attention', action: 'manage' })
    expect(cardState('webhook', conn('paused')).status).toBe('off')
    expect(cardState('mcp', user)).toEqual({ status: null, action: 'open' })
  })

  it('the upload address shows only where the server offers it (ACTIVITY_UPLOADS), to a signed-in profile', () => {
    const user = { ...web, user: { id: 'u1' }, tokens: true }
    expect(cardState('inbox', user)).toBeNull()
    expect(cardState('inbox', { ...user, uploads: true, tokens: false })).toBeNull()
    expect(cardState('inbox', { ...web, uploads: true })).toBeNull()
    expect(cardState('inbox', { ...user, demo: true, uploads: true })).toBeNull()
    const on = { ...user, uploads: true }
    expect(cardState('inbox', on)).toEqual({ status: 'off', action: 'connect' })
    expect(cardState('inbox', { ...on, inbox: { on: true } })).toEqual({ status: 'connected', action: 'manage' })
    // a file this device could not read waits for the person to discard it
    expect(cardState('inbox', { ...on, inbox: { on: true }, inboxUnreadable: 1 })).toEqual({ status: 'attention', action: 'manage' })
    expect(cardState('inbox', { ...on, inboxUnreadable: 2 })).toEqual({ status: 'attention', action: 'manage' })
    expect(directory({ ...on, mod: m => m !== 'integrations' }).flatMap(c => c.cards).some(c => c.id === 'inbox')).toBe(false)
  })

  it('the demo has no Hevy key to spend and no server', () => {
    const demo = { ...web, demo: true }
    expect(cardState('hevy', demo)).toBeNull()
    expect(cardState('webhook', demo).status).toBe('server')
  })

  it('every card says what it does', () => {
    for (const c of CARDS) { expect(c.desc).toBeTruthy(); expect(c.syncs.length).toBeGreaterThan(0) }
    expect(Object.keys(PILL)).toEqual(['connected', 'off', 'attention', 'server'])
  })
})

describe('webhookUrlProblem', () => {
  it('asks for https, or http on a server that opened the home network', () => {
    expect(webhookUrlProblem('')).toMatch(/Paste/)
    expect(webhookUrlProblem('nope')).toMatch(/URL/)
    expect(webhookUrlProblem('http://192.168.1.2:8123/x')).toMatch(/https/)
    expect(webhookUrlProblem('http://192.168.1.2:8123/x', { lan: true })).toBeNull()
    expect(webhookUrlProblem('https://ha.example.com/api/webhook/x')).toBeNull()
    expect(webhookUrlProblem('ftp://x.example.com', { lan: true })).toMatch(/http:\/\//)
  })
})

describe('normalizeWebhookUrl', () => {
  it('puts https:// in front of a pasted host and path, and leaves the rest alone', () => {
    expect(normalizeWebhookUrl(' ha.example.com/api/webhook/x ')).toBe('https://ha.example.com/api/webhook/x')
    expect(normalizeWebhookUrl('homeassistant.local:8123/api/webhook/x')).toBe('https://homeassistant.local:8123/api/webhook/x')
    expect(normalizeWebhookUrl('http://192.168.1.5:8123/x')).toBe('http://192.168.1.5:8123/x')
    expect(normalizeWebhookUrl('ftp://nas/x')).toBe('ftp://nas/x')
    expect(normalizeWebhookUrl('not a url')).toBe('not a url')
    expect(normalizeWebhookUrl('')).toBe('')
  })
})

describe('the WebDAV card (#582)', () => {
  it('needs no server, says when the last backup failed, and stays out of the demo', async () => {
    const { cardState } = await import('./integrations.js')
    expect(cardState('webdav', { user: null })).toEqual({ status: 'off', action: 'connect' })
    expect(cardState('webdav', { webdav: { url: 'https://x/', lastOk: 1 } })).toEqual({ status: 'connected', action: 'manage' })
    expect(cardState('webdav', { webdav: { url: 'https://x/', last: { ok: false } } })).toEqual({ status: 'attention', action: 'manage' })
    expect(cardState('webdav', { webdav: { url: 'https://x/', lastOk: 1, foreign: true } })).toEqual({ status: 'attention', action: 'manage' })
    expect(cardState('webdav', { demo: true })).toBeNull()
  })
})

describe('the calendar card', () => {
  it('needs the server and its tokens, and says when it is on', async () => {
    const { cardState } = await import('./integrations.js')
    expect(cardState('calendar', { user: null })).toEqual({ status: 'server', action: null })
    expect(cardState('calendar', { user: { id: 'u' }, tokens: false })).toBeNull()
    expect(cardState('calendar', { user: { id: 'u' }, tokens: true, calendar: { on: false } })).toEqual({ status: 'off', action: 'connect' })
    expect(cardState('calendar', { user: { id: 'u' }, tokens: true, calendar: { on: true } })).toEqual({ status: 'connected', action: 'manage' })
  })
})

describe('the Strava card (#478)', () => {
  it('only where the server offers it, an admin is told how; then connect, connected or attention', async () => {
    const { cardState } = await import('./integrations.js')
    const u = { user: { id: 'u' } }
    expect(cardState('strava', { user: null })).toEqual({ status: 'server', action: null })
    expect(cardState('strava', { ...u, offered: ['webhook'] })).toBeNull()
    expect(cardState('strava', { ...u, admin: true, offered: [] })).toEqual({ status: 'off', action: 'open' })
    expect(cardState('strava', { ...u, offered: ['strava'], server: { connections: [] } })).toEqual({ status: 'off', action: 'connect' })
    expect(cardState('strava', { ...u, offered: ['strava'], server: { connections: [{ provider: 'strava', status: 'connected' }] } })).toEqual({ status: 'connected', action: 'manage' })
    expect(cardState('strava', { ...u, offered: ['strava'], server: { connections: [{ provider: 'strava', status: 'attention' }] } })).toEqual({ status: 'attention', action: 'manage' })
  })
})
