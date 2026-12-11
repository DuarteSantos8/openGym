import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { checkForUpdate, sha256, resetUpdateCheck, fetchChecksum, pickApk, APK_VARIANT, apkKind, updateRepo } from './update.js'

// __APP_VERSION__ is defined at build time by vite.config.js (reads package.json).
// In the test environment vitest applies the same define, so it's available here.

describe('updateRepo', () => {
  it('is openGym\'s own repository, or the one the build names (a fork\'s)', () => {
    expect(updateRepo({})).toBe('DuarteSantos8/openGym')
    expect(updateRepo({ VITE_UPDATE_REPO: 'someone/openGym' })).toBe('someone/openGym')
  })
})

describe('sha256', () => {
  it('computes the correct hash for a known input', async () => {
    const input = new TextEncoder().encode('hello world')
    const hash = await sha256(input.buffer)
    // Well-known SHA-256 of "hello world"
    expect(hash).toBe('b94d27b9934d3e08a52e52d7da7dabfac484efe37a5380ee9088f7ace2efcde9')
  })

  it('computes a different hash for different input', async () => {
    const a = await sha256(new TextEncoder().encode('aaa').buffer)
    const b = await sha256(new TextEncoder().encode('bbb').buffer)
    expect(a).not.toBe(b)
  })

  it('returns a 64-character hex string', async () => {
    const hash = await sha256(new TextEncoder().encode('test').buffer)
    expect(hash).toHaveLength(64)
    expect(hash).toMatch(/^[0-9a-f]{64}$/)
  })
})

describe('checkForUpdate', () => {
  let originalFetch

  beforeEach(() => { originalFetch = globalThis.fetch; resetUpdateCheck() })
  afterEach(() => { globalThis.fetch = originalFetch })

  function mockFetch(body, status = 200) {
    globalThis.fetch = vi.fn(() => Promise.resolve({
      ok: status >= 200 && status < 300,
      status,
      json: () => Promise.resolve(body),
    }))
  }
  const asset = (name, url = 'https://github.com/x/releases/download/v9/' + name) => ({ name, browser_download_url: url })

  it('asks GitHub for the latest published release (never a draft or a beta)', async () => {
    mockFetch({ tag_name: 'v' + __APP_VERSION__, assets: [] })
    await checkForUpdate()
    expect(globalThis.fetch.mock.calls[0][0]).toBe('https://api.github.com/repos/DuarteSantos8/openGym/releases/latest')
  })

  it('reports no update when the latest release matches the current version', async () => {
    mockFetch({ tag_name: 'v' + __APP_VERSION__, assets: [] })
    const result = await checkForUpdate()
    expect(result.hasUpdate).toBe(false)
    expect(result.latestVersion).toBe(__APP_VERSION__)
    expect(result.apkUrl).toBe(null)
    expect(result.hashUrl).toBe(null)
  })

  it('reports no update when the latest release is older than current', async () => {
    mockFetch({ tag_name: 'v0.0.1', assets: [] })
    const result = await checkForUpdate()
    expect(result.hasUpdate).toBe(false)
    expect(result.latestVersion).toBe('0.0.1')
  })

  it('reports an update when the latest release is newer', async () => {
    mockFetch({ tag_name: 'v99.0.0', assets: [] })
    const result = await checkForUpdate()
    expect(result.hasUpdate).toBe(true)
    expect(result.latestVersion).toBe('99.0.0')
  })

  it('handles tag names without a v prefix', async () => {
    mockFetch({ tag_name: '99.1.2', assets: [] })
    const result = await checkForUpdate()
    expect(result.hasUpdate).toBe(true)
    expect(result.latestVersion).toBe('99.1.2')
  })

  // What api.github.com returned for releases/latest on 2026-10-10 (v1.4.0, trimmed): the APK
  // and its checksum as release assets. The checksum file also ends in neither .apk nor
  // anything else the APK match could take.
  const REAL_RELEASE = {
    tag_name: 'v1.4.0',
    assets: [
      { name: 'openGym-1.4.0.apk', browser_download_url: 'https://github.com/DuarteSantos8/openGym/releases/download/v1.4.0/openGym-1.4.0.apk' },
      { name: 'openGym-1.4.0.apk.sha256', browser_download_url: 'https://github.com/DuarteSantos8/openGym/releases/download/v1.4.0/openGym-1.4.0.apk.sha256' },
    ],
  }

  it('finds the APK and its checksum in a real GitHub release payload', async () => {
    mockFetch(REAL_RELEASE)
    const result = await checkForUpdate()
    expect(result.latestVersion).toBe('1.4.0')
    expect(result.apkUrl).toBe('https://github.com/DuarteSantos8/openGym/releases/download/v1.4.0/openGym-1.4.0.apk')
    expect(result.hashUrl).toBe('https://github.com/DuarteSantos8/openGym/releases/download/v1.4.0/openGym-1.4.0.apk.sha256')
  })

  it('does not take the checksum for the APK when it is listed first', async () => {
    mockFetch({ tag_name: 'v99.0.0', assets: [asset('a.apk.sha256'), asset('sbom.json'), asset('a.apk')] })
    const result = await checkForUpdate()
    expect(result.apkUrl).toMatch(/\/a\.apk$/)
    expect(result.hashUrl).toMatch(/\/a\.apk\.sha256$/)
  })

  it('returns null URLs when the release has no APK or checksum', async () => {
    mockFetch({ tag_name: 'v99.0.0', assets: [asset('changelog.md')] })
    const result = await checkForUpdate()
    expect(result.hasUpdate).toBe(true)
    expect(result.apkUrl).toBe(null)
    expect(result.hashUrl).toBe(null)
  })

  it('returns no update when the repository has no release yet (404)', async () => {
    mockFetch({ message: 'Not Found' }, 404)
    const result = await checkForUpdate()
    expect(result.hasUpdate).toBe(false)
    expect(result.latestVersion).toBe(__APP_VERSION__)
  })

  it('throws when the API responds with an error status', async () => {
    mockFetch(null, 500)
    await expect(checkForUpdate()).rejects.toThrow('GitHub API 500')
  })

  it('throws on network failure', async () => {
    globalThis.fetch = vi.fn(() => Promise.reject(new Error('Network error')))
    await expect(checkForUpdate()).rejects.toThrow('Network error')
  })
})

describe('fetchChecksum (web)', () => {
  let originalFetch
  beforeEach(() => { originalFetch = globalThis.fetch })
  afterEach(() => { globalThis.fetch = originalFetch })
  const serve = text => { globalThis.fetch = vi.fn(() => Promise.resolve({ ok: true, text: () => Promise.resolve(text) })) }

  it('reads the hash out of a sha256sum line', async () => {
    serve('EC2822' + 'a'.repeat(58) + '  openGym-1.4.0.apk\n')
    expect(await fetchChecksum('https://x/a.apk.sha256')).toBe('ec2822' + 'a'.repeat(58))
  })

  it('gives null for anything that is not a SHA-256, or no URL', async () => {
    serve('<html>not found</html>')
    expect(await fetchChecksum('https://x/a.apk.sha256')).toBe(null)
    expect(await fetchChecksum(null)).toBe(null)
  })
})

describe('semver comparison (via checkForUpdate behavior)', () => {
  let originalFetch
  beforeEach(() => { originalFetch = globalThis.fetch; resetUpdateCheck() })
  afterEach(() => { globalThis.fetch = originalFetch })

  function mockRelease(tag) {
    globalThis.fetch = vi.fn(() => Promise.resolve({
      ok: true, status: 200,
      json: () => Promise.resolve({ tag_name: tag, assets: [] }),
    }))
  }

  // Versions are derived from the running __APP_VERSION__ so the suite never breaks
  // when package.json bumps. bump(2, +1) raises the patch; bump(0, +1) raises the major.
  // Read without its build metadata, the way compareSemver reads it: a build that sets
  // APP_BUILD (#244) runs this suite as "1.3.8+<build>", and then it checks the installed side.
  const [MAJ, MIN, PATCH] = __APP_VERSION__.split('+')[0].split('.').map(Number)
  const bump = (idx, by) => {
    const parts = [MAJ, MIN, PATCH]
    parts[idx] += by
    return 'v' + parts.join('.')
  }

  it('detects a patch bump as an update', async () => {
    mockRelease(bump(2, 1))
    expect((await checkForUpdate()).hasUpdate).toBe(true)
  })

  it('detects a minor bump as an update', async () => {
    mockRelease(bump(1, 1))
    expect((await checkForUpdate()).hasUpdate).toBe(true)
  })

  it('detects a major bump as an update', async () => {
    mockRelease(bump(0, 1))
    expect((await checkForUpdate()).hasUpdate).toBe(true)
  })

  // A version may say which build it came from, as semver build metadata ("1.3.8+2026-09-18.2").
  // It takes no part in precedence, and splitting it on "." used to make the patch NaN — which
  // read as 0, so a tag carrying it compared as x.y.0 and a real update went unnoticed. Dropped
  // on both operands, so the same holds whichever side carries it; here it is the tag. The
  // installed side is __APP_VERSION__, a build-time define: run the suite with APP_BUILD set
  // and every case in this block reads it with metadata too.
  const BUILD = '+2026-09-18.2'
  const [MAJOR, MINOR, PATCH_N] = __APP_VERSION__.split('+')[0].split('.').map(Number)
  const tagged = (maj, min, patch) => 'v' + [maj, min, patch].join('.') + BUILD

  it('judges a tag that carries build metadata on its numbers alone', async () => {
    mockRelease(tagged(MAJOR, MINOR, PATCH_N + 1))
    expect((await checkForUpdate()).hasUpdate).toBe(true)

    resetUpdateCheck()
    mockRelease(tagged(MAJOR, MINOR, PATCH_N))
    const same = await checkForUpdate()
    expect(same.hasUpdate).toBe(false)                                   // the running release
    expect(same.latestVersion).toBe(__APP_VERSION__.split('+')[0] + BUILD)   // echoed as it came

    resetUpdateCheck()
    mockRelease(tagged(MAJOR, Math.max(0, MINOR - 1), 0))
    expect((await checkForUpdate()).hasUpdate).toBe(false)

    resetUpdateCheck()
    mockRelease(tagged(MAJOR + 1, 0, 0))
    expect((await checkForUpdate()).hasUpdate).toBe(true)
  })

  it('does not flag an older patch as an update', async () => {
    // One patch below current (current patch is always >= our test floor)
    mockRelease('v' + [MAJ, MIN, Math.max(0, PATCH - 1)].join('.'))
    // Only meaningful when we could actually go lower; when patch is 0 this equals current,
    // which correctly reports no update either way.
    expect((await checkForUpdate()).hasUpdate).toBe(false)
  })

  it('does not flag an older minor as an update', async () => {
    // A version guaranteed lower than any 1.x+ release: same major, minor 0, patch 0,
    // minus one on the minor when possible.
    mockRelease('v' + [MAJ, Math.max(0, MIN - 1), 0].join('.'))
    expect((await checkForUpdate()).hasUpdate).toBe(false)
  })
})

// v1.4.2: a release carries a Standard and an HD APK. GitHub lists assets by name, so for the
// names we publish the HD file would come first; each build must still find its own.
describe('pickApk: Standard and HD APKs', () => {
  const url = n => `https://github.com/DuarteSantos8/openGym/releases/download/v1.4.2/${n}`
  const a = n => ({ name: n, browser_download_url: url(n) })
  const RELEASE = ['openGym-1.4.2.apk', 'openGym-1.4.2.apk.sha256', 'openGym-HD-1.4.2.apk', 'openGym-HD-1.4.2.apk.sha256'].map(a)

  it('a test build without a variant is the Standard APK', () => {
    expect(APK_VARIANT).toBe('standard')
  })

  it('the Standard APK updates to the Standard APK and its own checksum', () => {
    const { apk, hash } = pickApk(RELEASE, 'standard')
    expect(apk.name).toBe('openGym-1.4.2.apk')
    expect(hash.name).toBe('openGym-1.4.2.apk.sha256')
  })

  it('the HD APK updates to the HD APK and its own checksum, whatever the order', () => {
    for (const list of [RELEASE, [...RELEASE].reverse()]) {
      const { apk, hash } = pickApk(list, 'hd')
      expect(apk.name).toBe('openGym-HD-1.4.2.apk')
      expect(hash.name).toBe('openGym-HD-1.4.2.apk.sha256')
    }
  })

  it('the Standard APK is never offered the HD one, even when it is listed first', () => {
    const { apk, hash } = pickApk([...RELEASE].reverse(), 'standard')
    expect(apk.name).toBe('openGym-1.4.2.apk')
    expect(hash.name).toBe('openGym-1.4.2.apk.sha256')
  })

  it('also knows a -hd suffix', () => {
    expect(pickApk(['openGym-1.5.0-hd.apk', 'openGym-1.5.0.apk'].map(a), 'hd').apk.name).toBe('openGym-1.5.0-hd.apk')
    expect(pickApk(['openGym-1.5.0-hd.apk', 'openGym-1.5.0.apk'].map(a), 'standard').apk.name).toBe('openGym-1.5.0.apk')
  })

  // #1359: the watch APK has the phone's applicationId and a higher versionCode, so a phone that
  // installed it lost the phone app. Listed first, it must still never be the phone's update.
  it('the Wear OS, Offline and F-Droid APKs are never a phone\'s update, whatever the order', () => {
    const others = ['openGym-Wear-1.4.6.apk', 'openGym-WearOS-watch-only-1.4.6.apk', 'openGym-Offline-1.4.6.apk', 'openGym-FDroid-1.4.6.apk']
    const list = [...others, 'openGym-1.4.6.apk', 'openGym-1.4.6.apk.sha256'].map(a)
    expect(pickApk(list, 'standard').apk.name).toBe('openGym-1.4.6.apk')
    expect(pickApk(others.map(a), 'standard').apk).toBe(null)
  })

  it('an HD build is not moved to Standard when a release has no HD APK', () => {
    const { apk, hash } = pickApk(['openGym-1.3.10.apk', 'openGym-1.3.10.apk.sha256'].map(a), 'hd')
    expect(apk).toBe(null)
    expect(hash).toBe(null)
  })

  it('names that only contain the letters hd are not HD', () => {
    expect(pickApk([a('openGym-shdw-1.4.2.apk')], 'standard').apk.name).toBe('openGym-shdw-1.4.2.apk')
  })

  it('a checksum that belongs to another APK is not used', () => {
    const { apk, hash } = pickApk(['openGym-HD-1.4.2.apk.sha256', 'openGym-1.4.2.apk'].map(a), 'standard')
    expect(apk.name).toBe('openGym-1.4.2.apk')
    expect(hash).toBe(null)
  })
})

describe('pickApk: Standard, Plus and HD', () => {
  const a = n => ({ name: n, browser_download_url: `https://github.com/DuarteSantos8/openGym/releases/download/v1.4.2/${n}` })
  const NAMES = ['openGym-1.4.2.apk', 'openGym-1.4.2.apk.sha256', 'openGym-HD-1.4.2.apk', 'openGym-HD-1.4.2.apk.sha256',
    'openGym-Plus-1.4.2.apk', 'openGym-Plus-1.4.2.apk.sha256']
  const sorted = [...NAMES].sort().map(a)  // GitHub lists assets by name

  it('names the three kinds', () => {
    expect(apkKind('openGym-1.4.2.apk')).toBe('standard')
    expect(apkKind('openGym-Plus-1.4.2.apk')).toBe('plus')
    expect(apkKind('openGym-HD-1.4.2.apk')).toBe('hd')
    expect(apkKind('openGym-1.5.0-plus.apk')).toBe('plus')
    expect(apkKind('openGym-surplus-1.4.2.apk')).toBe('standard')
  })

  it('each kind updates only to itself, with its own checksum, in any order', () => {
    for (const list of [sorted, [...sorted].reverse()]) {
      for (const [variant, name] of [['standard', 'openGym-1.4.2.apk'], ['plus', 'openGym-Plus-1.4.2.apk'], ['hd', 'openGym-HD-1.4.2.apk']]) {
        const { apk, hash } = pickApk(list, variant)
        expect(apk.name).toBe(name)
        expect(hash.name).toBe(`${name}.sha256`)
      }
    }
  })

  it('a phone from before v1.4.2 (first .apk, first .sha256 in name order) lands on Standard, checksum matching', () => {
    expect(sorted.find(x => /\.apk$/i.test(x.name)).name).toBe('openGym-1.4.2.apk')
    expect(sorted.find(x => /\.apk\.sha256$/i.test(x.name)).name).toBe('openGym-1.4.2.apk.sha256')
  })

  it('a Plus build is not moved to another kind when a release has no Plus APK', () => {
    expect(pickApk(['openGym-1.4.3.apk', 'openGym-HD-1.4.3.apk'].map(a), 'plus').apk).toBe(null)
  })
})

// On 2026-11-09 github.com's download link for a release's checksum answered 504
// every time, while the API's link to the same asset (assets[].url, asked for octet-stream) worked.
describe('the API asset link as a fallback', () => {
  const HEX = 'b'.repeat(64)
  const API = 'https://api.github.com/repos/o/r/releases/assets/'
  const ACCEPT = { Accept: 'application/octet-stream' }
  let originalFetch
  beforeEach(() => { originalFetch = globalThis.fetch; resetUpdateCheck() })
  afterEach(() => { globalThis.fetch = originalFetch })

  it('checkForUpdate also gives the APK\'s and the checksum\'s API links, null when missing', async () => {
    globalThis.fetch = vi.fn(async () => ({ ok: true, status: 200, json: async () => ({ tag_name: 'v99.0.0', assets: [
      { name: 'a.apk', browser_download_url: 'https://github.com/d/a.apk', url: API + '1' },
      { name: 'a.apk.sha256', browser_download_url: 'https://github.com/d/a.apk.sha256', url: API + '2' },
    ] }) }))
    const r = await checkForUpdate()
    expect(r).toMatchObject({ apkUrl: 'https://github.com/d/a.apk', hashUrl: 'https://github.com/d/a.apk.sha256', apkApiUrl: API + '1', hashApiUrl: API + '2' })
    resetUpdateCheck()
    globalThis.fetch = vi.fn(async () => ({ ok: true, status: 200, json: async () => ({ tag_name: 'v99.0.0', assets: [] }) }))
    expect(await checkForUpdate()).toMatchObject({ apkApiUrl: null, hashApiUrl: null })
  })

  it('a checksum from the browser link needs no API call', async () => {
    globalThis.fetch = vi.fn(async () => ({ ok: true, text: async () => HEX + '  a.apk\n' }))
    expect(await fetchChecksum('https://github.com/d/a.apk.sha256', API + '2')).toBe(HEX)
    expect(globalThis.fetch).toHaveBeenCalledTimes(1)
    expect(globalThis.fetch.mock.calls[0][0]).toBe('https://github.com/d/a.apk.sha256')
  })

  it('a 504 from the browser link: the API link, with the octet-stream Accept header', async () => {
    globalThis.fetch = vi.fn(async url => url.startsWith(API)
      ? { ok: true, status: 200, text: async () => HEX + '  a.apk\n' }
      : { ok: false, status: 504, text: async () => '<html>504</html>' })
    expect(await fetchChecksum('https://github.com/d/a.apk.sha256', API + '2')).toBe(HEX)
    expect(globalThis.fetch).toHaveBeenLastCalledWith(API + '2', { headers: ACCEPT })
  })

  it('both links failing gives null', async () => {
    globalThis.fetch = vi.fn(async () => ({ ok: false, status: 504, text: async () => '' }))
    expect(await fetchChecksum('https://github.com/d/a.apk.sha256', API + '2')).toBe(null)
    expect(globalThis.fetch).toHaveBeenCalledTimes(2)
  })
})

describe('the API asset link as a fallback on the phone', () => {
  const HEX = 'c'.repeat(64)
  const API = 'https://api.github.com/repos/o/r/releases/assets/'
  const ACCEPT = { Accept: 'application/octet-stream' }
  const m = {}
  let mod
  beforeEach(async () => {
    vi.resetModules()
    m.files = {}; m.calls = []
    m.downloadFile = vi.fn(async a => { m.calls.push('download ' + a.url); m.files[a.path] = 'x' })
    m.installApk = vi.fn(async () => { m.calls.push('install'); throw new Error('APK file not found') })
    vi.doMock('./mobile.js', () => ({ MOBILE: true }))
    vi.doMock('@capacitor/core', () => ({ registerPlugin: () => ({ installApk: a => m.installApk(a) }) }))
    vi.doMock('@capacitor/app', () => ({ App: { getState: async () => ({ isActive: true }), addListener: async () => ({ remove() {} }) } }))
    vi.doMock('@capacitor/filesystem', () => ({
      Directory: { Cache: 'CACHE' },
      Encoding: { UTF8: 'utf8' },
      Filesystem: {
        addListener: async () => ({ remove: async () => {} }),
        downloadFile: a => m.downloadFile(a),
        readFile: async a => ({ data: m.files[a.path] }),
      },
    }))
    mod = await import('./update.js')
  })
  afterEach(() => {
    for (const id of ['./mobile.js', '@capacitor/core', '@capacitor/app', '@capacitor/filesystem']) vi.doUnmock(id)
    vi.resetModules()
  })

  it('checksum: a rejected native download falls back to the API link with the Accept header', async () => {
    m.downloadFile = vi.fn(async a => {
      if (!a.url.startsWith(API)) throw new Error('HTTP 504')
      m.files[a.path] = HEX + '  a.apk\n'
    })
    expect(await mod.fetchChecksum('https://github.com/d/a.apk.sha256', API + '2')).toBe(HEX)
    expect(m.downloadFile).toHaveBeenLastCalledWith(expect.objectContaining({ url: API + '2', headers: ACCEPT }))
    const { netLog } = await import('./net-log.js')
    expect(netLog().entries.map(e => ({ ok: e.ok, pending: e.pending, error: e.error }))).toEqual([
      { ok: false, pending: false, error: 'HTTP 504' },
      { ok: true, pending: false, error: null },
    ])
  })

  it('checksum: an error page written to the file falls back to the API link', async () => {
    m.downloadFile = vi.fn(async a => { m.files[a.path] = a.url.startsWith(API) ? HEX : '<html>504 Gateway Time-out</html>' })
    expect(await mod.fetchChecksum('https://github.com/d/a.apk.sha256', API + '2')).toBe(HEX)
    expect(m.downloadFile).toHaveBeenCalledTimes(2)
    expect(m.downloadFile.mock.calls[0][0].headers).toBeUndefined()
  })

  it('checksum: both links failing gives null', async () => {
    m.downloadFile = vi.fn(async a => { m.files[a.path] = '<html>504</html>' })
    expect(await mod.fetchChecksum('https://github.com/d/a.apk.sha256', API + '2')).toBe(null)
  })

  it('APK: a rejected download from github.com comes down from the API link instead', async () => {
    m.downloadFile = vi.fn(async a => {
      m.calls.push('download ' + a.url)
      if (!a.url.startsWith(API)) throw new Error('HTTP 504')
    })
    let n = 0
    m.installApk = vi.fn(async () => { m.calls.push('install'); if (n++ === 0) throw new Error('APK file not found') })
    await mod.downloadAndInstall('https://github.com/d/a.apk', HEX, null, API + '1')
    expect(m.calls).toEqual(['install', 'download https://github.com/d/a.apk', 'download ' + API + '1', 'install'])
    expect(m.downloadFile).toHaveBeenLastCalledWith(expect.objectContaining({ url: API + '1', headers: ACCEPT, path: 'opengym-update.apk' }))
    const { netLog } = await import('./net-log.js')
    expect(netLog().entries.map(e => ({ ok: e.ok, pending: e.pending, error: e.error }))).toEqual([
      { ok: false, pending: false, error: 'HTTP 504' },
      { ok: true, pending: false, error: null },
    ])
  })

  it('APK: a file the Install plugin refuses is downloaded once from the API link and installed again', async () => {
    let n = 0
    m.installApk = vi.fn(async () => { m.calls.push('install'); if (n++ < 2) throw new Error('SHA-256 mismatch') })
    await mod.downloadAndInstall('https://github.com/d/a.apk', HEX, null, API + '1')
    expect(m.calls).toEqual(['install', 'download https://github.com/d/a.apk', 'install', 'download ' + API + '1', 'install'])
    expect(m.installApk).toHaveBeenLastCalledWith({ fileName: 'opengym-update.apk', sha256: HEX })
  })

  it('APK: the API copy refused too reaches the caller, and there is no third download', async () => {
    m.installApk = vi.fn(async () => { m.calls.push('install'); throw new Error('SHA-256 mismatch') })
    await expect(mod.downloadAndInstall('https://github.com/d/a.apk', HEX, null, API + '1')).rejects.toThrow('SHA-256 mismatch')
    expect(m.downloadFile).toHaveBeenCalledTimes(2)
  })

  it('APK: still never without a checksum', async () => {
    await expect(mod.downloadAndInstall('https://github.com/d/a.apk', null, null, API + '1')).rejects.toThrow(/checksum/)
    expect(m.downloadFile).not.toHaveBeenCalled()
  })
})

// v1.4.5 shipped its APKs with only the combined SHA256SUMS and no per-APK .sha256 files, and
// every older app answered "Checksum not available, so not installing" — the update was stuck.
// The updater now reads its own APK's line out of the combined file instead.
describe('the combined SHA256SUMS file (v1.4.5)', () => {
  const HEX_A = 'a'.repeat(64), HEX_B = 'b'.repeat(64)
  const SUMS = `${HEX_A}  openGym-1.4.5.apk\n${HEX_B}  openGym-HD-1.4.5.apk\n`
  let originalFetch
  beforeEach(() => { originalFetch = globalThis.fetch; resetUpdateCheck() })
  afterEach(() => { globalThis.fetch = originalFetch })

  it('pickApk takes SHA256SUMS as the fallback, only when the per-APK .sha256 is missing', () => {
    const a = n => ({ name: n, browser_download_url: 'https://x/' + n })
    const { apk, hash, sums } = pickApk([a('openGym-1.4.5.apk'), a('SHA256SUMS')], 'standard')
    expect(apk.name).toBe('openGym-1.4.5.apk')
    expect(hash).toBe(null)
    expect(sums.name).toBe('SHA256SUMS')
    // A per-APK .sha256 always wins, and with no APK there is nothing to check against
    expect(pickApk([a('openGym-1.4.5.apk'), a('openGym-1.4.5.apk.sha256'), a('SHA256SUMS')], 'standard').sums).toBe(null)
    expect(pickApk([a('SHA256SUMS')], 'standard').sums).toBe(null)
  })

  it('checkForUpdate gives the APK name and the combined file\'s links', async () => {
    globalThis.fetch = vi.fn(async () => ({ ok: true, status: 200, json: async () => ({ tag_name: 'v99.0.0', assets: [
      { name: 'openGym-99.0.0.apk', browser_download_url: 'https://github.com/d/openGym-99.0.0.apk', url: 'https://api.github.com/a/1' },
      { name: 'SHA256SUMS', browser_download_url: 'https://github.com/d/SHA256SUMS', url: 'https://api.github.com/a/2' },
    ] }) }))
    const r = await checkForUpdate()
    expect(r).toMatchObject({ hashUrl: null, apkName: 'openGym-99.0.0.apk', sumsUrl: 'https://github.com/d/SHA256SUMS', sumsApiUrl: 'https://api.github.com/a/2' })
  })

  it('fetchChecksum picks its own APK\'s line out of the combined file', async () => {
    globalThis.fetch = vi.fn(async () => ({ ok: true, text: async () => SUMS }))
    expect(await fetchChecksum(null, null, 'https://x/SHA256SUMS', null, 'openGym-HD-1.4.5.apk')).toBe(HEX_B)
    expect(await fetchChecksum(null, null, 'https://x/SHA256SUMS', null, 'openGym-1.4.5.apk')).toBe(HEX_A)
  })

  it('a per-APK .sha256, when present, wins and the combined file is never fetched', async () => {
    globalThis.fetch = vi.fn(async () => ({ ok: true, text: async () => HEX_A + '  openGym-1.4.5.apk\n' }))
    expect(await fetchChecksum('https://x/openGym-1.4.5.apk.sha256', null, 'https://x/SHA256SUMS', null, 'openGym-1.4.5.apk')).toBe(HEX_A)
    expect(globalThis.fetch).toHaveBeenCalledTimes(1)
  })

  it('binary-mode markers and uppercase hashes parse too', async () => {
    globalThis.fetch = vi.fn(async () => ({ ok: true, text: async () => HEX_B.toUpperCase() + ' *openGym-1.4.5.apk\n' }))
    expect(await fetchChecksum(null, null, 'https://x/SHA256SUMS', null, 'openGym-1.4.5.apk')).toBe(HEX_B)
  })

  it('a line for another APK is not taken, and without any link there is no hash', async () => {
    globalThis.fetch = vi.fn(async () => ({ ok: true, text: async () => SUMS }))
    expect(await fetchChecksum(null, null, 'https://x/SHA256SUMS', null, 'openGym-Plus-1.4.5.apk')).toBe(null)
    expect(await fetchChecksum(null, null, null, null, 'openGym-1.4.5.apk')).toBe(null)
  })

  it('an error page from the browser link does not hide the API link\'s real file', async () => {
    const API = 'https://api.github.com/repos/o/r/releases/assets/9'
    globalThis.fetch = vi.fn(async url => url === API
      ? { ok: true, text: async () => SUMS }
      : { ok: true, text: async () => '<html>504 Gateway Time-out</html>' })
    expect(await fetchChecksum(null, null, 'https://x/SHA256SUMS', API, 'openGym-HD-1.4.5.apk')).toBe(HEX_B)
    expect(globalThis.fetch).toHaveBeenCalledTimes(2)
    expect(globalThis.fetch).toHaveBeenLastCalledWith(API, { headers: { Accept: 'application/octet-stream' } })
  })

  it('on the phone the combined file comes down natively and gives the APK\'s line', async () => {
    vi.resetModules()
    const files = {}
    vi.doMock('./mobile.js', () => ({ MOBILE: true }))
    vi.doMock('@capacitor/filesystem', () => ({
      Directory: { Cache: 'CACHE' },
      Encoding: { UTF8: 'utf8' },
      Filesystem: {
        downloadFile: async a => { files[a.path] = SUMS },
        readFile: async a => ({ data: files[a.path] }),
      },
    }))
    try {
      const mod = await import('./update.js')
      expect(await mod.fetchChecksum(null, null, 'https://x/SHA256SUMS', null, 'openGym-1.4.5.apk')).toBe(HEX_A)
    } finally {
      vi.doUnmock('./mobile.js'); vi.doUnmock('@capacitor/filesystem')
      vi.resetModules()
    }
  })

  it('on the phone an error page written to the file falls through to the API link', async () => {
    vi.resetModules()
    const API = 'https://api.github.com/repos/o/r/releases/assets/9'
    const files = {}
    vi.doMock('./mobile.js', () => ({ MOBILE: true }))
    vi.doMock('@capacitor/filesystem', () => ({
      Directory: { Cache: 'CACHE' },
      Encoding: { UTF8: 'utf8' },
      Filesystem: {
        downloadFile: async a => { files[a.path] = a.url === API ? SUMS : '<html>504 Gateway Time-out</html>' },
        readFile: async a => ({ data: files[a.path] }),
      },
    }))
    try {
      const mod = await import('./update.js')
      expect(await mod.fetchChecksum(null, null, 'https://x/SHA256SUMS', API, 'openGym-1.4.5.apk')).toBe(HEX_A)
    } finally {
      vi.doUnmock('./mobile.js'); vi.doUnmock('@capacitor/filesystem')
      vi.resetModules()
    }
  })
})
