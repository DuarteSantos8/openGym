// @vitest-environment node

/* Exercise media offline (#281). The worker keeps img/ and gif/ in a cache of its own that an
 * update does not sweep, adopts what an older build had cached, never keeps a login page or a
 * refusal under an image's URL, and stays under its size cap by dropping the least recently
 * used first. public/sw.js is evaluated as-is against a small worker environment whose caches
 * keep entries in write order, the way the Cache API does. */
import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { MEDIA_CACHE } from './media-prefetch.js'

const SW = readFileSync(fileURLToPath(new URL('../../public/sw.js', import.meta.url)), 'utf8')
const BUILD = 'opengym-rt-__BUILD__'
const MEDIA = 'opengym-media-v1'
const ORIGIN = 'https://gym.test'
const keyOf = r => (typeof r === 'string' ? new URL(r, ORIGIN + '/').href : r.url)

class OrderedCache {
  constructor() { this.m = new Map() }
  async put(req, res) { const k = keyOf(req); this.m.delete(k); this.m.set(k, res) }   // a write moves to the end
  async match(req) { const r = this.m.get(keyOf(req)); return r ? r.clone() : undefined }
  async keys() { return [...this.m.keys()].map(url => ({ url })) }
  async delete(req) { return this.m.delete(keyOf(req)) }
  urls() { return [...this.m.keys()] }
}
// `all` carries the caches over from an earlier worker: the browser stops an idle worker and
// starts a fresh one, and the caches are what survives.
function worker(all = new Map(), base = '/') {
  const handlers = {}
  const caches = {
    open: async n => { if (!all.has(n)) all.set(n, new OrderedCache()); return all.get(n) },
    keys: async () => [...all.keys()],
    delete: async n => all.delete(n),
    match: async req => { for (const c of all.values()) { const hit = await c.match(req); if (hit) return hit } return undefined },
  }
  const env = { net: { up: true, answer: null }, fetched: [], ranges: [], all, caches }
  const fetch = async req => {
    const url = keyOf(req)
    env.fetched.push(url)
    env.ranges.push(typeof req === 'string' ? '' : req.headers?.get('range') || '')
    if (!env.net.up) throw new TypeError('Failed to fetch')
    if (env.net.answer) return env.net.answer(url)
    return new Response('GIF89a' + url, { status: 200, headers: { 'content-type': 'image/gif', 'content-length': String(40 * 1024 * 1024) } })
  }
  const self = { addEventListener: (t, f) => { handlers[t] = f }, skipWaiting: () => {}, clients: { claim: async () => {} }, registration: {} }
  new Function('self', 'caches', 'fetch', 'location', SW)(self, caches, fetch, new URL(ORIGIN + base + 'sw.js'))
  env.get = async (path, headers) => {
    const pending = []
    let responded = null
    const e = { request: { url: ORIGIN + path, method: 'GET', mode: 'no-cors', headers: new Headers(headers || {}) }, respondWith: p => { responded = p }, waitUntil: p => { pending.push(p) } }
    handlers.fetch(e)
    const res = await responded
    await Promise.all(pending)
    // A write-back may have been queued after the answer was handed over.
    for (let i = 0; i < 3; i++) { await new Promise(r => setTimeout(r, 0)); await Promise.all(pending) }
    return res
  }
  env.activate = async () => {
    let done
    handlers.activate({ waitUntil: p => { done = p } })
    await done
  }
  env.media = () => all.get(MEDIA)
  return env
}

describe('sw.js exercise media', () => {
  it('is kept in a cache of its own and answers offline from it', async () => {
    const w = worker()
    const res = await w.get('/gif/0001.gif')
    expect(res.status).toBe(200)
    expect(w.media().urls()).toEqual([ORIGIN + '/gif/0001.gif'])
    expect(w.all.get(BUILD)?.urls() || []).toEqual([])

    w.net.up = false
    const again = await w.get('/gif/0001.gif')
    expect(await again.text()).toBe('GIF89a' + ORIGIN + '/gif/0001.gif')
  })

  it('returns an uncached media failure offline without caching it', async () => {
    const w = worker()
    w.net.up = false
    expect((await w.get('/exercise-media/still/0001.webp')).status).toBe(503)
    expect((await w.get('/exercise-media/clip/0001.mp4', { range: 'bytes=0-' })).status).toBe(503)
    expect(w.media().urls()).toEqual([])
  })

  it('survives an update: activate sweeps old builds, never the media, and adopts what an old build had cached', async () => {
    const w = worker()
    await w.get('/img/0002.jpg')
    const old = await w.caches.open('opengym-rt-oldbuild')
    await old.put(ORIGIN + '/gif/0003.gif', new Response('old gif', { headers: { 'content-type': 'image/gif' } }))
    await old.put(ORIGIN + '/assets/index-old.js', new Response('old code'))
    const shell = await w.caches.open(BUILD)
    await shell.put('index.html', new Response('<html></html>'))

    await w.activate()
    expect(await w.caches.keys()).toEqual(expect.arrayContaining([BUILD, MEDIA]))
    expect(await w.caches.keys()).not.toContain('opengym-rt-oldbuild')
    expect(w.media().urls()).toEqual([ORIGIN + '/img/0002.jpg', ORIGIN + '/gif/0003.gif'])

    w.net.up = false
    expect(await (await w.get('/gif/0003.gif')).text()).toBe('old gif')
  })

  it('does not adopt a login page an older build had cached under an image\'s URL', async () => {
    const w = worker()
    const old = await w.caches.open('opengym-rt-oldbuild')
    // v1.3.8 kept any ok answer, so a proxy's sign-in page could sit under a gif's URL. This
    // small cache's clone() drops a `redirected` flag, so the page's own type is what is
    // checked here.
    await old.put(ORIGIN + '/gif/0004.gif', new Response('<html>sign in</html>', { headers: { 'content-type': 'text/html' } }))
    await old.put(ORIGIN + '/gif/0005.gif', new Response('<html>sign in</html>', { headers: { 'content-type': 'Text/HTML; charset=utf-8' } }))
    await old.put(ORIGIN + '/gif/0006.gif', new Response('real gif', { headers: { 'content-type': 'image/gif' } }))
    const shell = await w.caches.open(BUILD)
    await shell.put('index.html', new Response('<html></html>'))

    await w.activate()
    expect(w.media().urls()).toEqual([ORIGIN + '/gif/0006.gif'])
    // With the old build gone, the next view with a network fetches the real animation.
    await w.get('/gif/0005.gif')
    expect(w.fetched).toEqual([ORIGIN + '/gif/0005.gif'])
    expect(await (await w.caches.open(MEDIA)).match(ORIGIN + '/gif/0005.gif')).toBeTruthy()
  })

  it('an activate with no media anywhere creates no media cache', async () => {
    const w = worker()
    const shell = await w.caches.open(BUILD)
    await shell.put('index.html', new Response('<html></html>'))
    await w.activate()
    expect(await w.caches.keys()).toEqual([BUILD])
  })

  it('keeps no login page, redirect or refusal under an image\'s URL', async () => {
    const w = worker()
    w.net.answer = url => url.endsWith('a.gif')
      ? Object.defineProperty(new Response('<html>sign in</html>', { headers: { 'content-type': 'text/html' } }), 'redirected', { value: true })
      : url.endsWith('b.gif') ? new Response('<html>sign in</html>', { headers: { 'content-type': 'text/html; charset=utf-8' } })
        : new Response('no', { status: 401 })
    await w.get('/gif/a.gif'); await w.get('/gif/b.gif'); await w.get('/gif/c.gif')
    expect(w.media().urls()).toEqual([])
  })

  it('stays under its cap, dropping the least recently used first', async () => {
    const first = worker()
    // 40 MB each by Content-Length: the cap (150 MB) holds three of them.
    for (const n of [1, 2, 3]) await first.get(`/gif/${n}.gif`)
    // A later worker that shows the oldest again moves it to the back of the line, once.
    const w = worker(first.all)
    await w.get('/gif/1.gif')
    await w.get('/gif/1.gif')
    expect(w.media().urls().map(u => u.slice(-5))).toEqual(['2.gif', '3.gif', '1.gif'])
    expect(w.fetched).toEqual([])   // both from the cache
    // Trimming runs every twentieth new entry this worker writes; small ones fill the gap.
    w.net.answer = url => new Response('x', { headers: { 'content-type': 'image/jpeg', 'content-length': url.includes('/img/') ? '1024' : String(40 * 1024 * 1024) } })
    await w.get('/gif/4.gif')
    for (let i = 0; i < 19; i++) await w.get(`/img/${i}.jpg`)
    const left = w.media().urls().map(u => u.slice(u.lastIndexOf('/') + 1))
    expect(left).not.toContain('2.gif')
    expect(left).toEqual(expect.arrayContaining(['3.gif', '1.gif', '4.gif', '0.jpg', '18.jpg']))
    expect(left).toHaveLength(22)
  })

  describe('a video clip, asked for in ranges', () => {
    const CLIP = '0123456789abcdefghij'   // 20 bytes
    const clip = () => new Response(CLIP, { status: 200, headers: { 'content-type': 'video/mp4', 'content-length': '20' } })

    it('a miss fetches the whole file without the Range, keeps it, and answers with the 206 asked for', async () => {
      const w = worker()
      w.net.answer = clip
      const res = await w.get('/exercise-media/clip/0001.mp4', { range: 'bytes=0-' })
      expect(w.ranges).toEqual([''])
      expect(res.status).toBe(206)
      expect(res.headers.get('content-range')).toBe('bytes 0-19/20')
      expect(res.headers.get('content-type')).toBe('video/mp4')
      expect(await res.text()).toBe(CLIP)
      expect(w.media().urls()).toEqual([ORIGIN + '/exercise-media/clip/0001.mp4'])
      const kept = await w.media().match(ORIGIN + '/exercise-media/clip/0001.mp4')
      expect(kept.status).toBe(200)
    })

    it('a hit answers each range with a 206 cut from the cached file, offline too', async () => {
      const w = worker()
      w.net.answer = clip
      await w.get('/exercise-media/clip/0002.mp4')
      w.net.up = false
      const part = await w.get('/exercise-media/clip/0002.mp4', { range: 'bytes=2-5' })
      expect(part.status).toBe(206)
      expect(part.headers.get('content-range')).toBe('bytes 2-5/20')
      expect(part.headers.get('content-length')).toBe('4')
      expect(await part.text()).toBe('2345')
      const tail = await w.get('/exercise-media/clip/0002.mp4', { range: 'bytes=-3' })
      expect(tail.headers.get('content-range')).toBe('bytes 17-19/20')
      expect(await tail.text()).toBe('hij')
      const past = await w.get('/exercise-media/clip/0002.mp4', { range: 'bytes=10-99' })
      expect(past.headers.get('content-range')).toBe('bytes 10-19/20')
      const beyond = await w.get('/exercise-media/clip/0002.mp4', { range: 'bytes=40-' })
      expect(beyond.status).toBe(416)
      expect(beyond.headers.get('content-range')).toBe('bytes */20')
      // without a Range, still the whole file as before
      const whole = await w.get('/exercise-media/clip/0002.mp4')
      expect(whole.status).toBe(200)
      expect(await whole.text()).toBe(CLIP)
    })

    it('a refusal or a partial answer from the network is passed on and not kept', async () => {
      const w = worker()
      w.net.answer = () => new Response('no', { status: 401 })
      expect((await w.get('/exercise-media/clip/0003.mp4', { range: 'bytes=0-' })).status).toBe(401)
      w.net.answer = () => new Response('01', { status: 206, headers: { 'content-type': 'video/mp4', 'content-range': 'bytes 0-1/20' } })
      expect((await w.get('/exercise-media/clip/0003.mp4', { range: 'bytes=0-' })).status).toBe(206)
      expect(w.media().urls()).toEqual([])
    })
  })

  it.each(['mp4', 'webm'])('saves a complete %s demonstration for offline seeking under the app subpath', async ext => {
    const w = worker(new Map(), '/gym/')
    const path = '/gym/exercise-demos/files/video-0025.' + ext
    w.net.answer = () => new Response('0123456789', { headers: { 'content-type': 'video/' + ext } })
    const first = await w.get(path, { range: 'bytes=0-1' })
    expect(first.status).toBe(206)
    expect(await first.text()).toBe('01')
    expect(w.ranges).toEqual([''])
    expect((await w.media().match(ORIGIN + path)).status).toBe(200)
    w.net.up = false
    const seek = await w.get(path, { range: 'bytes=3-6' })
    expect(seek.headers.get('content-range')).toBe('bytes 3-6/10')
    expect(await seek.text()).toBe('3456')
    expect(w.fetched).toHaveLength(1)
  })

  it('leaves signed or private requests alone and never stores a wrong type, partial or no-store response', async () => {
    const w = worker()
    const path = '/exercise-demos/files/video-0025.mp4'
    expect(await w.get(path + '?expires=10')).toBeNull()
    expect(await w.get(path, { authorization: 'private' })).toBeNull()
    expect(await w.get('/exercise-demos/index.json?expires=10')).toBeNull()
    expect(await w.get('/exercise-demos/files/unexpected.mkv')).toBeNull()
    expect(w.fetched).toEqual([])
    for (const control of ['no-store', 'private, max-age=0']) {
      w.net.answer = () => new Response('0123', { headers: { 'content-type': 'video/mp4', 'cache-control': control } })
      expect((await w.get(path, { range: 'bytes=0-1' })).status).toBe(206)
    }
    w.net.answer = () => new Response('01', { headers: { 'content-type': 'video/mp4' }, status: 206 })
    await w.get(path)
    w.net.answer = () => new Response('{}', { headers: { 'content-type': 'application/json' } })
    await w.get(path)
    expect(w.media().urls()).toEqual([])
  })

  it('refreshes indexes from the network and never replaces cached JSON with the HTML fallback', async () => {
    const w = worker()
    const path = '/exercise-demos/index.json'
    w.net.answer = () => new Response('{"v":1}', { headers: { 'content-type': 'application/json' } })
    await w.get(path)
    w.net.answer = () => new Response('{"v":2}', { headers: { 'content-type': 'application/json; charset=utf-8' } })
    expect(await (await w.get(path)).text()).toBe('{"v":2}')
    w.net.answer = () => new Response('<html>', { headers: { 'content-type': 'text/html' } })
    await w.get(path)
    expect(w.media()).toBeUndefined()
    w.net.up = false
    expect(await (await w.get(path)).text()).toBe('{"v":2}')
  })

  it('names the same cache as the page-side prefetch', () => {
    expect(SW).toContain(`const MEDIA = '${MEDIA_CACHE}'`)
    expect(MEDIA_CACHE).toBe(MEDIA)
  })
})
