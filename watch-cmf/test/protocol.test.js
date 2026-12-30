import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import {
  AES_IV,
  GATT,
  OP,
  MUSIC_STATE,
  crc32le,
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
} from '../lib/protocol.js'

describe('CMF BLE framing and crypto', () => {
  it('computes IEEE CRC32 little-endian matching zlib', () => {
    const crc = crc32le(new TextEncoder().encode('123456789'))
    // IEEE CRC32("123456789") = 0xCBF43926 -> LE bytes 26 39 F4 CB
    assert.equal(bytesToHex(crc), '2639f4cb')
  })

  it('uses the fixed 16-byte AES IV and exports required Web Bluetooth service UUIDs', () => {
    assert.equal(bytesToHex(AES_IV), '5051525354555657606162636465665a')
    assert.equal(GATT.SERVICE_CMD, '0000fff0-0000-1000-8000-00805f9b34fb')
    assert.equal(GATT.SERVICE_SHELL, '77d4e67c-2fe2-2334-0d35-9ccd078f529c')
    assert.ok(GATT.OPTIONAL_SERVICES.includes(GATT.SERVICE_CMD))
    assert.ok(GATT.OPTIONAL_SERVICES.includes(GATT.SERVICE_SHELL))
  })

  it('round-trips encrypted multi-chunk frames across fragmented BLE notifications', async () => {
    const key = hexToBytes('00112233445566778899aabbccddeeff')
    const payload = encodeContacts(
      Array.from({ length: 6 }, (_, i) => ({ name: `Exercise ${i + 1}`, detail: `${60 + i * 5}kg x 8` }))
    )
    const frames = await encodeFrames(OP.CONTACTS_SET, payload, key, 64)
    assert.ok(frames.length >= 2, 'large payload should split across multiple chunks')

    const dec = new FrameDecoder(key)
    const out = []
    // Feed in tiny 13-byte slices to verify stream reassembly across MTU boundaries
    for (const f of frames) {
      for (let i = 0; i < f.length; i += 13) {
        out.push(...await dec.feed(f.subarray(i, i + 13)))
      }
    }
    assert.equal(out.length, 1)
    assert.deepEqual(out[0].op, OP.CONTACTS_SET)
    assert.deepEqual(out[0].payload, payload)
  })

  it('decodes watch-originated plaintext frames where chunkLen counts omitted 4-byte CRC', async () => {
    const payload = new Uint8Array(48)
    payload.fill(0xab)
    // Header: F5 | chunkLen (48 + 4 = 52) | cmd1=FFFF | count=1 | idx=1 | cmd2=0048
    const frame = new Uint8Array(11 + 48)
    const view = new DataView(frame.buffer)
    frame[0] = 0xf5
    view.setUint16(1, 52, false)
    view.setUint16(3, 0xffff, false)
    view.setUint16(5, 1, false)
    view.setUint16(7, 1, false)
    view.setUint16(9, 0x0048, false)
    frame.set(payload, 11)

    const dec = new FrameDecoder(null)
    const msgs = await dec.feed(frame)
    assert.equal(msgs.length, 1)
    assert.deepEqual(msgs[0].op, OP.AUTH_PAIR_REPLY)
    assert.deepEqual(msgs[0].payload, payload)
  })

  it('derives authkey and sessionKey deterministically from AT GETSECRET', async () => {
    const secret = parseAtSecret('GETSECRET:0123456789abcdef0123456789abcdef,OK\r\n')
    assert.equal(bytesToHex(secret), '0123456789abcdef0123456789abcdef')
    assert.equal(parseAtSecret('ERROR'), null)

    const rnd1 = new Uint8Array(16).fill(1)
    const rnd2 = new Uint8Array(16).fill(2)
    const sig = await signChallenge(rnd1, secret)
    assert.equal(sig.length, 32)
    const authkey = await deriveAuthKey(rnd1, rnd2, secret)
    assert.equal(authkey.length, 16)
    const sessionKey = await deriveSessionKey(new Uint8Array([9, 8, 7, 6]), authkey)
    assert.equal(sessionKey.length, 16)
    assert.notEqual(bytesToHex(authkey), bytesToHex(sessionKey))
  })
})

describe('CMF BLE payload codecs', () => {
  it('encodes and decodes music info with UTF-8 byte truncation at 64 bytes', () => {
    const longTrack = 'Panca Piana con Bilanciere — ' + 'é'.repeat(40)
    const bytes = encodeMusicInfo(longTrack, '80 kg × 8  |  ♥ 134', MUSIC_STATE.PLAYING, 8, 16)
    assert.equal(bytes.length, 131)
    const parsed = decodeMusicInfo(bytes)
    assert.equal(parsed.state, MUSIC_STATE.PLAYING)
    assert.ok(new TextEncoder().encode(parsed.track).length <= 64)
    assert.ok(!parsed.track.includes('\ufffd'), 'must not split multi-byte UTF-8 sequence')
    assert.equal(parsed.artist, '80 kg × 8  |  ♥ 134')
  })

  it('decodes media buttons with default map and custom override map', () => {
    assert.equal(decodeMusicButton(new Uint8Array([0x00])).action, 'play')
    assert.equal(decodeMusicButton(new Uint8Array([0x01])).action, 'pause')
    assert.equal(decodeMusicButton(new Uint8Array([0x02])).action, 'prev')
    assert.equal(decodeMusicButton(new Uint8Array([0x03])).action, 'next')
    assert.equal(decodeMusicButton(new Uint8Array([0x04])).action, 'vol_up')
    assert.equal(decodeMusicButton(new Uint8Array([0x05])).action, 'vol_down')
    assert.equal(decodeMusicButton(new Uint8Array([0x99])).action, 'unknown')
    assert.equal(decodeMusicButton(new Uint8Array([0x99])).raw, 0x99)
    // Custom Watch 3 Pro firmware button override
    assert.equal(decodeMusicButton(new Uint8Array([0x09]), { 0x09: 'play' }).action, 'play')
  })

  it('encodes and decodes notifications, contacts (max 20), weather (199 B) and time sync', () => {
    const notif = encodeNotification('Rest over', 'Next: Incline Press 60kg x 10', 0xff, 1700000000)
    const dn = decodeNotification(notif)
    assert.equal(dn.title, 'Rest over')
    assert.equal(dn.body, 'Next: Incline Press 60kg x 10')

    const many = Array.from({ length: 25 }, (_, i) => ({ name: `Ex ${i}`, detail: `${i}/4` }))
    const contactsBytes = encodeContacts(many)
    assert.equal(contactsBytes.length, 20 * 57)
    const parsedContacts = decodeContacts(contactsBytes)
    assert.equal(parsedContacts.length, 20)
    assert.equal(parsedContacts[0].name, 'Ex 0')
    assert.equal(parsedContacts[0].detail, '0/4')

    const w = encodeWeather('Push 3/12 · 1:15', 22)
    assert.equal(w.length, 199)
    assert.equal(decodeWeatherCity(w), 'Push 3/12 · 1:15')

    const ts = encodeTimeSync(1700000000, 3600)
    assert.equal(ts.length, 8)
    const dv = new DataView(ts.buffer)
    assert.equal(dv.getInt32(0, false), 1700000000)
    assert.equal(dv.getInt32(4, false), 3600000)
  })

  it('decodes workout heart rate sample bursts and live sport data frames', () => {
    const buf = new Uint8Array(16)
    const dv = new DataView(buf.buffer)
    dv.setInt32(0, 1700000100, true)
    dv.setInt32(4, 134, true)
    dv.setInt32(8, 1700000110, true)
    dv.setInt32(12, 142, true)
    const samples = decodeHeartRateSamples(buf)
    assert.deepEqual(samples, [
      { ts: 1700000100 * 1000, bpm: 134 },
      { ts: 1700000110 * 1000, bpm: 142 },
    ])

    // Live sport data sync (HR byte + calories + steps)
    const sport = new Uint8Array([0x01, 138, 0x00, 0x00, 0x50, 0x00])
    const parsed = decodeSportDataSync(sport)
    assert.equal(parsed.bpm, 138)
  })
})
