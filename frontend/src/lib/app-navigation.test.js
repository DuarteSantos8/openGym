import { describe, expect, it, vi } from 'vitest'
import { featureShelf, navigationDestinations, navigationParent, navigationSettingsContext } from './app-navigation.js'
import { searchSettings } from '../views/settings-pages.js'
import de from '../locales/de.js'

const tr = key => key
const routes = context => navigationDestinations(context, tr).map(item => item.route)

describe('navigation context', () => {
  it.each([
    ['/home', 'home'], ['/settings', 'settings'], ['/settings/workout', 'settings'],
    ['/app-help', 'settings'], ['/account', 'settings'], ['/admin', 'settings'],
    ['/checkin', 'home'], ['/nutrition', 'home'], ['/assistants', 'settings'],
    ['/connect/one', 'settings'], ['/trainer/m/one', 'settings'],
    ['/plan', 'plan'], ['/plan/r/one', 'plan'], ['/plan/programmes', 'plan'],
    ['/plan/prog/one', 'plan'], ['/start', 'plan'],
    ['/library', 'library'], ['/muscles', 'library'], ['/learn', 'library'],
    ['/community', 'library'], ['/addons', 'library'],
    ['/stats', 'stats'], ['/history', 'stats'], ['/journal', 'stats'],
    ['/structural-balance', 'stats'], ['/tools', 'stats'],
    ['/progress-photos', 'stats'], ['/measurements', 'stats'], ['/workout', 'workout'],
  ])('%s retains the %s destination', (path, expected) => {
    expect(navigationParent(path)).toBe(expected)
  })

  it('preserves the muscle view opened from Progress', () => {
    expect(navigationParent('/muscles', { from: '/stats' })).toBe('stats')
    expect(navigationParent('/muscles', { from: '/library' })).toBe('library')
  })

  it('does not mistake a similarly named unknown route for a known destination', () => {
    expect(navigationParent('/history-import')).toBe('home')
    expect(navigationParent('/planner')).toBe('home')
    expect(navigationParent('/')).toBe('home')
    expect(navigationParent(null)).toBe('home')
  })
})

describe('feature directory availability', () => {
  it('keeps the core reachable without a server and never launches a workout', () => {
    const found = routes({ S: {}, user: null, config: null })
    for (const path of ['/home', '/plan', '/library', '/stats', '/history', '/learn', '/start', '/journal', '/tools', '/settings', '/addons']) {
      expect(found).toContain(path)
    }
    expect(found).not.toContain('/workout')
    expect(new Set(found).size).toBe(found.length)
  })

  it('honors hidden modules without changing the profile', () => {
    const S = { modules: { body: false, nutrition: false, checkin: false, community: false, integrations: false }, workouts: [{ id: 'kept' }] }
    const before = JSON.stringify(S)
    const found = routes({ S, user: { id: 'one' }, config: { shared: { types: [] }, mcp: true } })
    for (const path of ['/stats?section=body', '/measurements', '/progress-photos', '/nutrition', '/checkin', '/community', '/assistants']) expect(found).not.toContain(path)
    expect(JSON.stringify(S)).toBe(before)
  })

  it('keeps nutrition opt-in and preserves legacy check-in visibility', () => {
    expect(routes({ S: {} })).not.toContain('/nutrition')
    expect(routes({ S: { modules: { nutrition: true } } })).toContain('/nutrition')
    expect(routes({ S: { checkIn: false } })).not.toContain('/checkin')
    expect(routes({ S: { checkIn: false, modules: { checkin: true } } })).toContain('/checkin')
    expect(routes({ S: { modules: { bodyfocus: false } } })).toContain('/muscles')
  })

  it('requires an authenticated session and actual server capabilities', () => {
    const config = { shared: { types: ['routine'] }, mcp: true, trainers: { on: true, roles: { trainer: true } } }
    for (const user of [null, { guest: true }]) {
      const found = routes({ S: {}, user, config })
      for (const path of ['/community', '/assistants', '/trainer', '/admin']) expect(found).not.toContain(path)
    }
    const user = { id: 'member' }
    const offered = routes({ S: {}, user, config })
    for (const path of ['/community', '/assistants', '/trainer']) expect(offered).toContain(path)
    expect(offered).not.toContain('/admin')
    const absent = routes({ S: {}, user, config: {} })
    for (const path of ['/community', '/assistants', '/trainer']) expect(absent).not.toContain(path)
  })

  it('offers no AI Coach, whatever an older server config or profile still says', () => {
    const found = routes({ S: { modules: { coach: true } }, user: { id: 'member' }, config: { coach: { enabled: true } } })
    expect(found.some(path => path.startsWith('/coach'))).toBe(false)
  })

  it('respects trainer and admin roles separately', () => {
    expect(routes({ user: { id: 'member' }, config: { trainers: { on: true, roles: {} } } })).not.toContain('/trainer')
    expect(routes({ user: { id: 'lead' }, config: { trainers: { on: true, roles: { lead: true } } } })).toContain('/trainer')
    expect(routes({ user: { id: 'admin', admin: true } })).toContain('/admin')
    expect(routes({ user: { id: 'admin', admin: true }, config: { trainers: { on: false, roles: { trainer: true } } } })).not.toContain('/trainer')
  })

  it('groups Rep Buddy with Tools and lets Back return to the launcher', () => {
    const list = navigationDestinations({}, tr)
    expect(list.find(item => item.id === 'repbuddy')).toMatchObject({
      route: '/tools?repbuddy=1', state: { fromRepBuddyLauncher: true }, group: 'Progress',
      title: 'Video · Rep Buddy',
    })
  })

  it('translates the visible metadata without altering routes', () => {
    const list = navigationDestinations({ S: {} }, key => 'translated:' + key)
    for (const item of list) {
      if (item.id === 'kinelab') expect(item.route).toBe('./kinelab/index.html#home')
      else expect(item.route.startsWith('/')).toBe(true)
      expect(item.title.startsWith('translated:')).toBe(true)
      expect(item.description.startsWith('translated:')).toBe(true)
      expect(item.group.startsWith('translated:')).toBe(true)
      expect(item.icon).toBeTruthy()
    }
  })

  it('uses existing locale keys for every visible destination label', () => {
    const keys = []
    navigationDestinations({
      S: { workouts: [{ id: 'one' }], modules: { nutrition: true } }, user: { id: 'admin', admin: true },
      config: { shared: { types: [] }, mcp: true, trainers: { on: true, roles: { trainer: true } } },
    }, key => { keys.push(key); return key })
    expect(keys.filter(key => !Object.hasOwn(de, key))).toEqual([])
  })
})

describe('shared settings search context', () => {
  const visibleRows = ctx => searchSettings('', ctx, tr, { includeAll: true }).map(item => item.title)

  it('passes the same module, session and server boundaries to the existing help index', () => {
    const ctx = navigationSettingsContext({ S: { modules: { body: false }, sound: false }, user: { id: 'member' }, config: { trainers: { on: true }, api_tokens: true, shared: { types: [] } } })
    expect(ctx.mod('body')).toBe(false)
    expect(ctx.mod('effort')).toBe(true)
    expect(ctx.user.id).toBe('member')
    expect(ctx.trainers).toBe(true)
    expect(ctx.apiTokens).toBe(true)
    expect(ctx.library).toBe(true)
    expect(ctx.sound).toBe(false)
  })

  it('finds media and sync rows only while those profile capabilities exist', () => {
    const user = { id: 'member' }
    const S = { modules: { body: false }, avatar: { m: { hash: 'a'.repeat(64), mime: 'image/jpeg', size: 64 } } }
    const withData = visibleRows(navigationSettingsContext({ S, user, sync: { rev: 1 } }))
    for (const title of ['Export with photos & videos (.zip)', 'Photos & videos', 'Sync now']) expect(withData).toContain(title)
    const withoutData = visibleRows(navigationSettingsContext({ S: {}, user, sync: null }))
    for (const title of ['Export with photos & videos (.zip)', 'Photos & videos', 'Sync now']) expect(withoutData).not.toContain(title)
    expect(visibleRows(navigationSettingsContext({ S, sync: { rev: 1 } }))).not.toContain('Sync now')
  })

  it('uses the effective language for translated exercise-name controls', () => {
    expect(visibleRows(navigationSettingsContext({ S: { lang: 'en', langAuto: true }, config: { default_lang: 'de' } }))).toContain('English exercise names')
    expect(visibleRows(navigationSettingsContext({ S: { lang: 'de-CH' } }))).toContain('English names only')
    expect(visibleRows(navigationSettingsContext({ S: { lang: 'en' } }))).not.toContain('English exercise names')
  })

  it('keeps the advent result tied to the active theme and its real season', () => {
    vi.useFakeTimers()
    try {
      vi.setSystemTime(new Date(2026, 11, 8, 12))
      expect(visibleRows(navigationSettingsContext({ S: { seasonal: { christmas: 'on' } } }))).toContain('Advent calendar')
      expect(visibleRows(navigationSettingsContext({ S: { seasonal: { christmas: 'off' } } }))).not.toContain('Advent calendar')
      vi.setSystemTime(new Date(2026, 6, 8, 12))
      expect(visibleRows(navigationSettingsContext({ S: { seasonal: { christmas: 'on' } } }))).not.toContain('Advent calendar')
    } finally { vi.useRealTimers() }
  })

  it('keeps unsupported device rows hidden and still applies modules to supported devices', () => {
    const context = { S: {}, user: { id: 'member' } }
    const supported = { pushOK: true, nfc: true, pwOn: true }
    const titles = ['Push notifications', 'Set up an NFC sticker', 'Password']
    for (const title of titles) {
      expect(visibleRows(navigationSettingsContext(context))).not.toContain(title)
      expect(visibleRows(navigationSettingsContext(context, supported))).toContain(title)
    }
    expect(visibleRows(navigationSettingsContext({ ...context, S: { modules: { checkin: false } } }, supported))).not.toContain('Set up an NFC sticker')
  })
})

describe('feature shelf recent history', () => {
  it('does not restore cleared entries on a later visit from the same shelf', () => {
    const store = new Map()
    vi.stubGlobal('sessionStorage', {
      getItem: k => store.get(k) ?? null,
      setItem: (k, v) => store.set(k, v),
    })
    vi.stubGlobal('localStorage', { getItem: () => null, setItem: () => {} })
    try {
      const shelf = featureShelf({ guest: true })
      shelf.visit('tools')
      shelf.visit('library')
      shelf.clear()
      shelf.visit('muscles')
      expect(shelf.recent).toEqual(['muscles'])
      expect(JSON.parse([...store.values()][0])).toEqual(['muscles'])
    } finally { vi.unstubAllGlobals() }
  })
})
