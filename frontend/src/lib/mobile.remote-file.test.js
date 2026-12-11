// The pairing file (opengym-remote.json) holds the phone's session token. On iOS it lives in
// Library/NoCloud, which the Filesystem plugin excludes from iCloud and computer backups, and an
// iPhone paired before that has its file moved there out of Documents once. Android keeps it in
// the app's files, excluded by name in its backup rules (android-backup.test.js).
import { beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({
  files: new Map(), platform: 'ios', stats: [], privateReadDenied: false, failWrite: false, failDelete: false,
  beforeReplace: null, beforeDelete: null, pluginThen: null, atomicPairing: true, retire: vi.fn(),
}))
vi.mock('@capacitor/core', () => ({
  Capacitor: { getPlatform: () => h.platform, isPluginAvailable: name => h.atomicPairing && name === 'PairingFile' },
  registerPlugin: () => ({
    get then() { return h.pluginThen },
    readPairing: async ({ legacy } = {}) => {
      if (!legacy && h.privateReadDenied) throw new Error('Could not read file')
      return { data: h.files.get((legacy ? 'DATA' : 'LIBRARY_NO_CLOUD') + '/opengym-remote.json') }
    },
    replace: async ({ data, deletionJournal }) => {
      if (h.failWrite) throw new Error('Stopped during staged write')
      h.files.set('DATA/' + (deletionJournal ? 'opengym-remote-deleted.json' : 'opengym-remote.json'), data)
    },
    replacePairing: async ({ data }) => {
      await h.beforeReplace?.()
      if (h.failWrite) throw new Error('Stopped during staged write')
      h.files.set('LIBRARY_NO_CLOUD/opengym-remote.json', data)
      h.stats.push('LIBRARY_NO_CLOUD/opengym-remote.json')
    },
    replaceRecoveryRecord: async ({ kind, data }) => {
      if (h.failWrite) throw new Error('Stopped during staged write')
      const path = {
        deletionJournal: 'opengym-remote-deleted.json',
        watchDeletionCutoff: 'watch-deletion-cutoff.json',
        stash: 'opengym-stash.json',
      }[kind]
      h.files.set('DATA/' + path, data)
    },
    replaceWatchDeletionCutoff: async ({ data }) => {
      if (h.failWrite) throw new Error('Stopped during staged write')
      h.files.set('DATA/watch-deletion-cutoff.json', data)
    },
    retireCertificateRevocation: h.retire,
  }),
}))
vi.mock('@capacitor/filesystem', () => ({
  Directory: { Data: 'DATA', LibraryNoCloud: 'LIBRARY_NO_CLOUD' },
  Encoding: { UTF8: 'utf8' },
  Filesystem: {
    rename: async () => {},
    readFile: async ({ path, directory }) => {
      const k = directory + '/' + path
      if (!h.files.has(k)) throw Object.assign(new Error('File does not exist'), { code: 'OS-PLUG-FILE-0008' })
      return { data: h.files.get(k) }
    },
    writeFile: async ({ path, directory, data }) => {
      await h.beforeReplace?.()
      h.files.set(directory + '/' + path, h.failWrite ? data.slice(0, 5) : data)
      if (h.failWrite) throw new Error('Stopped during direct write')
    },
    deleteFile: async ({ path, directory }) => {
      await h.beforeDelete?.()
      if (h.failDelete) throw new Error('Cannot remove file')
      h.files.delete(directory + '/' + path)
    },
    stat: async ({ path, directory }) => { h.stats.push(directory + '/' + path); return {} },
  },
}))

let M
beforeEach(async () => {
  h.files.clear(); h.stats.length = 0; h.platform = 'ios'
  h.privateReadDenied = false; h.failWrite = false; h.failDelete = false
  h.beforeReplace = null; h.beforeDelete = null; h.pluginThen = null; h.atomicPairing = true
  h.retire.mockReset()
  vi.resetModules()
  vi.stubEnv('VITE_MOBILE', '1')
  M = await import('./mobile.js')
})

const PAIRED = { mode: 'remote', base: 'https://gym.example', token: 'tok', user: { id: 'u1' } }
const LEGACY = 'DATA/opengym-remote.json'
const PRIVATE = 'LIBRARY_NO_CLOUD/opengym-remote.json'

describe('the pairing file', () => {
  it('does not assimilate the then method on the iOS Capacitor proxy', async () => {
    h.pluginThen = vi.fn(resolve => resolve(null))
    expect(await M.saveRemoteFile(PAIRED)).toBe(true)
    expect(await M.loadRemoteFile({ strict: true })).toEqual(PAIRED)
    expect(h.pluginThen).not.toHaveBeenCalled()
  })

  it('on iOS is written to Library/NoCloud, never to Documents, and the folder is marked right away', async () => {
    expect(M.MOBILE).toBe(true)
    await M.saveRemoteFile(PAIRED)
    expect([...h.files.keys()]).toEqual(['LIBRARY_NO_CLOUD/opengym-remote.json'])
    expect(h.stats).toEqual(['LIBRARY_NO_CLOUD/opengym-remote.json'])
    expect(await M.loadRemoteFile()).toEqual(PAIRED)
  })

  it('on iOS moves a pairing made before out of Documents, once', async () => {
    h.files.set('DATA/opengym-remote.json', JSON.stringify(PAIRED))
    expect(await M.loadRemoteFile()).toEqual(PAIRED)
    await vi.waitFor(() => expect([...h.files.keys()]).toEqual(['LIBRARY_NO_CLOUD/opengym-remote.json']))
    expect(await M.loadRemoteFile()).toEqual(PAIRED)
  })

  it('on iOS with nothing anywhere is still "never decided"', async () => {
    expect(await M.loadRemoteFile()).toBeNull()
  })

  it('on iOS leaves the pairing file untouched when saving the account deletion journal', async () => {
    expect(await M.saveRemoteFile(PAIRED)).toBe(true)
    const journal = { kind: 'delete', at: 100, server: PAIRED.base, uid: 'u1' }
    expect(await M.writeRemoteDeletionJournal(journal)).toBe(true)
    expect(await M.loadRemoteFile({ strict: true })).toEqual(PAIRED)
    expect(await M.readJsonFile(M.REMOTE_DELETION_JOURNAL, { strict: true })).toEqual(journal)
  })

  it('on iOS keeps the committed deletion decision if adding backup fingerprints is interrupted', async () => {
    const journal = { kind: 'delete', at: 100, server: PAIRED.base, uid: 'u1' }
    expect(await M.writeRemoteDeletionJournal(journal)).toBe(true)
    h.failWrite = true
    expect(await M.writeRemoteDeletionJournal({ ...journal, backupCopies: { mirror: 'fingerprint' } })).toBe(false)

    vi.resetModules()
    const storage = await import('./mobile.js')
    await expect(storage.readJsonFile(storage.REMOTE_DELETION_JOURNAL, { strict: true })).resolves.toEqual(journal)
  })

  it('on iOS keeps a legacy stash intact when writing a deletion tombstone is interrupted', async () => {
    const deleted = 'https://gym.example|u1'
    const other = 'https://gym.example|u2'
    const before = { [deleted]: { uid: 'u1' }, [other]: { uid: 'u2' } }
    const after = { ...before, [deleted]: null }
    h.files.set('DATA/opengym-stash.json', JSON.stringify(before))

    h.failWrite = true
    expect(await M.writeStashFile(after)).toBe(false)
    vi.resetModules()
    const storage = await import('./mobile.js')
    await expect(storage.readJsonFile(storage.STASH_FILE, { strict: true })).resolves.toEqual(before)

    h.failWrite = false
    expect(await storage.writeStashFile(after)).toBe(true)
    await expect(storage.readJsonFile(storage.STASH_FILE, { strict: true })).resolves.toEqual(after)
  })

  it.each(['android', 'ios'])('on %s keeps the last watch deletion cutoff across an interrupted write', async platform => {
    h.platform = platform
    expect(await M.writeWatchDeletionCutoff(1000)).toBe(true)
    expect([...h.files.keys()]).toEqual(['DATA/watch-deletion-cutoff.json'])
    h.failWrite = true
    expect(await M.writeWatchDeletionCutoff(2000)).toBe(false)

    vi.resetModules()
    const storage = await import('./mobile.js')
    await expect(storage.readJsonFile(storage.WATCH_DELETION_CUTOFF_FILE, { strict: true })).resolves.toBe(1000)
  })

  it('cannot overwrite the watch deletion cutoff without the Android atomic bridge', async () => {
    h.platform = 'android'
    h.atomicPairing = false
    await expect(M.writeWatchDeletionCutoff(1000)).resolves.toBe(false)
    expect(h.files.has('DATA/watch-deletion-cutoff.json')).toBe(false)
  })

  it('on iOS retains the legacy source so an interrupted migration can retry', async () => {
    h.files.set(LEGACY, JSON.stringify(PAIRED))
    h.failWrite = true
    await expect(M.loadRemoteFile({ strict: true })).rejects.toThrow()
    expect(h.files.has(PRIVATE)).toBe(false)
    expect(h.files.get(LEGACY)).toBe(JSON.stringify(PAIRED))

    h.failWrite = false
    vi.resetModules()
    await expect((await import('./mobile.js')).loadRemoteFile({ strict: true })).resolves.toEqual(PAIRED)
    await vi.waitFor(() => expect(h.files.has(LEGACY)).toBe(false))
  })

  it('on iOS repairs an older interrupted migration when the private file contains the same complete pairing', async () => {
    const saved = JSON.stringify(PAIRED)
    h.files.set(LEGACY, saved)
    h.files.set(PRIVATE, saved.slice(0, -2))

    await expect(M.loadRemoteFile({ strict: true })).resolves.toEqual(PAIRED)
    expect(h.files.get(PRIVATE)).toBe(saved)
    await vi.waitFor(() => expect(h.files.has(LEGACY)).toBe(false))
  })

  it.each([
    ['a newer pairing', JSON.stringify({ ...PAIRED, token: 'newer' }).slice(0, -1)],
    ['an ambiguous pairing', '{"mode":"remote","base":"https://gym.example",'],
    ['a sign-out', '{"mode":"local","signedOut":'],
    ['an invalid record', 'null'],
  ])('on iOS never restores legacy credentials over private bytes for %s', async (_label, torn) => {
    h.files.set(LEGACY, JSON.stringify(PAIRED))
    h.files.set(PRIVATE, torn)

    await expect(M.loadRemoteFile({ strict: true })).rejects.toThrow(SyntaxError)
    await expect(M.loadRemoteFile()).resolves.toBeNull()
    expect(h.files.get(PRIVATE)).toBe(torn)
    expect(h.files.has(LEGACY)).toBe(true)
  })

  it('on iOS never treats denied access to the private pairing as a missing record', async () => {
    const signedOut = { mode: 'local', signedOut: true }
    h.files.set(PRIVATE, JSON.stringify(signedOut))
    h.files.set(LEGACY, JSON.stringify(PAIRED))
    h.privateReadDenied = true

    await expect(M.loadRemoteFile({ strict: true })).rejects.toThrow('Could not read file')
    expect(h.files.get(PRIVATE)).toBe(JSON.stringify(signedOut))
    expect(h.files.has(LEGACY)).toBe(true)
  })

  it('on iOS preserves an existing private pairing if replacing it with sign-out fails', async () => {
    h.files.set(PRIVATE, JSON.stringify(PAIRED))
    h.failWrite = true

    expect(await M.saveRemoteFile({ mode: 'local', signedOut: true })).toBe(false)
    vi.resetModules()
    await expect((await import('./mobile.js')).loadRemoteFile({ strict: true })).resolves.toEqual(PAIRED)
  })

  it('on iOS keeps a newer sign-out when legacy removal fails and retries removal on restart', async () => {
    h.files.set(LEGACY, JSON.stringify(PAIRED))
    h.failDelete = true
    await expect(M.loadRemoteFile({ strict: true })).resolves.toEqual(PAIRED)

    const signedOut = { mode: 'local', signedOut: true }
    expect(await M.saveRemoteFile(signedOut)).toBe(true)
    expect(h.files.has(LEGACY)).toBe(true)

    h.failDelete = false
    vi.resetModules()
    await expect((await import('./mobile.js')).loadRemoteFile({ strict: true })).resolves.toEqual(signedOut)
    await vi.waitFor(() => expect(h.files.has(LEGACY)).toBe(false))
  })

  it('on iOS restores the private decision while legacy removal is stalled', async () => {
    const signedOut = { mode: 'local', signedOut: true }
    h.files.set(PRIVATE, JSON.stringify(signedOut))
    h.files.set(LEGACY, JSON.stringify(PAIRED))
    const started = Promise.withResolvers()
    const finish = Promise.withResolvers()
    h.beforeDelete = () => {
      started.resolve()
      return finish.promise
    }

    const loading = M.loadRemoteFile({ strict: true })
    await started.promise
    const restored = await Promise.race([loading, new Promise(resolve => setImmediate(() => resolve(null)))])
    finish.resolve()
    await loading
    expect(restored).toEqual(signedOut)
  })

  it('on iOS orders a newer save behind an in-flight legacy migration', async () => {
    h.files.set(LEGACY, JSON.stringify(PAIRED))
    const started = Promise.withResolvers()
    const finish = Promise.withResolvers()
    h.beforeReplace = async () => {
      h.beforeReplace = null
      started.resolve()
      await finish.promise
    }

    const migrating = M.loadRemoteFile({ strict: true })
    await started.promise
    const signedOut = { mode: 'local', signedOut: true }
    const saved = M.saveRemoteFile(signedOut)
    await new Promise(resolve => setImmediate(resolve))
    finish.resolve()

    await expect(migrating).resolves.toEqual(PAIRED)
    await expect(saved).resolves.toBe(true)
    await expect(M.loadRemoteFile({ strict: true })).resolves.toEqual(signedOut)
  })

  it('on Android stays where its backup rules exclude it', async () => {
    h.platform = 'android'
    await M.saveRemoteFile(PAIRED)
    expect([...h.files.keys()]).toEqual(['DATA/opengym-remote.json'])
    expect(h.stats).toEqual([])
    expect(await M.loadRemoteFile()).toEqual(PAIRED)
  })

  it('on Android restores the old pairing after a failed replacement and restart', async () => {
    h.platform = 'android'
    expect(await M.saveRemoteFile(PAIRED)).toBe(true)
    const oldFile = h.files.get('DATA/opengym-remote.json')
    h.failWrite = true
    expect(await M.saveRemoteFile({ ...PAIRED, base: 'https://other.example', token: 'new' })).toBe(false)
    expect(h.files.get('DATA/opengym-remote.json')).toBe(oldFile)
    vi.resetModules()
    expect(await (await import('./mobile.js')).loadRemoteFile()).toEqual(PAIRED)
  })

  it('on Android does not fall back to overwriting the pairing if guarded retirement fails', async () => {
    h.platform = 'android'
    await M.saveRemoteFile(PAIRED)
    h.retire.mockRejectedValue(new Error('Could not save file'))

    await expect(M.retireCertificateRevocation('old')).rejects.toThrow('Could not save file')
    expect(h.retire).toHaveBeenCalledExactlyOnceWith({ revocationId: 'old' })
    expect(await M.loadRemoteFile()).toEqual(PAIRED)
  })

  it('on Android preserves the complete deletion record when clearing it is interrupted', async () => {
    h.platform = 'android'
    const journal = { kind: 'delete', at: 100, server: PAIRED.base, uid: 'u1' }
    expect(await M.writeRemoteDeletionJournal(journal)).toBe(true)
    h.failWrite = true
    expect(await M.writeRemoteDeletionJournal(false)).toBe(false)
    expect(await M.readJsonFile(M.REMOTE_DELETION_JOURNAL, { strict: true })).toEqual(journal)
    h.failWrite = false
    expect(await M.writeRemoteDeletionJournal(false)).toBe(true)
    expect(await M.readJsonFile(M.REMOTE_DELETION_JOURNAL, { strict: true })).toBe(false)
  })

  it('recovers a valid staged snapshot in strict mode when the main snapshot is truncated', async () => {
    const staged = { _ts: 1500, workouts: [{ id: 'guest' }] }
    h.files.set('DATA/opengym-state.json', '{"_ts":')
    h.files.set('DATA/opengym-state.next.json', JSON.stringify(staged))
    await expect(M.nativeLoad({ strict: true })).resolves.toEqual(staged)
    h.files.set('DATA/opengym-state.next.json', '{"_ts":')
    await expect(M.nativeLoad({ strict: true })).rejects.toThrow(SyntaxError)
    h.files.delete('DATA/opengym-state.json')
    await expect(M.nativeLoad({ strict: true })).rejects.toThrow(SyntaxError)
  })
})
