import { afterEach, describe, it, expect, vi } from 'vitest'
import fs from 'node:fs'
import { fileURLToPath } from 'node:url'
import { execFileSync } from 'node:child_process'
import { DEMO_BASE, loadPictureIndex, mediaFor, picturesFor, resetPictureIndex, videoChoices } from './exercise-pictures.js'

// The shipped catalogue/photos/ (scripts/catalogue/everkinetic-pictures.mjs) checked against the
// catalogue and the files on disk, so a regenerated or hand-edited index cannot point at nothing.
const dir = fileURLToPath(new URL('../../../catalogue/photos/', import.meta.url))
const index = JSON.parse(fs.readFileSync(dir + 'index.json', 'utf8'))
const catDir = fileURLToPath(new URL('../../../catalogue/exercises/', import.meta.url))
const notice = fs.readFileSync(dir + 'NOTICE.md', 'utf8')
const entries = Object.entries(index)

describe('catalogue/photos (Everkinetic drawings)', () => {
  it('has pictures, each for a catalogue exercise that exists', () => {
    expect(entries.length).toBeGreaterThan(80)
    for (const [id] of entries) expect(fs.existsSync(catDir + id + '.json'), id).toBe(true)
  })

  it('every exercise has a start and an end drawing: small WebP files, CC BY-SA 4.0, credited', () => {
    for (const [id, ps] of entries) {
      expect(picturesFor(index, id)).toHaveLength(2)
      expect(ps.map(p => p.pose)).toEqual(['start', 'end'])
      for (const p of ps) {
        expect(p.f).toMatch(/^files\/\d{4}-(relaxation|tension)\.webp$/)
        expect(fs.statSync(dir + p.f).size).toBeLessThan(150_000)
        expect(p.license).toBe('CC-BY-SA-4.0')
        expect(p.author).toBe('Greg Priday (Everkinetic)')
        expect(p.source).toMatch(/^https:\/\/github\.com\/everkinetic\/data\/blob\/main\/dist\/png\/\d{4}-(relaxation|tension)\.png$/)
      }
    }
  })

  it('has no file the index does not name', () => {
    const named = new Set(entries.flatMap(([, ps]) => ps.map(p => p.f)))
    for (const f of fs.readdirSync(dir + 'files')) expect(named.has('files/' + f), f).toBe(true)
  })

  it('NOTICE.md credits every file and states the licence and the change made', () => {
    for (const [, ps] of entries) for (const p of ps) expect(notice).toContain(p.f)
    expect(notice).toMatch(/CC BY-SA 4\.0/)
    expect(notice).toMatch(/resized to fit 480×480 px and re-encoded as WebP/)
  })
})

// catalogue/demos (scripts/catalogue/exercise-demos.mjs): Commons videos and U.S. Army photo sequences.
const demoDir = fileURLToPath(new URL('../../../catalogue/demos/', import.meta.url))
const demos = JSON.parse(fs.readFileSync(demoDir + 'index.json', 'utf8'))
const demoNotice = fs.readFileSync(demoDir + 'NOTICE.md', 'utf8')
const demoEntries = Object.entries(demos)

it('preflights named, credited demo files against their real dimensions and catalogue IDs', () => {
  const command = fileURLToPath(new URL('../../../scripts/catalogue/check-demo-assets.mjs', import.meta.url))
  const result = JSON.parse(execFileSync(process.execPath, [command, '--json'], { encoding: 'utf8' }))
  expect(result.videos).toHaveLength(demoEntries.flatMap(([, ps]) => ps.filter(p => p.kind === 'video')).length)
  const bench = result.videos.find(v => v.id === '0025' && v.f === 'files/video-0025.mp4')
  expect(bench).toMatchObject({ w: 720, h: 1280, license: 'CC-BY-SA-4.0' })
  expect(bench.bytes).toBe(fs.statSync(demoDir + bench.f).size)
  expect(bench.sha256).toMatch(/^[a-f0-9]{64}$/)
  expect(result.pendingReview).toContain('0027')
})

describe('selecting licensed exercise demonstrations', () => {
  const hd = { ...demos['0025'].find(p => p.kind === 'video'), bytes: 600000 }
  const small = { ...hd, w: 360, h: 640, f: 'files/video-0025-360.mp4', bytes: 160000 }
  const webm = { ...hd, f: 'files/video-0025.webm', bytes: 450000 }
  const media = (...items) => mediaFor({ '0025': items }, '0025')
  const all = () => 'probably'

  it('picks the sharpest compatible stream and keeps the others for fallback', () => {
    const choices = media(small, hd, webm)
    expect(choices.video).toEqual(webm)
    expect(choices.videos).toEqual([webm, hd, small])
    expect(videoChoices(choices, { canPlayType: all })).toEqual([webm, hd, small])
    expect(videoChoices(choices, { canPlayType: type => type === 'video/mp4' ? 'maybe' : '' })).toEqual([hd, small])
    expect(videoChoices(choices, { canPlayType: () => '' })).toEqual([])
    expect(videoChoices({ video: hd }, { canPlayType: all })).toEqual([hd])
    expect(videoChoices(null)).toEqual([])
  })

  it('chooses the smallest transfer on limited connections without mutating the default', () => {
    const choices = media(webm, hd, small)
    expect(videoChoices(choices, { canPlayType: all, saveData: true })).toEqual([small, webm, hd])
    for (const effectiveType of ['slow-2g', '2g', '3g']) {
      expect(videoChoices(choices, { canPlayType: all, effectiveType })[0]).toEqual(small)
    }
    const unmeasured = { ...small, bytes: undefined }
    expect(videoChoices(media(hd, unmeasured), { canPlayType: all, saveData: true })[0]).toEqual(unmeasured)
    expect(choices.videos).toEqual([webm, hd, small])
  })

  it('rejects uncredited, mislabeled, unsafe or unrelated records', () => {
    const invalid = [
      { f: '../files/video-0025.mp4' }, { f: 'https://example.org/video.mp4' }, { f: 'files/%2e%2e/video.mp4' },
      { f: 'files/video-0027.mp4' }, { f: 'files/video-0025.webp' }, { poster: 'files/video-0027.webp' },
      { poster: 'files/poster.svg' }, { poster: null }, { poster: undefined }, { base: 'https://example.org/' },
      { license: 'constructor' }, { license: 'proprietary' }, { author: '' }, { source: 'javascript:void(0)' },
      { kind: 'other' }, { w: 0 }, { h: '720' }, { bytes: -1 }, { caption: {} }, { pose: [] },
    ]
    for (const patch of invalid) expect(media({ ...hd, ...patch }), JSON.stringify(patch)).toEqual({
      video: null, sequences: [], steps: [],
    })
    for (const patch of [{ poster: '../unrelated.webp' }, { f: 'files/video-0027.webp' }]) {
      expect(media({ ...index['0025'][0], ...patch }).steps).toEqual([])
    }
  })

  afterEach(() => { resetPictureIndex(); vi.useRealTimers() })

  it('deduplicates simultaneous loads, retries an offline folder, and retains its healthy sibling', async () => {
    let attempts = 0
    const get = vi.fn(async url => {
      if (url.startsWith(DEMO_BASE) && !attempts++) throw new TypeError('offline')
      return { ok: true, json: async () => url.startsWith(DEMO_BASE)
        ? { '0025': [{ ...hd, base: 'https://untrusted.invalid/' }] } : { '0025': index['0025'] } }
    })
    const [first, second] = await Promise.all([loadPictureIndex(get), loadPictureIndex(get)])
    expect(first).toEqual(second)
    expect(get).toHaveBeenCalledTimes(2)
    expect(mediaFor(first, '0025').video).toBeNull()
    const retry = await loadPictureIndex(get)
    expect(get).toHaveBeenCalledTimes(3)
    expect(mediaFor(retry, '0025').video).toMatchObject({ ...hd, base: DEMO_BASE })
  })

  it('negative-caches a missing or HTML index briefly, then recovers', async () => {
    vi.useFakeTimers()
    const get = vi.fn(async url => url.startsWith(DEMO_BASE) ? { ok: false, status: 404 }
      : { ok: true, json: async () => { throw new SyntaxError('HTML') } })
    expect(await loadPictureIndex(get)).toEqual({})
    expect(await loadPictureIndex(get)).toEqual({})
    expect(get).toHaveBeenCalledTimes(2)
    vi.advanceTimersByTime(61000)
    await loadPictureIndex(get)
    expect(get).toHaveBeenCalledTimes(4)
  })

  it('expires a stalled index fetch so a later sheet can retry', async () => {
    vi.useFakeTimers()
    let resolveFetch
    const get = vi.fn(() => new Promise(resolve => { resolveFetch = resolve }))
    const pending = loadPictureIndex(get)
    await vi.advanceTimersByTimeAsync(8000)
    expect(await pending).toEqual({})
    expect(get).toHaveBeenCalledTimes(2)
    resolveFetch?.({ ok: true, json: async () => ({ '0025': [hd] }) })
    get.mockImplementation(async () => ({ ok: true, json: async () => ({ '0025': [hd] }) }))
    const retry = await loadPictureIndex(get)
    expect(get).toHaveBeenCalledTimes(4)
    expect(mediaFor(retry, '0025').video).toMatchObject({ f: hd.f, base: DEMO_BASE })
  })
})

describe('catalogue/demos (videos and step-by-step photos)', () => {
  it('covers catalogue exercises that exist, each with something to show', () => {
    expect(demoEntries.length).toBeGreaterThan(30)
    for (const [id, ps] of demoEntries) {
      expect(fs.existsSync(catDir + id + '.json'), id).toBe(true)
      expect(picturesFor(demos, id), id).toHaveLength(ps.length)
    }
  })

  it('videos are compact MP4s or WebMs with a poster, from Wikimedia Commons under CC BY or CC BY-SA', () => {
    const videos = demoEntries.flatMap(([, ps]) => ps.filter(p => p.kind === 'video'))
    expect(videos.length).toBeGreaterThan(4)
    for (const v of videos) {
      expect(v.f).toMatch(/^files\/video-\d{4,5}(?:-[a-z0-9_-]+)?\.(mp4|webm)$/)
      expect(v.poster).toMatch(/^files\/video-\d{4,5}(?:-[a-z0-9_-]+)?\.webp$/)
      expect(fs.statSync(demoDir + v.f).size).toBeLessThan(3_000_000)
      expect(fs.statSync(demoDir + v.poster).size).toBeLessThan(150_000)
      expect(Math.max(v.w, v.h)).toBeLessThanOrEqual(1280)
      expect(['CC-BY-SA-4.0', 'CC-BY-SA-3.0', 'CC-BY-3.0', 'CC-BY-4.0']).toContain(v.license)
      expect(v.author.length).toBeGreaterThan(1)
      expect(v.source).toMatch(/^https:\/\/commons\.wikimedia\.org\/wiki\/File:/)
    }
  })

  it('photo sequences are U.S. Army ATP 7-22.02 figures (public domain), each pointing at its page', () => {
    const photos = demoEntries.flatMap(([, ps]) => ps.filter(p => p.kind !== 'video'))
    expect(photos.length).toBeGreaterThan(30)
    for (const p of photos) {
      expect(p.pose).toBe('sequence')
      expect(p.f).toMatch(/^files\/atp-\d+-\d+\.webp$/)
      expect(fs.statSync(demoDir + p.f).size).toBeLessThan(250_000)
      expect(p.license).toBe('PD-USGov')
      expect(p.caption).toMatch(/^Figure \d+-\d+\. /)
      expect(p.source).toMatch(/^https:\/\/armypubs\.army\.mil\/epubs\/.+\.pdf#page=\d+$/)
    }
  })

  it('has no file the index does not name, and NOTICE.md credits every file', () => {
    const named = new Set(demoEntries.flatMap(([, ps]) => ps.flatMap(p => [p.f, p.poster].filter(Boolean))))
    for (const f of fs.readdirSync(demoDir + 'files')) expect(named.has('files/' + f), f).toBe(true)
    for (const f of named) {
      expect(fs.existsSync(demoDir + f), f).toBe(true)
      expect(demoNotice).toContain(f)
    }
    expect(demoNotice).toMatch(/public domain/i)
    expect(demoNotice).toMatch(/re-encoded as H\.264 MP4/)
  })
})
