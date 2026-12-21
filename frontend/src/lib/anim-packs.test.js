// @vitest-environment happy-dom
import { beforeEach, describe, expect, it, vi } from 'vitest'

/* The animation packs on this device (lib/anim-packs.js): the per-device choice, the bridge to
   the native AnimationPacks plugin and the download a choice or a figure starts. The plugin is a
   stand-in shaped like Capacitor's: a Proxy whose `then` is a native call that never answers (#42). */
const mocks = vi.hoisted(() => ({ MOBILE: true, available: true, ready: new Set(), calls: [], listeners: {}, downloadFails: null, downloadHook: null, base: false, info: {}, testflight: false }))
vi.mock('./mobile.js', () => ({ get MOBILE() { return mocks.MOBILE } }))
vi.mock('@capacitor/core', () => {
  const impl = {
    available: async () => ({ available: mocks.available, testflight: mocks.testflight, ...(mocks.offered ? { packs: mocks.offered } : {}) }),
    status: async ({ packId }) => (mocks.ready.has(packId) ? { state: 'ready', bytes: 5 * 1024 * 1024, ...(mocks.base ? { base: 'opengym-pack://' + packId } : {}) } : { state: 'none' }),
    info: async ({ packId }) => mocks.info[packId] || {},
    diagnose: async ({ packId, probe }) => ({ local: mocks.ready.has(packId), probe: packId + '/' + probe + '.webp', base: 'opengym-pack://' + packId }),
    localPath: async ({ packId }) => ({ path: '/var/packs/' + packId }),
    download: async ({ packId, wifiOnly, probe }) => {
      mocks.calls.push(['download', packId, wifiOnly, probe])
      if (mocks.downloadHook) await mocks.downloadHook(packId)
      mocks.listeners.progress?.({ packId, fraction: 0.5 })
      if (mocks.downloadFails) throw Object.assign(new Error(mocks.downloadFails), { code: mocks.downloadFails })
      mocks.ready.add(packId)
    },
    remove: async ({ packId }) => { mocks.calls.push(['remove', packId]); mocks.ready.delete(packId) },
    network: async () => { if (!mocks.network) throw Object.assign(new Error('not implemented'), { code: 'UNIMPLEMENTED' }); return mocks.network },
    addListener: (ev, fn) => { mocks.listeners[ev] = fn; return { remove() {} } },
  }
  return {
    registerPlugin: name => {
      expect(name).toBe('AnimationPacks')
      return new Proxy({}, { get: (_, k) => impl[k] || (() => new Promise(() => {})) })
    },
    Capacitor: { convertFileSrc: p => 'capacitor://localhost/_capacitor_file_' + p },
  }
})

import * as packs from './anim-packs.js'

const phone = { shortSide: 390 }
beforeEach(() => {
  localStorage.clear()
  mocks.MOBILE = true; mocks.available = true; mocks.ready = new Set(); mocks.calls = []; mocks.listeners = {}; mocks.downloadFails = null; mocks.downloadHook = null; mocks.base = false; mocks.info = {}; mocks.testflight = false; mocks.offered = null
  packs._resetAnimPacks()
})

describe('the choice is this device’s', () => {
  it('defaults to auto over Wi-Fi only, and is kept in localStorage, nowhere else', () => {
    expect(packs.readPrefs()).toEqual({ choice: 'auto', wifiOnly: true, offer: null })
    packs.writePrefs({ choice: 720, wifiOnly: false })
    expect(JSON.parse(localStorage.getItem(packs.PREFS_KEY))).toEqual({ choice: 720, wifiOnly: false, offer: null })
    expect(packs.readPrefs()).toEqual({ choice: 720, wifiOnly: false, offer: null })
  })
  it('reads junk as the defaults', () => {
    localStorage.setItem(packs.PREFS_KEY, '{nope')
    expect(packs.readPrefs()).toEqual({ choice: 'auto', wifiOnly: true, offer: null })
    localStorage.setItem(packs.PREFS_KEY, JSON.stringify({ choice: 'ultra', wifiOnly: 'yes' }))
    expect(packs.readPrefs()).toEqual({ choice: 'auto', wifiOnly: true, offer: null })
  })
})

describe('the native side', () => {
  it('reads what is installed, with the folder each pack’s files are served from', async () => {
    mocks.ready.add('anim-360-male')
    await packs.refresh()
    const s = packs.getState()
    expect(s.available).toBe(true)
    expect(packs.installedBases(s)).toEqual({ 'anim-360-male': 'capacitor://localhost/_capacitor_file_/var/packs/anim-360-male' })
    expect(s.packs['anim-360-male'].bytes).toBe(5 * 1024 * 1024)
    expect(s.packs['anim-720-female'].state).toBe('none')
  })
  it('unavailable (older iOS, Android, the sideloaded APK): no packs, nothing asked for', async () => {
    mocks.available = false
    await packs.refresh()
    expect(packs.getState().available).toBe(false)
    expect(packs.ensureWanted('male', phone)).toBeNull()
    expect(mocks.calls).toEqual([])
  })
  it('the web build registers nothing', async () => {
    mocks.MOBILE = false
    await packs.refresh()
    expect(packs.getState()).toMatchObject({ available: false, checked: true })
  })
})

describe('downloads', () => {
  it('auto on a phone waits for consent, then fetches the 360 pack over Wi-Fi only with a probe the pack holds', async () => {
    await packs.refresh()
    expect(packs.ensureWanted('female', phone)).toBeNull()
    expect(mocks.calls).toEqual([])
    packs.writePrefs({ offer: 'accepted' })
    expect(await packs.ensureWanted('female', phone)).toBe('ready')
    expect(mocks.calls).toEqual([['download', 'anim-360-female', true, '2476']])
    expect(packs.getState().packs['anim-360-female']).toMatchObject({ state: 'ready', progress: 1 })
  })
  it('switching figure fetches the other figure’s pack and removes the old one once ready', async () => {
    mocks.ready.add('anim-720-male')
    packs.writePrefs({ choice: 720 })
    await packs.refresh()
    expect(packs.ensureWanted('male', phone)).toBeNull()
    await packs.ensureWanted('female', phone)
    expect(mocks.calls).toEqual([
      ['download', 'anim-720-female', true, '2476'],
      ['remove', 'anim-720-male'],
    ])
    expect(packs.getState().packs['anim-720-male'].state).toBe('none')
    expect(packs.getState().packs['anim-720-female'].state).toBe('ready')
  })
  it('switching to still only or built in removes downloaded packs', async () => {
    for (const choice of ['still', 'builtin']) {
      mocks.calls = []
      mocks.ready.clear()
      mocks.ready.add('anim-360-male')
      packs.writePrefs({ choice: 'auto' })
      await packs.refresh()
      packs.writePrefs({ choice })
      expect(packs.ensureWanted('male', phone)).toBeNull()
      await new Promise(r => setTimeout(r, 0))
      expect(mocks.calls).toEqual([['remove', 'anim-360-male']])
      expect(packs.installedBases()).toEqual({})
    }
  })
  it('a failed or needs-wifi download keeps the previously installed pack', async () => {
    mocks.ready.add('anim-360-male')
    packs.writePrefs({ choice: 720 })
    await packs.refresh()
    for (const reason of ['needs-wifi', 'boom']) {
      mocks.downloadFails = reason
      expect(await packs.download('anim-720-male')).toBe(reason === 'needs-wifi' ? 'needs-wifi' : 'failed')
      expect(mocks.calls.filter(c => c[0] === 'remove')).toEqual([])
      expect(packs.getState().packs['anim-360-male'].state).toBe('ready')
    }
  })
  it('a stale download finishing after a newer pack keeps the newer pack and removes itself', async () => {
    let releaseStale
    mocks.downloadHook = packId => packId === 'anim-720-male' ? new Promise(r => { releaseStale = r }) : null
    await packs.refresh()
    packs.writePrefs({ choice: 720, offer: 'accepted' })
    const stale = packs.ensureWanted('male', phone)
    packs.writePrefs({ choice: 360 })
    expect(await packs.ensureWanted('male', phone)).toBe('ready')
    releaseStale()
    expect(await stale).toBe('cancelled')
    expect(packs.getState().packs['anim-360-male'].state).toBe('ready')
    expect(packs.getState().packs['anim-720-male'].state).toBe('none')
    expect(mocks.calls.filter(c => c[0] === 'remove')).toEqual([['remove', 'anim-720-male']])
  })
  it('still only and built in download nothing', async () => {
    await packs.refresh()
    for (const choice of ['still', 'builtin']) {
      packs.writePrefs({ choice })
      expect(packs.ensureWanted('male', phone)).toBeNull()
    }
    expect(mocks.calls).toEqual([])
  })
  it('no Wi-Fi: waits for it, and a later try goes ahead', async () => {
    await packs.refresh()
    mocks.downloadFails = 'needs-wifi'
    expect(await packs.download('anim-480-male')).toBe('needs-wifi')
    expect(packs.getState().packs['anim-480-male'].state).toBe('needs-wifi')
    mocks.downloadFails = null
    expect(await packs.download('anim-480-male')).toBe('ready')
  })
  it('a failure is said, and nothing counts as installed', async () => {
    await packs.refresh()
    mocks.downloadFails = 'boom'
    expect(await packs.download('anim-480-male')).toBe('failed')
    expect(packs.installedBases()).toEqual({})
  })
  it('removing a pack takes it off the list', async () => {
    mocks.ready.add('anim-1080-male')
    await packs.refresh()
    expect(await packs.remove('anim-1080-male')).toBe(true)
    expect(packs.installedBases()).toEqual({})
    expect(mocks.calls).toEqual([['remove', 'anim-1080-male']])
  })
})

// Build 30: a pack Background Assets had downloaded read as "0.1 MB" and showed nothing, because
// the page was pointed at a file path. Now the native side names the base to read it from.
describe('reading a pack from where the app serves it', () => {
  it('takes the base the native side gives (opengym-pack://<packId>), never a converted path', async () => {
    mocks.base = true
    mocks.ready.add('anim-480-female')
    await packs.refresh()
    expect(packs.getState().packs['anim-480-female']).toMatchObject({ state: 'ready', base: 'opengym-pack://anim-480-female' })
    expect(packs.installedBases()).toEqual({ 'anim-480-female': 'opengym-pack://anim-480-female' })
  })
  it('knows what a download costs: Apple’s figure first, else the known one for 480', async () => {
    mocks.info = { 'anim-720-male': { downloadSize: 1234567890 } }
    await packs.refresh()
    await new Promise(r => setTimeout(r, 0))
    expect(packs.downloadBytes('anim-720-male')).toBe(1234567890)
    expect(packs.downloadBytes('anim-480-male')).toBeCloseTo(749.5 * 1024 * 1024)
    expect(packs.downloadBytes('anim-240-female')).toBeNull()
  })
  it('says whether this is a TestFlight build, for the details row', async () => {
    mocks.testflight = true
    await packs.refresh()
    expect(packs.getState().testflight).toBe(true)
  })
  it('diagnose: what the native side knows and whether the sample drawing loads', async () => {
    mocks.base = true
    mocks.ready.add('anim-480-male')
    await packs.refresh()
    const tried = []
    const d = await packs.diagnose('anim-480-male', async src => { tried.push(src); return 'ok 480×480' })
    expect(d.native).toMatchObject({ local: true, base: 'opengym-pack://anim-480-male' })
    expect(tried).toEqual(['opengym-pack://anim-480-male/' + packs.probeFor('anim-480-male') + '.webp'])
    expect(d.image).toBe('ok 480×480')
  })
})

// Android's Play build names the packs it has: only those are offered, sized by the store, and
// Auto takes the sharpest one it has below what it wants.
describe('a build that names its packs', () => {
  it('offers only those, and Auto settles for the sharpest smaller one', async () => {
    mocks.offered = ['anim-240-male', 'anim-240-female', 'anim-480-male', 'anim-480-female']
    await packs.refresh()
    const s = packs.getState()
    expect(s.offered).toEqual(mocks.offered)
    expect(packs.offeredQualities('male')).toEqual([240, 480])
    expect(packs.targetPack('auto', 'male', { shortSide: 390 })).toBe('anim-240-male')
    expect(packs.targetPack('auto', 'male', { shortSide: 800 })).toBe('anim-480-male')
    expect(packs.targetPack(1080, 'female', {})).toBe('anim-480-female')
    expect(packs.downloadBytes('anim-480-male')).toBeNull()
    // Google Play asks first: nothing downloads until the offer (or Settings) got a yes.
    expect(packs.ensureWanted('male', { shortSide: 390 })).toBeNull()
    packs.writePrefs({ offer: 'accepted' })
    packs.ensureWanted('male', { shortSide: 390 })
    await new Promise(r => setTimeout(r, 0))
    expect(mocks.calls.find(c => c[0] === 'download')?.[1]).toBe('anim-240-male')
  })
  it('none it has under the wanted size: the built-in files, nothing downloaded', async () => {
    mocks.offered = ['anim-720-male']
    await packs.refresh()
    expect(packs.targetPack('auto', 'male', { shortSide: 390 })).toBeNull()
    expect(packs.ensureWanted('male', { shortSide: 390 })).toBeNull()
  })
})

// 1.4.5: on Google Play the app offers the download once instead of starting it, at the first
// start on Wi-Fi with room to spare; Later is an answer that sticks.
describe('the one-time offer (Google Play)', () => {
  const wifi = { unmetered: true, freeBytes: 8 * 1024 ** 3 }
  beforeEach(async () => {
    mocks.offered = ['anim-240-male', 'anim-240-female', 'anim-360-male', 'anim-360-female']
    mocks.info = { 'anim-360-male': { downloadSize: 400 * 1024 * 1024 } }
    await packs.refresh()
    await new Promise(r => setTimeout(r, 0))
  })
  it('offers the pack Auto picks for this screen, on Wi-Fi only', () => {
    expect(packs.offerFor('male', wifi, phone)).toBe('anim-360-male')
    expect(packs.offerFor('male', { unmetered: false, freeBytes: wifi.freeBytes }, phone)).toBeNull()
    expect(packs.offerFor('male', null, phone)).toBeNull()
  })
  it('not when the phone is short on room, nor once asked, nor on Still or Built in', () => {
    expect(packs.offerFor('male', { unmetered: true, freeBytes: 600 * 1024 * 1024 }, phone)).toBeNull()
    packs.writePrefs({ offer: 'later' })
    expect(packs.offerFor('male', wifi, phone)).toBeNull()
    packs.writePrefs({ offer: null, choice: 'still' })
    expect(packs.offerFor('male', wifi, phone)).toBeNull()
  })
  it('never on a build without packs (sideload, F-Droid), and asks on iOS too', async () => {
    mocks.available = false
    packs._resetAnimPacks()
    await packs.refresh()
    expect(packs.needsConsent()).toBe(false)
    expect(packs.offerFor('male', wifi, phone)).toBeNull()
    mocks.available = true; mocks.offered = null
    packs._resetAnimPacks()
    await packs.refresh()
    expect(packs.needsConsent()).toBe(true)
    expect(packs.offerFor('male', wifi, phone)).toBe('anim-360-male')
  })
  it('keeps a phone that already has a pack in step without asking', async () => {
    mocks.ready.add('anim-240-male')
    await packs.refresh()
    packs.ensureWanted('female', phone)
    await new Promise(r => setTimeout(r, 0))
    expect(mocks.calls.find(c => c[0] === 'download')?.[1]).toBe('anim-360-female')
  })
  it('reads the network from the phone, and offers nothing when it cannot say', async () => {
    expect(await packs.networkInfo()).toBeNull()   // an older native side without network()
    mocks.network = { unmetered: true, freeBytes: 123 }
    expect(await packs.networkInfo()).toEqual({ unmetered: true, freeBytes: 123 })
    mocks.network = null
  })
})
