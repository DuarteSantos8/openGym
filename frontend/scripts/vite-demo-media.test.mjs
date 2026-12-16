import { createServer } from 'node:http'
import { once } from 'node:events'
import { afterEach, expect, it } from 'vitest'
import config from '../vite.config.js'

let server
afterEach(() => server?.close())

async function serve(edition = 'default') {
  const plugin = config.plugins.find(p => p.name === 'opengym-catalogue-media')
  let serveMedia
  plugin.configureServer({
    config: { env: { VITE_EDITION: edition } },
    middlewares: { use: fn => { serveMedia = fn } },
  })
  server = createServer((req, res) => serveMedia(req, res, () => res.writeHead(418).end()))
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  return (path, options) => fetch('http://127.0.0.1:' + server.address().port + path, options)
}

it('serves credited manifest entries, posters and drawings in local development', async () => {
  const get = await serve()
  const demos = await get('/exercise-demos/index.json')
  expect(demos.headers.get('content-type')).toMatch(/^application\/json/)
  const bench = (await demos.json())['0025'].find(p => p.kind === 'video')
  expect(bench).toMatchObject({ f: 'files/video-0025.mp4', license: 'CC-BY-SA-4.0' })
  const drawing = (await (await get('/exercise-photos/index.json')).json())['0025'][0]
  for (const path of ['/exercise-demos/' + bench.poster, '/exercise-photos/' + drawing.f]) {
    const head = await get(path, { method: 'HEAD' })
    expect(head.headers.get('content-type')).toBe('image/webp')
    expect(Number(head.headers.get('content-length'))).toBeGreaterThan(0)
    expect((await head.arrayBuffer()).byteLength).toBe(0)
  }
})

it('handles the initial Safari range probe, open ends, suffixes and impossible offsets', async () => {
  const get = await serve()
  const path = '/exercise-demos/files/video-0025.mp4'
  const head = await get(path, { method: 'HEAD' })
  expect(head.headers.get('content-type')).toBe('video/mp4')
  expect(head.headers.get('accept-ranges')).toBe('bytes')
  const size = +head.headers.get('content-length')
  for (const range of ['0-1', (size - 2) + '-', '-2']) {
    const res = await get(path, { headers: { Range: 'bytes=' + range } })
    expect(res.status).toBe(206)
    expect(res.headers.get('content-range')).toBe('bytes ' + (range === '0-1' ? '0-1' : (size - 2) + '-' + (size - 1)) + '/' + size)
    expect((await res.arrayBuffer()).byteLength).toBe(2)
  }
  const out = await get(path, { headers: { Range: 'bytes=' + size + '-' } })
  expect(out.status).toBe(416)
  expect(out.headers.get('content-range')).toBe('bytes */' + size)
})

it('never exposes unindexed files, raw directories or malformed names', async () => {
  const get = await serve()
  for (const path of ['NOTICE.md', 'files/', 'files/video-99999.mp4', 'files/%2Fbad.webp', 'files/%']) {
    expect((await get('/exercise-demos/' + path)).status).toBe(404)
  }
  expect((await get('/api/test')).status).toBe(418)
})

it('does not serve catalogue media from the Cloud development server', async () => {
  const get = await serve('cloud')
  for (const path of ['/exercise-demos/index.json', '/exercise-photos/index.json', '/exercise-demos/files/video-0025.mp4', '/exercise-media/clip/99999.mp4']) {
    expect((await get(path, { method: 'HEAD' })).status).toBe(404)
  }
})
