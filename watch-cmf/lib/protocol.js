// CMF Watch Pro 2 / Watch 3 Pro BLE protocol codec (framed 0xF5, AES-128-CBC, CRC32-LE).
// Based on the community protocol specification shared across Watch Pro 2 and Watch 3 Pro
// (Gadgetbridge CmfWatchProSupport / CMF-Watch-Pro-2-BLE-Protocol).
// Zero external dependencies: runs on WebCrypto in both Node.js and Chromium Web Bluetooth.

const te = new TextEncoder()
const td = new TextDecoder('utf-8', { fatal: false })

export const AES_IV = new Uint8Array([
  0x50, 0x51, 0x52, 0x53, 0x54, 0x55, 0x56, 0x57,
  0x60, 0x61, 0x62, 0x63, 0x64, 0x65, 0x66, 0x5a,
])

export const GATT = Object.freeze({
  SERVICE_CMD: '0000fff0-0000-1000-8000-00805f9b34fb',
  CHAR_CMD_NOTIFY: '0000fff1-0000-1000-8000-00805f9b34fb',
  CHAR_CMD_WRITE: '0000fff2-0000-1000-8000-00805f9b34fb',
  SERVICE_SHELL: '77d4e67c-2fe2-2334-0d35-9ccd078f529c',
  CHAR_SHELL_WRITE: '77d4ff01-2fe2-2334-0d35-9ccd078f529c',
  CHAR_SHELL_NOTIFY: '77d4ff02-2fe2-2334-0d35-9ccd078f529c',
  SERVICE_DATA: '02f00000-0000-0000-0000-00000000ffe0',
  SERVICE_FW: '02f00000-0000-0000-0000-00000000fe00',
  OPTIONAL_SERVICES: [
    '0000fff0-0000-1000-8000-00805f9b34fb',
    '77d4e67c-2fe2-2334-0d35-9ccd078f529c',
    '02f00000-0000-0000-0000-00000000ffe0',
    '02f00000-0000-0000-0000-00000000fe00',
    '0000180f-0000-1000-8000-00805f9b34fb',
    '0000180a-0000-1000-8000-00805f9b34fb',
  ],
})

const op = (cmd1, cmd2) => Object.freeze({ cmd1, cmd2 })
export const opKey = o => `${o.cmd1.toString(16).padStart(4, '0')}:${o.cmd2.toString(16).padStart(4, '0')}`
export const sameOp = (a, b) => a && b && a.cmd1 === b.cmd1 && a.cmd2 === b.cmd2

export const OP = Object.freeze({
  TIME: op(0xffff, 0x8004),
  FIRMWARE_VERSION_GET: op(0xffff, 0x8006),
  FIRMWARE_VERSION_RET: op(0xffff, 0x0006),
  BATTERY: op(0x005c, 0x0001),
  AUTH_PAIR_REQUEST: op(0xffff, 0x8047),
  AUTH_PAIR_REPLY: op(0xffff, 0x0048),
  AUTH_PHONE_NAME: op(0xffff, 0x8049),
  AUTH_WATCH_MAC: op(0xffff, 0x0049),
  AUTH_NONCE_REQUEST: op(0xffff, 0x804b),
  AUTH_NONCE_REPLY: op(0xffff, 0x004c),
  AUTH_CONFIRM_REQUEST: op(0xffff, 0x804d),
  AUTH_CONFIRM_REPLY: op(0xffff, 0x0004),
  AUTH_FAILED: op(0xffff, 0xa061),
  APP_NOTIFICATION: op(0x0065, 0x0001),
  APP_NOTIFICATION_ACK: op(0x0065, 0x0003),
  FIND_PHONE: op(0x005b, 0x0001),
  FIND_WATCH: op(0x005d, 0x0001),
  MUSIC_INFO_SET: op(0xffff, 0x905c),
  MUSIC_INFO_ACK: op(0xffff, 0xa05c),
  MUSIC_BUTTON: op(0xffff, 0xa05d),
  CONTACTS_SET: op(0x00d5, 0x0001),
  CONTACTS_ACK: op(0x00d5, 0x0003),
  WEATHER_SET: op(0xffff, 0x906b),
  SPORT_LINKAGE_SET: op(0xffff, 0x9076),
  SPORT_LINKAGE_RET: op(0xffff, 0xa076),
  SPORT_DATA_SYNC: op(0xffff, 0xa078),
  HEART_RATE_MANUAL_AUTO: op(0x0053, 0x0001),
  HEART_RATE_WORKOUT: op(0x00e0, 0x0001),
})

const PLAINTEXT_KEYS = new Set([
  opKey(OP.AUTH_PAIR_REQUEST),
  opKey(OP.AUTH_PAIR_REPLY),
])

export const MUSIC_STATE = Object.freeze({ STOPPED: 0, PAUSED: 1, PLAYING: 2 })
export const DEFAULT_BUTTON_MAP = Object.freeze({
  0x00: 'play',
  0x01: 'pause',
  0x02: 'prev',
  0x03: 'next',
  0x04: 'vol_up',
  0x05: 'vol_down',
})

export const NOTIFICATION_TITLE_MAX = 20
export const NOTIFICATION_BODY_MAX = 128
export const MUSIC_FIELD_MAX = 64
export const WEATHER_CITY_MAX = 32
export const CONTACT_NAME_MAX = 32
export const CONTACT_DETAIL_MAX = 25
export const CONTACTS_MAX = 20

/* ---------- byte helpers ---------- */

export function concatBytes(...parts) {
  let len = 0
  for (const p of parts) len += p.length
  const out = new Uint8Array(len)
  let off = 0
  for (const p of parts) { out.set(p, off); off += p.length }
  return out
}

export function hexToBytes(hex) {
  const clean = String(hex).replace(/[^0-9a-fA-F]/g, '')
  if (clean.length % 2 !== 0) throw new Error('Invalid hex string length')
  const out = new Uint8Array(clean.length / 2)
  for (let i = 0; i < out.length; i++) out[i] = parseInt(clean.slice(i * 2, i * 2 + 2), 16)
  return out
}

export function bytesToHex(bytes) {
  return Array.from(bytes, b => b.toString(16).padStart(2, '0')).join('')
}

/** UTF-8 byte-safe truncation that never splits a multi-byte character. */
export function clipUtf8(text, maxBytes) {
  const s = String(text ?? '')
  const full = te.encode(s)
  if (full.length <= maxBytes) return full
  let end = maxBytes
  // Step back over UTF-8 continuation bytes (10xxxxxx) and the incomplete lead byte.
  while (end > 0 && (full[end] & 0xc0) === 0x80) end--
  return full.subarray(0, end)
}

export function fixedUtf8(text, size) {
  const out = new Uint8Array(size)
  out.set(clipUtf8(text, size), 0)
  return out
}

/* ---------- CRC32 (IEEE 802.3, little-endian) ---------- */

const CRC_TABLE = (() => {
  const t = new Uint32Array(256)
  for (let i = 0; i < 256; i++) {
    let c = i
    for (let k = 0; k < 8; k++) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1)
    t[i] = c >>> 0
  }
  return t
})()

export function crc32(bytes) {
  let c = 0xffffffff
  for (let i = 0; i < bytes.length; i++) c = CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8)
  return (c ^ 0xffffffff) >>> 0
}

export function crc32le(bytes) {
  const out = new Uint8Array(4)
  new DataView(out.buffer).setUint32(0, crc32(bytes), true)
  return out
}

/* ---------- WebCrypto AES-128-CBC & SHA-256 ---------- */

async function sha256(bytes) {
  const digest = await globalThis.crypto.subtle.digest('SHA-256', bytes)
  return new Uint8Array(digest)
}

async function aesEncrypt(plain, keyBytes) {
  const key = await globalThis.crypto.subtle.importKey('raw', keyBytes, { name: 'AES-CBC' }, false, ['encrypt'])
  const cipher = await globalThis.crypto.subtle.encrypt({ name: 'AES-CBC', iv: AES_IV }, key, plain)
  return new Uint8Array(cipher)
}

async function aesDecrypt(cipher, keyBytes) {
  const key = await globalThis.crypto.subtle.importKey('raw', keyBytes, { name: 'AES-CBC' }, false, ['decrypt'])
  const plain = await globalThis.crypto.subtle.decrypt({ name: 'AES-CBC', iv: AES_IV }, key, cipher)
  return new Uint8Array(plain)
}

export function parseAtSecret(reply) {
  const m = /GETSECRET:([0-9a-fA-F]{32})/.exec(String(reply || ''))
  return m ? hexToBytes(m[1]) : null
}

export async function signChallenge(rnd, secret) {
  return sha256(concatBytes(rnd, secret))
}

export async function deriveAuthKey(rnd1, rnd2, secret) {
  return (await sha256(concatBytes(rnd1, rnd2, secret))).subarray(0, 16)
}

export async function deriveSessionKey(nonce, authkey) {
  return (await sha256(concatBytes(nonce, authkey))).subarray(0, 16)
}

/* ---------- 0xF5 framing ---------- */

export async function encodeFrames(opcode, payload = new Uint8Array(0), key = null, mtu = 247) {
  const encrypted = !!key && !PLAINTEXT_KEYS.has(opKey(opcode))
  const maxWrite = Math.max(32, mtu - 3)
  const chunkCap = encrypted
    ? Math.max(11, Math.floor((maxWrite - 11) / 16) * 16 - 5)
    : Math.max(16, maxWrite - 11 - 6)

  const pieces = []
  if (payload.length === 0) {
    pieces.push(new Uint8Array(0))
  } else {
    for (let i = 0; i < payload.length; i += chunkCap) {
      pieces.push(payload.subarray(i, i + chunkCap))
    }
  }

  const frames = []
  for (let idx = 0; idx < pieces.length; idx++) {
    const piece = pieces[idx]
    const withCrc = concatBytes(piece, crc32le(piece))
    const body = encrypted ? await aesEncrypt(withCrc, key) : withCrc
    const frame = new Uint8Array(11 + body.length)
    const dv = new DataView(frame.buffer)
    frame[0] = 0xf5
    dv.setUint16(1, body.length, false)
    dv.setUint16(3, opcode.cmd1, false)
    dv.setUint16(5, pieces.length, false)
    dv.setUint16(7, idx + 1, false)
    dv.setUint16(9, opcode.cmd2, false)
    frame.set(body, 11)
    frames.push(frame)
  }
  return frames
}

export class FrameDecoder {
  constructor(key = null) {
    this.key = key
    this._buf = new Uint8Array(0)
    this._parts = new Map()
  }

  async feed(data) {
    this._buf = concatBytes(this._buf, data instanceof Uint8Array ? data : new Uint8Array(data))
    const out = []

    while (this._buf.length >= 11) {
      const start = this._buf.indexOf(0xf5)
      if (start < 0) { this._buf = new Uint8Array(0); break }
      if (start > 0) this._buf = this._buf.subarray(start)
      if (this._buf.length < 11) break

      const dv = new DataView(this._buf.buffer, this._buf.byteOffset, 11)
      const chunkLen = dv.getUint16(1, false)
      const cmd1 = dv.getUint16(3, false)
      const chunkCount = dv.getUint16(5, false)
      const chunkIndex = dv.getUint16(7, false)
      const cmd2 = dv.getUint16(9, false)
      const opcode = op(cmd1, cmd2)
      const encrypted = !!this.key && !PLAINTEXT_KEYS.has(opKey(opcode))

      // Quirk: watch-originated plaintext frames count the 4-byte CRC in chunkLen without sending it.
      let wireBodyLen = chunkLen
      if (!encrypted && this._buf.length < 11 + chunkLen && chunkLen >= 4 && this._buf.length >= 11 + chunkLen - 4) {
        wireBodyLen = chunkLen - 4
      }
      if (this._buf.length < 11 + wireBodyLen) break

      const body = this._buf.slice(11, 11 + wireBodyLen)
      this._buf = this._buf.subarray(11 + wireBodyLen)

      let piece
      if (encrypted) {
        const plain = await aesDecrypt(body, this.key)
        if (plain.length < 4) throw new Error('Decrypted frame shorter than CRC')
        piece = plain.subarray(0, plain.length - 4)
        const expected = new DataView(plain.buffer, plain.byteOffset + plain.length - 4, 4).getUint32(0, true)
        if (crc32(piece) !== expected) throw new Error('CRC32 mismatch on encrypted frame')
      } else if (wireBodyLen === chunkLen && body.length >= 4) {
        const candidate = body.subarray(0, body.length - 4)
        const trailer = new DataView(body.buffer, body.byteOffset + body.length - 4, 4).getUint32(0, true)
        piece = crc32(candidate) === trailer ? candidate : body
      } else {
        piece = body
      }

      if (chunkCount <= 1) {
        out.push({ op: opcode, payload: piece })
        continue
      }

      const k = opKey(opcode)
      let bucket = this._parts.get(k)
      if (!bucket || bucket.count !== chunkCount) {
        bucket = { count: chunkCount, chunks: new Map() }
        this._parts.set(k, bucket)
      }
      bucket.chunks.set(chunkIndex, piece)
      if (bucket.chunks.size === chunkCount) {
        const ordered = []
        for (let i = 1; i <= chunkCount; i++) ordered.push(bucket.chunks.get(i) || new Uint8Array(0))
        this._parts.delete(k)
        out.push({ op: opcode, payload: concatBytes(...ordered) })
      }
    }
    return out
  }
}

/* ---------- Payload codecs ---------- */

export function encodeTimeSync(epochSec = Math.floor(Date.now() / 1000), utcOffsetSec = -new Date().getTimezoneOffset() * 60) {
  const out = new Uint8Array(8)
  const dv = new DataView(out.buffer)
  dv.setInt32(0, Math.floor(epochSec), false)
  dv.setInt32(4, Math.floor(utcOffsetSec * 1000), false)
  return out
}

export function encodeMusicInfo(track, artist = '', state = MUSIC_STATE.PLAYING, volume = 8, volumeMax = 16) {
  return concatBytes(
    new Uint8Array([state & 0xff, volume & 0xff, volumeMax & 0xff]),
    fixedUtf8(track, MUSIC_FIELD_MAX),
    fixedUtf8(artist, MUSIC_FIELD_MAX),
  )
}

export function decodeMusicInfo(payload) {
  const strip = bytes => td.decode(bytes).replace(/\0+$/, '')
  return {
    state: payload[0] ?? 0,
    volume: payload[1] ?? 0,
    volumeMax: payload[2] ?? 16,
    track: strip(payload.subarray(3, 67)),
    artist: strip(payload.subarray(67, 131)),
  }
}

export function decodeMusicButton(payload, buttonMap = DEFAULT_BUTTON_MAP) {
  const raw = payload && payload.length > 0 ? payload[0] : -1
  const action = (buttonMap && buttonMap[raw]) || DEFAULT_BUTTON_MAP[raw] || 'unknown'
  return { raw, action }
}

export function encodeNotification(title, body = '', icon = 0xff, epochSec = Math.floor(Date.now() / 1000)) {
  const tBytes = clipUtf8(title, NOTIFICATION_TITLE_MAX)
  const bBytes = clipUtf8(body, NOTIFICATION_BODY_MAX)
  const hdr = new Uint8Array(7)
  const dv = new DataView(hdr.buffer)
  hdr[0] = icon & 0xff
  hdr[1] = 0
  dv.setUint32(2, Math.floor(epochSec) >>> 0, false)
  hdr[6] = tBytes.length
  return concatBytes(hdr, tBytes, bBytes)
}

export function decodeNotification(payload) {
  const dv = new DataView(payload.buffer, payload.byteOffset, payload.byteLength)
  const icon = payload[0]
  const when = dv.getUint32(2, false)
  const tLen = payload[6]
  const title = td.decode(payload.subarray(7, 7 + tLen))
  const body = td.decode(payload.subarray(7 + tLen))
  return { icon, when, title, body }
}

export function encodeContacts(entries) {
  const list = Array.isArray(entries) ? entries.slice(0, CONTACTS_MAX) : []
  const parts = []
  for (const item of list) {
    parts.push(fixedUtf8(item?.name ?? '', CONTACT_NAME_MAX))
    parts.push(fixedUtf8(item?.detail ?? item?.phone ?? '', CONTACT_DETAIL_MAX))
  }
  return concatBytes(...parts)
}

export function decodeContacts(payload) {
  const out = []
  const strip = bytes => td.decode(bytes).replace(/\0+$/, '')
  for (let i = 0; i + 57 <= payload.length; i += 57) {
    out.push({
      name: strip(payload.subarray(i, i + 32)),
      detail: strip(payload.subarray(i + 32, i + 57)),
    })
  }
  return out
}

export function encodeWeather(city, tempC = 20, condition = 1) {
  const encTemp = c => (Math.round(c) + 100) & 0xff
  const out = new Uint8Array(199)
  let off = 0
  for (let d = 0; d < 7; d++) {
    out[off] = condition & 0xff
    out[off + 1] = encTemp(tempC)
    out[off + 2] = encTemp(tempC - 3)
    out[off + 3] = encTemp(tempC + 3)
    off += 9
  }
  for (let h = 0; h < 24; h++) {
    out[off] = condition & 0xff
    out[off + 1] = encTemp(tempC)
    off += 2
  }
  out.set(fixedUtf8(city, WEATHER_CITY_MAX), 111)
  const dv = new DataView(out.buffer)
  for (let d = 0; d < 7; d++) {
    dv.setUint32(143 + d * 8, 6 * 3600, true)
    dv.setUint32(143 + d * 8 + 4, 18 * 3600, true)
  }
  return out
}

export function decodeWeatherCity(payload) {
  return td.decode(payload.subarray(111, 143)).replace(/\0+$/, '')
}

export function decodeHeartRateSamples(payload) {
  const out = []
  const dv = new DataView(payload.buffer, payload.byteOffset, payload.byteLength)
  for (let i = 0; i + 8 <= payload.length; i += 8) {
    const tsSec = dv.getInt32(i, true)
    const bpm = dv.getInt32(i + 4, true)
    if (bpm >= 30 && bpm <= 240) out.push({ ts: tsSec * 1000, bpm })
  }
  return out
}

export function decodeSportDataSync(payload) {
  if (!payload || payload.length < 2) return { bpm: null }
  const bpm = payload[1]
  return { bpm: bpm >= 30 && bpm <= 240 ? bpm : null }
}
