// @vitest-environment happy-dom
import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => {
  const state = {
    file: null,
    writes: [],
    mobile: true,
    android: true,
    order: [],
    plugin: null,
    handlers: {},
    appHandlers: [],
    readFile: null,
    writeFile: null,
    onIsAndroid: null,
  }
  return state
})

vi.mock('./mobile.js', () => ({
  get MOBILE() { return h.mobile },
  isAndroid: async () => {
    if (h.onIsAndroid) await h.onIsAndroid()
    return h.android
  },
  readJsonFile: async name => (h.readFile ? h.readFile(name) : h.file),
  writeJsonFile: async (name, data) => {
    if (h.writeFile) return h.writeFile(name, data)
    h.writes.push({ name, data: JSON.parse(JSON.stringify(data)) })
    h.file = JSON.parse(JSON.stringify(data))
  },
}))
vi.mock('@capacitor/core', () => ({
  registerPlugin: (...args) => { h.order.push(['register', args[0]]); return h.plugin },
}))
vi.mock('@capacitor/app', () => ({
  App: {
    addListener: (event, cb) => {
      h.order.push(['appListener', event])
      h.appHandlers.push({ event, cb })
      return Promise.resolve({ remove: () => {} })
    },
  },
}))

const deferred = () => {
  let resolve, reject
  const promise = new Promise((res, rej) => { resolve = res; reject = rej })
  return { promise, resolve, reject }
}
const flush = async () => { for (let i = 0; i < 40; i++) await Promise.resolve() }
const waitUntil = async cond => { for (let i = 0; i < 100 && !cond(); i++) await Promise.resolve(); expect(cond()).toBe(true) }

const makePlugin = () => {
  h.handlers = {}
  const p = {
    addListener: vi.fn((event, cb) => {
      h.handlers[event] = cb
      return Promise.resolve({ remove: () => {} })
    }),
    checkPermissions: vi.fn(async () => ({ microphone: 'granted' })),
    requestPermissions: vi.fn(async () => ({ microphone: 'granted' })),
    status: vi.fn(async () => ({ available: true, onDeviceAvailable: true, sdkInt: 34 })),
    start: vi.fn(async () => ({ mode: 'on-device' })),
    stop: vi.fn(async () => ({ ok: true })),
  }
  return p
}

let voice
beforeEach(async () => {
  vi.resetModules()
  h.file = null
  h.writes = []
  h.mobile = true
  h.android = true
  h.order = []
  h.appHandlers = []
  h.readFile = null
  h.writeFile = null
  h.onIsAndroid = null
  h.plugin = makePlugin()
  // instrument call order for the permission/status/start steps
  for (const name of ['checkPermissions', 'requestPermissions', 'status', 'start', 'stop']) {
    const orig = h.plugin[name]
    h.plugin[name] = vi.fn((...args) => { h.order.push([name, ...args]); return orig(...args) })
  }
  localStorage.clear()
  voice = await import('./voice-control.js')
  voice._resetVoice()
})
afterEach(() => {
  voice._resetVoice()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

const allowPrefs = async () => {
  h.file = { enabled: true, onlineConsent: false }
  await voice.loadVoicePrefs()
}
const emitState = patch => h.handlers.state({ listening: false, starting: false, restarting: false, mode: 'on-device', code: null, ...patch })
const emitResult = patch => h.handlers.result({ transcript: 'start', alternatives: ['start'], ...patch })

describe('voice device preferences', () => {
  it('defaults to off with no online consent when the file is missing or malformed', async () => {
    expect(await voice.loadVoicePrefs()).toEqual({ enabled: false, onlineConsent: false })
    voice._resetVoice()
    h.file = { enabled: 'yes', onlineConsent: 1, extra: 'x' }
    expect(await voice.loadVoicePrefs()).toEqual({ enabled: false, onlineConsent: false })
    voice._resetVoice()
    h.file = ['not', 'an', 'object']
    expect(await voice.loadVoicePrefs()).toEqual({ enabled: false, onlineConsent: false })
    expect(voice.getVoiceState().listening).toBe(false)
  })

  it('reads lazily once and the reset seam clears the cache', async () => {
    h.file = { enabled: true, onlineConsent: false }
    const readFile = vi.fn(async () => h.file)
    h.readFile = readFile
    await voice.loadVoicePrefs()
    await voice.loadVoicePrefs()
    expect(readFile).toHaveBeenCalledTimes(1)
    expect(readFile).toHaveBeenCalledWith('opengym-voice.json')
    voice._resetVoice()
    await voice.loadVoicePrefs()
    expect(readFile).toHaveBeenCalledTimes(2)
  })

  it('writes only enabled/onlineConsent to opengym-voice.json on explicit user actions, never localStorage or S', async () => {
    const setItem = vi.spyOn(Storage.prototype, 'setItem')
    await allowPrefs()
    await voice.setVoiceEnabled(false)
    expect(h.writes).toEqual([{ name: 'opengym-voice.json', data: { enabled: false, onlineConsent: false } }])
    h.writes.length = 0
    await voice.setVoiceEnabled(true)
    expect(h.writes).toEqual([{ name: 'opengym-voice.json', data: { enabled: true, onlineConsent: false } }])
    h.writes.length = 0
    await voice.setOnlineConsent(true)
    expect(h.writes).toEqual([{ name: 'opengym-voice.json', data: { enabled: true, onlineConsent: true } }])
    expect(Object.keys(h.writes[0].data).sort()).toEqual(['enabled', 'onlineConsent'])
    expect(setItem).not.toHaveBeenCalled()
  })

  it('declining consent writes nothing', async () => {
    await allowPrefs()
    await voice.setOnlineConsent(false)
    expect(h.writes).toEqual([])
  })

  it('notifies enabled-change subscribers and stops listening when switched off', async () => {
    await allowPrefs()
    const seen = []
    const off = voice.subscribeVoiceEnabled(v => seen.push(v))
    const order = []
    h.plugin.stop = vi.fn(async () => { order.push('stop'); return { ok: true } })
    h.plugin.start = vi.fn(async () => ({ mode: 'on-device' }))
    await voice.startListening({})
    emitState({ listening: true })
    expect(voice.getVoiceState().listening).toBe(true)
    await voice.setVoiceEnabled(false)
    expect(order).toEqual(['stop'])
    expect(voice.getVoiceState().enabled).toBe(false)
    expect(voice.getVoiceState().listening).toBe(false)
    expect(seen.at(-1)).toBe(false)
    off()
  })
})

describe('voice start flow', () => {
  it('does not register the plugin, check permission or start at load or toggle-on', async () => {
    await allowPrefs()
    await voice.setVoiceEnabled(true)
    expect(h.plugin.checkPermissions).not.toHaveBeenCalled()
    expect(h.plugin.requestPermissions).not.toHaveBeenCalled()
    expect(h.plugin.start).not.toHaveBeenCalled()
    expect(h.order.filter(([k]) => k !== 'appListener')).toEqual([])
  })

  it('is inert off Android, in the web build, or when voice is off', async () => {
    h.mobile = false
    expect(await voice.startListening({})).toEqual({ ok: false, code: 'disabled' })
    h.mobile = true
    h.android = false
    expect(await voice.startListening({})).toEqual({ ok: false, code: 'disabled' })
    h.android = true
    h.file = { enabled: false, onlineConsent: false }
    voice._resetVoice()
    expect(await voice.startListening({})).toEqual({ ok: false, code: 'disabled' })
    expect(h.plugin.start).not.toHaveBeenCalled()
  })

  it('checks permission then requests only when needed, on the first mic tap', async () => {
    await allowPrefs()
    h.plugin.checkPermissions = vi.fn(async () => { h.order.push(['checkPermissions']); return { microphone: 'prompt' } })
    h.plugin.requestPermissions = vi.fn(async () => { h.order.push(['requestPermissions']); return { microphone: 'granted' } })
    h.plugin.status = vi.fn(async () => { h.order.push(['status']); return { available: true, onDeviceAvailable: true, sdkInt: 34 } })
    h.plugin.start = vi.fn(async args => { h.order.push(['start', args]); return { mode: 'on-device' } })
    const res = await voice.startListening({})
    expect(res).toEqual({ ok: true, mode: 'on-device' })
    expect(h.order.filter(([k]) => ['checkPermissions', 'requestPermissions', 'status', 'start'].includes(k))).toEqual([
      ['checkPermissions'], ['requestPermissions'], ['status'], ['start', { allowOnline: false }],
    ])
  })

  it('wraps the Capacitor plugin proxy so its never-settling then cannot hang the start flow', async () => {
    await allowPrefs()
    const seen = []
    const api = {
      addListener: (event, cb) => { h.handlers[event] = cb; return Promise.resolve({ remove: () => {} }) },
      checkPermissions: async () => { seen.push('checkPermissions'); return { microphone: 'granted' } },
      requestPermissions: async () => ({ microphone: 'granted' }),
      status: async () => { seen.push('status'); return { available: true, onDeviceAvailable: true, sdkInt: 34 } },
      start: async () => { seen.push('start'); return { mode: 'on-device' } },
      stop: async () => ({ ok: true }),
    }
    // Capacitor's plugin proxy answers every property, `then` included, so awaiting it directly
    // never settles. This Proxy mirrors that trap (a `then` that never calls back).
    h.plugin = new Proxy(api, {
      get(target, prop) {
        if (prop === 'then') return () => {}
        if (prop in target) return target[prop]
        if (typeof prop === 'string') return () => Promise.resolve()
        return undefined
      },
    })
    const result = await Promise.race([
      voice.startListening({}),
      new Promise((_, reject) => setTimeout(() => reject(new Error('startListening hung on the plugin proxy')), 500)),
    ])
    expect(result).toEqual({ ok: true, mode: 'on-device' })
    expect(seen).toEqual(['checkPermissions', 'status', 'start'])
  })

  it('reports a missing recognizer without showing the online notice or calling start', async () => {
    await allowPrefs()
    h.plugin.status = vi.fn(async () => ({ available: false, onDeviceAvailable: false, sdkInt: 30 }))
    const ask = vi.fn(async () => true)
    const res = await voice.startListening({ askOnlineConsent: ask })
    expect(res.code).toBe('unavailable')
    expect(ask).not.toHaveBeenCalled()
    expect(h.plugin.start).not.toHaveBeenCalled()
    expect(voice.getVoiceState().error).toMatchObject({ code: 'unavailable', key: 'voice.error.unavailable' })
  })

  it('uses on-device recognition without asking for online consent', async () => {
    await allowPrefs()
    const ask = vi.fn(async () => true)
    await voice.startListening({ askOnlineConsent: ask })
    expect(ask).not.toHaveBeenCalled()
    expect(h.plugin.start).toHaveBeenLastCalledWith({ allowOnline: false })
    expect(h.writes).toEqual([])
  })

  it('shows the online notice and declining sends no start/audio and records no consent', async () => {
    await allowPrefs()
    h.plugin.status = vi.fn(async () => ({ available: true, onDeviceAvailable: false, sdkInt: 30 }))
    h.plugin.checkPermissions = vi.fn(async () => ({ microphone: 'granted' }))
    const ask = vi.fn(async () => false)
    const res = await voice.startListening({ askOnlineConsent: ask })
    expect(res).toEqual({ ok: false, code: 'consent-declined' })
    expect(ask).toHaveBeenCalledTimes(1)
    expect(h.plugin.start).not.toHaveBeenCalled()
    expect(h.writes).toEqual([])
    expect(voice.getVoicePrefsSync().onlineConsent).toBe(false)
  })

  it('allowing consent persists it and starts online; it is remembered across reload and voice off/on', async () => {
    await allowPrefs()
    h.plugin.status = vi.fn(async () => ({ available: true, onDeviceAvailable: false, sdkInt: 30 }))
    h.plugin.start = vi.fn(async args => ({ mode: args.allowOnline ? 'online' : 'on-device' }))
    const ask = vi.fn(async () => true)
    const res = await voice.startListening({ askOnlineConsent: ask })
    expect(res).toEqual({ ok: true, mode: 'online' })
    expect(h.writes).toEqual([{ name: 'opengym-voice.json', data: { enabled: true, onlineConsent: true } }])
    expect(h.plugin.start).toHaveBeenCalledWith({ allowOnline: true })

    // reload from disk
    voice._resetVoice()
    h.order.length = 0
    const ask2 = vi.fn(async () => false)
    const res2 = await voice.startListening({ askOnlineConsent: ask2 })
    expect(res2).toEqual({ ok: true, mode: 'online' })
    expect(ask2).not.toHaveBeenCalled()
    expect(h.plugin.start).toHaveBeenLastCalledWith({ allowOnline: true })
    // voice off/on keeps consent
    await voice.setVoiceEnabled(false)
    await voice.setVoiceEnabled(true)
    expect(voice.getVoicePrefsSync().onlineConsent).toBe(true)
  })

  it('permission denial shows nothing listening and never calls start', async () => {
    await allowPrefs()
    h.plugin.checkPermissions = vi.fn(async () => ({ microphone: 'denied' }))
    h.plugin.requestPermissions = vi.fn(async () => ({ microphone: 'denied' }))
    const res = await voice.startListening({})
    expect(res.code).toBe('permission-denied')
    expect(h.plugin.start).not.toHaveBeenCalled()
    expect(voice.getVoiceState()).toMatchObject({ listening: false, pending: false, sessionActive: false })
    expect(voice.getVoiceState().error).toMatchObject({ code: 'permission-denied', key: 'voice.error.permissionDenied' })
  })

  it('on-device-unavailable reports the specific fix key and offers online only via notice/consent, never silently', async () => {
    await allowPrefs()
    h.plugin.status = vi.fn(async () => ({ available: true, onDeviceAvailable: true, sdkInt: 34 }))
    h.plugin.start = vi.fn(async () => { const e = new Error('on-device model missing'); e.code = 'on-device-unavailable'; throw e })
    const res = await voice.startListening({ askOnlineConsent: async () => false })
    expect(res.code).toBe('on-device-unavailable')
    expect(res.onlineAvailable).toBe(true)
    expect(voice.getVoiceState().error).toMatchObject({ code: 'on-device-unavailable', key: 'voice.error.onDeviceUnavailable', onlineAvailable: true })
    expect(h.plugin.start).toHaveBeenCalledTimes(1)
    expect(h.plugin.start).toHaveBeenCalledWith({ allowOnline: false })
    expect(h.writes).toEqual([])
  })

  it('after on-device-unavailable, an explicit consented online retry sends forceOnline and starts online', async () => {
    await allowPrefs()
    h.plugin.status = vi.fn(async () => ({ available: true, onDeviceAvailable: true, sdkInt: 34 }))
    const ask = vi.fn(async () => true)
    h.plugin.start = vi.fn(async args => {
      if (args.forceOnline === true) {
        expect(args).toEqual({ allowOnline: true, forceOnline: true })
        return { mode: 'online' }
      }
      expect(args).toEqual({ allowOnline: false })
      const e = new Error('on-device model missing'); e.code = 'on-device-unavailable'; throw e
    })
    const first = await voice.startListening({ askOnlineConsent: ask })
    expect(first).toMatchObject({ ok: false, code: 'on-device-unavailable', onlineAvailable: true })
    expect(ask).not.toHaveBeenCalled()
    expect(h.plugin.start).toHaveBeenCalledTimes(1)
    expect(h.plugin.start).toHaveBeenLastCalledWith({ allowOnline: false })
    expect(voice.getVoicePrefsSync().onlineConsent).toBe(false)

    // Declining the explicit online offer starts nothing and records no consent.
    const declined = await voice.startListening({ forceOnline: true, askOnlineConsent: async () => false })
    expect(declined).toEqual({ ok: false, code: 'consent-declined' })
    expect(h.plugin.start).toHaveBeenCalledTimes(1)
    expect(h.writes).toEqual([])

    // Accepting persists consent and asks the plugin explicitly for online recognition.
    const second = await voice.startListening({ forceOnline: true, askOnlineConsent: ask })
    expect(second).toEqual({ ok: true, mode: 'online' })
    expect(ask).toHaveBeenCalledTimes(1)
    expect(h.plugin.start).toHaveBeenCalledTimes(2)
    expect(h.plugin.start).toHaveBeenLastCalledWith({ allowOnline: true, forceOnline: true })
    expect(h.writes).toEqual([{ name: 'opengym-voice.json', data: { enabled: true, onlineConsent: true } }])
    expect(voice.getVoiceState()).toMatchObject({ mode: 'online', error: null, listening: false })

    // Persisted consent skips the notice on a later explicit online retry.
    const ask2 = vi.fn(async () => false)
    const third = await voice.startListening({ forceOnline: true, askOnlineConsent: ask2 })
    expect(third).toEqual({ ok: true, mode: 'online' })
    expect(ask2).not.toHaveBeenCalled()
    expect(h.plugin.start).toHaveBeenLastCalledWith({ allowOnline: true, forceOnline: true })
  })

  it('with recorded consent automatically retries on-device-unavailable online once, no notice, and remembers it in memory only', async () => {
    await allowPrefs()
    await voice.setOnlineConsent(true)
    h.writes.length = 0
    h.plugin.status = vi.fn(async () => ({ available: true, onDeviceAvailable: true, sdkInt: 34 }))
    const ask = vi.fn(async () => false)
    const attempts = []
    h.plugin.start = vi.fn(async args => {
      attempts.push(args)
      if (args.forceOnline === true) return { mode: 'online' }
      const e = new Error('on-device model missing'); e.code = 'on-device-unavailable'; throw e
    })
    const res = await voice.startListening({ askOnlineConsent: ask })
    expect(res).toEqual({ ok: true, mode: 'online' })
    expect(ask).not.toHaveBeenCalled()
    expect(attempts).toEqual([{ allowOnline: false }, { allowOnline: true, forceOnline: true }])
    expect(h.writes).toEqual([])
    expect(h.file).toEqual({ enabled: true, onlineConsent: true })
    expect(voice.getVoiceState()).toMatchObject({ error: null, mode: 'online' })

    // Later taps go straight online without asking the notice again or retrying on-device.
    attempts.length = 0
    const ask2 = vi.fn(async () => { throw new Error('must not ask') })
    const res2 = await voice.startListening({ askOnlineConsent: ask2 })
    expect(res2).toEqual({ ok: true, mode: 'online' })
    expect(ask2).not.toHaveBeenCalled()
    expect(attempts).toEqual([{ allowOnline: true, forceOnline: true }])
    expect(h.writes).toEqual([])
  })

  it('with recorded consent an on-device-unavailable state event retries online once without surfacing the first error', async () => {
    await allowPrefs()
    await voice.setOnlineConsent(true)
    h.writes.length = 0
    h.plugin.status = vi.fn(async () => ({ available: true, onDeviceAvailable: true, sdkInt: 34 }))
    const ask = vi.fn(async () => false)
    const errors = []
    voice.onVoiceError(e => errors.push(e))
    const attempts = []
    h.plugin.start = vi.fn(async args => {
      attempts.push(args)
      return { mode: args.forceOnline === true ? 'online' : 'on-device' }
    })
    const first = await voice.startListening({ askOnlineConsent: ask })
    expect(first).toEqual({ ok: true, mode: 'on-device' })
    emitState({ listening: false, starting: false, restarting: false, mode: 'on-device', code: 'on-device-unavailable' })
    await waitUntil(() => attempts.length === 2 && voice.getVoiceState().mode === 'online' && !voice.getVoiceState().pending)
    expect(ask).not.toHaveBeenCalled()
    expect(attempts).toEqual([{ allowOnline: false }, { allowOnline: true, forceOnline: true }])
    expect(errors).toEqual([])
    expect(voice.getVoiceState().error).toBeNull()
    expect(h.writes).toEqual([])
  })

  it('with recorded consent a failed automatic online retry surfaces its error once and never loops', async () => {
    await allowPrefs()
    await voice.setOnlineConsent(true)
    h.writes.length = 0
    h.plugin.status = vi.fn(async () => ({ available: true, onDeviceAvailable: true, sdkInt: 34 }))
    const errors = []
    voice.onVoiceError(e => errors.push(e))
    const attempts = []
    h.plugin.start = vi.fn(async args => {
      attempts.push(args)
      const e = new Error('recognition failure')
      e.code = args.forceOnline === true ? 'network' : 'on-device-unavailable'
      throw e
    })
    const res = await voice.startListening({ askOnlineConsent: async () => false })
    expect(res).toMatchObject({ ok: false, code: 'network' })
    expect(attempts).toEqual([{ allowOnline: false }, { allowOnline: true, forceOnline: true }])
    expect(errors).toHaveLength(1)
    expect(errors[0].code).toBe('network')
    expect(voice.getVoiceState().error).toMatchObject({ code: 'network', key: 'voice.error.network' })
    expect(voice.getVoiceState().listening).toBe(false)
    await flush()
    expect(attempts).toHaveLength(2)
    expect(h.writes).toEqual([])
  })

  it('keeps the canonical code when a fatal state event precedes the start rejection', async () => {
    await allowPrefs()
    h.plugin.start = vi.fn(async () => {
      emitState({ listening: false, starting: false, restarting: false, mode: 'on-device', code: 'on-device-unavailable' })
      const e = new Error('on-device unavailable'); e.code = 'on-device-unavailable'; throw e
    })
    const res = await voice.startListening({})
    expect(res.code).toBe('on-device-unavailable')
    expect(voice.getVoiceState().error.code).toBe('on-device-unavailable')
    expect(voice.getVoiceState().listening).toBe(false)
  })

  it('ignores a late on-device state event while the forced-online retry is active and surfaces a genuine online failure once', async () => {
    await allowPrefs()
    await voice.setOnlineConsent(true)
    h.plugin.status = vi.fn(async () => ({ available: true, onDeviceAvailable: true, sdkInt: 34 }))
    const errors = []
    voice.onVoiceError(e => errors.push(e))
    const onlineStart = deferred()
    const attempts = []
    h.plugin.start = vi.fn(args => {
      attempts.push(args)
      if (args.forceOnline === true) return onlineStart.promise
      const e = new Error('on-device model missing'); e.code = 'on-device-unavailable'; return Promise.reject(e)
    })
    const flow = voice.startListening({})
    await waitUntil(() => attempts.length === 2)
    // Late state event from the old on-device recognizer while the online retry is starting.
    emitState({ listening: false, starting: false, restarting: false, mode: 'on-device', code: 'on-device-unavailable' })
    expect(voice.getVoiceState()).toMatchObject({ error: null, sessionActive: true, pending: true })
    expect(errors).toEqual([])
    onlineStart.resolve({ mode: 'online' })
    expect(await flow).toEqual({ ok: true, mode: 'online' })
    emitState({ listening: true, mode: 'online' })
    expect(voice.getVoiceState()).toMatchObject({ listening: true, mode: 'online', error: null })
    // A genuine online failure still surfaces once.
    emitState({ listening: false, mode: 'online', code: 'network' })
    expect(errors).toHaveLength(1)
    expect(errors[0].code).toBe('network')
    expect(voice.getVoiceState()).toMatchObject({ error: { code: 'network' }, listening: false, sessionActive: false })
    await flush()
    expect(attempts).toEqual([{ allowOnline: false }, { allowOnline: true, forceOnline: true }])
  })

  it('native cancelled on the first start leaves no error or listening and the next tap starts fresh', async () => {
    await allowPrefs()
    const errors = []
    voice.onVoiceError(e => errors.push(e))
    const attempts = []
    h.plugin.start = vi.fn(async args => {
      attempts.push(args)
      if (attempts.length === 1) { const e = new Error('cancelled'); e.code = 'cancelled'; throw e }
      return { mode: 'on-device' }
    })
    const first = await voice.startListening({})
    expect(first.code).toBe('cancelled')
    expect(errors).toEqual([])
    expect(voice.getVoiceState()).toMatchObject({
      pending: false, sessionActive: false, listening: false, starting: false, restarting: false, error: null,
    })
    await flush()
    expect(attempts).toEqual([{ allowOnline: false }])
    const second = await voice.startListening({})
    expect(second).toEqual({ ok: true, mode: 'on-device' })
    expect(attempts).toEqual([{ allowOnline: false }, { allowOnline: false }])
    emitState({ listening: true })
    expect(voice.getVoiceState().listening).toBe(true)
  })

  it('native cancelled on the automatic online retry leaves no error, no retry and the next tap starts normally', async () => {
    await allowPrefs()
    await voice.setOnlineConsent(true)
    h.writes.length = 0
    h.plugin.status = vi.fn(async () => ({ available: true, onDeviceAvailable: true, sdkInt: 34 }))
    const errors = []
    voice.onVoiceError(e => errors.push(e))
    const attempts = []
    h.plugin.start = vi.fn(async args => {
      attempts.push(args)
      if (args.forceOnline === true) {
        if (attempts.filter(a => a.forceOnline === true).length === 1) {
          const e = new Error('cancelled'); e.code = 'cancelled'; throw e
        }
        return { mode: 'online' }
      }
      const e = new Error('on-device model missing'); e.code = 'on-device-unavailable'; throw e
    })
    const first = await voice.startListening({})
    expect(first.code).toBe('cancelled')
    expect(errors).toEqual([])
    expect(voice.getVoiceState()).toMatchObject({
      pending: false, sessionActive: false, listening: false, starting: false, restarting: false, error: null,
    })
    await flush()
    expect(attempts).toEqual([{ allowOnline: false }, { allowOnline: true, forceOnline: true }])
    const ask = vi.fn(async () => false)
    const second = await voice.startListening({ askOnlineConsent: ask })
    expect(second).toEqual({ ok: true, mode: 'online' })
    expect(ask).not.toHaveBeenCalled()
    expect(attempts).toEqual([
      { allowOnline: false }, { allowOnline: true, forceOnline: true }, { allowOnline: true, forceOnline: true },
    ])
    emitState({ listening: true, mode: 'online' })
    expect(voice.getVoiceState().listening).toBe(true)
  })

  it('a stop during the automatic online retry awaits on the start-rejection path cancels it with no online start', async () => {
    await allowPrefs()
    await voice.setOnlineConsent(true)
    h.writes.length = 0
    h.plugin.status = vi.fn(async () => ({ available: true, onDeviceAvailable: true, sdkInt: 34 }))
    const attempts = []
    h.plugin.start = vi.fn(async args => {
      attempts.push(args)
      if (args.forceOnline === true) return { mode: 'online' }
      const e = new Error('on-device model missing'); e.code = 'on-device-unavailable'; throw e
    })
    let androidCalls = 0
    let stopped = false
    h.onIsAndroid = async () => {
      androidCalls++
      // Calls 1 and 2 belong to the first start flow; call 3 is the retry's own isAndroid await.
      if (androidCalls === 3) { stopped = true; await voice.stopListening() }
    }
    const res = await voice.startListening({})
    expect(stopped).toBe(true)
    expect(res).toEqual({ ok: false, code: 'cancelled' })
    expect(attempts).toEqual([{ allowOnline: false }])
    expect(h.plugin.stop).toHaveBeenCalled()
    expect(voice.getVoiceState()).toMatchObject({ listening: false, sessionActive: false, pending: false })
  })

  it('a stop during the automatic online retry awaits on the state-event path cancels it with no online start', async () => {
    await allowPrefs()
    await voice.setOnlineConsent(true)
    h.plugin.status = vi.fn(async () => ({ available: true, onDeviceAvailable: true, sdkInt: 34 }))
    const attempts = []
    h.plugin.start = vi.fn(async args => {
      attempts.push(args)
      return { mode: args.forceOnline === true ? 'online' : 'on-device' }
    })
    const first = await voice.startListening({})
    expect(first).toEqual({ ok: true, mode: 'on-device' })
    let androidCalls = 0
    let stopped = false
    h.onIsAndroid = async () => {
      androidCalls++
      if (androidCalls === 1) { stopped = true; await voice.stopListening() }
    }
    emitState({ listening: false, starting: false, restarting: false, mode: 'on-device', code: 'on-device-unavailable' })
    await waitUntil(() => stopped && voice.getVoiceState().pending === false)
    await flush()
    expect(attempts).toEqual([{ allowOnline: false }])
    expect(h.plugin.stop).toHaveBeenCalled()
    expect(voice.getVoiceState()).toMatchObject({ listening: false, sessionActive: false, pending: false })
  })

  it('maps every canonical error code and clears listening', async () => {
    expect(Object.keys(voice.VOICE_ERROR_KEYS).sort()).toEqual([...voice.VOICE_ERROR_CODES].sort())
    for (const code of voice.VOICE_ERROR_CODES) {
      expect(voice.voiceErrorKey(code)).toBe(voice.VOICE_ERROR_KEYS[code])
    }
    expect(voice.voiceErrorKey('cancelled')).toBeNull()
    expect(voice.voiceErrorKey('consent-declined')).toBeNull()

    // plugin start rejection codes other than consent-required
    for (const code of ['permission-denied', 'on-device-unavailable', 'unavailable', 'busy', 'failed']) {
      voice._resetVoice()
      h.plugin = makePlugin()
      await allowPrefs()
      h.plugin.start = vi.fn(async () => { const e = new Error(code); e.code = code; throw e })
      const res = await voice.startListening({})
      expect(res.code, code).toBe(code)
      expect(voice.getVoiceState().error.code).toBe(code)
      expect(voice.getVoiceState().listening).toBe(false)
    }
    // plugin start rejection consent-required routes to the notice (no ask => consent-required)
    voice._resetVoice()
    h.plugin = makePlugin()
    await allowPrefs()
    h.plugin.status = vi.fn(async () => ({ available: true, onDeviceAvailable: false, sdkInt: 30 }))
    let attempts = 0
    h.plugin.start = vi.fn(async args => {
      if (attempts++ === 0) { const e = new Error('consent'); e.code = 'consent-required'; throw e }
      return { mode: args.allowOnline ? 'online' : 'on-device' }
    })
    const res = await voice.startListening({ askOnlineConsent: async () => true })
    expect(res).toEqual({ ok: true, mode: 'online' })

    // state-event codes
    for (const code of ['timeout', 'network', 'failed', 'unavailable', 'busy', 'permission-denied', 'on-device-unavailable']) {
      voice._resetVoice()
      h.plugin = makePlugin()
      await allowPrefs()
      await voice.startListening({})
      emitState({ listening: true })
      expect(voice.getVoiceState().listening).toBe(true)
      emitState({ listening: false, code })
      expect(voice.getVoiceState().error.code, code).toBe(code)
      expect(voice.getVoiceState()).toMatchObject({ listening: false, starting: false, restarting: false, sessionActive: false })
    }
  })

  it('listening comes only from plugin state.listening true, never from tap/pending/start resolution', async () => {
    await allowPrefs()
    const res = await voice.startListening({})
    expect(res.ok).toBe(true)
    expect(voice.getVoiceState().listening).toBe(false)
    emitState({ listening: true, starting: false })
    expect(voice.getVoiceState().listening).toBe(true)
    emitState({ listening: false, restarting: true })
    expect(voice.getVoiceState()).toMatchObject({ listening: false, restarting: true })
  })
})

describe('races, stale events and lifecycle stops', () => {
  it('treats an all-false paused state as session end so the next tap starts a fresh session', async () => {
    await allowPrefs()
    expect(await voice.startListening({})).toEqual({ ok: true, mode: 'on-device' })
    emitState({ listening: true })
    expect(voice.getVoiceState().listening).toBe(true)
    emitState({ listening: false, starting: false, restarting: false, mode: 'on-device', code: null })
    expect(voice.getVoiceState()).toMatchObject({
      listening: false, starting: false, restarting: false, sessionActive: false, pending: false, mode: null,
    })
    expect(await voice.toggleVoice({})).toEqual({ ok: true, mode: 'on-device' })
    expect(h.plugin.start).toHaveBeenCalledTimes(2)
  })

  it('treats an all-false paused state during an in-flight start as cancelled', async () => {
    await allowPrefs()
    const start = deferred()
    h.plugin.start = vi.fn(async () => start.promise)
    const flow = voice.startListening({})
    await waitUntil(() => h.plugin.start.mock.calls.length > 0 && !!h.handlers.state)
    emitState({ listening: false, starting: false, restarting: false, mode: 'on-device', code: null })
    start.resolve({ mode: 'on-device' })
    expect(await flow).toEqual({ ok: false, code: 'cancelled' })
    expect(voice.getVoiceState()).toMatchObject({ sessionActive: false, pending: false, listening: false, mode: null })
  })

  it('a stop/unmount during permission or status wait never calls start or updates state afterwards', async () => {
    await allowPrefs()
    const perm = deferred()
    h.plugin.checkPermissions = vi.fn(async () => perm.promise)
    h.plugin.start = vi.fn(async () => ({ mode: 'on-device' }))
    const flow = voice.startListening({})
    await flush()
    expect(voice.getVoiceState().pending).toBe(true)
    await voice.stopListening()
    perm.resolve({ microphone: 'granted' })
    const res = await flow
    expect(res.code).toBe('cancelled')
    expect(h.plugin.start).not.toHaveBeenCalled()
    expect(voice.getVoiceState()).toMatchObject({ pending: false, listening: false, sessionActive: false })
  })

  it('double tap / second start supersedes a pending flow', async () => {
    await allowPrefs()
    const perm = deferred()
    h.plugin.checkPermissions = vi.fn(async () => perm.promise)
    const first = voice.toggleVoice({})
    await flush()
    expect(voice.getVoiceState().pending).toBe(true)
    const second = await voice.toggleVoice({})
    expect(second).toEqual({ ok: false, code: 'stopped' })
    perm.resolve({ microphone: 'granted' })
    expect((await first).code).toBe('cancelled')
    expect(h.plugin.start).not.toHaveBeenCalled()
  })

  it('voice-off or app background during any await never calls start', async () => {
    await allowPrefs()
    const status = deferred()
    h.plugin.status = vi.fn(async () => status.promise)
    const flow = voice.startListening({})
    await flush()
    await voice.setVoiceEnabled(false)
    status.resolve({ available: true, onDeviceAvailable: true, sdkInt: 34 })
    expect((await flow).code).toBe('cancelled')
    expect(h.plugin.start).not.toHaveBeenCalled()
  })

  it('gates post-permission start on app active: permission-dialog pause produces no false state and no start while inactive', async () => {
    await allowPrefs()
    const seen = []
    voice.subscribeVoice(s => seen.push(s))
    const request = deferred()
    h.plugin.checkPermissions = vi.fn(async () => ({ microphone: 'prompt' }))
    h.plugin.requestPermissions = vi.fn(async () => request.promise)
    const flow = voice.startListening({})
    await flush()
    // permission dialog is up; nothing listening or false state was emitted
    expect(seen.some(s => s.listening)).toBe(false)
    h.appHandlers[0].cb({ isActive: false })
    await flush()
    request.resolve({ microphone: 'granted' })
    const res = await flow
    expect(res.code).toBe('cancelled')
    expect(h.plugin.start).not.toHaveBeenCalled()
    expect(voice.getVoiceState().listening).toBe(false)
  })

  it('unmount callback and stale epoch during consent/start never start or update state', async () => {
    await allowPrefs()
    h.plugin.status = vi.fn(async () => ({ available: true, onDeviceAvailable: false, sdkInt: 30 }))
    const consent = deferred()
    const ask = vi.fn(() => consent.promise)
    const flow = voice.startListening({ askOnlineConsent: ask, isMounted: () => false })
    await flush()
    consent.resolve(true)
    const res = await flow
    expect(res.code).toBe('cancelled')
    expect(h.plugin.start).not.toHaveBeenCalled()
    expect(h.writes).toEqual([]) // consent only written after accepted? Wait accept occurs before mount gate -> writes consent; user accepted, okay? adjust below
  })

  it('stop while plugin.start awaits ignores the late resolution and stale state/result events', async () => {
    await allowPrefs()
    const start = deferred()
    h.plugin.start = vi.fn(async () => start.promise)
    const results = []
    voice.onVoiceResult(ev => results.push(ev))
    const flow = voice.startListening({})
    await waitUntil(() => h.plugin.start.mock.calls.length > 0 && !!h.handlers.state)
    await voice.stopListening()
    emitState({ listening: true })
    emitResult({ alternatives: ['start'] })
    start.resolve({ mode: 'on-device' })
    expect((await flow).code).toBe('cancelled')
    expect(voice.getVoiceState().listening).toBe(false)
    expect(results).toEqual([])
  })

  it('stops on visibilitychange hidden, App inactive and voice off', async () => {
    await allowPrefs()
    await voice.startListening({})
    emitState({ listening: true })
    expect(voice.getVoiceState().listening).toBe(true)

    Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true })
    Object.defineProperty(document, 'hidden', { value: true, configurable: true })
    document.dispatchEvent(new Event('visibilitychange'))
    await flush()
    expect(h.plugin.stop).toHaveBeenCalled()
    expect(voice.getVoiceState().listening).toBe(false)
    Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true })
    Object.defineProperty(document, 'hidden', { value: false, configurable: true })

    // App inactive
    h.plugin.stop.mockClear()
    await voice.startListening({})
    emitState({ listening: true })
    expect(h.appHandlers.length).toBeGreaterThan(0)
    h.appHandlers.at(-1).cb({ isActive: false })
    await flush()
    expect(h.plugin.stop).toHaveBeenCalledTimes(1)
    expect(voice.getVoiceState().listening).toBe(false)

    // Voice off
    h.plugin.stop.mockClear()
    await voice.startListening({})
    emitState({ listening: true })
    await voice.setVoiceEnabled(false)
    expect(h.plugin.stop).toHaveBeenCalledTimes(1)
    expect(voice.getVoiceState().listening).toBe(false)
  })

  it('never stores, logs or retains transcripts/alternatives and ignores partial/stopped results', async () => {
    await allowPrefs()
    const logs = []
    for (const m of ['log', 'info', 'warn', 'error', 'debug']) vi.spyOn(console, m).mockImplementation((...a) => logs.push([m, a]))
    const setItem = vi.spyOn(Storage.prototype, 'setItem')
    const results = []
    voice.onVoiceResult(ev => results.push(ev))
    await voice.startListening({})
    emitState({ listening: true })
    emitResult({ transcript: 'start now', alternatives: ['start now', 'START!', 'done'] })
    expect(results).toEqual([{ alternatives: ['start now', 'START!', 'done'] }])
    emitResult({ alternatives: ['partial'], partial: true })
    emitResult({ alternatives: ['partial'], isFinal: false })
    expect(results).toHaveLength(1)
    expect(logs).toEqual([])
    expect(setItem).not.toHaveBeenCalled()
    const snap = voice.getVoiceState()
    expect(JSON.stringify(snap)).not.toContain('START!')
    expect(JSON.stringify(snap)).not.toContain('transcript')
    // result after stop ignored
    await voice.stopListening()
    emitResult({ alternatives: ['done'] })
    expect(results).toHaveLength(1)
  })
})
