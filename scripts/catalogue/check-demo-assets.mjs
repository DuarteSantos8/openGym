#!/usr/bin/env node
// Offline preflight for redistributable demonstrations. No asset changes or downloads.
// node scripts/catalogue/check-demo-assets.mjs [--json]
// The report checks identity and metadata. Human review of movement and rights is still needed.
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { lstatSync, readFileSync, readdirSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { licenseOf, picturesFor } from '../../frontend/src/lib/exercise-pictures.js'

const catalogue = fileURLToPath(new URL('../../catalogue/', import.meta.url))
const dir = catalogue + 'demos/'
const index = JSON.parse(readFileSync(dir + 'index.json', 'utf8'))
const notice = readFileSync(dir + 'NOTICE.md', 'utf8').split(/\r?\n/)
const files = new Set()
const videos = []
const pendingReview = new Set()

function size(file, data) {
  if (file.endsWith('.webm')) {
    // Only sites adding WebM need ffprobe, already used in the demo importer.
    const stream = JSON.parse(execFileSync(process.env.FFPROBE || 'ffprobe', [
      '-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=width,height', '-of', 'json', dir + file,
    ], { encoding: 'utf8' })).streams[0]
    return { w: stream.width, h: stream.height }
  }
  // MP4 track header dimensions are 16.16 fixed point in the final two fields.
  const tkhd = data.indexOf('tkhd')
  if (tkhd < 4 || data.toString('ascii', 4, 8) !== 'ftyp') throw new Error('Invalid MP4 ' + file)
  const end = tkhd - 4 + data.readUInt32BE(tkhd - 4)
  return { w: data.readUInt32BE(end - 8) / 65536, h: data.readUInt32BE(end - 4) / 65536 }
}

for (const [id, rows] of Object.entries(index)) {
  if (!/^\d{4,5}$/.test(id)) throw new Error('Invalid catalogue ID ' + id)
  const ex = JSON.parse(readFileSync(catalogue + 'exercises/' + id + '.json', 'utf8'))
  if (ex.id !== id || !rows.length || picturesFor(index, id).length !== rows.length) throw new Error('Invalid records for ' + id)
  for (const row of rows) {
    const { f, author, license, source, poster } = row
    for (const file of [f, poster].filter(Boolean)) {
      if (!lstatSync(dir + file).isFile()) throw new Error('Expected a regular file for ' + file)
      const credit = notice.find(line => line.startsWith('| ' + id + ' ') && line.includes('\x60' + file + '\x60'))
      if (![source, author, licenseOf(row).name].every(value => credit?.includes(value))) throw new Error('Missing or incorrect NOTICE credit for ' + file)
      const data = readFileSync(dir + file)
      if (!data.length) throw new Error('Empty file ' + file)
      files.add(file)
      if (file.endsWith('.webp')) {
        if (data.toString('ascii', 0, 4) !== 'RIFF' || data.toString('ascii', 8, 12) !== 'WEBP') throw new Error('Invalid WebP ' + file)
        continue
      }
      const { w, h } = size(file, data)
      if (!poster || w !== row.w || h !== row.h || (row.bytes != null && row.bytes !== data.length)) throw new Error('Video metadata mismatch for ' + f)
      const sha256 = createHash('sha256').update(data).digest('hex')
      if (row.sha256 != null && row.sha256 !== sha256) throw new Error('Video digest mismatch for ' + f)
      videos.push({ id, name: ex.name, equipment: ex.equipment, f, poster, w, h, bytes: data.length, sha256, author, license, source })
      // Explicit caveat in catalogue/demos/NOTICE.md. Silence here is not an approval.
      if (author === 'FitnessScape') pendingReview.add(id)
    }
  }
}
for (const file of readdirSync(dir + 'files/')) {
  if (!files.has('files/' + file)) throw new Error('File missing from index ' + file)
}

const report = { exercises: Object.keys(index).length, files: files.size, videos, pendingReview: [...pendingReview].sort() }
if (process.argv.includes('--json')) console.log(JSON.stringify(report, null, 2))
else {
  console.log('Demonstrations checked:', report.exercises, 'exercises,', report.files, 'files,', videos.length, 'videos')
  if (pendingReview.size) console.log('Commons review still pending per NOTICE:', report.pendingReview.join(', '))
}
