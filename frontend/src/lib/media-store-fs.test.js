import { describe, it, expect, vi } from 'vitest'
import { fsBackend, toBase64 } from './media-store-fs.js'
import { createMediaStore } from './media-store.js'
import { sha256Hex } from './sha256.js'
import { jpeg, mp4 } from './media-samples.test-util.js'

// Capacitor's Filesystem, in memory: files as base64 (or UTF-8 text for index.json), keyed by
// path. Each call is recorded, so the tests can see how a big file crossed the bridge.
function fakeFs() {
  const files = new Map()
  const calls = []
  const fromB64 = s => new Uint8Array(Buffer.from(s, 'base64'))
  const Filesystem = {
    async mkdir() {},
    async readFile({ path, encoding }) {
      calls.push(['readFile', path])
      if (!files.has(path)) throw new Error('File does not exist')
      const v = files.get(path)
      return { data: encoding ? new TextDecoder().decode(v) : toBase64(v) }
    },
    async writeFile({ path, data, encoding }) {
      calls.push(['writeFile', path, encoding ? data.length : fromB64(data).length])
      files.set(path, encoding ? new TextEncoder().encode(data) : fromB64(data))
    },
    async appendFile({ path, data }) {
      calls.push(['appendFile', path, fromB64(data).length])
      const cur = files.get(path) || new Uint8Array(0)
      const add = fromB64(data)
      const next = new Uint8Array(cur.length + add.length)
      next.set(cur); next.set(add, cur.length)
      files.set(path, next)
    },
    async rename({ from, to }) { calls.push(['rename', from, to]); files.set(to, files.get(from)); files.delete(from) },
    async deleteFile({ path }) { calls.push(['deleteFile', path]); if (!files.delete(path)) throw new Error('missing') },
    async readdir({ path }) { return { files: [...files.keys()].filter(k => k.startsWith(path + '/')).map(k => ({ name: k.slice(path.length + 1), type: 'file' })) } },
    async getUri({ path }) { return { uri: 'file:///lib/' + path } },
    async rmdir({ path }) { for (const k of [...files.keys()]) if (k.startsWith(path + '/')) files.delete(k) }
  }
  const mod = { Filesystem, Directory: { Library: 'LIBRARY' }, Encoding: { UTF8: 'utf8' } }
  // The WebView's local server: a file URL answers the file's bytes.
  const fetchImpl = async url => {
    const path = String(url).replace('capacitor://localhost/_capacitor_file_/lib/', '')
    const v = files.get(path)
    return v ? { ok: true, blob: async () => new Blob([v]) } : { ok: false, status: 404 }
  }
  const core = async () => ({ Capacitor: { convertFileSrc: u => u.replace('file:///', 'capacitor://localhost/_capacitor_file_/') } })
  const app = async () => ({ App: { addListener: vi.fn() } })
  return { files, calls, Filesystem, deps: { load: async () => mod, core, app, fetchImpl, debounceMs: 5 } }
}
const tick = ms => new Promise(r => setTimeout(r, ms))

describe('the phone backend', () => {
  it('only registers one app-state flush handler when recovery opens the backend twice', async () => {
    const fs = fakeFs()
    const addListener = vi.fn()
    const backend = fsBackend({ ...fs.deps, app: async () => ({ App: { addListener } }) })
    await backend.open()
    await backend.open()
    expect(addListener).toHaveBeenCalledOnce()
  })

  it('keeps the first complete file when two puts of the same hash overlap', async () => {
    const fs = fakeFs()
    const backend = fsBackend(fs.deps)
    const store = createMediaStore(backend)
    const photo = jpeg()
    const hash = await sha256Hex(photo)
    const blob = new Blob([photo])
    const rename = fs.Filesystem.rename
    const move = vi.spyOn(fs.Filesystem, 'rename').mockImplementationOnce(rename)
      .mockRejectedValue(new Error('Cannot rename again'))

    await Promise.allSettled([
      store.put(hash, blob, { mime: 'image/jpeg', pending: false }),
      store.put(hash, blob, { mime: 'image/jpeg', pending: true }),
    ])

    const saved = await store.get(hash)
    expect(saved).toMatchObject({ pending: true })
    expect(await sha256Hex(saved.blob)).toBe(hash)
    expect(move).toHaveBeenCalledOnce()
  })

  it('writes a big file in 3 MB pieces, renames it into place, and lists it after the index', async () => {
    const fs = fakeFs()
    const be = fsBackend(fs.deps)
    expect(await be.open()).toBe(true)
    const big = new Uint8Array(7 * 1024 * 1024)
    for (let i = 0; i < big.length; i++) big[i] = i & 0xff
    const hash = await sha256Hex(big)
    await be.put({ hash, mime: 'video/quicktime', size: big.length, putAt: 1, shownAt: 0, pending: true, rejected: false }, new Blob([big]))
    const writes = fs.calls.filter(c => c[0] === 'writeFile' || c[0] === 'appendFile')
    expect(writes.map(c => [c[0], c[2]])).toEqual([['writeFile', 3 * 1024 * 1024], ['appendFile', 3 * 1024 * 1024], ['appendFile', 1024 * 1024]])
    expect(writes.every(c => c[1] === `opengym-media/${hash}.mp4.part`)).toBe(true)   // a MOV is named .mp4
    // Compared by hash: a deep equal over 7 MB element by element takes minutes.
    expect(await sha256Hex(fs.files.get(`opengym-media/${hash}.mp4`))).toBe(hash)
    expect(fs.files.has(`opengym-media/${hash}.mp4.part`)).toBe(false)
    expect(await be.fileUrl(hash)).toBe(`capacitor://localhost/_capacitor_file_/lib/opengym-media/${hash}.mp4`)
    expect(await sha256Hex(await be.getBlob(hash))).toBe(hash)
    await tick(20)
    expect(JSON.parse(new TextDecoder().decode(fs.files.get('opengym-media/index.json')))[hash]).toMatchObject({ mime: 'video/quicktime', pending: true })
  })

  it('on start, keeps a file the index never listed as pending, and drops what points at nothing', async () => {
    const fs = fakeFs()
    const photo = jpeg()
    const video = mp4().file
    const ph = await sha256Hex(photo)
    const vh = await sha256Hex(video)
    const gone = 'f'.repeat(64)
    fs.files.set(`opengym-media/${ph}.jpg`, photo)
    fs.files.set(`opengym-media/${vh}.mp4`, video)
    fs.files.set(`opengym-media/${'e'.repeat(64)}.jpg`, photo)         // bytes that do not match the name
    fs.files.set(`opengym-media/${'d'.repeat(64)}.webp.part`, photo)   // half a write
    fs.files.set('opengym-media/index.json', new TextEncoder().encode(JSON.stringify({
      [vh]: { hash: vh, mime: 'video/mp4', size: video.length, putAt: 5, shownAt: 0, pending: false, rejected: false },
      [gone]: { hash: gone, mime: 'image/webp', size: 10, putAt: 5, shownAt: 0, pending: false, rejected: false }
    })))
    const be = fsBackend(fs.deps)
    await be.open()
    const recs = Object.fromEntries((await be.all()).map(r => [r.hash, r]))
    expect(Object.keys(recs).sort()).toEqual([ph, vh].sort())
    expect(recs[ph]).toMatchObject({ mime: 'image/jpeg', size: photo.length, pending: true })
    expect(recs[vh]).toMatchObject({ pending: false })
    await tick(5)
    expect(fs.files.has(`opengym-media/${'e'.repeat(64)}.jpg`)).toBe(false)
    expect(fs.files.has(`opengym-media/${'d'.repeat(64)}.webp.part`)).toBe(false)
  })

  it('removes the file before the index entry, and clear empties the folder', async () => {
    const fs = fakeFs()
    const be = fsBackend(fs.deps)
    await be.open()
    const photo = jpeg()
    const h = await sha256Hex(photo)
    await be.put({ hash: h, mime: 'image/jpeg', size: photo.length, putAt: 1, shownAt: 0, pending: true, rejected: false }, new Blob([photo]))
    await be.remove(h)
    expect(fs.files.has(`opengym-media/${h}.jpg`)).toBe(false)
    expect(await be.all()).toEqual([])
    await be.put({ hash: h, mime: 'image/jpeg', size: photo.length, putAt: 1, shownAt: 0, pending: true, rejected: false }, new Blob([photo]))
    await be.clear()
    expect([...fs.files.keys()].filter(k => k.startsWith('opengym-media/') && !k.endsWith('index.json'))).toEqual([])
  })

  it('keeps strict removals retryable if the native delete fails, including after reopening the index', async () => {
    const fs = fakeFs()
    const be = fsBackend(fs.deps)
    await be.open()
    const photo = jpeg()
    const hash = await sha256Hex(photo)
    await be.put({ hash, mime: 'image/jpeg', size: photo.length, putAt: 1 }, new Blob([photo]))
    await be.flush()
    const deleteFile = vi.spyOn(fs.Filesystem, 'deleteFile').mockRejectedValueOnce(new Error('Permission denied'))
    await expect(be.remove(hash, { strict: true })).rejects.toThrow('Permission denied')
    expect(await be.all()).toMatchObject([{ hash }])
    const reopened = fsBackend(fs.deps)
    await reopened.open()
    expect(await reopened.all()).toMatchObject([{ hash }])
    await reopened.remove(hash, { strict: true })
    expect(fs.files.has(`opengym-media/${hash}.jpg`)).toBe(false)
    expect(await reopened.all()).toEqual([])
    deleteFile.mockRestore()
  })

  it('retries an abandoned part file left behind by startup', async () => {
    const fs = fakeFs()
    const part = `opengym-media/${'d'.repeat(64)}.jpg.part`
    fs.files.set(part, jpeg())
    const remove = vi.spyOn(fs.Filesystem, 'deleteFile').mockRejectedValue(new Error('Cannot unlink part'))
    const store = createMediaStore(fsBackend(fs.deps))

    await store.ready()
    await expect(store.retainOnly(new Set(), { strict: true })).rejects.toThrow('Cannot unlink part')
    expect(fs.files.has(part)).toBe(true)
    remove.mockRestore()
    await store.retainOnly(new Set(), { strict: true })
    expect(fs.files.has(part)).toBe(false)
  })

  it('checks disk for a file whose ordinary removal dropped only the index entry', async () => {
    const fs = fakeFs()
    const photo = jpeg()
    const hash = await sha256Hex(photo)
    const path = `opengym-media/${hash}.jpg`
    const store = createMediaStore(fsBackend(fs.deps))
    await store.put(hash, new Blob([photo]), { mime: 'image/jpeg' })
    const unlink = vi.spyOn(fs.Filesystem, 'deleteFile').mockRejectedValue(new Error('Cannot unlink media'))

    await store.remove(hash)
    expect(await store.has(hash)).toBe(false)
    expect(fs.files.has(path)).toBe(true)
    await expect(store.retainOnly(new Set(), { strict: true })).rejects.toThrow('Cannot unlink media')

    unlink.mockRestore()
    await expect(store.retainOnly(new Set(), { strict: true })).resolves.toBe(1)
    expect(fs.files.has(path)).toBe(false)
  })

  it.each([false, true])('retries a failed ordinary removal during strict cleanup (strict unlink fails: %s)', async strictFails => {
    const fs = fakeFs()
    const photo = jpeg()
    const hash = await sha256Hex(photo)
    const path = `opengym-media/${hash}.jpg`
    const part = `opengym-media/${'d'.repeat(64)}.jpg.part`
    const store = createMediaStore(fsBackend(fs.deps))
    await store.put(hash, new Blob([photo]), { mime: 'image/jpeg' })
    fs.files.set(part, photo)
    const { promise: ordinaryStarted, resolve: onOrdinaryStart } = Promise.withResolvers()
    const { promise: finishOrdinary, resolve: stopOrdinary } = Promise.withResolvers()
    const { promise: finishPart, resolve: stopPart } = Promise.withResolvers()
    const original = fs.Filesystem.deleteFile
    let first = true
    const deleteFile = vi.spyOn(fs.Filesystem, 'deleteFile').mockImplementation(async options => {
      if (first && options.path === path) {
        first = false
        onOrdinaryStart()
        await finishOrdinary
        throw new Error('Ordinary removal failed')
      }
      if (strictFails && options.path === path) throw new Error('Strict removal failed')
      if (options.path === part) await finishPart
      return original(options)
    })

    const ordinary = store.remove(hash)
    await ordinaryStarted
    const strict = store.retainOnly(new Set(), { strict: true })
    // Let strict cleanup reach the directory before the failed unlink drops its record.
    await tick(1)
    stopOrdinary()
    try { await ordinary } finally { stopPart() }
    if (strictFails) {
      await expect(strict).rejects.toThrow('Strict removal failed')
      expect(fs.files.has(path)).toBe(true)
      deleteFile.mockRestore()
      await store.retainOnly(new Set(), { strict: true })
    } else await strict
    expect(fs.files.has(part)).toBe(false)
    expect(fs.files.has(path)).toBe(false)
  })

  it('strict cleanup waits for an active put from the deleted session and removes it', async () => {
    const fs = fakeFs()
    const photo = jpeg()
    const hash = await sha256Hex(photo)
    const path = `opengym-media/${hash}.jpg`
    const cutoff = 1000
    const store = createMediaStore(fsBackend(fs.deps), { now: () => cutoff })
    const { promise: written, resolve: onWritten } = Promise.withResolvers()
    const { promise: finish, resolve: finishWrite } = Promise.withResolvers()
    const original = fs.Filesystem.writeFile
    vi.spyOn(fs.Filesystem, 'writeFile').mockImplementation(async options => {
      await original(options)
      if (options.path === path + '.part') { onWritten(); await finish }
    })
    const put = store.put(hash, new Blob([photo]), { mime: 'image/jpeg' })
    await written
    let completed = false
    const sweep = store.retainOnly(new Set(), { strict: true, keepPutAfter: cutoff }).then(count => {
      completed = true
      return count
    })
    try {
      await new Promise(resolve => setImmediate(resolve))
      expect(completed).toBe(false)
      expect(fs.files.has(path + '.part')).toBe(true)
    } finally { finishWrite() }
    await put
    expect(await sweep).toBe(1)
    expect(await store.get(hash)).toBeNull()
    expect(fs.files.has(path)).toBe(false)
    expect(fs.files.has(path + '.part')).toBe(false)
  })

  it('lets a new put reuse the part path after cleanup finishes unlinking it', async () => {
    const fs = fakeFs()
    const photo = jpeg()
    const hash = await sha256Hex(photo)
    const path = `opengym-media/${hash}.jpg`
    const store = createMediaStore(fsBackend(fs.deps))
    await store.ready()
    const abandoned = new Uint8Array([0])
    fs.files.set(path + '.part', abandoned)
    const { promise: unlinkStarted, resolve: onUnlink } = Promise.withResolvers()
    const { promise: finish, resolve: finishUnlink } = Promise.withResolvers()
    const original = fs.Filesystem.deleteFile
    vi.spyOn(fs.Filesystem, 'deleteFile').mockImplementation(async options => {
      if (options.path === path + '.part') { onUnlink(); await finish }
      return original(options)
    })
    const sweep = store.retainOnly(new Set(), { strict: true })
    await unlinkStarted
    const put = store.put(hash, new Blob([photo]), { mime: 'image/jpeg' })
    try {
      await tick(1)
      expect(fs.files.get(path + '.part')).toBe(abandoned)
    } finally { finishUnlink() }
    await Promise.all([sweep, put])
    expect(await sha256Hex(fs.files.get(path))).toBe(hash)
  })

  it('keeps a new pick of the same photo while strict cleanup removes the old copy', async () => {
    const fs = fakeFs()
    const photo = jpeg()
    const hash = await sha256Hex(photo)
    const path = `opengym-media/${hash}.jpg`
    const store = createMediaStore(fsBackend(fs.deps))
    await store.put(hash, new Blob([photo]), { mime: 'image/jpeg' })
    const { promise: unlinkStarted, resolve: onUnlink } = Promise.withResolvers()
    const { promise: finish, resolve: finishUnlink } = Promise.withResolvers()
    const original = fs.Filesystem.deleteFile
    let first = true
    vi.spyOn(fs.Filesystem, 'deleteFile').mockImplementation(async options => {
      if (first && options.path === path) { first = false; onUnlink(); await finish }
      return original(options)
    })
    const sweep = store.retainOnly(new Set(), { strict: true, keepPutAfter: Date.now() + 1 })
    await unlinkStarted
    const put = store.put(hash, new Blob([photo]), { mime: 'image/jpeg' })
    try { await tick(1) } finally { finishUnlink() }
    await Promise.all([sweep, put])
    expect(await store.get(hash)).toMatchObject({ size: photo.length })
    expect(await sha256Hex(fs.files.get(path))).toBe(hash)
  })

  it.each([true, false])('keeps strict cleanup pending when a leftover file cannot be removed (read fails: %s)', async readFails => {
    const fs = fakeFs()
    const recovered = jpeg()
    // The failed-read case has valid contents. The readable case has a mismatched hash.
    const hash = readFails ? await sha256Hex(recovered) : 'e'.repeat(64)
    const path = `opengym-media/${hash}.jpg`
    fs.files.set(path, recovered)
    if (readFails) vi.spyOn(fs.Filesystem, 'getUri').mockRejectedValue(new Error('Cannot read media'))
    const deleteFile = vi.spyOn(fs.Filesystem, 'deleteFile').mockRejectedValue(new Error('Cannot unlink media'))
    const store = createMediaStore(fsBackend(fs.deps))

    await store.ready()
    await expect(store.retainOnly(new Set(), { strict: true })).rejects.toThrow('Cannot unlink media')
    expect(fs.files.has(path)).toBe(true)

    deleteFile.mockRestore()
    await store.retainOnly(new Set(), { strict: true })
    expect(fs.files.has(path)).toBe(false)
  })

  it('does not unlink an unreadable leftover file referenced by a kept profile', async () => {
    const fs = fakeFs()
    const photo = jpeg()
    const hash = await sha256Hex(photo)
    const path = `opengym-media/${hash}.jpg`
    fs.files.set(path, photo)
    const read = vi.spyOn(fs.Filesystem, 'getUri').mockRejectedValue(new Error('Cannot read media'))
    const store = createMediaStore(fsBackend(fs.deps))
    const keep = new Set([hash])

    await expect(store.retainOnly(keep, { strict: true })).rejects.toThrow('Cannot read media')
    expect(fs.files.has(path)).toBe(true)
    read.mockRestore()
    await expect(store.retainOnly(keep, { strict: true })).resolves.toBe(0)
    expect(await store.has(hash)).toBe(true)
  })

  it('distinguishes leftover files from real picks at the strict cleanup cutoff', async () => {
    const fs = fakeFs()
    const leftover = jpeg()
    const pickedAgain = jpeg(320, 240)
    const oldHash = await sha256Hex(leftover)
    const pickedHash = await sha256Hex(pickedAgain)
    const oldPath = `opengym-media/${oldHash}.jpg`
    const pickedPath = `opengym-media/${pickedHash}.jpg`
    fs.files.set(oldPath, leftover)
    fs.files.set(pickedPath, pickedAgain)
    const cutoff = Date.now()
    const now = vi.spyOn(Date, 'now').mockReturnValue(cutoff)
    const store = createMediaStore(fsBackend(fs.deps))
    try {
      await store.ready()
      await store.put(pickedHash, new Blob([pickedAgain]), { mime: 'image/jpeg' })
      await expect(store.retainOnly(new Set(), { strict: true, keepPutAfter: cutoff })).resolves.toBe(1)
      expect(fs.files.has(oldPath)).toBe(false)
      expect(fs.files.has(pickedPath)).toBe(true)
    } finally { now.mockRestore() }
  })

  it('treats a missing native file as already removed during strict cleanup', async () => {
    const fs = fakeFs()
    const be = fsBackend(fs.deps)
    await be.open()
    const photo = jpeg()
    const hash = await sha256Hex(photo)
    await be.put({ hash, mime: 'image/jpeg', size: photo.length, putAt: 1 }, new Blob([photo]))
    fs.files.delete(`opengym-media/${hash}.jpg`)
    vi.spyOn(fs.Filesystem, 'deleteFile').mockRejectedValueOnce(Object.assign(new Error('Not found'), { code: 'OS-PLUG-FILE-0008' }))
    await expect(be.remove(hash, { strict: true })).resolves.toBeUndefined()
    expect(await be.all()).toEqual([])
  })

  it('answers false when there is no Filesystem plugin at all', async () => {
    const be = fsBackend({ load: async () => { throw new Error('not a Capacitor build') } })
    expect(await be.open()).toBe(false)
  })
})
