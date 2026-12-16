// Extra pictures and demonstration videos for catalogue exercises, each with its licence and author
// shown beside it. Two folders ship next to the app and are never fetched from elsewhere:
//   exercise-photos/  start and end drawings (catalogue/photos, scripts/catalogue/everkinetic-pictures.mjs)
//   exercise-demos/   videos and step-by-step photos (catalogue/demos, scripts/catalogue/exercise-demos.mjs)
//
// Each folder has one small index.json, loaded once and only when an exercise sheet opens. A build
// without one (a missing file, or the SPA fallback answering with HTML) just shows fewer extras.
const ENV = import.meta.env || {}
export const PICTURE_BASE = ENV.VITE_PICTURE_BASE || 'exercise-photos/'
export const DEMO_BASE = ENV.VITE_DEMO_BASE || 'exercise-demos/'

export const LICENSE_INFO = {
  'CC-BY-SA-3.0': { name: 'CC BY-SA 3.0', url: 'https://creativecommons.org/licenses/by-sa/3.0/' },
  'CC-BY-SA-4.0': { name: 'CC BY-SA 4.0', url: 'https://creativecommons.org/licenses/by-sa/4.0/' },
  'CC-BY-3.0': { name: 'CC BY 3.0', url: 'https://creativecommons.org/licenses/by/3.0/' },
  'CC-BY-4.0': { name: 'CC BY 4.0', url: 'https://creativecommons.org/licenses/by/4.0/' },
  'CC0-1.0': { name: 'CC0 1.0', url: 'https://creativecommons.org/publicdomain/zero/1.0/' },
  'PD-USGov': { name: 'Public domain', url: 'https://www.usa.gov/government-copyright' },
}

// A missing optional folder or an SPA's HTML fallback should not be fetched on every
// sheet. A network error, however, must not hide all demonstrations until a reload.
const indexes = new Map()
const INDEX_TIMEOUT_MS = 8000
function loadOne(base, fetchImpl) {
  const existing = indexes.get(base)
  if (existing && existing.expires > Date.now()) return existing.promise
  const entry = { expires: Infinity }
  entry.promise = Promise.resolve().then(async () => {
    let timedOut = false
    try {
      const response = await Promise.race([
        fetchImpl(base + 'index.json'),
        new Promise((_, reject) => setTimeout(() => {
          timedOut = true
          reject(Object.assign(new Error('index timeout'), { name: 'TimeoutError' }))
        }, INDEX_TIMEOUT_MS)),
      ])
      if (response?.ok) {
        const index = await response.json()
        if (index && typeof index === 'object' && !Array.isArray(index)) return index
      } else if (response?.status !== 404 && response?.status !== 410) {
        entry.expires = 0
        return {}
      }
    } catch (e) {
      if (timedOut || e?.name === 'TimeoutError' || !(e instanceof SyntaxError)) {
        entry.expires = 0
        return {}
      }
    }
    entry.expires = Date.now() + 60000
    return {}
  })
  indexes.set(base, entry)
  return entry.promise
}

let merged
/** Both indexes merged by exercise id; every entry remembers the folder it came from. */
export function loadPictureIndex(fetchImpl = globalThis.fetch) {
  const demos = loadOne(DEMO_BASE, fetchImpl)
  const photos = loadOne(PICTURE_BASE, fetchImpl)
  if (merged?.demos === demos && merged.photos === photos) return merged.promise
  const promise = Promise.all([demos, photos]).then(parts => {
    const out = Object.create(null)
    parts.forEach((idx, i) => {
      const base = i === 0 ? DEMO_BASE : PICTURE_BASE
      for (const [id, list] of Object.entries(idx)) {
        if (!Array.isArray(list)) continue
        out[id] = [...(out[id] || []), ...list.map(p => ({ ...p, base }))]
      }
    })
    return out
  })
  merged = { demos, photos, promise }
  return promise
}
export const resetPictureIndex = () => { indexes.clear(); merged = null }

export const licenseOf = p => typeof p?.license === 'string' && Object.hasOwn(LICENSE_INFO, p.license) ? LICENSE_INFO[p.license] : null
const webp = /^files\/[a-zA-Z0-9][a-zA-Z0-9_-]*\.webp$/
const videoFile = /^files\/[a-zA-Z0-9][a-zA-Z0-9_-]*\.(mp4|webm)$/
const positive = n => Number.isSafeInteger(n) && n > 0
const matchesId = (file, id) => {
  // The importer names videos after the exercise. Drawing numbers, in contrast,
  // are the artist's own IDs and are deliberately different from exercise IDs.
  const sourceId = /^files\/video-(\d+)[._-]/.exec(file)?.[1]
  return !sourceId || sourceId === id
}

function valid(p, id) {
  if (!licenseOf(p) || typeof p.f !== 'string' || typeof p.author !== 'string' || !p.author.trim()) return false
  if (p.base != null && p.base !== PICTURE_BASE && p.base !== DEMO_BASE) return false
  if (p.caption != null && typeof p.caption !== 'string') return false
  if (p.bytes != null && !positive(p.bytes)) return false
  if (typeof p.source !== 'string' || !p.source.startsWith('https://')) return false
  try { new URL(p.source) } catch { return false }
  if (p.kind !== 'video') {
    return (p.kind == null || p.kind === 'image') && webp.test(p.f) && matchesId(p.f, id) && p.poster == null &&
      (p.pose == null || ['start', 'end', 'sequence'].includes(p.pose))
  }
  return videoFile.test(p.f) && matchesId(p.f, id) && p.pose == null && positive(p.w) && positive(p.h) &&
    typeof p.poster === 'string' && webp.test(p.poster) && matchesId(p.poster, id)
}

/** Everything for one catalogue exercise; only entries with a known free licence and a file. */
export const picturesFor = (index, id) => (id && Array.isArray(index?.[id]) ? index[id] : []).filter(p => valid(p, String(id)))

const area = v => v.w * v.h
const byQuality = (a, b) => area(b) - area(a) || (a.bytes ?? Infinity) - (b.bytes ?? Infinity) ||
  (a.f < b.f ? -1 : a.f > b.f ? 1 : 0)

// An alternative encoding is a complete credited record. Keep the existing MP4 path
// when no format information is available. Try WebM only on a supporting device.
export function videoChoices(media, options = {}) {
  const variants = media?.videos || (media?.video ? [media.video] : [])
  if (!variants.length) return []
  const connection = globalThis.navigator?.connection
  const limited = (options.saveData ?? connection?.saveData) ||
    ['slow-2g', '2g', '3g'].includes(options.effectiveType ?? connection?.effectiveType)
  const probe = !options.canPlayType && variants.some(v => v.f.endsWith('.webm')) && globalThis.document?.createElement('video')
  const supports = options.canPlayType || (type => type === 'video/mp4' || probe?.canPlayType?.(type))
  const playable = variants.filter(v => supports(v.f.endsWith('.webm') ? 'video/webm' : 'video/mp4'))
  if (!limited) return playable.sort(byQuality)
  // Only compare bytes if all encodes have a measured length. Otherwise pixel area
  // is a consistent ordering across both the legacy and the extended manifests.
  const cost = playable.every(v => positive(v.bytes)) ? v => v.bytes : area
  return playable.sort((a, b) => cost(a) - cost(b) || byQuality(a, b))
}

/**
 * What the exercise sheet shows: the sharpest video (if any), photo sequences of the whole movement,
 * then the remaining pictures as numbered steps (start position first, end position last).
 */
export function mediaFor(index, id) {
  const all = picturesFor(index, id)
  // The side-on bar pulldown does not establish one-arm technique. Preserve
  // the source record for review but never teach it as this specific variant.
  const videos = all.filter(p => p.kind === 'video' &&
    !(id === '1204' && p.f === 'files/video-1204.mp4')).sort(byQuality)
  const images = all.filter(p => p.kind !== 'video')
  const ORDER = { start: 0, end: 2 }
  return {
    video: videos[0] || null,
    ...(videos.length ? { videos } : {}),
    sequences: images.filter(p => p.pose === 'sequence'),
    steps: images.filter(p => p.pose !== 'sequence').map((p, i) => [p, i]).sort((a, b) => (ORDER[a[0].pose] ?? 1) - (ORDER[b[0].pose] ?? 1) || a[1] - b[1]).map(x => x[0]),
  }
}

export const pictureSrc = p => (p.base || PICTURE_BASE) + p.f
export const posterSrc = p => (p.poster ? (p.base || PICTURE_BASE) + p.poster : undefined)
