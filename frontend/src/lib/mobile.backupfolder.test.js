// Auto-backup into a folder the person chose (#161, Android): the copy goes there through the
// local BackupFolder plugin and the dated copies are pruned there; a folder that stops taking
// them sends the copy to Documents/openGym after all and leaves a note for Settings. With no
// folder chosen nothing changes. The choice lives in a private file, never in the synced state.
import { describe, it, expect, beforeEach, vi } from 'vitest'
import { todayISO } from './format.ts'

const h = vi.hoisted(() => ({ files: new Map(), plugin: null, calls: [], picked: null, held: true, refuse: false, reason: undefined, code: undefined, slow: null }))

vi.mock('@capacitor/filesystem', () => ({
  Directory: { Data: 'DATA', Documents: 'DOCUMENTS', Cache: 'CACHE' },
  Encoding: { UTF8: 'utf8' },
  Filesystem: {
    writeFile: async ({ path, directory, data }) => { h.files.set(directory + '/' + path, data); return { uri: 'file://' + path } },
    readFile: async ({ path, directory }) => {
      const k = directory + '/' + path
      if (!h.files.has(k)) throw new Error('File does not exist')
      return { data: h.files.get(k) }
    },
    readdir: async () => ({ files: [] }),
    deleteFile: async () => {},
  },
}))
vi.mock('@capacitor/core', () => ({
  registerPlugin: name => {
    expect(name).toBe('BackupFolder')
    const call = (method, fn) => async arg => { h.calls.push([method, arg]); return fn(arg) }
    return {
      pick: call('pick', () => h.picked || {}),
      check: call('check', async () => { if (h.slow) await h.slow; return h.held ? { ok: true } : { ok: false, reason: h.reason } }),
      write: call('write', () => { if (h.refuse) throw Object.assign(new Error('could not write to the backup folder'), { code: h.code }); return { ok: true } }),
      prune: call('prune', () => ({ deleted: 0 })),
      release: call('release', () => undefined),
    }
  },
}))

const mobile = await import('./mobile.js')
const { writeAutoBackup, chooseBackupFolder, resetBackupFolder, backupFolder, onBackupFolderChange, BACKUP_FOLDER_FILE, AUTO_BACKUP_KEEP, _resetBackupFolder } = mobile

const today = 'opengym-backup-' + todayISO() + '.json'
const saved = () => JSON.parse(h.files.get('DATA/' + BACKUP_FOLDER_FILE) || 'null')
const methods = () => h.calls.map(c => c[0])
const SYNC = 'content://com.android.externalstorage.documents/tree/primary%3ASync'

beforeEach(() => {
  h.files.clear(); h.calls.length = 0
  h.picked = null; h.held = true; h.refuse = false; h.reason = undefined; h.code = undefined; h.slow = null
  _resetBackupFolder()
})

describe('with no folder chosen', () => {
  it('writes to Documents/openGym exactly as before and never asks the plugin to write', async () => {
    await writeAutoBackup({ n: 1 })
    expect(JSON.parse(h.files.get('DOCUMENTS/openGym/' + today))).toEqual({ n: 1 })
    expect(methods()).toEqual([])
    expect(await backupFolder()).toEqual({})
  })
})

describe('choosing a folder', () => {
  it('keeps the choice in a private file on this phone', async () => {
    h.picked = { uri: SYNC, label: 'Sync' }
    expect(await chooseBackupFolder()).toEqual({ uri: SYNC, label: 'Sync' })
    expect(saved()).toEqual({ uri: SYNC, label: 'Sync' })
    _resetBackupFolder()
    expect(await backupFolder()).toEqual({ uri: SYNC, label: 'Sync' })
  })

  it('a cancelled picker changes nothing', async () => {
    h.picked = { uri: SYNC, label: 'Sync' }
    await chooseBackupFolder()
    h.picked = {}
    expect(await chooseBackupFolder()).toBeNull()
    expect(saved()).toEqual({ uri: SYNC, label: 'Sync' })
  })

  it('a new folder gives the old one back; the default gives up the chosen one', async () => {
    h.picked = { uri: SYNC, label: 'Sync' }
    await chooseBackupFolder()
    h.picked = { uri: SYNC + 'Two', label: 'Two' }
    await chooseBackupFolder()
    expect(h.calls.filter(c => c[0] === 'release').map(c => c[1].uri)).toEqual([SYNC])
    await resetBackupFolder()
    expect(h.calls.filter(c => c[0] === 'release').map(c => c[1].uri)).toEqual([SYNC, SYNC + 'Two'])
    expect(saved()).toEqual({})
  })
})

describe('writing into the chosen folder', () => {
  beforeEach(async () => {
    h.picked = { uri: SYNC, label: 'Sync' }
    await chooseBackupFolder()
    h.calls.length = 0
  })

  it('prunes there by the count picked by the time it prunes', async () => {
    let now = { autoBackupKeep: 5 }
    const writing = writeAutoBackup(now, () => now)
    now = { autoBackupKeep: 60 }
    await writing
    expect(h.calls.find(c => c[0] === 'prune')[1].keep).toBe(60)
  })

  it('writes today\'s copy there and prunes there to the same fourteen, nothing in Documents', async () => {
    await writeAutoBackup({ n: 2 })
    expect(methods()).toEqual(['check', 'write', 'prune'])
    const write = h.calls.find(c => c[0] === 'write')[1]
    expect(write).toMatchObject({ uri: SYNC, name: today })
    expect(JSON.parse(write.data)).toEqual({ n: 2 })
    const prune = h.calls.find(c => c[0] === 'prune')[1]
    expect(prune).toMatchObject({ uri: SYNC, keep: AUTO_BACKUP_KEEP, written: today })
    // The same names the Documents prune keeps to, and nothing else.
    const re = new RegExp(prune.pattern)
    expect(re.test('opengym-backup-2026-01-02.json')).toBe(true)
    expect(re.test('opengym-backup-2026-01-02-2.json')).toBe(true)
    expect(re.test('notes.txt')).toBe(false)
    expect([...h.files.keys()].some(k => k.startsWith('DOCUMENTS/'))).toBe(false)
  })

  it('a folder whose permission is gone: the copy goes to Documents/openGym and Settings hears', async () => {
    const heard = []
    onBackupFolderChange(s => heard.push(s))
    h.held = false
    await writeAutoBackup({ n: 3 })
    expect(JSON.parse(h.files.get('DOCUMENTS/openGym/' + today))).toEqual({ n: 3 })
    expect(methods()).not.toContain('write')
    expect(saved()).toEqual({ lost: true, lostLabel: 'Sync' })
    expect(heard).toEqual([{ lost: true, lostLabel: 'Sync' }])
  })

  it('a write that fails falls back the same way, and the next copy goes straight to Documents', async () => {
    h.refuse = true
    await writeAutoBackup({ n: 4 })
    expect(JSON.parse(h.files.get('DOCUMENTS/openGym/' + today))).toEqual({ n: 4 })
    expect(methods()).not.toContain('prune')
    expect(saved()).toMatchObject({ lost: true })
    h.calls.length = 0
    await writeAutoBackup({ n: 5 })
    expect(methods()).toEqual([])
    expect(JSON.parse(h.files.get('DOCUMENTS/openGym/' + today))).toEqual({ n: 5 })
  })

  it('"Use default folder" puts the warning away', async () => {
    h.held = false
    await writeAutoBackup({})
    expect((await backupFolder()).lost).toBe(true)
    await resetBackupFolder()
    expect(await backupFolder()).toEqual({})
  })
})

// #1542: BackupFolderPlugin.swift says why a folder failed, so being offline does not lose it.
describe('on an iPhone', () => {
  const ICLOUD = 'bookmark:6F9619FF-8B86-D011-B42D-00C04FC964FF'
  beforeEach(async () => {
    h.picked = { uri: ICLOUD, label: 'Backups' }
    await chooseBackupFolder()
    h.calls.length = 0
  })

  it('a folder out of reach: this copy stays on the phone, the folder stays chosen, and the next copy gets there', async () => {
    const heard = []
    onBackupFolderChange(s => heard.push(s))
    h.held = false; h.reason = 'unreachable'
    await writeAutoBackup({ n: 1 })
    await writeAutoBackup({ n: 2 })
    expect(JSON.parse(h.files.get('DOCUMENTS/openGym/' + today))).toEqual({ n: 2 })
    expect(saved()).toEqual({ uri: ICLOUD, label: 'Backups', missed: true })
    expect(methods()).toEqual(['check', 'check'])   // tried each time, never given up
    h.held = true
    await writeAutoBackup({ n: 3 })
    expect(methods().slice(2)).toEqual(['check', 'write', 'prune'])
    expect(saved()).toEqual({ uri: ICLOUD, label: 'Backups' })
    expect(heard).toEqual([{ uri: ICLOUD, label: 'Backups', missed: true }, { uri: ICLOUD, label: 'Backups' }])
  })

  it('the same when only the write fails for now (no room, no answer)', async () => {
    h.refuse = true; h.code = 'unreachable'
    await writeAutoBackup({ n: 1 })
    expect(saved()).toMatchObject({ uri: ICLOUD, missed: true })
    expect(JSON.parse(h.files.get('DOCUMENTS/openGym/' + today))).toEqual({ n: 1 })
    expect(methods()).not.toContain('release')
  })

  it.each([['at the check', { held: false, reason: 'gone' }], ['at the write', { refuse: true, code: 'gone' }]])('a folder that is gone %s is given up and said so', async (_, how) => {
    Object.assign(h, how)
    await writeAutoBackup({ n: 1 })
    expect(saved()).toEqual({ lost: true, lostLabel: 'Backups' })
    expect(methods()).toContain('release')
    expect(JSON.parse(h.files.get('DOCUMENTS/openGym/' + today))).toEqual({ n: 1 })
  })

  it('a folder chosen while the old one was still being tried is not undone by the old one failing', async () => {
    let go
    h.slow = new Promise(r => { go = r })
    h.held = false; h.reason = 'gone'
    const writing = writeAutoBackup({ n: 1 })
    await vi.waitFor(() => expect(methods()).toContain('check'))
    h.picked = { uri: ICLOUD.replace('6F', '7F'), label: 'New' }
    await chooseBackupFolder()
    go()
    await writing
    expect(saved()).toEqual({ uri: ICLOUD.replace('6F', '7F'), label: 'New' })
    expect(JSON.parse(h.files.get('DOCUMENTS/openGym/' + today))).toEqual({ n: 1 })
  })
})

// No Mac builds this repo's tests, so what can be read off the files is: the plugin is in the
// target, registered, and answers to the name and the calls the page uses.
describe('the native side', () => {
  const read = async p => (await import('node:fs')).readFileSync(new URL('../../' + p, import.meta.url), 'utf8')
  it('is in the Xcode target and registered, with the same calls as Android', async () => {
    const project = await read('ios/App/App.xcodeproj/project.pbxproj')
    expect(project.match(/BackupFolderPlugin\.swift in Sources \*\//g)).toHaveLength(2)
    expect(project.match(/BackupFolderPlugin\.swift \*\//g)).toHaveLength(3)
    expect(await read('ios/App/App/MainViewController.swift')).toContain('registerPluginInstance(BackupFolderPlugin())')
    const swift = await read('ios/App/App/BackupFolderPlugin.swift')
    const java = await read('android/app/src/main/java/ch/duartesantos/opengym/BackupFolderPlugin.java')
    expect(swift).toContain('jsName = "BackupFolder"')
    const calls = [...swift.matchAll(/CAPPluginMethod\(name: "(\w+)"/g)].map(m => m[1])
    expect(calls).toEqual([...java.matchAll(/@PluginMethod\s+public void (\w+)/g)].map(m => m[1]))
    for (const c of calls) expect(swift).toContain(`@objc func ${c}(_ call: CAPPluginCall)`)
  })
})
