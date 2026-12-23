// Generates a crisp 96x96 PNG icon (black background + openGym lime ring + dumbbell mark).
const fs = require('node:fs')
const path = require('node:path')
const zlib = require('node:zlib')

const SIZE = 96
const OUT = path.join(__dirname, '..', 'src', 'common', 'logo.png')

function crc32 (buf) {
  let c = 0xffffffff
  for (let i = 0; i < buf.length; i++) {
    c ^= buf[i]
    for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1))
  }
  return (c ^ 0xffffffff) >>> 0
}

function chunk (type, data) {
  const len = Buffer.alloc(4)
  len.writeUInt32BE(data.length, 0)
  const tag = Buffer.from(type, 'ascii')
  const crc = Buffer.alloc(4)
  crc.writeUInt32BE(crc32(Buffer.concat([tag, data])), 0)
  return Buffer.concat([len, tag, data, crc])
}

const raw = Buffer.alloc(SIZE * (SIZE * 4 + 1))
const cx = SIZE / 2
const cy = SIZE / 2

for (let y = 0; y < SIZE; y++) {
  const row = y * (SIZE * 4 + 1)
  raw[row] = 0 // filter type 0
  for (let x = 0; x < SIZE; x++) {
    const dx = x - cx
    const dy = y - cy
    const dist = Math.sqrt(dx * dx + dy * dy)
    let r = 0, g = 0, b = 0, a = 255

    // Outer subtle dark circle
    if (dist <= 46 && dist >= 38) {
      // Lime outer ring (#A3E635)
      r = 163; g = 230; b = 53
    } else if (dist < 38) {
      r = 14; g = 14; b = 16
      // Dumbbell bar
      if (Math.abs(dy) <= 3 && Math.abs(dx) <= 22) {
        r = 163; g = 230; b = 53
      }
      // Inner plates
      if (Math.abs(dy) <= 11 && Math.abs(Math.abs(dx) - 17) <= 3.5) {
        r = 163; g = 230; b = 53
      }
      // Outer plates
      if (Math.abs(dy) <= 15 && Math.abs(Math.abs(dx) - 24) <= 3) {
        r = 163; g = 230; b = 53
      }
    } else {
      // True black outside so round launchers look seamless
      r = 0; g = 0; b = 0; a = 255
    }

    const px = row + 1 + x * 4
    raw[px] = r
    raw[px + 1] = g
    raw[px + 2] = b
    raw[px + 3] = a
  }
}

const ihdr = Buffer.alloc(13)
ihdr.writeUInt32BE(SIZE, 0)
ihdr.writeUInt32BE(SIZE, 4)
ihdr[8] = 8 // bit depth
ihdr[9] = 6 // RGBA
ihdr[10] = 0
ihdr[11] = 0
ihdr[12] = 0

const png = Buffer.concat([
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  chunk('IHDR', ihdr),
  chunk('IDAT', zlib.deflateSync(raw)),
  chunk('IEND', Buffer.alloc(0))
])

fs.mkdirSync(path.dirname(OUT), { recursive: true })
fs.writeFileSync(OUT, png)
console.log('Generated icon:', OUT, png.length, 'bytes')
