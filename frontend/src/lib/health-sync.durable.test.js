import { beforeEach, describe, expect, it, vi } from 'vitest'

// #1694: the Health Connect switches came back off after an in-place APK update, every other
// setting kept. They live only in opengym-health.json on the phone. A write cut short (the
// update kills the process) left half a file there, and a read that failed once was kept as
// "off" for the rest of the session, which the next switch-on then saved.
const h = vi.hoisted(() => {
  vi.stubEnv('VITE_MOBILE', '1')
  return { files: new Map(), killOn: null, readFails: 0 }
})

vi.mock('@capacitor/filesystem', () => ({
  Directory: { Data: 'DATA' },
  Encoding: { UTF8: 'utf8' },
  Filesystem: {
    readFile: async ({ path }) => {
      if (h.readFails > 0) { h.readFails--; throw new Error('busy') }
      if (!h.files.has(path)) throw new Error('File does not exist')
      return { data: h.files.get(path) }
    },
    // The process killed mid-write: half the text lands, the call never returns.
    writeFile: async ({ path, data }) => {
      if (h.killOn === path) { h.files.set(path, data.slice(0, data.length >> 1)); throw new Error('killed') }
      h.files.set(path, data)
    },
    rename: async ({ from, to }) => { h.files.set(to, h.files.get(from)); h.files.delete(from) },
  },
}))
vi.mock('@capacitor/app', () => ({ App: { addListener: () => ({ remove() {} }) } }))
vi.mock('@capacitor/core', () => ({
  Capacitor: { getPlatform: () => 'android' },
  registerPlugin: () => ({ status: async () => ({ status: 'available', granted: true }) }),
}))

const ON = { on: true, readHr: true, readWeight: true, written: { w1: { id: 'x', h: 'y' } } }

let hs, M
beforeEach(async () => {
  vi.resetModules()
  h.files.clear(); h.killOn = null; h.readFails = 0
  M = await import('./mobile.js')
  hs = await import('./health-sync.js')
})

describe('the Health Connect switches survive', () => {
  it('a write cut short: the last whole file is still read', async () => {
    await M.writeJsonFile('opengym-health.json', ON)
    expect([...h.files.keys()]).toEqual(['opengym-health.json'])
    // killed while writing the next save: the file under the name is never the half-written one
    h.killOn = 'opengym-health.json'
    await M.writeJsonFile('opengym-health.json', { ...ON, at: 5 })
    expect(await hs.loadHealth()).toMatchObject({ on: true, readHr: true, readWeight: true })
  })

  it('a move that never happens: the main file stays the last whole one', async () => {
    await M.writeJsonFile('opengym-health.json', ON)
    h.killOn = 'opengym-health.next.json'
    await M.writeJsonFile('opengym-health.json', { ...ON, at: 6 })
    expect(JSON.parse(h.files.get('opengym-health.json')).on).toBe(true)
  })

  it('a main file already broken: the other copy is read', async () => {
    h.files.set('opengym-health.next.json', JSON.stringify(ON))
    h.files.set('opengym-health.json', '{"on":true,"readHr":')
    expect(await hs.loadHealth()).toMatchObject({ on: true, readHr: true })
  })

  it('a read that fails once: the next look reads the file again', async () => {
    h.files.set('opengym-health.json', JSON.stringify(ON))
    h.readFails = 2
    expect((await hs.loadHealth()).on).toBe(false)
    expect(await hs.loadHealth()).toMatchObject({ on: true, readHr: true, readWeight: true })
  })

  it('never switched on: off, and nothing is written', async () => {
    expect((await hs.loadHealth()).on).toBe(false)
    expect([...h.files.keys()]).toEqual([])
  })

  it('strict writeJsonFile rethrows when atomic and plain writes fail, while default resolves false', async () => {
    await M.writeJsonFile('opengym-health.json', ON)
    h.killOn = 'opengym-health.next.json'
    const origWrite = h.files
    expect(await M.writeJsonFile('opengym-health.json', { ...ON, at: 7 })).toBe(true)
    const { Filesystem } = await import('@capacitor/filesystem')
    const prevWrite = Filesystem.writeFile
    Filesystem.writeFile = async () => { throw new Error('disk full') }
    try {
      expect(await M.writeJsonFile('opengym-health.json', { ...ON, at: 8 })).toBe(false)
      await expect(M.writeJsonFile('opengym-health.json', { ...ON, at: 8 }, { strict: true })).rejects.toThrow('disk full')
      expect(JSON.parse(origWrite.get('opengym-health.json')).at).toBe(7)
    } finally {
      Filesystem.writeFile = prevWrite
    }
  })

  it('never overwrites an unreadable health file with defaults on watch HR recording or settings mutations', async () => {
    const raw = JSON.stringify({ on: true, readHr: true, written: { 'opengym-w-1': { k: 'session', h: 'abc' } } })
    h.files.set('opengym-health.json', raw)
    const { Filesystem } = await import('@capacitor/filesystem')
    const prevRead = Filesystem.readFile
    Filesystem.readFile = async ({ path }) => {
      if (path === 'opengym-health.json') throw new Error('busy')
      if (!h.files.has(path)) throw new Error('File does not exist')
      return { data: h.files.get(path) }
    }
    try {
      const t0 = 1_700_000_000_000
      const samples = [[t0, 130], [t0 + 5000, 135]]
      // Read-only loadHealth still answers off without caching.
      expect((await hs.loadHealth()).on).toBe(false)
      // Watch HR recording rejects and leaves disk untouched.
      await expect(hs.recordWorkoutHrSamples('w1', samples, { src: 'watch', n: 2 })).rejects.toThrow('busy')
      expect(h.files.get('opengym-health.json')).toBe(raw)
      // Settings mutations reject / return failed without overwriting disk.
      expect(await hs.enableHealth({ unit: 'kg', workouts: [], bodyweight: [] })).toEqual({ ok: false, reason: 'failed' })
      expect(h.files.get('opengym-health.json')).toBe(raw)
      await expect(hs.setHealthSegments(false)).rejects.toThrow('busy')
      expect(h.files.get('opengym-health.json')).toBe(raw)
      await expect(hs.disableRead('hr')).rejects.toThrow('busy')
      expect(h.files.get('opengym-health.json')).toBe(raw)
      await expect(hs.disableHealth({ removeWritten: false })).rejects.toThrow('busy')
      expect(h.files.get('opengym-health.json')).toBe(raw)
      // Once the file becomes readable again, recording succeeds on top of the intact base.
      Filesystem.readFile = prevRead
      expect(await hs.recordWorkoutHrSamples('w1', samples, { src: 'watch', n: 2 })).toBe(true)
      const saved = JSON.parse(h.files.get('opengym-health.json'))
      expect(saved.on).toBe(true)
      expect(saved.written['opengym-w-1']).toEqual({ k: 'session', h: 'abc' })
      expect(saved.hrSamples.w1.samples).toHaveLength(2)
    } finally {
      Filesystem.readFile = prevRead
    }
  })
})
