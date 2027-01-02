// @vitest-environment happy-dom
// Backup to WebDAV (#582): the folder address, the client against a pretend server (GET, PUT,
// DELETE, MKCOL only), the index with its fourteen days, the runs and what they keep.
import { describe, expect, it, beforeEach, vi } from 'vitest'
import { folderUrl, urlProblem, basicAuth, backupName, cleanIndex, nextIndex, davClient, backupTo, readBackup, isDue, loadConfig, saveConfig, errorText, ownership, loadConfigs, removeConfig, newId, sameFolder, secretKey, MAIN, SECRET_KEY, INDEX_NAME, KEEP, DUE_MS, DAY_MS, CONFIG_KEY } from './webdav.js'

// A WebDAV folder in memory. `needsFolder`: PUT answers 409 until MKCOL made it.
function server({ user = 'me', pass = 'pw', needsFolder = false, down = false } = {}) {
  const files = new Map()
  let folder = !needsFolder
  const calls = []
  const fetchFn = async (url, { method, headers, body }) => {
    calls.push({ method, url })
    if (down) throw new TypeError('Failed to fetch')
    const res = (status, text = '') => ({ ok: status >= 200 && status < 300, status, text: async () => text })
    if (headers.Authorization !== basicAuth(user, pass)) return res(401)
    const name = decodeURIComponent(url.slice('https://dav.example.com/files/me/openGym/'.length))
    if (method === 'MKCOL') { folder = true; return res(201) }
    if (!folder) return res(method === 'GET' ? 404 : 409)
    if (method === 'PUT') { files.set(name, body); return res(201) }
    if (method === 'GET') return files.has(name) ? res(200, files.get(name)) : res(404)
    if (method === 'DELETE') { const had = files.delete(name); return res(had ? 204 : 404) }
    return res(405)
  }
  return { files, calls, fetchFn }
}
const URL_ = 'https://dav.example.com/files/me/openGym'
const S = { workouts: [{ id: 'w1', d: '2026-11-01', entries: [] }], routines: [], bodyweight: [] }

describe('the folder address', () => {
  it('is https by default, ends in a slash, and keeps no secrets', () => {
    expect(folderUrl('dav.example.com/files/me')).toBe('https://dav.example.com/files/me/')
    expect(folderUrl('http://nas.local:5005/backup?x=1#y')).toBe('http://nas.local:5005/backup/')
    expect(folderUrl('ftp://x')).toBeNull()
    expect(folderUrl('https://me:pw@dav.example.com/')).toBeNull()
    expect(urlProblem('')).toMatch(/Paste/)
    expect(urlProblem('https://me:pw@dav.example.com/')).toMatch(/own fields/)
    expect(urlProblem(URL_)).toBeNull()
  })
  it('the login is UTF-8 safe', () => {
    expect(basicAuth('jörg', 'pässwörd')).toBe('Basic ' + Buffer.from('jörg:pässwörd').toString('base64'))
  })
})

describe('the index', () => {
  it('keeps our files only, newest first, and drops past fourteen', () => {
    expect(cleanIndex({ backups: [{ name: '../../etc/passwd' }, { name: 'opengym-backup-2026-11-01.json', at: 1 }, { name: 'opengym-backup-2026-11-03.json', at: 3 }, { name: 'opengym-backup-2026-11-01.json' }] }).map(b => b.name))
      .toEqual(['opengym-backup-2026-11-03.json', 'opengym-backup-2026-11-01.json'])
    const list = Array.from({ length: KEEP }, (_, i) => ({ name: backupName(new Date(2026, 9, i + 1)), at: i }))
    const { list: next, drop } = nextIndex(cleanIndex({ backups: list }), { name: backupName(new Date(2026, 10, 1)), at: 99 })
    expect(next.length).toBe(KEEP)
    expect(next[0].name).toBe('opengym-backup-2026-11-01.json')
    expect(drop).toEqual(['opengym-backup-2026-10-01.json'])
  })
  it('a second backup on a day replaces that day’s', () => {
    const { list } = nextIndex([{ name: 'opengym-backup-2026-11-01.json', at: 1 }], { name: 'opengym-backup-2026-11-01.json', at: 2 })
    expect(list).toEqual([{ name: 'opengym-backup-2026-11-01.json', at: 2, size: 0 }])
  })
})

describe('a backup and a restore', () => {
  it('writes the day’s file and the index, makes a missing folder, and reads it back', async () => {
    const srv = server({ needsFolder: true })
    const c = davClient({ url: URL_, user: 'me', password: 'pw', fetchFn: srv.fetchFn })
    const out = await backupTo(c, S, { now: new Date(2026, 10, 6, 8).getTime() })
    expect(out.name).toBe('opengym-backup-2026-11-06.json')
    expect(srv.calls.some(x => x.method === 'MKCOL')).toBe(true)
    expect(JSON.parse(srv.files.get(INDEX_NAME)).backups[0]).toMatchObject({ name: out.name, workouts: 1 })
    expect(JSON.parse(await readBackup(c, out.name))).toEqual(S)
    expect((await c.index()).map(b => b.name)).toEqual([out.name])
  })
  it('deletes the oldest past fourteen', async () => {
    const srv = server()
    const c = davClient({ url: URL_, user: 'me', password: 'pw', fetchFn: srv.fetchFn })
    for (let d = 1; d <= KEEP + 2; d++) await backupTo(c, S, { now: new Date(2026, 9, d, 8).getTime() })
    const names = [...srv.files.keys()].filter(n => n !== INDEX_NAME).sort()
    expect(names.length).toBe(KEEP)
    expect(names[0]).toBe('opengym-backup-2026-10-03.json')
  })
  it('says what went wrong in words', async () => {
    const bad = davClient({ url: URL_, user: 'me', password: 'nope', fetchFn: server().fetchFn })
    await expect(backupTo(bad, S)).rejects.toMatchObject({ code: 'auth' })
    const down = davClient({ url: URL_, user: 'me', password: 'pw', fetchFn: server({ down: true }).fetchFn })
    await expect(down.index()).rejects.toMatchObject({ code: 'network' })
    expect(errorText({ code: 'network' })).toMatch(/CORS/)
    const c = davClient({ url: URL_, user: 'me', password: 'pw', fetchFn: server().fetchFn })
    await expect(readBackup(c, '../secret.json')).rejects.toMatchObject({ code: 'not-backup' })
  })
})

describe('this device’s settings', () => {
  beforeEach(() => localStorage.clear())
  it('are kept without a password, and a day decides when the next is due', () => {
    saveConfig({ url: URL_, user: 'me', password: 'pw', daily: true })
    const raw = localStorage.getItem(CONFIG_KEY)
    expect(raw).not.toContain('pw"')
    expect(loadConfig()).toMatchObject({ url: URL_ + '/', user: 'me', daily: true, lastOk: 0 })
    expect(isDue(loadConfig(), 1000)).toBe(true)
    expect(isDue({ ...loadConfig(), lastOk: 1000 }, 1000 + DUE_MS - 1)).toBe(false)
    expect(isDue({ ...loadConfig(), lastOk: 1000 }, 1000 + DUE_MS)).toBe(true)
    expect(isDue({ ...loadConfig(), daily: false }, 0)).toBe(false)
    saveConfig(null)
    expect(loadConfig()).toBeNull()
  })
})

describe('the runs (lib/webdav-run.js)', () => {
  beforeEach(() => localStorage.clear())
  it('backs up when due, keeps the outcome, and stays quiet otherwise', async () => {
    const { useStore } = await import('../store/useStore.js')
    const { runBackup, setPassword } = await import('./webdav-run.js')
    useStore.setState({ ready: true, user: null, S: { ...useStore.getState().S, ...S } })
    const srv = server()
    expect(await runBackup({ fetchFn: srv.fetchFn })).toMatchObject({ skipped: 'off' })
    saveConfig({ url: URL_, user: 'me', daily: true })
    await setPassword('pw')
    const now = new Date(2026, 10, 6, 9).getTime()
    expect(await runBackup({ now, fetchFn: srv.fetchFn })).toMatchObject({ ok: true, name: 'opengym-backup-2026-11-06.json' })
    expect(loadConfig()).toMatchObject({ lastOk: now, last: { ok: true } })
    expect(await runBackup({ now: now + 3600000, fetchFn: srv.fetchFn })).toMatchObject({ skipped: 'not-due' })
    await setPassword('wrong')
    const r = await runBackup({ manual: true, now: now + 7200000, fetchFn: srv.fetchFn })
    expect(r.ok).toBe(false)
    expect(r.error.code).toBe('auth')
    expect(loadConfig().last).toMatchObject({ ok: false, msg: 'auth' })
    // A failed run keeps the last good one's time: the daily one tries again next hour.
    expect(loadConfig().lastOk).toBe(now)
  })
})

describe('one person’s folder (shared devices)', () => {
  beforeEach(() => localStorage.clear())
  it('another account, or a guest, never backs up into it or reads it back', async () => {
    const { useStore } = await import('../store/useStore.js')
    const { runBackup, setPassword, listBackups, fetchBackup } = await import('./webdav-run.js')
    useStore.setState({ ready: true, user: { id: 'olga' }, S: { ...useStore.getState().S, ...S } })
    const srv = server()
    saveConfig({ url: URL_, user: 'me', daily: true, owner: 'u:olga' })
    await setPassword('pw')
    const now = new Date(2026, 10, 6, 9).getTime()
    expect(await runBackup({ now, fetchFn: srv.fetchFn })).toMatchObject({ ok: true })
    const calls = srv.calls.length
    for (const user of [{ id: 'boris' }, null]) {
      useStore.setState({ user })
      expect(await runBackup({ now: now + 2 * DAY_MS, fetchFn: srv.fetchFn })).toMatchObject({ ok: false, skipped: 'foreign' })
      const r = await runBackup({ manual: true, now: now + 2 * DAY_MS, fetchFn: srv.fetchFn })
      expect(r.error.code).toBe('foreign')
      await expect(listBackups({ fetchFn: srv.fetchFn })).rejects.toMatchObject({ code: 'foreign' })
      await expect(fetchBackup('opengym-backup-2026-11-06.json', { fetchFn: srv.fetchFn })).rejects.toMatchObject({ code: 'foreign' })
    }
    expect(srv.calls.length).toBe(calls)
    // Her settings are untouched: back on her account, the daily backup goes on.
    expect(loadConfig()).toMatchObject({ owner: 'u:olga', lastOk: now })
    useStore.setState({ user: { id: 'olga' } })
    expect(await runBackup({ now: now + 2 * DAY_MS, fetchFn: srv.fetchFn })).toMatchObject({ ok: true })
    useStore.setState({ user: null })
  })
  it('settings from before owners belong to whoever is active once the app knows', async () => {
    const { useStore } = await import('../store/useStore.js')
    const { claimWebdav, webdavView, runBackup, currentOwner } = await import('./webdav-run.js')
    saveConfig({ url: URL_, user: 'me', daily: true })
    useStore.setState({ ready: false, user: null })
    expect(currentOwner()).toBeNull()
    expect(await runBackup()).toMatchObject({ skipped: 'not-ready' })
    expect(loadConfig().owner).toBeUndefined()
    useStore.setState({ ready: true, user: { id: 'olga' } })
    expect(claimWebdav()).toMatchObject({ owner: 'u:olga' })
    expect(webdavView(loadConfig(), 'u:olga').foreign).toBeUndefined()
    expect(webdavView(loadConfig(), 'local').foreign).toBe(true)
    expect(ownership(null, 'local')).toBeNull()
    useStore.setState({ user: null })
  })
})

describe('several folders', () => {
  beforeEach(() => localStorage.clear())
  const A = 'https://a.example.com/gym/', B = 'https://b.example.com/gym/'
  // Two WebDAV servers, one password each. `down`: hosts that do not answer.
  function servers() {
    const files = { a: new Map(), b: new Map() }, down = new Set(), calls = []
    const fetchFn = async (url, { method, headers, body }) => {
      const host = new URL(url).host[0]
      calls.push(host)
      if (down.has(host)) throw new TypeError('Failed to fetch')
      const res = (status, text = '') => ({ ok: status < 300, status, text: async () => text })
      if (headers.Authorization !== basicAuth('me', 'pw-' + host)) return res(401)
      const name = url.split('/').pop()
      if (method === 'PUT') { files[host].set(name, body); return res(201) }
      if (method === 'GET') return files[host].has(name) ? res(200, files[host].get(name)) : res(404)
      return res(files[host].delete(name) ? 204 : 404)
    }
    return { files, down, calls, fetchFn }
  }
  async function twoFolders(owner = 'local') {
    const { useStore } = await import('../store/useStore.js')
    const run = await import('./webdav-run.js')
    useStore.setState({ ready: true, user: null, S: { ...useStore.getState().S, ...S } })
    saveConfig({ url: A, user: 'me', owner })
    saveConfig({ id: 'second', url: B, user: 'me', owner })
    await run.setPassword('pw-a', MAIN)
    await run.setPassword('pw-b', 'second')
    return { ...run, useStore }
  }
  const now = new Date(2026, 10, 6, 9).getTime()

  it('settings from before there could be several are the first folder, password and all', () => {
    localStorage.setItem(CONFIG_KEY, JSON.stringify({ url: A, user: 'me', daily: false, lastOk: 5, owner: 'local' }))
    expect(loadConfigs()).toEqual([{ id: MAIN, url: A, user: 'me', daily: false, lastOk: 5, owner: 'local' }])
    expect(secretKey(MAIN)).toBe(SECRET_KEY)
    const id = newId()
    expect(id).not.toBe(MAIN)
    saveConfig({ id, url: B, user: 'me' })
    expect(loadConfigs().map(c => c.id)).toEqual([MAIN, id])
    expect(loadConfig(id).url).toBe(B)
    removeConfig(MAIN)
    expect(loadConfigs().map(c => c.id)).toEqual([id])
    expect(newId()).toBe(MAIN)
  })
  it('one folder is stored the way older versions read it', () => {
    saveConfig({ url: A, user: 'me' })
    expect(JSON.parse(localStorage.getItem(CONFIG_KEY))).toMatchObject({ url: A, user: 'me' })
    saveConfig({ id: 'second', url: B, user: 'me' })
    expect(JSON.parse(localStorage.getItem(CONFIG_KEY))).toHaveLength(2)
    removeConfig('second')
    expect(JSON.parse(localStorage.getItem(CONFIG_KEY)).url).toBe(A)
    expect(loadConfigs().map(c => c.url)).toEqual([A])
  })
  it('the same folder with the same name is not taken twice', () => {
    saveConfig({ url: A, user: 'me' })
    expect(sameFolder({ id: 'x', url: 'a.example.com/gym', user: 'me' })).toBe(true)
    expect(sameFolder({ id: 'x', url: A, user: 'you' })).toBe(false)
    expect(sameFolder({ id: MAIN, url: A, user: 'me' })).toBe(false)
  })
  it('each gets the full copy with its own password', async () => {
    const { runDaily } = await twoFolders()
    const srv = servers()
    await runDaily({ now, fetchFn: srv.fetchFn })
    for (const h of ['a', 'b']) expect(JSON.parse(srv.files[h].get('opengym-backup-2026-11-06.json')).workouts).toEqual(S.workouts)
    expect(loadConfigs().map(c => c.lastOk)).toEqual([now, now])
  })
  it('one that is down does not hold up the other, and only it is tried again', async () => {
    const { runDaily } = await twoFolders()
    const srv = servers()
    srv.down.add('a')
    await runDaily({ now, fetchFn: srv.fetchFn })
    expect(loadConfig(MAIN)).toMatchObject({ lastOk: 0, last: { ok: false, msg: 'network' } })
    expect(loadConfig('second')).toMatchObject({ lastOk: now, last: { ok: true } })
    srv.down.clear(); srv.calls.length = 0
    await runDaily({ now: now + 3600000, fetchFn: srv.fetchFn })
    expect(new Set(srv.calls)).toEqual(new Set(['a']))
  })
  it('one that never answers keeps nobody waiting', async () => {
    const { runDaily, runBackup } = await twoFolders()
    const srv = servers()
    let refuse
    const hang = new Promise((_, no) => { refuse = no })
    const daily = runDaily({ now, fetchFn: (url, o) => url.startsWith(A) ? hang : srv.fetchFn(url, o) })
    await runBackup({ id: 'second' })   // joins the run already going
    expect(loadConfig('second').lastOk).toBe(now)
    refuse(new TypeError('Failed to fetch'))
    await daily
    expect(loadConfig(MAIN).last.msg).toBe('network')
  })
  it('back up now on one is not answered by the other’s run', async () => {
    const { runBackup } = await twoFolders()
    const srv = servers()
    srv.down.add('a')
    const [a, b] = await Promise.all([MAIN, 'second'].map(id => runBackup({ id, manual: true, now, fetchFn: srv.fetchFn })))
    expect(a.error.code).toBe('network')
    expect(b.ok).toBe(true)
    expect(loadConfigs().map(c => c.last.ok)).toEqual([false, true])
  })
  it('a backup still on its way never counts for the folder that took its place', async () => {
    const { runBackup, forgetWebdav, setPassword } = await twoFolders()
    const srv = servers()
    const C = 'https://b.example.com/other/'
    const change = {
      'address changed': async () => saveConfig({ ...loadConfig(MAIN), url: C }),
      'disconnected, another added': async () => { await forgetWebdav(MAIN); saveConfig({ id: newId(), url: C, user: 'me', owner: 'local' }) },
    }
    for (const how of Object.values(change)) {
      saveConfig({ id: MAIN, url: A, user: 'me', owner: 'local' })
      await setPassword('pw-a', MAIN)
      srv.files.b.clear()
      let go
      const gate = new Promise(ok => { go = ok })
      const old = runBackup({ id: MAIN, manual: true, now, fetchFn: async (...a) => { await gate; return srv.fetchFn(...a) } })
      await vi.waitFor(() => expect(loadConfig(MAIN).url).toBe(A))
      await new Promise(r => setTimeout(r))
      await how()
      await setPassword('pw-b', MAIN)
      go()
      expect((await old).ok).toBe(true)
      expect(loadConfig(MAIN)).toMatchObject({ url: C, lastOk: 0 })
      expect(loadConfig(MAIN).last).toBeUndefined()
      expect(await runBackup({ id: MAIN, manual: true, now: now + 1, fetchFn: srv.fetchFn })).toMatchObject({ ok: true })
      expect(srv.files.b.size).toBe(2)
      expect(loadConfig(MAIN).lastOk).toBe(now + 1)
    }
  })
  it('a changed folder’s first backup does not join the old one’s', async () => {
    const { runBackup, setPassword } = await twoFolders()
    const srv = servers()
    let refuse
    const hang = new Promise((_, no) => { refuse = no })
    const old = runBackup({ id: MAIN, manual: true, now, fetchFn: () => hang })
    await new Promise(r => setTimeout(r))
    saveConfig({ ...loadConfig(MAIN), url: 'https://b.example.com/other/' })
    await setPassword('pw-b', MAIN)
    const next = runBackup({ id: MAIN, manual: true, now, fetchFn: srv.fetchFn })
    expect(next).not.toBe(old)
    expect((await next).ok).toBe(true)
    refuse(new TypeError('Failed to fetch'))
    expect((await old).ok).toBe(false)
    expect(loadConfig(MAIN).last.ok).toBe(true)
  })
  it('disconnecting one forgets its password only, also while its backup runs', async () => {
    const { runBackup, forgetWebdav, getPassword } = await twoFolders()
    const srv = servers()
    const run = runBackup({ id: 'second', manual: true, now, fetchFn: srv.fetchFn })
    await forgetWebdav('second')
    await run
    expect(loadConfigs().map(c => c.id)).toEqual([MAIN])
    expect(await getPassword('second')).toBeNull()
    expect(await getPassword(MAIN)).toBe('pw-a')
  })
  it('another account reaches none of them, and can disconnect them all', async () => {
    const { runDaily, webdavView, webdavSummary, forgetWebdav, getPassword } = await twoFolders('u:olga')
    const srv = servers()
    await runDaily({ now, fetchFn: srv.fetchFn })
    expect(srv.calls).toEqual([])
    expect(webdavSummary(loadConfigs().map(c => webdavView(c, 'local'))).foreign).toBe(true)
    await forgetWebdav()
    expect(loadConfigs()).toEqual([])
    expect(await getPassword(MAIN)).toBeNull()
    expect(await getPassword('second')).toBeNull()
  })
  it('the card speaks for the one that failed, else the one longest without a backup', async () => {
    const { webdavSummary } = await import('./webdav-run.js')
    const ok = { id: 'a', lastOk: 9, last: { ok: true } }, older = { id: 'b', lastOk: 3, last: { ok: true } }
    expect(webdavSummary([ok, older]).id).toBe('b')
    expect(webdavSummary([older, { ...ok, last: { ok: false } }]).id).toBe('a')
    expect(webdavSummary([])).toBeNull()
  })
})
