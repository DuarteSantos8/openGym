// @vitest-environment happy-dom
// Settings → API tokens, the pure half (lib/api-tokens.js): the categories a token can hold, the
// Full access choice, the words for a token's scopes, and the activity log's lines. The categories
// are compared with the server's own list, so a category added there cannot be missing here.
import { afterEach, describe, expect, it, vi } from 'vitest'
import { TOKEN_CATEGORIES as SERVER_CATEGORIES } from '../../../api/tokens.js'
import {
  TOKEN_CATEGORIES, fullAccess, isFullAccess, completeScopes, knownCategories, levelOptions, fullAccessLine,
  tokenLine, listActivity, keyLabel, activityTime, activityInfo,
} from './api-tokens.js'
import { fmtDate, fmtClock } from './format.js'
import { categoryLabel } from './sharing-api.js'

const NOW = new Date(2026, 11, 14, 21, 0).getTime()
const FULL = { workouts: 'apply', plans: 'apply', bodyweight: 'apply', measurements: 'apply', notes: 'view', settings: 'apply' }

describe('the categories', () => {
  it('are the server\'s, ids and most levels, in the same order', () => {
    expect(TOKEN_CATEGORIES).toEqual(SERVER_CATEGORIES)
  })
  it('hold Settings at Change directly and Notes at See at most', () => {
    expect(TOKEN_CATEGORIES.find(c => c.id === 'settings')).toEqual({ id: 'settings', max: 'apply' })
    expect(TOKEN_CATEGORIES.find(c => c.id === 'notes')).toEqual({ id: 'notes', max: 'view' })
    expect(categoryLabel('settings')).toBe('Settings')
  })
})

describe('Full access', () => {
  it('is every category at the most it can reach', () => {
    expect(fullAccess()).toEqual(FULL)
    expect(fullAccess(SERVER_CATEGORIES)).toEqual(FULL)
    expect(fullAccess([{ id: 'sleep', max: 'view' }, { id: 'steps', max: 'apply' }])).toEqual({ sleep: 'view', steps: 'apply' })
  })
  it('is recognised only when every category is at its most', () => {
    expect(isFullAccess(FULL)).toBe(true)
    expect(isFullAccess({ ...FULL, settings: 'view' })).toBe(false)
    expect(isFullAccess({ ...FULL, notes: 'off' })).toBe(false)
    expect(isFullAccess({ workouts: 'view', plans: 'view' })).toBe(false)
    expect(isFullAccess({})).toBe(false)
    expect(isFullAccess(null)).toBe(false)
    expect(isFullAccess({ sleep: 'view' }, [{ id: 'sleep', max: 'view' }])).toBe(true)
  })
  it('says what it allows in one plain line, and what it never does', () => {
    const line = fullAccessLine()
    expect(line).toBe('This app can see and change your workouts, plans, body weight, measurements and settings, and see your notes. It can’t see photos, sign you in or make other tokens.')
    expect(line).not.toMatch(/[—–]/)
  })
})

describe('scopes of a request or a form', () => {
  it('are completed to every category, a missing or unknown level being off', () => {
    expect(completeScopes({ workouts: 'view', settings: 'apply' })).toEqual({ workouts: 'view', plans: 'off', bodyweight: 'off', measurements: 'off', notes: 'off', settings: 'apply' })
    expect(completeScopes()).toEqual({ workouts: 'off', plans: 'off', bodyweight: 'off', measurements: 'off', notes: 'off', settings: 'off' })
    expect(completeScopes({ workouts: 'suggest', plans: 5 })).toEqual(completeScopes())
  })
  it('never exceed what a category can reach, like the server\'s own check', () => {
    expect(completeScopes({ notes: 'apply' }).notes).toBe('view')
  })
  it('keep only the categories asked for, so nothing the page did not show is carried', () => {
    const shown = [{ id: 'workouts', max: 'apply' }, { id: 'sleep', max: 'view' }]
    expect(completeScopes({ workouts: 'view', sleep: 'apply', ghost: 'apply', settings: 'apply' }, shown)).toEqual({ workouts: 'view', sleep: 'view' })
  })
  it('read the server\'s own list of categories, or none when it is not a list', () => {
    expect(knownCategories([{ id: 'workouts', max: 'apply' }, { id: 'notes', max: 'view' }])).toEqual([{ id: 'workouts', max: 'apply' }, { id: 'notes', max: 'view' }])
    expect(knownCategories([{ id: 'workouts', max: 'apply' }, { id: 'bad id', max: 'apply' }, { id: 'x', max: 'weird' }, null, 'plans'])).toEqual([{ id: 'workouts', max: 'apply' }])
    expect(knownCategories(undefined)).toBe(null)
    expect(knownCategories([])).toBe(null)
    expect(knownCategories([{ id: '__proto__!', max: 'apply' }])).toBe(null)
    expect(knownCategories('workouts')).toBe(null)
  })
})

describe('the levels a category offers', () => {
  const cat = id => TOKEN_CATEGORIES.find(c => c.id === id)
  it('are Off, See and Change directly, Notes only up to See', () => {
    expect(levelOptions(cat('workouts')).map(o => o.value)).toEqual(['off', 'view', 'apply'])
    expect(levelOptions(cat('workouts')).map(o => o.label)).toEqual(['Off', 'See', 'Change directly'])
    expect(levelOptions(cat('notes')).map(o => o.value)).toEqual(['off', 'view'])
  })
  it('say in plain words what Settings at See and at Change directly mean', () => {
    const [off, see, change] = levelOptions(cat('settings'))
    expect(off.subtitle).toBeUndefined()
    expect(see.subtitle).toBe('Your preferences, like the rest timer, reminders and theme.')
    expect(change.subtitle).toBe('Also changes your preferences, but not the weight unit or your gyms.')
    expect(levelOptions(cat('workouts')).every(o => o.subtitle === undefined)).toBe(true)
  })
})

describe('tokenLine', () => {
  it('says what a token sees and may change', () => {
    expect(tokenLine({ workouts: 'view', plans: 'apply' })).toBe('Sees: Workouts, Plans & routines. May change: Plans & routines')
    expect(tokenLine({ workouts: 'off' })).toBe('Sees nothing right now')
    expect(tokenLine({}, 'inbox')).toBe('Can only send activity files')
  })
  it('describes settings access, so a settings-only token does not read as seeing nothing', () => {
    expect(tokenLine({ workouts: 'off', settings: 'view' })).toBe('Sees: Settings')
    expect(tokenLine({ settings: 'apply' })).toBe('Sees: Settings. May change: Settings')
    expect(tokenLine(FULL)).toBe('Sees: Workouts, Plans & routines, Body weight, Body measurements, Notes, Settings. May change: Workouts, Plans & routines, Body weight, Body measurements, Settings')
  })
  it('names a category this app has no word for by its id, never as nothing', () => {
    expect(tokenLine({ workouts: 'view', sleep: 'apply' })).toBe('Sees: Workouts, sleep. May change: sleep')
  })
})

describe('listActivity', () => {
  const answers = []
  const stub = body => vi.stubGlobal('fetch', vi.fn(async (url, init) => { answers.push([url, init]); return { ok: true, status: 200, json: async () => body } }))
  afterEach(() => { vi.unstubAllGlobals(); answers.length = 0 })

  it('reads the whole profile\'s log with no arguments', async () => {
    stub({ entries: [], nextBefore: null })
    await expect(listActivity()).resolves.toEqual({ entries: [], nextBefore: null })
    expect(answers[0][0]).toBe('/api/tokens/activity')
    expect((answers[0][1].method || 'GET').toUpperCase()).toBe('GET')
  })
  it('keeps one token\'s lines and pages with before', async () => {
    stub({ entries: [], nextBefore: null })
    await listActivity('t_1')
    await listActivity('t_1', { limit: 20, before: 1700 })
    await listActivity(null, { before: 5 })
    expect(answers.map(a => a[0])).toEqual([
      '/api/tokens/activity?id=t_1',
      '/api/tokens/activity?id=t_1&limit=20&before=1700',
      '/api/tokens/activity?before=5',
    ])
  })
  it('encodes an id it was handed', async () => {
    stub({ entries: [], nextBefore: null })
    await listActivity('t 1&x=2')
    expect(answers[0][0]).toBe('/api/tokens/activity?id=t+1%26x%3D2')
  })
  it('fails the way every api() call does when the server says no', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: false, status: 401, json: async () => ({ error: 'not signed in' }) })))
    await expect(listActivity('t_1')).rejects.toMatchObject({ status: 401, message: 'not signed in' })
  })
})

describe('what a changed key is called', () => {
  it('is the app\'s own word where it has one', () => {
    expect(keyLabel('restSec')).toBe('Rest timer')
    expect(keyLabel('theme')).toBe('Theme')
    expect(keyLabel('lang')).toBe('Language')
    expect(keyLabel('routines')).toBe('Routines')
    expect(keyLabel('bodyweight')).toBe('Body weight')
    expect(keyLabel('targetW')).toBe('Target weight')
  })
  it('is the key itself where it has not, and never something inherited', () => {
    expect(keyLabel('someNewKey')).toBe('someNewKey')
    expect(keyLabel('constructor')).toBe('constructor')
    expect(keyLabel('toString')).toBe('toString')
    expect(keyLabel(undefined)).toBe('')
  })
})

describe('the time of a line', () => {
  it('is the day and the clock, with the year only for another year', () => {
    const same = new Date(2026, 10, 3, 20, 51).getTime()
    const before = new Date(2025, 11, 14, 8, 5).getTime()
    expect(activityTime(same, NOW)).toBe(fmtDate('2026-11-03') + ' · ' + fmtClock(same))
    expect(activityTime(before, NOW)).toBe(fmtDate('2025-12-14', false, true) + ' · ' + fmtClock(before))
  })
})

describe('a line of the log', () => {
  const base = { id: 'a_1', ts: NOW - 3600e3, tokenId: 't_1', tokenName: 'Claude' }
  it('"Made" says what the token was allowed', () => {
    const i = activityInfo({ ...base, ev: 'create', scopes: { workouts: 'view', plans: 'apply' } }, { now: NOW })
    expect(i).toMatchObject({ title: 'Made', who: 'Claude', scopes: 'Sees: Workouts, Plans & routines. May change: Plans & routines', keys: [], more: 0, count: 0 })
    expect(i.time).toBe(activityTime(base.ts, NOW))
    expect(i.tool).toBeUndefined()
  })
  it('"Ended" is a revoked token', () => {
    expect(activityInfo({ ...base, ev: 'revoke' }, { now: NOW })).toMatchObject({ title: 'Ended', keys: [], scopes: undefined })
  })
  it('"Changed" names the categories, the MCP tool and the keys by their readable names', () => {
    const i = activityInfo({ ...base, ev: 'write', tool: 'update_settings', categories: ['plans', 'settings'], keys: ['restSec', 'theme', 'routines'] }, { now: NOW })
    expect(i).toMatchObject({ title: 'Changed Plans & routines, Settings', tool: 'update_settings', keys: ['Rest timer', 'Theme', 'Routines'], more: 0 })
  })
  it('"Changed" shows a few keys and counts the rest, the ones the server left out included', () => {
    const keys = ['restSec', 'theme', 'lang', 'weekStart', 'weirdKey']
    const i = activityInfo({ ...base, ev: 'write', categories: ['settings'], keys, more: 2 }, { now: NOW })
    expect(i.keys).toEqual(['Rest timer', 'Theme', 'Language'])
    expect(i.more).toBe(4)
    expect(activityInfo({ ...base, ev: 'write', categories: ['settings'], keys: ['weirdKey'] }, { now: NOW }).keys).toEqual(['weirdKey'])
  })
  it('"Changed" without categories still says what changed', () => {
    expect(activityInfo({ ...base, ev: 'write', keys: ['theme'] }, { now: NOW }).title).toBe('Changed Theme')
  })
  it('"Refused" names the setting it was about, and how often', () => {
    const i = activityInfo({ ...base, ev: 'refused', code: 'bad-setting', key: 'restSec', tool: 'update_settings', n: 3 }, { now: NOW })
    expect(i).toMatchObject({ title: 'Refused', keys: ['Rest timer'], tool: 'update_settings', count: 3 })
    expect(activityInfo({ ...base, ev: 'refused', code: 'scope', n: 1 }, { now: NOW })).toMatchObject({ title: 'Refused', keys: [], count: 0 })
  })
  it('names a connector by its assistant, any other token by its name', () => {
    expect(activityInfo({ ...base, ev: 'revoke', assistant: 'claude', tokenName: 'Claude (connector)' }, { now: NOW }).who).toBe('Claude')
    expect(activityInfo({ ...base, ev: 'revoke', assistant: 'other', tokenName: 'Some app (connector)' }, { now: NOW }).who).toBe('Some app (connector)')
    expect(activityInfo({ ...base, ev: 'revoke' }, { now: NOW }).who).toBe('Claude')
  })
  it('does not trust a line it does not know', () => {
    expect(activityInfo({ ...base, ev: 'something-new' }, { now: NOW }).title).toBe('something-new')
    expect(() => activityInfo({}, { now: NOW })).not.toThrow()
    expect(() => activityInfo(null, { now: NOW })).not.toThrow()
  })
})
