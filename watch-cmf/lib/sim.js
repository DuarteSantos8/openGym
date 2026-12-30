// Transport-agnostic CMF Watch BLE client, in-process simulated CMF Watch 3 Pro,
// and end-to-end Watch Relay runner.

import {
  OP,
  MUSIC_STATE,
  sameOp,
  concatBytes,
  encodeFrames,
  FrameDecoder,
  parseAtSecret,
  signChallenge,
  deriveAuthKey,
  deriveSessionKey,
  encodeTimeSync,
  encodeMusicInfo,
  decodeMusicInfo,
  decodeMusicButton,
  encodeNotification,
  decodeNotification,
  encodeContacts,
  decodeContacts,
  encodeWeather,
  decodeWeatherCity,
  decodeHeartRateSamples,
  decodeSportDataSync,
  hexToBytes,
  bytesToHex,
} from './protocol.js'
import {
  emptyState,
  parseSnapshot,
  applySnapshot,
  handleButton,
  recordHr,
  renderSurfaces,
  checkRestFinished,
} from './session.js'
import { syncRelayBox } from './relay.js'

const te = new TextEncoder()
const td = new TextDecoder('utf-8')

function randomBytes(len) {
  const out = new Uint8Array(len)
  globalThis.crypto.getRandomValues(out)
  return out
}

export class CmfWatchClient {
  constructor(transport, { model = 'CMF Watch 3 Pro', buttonMap = null } = {}) {
    this.transport = transport
    this.model = model
    this.buttonMap = buttonMap
    this.authkey = null
    this.sessionKey = null
    this._decoder = new FrameDecoder(null)
    this._waiters = []
    this._listeners = new Set()
    this._shellBuf = ''
    this._shellWaiter = null
    this._lastRender = {}
    this.transport.onNotify((channel, bytes) => this._onNotify(channel, bytes))
  }

  onEvent(fn) {
    this._listeners.add(fn)
    return () => this._listeners.delete(fn)
  }

  async _emit(evt) {
    for (const fn of this._listeners) {
      try { await fn(evt) } catch { /* listener error */ }
    }
  }

  _setKey(k) {
    this._decoder.key = k
    this._activeKey = k
  }

  async _onNotify(channel, bytes) {
    if (channel === 'shell') {
      this._shellBuf += td.decode(bytes)
      if (this._shellWaiter && /(OK|ERROR)\s*$/.test(this._shellBuf)) {
        const resolve = this._shellWaiter
        const out = this._shellBuf.trim()
        this._shellWaiter = null
        this._shellBuf = ''
        resolve(out)
      }
      return
    }

    const msgs = await this._decoder.feed(bytes)
    for (const msg of msgs) {
      let matched = false
      for (let i = 0; i < this._waiters.length; i++) {
        const w = this._waiters[i]
        if (w.wanted.some(o => sameOp(o, msg.op))) {
          this._waiters.splice(i, 1)
          w.resolve(msg)
          matched = true
          break
        }
      }
      if (matched) continue
      if (sameOp(msg.op, OP.MUSIC_BUTTON)) {
        const btn = decodeMusicButton(msg.payload, this.buttonMap)
        await this._emit({ type: 'button', ...btn })
      } else if (sameOp(msg.op, OP.FIND_PHONE)) {
        await this._emit({ type: 'button', raw: 0xfe, action: 'find_phone' })
      } else if (sameOp(msg.op, OP.HEART_RATE_WORKOUT) || sameOp(msg.op, OP.HEART_RATE_MANUAL_AUTO)) {
        for (const sample of decodeHeartRateSamples(msg.payload)) {
          await this._emit({ type: 'hr', ...sample })
        }
      } else if (sameOp(msg.op, OP.SPORT_DATA_SYNC)) {
        const d = decodeSportDataSync(msg.payload)
        if (d.bpm) await this._emit({ type: 'hr', bpm: d.bpm, ts: Date.now() })
      }
    }
  }

  async send(op, payload = new Uint8Array(0)) {
    const frames = await encodeFrames(op, payload, this._activeKey, this.transport.mtu || 247)
    for (const f of frames) await this.transport.write('cmd', f)
  }

  async request(op, payload, wanted, timeoutMs = 10000) {
    return new Promise((resolve, reject) => {
      const entry = { wanted: Array.isArray(wanted) ? wanted : [wanted], resolve: null }
      const timer = setTimeout(() => {
        const idx = this._waiters.indexOf(entry)
        if (idx >= 0) this._waiters.splice(idx, 1)
        reject(new Error('Watch request timed out'))
      }, timeoutMs)
      entry.resolve = msg => { clearTimeout(timer); resolve(msg) }
      this._waiters.push(entry)
      this.send(op, payload).catch(err => { clearTimeout(timer); reject(err) })
    })
  }

  async shell(cmd, timeoutMs = 5000) {
    const line = cmd.toUpperCase().startsWith('AT') ? cmd : `AT ${cmd}`
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => { this._shellWaiter = null; reject(new Error('AT shell timeout')) }, timeoutMs)
      this._shellBuf = ''
      this._shellWaiter = reply => { clearTimeout(timer); resolve(reply) }
      this.transport.write('shell', te.encode(line + '\r\n')).catch(err => { clearTimeout(timer); reject(err) })
    })
  }

  async pair(secretBytes = null) {
    let secret = secretBytes
    if (!secret) {
      const reply = await this.shell('AT GETSECRET')
      secret = parseAtSecret(reply)
      if (!secret) throw new Error(`Unexpected AT GETSECRET reply: ${reply}`)
    }
    this._setKey(null)
    const rnd1 = randomBytes(16)
    const sig1 = await signChallenge(rnd1, secret)
    const reply = await this.request(OP.AUTH_PAIR_REQUEST, concatBytes(rnd1, sig1), [OP.AUTH_PAIR_REPLY, OP.AUTH_FAILED])
    if (sameOp(reply.op, OP.AUTH_FAILED) || reply.payload.length < 48) throw new Error('Pairing rejected')
    const rnd2 = reply.payload.subarray(0, 16)
    const sig2 = reply.payload.subarray(16, 48)
    const expected = await signChallenge(rnd2, secret)
    if (bytesToHex(sig2) !== bytesToHex(expected)) throw new Error('Watch challenge signature mismatch')
    const authkey = await deriveAuthKey(rnd1, rnd2, secret)
    await this.login(authkey)
    return authkey
  }

  async login(authkey) {
    this.authkey = authkey instanceof Uint8Array ? authkey : hexToBytes(authkey)
    this._setKey(this.authkey)
    await this.request(
      OP.AUTH_PHONE_NAME,
      concatBytes(new Uint8Array([0xa5]), te.encode(this.model)),
      [OP.AUTH_WATCH_MAC, OP.AUTH_FAILED],
      60000,
    )
    const nonceMsg = await this.request(OP.AUTH_NONCE_REQUEST, new Uint8Array([0xa5]), [OP.AUTH_NONCE_REPLY, OP.AUTH_FAILED])
    if (sameOp(nonceMsg.op, OP.AUTH_FAILED)) throw new Error('Nonce exchange rejected')
    this.sessionKey = await deriveSessionKey(nonceMsg.payload, this.authkey)
    this._setKey(this.sessionKey)
    await this.request(OP.AUTH_CONFIRM_REQUEST, new Uint8Array([0xa5]), [OP.AUTH_CONFIRM_REPLY, OP.AUTH_FAILED])
    await this.send(OP.TIME, encodeTimeSync())
  }

  async pushSurfaces(surfaces) {
    const sKey = `${surfaces.status.line1}|${surfaces.status.line2}|${surfaces.status.playing}`
    if (this._lastRender.status !== sKey) {
      this._lastRender.status = sKey
      await this.send(
        OP.MUSIC_INFO_SET,
        encodeMusicInfo(surfaces.status.line1, surfaces.status.line2, surfaces.status.playing ? MUSIC_STATE.PLAYING : MUSIC_STATE.PAUSED),
      )
    }
    const mKey = JSON.stringify(surfaces.menu)
    if (this._lastRender.menu !== mKey) {
      this._lastRender.menu = mKey
      await this.send(OP.CONTACTS_SET, encodeContacts(surfaces.menu))
    }
    if (this._lastRender.ticker !== surfaces.ticker) {
      this._lastRender.ticker = surfaces.ticker
      await this.send(OP.WEATHER_SET, encodeWeather(surfaces.ticker))
    }
  }

  async notify(title, body, buzz = false) {
    await this.send(OP.APP_NOTIFICATION, encodeNotification(title, body))
    if (buzz) {
      try { await this.shell('AT SETMOTOR=1', 1500) } catch { /* SET commands may not echo OK */ }
    }
  }
}

/* ---------- In-process simulated CMF Watch 3 Pro ---------- */

export class SimWatch {
  constructor(secretHex = '0123456789abcdef0123456789abcdef') {
    this.mtu = 247
    this.secret = hexToBytes(secretHex)
    this.authenticated = false
    this._authkey = null
    this._sessionKey = null
    this._decoder = new FrameDecoder(null)
    this._notify = null
    this.state = {
      music: { track: '', artist: '', state: 0 },
      contacts: [],
      weatherCity: '',
      notifications: [],
      buzzCount: 0,
    }
  }

  onNotify(fn) { this._notify = fn }

  async _sendWatchFrame(op, payload, key) {
    const frames = await encodeFrames(op, payload, key, this.mtu)
    for (const f of frames) {
      if (this._notify) await this._notify('cmd', f)
    }
  }

  async write(channel, bytes) {
    if (channel === 'shell') {
      const cmd = td.decode(bytes).trim().toUpperCase()
      if (cmd === 'AT GETSECRET') {
        if (this._notify) await this._notify('shell', te.encode(`GETSECRET:${bytesToHex(this.secret)},OK\r\n`))
      } else if (cmd.startsWith('AT SETMOTOR')) {
        this.state.buzzCount++
        if (this._notify) await this._notify('shell', te.encode('OK\r\n'))
      } else if (this._notify) {
        await this._notify('shell', te.encode('OK\r\n'))
      }
      return
    }

    const msgs = await this._decoder.feed(bytes)
    for (const msg of msgs) {
      if (sameOp(msg.op, OP.AUTH_PAIR_REQUEST)) {
        const rnd1 = msg.payload.subarray(0, 16)
        const rnd2 = randomBytes(16)
        const sig2 = await signChallenge(rnd2, this.secret)
        this._authkey = await deriveAuthKey(rnd1, rnd2, this.secret)
        this._decoder.key = this._authkey
        await this._sendWatchFrame(OP.AUTH_PAIR_REPLY, concatBytes(rnd2, sig2), null)
      } else if (sameOp(msg.op, OP.AUTH_PHONE_NAME)) {
        await this._sendWatchFrame(OP.AUTH_WATCH_MAC, new Uint8Array([0xaa, 0xbb, 0xcc, 0xdd, 0xee, 0xff]), this._authkey)
      } else if (sameOp(msg.op, OP.AUTH_NONCE_REQUEST)) {
        const nonce = randomBytes(16)
        this._sessionKey = await deriveSessionKey(nonce, this._authkey)
        await this._sendWatchFrame(OP.AUTH_NONCE_REPLY, nonce, this._authkey)
        this._decoder.key = this._sessionKey
      } else if (sameOp(msg.op, OP.AUTH_CONFIRM_REQUEST)) {
        this.authenticated = true
        await this._sendWatchFrame(OP.AUTH_CONFIRM_REPLY, new Uint8Array([0x01]), this._sessionKey)
      } else if (sameOp(msg.op, OP.MUSIC_INFO_SET)) {
        this.state.music = decodeMusicInfo(msg.payload)
      } else if (sameOp(msg.op, OP.CONTACTS_SET)) {
        this.state.contacts = decodeContacts(msg.payload)
      } else if (sameOp(msg.op, OP.WEATHER_SET)) {
        this.state.weatherCity = decodeWeatherCity(msg.payload)
      } else if (sameOp(msg.op, OP.APP_NOTIFICATION)) {
        this.state.notifications.push(decodeNotification(msg.payload))
      }
    }
  }

  async pressButton(action) {
    const code = { play: 0x00, pause: 0x01, prev: 0x02, next: 0x03, vol_up: 0x04, vol_down: 0x05 }[action]
    if (code == null) throw new Error(`Unknown button: ${action}`)
    await this._sendWatchFrame(OP.MUSIC_BUTTON, new Uint8Array([code]), this._sessionKey)
  }

  async emitHeartRate(bpm) {
    const buf = new Uint8Array(8)
    const dv = new DataView(buf.buffer)
    dv.setInt32(0, Math.floor(Date.now() / 1000), true)
    dv.setInt32(4, Math.round(bpm), true)
    await this._sendWatchFrame(OP.HEART_RATE_WORKOUT, buf, this._sessionKey)
  }
}

/* ---------- Relay Runner ---------- */

export class CmfRelayRunner {
  constructor({ client, server, token, cf = null, fetchImpl = globalThis.fetch, onState = null }) {
    this.client = client
    this.server = server
    this.token = token
    this.cf = cf
    this.fetchImpl = fetchImpl
    this.onState = onState
    this.state = emptyState()
    this._unsub = this.client.onEvent(evt => this._handleWatchEvent(evt))
  }

  async _handleWatchEvent(evt) {
    const now = Date.now()
    if (evt.type === 'hr') {
      this.state = recordHr(this.state, evt.bpm, evt.ts || now)
    } else if (evt.type === 'button' && evt.action !== 'unknown') {
      const res = handleButton(this.state, evt.action, now)
      this.state = res.state
    }
    await this.render(now)
    if (this.onState) this.onState(this.state, evt)
  }

  async render(now = Date.now()) {
    const rest = checkRestFinished(this.state, now)
    this.state = rest.state
    if (rest.alert) {
      await this.client.notify(rest.alert.title, rest.alert.body, rest.alert.buzz)
    }
    const surfaces = renderSurfaces(this.state, now)
    await this.client.pushSurfaces(surfaces)
    return surfaces
  }

  async syncOnce(now = Date.now()) {
    const res = await syncRelayBox(this.server, this.token, this.state.outbox, {
      cf: this.cf,
      fetchImpl: this.fetchImpl,
    })
    if (res.unpaired || res.error) return res
    if (res.accepted?.length) {
      const ok = new Set(res.accepted)
      this.state = { ...this.state, outbox: this.state.outbox.filter(e => !ok.has(e.id)) }
    }
    if (res.json) {
      const snap = parseSnapshot(res.json)
      if (snap) this.state = applySnapshot(this.state, snap, now)
    }
    await this.render(now)
    if (this.onState) this.onState(this.state, { type: 'sync' })
    return res
  }

  stop() {
    this._unsub?.()
  }
}
