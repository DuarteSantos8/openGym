/* The code the app splits off and loads on demand (the photo and video ingest, the QR reader, the
 * local Coach) was cached only once the page had needed it with a network. The first photo added
 * offline after an update had no ingest to run. The build now lists those chunks into sw.js and
 * the install fetches them, best effort, leaving the big language packs to load as they always did. */
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import vm from 'node:vm'
import { describe, expect, it } from 'vitest'
import { lazyAssets, stampSw } from '../../scripts/sw-stamp.mjs'

const source = readFileSync(fileURLToPath(new URL('../../public/sw.js', import.meta.url)), 'utf8')
const shell = '<html><head><script src="./assets/index-new.js"></script></head></html>'

function install(sw, fetchImpl) {
  const listeners = {}
  const caches = new Map()
  const open = async n => { if (!caches.has(n)) caches.set(n, new Map()); const m = caches.get(n); return { put: async (k, v) => { m.set(String(k), v) }, add: async () => {}, match: async k => m.get(String(k)), keys: async () => [...m.keys()] } }
  const context = {
    self: { addEventListener: (t, f) => { listeners[t] = f }, skipWaiting: () => {}, clients: { claim: async () => {} }, registration: {} },
    caches: { open, keys: async () => [...caches.keys()], delete: async n => caches.delete(n), match: async () => undefined },
    fetch: fetchImpl, location: { origin: 'https://gym.example' }, URL, setTimeout, clearTimeout, console, Response,
  }
  vm.runInNewContext(sw, context)
  let done
  listeners.install({ waitUntil: p => { done = p } })
  return done.then(() => [...caches.values()][0])
}

const ok = body => ({ ok: true, status: 200, redirected: false, text: async () => body })

describe('the worker keeps the on-demand code too', () => {
  it('fetches every listed chunk at install', async () => {
    const sw = stampSw(source, { stamp: 'abc', lazy: ['./assets/index-new.js', './assets/media-ingest-x.js', './assets/jsQR-y.js'] })
    const asked = []
    const cache = await install(sw, async u => { asked.push(String(u)); return String(u) === 'index.html' ? ok(shell) : ok('') })
    expect(asked.filter(u => u === './assets/index-new.js')).toHaveLength(1)
    expect([...cache.keys()]).toEqual(expect.arrayContaining(['./assets/media-ingest-x.js', './assets/jsQR-y.js', 'index.html']))
  })

  it('a chunk that will not come is no reason to fail the install', async () => {
    const sw = stampSw(source, { stamp: 'abc', lazy: ['./assets/media-ingest-x.js', './assets/gone.js'] })
    const cache = await install(sw, async u => {
      if (String(u) === 'index.html') return ok(shell)
      if (String(u).includes('gone')) throw new TypeError('network down')
      if (String(u).includes('media-ingest')) return { ok: true, status: 200, redirected: true }
      return ok('')
    })
    expect([...cache.keys()]).toContain('index.html')
    expect([...cache.keys()]).not.toContain('./assets/media-ingest-x.js')   // a login page is not the ingest
  })

  it('the next start fetches the chunks the install missed, and only those', async () => {
    const lazy = ['./assets/History-aaaaaaaa.js', './assets/Settings-bbbbbbbb.js']
    const sw = stampSw(source, { stamp: 'abc', lazy })
    const listeners = {}, store = new Map(), asked = []
    let down = true
    const c = { put: async (k, v) => { store.set(String(k.url || k), v) }, add: async () => {}, match: async k => store.get(String(k.url || k)), keys: async () => [...store.keys()].map(url => ({ url })) }
    vm.runInNewContext(sw, {
      self: { addEventListener: (t, f) => { listeners[t] = f }, skipWaiting: () => {}, clients: { claim: async () => {} }, registration: {} },
      caches: { open: async () => c, keys: async () => [], match: async () => undefined },
      fetch: async u => { asked.push(String(u.url || u)); if (down && String(u).includes('History')) throw new TypeError('network down'); return { ...ok(shell), clone: () => ok(shell) } },
      location: { origin: 'https://gym.example', href: 'https://gym.example/sw.js' }, URL, setTimeout, clearTimeout, console, Response,
    })
    let done
    listeners.install({ waitUntil: p => { done = p } })
    await done
    expect(store.has(lazy[0])).toBe(false)
    down = false; asked.length = 0
    const start = async () => {
      const waits = []
      listeners.fetch({ request: { method: 'GET', mode: 'navigate', url: 'https://gym.example/' }, respondWith: p => waits.push(p), waitUntil: p => waits.push(p) })
      await Promise.all(waits)
    }
    await start()
    expect(store.has(lazy[0])).toBe(true)
    expect(asked).toEqual(expect.arrayContaining([lazy[0]]))
    expect(asked).not.toContain(lazy[1])
    asked.length = 0
    await start()
    expect(asked).toEqual(['https://gym.example/'])
  })

  it('an unstamped worker (dev, tests) has nothing extra to fetch', async () => {
    const asked = []
    await install(source, async u => { asked.push(String(u)); return String(u) === 'index.html' ? ok(shell) : ok('') })
    expect(asked).toEqual(['index.html', './assets/index-new.js'])
  })

  it('the build lists code and styles, not the language packs (but the English steps)', () => {
    const chunk = (...moduleIds) => ({ type: 'chunk', moduleIds })
    const bundle = {
      'assets/index-a.js': chunk('/app/frontend/src/main.jsx'),
      'assets/media-ingest-b.js': chunk('/app/frontend/src/lib/media-ingest.js'),
      'assets/de-c.js': chunk('/app/frontend/src/locales/de.js'),
      'assets/de-d.js': chunk('/app/frontend/src/instr/de.js'),
      'assets/ru-e.js': chunk('/app/frontend/src/exercise-names/ru.js'),
      'assets/index-f.css': { type: 'asset' },
      'icon-512.png': { type: 'asset' },
      // the English steps and descriptions every language falls back to: offline as well
      'assets/en-g.js': chunk('/app/frontend/src/instr/en.js'),
      'assets/en-h.js': chunk('/app/frontend/src/exercise-desc/en.js'),
      'assets/de-i.js': chunk('/app/frontend/src/exercise-desc/de.js'),
    }
    expect(lazyAssets(bundle)).toEqual(['./assets/en-g.js', './assets/en-h.js', './assets/index-a.js', './assets/index-f.css', './assets/media-ingest-b.js'])
  })

  it('the build stamps the worker with both', () => {
    const vite = readFileSync(fileURLToPath(new URL('../../vite.config.js', import.meta.url)), 'utf8')
    expect(vite).toMatch(/generateBundle\(_, bundle\) \{ lazy = lazyAssets\(bundle\) \}/)
    expect(vite).toMatch(/stampSw\(readFileSync\(sw, 'utf8'\), \{ stamp, lazy \}\)/)
    const sw = stampSw(source, { stamp: 'abc', lazy: ["./assets/it's.js"] })
    expect(sw).toContain("const CACHE = 'opengym-rt-abc'")
    expect(sw).not.toContain('__LAZY__')
  })

  it('skips empty JS facade chunks (such as a dynamically imported stylesheet) while keeping the CSS asset', () => {
    const bundle = {
      'assets/leaflet-css-facade.js': { type: 'chunk', code: '', moduleIds: ['/app/frontend/node_modules/leaflet/dist/leaflet.css'] },
      'assets/leaflet-style.css': { type: 'asset' },
      'assets/leaflet-src.js': { type: 'chunk', code: 'export default {}', moduleIds: ['/app/frontend/node_modules/leaflet/dist/leaflet-src.js'] },
    }
    expect(lazyAssets(bundle)).toEqual(['./assets/leaflet-src.js', './assets/leaflet-style.css'])
  })

  it('leaves out what only the admin or a trainer opens, but nothing another screen shares with them', () => {
    const chunk = (facade, imports = [], more = {}) => ({ type: 'chunk', code: 'x', facadeModuleId: facade && '/app/frontend/src/' + facade, moduleIds: ['/app/frontend/src/' + (facade || 'x.js')], imports, dynamicImports: [], ...more })
    const css = (...f) => ({ viteMetadata: { importedCss: new Set(f) } })
    const bundle = {
      'assets/index-a.js': chunk('main.jsx', ['assets/ui-b.js'], { isEntry: true, dynamicImports: ['assets/Admin-c.js', 'assets/Trainer-d.js', 'assets/Settings-e.js'] }),
      'assets/ui-b.js': chunk(null),
      'assets/Admin-c.js': chunk('views/Admin.jsx', ['assets/ui-b.js', 'assets/admin-only-f.js', 'assets/shared-g.js'], css('assets/Admin-h.css', 'assets/shared-i.css')),
      'assets/Trainer-d.js': chunk('views/Trainer.jsx', ['assets/shared-g.js']),
      'assets/Settings-e.js': chunk('views/Settings.jsx', ['assets/shared-g.js'], css('assets/shared-i.css')),
      'assets/admin-only-f.js': chunk(null),
      'assets/shared-g.js': chunk(null),
      'assets/Admin-h.css': { type: 'asset' },
      'assets/shared-i.css': { type: 'asset' },
    }
    expect(lazyAssets(bundle)).toEqual(['./assets/Settings-e.js', './assets/index-a.js', './assets/shared-g.js', './assets/shared-i.css', './assets/ui-b.js'])
  })

})
