import { describe, it, expect } from 'vitest'
import { zipStore, readZip, looksLikeZip, crc32, ZipError, MAX_ENTRIES, MAX_TOTAL } from './zip.js'

const text = async blob => new TextDecoder().decode(new Uint8Array(await blob.arrayBuffer()))
const u8 = async blob => new Uint8Array(await blob.arrayBuffer())

// A zip laid out by hand: one local header and central record per entry, for the refusals.
function handZip(entries, { method = 0, flags = 0x0800, count, disk = 0, cdDisk = 0, diskCount, cdSizeDelta = 0, cdOffsetDelta = 0, cdTrailing = new Uint8Array(0), eocdComment = new Uint8Array(0), eocdCommentLen } = {}) {
  const enc = new TextEncoder()
  const parts = [], cd = []
  let off = 0
  for (const entry of entries) {
    const { name, data, lhName = name, lhFlags = flags, lhMethod = method, lhCrc, cdCrc, lhCsize, lhUsize, cdSize, cdExtra = new Uint8Array(0), cdExtraLen, lhExtra = new Uint8Array(0), diskStart = 0 } = entry
    const n = enc.encode(name)
    const ln = enc.encode(lhName)
    const crc = crc32(data)
    const declaredSize = cdSize ?? data.length
    const lh = new DataView(new ArrayBuffer(30))
    lh.setUint32(0, 0x04034b50, true); lh.setUint16(6, lhFlags, true); lh.setUint16(8, lhMethod, true)
    lh.setUint32(14, lhCrc ?? crc, true); lh.setUint32(18, lhCsize ?? declaredSize, true); lh.setUint32(22, lhUsize ?? declaredSize, true)
    lh.setUint16(26, ln.length, true); lh.setUint16(28, lhExtra.length, true)
    parts.push(new Uint8Array(lh.buffer), ln, lhExtra, data)
    const c = new DataView(new ArrayBuffer(46))
    c.setUint32(0, 0x02014b50, true); c.setUint16(8, flags, true); c.setUint16(10, method, true)
    c.setUint32(16, cdCrc ?? crc, true); c.setUint32(20, declaredSize, true); c.setUint32(24, declaredSize, true)
    c.setUint16(28, n.length, true); c.setUint16(30, cdExtraLen ?? cdExtra.length, true); c.setUint16(34, diskStart, true); c.setUint32(42, off, true)
    cd.push(new Uint8Array(c.buffer), n, cdExtra)
    off += 30 + ln.length + lhExtra.length + data.length
  }
  if (cdTrailing.length) cd.push(cdTrailing)
  const totalCount = count ?? entries.length
  const cdSize = cd.reduce((s, p) => s + p.length, 0) + cdSizeDelta
  const e = new DataView(new ArrayBuffer(22))
  e.setUint32(0, 0x06054b50, true); e.setUint16(4, disk, true); e.setUint16(6, cdDisk, true)
  e.setUint16(8, diskCount ?? totalCount, true); e.setUint16(10, totalCount, true)
  e.setUint32(12, cdSize, true); e.setUint32(16, off + cdOffsetDelta, true); e.setUint16(20, eocdCommentLen ?? eocdComment.length, true)
  return new Blob([...parts, ...cd, new Uint8Array(e.buffer), eocdComment])
}
const refusal = async blob => { try { await readZip(blob); return null } catch (e) { return e instanceof ZipError ? e.code : 'other' } }

describe('zip', () => {
  it('the CRC of "abc" is 0x352441C2', () => {
    expect(crc32(new TextEncoder().encode('abc'))).toBe(0x352441c2)
  })

  it('round-trips names (UTF-8 included), bytes, and CRCs, and says it is a zip', async () => {
    const bin = new Uint8Array(70000).map((_, i) => i & 0xff)
    const z = await zipStore([
      { name: 'opengym-backup.json', blob: new Blob(['{"workouts":[]}']) },
      { name: 'media/übung.bin', blob: new Blob([bin]) },
      { name: 'empty.txt', blob: new Blob([]) }
    ])
    expect(z.type).toBe('application/zip')
    expect(await looksLikeZip(z)).toBe(true)
    expect(await looksLikeZip(new Blob(['{"a":1}']))).toBe(false)
    const back = await readZip(z)
    expect(back.map(e => [e.name, e.size])).toEqual([['opengym-backup.json', 15], ['media/übung.bin', 70000], ['empty.txt', 0]])
    expect(await text(back[0].blob)).toBe('{"workouts":[]}')
    expect(await u8(back[1].blob)).toEqual(bin)
    for (const entry of back) expect(entry.crc).toBe(crc32(await u8(entry.blob)))
  })

  it('skips folder entries and accepts archive comments and local extra fields', async () => {
    const data = new TextEncoder().encode('hello')
    const z = handZip([
      { name: 'media/', data: new Uint8Array(0) },
      { name: 'media/note.txt', data, lhExtra: new Uint8Array([0x55, 0x54, 0x00, 0x00]) }
    ], { eocdComment: new TextEncoder().encode('archive comment') })
    const back = await readZip(z)
    expect(back.map(e => [e.name, e.size, e.crc])).toEqual([['media/note.txt', 5, crc32(data)]])
    expect(await text(back[0].blob)).toBe('hello')
  })

  it('refuses a compressed entry, an encrypted one, a name that climbs out, and too many entries', async () => {
    const data = new Uint8Array([1, 2, 3])
    expect(await refusal(handZip([{ name: 'a.txt', data }], { method: 8 }))).toBe('compressed')
    expect(await refusal(handZip([{ name: 'a.txt', data }], { flags: 0x0801 }))).toBe('encrypted')
    expect(await refusal(handZip([{ name: '../../evil.sh', data }]))).toBe('bad-name')
    expect(await refusal(handZip([{ name: 'media/../x', data }]))).toBe('bad-name')
    expect(await refusal(handZip([{ name: '/etc/passwd', data }]))).toBe('bad-name')
    expect(await refusal(handZip([{ name: 'a.txt', data }], { count: MAX_ENTRIES + 1 }))).toBe('too-many')
    expect(await refusal(new Blob(['not a zip at all']))).toBe('not-zip')
  })

  it('refuses multi-disk archives and out-of-bounds central directory or EOCD layouts', async () => {
    const data = new Uint8Array([1, 2, 3])
    expect(await refusal(handZip([{ name: 'a.txt', data }], { disk: 1 }))).toBe('not-zip')
    expect(await refusal(handZip([{ name: 'a.txt', data }], { cdDisk: 1 }))).toBe('not-zip')
    expect(await refusal(handZip([{ name: 'a.txt', data }], { diskCount: 0 }))).toBe('not-zip')
    expect(await refusal(handZip([{ name: 'a.txt', data, diskStart: 1 }]))).toBe('not-zip')
    expect(await refusal(handZip([{ name: 'a.txt', data }], { cdSizeDelta: 4 }))).toBe('not-zip')
    expect(await refusal(handZip([{ name: 'a.txt', data }], { cdTrailing: new Uint8Array([0, 0, 0, 0]) }))).toBe('not-zip')
    expect(await refusal(handZip([{ name: 'a.txt', data, cdExtraLen: 8 }]))).toBe('not-zip')
    expect(await refusal(handZip([{ name: 'a.txt', data }], { eocdCommentLen: 10 }))).toBe('not-zip')
  })

  it('refuses payloads that cross into the central directory or disagree with their local header', async () => {
    const data = new Uint8Array([1, 2, 3, 4])
    // Payload size claims bytes inside the central directory while still staying within file.size.
    expect(await refusal(handZip([{ name: 'a.txt', data, cdSize: data.length + 10 }]))).toBe('not-zip')
    expect(await refusal(handZip([{ name: 'a.txt', data, lhName: 'b.txt' }]))).toBe('not-zip')
    expect(await refusal(handZip([{ name: 'a.txt', data, lhName: 'ab.txt' }]))).toBe('not-zip')
    expect(await refusal(handZip([{ name: 'a.txt', data, lhFlags: 0 }]))).toBe('not-zip')
    expect(await refusal(handZip([{ name: 'a.txt', data, lhMethod: 8 }]))).toBe('not-zip')
    expect(await refusal(handZip([{ name: 'a.txt', data, lhCrc: crc32(data) ^ 1 }]))).toBe('not-zip')
    expect(await refusal(handZip([{ name: 'a.txt', data, lhCsize: data.length - 1 }]))).toBe('not-zip')
    expect(await refusal(handZip([{ name: 'a.txt', data, lhUsize: data.length - 1 }]))).toBe('not-zip')
  })

  it('refuses an export above the import size limit before reading the file', async () => {
    const blob = { size: MAX_TOTAL + 1, slice: () => { throw new Error('read past the size guard') } }
    await expect(zipStore([{ name: 'media/large.mp4', blob }])).rejects.toMatchObject({ code: 'too-large' })
  })
})
