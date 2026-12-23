import { Capacitor } from '@capacitor/core'
import { Filesystem, Directory, Encoding } from '@capacitor/filesystem'
import { readZip } from './zip.js'
import { validateCataloguePack, catalogueMediaPaths } from './catalogue-pack.js'

const ROOT = 'external-catalogue'
const POINTER = 'opengym_external_catalogue_v1'
const TOKEN = /^[a-z0-9-]+$/
const MAX_JSON = 32 * 1024 * 1024
const opts = path => ({ path, directory: Directory.Data })
const current = () => {
  const token = localStorage.getItem(POINTER)
  return token && TOKEN.test(token) ? token : null
}

// Called before importing the application graph. Catalogue indexes are built during module
// initialization, so the data must be available before those modules execute.
export async function loadExternalCatalogue() {
  globalThis.__openGymCatalogue = null
  try {
    const token = current()
    if (!token) return
    const base = ROOT + '/' + token
    const { data } = await Filesystem.readFile({ ...opts(base + '/catalogue.json'), encoding: Encoding.UTF8 })
    const pack = validateCataloguePack(JSON.parse(data))
    const { uri } = await Filesystem.getUri(opts(base))
    globalThis.__openGymCatalogue = { ...pack, mediaBase: Capacitor.convertFileSrc(uri).replace(/\/$/, '') + '/media/' }
  } catch (error) {
    console.error('Could not load the installed catalogue', error)
  }
}

function base64(bytes) {
  let s = ''
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000))
  return btoa(s)
}

async function checkMedia(name, blob) {
  const head = new Uint8Array(await blob.slice(0, 16).arrayBuffer())
  const text = (start, end) => String.fromCharCode(...head.slice(start, end))
  const valid = name.endsWith('.webp')
    ? text(0, 4) === 'RIFF' && text(8, 12) === 'WEBP'
    : text(4, 8) === 'ftyp'
  if (!valid) throw new Error('Invalid media: ' + name)
}

/** Install a store-only ZIP produced by scripts/catalogue/export-local.mjs. */
export async function installExternalCatalogue(file, progress = () => {}) {
  const entries = await readZip(file, { maxEntries: 10000 })
  const byName = new Map()
  for (const entry of entries) {
    if (byName.has(entry.name)) throw new Error('Duplicate archive entry')
    byName.set(entry.name, entry)
  }
  const metadata = byName.get('catalogue.json')
  if (!metadata || metadata.size > MAX_JSON) throw new Error('Missing or oversized catalogue.json')
  const json = await metadata.blob.text()
  const pack = validateCataloguePack(JSON.parse(json))
  const media = catalogueMediaPaths(pack)
  for (const name of media) if (!byName.has(name)) throw new Error('Missing media: ' + name)

  const previous = current()
  const token = Date.now().toString(36) + '-' + Math.random().toString(36).slice(2)
  const base = ROOT + '/' + token
  try {
    let count = 0
    progress(0, media.size)
    for (const name of media) {
      const entry = byName.get(name)
      const limit = name.endsWith('.webp') ? 8 * 1024 * 1024 : 64 * 1024 * 1024
      if (entry.size > limit) throw new Error('Oversized media: ' + name)
      const blob = entry.blob
      await checkMedia(name, blob)
      // Each image or clip is written separately to avoid holding the archive in memory.
      const bytes = new Uint8Array(await blob.arrayBuffer())
      await Filesystem.writeFile({ ...opts(base + '/' + name), data: base64(bytes), recursive: true })
      progress(++count, media.size)
    }
    const notice = byName.get('media/NOTICE.md')
    if (notice && notice.size <= 256 * 1024) {
      await Filesystem.writeFile({ ...opts(base + '/media/NOTICE.md'), data: await notice.blob.text(), encoding: Encoding.UTF8, recursive: true })
    }
    await Filesystem.writeFile({ ...opts(base + '/catalogue.json'), data: json, encoding: Encoding.UTF8, recursive: true })
    localStorage.setItem(POINTER, token)
  } catch (error) {
    await Filesystem.rmdir({ ...opts(base), recursive: true }).catch(() => {})
    throw error
  }
  if (previous) await Filesystem.rmdir({ ...opts(ROOT + '/' + previous), recursive: true }).catch(() => {})
}
